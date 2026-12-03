import { isDutyAssignedTo } from "./shared-duty-assignees";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import { projectWorkflowMap, workflowArchiveClassLabels, type WorkflowMapEdge, type WorkflowMapNode, type WorkflowMapSnapshot } from "./staff-workflow-map";
import { MapCanvas, MapIsolates, MapMark, mapCadence, mapKindNames, mapNodeState } from "./staff-workflow-map-canvas";
import { matchesMapGroup, matchesMapSearch, mapSearchText, workMapGroups, type MapFilter } from "./staff-workflow-map-layout";
import { WorkMapEvidence } from "./staff-workflow-map-evidence";
import { WorkflowMapRelations } from "./staff-workflow-map-relations";
import "./staff-workflow-map-view.css";

type Props = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  tasks: readonly SharedDuty[];
  availableTasks: readonly SharedDuty[];
  cases: readonly WorkflowCaseSummary[];
  actorId: string;
  canManage: boolean;
  focusDutyId: string | null;
  includeAll?: boolean;
  includeMyCases?: boolean;
  onFocusDuty: (id: string | null) => void;
  onOpenCase: (id: string, stepKey?: string) => void;
  onOpenDuty: (id: string, occurrenceOn?: string | null, childIndex?: number | null) => void;
  onRegister?: (context?: { section?: string; date?: string; kind?: "bar" | "dot" }) => void;
  reloadToken: number;
  onChanged: () => void;
  onPendingChange: (pending: boolean) => void;
  active: () => boolean;
  locked?: boolean;
};
const emptySnapshot: WorkflowMapSnapshot = { cases: [], links: [] };
const filterLabels: Record<MapFilter, string> = { all: "모든 업무", expense: "지출 최종업무", general: "기타 업무", unlinked: "연결 대기" };
const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const initialGroups = 6;

