import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type Ref } from "react";
import {
  matchesMapSearch, mapNodeHeight, mapNodeWidth,
  workMapGroups, type WorkMapGroup, type MapPosition,
} from "./staff-workflow-map-layout";
import type { WorkflowMapEdge, WorkflowMapNode } from "./staff-workflow-map";
import { autoBoard, boardBounds, boardImpact, moveBoard, placeBoard, routeBoard, type BoardImpact, type BoardPoint, type BoardPositions } from "./staff-workflow-map-geometry";
import "./staff-workflow-map-canvas.css";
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
function MapNodeCard({ node, selected, checked, impact, dragging, hit, disabled, onSelect, onKeyDown, onPointerDown, evidenceLinks = 0 }: {
  node: WorkflowMapNode; selected: boolean; checked?: boolean; impact?: BoardImpact; dragging?: boolean; hit: boolean; disabled: boolean;
  onSelect: (node: WorkflowMapNode, event: MouseEvent<HTMLButtonElement>) => void; evidenceLinks?: number;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
}) {
  const state = mapNodeState(node);
  const materialCount = node.rollupMaterialCount ?? node.materialCount;
  const pending = node.id === "duty:" + node.dutyId && node.unlinked && node.kind !== "expense";
  const meta = [node.date ?? node.dueOn, mapCadence(node), state, pending ? "연결 대기" : ""].filter(Boolean).join(" · ");
  return <button type="button" className="work-map-node" data-node-id={node.id} data-node-kind={node.kind}
    data-title={node.title} data-done={node.done || undefined} data-match={hit || undefined}
    data-checked={checked || undefined} data-impact={impact} data-dragging={dragging || undefined}
    aria-pressed={selected || !!checked} disabled={disabled} title={[node.title, meta].filter(Boolean).join(" · ")}
    aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
    aria-label={[mapKindNames[node.kind], node.title, node.date, materialCount ? "자료 " + materialCount + "건" : evidenceLinks ? "증빙 연결 " + evidenceLinks + "곳" : ""].filter(Boolean).join(" · ")}
    onClick={event => onSelect(node,event)} onKeyDown={onKeyDown} onPointerDown={onPointerDown}>
    <span className="work-map-kind"><MapMark kind={node.kind} />{mapKindNames[node.kind]}
      {(materialCount > 0 || evidenceLinks > 0) && <span className="work-map-file-count">
        {materialCount > 0 ? "자료 " + materialCount : "증빙 연결 " + evidenceLinks}</span>}</span>
    <strong>{node.important && <span aria-label="중요">★ </span>}{node.title}</strong>
    {meta && <small>{meta}</small>}
  </button>;
}

export function MapIsolates({ nodes, selectedId, disabled, onSelect }: {
  nodes: WorkflowMapNode[]; selectedId?: string; query?: string; disabled: boolean; onSelect: (node: WorkflowMapNode) => void;
}) {
  return <details className="work-map-shortcuts"><summary>연결 없는 업무 {nodes.length}개</summary>
    <ul>{nodes.map(node => <li key={node.id}><button type="button" disabled={disabled} aria-pressed={selectedId === node.id}
      onClick={() => onSelect(node)}>{node.title}</button></li>)}</ul></details>;
}

export type MapCanvasHandle = {
  arrange: (rootId?: string) => Record<string, BoardPoint>;
  reveal: (nodeId: string) => void;
};
type Drag = {
  node: WorkflowMapNode; pointerId: number; start: BoardPoint; last: BoardPoint; grab: BoardPoint;
  ids: Set<string>; active: boolean; element: HTMLButtonElement; scrollers: HTMLElement[];
};
const emptyPositions: BoardPositions = {};
const emptySelection: ReadonlySet<string> = new Set();

