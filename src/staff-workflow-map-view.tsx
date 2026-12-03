import { isDutyAssignedTo } from "./shared-duty-assignees";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import type { SharedDuty, SharedDutyScope } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import { projectWorkflowMap, workflowArchiveClassLabels, type WorkflowMapEdge, type WorkflowMapNode, type WorkflowMapSnapshot } from "./staff-workflow-map";
import { MapCanvas, type MapCanvasHandle, MapMark, mapCadence, mapKindNames, mapNodeState } from "./staff-workflow-map-canvas";
import { matchesMapGroup, matchesMapSearch, mapSearchText, workMapGroups, type MapFilter } from "./staff-workflow-map-layout";
import { WorkMapEvidence } from "./staff-workflow-map-evidence";
import { WorkflowMapBandPairEditor, WorkflowMapRelations } from "./staff-workflow-map-relations";
import { WorkMapCalendarRegister, WorkMapNodeActions } from "./work-map-actions";
import { mapBoardGroups, mapBoardPositions, type BoardCoordinates, type MapBoardGroup } from "./staff-workflow-map-boards";
import { workflowMapRegisterPeriods, type WorkflowWhiteboardPatch, type WorkflowWhiteboardState } from "./staff-workflow-whiteboard";
import "./staff-workflow-map-view.css";

type Props = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  tasks: readonly SharedDuty[];
  availableTasks: readonly SharedDuty[];
  cases: readonly WorkflowCaseSummary[];
  scope: SharedDutyScope;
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
  onDutiesChanged: () => void;
  onPendingChange: (pending: boolean) => void;
  active: () => boolean;
  locked?: boolean;
};
const emptySnapshot: WorkflowMapSnapshot = { cases: [], links: [] };
const filterLabels: Record<MapFilter, string> = { all: "모든 업무", expense: "지출 최종업무", general: "기타 업무", unlinked: "연결 대기" };
const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const initialGroups = 6;
const noBoards: WorkflowWhiteboardState[] = [];

