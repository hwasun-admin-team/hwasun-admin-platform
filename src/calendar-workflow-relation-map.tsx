import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { seoulToday } from "./directory-presentation";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import type { SharedDuty, SharedDutyScope } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
import { mapSearchRank } from "./staff-workflow-map-layout";
import { projectWorkflowMap, type WorkflowMapNode, type WorkflowMapSnapshot } from "./staff-workflow-map";
import { WorkflowMapBandPairEditor } from "./staff-workflow-map-relations";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import { useWorkMapSelection } from "./use-work-map-selection";
import { WorkMapSelectionRelations } from "./work-map-selection-relations";
import { WorkflowOriginalSearch, type OriginalFilters } from "./workflow-original-search";
import "./calendar-workflow-relation-map.css";

export type CalendarRelationProps = {
  api: ReturnType<typeof createStaffWorkflowApi>; fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  caseId: string; focusStep?: string; pickDot?: boolean; scope: SharedDutyScope; tasks: readonly SharedDuty[]; cases: readonly WorkflowCaseSummary[];
  canManage: boolean; editable: boolean; locked: boolean; revision: number;
  onPending: (value: boolean) => void; onChanged: () => void;
  onStep: (key: string) => void; onPair: (selected: boolean) => void;
};
const labels = { band: "띠 업무", expense: "띠 업무", stage: "단계", dot: "점 업무", occurrence: "회차" };
const normalize = (text: string) => text.normalize("NFKC").trim().toLocaleLowerCase("ko");
const pageSize = 12;

export default function CalendarRelationMap(props: CalendarRelationProps) {
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([props.scope.projectId, props.scope.userId, props.caseId, props.focusStep]);
  const [saved, setSaved] = useState<{key:string; message:string; filters?:OriginalFilters}>();
  const result = saved?.key === key ? saved : undefined;
  const read = useRead(useCallback(() => props.api.map.overview(), [props.api]), props.revision + retry);
  function refresh() {
    setRetry(value => value + 1);
    props.onChanged();
  }
  const heading = props.pickDot ? "점 업무 원본 연결" : "업무지도 조직도";
  return <section className="calendar-relation-map" aria-label={heading}>
    <h3>{heading}</h3>
    {result && <p role="status">{result.message}</p>}
    {read?.value ? <RelationTree key={key} {...props} snapshot={read.value} initialFilters={result?.filters}
      onChanged={() => { setSaved(undefined); refresh(); }}
      onSaved={(message, filters) => { setSaved({key,message,filters}); refresh(); }} /> :
      <ReadState error={read?.error} retry={() => setRetry(value => value + 1)} />}
  </section>;
}