export function MapCanvas({ group, day, query, selectedId, disabled, onSelect, onSelectEdge, positions = emptyPositions, onMove,
  checkedIds = emptySelection, multiSelect, onToggle, onDropNode, layoutRootId, canvasRef, onPulse }: {
  group: WorkMapGroup; day: string; query: string; selectedId?: string; disabled: boolean; onSelect: (node: WorkflowMapNode) => void;
  onSelectEdge: (edge: WorkflowMapEdge) => void;
  positions?: BoardPositions; onMove?: (changed: Record<string, BoardPoint>) => void;
  checkedIds?: ReadonlySet<string>; multiSelect?: boolean; onToggle?: (node: WorkflowMapNode) => void;
  onDropNode?: (node: WorkflowMapNode, clientX: number, clientY: number) => boolean;
  layoutRootId?: string; canvasRef?: Ref<MapCanvasHandle>; onPulse?: (node: WorkflowMapNode, upstream: number, downstream: number) => void;
}) {
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [pulse, setPulse] = useState<{ id: string; version: number }>();
  const [dragPreview, setDragPreview] = useState<{ ids: Set<string>; dx: number; dy: number }>();
  const root = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null), frame = useRef(0), suppressClick = useRef(false);
  const arrow = useId().replace(/[^a-z0-9_-]/gi, "");
  const focusedDate = group.nodes.find(node => node.id === selectedId && node.kind === "occurrence")?.id;
  const layout = useMemo(() => autoBoard(group, day, query, focusedDate, limits), [group, day, query, focusedDate, limits]);
  const placed = useMemo(() => placeBoard(layout.positions, positions), [layout.positions, positions]);
  const byId = useMemo(() => new Map(placed.map(point => [point.node.id,point])), [placed]);
  const bounds = useMemo(() => boardBounds(placed), [placed]);
  const lines = useMemo(() => routeBoard(placed, layout.edges), [placed, layout.edges]);
  const impact = useMemo(() => pulse ? boardImpact(group,pulse.id) : undefined, [group,pulse]);
  const isolated = useMemo(() => {
    const connected = new Set(group.edges.flatMap(edge => [edge.parentId,edge.childId]));
    return group.nodes.filter(node => !connected.has(node.id));
  }, [group]);
  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(undefined), 1050);
    return () => clearTimeout(timer);
  }, [pulse]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function showImpact(node: WorkflowMapNode) {
    const traced = boardImpact(group,node.id);
    setPulse(current => ({ id:node.id, version:(current?.version ?? 0)+1 }));
    onPulse?.(node,traced.upstream,traced.downstream);
  }
  function choose(node: WorkflowMapNode, event?: MouseEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (suppressClick.current && event?.detail) { suppressClick.current = false; return; }
    if (onToggle && (multiSelect || event?.ctrlKey || event?.metaKey)) { onToggle(node); return; }
    onSelect(node);
    showImpact(node);
  }
  function reveal(nodeId: string) {
    const point = byId.get(nodeId), view = root.current;
    if (!point || !view) return;
    view.scrollLeft = point.left - bounds.x + mapNodeWidth / 2 - view.clientWidth / 2;
    view.scrollTop = point.top - bounds.y + mapNodeHeight / 2 - view.clientHeight / 2;
  }
  const first = byId.get(selectedId ?? "") ?? byId.get(layoutRootId ?? "") ?? placed.find(p => p.node.kind === "expense") ?? placed[0];
  const anchor = useRef({ first, reveal });
  anchor.current = { first, reveal };
  useLayoutEffect(() => {
    const viewport = root.current;
    if (!viewport) return;
    const center = () => { const target = anchor.current; if (target.first && !drag.current) target.reveal(target.first.node.id); };
    center();
    let width = viewport.clientWidth;
    const observer = new ResizeObserver(() => {
      if (viewport.clientWidth !== width) { width = viewport.clientWidth; center(); }
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [group.id, !!first]);
  useImperativeHandle(canvasRef, () => ({
    reveal,
    arrange(id) {
      const component = id && workMapGroups(group).find(item => item.nodes.some(node => node.id === id));
      if (id && !component) return {};
      const auto = autoBoard(component || group,day,query,selectedId,limits,id).positions;
      if (!component) return Object.fromEntries(auto.map(point => [point.node.id,{ x:point.left,y:point.top }]));
      const home = byId.get(id!), anchor = auto.find(point => point.node.id === id);
      if (!home || !anchor) return {};
      const ids = new Set(auto.map(point => point.node.id));
      const fixed = placed.filter(point => !ids.has(point.node.id));
      return moveBoard([...auto,...fixed],ids,{ x:home.left-anchor.left,y:home.top-anchor.top });
    },
  }));
  const evidenceLinks = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of group.edges) if (edge.link && edge.link.materialCount > 0) counts.set(edge.childId, (counts.get(edge.childId) ?? 0) + 1);
    return counts;
  }, [group]);
  function deltaAt(item: Drag, client: BoardPoint) {
    const rect = sheet.current!.getBoundingClientRect(), point = byId.get(item.node.id)!;
    return { x:client.x-rect.left+bounds.x-item.grab.x-point.left, y:client.y-rect.top+bounds.y-item.grab.y-point.top };
  }
  function updatePreview() {
    const item = drag.current;
    if (!item?.active || !sheet.current || !byId.has(item.node.id)) return;
    const delta = deltaAt(item,item.last);
    setDragPreview({ ids:item.ids,dx:delta.x,dy:delta.y });
  }
  function autoPan() {
    const item = drag.current, view = root.current;
    if (!item?.active || !view) return;
    const rect = view.getBoundingClientRect(), p = item.last;
    const speed = (offset: number, size: number) => offset < 24 ? -10 : offset > size-24 ? 10 : 0;
    let scrolled = false;
    if (p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom) {
      const left = view.scrollLeft, top = view.scrollTop;
      view.scrollBy(speed(p.x-rect.left,rect.width),speed(p.y-rect.top,rect.height));
      scrolled = left !== view.scrollLeft || top !== view.scrollTop;
    }
    // Registration targets can be above the board in a scrolled mobile workspace.
    if (!scrolled) {
      for (const container of item.scrollers) {
        const page = container === document.scrollingElement;
        const area = page ? { top:0, height:window.innerHeight } : container.getBoundingClientRect();
        const motion = speed(p.y-area.top,area.height);
        if (!motion) continue;
        const old = container.scrollTop;
        container.scrollTop += motion;
        if (container.scrollTop !== old) { scrolled = true; break; }
      }
    }
    if (scrolled) updatePreview();
    frame.current = requestAnimationFrame(autoPan);
  }
  function begin(event: PointerEvent<HTMLButtonElement>, point: MapPosition) {
    if (event.button !== 0 || !event.isPrimary || disabled || drag.current || !onMove && !onDropNode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ids = checkedIds.has(point.node.id) ? new Set(checkedIds) : new Set([point.node.id]);
    const pos = { x:event.clientX, y:event.clientY };
    const scrollers: HTMLElement[] = [];
    for (let el = root.current?.parentElement; el; el = el.parentElement) {
      if (el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)
        scrollers.push(el);
    }
    suppressClick.current = false;
    drag.current = { node:point.node,pointerId:event.pointerId,start:pos,last:pos,grab:{ x:pos.x-rect.left,y:pos.y-rect.top },ids,active:false,element:event.currentTarget,scrollers };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const item = drag.current;
    if (!item || item.pointerId !== event.pointerId) return;
    item.last = { x:event.clientX,y:event.clientY };
    if (!item.active) {
      if (Math.hypot(item.last.x-item.start.x,item.last.y-item.start.y) < (event.pointerType === "touch" ? 7 : 4)) return;
      item.active = true;
      frame.current = requestAnimationFrame(autoPan);
    }
    event.preventDefault();
    updatePreview();
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const item = drag.current;
    if (!item || item.pointerId !== event.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    if (item.element.hasPointerCapture(event.pointerId)) item.element.releasePointerCapture(event.pointerId);
    setDragPreview(undefined);
    if (!item.active) return;
    suppressClick.current = true;
    if (cancel || disabled || !byId.has(item.node.id) || !sheet.current) return;
    if (onDropNode?.(item.node,event.clientX,event.clientY)) return;
    onMove?.(moveBoard(placed,item.ids,deltaAt(item,{ x:event.clientX,y:event.clientY })));
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, point: MapPosition) {
    if (event.key === "Escape" && drag.current) {
      const item = drag.current;
      drag.current = null;
      cancelAnimationFrame(frame.current);
      suppressClick.current = item.active;
      if (item.element.hasPointerCapture(item.pointerId)) item.element.releasePointerCapture(item.pointerId);
      setDragPreview(undefined);
      event.preventDefault();
      return;
    }
    const directions: Record<string,BoardPoint> = { ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1} };
    const direction = directions[event.key];
    if (!direction || disabled) return;
    if (event.altKey && onMove) {
      event.preventDefault();
      onMove(moveBoard(placed,checkedIds.has(point.node.id) ? checkedIds : new Set([point.node.id]),
        { x:direction.x*(event.shiftKey ? mapNodeWidth+16 : 24), y:direction.y*(event.shiftKey ? mapNodeHeight+16 : 24) }));
      return;
    }
    const next = placed.filter(p => direction.x*(p.left-point.left)+direction.y*(p.top-point.top) > 0).sort((a,b) => {
      const cost = (p: MapPosition) => Math.abs(direction.x ? p.left-point.left : p.top-point.top)
        + Math.abs(direction.x ? p.top-point.top : p.left-point.left)*3;
      return cost(a)-cost(b);
    })[0];
    if (!next) return;
    event.preventDefault();
    root.current?.querySelector<HTMLButtonElement>(`button[data-node-id="${CSS.escape(next.node.id)}"]`)?.focus();
  }
  const goal = first?.node;
  return <div className="work-map-constellation">
    <div ref={root} className="work-map-scroll" role="group" aria-label={(goal?.title ?? "업무") + " 연결도"}
      onPointerMove={movePointer} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event,true)}
      onLostPointerCapture={event => finish(event,true)}>
      <div ref={sheet} className="work-map-sheet" style={{ width: bounds.width, height: bounds.height }}>
        <svg className="work-map-lines" aria-label="업무 연결선" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}>
          <defs>{["recorded", "plan", "muted"].map(type => <marker key={type} id={arrow + type}
            viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto">
            <path className={"work-map-arrow-" + type} d="M0 0 L8 4 L0 8 Z" />
          </marker>)}</defs>
          {lines.map(({ edge, path: routedPath, via, parent, child }) => {
            const fromDrag = dragPreview?.ids.has(parent.id), toDrag = dragPreview?.ids.has(child.id);
            let path = routedPath;
            if ((fromDrag || toDrag) && dragPreview) {
              const start = via[0], end = via[via.length - 1];
              const x1 = start.x + (fromDrag ? dragPreview.dx : 0), y1 = start.y + (fromDrag ? dragPreview.dy : 0);
              const x2 = end.x + (toDrag ? dragPreview.dx : 0), y2 = end.y + (toDrag ? dragPreview.dy : 0);
              path = `M${x1} ${y1} C${x1} ${(y1+y2)/2},${x2} ${(y1+y2)/2},${x2} ${y2}`;
            }
            const active = selectedId === edge.parentId || selectedId === edge.childId;
            const type = edge.kind === "recorded" ? "recorded" : edge.kind === "occurrence" ? "muted" : edge.kind === "related" ? "peer" : "plan";
            return <g key={edge.id}><path aria-hidden="true" d={path} className={"work-map-line work-map-line-" + type}
              data-parent-id={edge.parentId} data-child-id={edge.childId} data-link-kind={edge.kind} data-active={active || undefined}
              data-dragging={fromDrag || toDrag || undefined}
              data-impact={impact?.edges.get(edge.id)} data-pulse={(pulse?.version ?? 0) % 2}
              markerEnd={type === "peer" ? undefined : "url(#" + arrow + type + ")"} />
              {(edge.link || edge.kind === "related") && <path className="work-map-edge-target" d={path} role="button" tabIndex={disabled ? -1 : 0}
                aria-disabled={disabled} aria-label={["연결 보기", parent.title, child.title, edge.link?.occurrenceOn].filter(Boolean).join(" · ")}
                onClick={() => { if (!disabled) onSelectEdge(edge); }}
                onKeyDown={event => { if (!disabled && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault(); onSelectEdge(edge);
                } }} />}</g>;
          })}
        </svg>
        {placed.map(point => {
          const node = point.node, dragging = !!dragPreview?.ids.has(node.id);
          return <div key={node.id} className="work-map-position" data-pulse={(pulse?.version ?? 0)%2}
            data-dragging={dragging || undefined} style={{ left:point.left-bounds.x,top:point.top-bounds.y,width:mapNodeWidth,height:mapNodeHeight,
              transform:dragging ? `translate(${dragPreview!.dx}px,${dragPreview!.dy}px)` : undefined }}>
            <MapNodeCard node={node} selected={selectedId === node.id} checked={checkedIds.has(node.id)}
              impact={impact?.nodes.get(node.id)} dragging={dragging} hit={!!query && matchesMapSearch(node,query)}
              evidenceLinks={evidenceLinks.get(node.id)} disabled={disabled} onSelect={choose}
              onPointerDown={event => begin(event,point)} onKeyDown={event => navigate(event,point)} />
            {selectedId === node.id && !multiSelect && <button type="button" className="work-map-impact-trigger"
              aria-label={"영향 범위 확인 · " + node.title} title="영향 범위 확인" disabled={disabled}
              onClick={() => showImpact(node)}>↗</button>}
          </div>;
        })}
      </div>
    </div>
    <p className="work-map-impact-status" role="status">{impact && (
      impact.upstream || impact.downstream || impact.peers
        ? `상위 연결 ${impact.upstream}개 · 하위 연결 ${impact.downstream}개${impact.peers ? ` · 관련 업무 ${impact.peers}개` : ""}` : "연결된 업무가 없습니다."
    )}</p>
    {!!isolated.length && <MapIsolates nodes={isolated} disabled={disabled} selectedId={selectedId} onSelect={node => {
      root.current?.scrollIntoView({block:"nearest"});
      reveal(node.id);
      choose(node);
    }} />}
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
