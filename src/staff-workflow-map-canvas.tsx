import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  layoutWorkMap, matchesMapSearch, mapNodeHeight, mapNodeWidth,
  type WorkMapGroup, type MapPosition,
} from "./staff-workflow-map-layout";
import type { WorkflowMapEdge, WorkflowMapNode } from "./staff-workflow-map";
import { workflowStatusLabels } from "./staff-workflow-model";

export const mapKindNames = { expense: "지출 최종업무", band: "띠업무", stage: "진행 단계", dot: "DOT", occurrence: "날짜별 업무" } as const;
const repeatNames = { daily: "매일", weekly: "매주", monthly: "매월" } as const;
export function mapCadence(node: WorkflowMapNode) { return node.repeat ? repeatNames[node.repeat] : node.recurring ? "반복" : ""; }
export function mapNodeState(node: WorkflowMapNode) {
  if (node.scheduled) return "예정 회차";
  if (node.stageStatus) return workflowStatusLabels[node.stageStatus];
  if (node.done) return "완료";
  return "";
}
export function MapMark({ kind }: { kind: WorkflowMapNode["kind"] }) {
  return <span className="work-map-mark" aria-hidden="true" data-kind={kind} />;
}
function MapNodeCard({ node, selected, hit, disabled, onSelect, onKeyDown, evidenceLinks = 0 }: {
  node: WorkflowMapNode; selected: boolean; hit: boolean; disabled: boolean;
  onSelect: (node: WorkflowMapNode) => void; evidenceLinks?: number; onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const state = mapNodeState(node);
  const materialCount = node.rollupMaterialCount ?? node.materialCount;
  const pending = node.id === "duty:" + node.dutyId && node.unlinked && node.kind !== "expense";
  const meta = [node.date ?? node.dueOn, mapCadence(node), state, pending ? "연결 대기" : ""].filter(Boolean).join(" · ");
  return <button type="button" className="work-map-node" data-node-id={node.id} data-node-kind={node.kind}
    data-title={node.title} data-done={node.done || undefined} data-match={hit || undefined}
    aria-pressed={selected} disabled={disabled} title={[node.title, meta].filter(Boolean).join(" · ")}
    aria-label={[mapKindNames[node.kind], node.title, node.date, materialCount ? "자료 " + materialCount + "건" : evidenceLinks ? "증빙 연결 " + evidenceLinks + "곳" : ""].filter(Boolean).join(" · ")}
    onClick={() => onSelect(node)} onKeyDown={onKeyDown}>
    <span className="work-map-kind"><MapMark kind={node.kind} />{mapKindNames[node.kind]}
      {(materialCount > 0 || evidenceLinks > 0) && <span className="work-map-file-count">
        {materialCount > 0 ? "자료 " + materialCount : "증빙 연결 " + evidenceLinks}</span>}</span>
    <strong>{node.important && <span aria-label="중요">★ </span>}{node.title}</strong>
    {meta && <small>{meta}</small>}
  </button>;
}

export function MapIsolates({ nodes, selectedId, query, disabled, onSelect }: {
  nodes: WorkflowMapNode[]; selectedId?: string; query: string; disabled: boolean; onSelect: (node: WorkflowMapNode) => void;
}) {
  return <ul className="work-map-isolates" aria-label="연결선이 없는 업무">{nodes.map(node => <li key={node.id}>
    <MapNodeCard node={node} selected={selectedId === node.id} hit={!!query && matchesMapSearch(node, query)} disabled={disabled} onSelect={onSelect} />
  </li>)}</ul>;
}

export function MapCanvas({ group, day, query, selectedId, disabled, onSelect, onSelectEdge }: {
  group: WorkMapGroup; day: string; query: string; selectedId?: string; disabled: boolean; onSelect: (node: WorkflowMapNode) => void;
  onSelectEdge: (edge: WorkflowMapEdge) => void;
}) {
  const [limits, setLimits] = useState<Record<string, number>>({});
  const root = useRef<HTMLDivElement>(null);
  const arrow = useId().replace(/[^a-z0-9_-]/gi, "");
  const layout = useMemo(() => layoutWorkMap(group, day, 3, query, selectedId, limits), [group, day, query, selectedId, limits]);
  const anchor = layout.positions.find(item => item.node.id === selectedId)
    ?? layout.positions.find(item => item.node.kind === "expense") ?? layout.positions[0];
  const anchorLeft = anchor?.left;
  useLayoutEffect(() => {
    const viewport = root.current;
    if (!viewport || anchorLeft === undefined) return;
    const center = () => { viewport.scrollLeft = Math.max(0, anchorLeft + mapNodeWidth / 2 - viewport.clientWidth / 2); };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [group.id, anchorLeft, layout.width]);
  const evidenceLinks = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of group.edges) if (edge.link && edge.link.materialCount > 0) counts.set(edge.childId, (counts.get(edge.childId) ?? 0) + 1);
    return counts;
  }, [group]);
  function navigate(event: KeyboardEvent<HTMLButtonElement>, point: MapPosition) {
    let next: MapPosition | undefined;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      next = layout.positions.find(item => item.row === point.row && item.column === point.column + delta);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const parent = event.key === "ArrowUp";
      const related = new Set(group.edges.filter(edge => (parent ? edge.childId : edge.parentId) === point.node.id)
        .map(edge => parent ? edge.parentId : edge.childId));
      next = layout.positions.filter(item => related.has(item.node.id)).sort((a, b) => Math.abs(a.left - point.left) - Math.abs(b.left - point.left))[0];
    } else return;
    if (!next) return;
    event.preventDefault();
    root.current?.querySelector<HTMLButtonElement>(`button[data-node-id="${CSS.escape(next.node.id)}"]`)?.focus();
  }
  const goal = layout.positions.find(point => point.row === 0);
  return <div className="work-map-constellation">
    <div ref={root} className="work-map-scroll" role="group" aria-label={(goal?.node.title ?? "업무") + " 연결도"}>
      <div className="work-map-sheet" style={{ width: layout.width, height: layout.height }}>
        <svg className="work-map-lines" aria-label="업무 연결선" viewBox={`0 0 ${layout.width} ${layout.height}`}>
          <defs>{["recorded", "plan", "muted"].map(type => <marker key={type} id={arrow + type}
            viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
            <path className={"work-map-arrow-" + type} d="M0 0 L8 4 L0 8 Z" />
          </marker>)}</defs>
          {layout.lines.map(({ edge, path, parent, child }) => {
            const active = selectedId === edge.parentId || selectedId === edge.childId;
            const type = edge.kind === "recorded" ? "recorded" : edge.kind === "occurrence" ? "muted" : "plan";
            return <g key={edge.id}><path aria-hidden="true" d={path} className={"work-map-line work-map-line-" + type}
              data-parent-id={edge.parentId} data-child-id={edge.childId} data-link-kind={edge.kind} data-active={active || undefined}
              markerEnd={"url(#" + arrow + type + ")"} />
              {edge.link && <path className="work-map-edge-target" d={path} role="button" tabIndex={disabled ? -1 : 0}
                aria-disabled={disabled} aria-label={["연결 보기", parent.title, child.title, edge.link.occurrenceOn].filter(Boolean).join(" · ")}
                onClick={() => { if (!disabled) onSelectEdge(edge); }}
                onKeyDown={event => { if (!disabled && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault(); onSelectEdge(edge);
                } }} />}</g>;
          })}
        </svg>
        {layout.positions.map(point => <div key={point.node.id} className="work-map-position" style={{
          left: point.left, top: point.top, width: mapNodeWidth, height: mapNodeHeight,
        }}><MapNodeCard node={point.node} selected={selectedId === point.node.id}
          hit={!!query && matchesMapSearch(point.node, query)} evidenceLinks={evidenceLinks.get(point.node.id)} disabled={disabled} onSelect={onSelect} onKeyDown={event => navigate(event, point)} /></div>)}
      </div>
    </div>
    {!!layout.folds.length && <ul className="work-map-folds" aria-label="날짜별 회차 묶음">
      {layout.folds.map(fold => <li key={fold.key}>
        <div><strong>{fold.title}</strong><span>{fold.stored ? "연결 회차" : "예정 회차"} {fold.total}건 중 {fold.shown}건 표시</span>
          {fold.targets && <small>{fold.targets}</small>}</div>
        <div>{fold.shown < fold.total && <>
          <button type="button" disabled={disabled} onClick={() => setLimits(previous => ({ ...previous, [fold.key]: fold.shown + 12 }))}>더 보기</button>
          {fold.total - fold.shown > 12 && <button type="button" disabled={disabled}
            onClick={() => setLimits(previous => ({ ...previous, [fold.key]: fold.total }))}>모두 보기</button>}
        </>}
          {(limits[fold.key] ?? 3) > 3 && <button type="button" disabled={disabled}
            onClick={() => setLimits(previous => ({ ...previous, [fold.key]: 3 }))}>회차 접기</button>}
        </div>
      </li>)}
    </ul>}
  </div>;
}