export function StaffWorkflowMap({ api, fileApi, tasks, availableTasks, cases, actorId, canManage, focusDutyId, includeAll,
  includeMyCases, onFocusDuty, onOpenCase, onOpenDuty, onRegister, reloadToken, onChanged, onPendingChange, active, locked }: Props) {
  const [read, setRead] = useState<{ api: typeof api; snapshot?: WorkflowMapSnapshot; error?: string }>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const today = seoulToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MapFilter>("all");
  const [groupLimit, setGroupLimit] = useState(initialGroups);
  const [choice, setChoice] = useState<{ nodeId: string; dutyId: string; linkId?: string }>();
  const [editing, setEditing] = useState(false);
  const [writing, setWriting] = useState(false);
  const thisRead = read?.api === api ? read : undefined;
  const snapshot = thisRead?.snapshot ?? emptySnapshot;
  const lockedUi = !!locked || writing;
  const detail = useRef<HTMLElement>(null);
  const mapTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    setLoading(true);
    void api.map.read().then(snapshot => {
      if (current && active()) setRead({ api, snapshot });
    }).catch((error: unknown) => {
      if (current && active()) setRead({ api, error: error instanceof Error ? error.message : "업무 연결을 조회하지 못했습니다." });
    }).finally(() => { if (current && active()) setLoading(false); });
    return () => { current = false; };
  }, [api, active, refresh, reloadToken]);

  const rootDutyIds = useMemo(() => {
    if (includeAll) return;
    const ids = new Set(tasks.map(task => task.id));
    if (includeMyCases) for (const row of snapshot.cases) if (isDutyAssignedTo(row, actorId)) ids.add(row.id);
    return ids;
  }, [tasks, snapshot.cases, actorId, includeAll, includeMyCases]);
  const period = useMemo(() => ({ start: month + "-01", end: month + "-" + monthDays(month) }), [month]);
  const baseGraph = useMemo(() => projectWorkflowMap(snapshot, availableTasks, { rootDutyIds, ...period }),
    [snapshot, availableTasks, rootDutyIds, period]);
  const displayedDuties = useMemo(() => new Set(baseGraph.nodes.map(node => node.dutyId)), [baseGraph]);
  const externalFocus = rootDutyIds && focusDutyId && !displayedDuties.has(focusDutyId) ? focusDutyId : null;
  const graph = useMemo(() => externalFocus && rootDutyIds
    ? projectWorkflowMap(snapshot, availableTasks, { rootDutyIds: new Set([...rootDutyIds, externalFocus]), ...period })
    : baseGraph, [externalFocus, baseGraph, rootDutyIds, snapshot, availableTasks, period]);
  const groups = useMemo(() => workMapGroups(graph), [graph]);
  const byId = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes]);
  const calendarIds = useMemo(() => new Set(availableTasks.map(task => task.id)), [availableTasks]);
  const selected = focusDutyId && (choice?.dutyId === focusDutyId ? byId.get(choice.nodeId) : undefined)
    || (focusDutyId ? byId.get("duty:" + focusDutyId) : undefined);
  const searched = mapSearchText(query);
  const filtered = useMemo(() => groups.filter(group => matchesMapGroup(group, filter)
    && (!searched || group.nodes.some(node => matchesMapSearch(node, searched)))), [groups, filter, searched]);
  const visible = filtered.slice(0, groupLimit);
  const selectedGroup = selected && filtered.find(group => group.nodes.some(node => node.id === selected.id));
  if (selectedGroup && !visible.includes(selectedGroup)) visible.push(selectedGroup);
  const clusters = visible.filter(group => group.edges.length);
  const isolates = visible.filter(group => !group.edges.length).flatMap(group => group.nodes);
  const edges = selected ? graph.edges.filter(edge => edge.parentId === selected.id || edge.childId === selected.id) : [];
  const relatedLink = selected && choice?.nodeId === selected.id && choice.linkId ?
    snapshot.links.find(link => link.id === choice.linkId) : undefined;
  const pending = useCallback((value: boolean) => { setWriting(value); onPendingChange(value); }, [onPendingChange]);

  function select(node: WorkflowMapNode, linkId?: string) {
    if (lockedUi) return;
    setChoice({ nodeId: node.id, dutyId: node.dutyId, linkId });
    setEditing(!!linkId);
    onFocusDuty(node.dutyId);
    window.requestAnimationFrame(() => detail.current?.focus());
  }
  function inspectEdge(edge: WorkflowMapEdge) {
    const node = byId.get(edge.childId);
    if (node && edge.link) select(node, edge.link.id);
  }
  function clearSelection() {
    if (lockedUi) return;
    setChoice(undefined); setEditing(false); onFocusDuty(null);
    window.requestAnimationFrame(() => mapTitle.current?.focus());
  }
  const incomingAttachments = relatedLink ? [relatedLink] : selected && (selected.kind === "occurrence" || selected.childIndex != null || !selected.caseId)
    ? edges.flatMap(edge => edge.childId === selected.id && edge.link && edge.link.materialCount > 0 ? [edge.link] : []) : [];
  const selectedCase = selected?.caseId ? snapshot.cases.find(row => row.id === selected.caseId) : undefined;
  const detailContent = selected && selectedGroup && thisRead?.snapshot && <section key={selected.id} ref={detail} tabIndex={-1}
    className="work-map-inspector" aria-label="선택한 업무">
    <div className="work-map-inspector-heading">
      <div><span className="work-map-kind"><MapMark kind={selected.kind} />{mapKindNames[selected.kind]}</span>
        <h3>{selected.title}</h3></div>
      <button type="button" disabled={lockedUi} onClick={clearSelection}>선택 닫기</button>
    </div>
    <dl className="work-map-facts">
      {selected.section && <div><dt>업무 분류</dt><dd>{selected.section}</dd></div>}
      {selected.assigneeName && <div><dt>담당</dt><dd>{selected.assigneeName}</dd></div>}
      {(selected.date || selected.startOn || selected.dueOn) && <div><dt>일정</dt><dd>
        {selected.date ?? [selected.startOn, selected.dueOn !== selected.startOn && selected.dueOn].filter(Boolean).join(" ~ ")}
        {mapCadence(selected) && " · " + mapCadence(selected)}</dd></div>}
      {mapNodeState(selected) && <div><dt>상태</dt><dd>{mapNodeState(selected)}</dd></div>}
      {selectedCase && selected.id === "duty:" + selected.dutyId && <div><dt>지출 구분</dt>
        <dd>{selectedCase.expenditure === null ? "미지정" : selectedCase.expenditure ? "지출 있음" : "지출 없음"}</dd></div>}
      {selected.unlinked && selected.kind !== "expense" && <div><dt>업무 간 연결</dt><dd>연결 대기</dd></div>}
      {selected.archiveClass && <div><dt>보관 구분</dt><dd>{workflowArchiveClassLabels[selected.archiveClass]}</dd></div>}
    </dl>
    {relatedLink && <p className="work-map-link-meta">저장된 연결 · {relatedLink.title}{relatedLink.occurrenceOn && " · " + relatedLink.occurrenceOn}
      {relatedLink.materialCount > 0 && " · 연결 증빙 " + relatedLink.materialCount + "건"}</p>}
    <div className="work-map-actions">
      {calendarIds.has(selected.dutyId) && <button type="button" disabled={lockedUi}
        onClick={() => onOpenDuty(selected.dutyId, selected.date ?? selected.dueOn, selected.childIndex)}>캘린더에서 열기</button>}
      {selected.caseId && <button type="button" disabled={lockedUi} onClick={() => onOpenCase(selected.caseId!, selected.stepKey)}>보관함에서 열기</button>}
      <button type="button" disabled={lockedUi} aria-expanded={editing} onClick={() => setEditing(open => !open)}>
        {selected.dotKey ? "소속 단계의 연결 편집" : "연결 편집"}</button>
      {onRegister && <button type="button" disabled={lockedUi} onClick={() => onRegister({
        section: selected.section, date: selected.date ?? selected.dueOn ?? undefined,
        kind: selected.kind === "occurrence" || selected.kind === "dot" ? "dot" : "bar",
      })}>이 분류에 업무 등록</button>}
    </div>
    {!relatedLink && <WorkMapEvidence key={"own-proof:" + selected.id} node={selected}
      api={api} fileApi={fileApi} active={active} reloadToken={reloadToken} onOpenCase={onOpenCase} />}
    {incomingAttachments.map(link => <WorkMapEvidence key={"linked-proof:" + link.id} node={selected} link={link}
      linkLabel={snapshot.cases.find(row => row.id === link.caseId)?.title} api={api} fileApi={fileApi} active={active}
      reloadToken={reloadToken} onOpenCase={onOpenCase} />)}
    {!!edges.length && <details className="work-map-neighbours"><summary>연결된 업무 {edges.length}건</summary>
      <ul>{edges.map(edge => {
        const parent = edge.childId === selected.id;
        const other = byId.get(parent ? edge.parentId : edge.childId);
        return other && <li key={edge.id}><button type="button" disabled={lockedUi} onClick={() => select(other)}>
          <span>{parent ? "상위" : "하위"}</span> {other.title}{other.date && " · " + other.date}</button></li>;
      })}</ul></details>}
    {editing && <WorkflowMapRelations key={"edit:" + selected.id + (relatedLink?.id ?? "")}
      focus={{ dutyId: selected.dutyId, caseId: selected.caseId, stepKey: selected.stepKey, childIndex: selected.childIndex,
        occurrenceOn: selected.date, linkId: relatedLink?.id }}
      snapshot={snapshot} tasks={availableTasks} cases={cases} api={api} fileApi={fileApi} actorId={actorId} canManage={canManage}
      onPendingChange={pending} locked={locked} onChanged={onChanged} />}
  </section>;

  return <section className="staff-workflow-workspace work-map" aria-label="공유 업무 지도">
    <header className="work-map-heading"><div><h2 ref={mapTitle} tabIndex={-1}>공유 업무 지도</h2>
      <p>최종업무에서 단계와 DOT로 이어지는 경로를 확인하세요.</p></div>
      {onRegister && <button type="button" disabled={lockedUi} onClick={() => onRegister()}>업무 등록</button>}
    </header>
    <div className="work-map-toolbar">
      <label>지도 검색<input type="search" value={query} placeholder="업무명·분류·담당자·날짜" disabled={lockedUi}
        onChange={event => { setQuery(event.currentTarget.value); setGroupLimit(initialGroups); }} /></label>
      <label>업무 범위<select value={filter} disabled={lockedUi} onChange={event => {
        setFilter(event.currentTarget.value as MapFilter); setGroupLimit(initialGroups);
      }}>{Object.entries(filterLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>예정 회차 월<input type="month" value={month} disabled={lockedUi} min="1900-01" max="2200-12"
        onChange={event => { const value = event.currentTarget.value;
          if (event.currentTarget.validity.valid && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) setMonth(value); }} /></label>
    </div>
    {thisRead?.error && <div role="alert" className="work-map-error">{thisRead.error}
      <button type="button" disabled={loading} onClick={() => setRefresh(n => n + 1)}>다시 조회</button></div>}
    {loading && <p role="status">업무 지도를 불러오고 있습니다.</p>}
    {thisRead?.snapshot && <>
      {detailContent}
      {!!visible.length && <div className="work-map-legend" aria-label="연결선 범례">
        <span data-line="recorded">업무 간 연결</span><span data-line="plan">단계·DOT</span><span data-line="muted">날짜별 회차</span>
      </div>}
      <div className="work-map-components">{clusters.map(group => <MapCanvas key={group.id} group={group}
        day={month === today.slice(0, 7) ? today : month + "-01"} query={searched} disabled={lockedUi}
        selectedId={selected?.id} onSelect={select} onSelectEdge={inspectEdge} />)}
        {!!isolates.length && <MapIsolates nodes={isolates} query={searched} disabled={lockedUi} selectedId={selected?.id} onSelect={select} />}
      </div>
      {filtered.length > visible.length && <button type="button" disabled={lockedUi} className="work-map-more"
        onClick={() => setGroupLimit(n => n + initialGroups)}>업무 묶음 더 보기 · 남은 {filtered.length - visible.length}묶음</button>}
      {!filtered.length && <p className="work-map-empty" role="status">{groups.length ? "조건에 맞는 업무가 없습니다." :
        "표시할 업무가 없습니다. 캘린더에 등록한 업무는 여기에서 연결할 수 있습니다."}</p>}
    </>}
  </section>;
}