export function StaffWorkflowMap({ api, fileApi, tasks, availableTasks, cases, scope, actorId, canManage, focusDutyId, includeAll,
  includeMyCases, onFocusDuty, onOpenCase, onOpenDuty, onRegister, reloadToken, onChanged, onDutiesChanged, onPendingChange, active, locked }: Props) {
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
  const canvas = useRef<MapCanvasHandle>(null);
  const [multi, setMulti] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const [constellation, setConstellation] = useState("");
  const [pair, setPair] = useState<{source: string; target?: string}>();
  const [dropRequest, setDropRequest] = useState(0);
  const [notice, setNotice] = useState("");
  const [boardError, setBoardError] = useState("");
  const [localPositions, setLocalPositions] = useState<BoardCoordinates>({});
  const boardWrite = useRef(false);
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
  const boards = snapshot.whiteboards ?? noBoards;
  const boardGroups = useMemo(() => mapBoardGroups(groups, boards), [groups, boards]);
  const filtered = useMemo(() => boardGroups.filter(({group, names}) => matchesMapGroup(group, filter)
    && (!constellation || names.some(board => board.rootDutyId === constellation))
    && (!searched || names.some(board => mapSearchText(board.title ?? "").includes(searched))
      || group.nodes.some(node => matchesMapSearch(node, searched)))), [boardGroups, filter, constellation, searched]);
  const selectedBoard = selected && filtered.find(({group}) => group.nodes.some(node => node.id === selected.id));
  const visible = useMemo(() => {
    const list = filtered.slice(0, groupLimit);
    if (selectedBoard && !list.includes(selectedBoard)) list.push(selectedBoard);
    return list;
  }, [filtered, groupLimit, selectedBoard]);
  const selectedGroup = selectedBoard?.group;
  const field = useMemo(() => ({id: "whiteboard", nodes: visible.flatMap(({group}) => group.nodes),
    edges: visible.flatMap(({group}) => group.edges), hasExpense: visible.some(({group}) => group.hasExpense),
    recorded: visible.some(({group}) => group.recorded)}), [visible]);
  const selectedNodes = useMemo(() => field.nodes.filter(node =>
    checked.size || multi ? checked.has(node.id) : node.id === selected?.id), [field, checked, selected, multi]);
  const positions = useMemo(() => ({...mapBoardPositions(visible, boards), ...localPositions}), [visible, boards, localPositions]);
  const activeBoard = selectedBoard ?? visible[0];
  const upper = selectedBoard && selected && selected.id === "duty:" + selected.dutyId && selected.kind !== "dot" ? selected : activeBoard?.anchor;
  const namedAnchor = constellation && activeBoard?.group.nodes.find(node => node.id === "duty:" + constellation);
  const nameBoard = namedAnchor && activeBoard ? {...activeBoard, anchor: namedAnchor} : activeBoard;
  const boardName = nameBoard?.names.find(board => board.rootDutyId === nameBoard.anchor.dutyId)?.title ?? "";
  const ownedDuties = useMemo(() => new Set([
    ...availableTasks.filter(row => row.assigneeId === actorId).map(row => row.id),
    ...snapshot.cases.filter(row => row.assigneeId === actorId).map(row => row.id)
  ]), [availableTasks, snapshot.cases, actorId]);
  const dutyRevisions = useMemo(() => new Map([
    ...snapshot.cases.map(row => [row.id, row.dutyRevision] as const),
    ...availableTasks.map(row => [row.id, row.revision] as const)
  ]), [snapshot.cases, availableTasks]);
  const origin = selected && availableTasks.find(row => row.id === selected.dutyId)?.registrationSource;
  const originNode = origin && byId.get(origin.nodeId);
  const edges = selected ? graph.edges.filter(edge => edge.parentId === selected.id || edge.childId === selected.id) : [];
  const relatedLink = selected && choice?.nodeId === selected.id && choice.linkId ?
    snapshot.links.find(link => link.id === choice.linkId) : undefined;
  const pending = useCallback((value: boolean) => { setWriting(value); onPendingChange(value); }, [onPendingChange]);

  function select(node: WorkflowMapNode, linkId?: string) {
    if (lockedUi) return;
    if (pair && !pair.target && !linkId) {
      if (!node.caseId || node.caseId === pair.source || node.id !== "duty:" + node.dutyId ||
          !["band","expense"].includes(node.kind)) {
        setNotice("연결할 다른 띠업무 카드를 선택해 주세요.");
        return;
      }
      setPair({source: pair.source, target: node.caseId});
      setNotice("");
      window.requestAnimationFrame(() => document.getElementById("work-map-pair")?.scrollIntoView({block: "nearest"}));
      return;
    }
    setPair(undefined);
    setChoice({ nodeId: node.id, dutyId: node.dutyId, linkId });
    setEditing(!!linkId);
    onFocusDuty(node.dutyId);
    if (linkId) window.requestAnimationFrame(() => detail.current?.focus());
  }
  function inspectEdge(edge: WorkflowMapEdge) {
    if (edge.relatedBand) {
      const {sourceCaseId, targetCaseId} = edge.relatedBand;
      setPair({source: sourceCaseId, target: targetCaseId});
      setChoice({nodeId: "duty:" + sourceCaseId, dutyId: sourceCaseId});
      onFocusDuty(sourceCaseId);
      window.requestAnimationFrame(() => detail.current?.focus());
      return;
    }
    const node = byId.get(edge.childId);
    if (node && edge.link) select(node, edge.link.id);
  }
  function toggleNode(node: WorkflowMapNode) {
    if (lockedUi) return;
    setChecked(current => {
      const next = new Set(current);
      if (next.has(node.id)) next.delete(node.id); else next.add(node.id);
      return next;
    });
  }
  function dropped(node: WorkflowMapNode, x: number, y: number) {
    if (lockedUi || !document.elementFromPoint(x,y)?.closest("[data-map-register-drop]")) return false;
    if (!checked.has(node.id)) setChecked(new Set([node.id]));
    setDropRequest(n => n + 1);
    return true;
  }
  function canSaveBoard(board: MapBoardGroup) {
    const stored = boards.find(item => item.rootDutyId === board.anchor.dutyId);
    return stored ? stored.canEdit : canManage || ownedDuties.has(board.anchor.dutyId);
  }
  async function saveBoard(change: {board: MapBoardGroup; patch: WorkflowWhiteboardPatch}[], success: string) {
    if (lockedUi || boardWrite.current || !active() || !change.length) return;
    boardWrite.current = true;
    pending(true);
    setBoardError(""); setNotice("");
    try {
      for (const {board,patch} of change) {
        const root = board.anchor.dutyId;
        let revision = boards.find(item => item.rootDutyId === root)?.revision ?? 0;
        const points = patch.positions ?? [];
        for (let offset = 0; offset < Math.max(points.length,1); offset += 500) {
          const saved = await api.map.saveWhiteboard(root, revision,
            patch.positions ? {...patch,positions: points.slice(offset,offset + 500)} : patch);
          if (!active()) return;
          revision = saved.revision;
          if (points.length) setLocalPositions(current => {
            const savedPoints = points.slice(offset, offset + 500);
            if (!savedPoints.some(point => Object.hasOwn(current, point.nodeId))) return current;
            const next = {...current};
            for (const {nodeId} of savedPoints) delete next[nodeId];
            return next;
          });
          setRead(current => current?.api === api && current.snapshot ? {...current, snapshot: {...current.snapshot,
            whiteboards: [...(current.snapshot.whiteboards ?? []).filter(item => item.rootDutyId !== root), saved]}} : current);
        }
      }
      if (active()) setNotice(success);
    } catch (cause) {
      if (active()) {
        setBoardError(cause instanceof Error ? cause.message : "화이트보드 변경을 저장하지 못했습니다.");
        setRefresh(n => n + 1);
      }
    } finally {
      boardWrite.current = false;
      pending(false);
    }
  }
  function moveCards(changed: BoardCoordinates, arranged = false) {
    if (lockedUi || boardWrite.current || !active()) return;
    const edits: {board: MapBoardGroup; patch: WorkflowWhiteboardPatch}[] = [];
    const personal: BoardCoordinates = {};
    for (const board of visible) {
      const shared = canSaveBoard(board);
      const positions = [];
      for (const {id,dutyId} of board.group.nodes) {
        if (!Object.hasOwn(changed,id)) continue;
        const indexed = id.includes("/child:");
        const dutyRevision = dutyRevisions.get(dutyId);
        if (shared && (canManage || ownedDuties.has(dutyId)) && (!indexed || dutyRevision)) {
          positions.push({nodeId:id, ...changed[id], ...(indexed && {dutyRevision})});
        }
        else personal[id] = changed[id];
      }
      if (positions.length) edits.push({board,patch:{positions}});
    }
    if (Object.keys(personal).length) {
      setLocalPositions(current => ({...current, ...personal}));
      setNotice("열람 중인 업무를 내 화면에 배치했습니다.");
    }
    if (edits.length) void saveBoard(edits, (arranged ? "상위업무 기준으로 정렬했습니다." : "카드 위치를 저장했습니다.") +
      (Object.keys(personal).length ? " 열람 권한인 카드의 위치는 내 화면에만 적용됩니다." : ""));
  }
  function afterCreate(nodeId: string) {
    const dutyId = nodeId.split("/")[0].slice(5);
    setQuery(""); setFilter("all"); setConstellation("");
    setChoice({nodeId, dutyId}); setPair(undefined); setEditing(false); onFocusDuty(dutyId);
  }
  function clearChecks() { setChecked(new Set()); setPair(undefined); }
  function clearSelection() {
    if (lockedUi) return;
    setChoice(undefined); setEditing(false); setPair(undefined); onFocusDuty(null);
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
      {origin && <div><dt>등록한 계획</dt><dd>{workflowMapRegisterPeriods[origin.period]} · {origin.anchorOn}</dd></div>}
      {selected.section && <div><dt>대분류</dt><dd>{selected.section}</dd></div>}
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
      {origin && <button type="button" disabled={lockedUi} onClick={() => {
        clearChecks(); setQuery(""); setFilter("all"); setConstellation("");
        const occurrence = /\/date:(\d{4}-\d{2})-\d{2}$/.exec(origin.nodeId);
        if (occurrence) setMonth(occurrence[1]);
        setChoice({nodeId:origin.nodeId, dutyId:origin.sourceDutyId}); onFocusDuty(origin.sourceDutyId);
        if (originNode) canvas.current?.reveal(originNode.id);
      }}>원래 계획 보기</button>}
      {calendarIds.has(selected.dutyId) && <button type="button" disabled={lockedUi}
        onClick={() => onOpenDuty(selected.dutyId, selected.date ?? selected.dueOn, selected.childIndex)}>캘린더에서 열기</button>}
      {selected.caseId && <button type="button" disabled={lockedUi} onClick={() => onOpenCase(selected.caseId!, selected.stepKey)}>보관함에서 열기</button>}
      <button type="button" disabled={lockedUi} aria-expanded={editing} onClick={() => setEditing(open => !open)}>
        {selected.dotKey ? "소속 단계의 연결 편집" : "연결 편집"}</button>
      {selected.caseId && selected.id === "duty:" + selected.dutyId && (selected.kind === "band" || selected.kind === "expense") &&
        <button type="button" disabled={lockedUi} aria-pressed={pair?.source === selected.caseId}
          onClick={() => { setPair({source: selected.caseId!}); setMulti(false); setNotice("화이트보드에서 연결할 상대 띠업무를 선택하세요.");
            canvas.current?.reveal(selected.id);
            document.querySelector(".work-map-components")?.scrollIntoView({block:"nearest"}); }}>
          이 카드에서 연결</button>}
      {onRegister && <button type="button" disabled={lockedUi} onClick={() => onRegister({
        section: selected.section, date: selected.date ?? selected.dueOn ?? undefined,
        kind: selected.kind === "occurrence" || selected.kind === "dot" ? "dot" : "bar",
      })}>이 분류에 업무 등록</button>}
    </div>
    {pair && <div id="work-map-pair"><WorkflowMapBandPairEditor sourceCaseId={pair.source} targetCaseId={pair.target}
      snapshot={snapshot} api={api} fileApi={fileApi} actorId={actorId} canManage={canManage} locked={locked}
      onPendingChange={pending} onChanged={onChanged} onClose={(message?: string) => {setPair(undefined); setNotice(message ?? "");}} /></div>}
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
          <span>{edge.kind === "related" ? "관련" : parent ? "상위" : "하위"}</span> {other.title}{other.date && " · " + other.date}</button></li>;
      })}</ul></details>}
    {editing && <WorkflowMapRelations key={"edit:" + selected.id + (relatedLink?.id ?? "")}
      focus={{ dutyId: selected.dutyId, caseId: selected.caseId, stepKey: selected.stepKey, childIndex: selected.childIndex,
        occurrenceOn: selected.date, linkId: relatedLink?.id }}
      snapshot={snapshot} tasks={availableTasks} cases={cases} api={api} fileApi={fileApi} actorId={actorId} canManage={canManage}
      onPendingChange={pending} locked={locked} onChanged={onChanged} />}
  </section>;

  return <section className="staff-workflow-workspace work-map" aria-label="공유 업무 지도">
    <header className="work-map-heading"><div><h2 ref={mapTitle} tabIndex={-1}>공유 업무 지도</h2>
      <p>카드를 끌어 배치하고 Ctrl 또는 ⌘를 누른 채 클릭해 함께 등록할 업무를 선택하세요.</p></div>
      {onRegister && <button type="button" disabled={lockedUi} onClick={() => onRegister()}>업무 등록</button>}
    </header>
    <div className="work-map-toolbar">
      <label>지도 검색<input type="search" value={query} placeholder="업무명·분류·담당자·날짜" disabled={lockedUi}
        onChange={event => { setQuery(event.currentTarget.value); setGroupLimit(initialGroups); clearChecks(); }} /></label>
      <label>업무 범위<select value={filter} disabled={lockedUi} onChange={event => {
        setFilter(event.currentTarget.value as MapFilter); setGroupLimit(initialGroups); clearChecks();
      }}>{Object.entries(filterLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>예정 회차 월<input type="month" value={month} disabled={lockedUi} min="1900-01" max="2200-12"
        onChange={event => { const value = event.currentTarget.value;
          if (event.currentTarget.validity.valid && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) { setMonth(value); clearChecks(); } }} /></label>
    </div>
    {thisRead?.error && <div role="alert" className="work-map-error">{thisRead.error}
      <button type="button" disabled={loading} onClick={() => setRefresh(n => n + 1)}>다시 조회</button></div>}
    {loading && <p role="status">업무 지도를 불러오고 있습니다.</p>}
    {thisRead?.snapshot && <>
      <div className="work-map-board-bar">
        <div className="work-map-board-title"><h3>화이트보드</h3>
          {boards.some(board => board.title && byId.has("duty:" + board.rootDutyId)) &&
            <label>별자리<select value={constellation} disabled={lockedUi} onChange={event => {
              const id = event.target.value; setConstellation(id); setQuery(""); setFilter("all"); clearChecks();
              setGroupLimit(initialGroups); setChoice(undefined); onFocusDuty(id || null);
            }}><option value="">전체 지도</option>{boards.filter(board => board.title && byId.has("duty:" + board.rootDutyId))
              .map(board => <option key={board.rootDutyId} value={board.rootDutyId}>{board.title}</option>)}</select></label>}
        </div>
        <div className="work-map-board-tools">
          <button type="button" disabled={lockedUi} aria-pressed={multi} onClick={() => {setMulti(open => !open); setPair(undefined);}}>여러 개 선택</button>
          <button type="button" disabled={lockedUi || !upper} title={upper?.title}
            onClick={() => { const result = canvas.current?.arrange(upper?.id); if (result) moveCards(result,true); }}>상위업무 기준 정렬</button>
        </div>
      </div>
      <WorkMapNodeActions api={api} scope={scope} selected={selected || null} snapshot={snapshot} tasks={availableTasks}
        canManage={canManage} locked={lockedUi} onPendingChange={pending} onChanged={onDutiesChanged} onCreated={afterCreate} />
      <WorkMapCalendarRegister api={api} nodes={field.nodes} tasks={availableTasks} selectedNodes={selectedNodes} today={today}
        locked={lockedUi} onChanged={onDutiesChanged} onPendingChange={pending} dropRequest={dropRequest}
        onSelectDropped={ids => setChecked(new Set(ids))} />
      {(notice || boardError) && <p className={boardError ? "work-map-error" : "work-map-message"} role={boardError ? "alert" : "status"}>{boardError || notice}</p>}
      {!!visible.length && <div className="work-map-legend" aria-label="연결선 범례">
        <span data-line="recorded">상하위 업무</span><span data-line="plan">단계·DOT</span>
        <span data-line="related">관련 띠업무</span><span data-line="muted">날짜별 회차</span>
      </div>}
      <div className="work-map-components">{!!field.nodes.length && <MapCanvas group={field} canvasRef={canvas}
        day={month === today.slice(0, 7) ? today : month + "-01"} query={searched} disabled={lockedUi}
        positions={positions} checkedIds={checked} multiSelect={multi} onToggle={toggleNode} layoutRootId={upper?.id}
        onMove={moveCards} onDropNode={dropped} selectedId={selected?.id} onSelect={select} onSelectEdge={inspectEdge} />}</div>
      {detailContent}
      {nameBoard && <ConstellationName key={nameBoard.anchor.dutyId + "/" + boardName} title={boardName} root={nameBoard.anchor.title}
        locked={lockedUi} editable={canSaveBoard(nameBoard)} onSave={title => void saveBoard([{board:nameBoard,patch:{title}}],"별자리 이름을 저장했습니다.")} />}
      {filtered.length > visible.length && <button type="button" disabled={lockedUi} className="work-map-more"
        onClick={() => setGroupLimit(n => n + initialGroups)}>업무 묶음 더 보기 · 남은 {filtered.length - visible.length}묶음</button>}
      {!filtered.length && <p className="work-map-empty" role="status">{groups.length ? "조건에 맞는 업무가 없습니다." :
        "표시할 업무가 없습니다. 캘린더에 등록한 업무는 여기에서 연결할 수 있습니다."}</p>}
    </>}
  </section>;
}


function ConstellationName({title,root,locked,editable,onSave}: {
  title: string; root: string; locked: boolean; editable: boolean; onSave: (value: string | null) => void;
}) {
  const [name,setName] = useState(title);
  if (!editable) return title ? <p className="work-map-message">{root} · {title}</p> : null;
  return <form className="work-map-board-name" onSubmit={event => {event.preventDefault(); onSave(name.trim() || null);}}>
    <label>별자리 이름<input value={name} maxLength={120} placeholder={root} disabled={locked} onChange={event => setName(event.target.value)} /></label>
    <button type="submit" disabled={locked || name.trim() === title}>이름 저장</button>
  </form>;
}