function RelationTree(props: CalendarRelationProps & { snapshot: WorkflowMapSnapshot; initialFilters?: OriginalFilters; onSaved: (message: string, filters?: OriginalFilters) => void }) {
  const {scope, caseId, snapshot, api, fileApi, tasks, cases, canManage, editable, locked, onStep, onPair, onSaved} = props;
  const current = snapshot.cases.find(row => row.id === caseId);
  const [day, setDay] = useState(() => current?.dueOn ?? current?.startOn ?? seoulToday());
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [expanded, setExpanded] = useState(() => new Set([caseId]));
  const [multi, setMulti] = useState(!!props.focusStep);
  const [bandPair, setBandPair] = useState<{source: string; target: string}>();
  const catalog = useMemo(() => {
    const roots = new Set([caseId, ...cases.map(row => row.dutyId), ...tasks.map(task => task.id)]);
    const graph = projectWorkflowMap(snapshot, tasks, { rootDutyIds: roots, start: day, end: day });
    const nodes = new Map(graph.nodes.map(node => [node.id, node]));
    const children = new Map<string, WorkflowMapNode[]>();
    for (const edge of graph.edges) {
      if (edge.kind !== "stage" && edge.kind !== "dot" && edge.kind !== "occurrence") continue;
      const child = nodes.get(edge.childId);
      if (child) {
        const siblings = children.get(edge.parentId) ?? [];
        siblings.push(child);
        children.set(edge.parentId, siblings);
      }
    }
    const groups = graph.nodes.filter(node => node.id === "duty:" + node.dutyId)
      .sort((a, b) => Number(b.dutyId === caseId) - Number(a.dutyId === caseId) || a.title.localeCompare(b.title, "ko"));
    return { graph, nodes, children, groups };
  }, [caseId, cases, tasks, snapshot, day]);
  const initialStage = props.focusStep ? "duty:" + caseId + "/stage:" + props.focusStep : undefined;
  const selection = useWorkMapSelection(catalog.nodes, undefined, multi, tasks, snapshot, initialStage);
  const {checked} = selection;
  const chosen = [...checked].flatMap(id => catalog.nodes.get(id) ?? []);
  const chosenStage = chosen.length === 1 && chosen[0].kind === "stage" && chosen[0].dutyId === caseId
    && chosen[0].stageStatus !== "skipped" && chosen[0].stageStatus !== "not_applicable" ? chosen[0].stepKey ?? "" : "";
  const pair = chosen.length === 2;
  useEffect(() => {
    if (props.pickDot) return;
    onStep(chosenStage);
    onPair(pair);
    return () => { onStep(""); onPair(false); };
  }, [onStep, onPair, chosenStage, pair, props.pickDot]);
  useCalendarDrawerDraft({ dirty: pair && editable, label: "업무지도 연결", busy: false });
  const tree = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!pair || !editable || props.pickDot) return;
    const frame = requestAnimationFrame(() => {
      tree.current?.closest(".calendar-relation-map")?.querySelector(".work-map-selection-relations")?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [pair, editable, props.pickDot]);
  const term = normalize(query);
  const roots = useMemo(() => {
    if (!term) return catalog.groups;
    const rank = mapSearchRank(term);
    const scores = new Map<string,number>();
    for (const node of catalog.graph.nodes) {
      const score=rank(node.title,node.section,node.assigneeName,node.date,node.dueOn);
      if (score<(scores.get(node.dutyId)??Infinity)) scores.set(node.dutyId,score);
    }
    return catalog.groups.filter(node=>scores.has(node.dutyId)).sort((a,b)=>scores.get(a.dutyId)!-scores.get(b.dutyId)!);
  },[term,catalog]);
  function select(node: WorkflowMapNode, additive: boolean) {
    if (locked || bandPair || (pair && !checked.has(node.id))) return;
    if (additive || multi || checked.has(node.id)) selection.toggle(node);
    else selection.pick([node.id]);
  }
  function keyboard(event: KeyboardEvent<HTMLButtonElement>, node: WorkflowMapNode) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) select(node, event.ctrlKey || event.metaKey);
      return;
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const rows = Array.from(tree.current?.querySelectorAll<HTMLButtonElement>("button[data-node-id]:enabled") ?? []);
    const index = rows.indexOf(event.currentTarget);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : index + (event.key === "ArrowUp" ? -1 : 1);
    rows[next]?.focus();
  }
  function renderNode(node: WorkflowMapNode, ancestry: readonly string[] = []) {
    const root = ancestry.length === 0;
    const children = catalog.children.get(node.id) ?? [];
    const open = !root || expanded.has(node.dutyId) || !!term;
    const isChecked = checked.has(node.id);
    return <li key={node.id}>
      <div className="calendar-relation-row">
        <button type="button" data-node-id={node.id} aria-label={node.title + (node.date ? " " + node.date : "")}
          aria-description={[labels[node.kind], ...ancestry].join(" · ")}
          disabled={locked || !!bandPair || pair && !isChecked} aria-pressed={isChecked}
          onKeyDown={event => keyboard(event, node)} onClick={event => select(node, event.ctrlKey || event.metaKey)}>
          <small>{labels[node.kind]}</small><span>{node.title}{node.date && <time> {node.date}</time>}</span>
          {isChecked && <b aria-hidden="true">✓</b>}
        </button>
        {root && children.length > 0 && !term && <button type="button" className="calendar-relation-expand"
          aria-label={node.title + " 하위 항목"} aria-expanded={open} onClick={() => setExpanded(previous => {
            const next = new Set(previous);
            if (next.has(node.dutyId)) next.delete(node.dutyId); else next.add(node.dutyId);
            return next;
          })} />}
      </div>
      {children.length > 0 && open && <ul>{children.map(child => renderNode(child, [...ancestry, node.title]))}</ul>}
    </li>;
  }
  const selectedRelations = catalog.graph.edges.filter(edge => (edge.kind === "recorded" || edge.kind === "related")
    && (checked.has(edge.parentId) || checked.has(edge.childId)));
  const pending = props.onPending;
  function reset() {
    setBandPair(undefined);
    selection.apply([]);
  }
  const destination = initialStage && catalog.nodes.get(initialStage);
  if (props.pickDot) return destination && destination.kind === "stage" && editable && current?.canEdit && current.status === "open"
    ? <WorkflowOriginalSearch key={destination.id} {...props} destination={destination} nodes={catalog.nodes} />
    : <p role="status">단계와 편집 권한을 확인한 뒤 다시 열어 주세요.</p>;
  return <>
    <p className="calendar-relation-hint">{pair ? "아래에서 원본과 대상을 확인하고 저장하세요."
      : multi ? "점 업무와 단계를 고르세요. 다른 업무의 원본은 연결하고, 같은 업무의 점 업무는 이동합니다."
      : "‘두 항목 선택’을 켜거나 Ctrl 또는 ⌘를 누른 채 점 업무와 단계를 고르세요."}</p>
    <div className="calendar-relation-filters">
      <label>업무지도 검색<input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(pageSize); }} /></label>
      <label>지도 표시일<input type="date" value={day} disabled={locked || checked.size > 0}
        onChange={event => { if (event.target.value) setDay(event.target.value); }} /></label>
    </div>
    <div className="calendar-relation-selection">
      <button type="button" aria-pressed={multi} disabled={locked} onClick={() => setMulti(value => !value)}>두 항목 선택</button>
      <span role="status">선택 {chosen.length}/2</span>
      {checked.size > 0 && <button type="button" disabled={locked} onClick={reset}>선택 해제</button>}
    </div>
    <ul className="calendar-relation-tree" ref={tree} aria-label="업무·단계·점 업무">
      {roots.slice(0, limit).map(node => renderNode(node))}
    </ul>
    {roots.length === 0 && <p>일치하는 업무가 없습니다.</p>}
    {roots.length > limit && <button type="button" onClick={() => setLimit(value => value + pageSize)}>업무 더 보기</button>}
    {!!selectedRelations.length && <details><summary>현재 연결 {selectedRelations.length}건</summary>
      <ul>{selectedRelations.map(edge => <li key={edge.id}>{catalog.nodes.get(edge.parentId)?.title} → {catalog.nodes.get(edge.childId)?.title}</li>)}</ul>
    </details>}
    {editable && (bandPair ? <WorkflowMapBandPairEditor sourceCaseId={bandPair.source} targetCaseId={bandPair.target}
      snapshot={snapshot} api={api} fileApi={fileApi} actorId={scope.userId} canManage={canManage} locked={locked}
      onPendingChange={pending} onChanged={props.onChanged} onClose={message => { setBandPair(undefined); if (message) onSaved(message); }} /> :
      <WorkMapSelectionRelations checked={checked} nodes={catalog.nodes} snapshot={snapshot} scope={scope} tasks={tasks}
        api={api} fileApi={fileApi} canManage={canManage} locked={locked} onPendingChange={pending} onChanged={props.onChanged}
        onSaved={onSaved} onBands={(source, target) => setBandPair({source: source.dutyId, target: target.dutyId})} />)}
  </>;
}
