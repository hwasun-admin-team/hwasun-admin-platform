import { workflowIdLabel } from "./workflow-id-label";
import { useWorkMapDotPreview } from "./use-work-map-dot-preview";
import { useResultNotice } from "./status-toast-view";
import { isDutyAssignedTo } from "./shared-duty-assignees";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import type { createSharedDutyApi, SharedDuty, SharedDutyScope } from "./shared-staff-duty-api";
import { reserveStaffWorkflowRequest, type createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { WorkMapProcedureDefault, type MapRegistrationContext, type SaveMapProcedure } from "./work-map-procedure-default";
import type { WorkflowCaseSummary, WorkflowProcedureTemplate } from "./staff-workflow-model";
import { mapDuplicateNumbers, mapEvidenceCaption, projectWorkflowMap, workflowArchiveClassLabels, type WorkflowMapEdge, type WorkflowMapNode, type WorkflowMapSnapshot } from "./staff-workflow-map";
import { boardImpact, mapDescendantLabel } from "./staff-workflow-map-geometry";
import { mapCategoryChoices, mapClassifications, mapMiddleOptions, scopeMapBoard } from "./staff-workflow-map-categories";
import type { RailBoardTemplate } from "./shared-duty-board-defaults";
import type { ChartOrientation } from "./staff-workflow-map-chart-layout";
import { MapCanvas, type MapCanvasHandle, MapMark, mapCadence, mapKindName, mapNodeState } from "./staff-workflow-map-canvas";
import { matchesMapGroup, mapSearchRank, mapSearchText, workMapGroups, type MapFilter } from "./staff-workflow-map-layout";
import { WorkMapMeeting } from "./staff-workflow-map-meeting";
import { WorkMapEvidence } from "./staff-workflow-map-evidence";
import { WorkMapMaterials } from "./staff-workflow-map-materials";
import { WorkflowReferenceFiles } from "./workflow-reference-files";
import { WorkMapSelectionRelations } from "./work-map-selection-relations";
import { WorkflowMapBandPairEditor, WorkflowMapRelations } from "./staff-workflow-map-relations";
import { WorkMapCalendarRegister, WorkMapNodeActions } from "./work-map-actions";
import { useMapBoardPositions } from "./use-map-board-positions";
import { mapBoardGroups, type BoardCoordinates, type MapBoardGroup } from "./staff-workflow-map-boards";
import { validWorkflowMapNodeId, workflowMapRegisterPeriods, type WorkflowWhiteboardPatch, type WorkflowWhiteboardState } from "./staff-workflow-whiteboard";
import { useWorkMapFullView } from "./use-work-map-full-view";
import { WorkMapBandIndex } from "./work-map-band-index";
import { WorkMapPresets } from "./work-map-presets";
import { MapExpenditureField, WorkMapInspectorFields } from "./work-map-inspector-fields";
import type { BoardArrangement } from "./staff-workflow-map-arrange";
import { createMapRenamer, type MapPlanEdit } from "./work-map-rename";
import { useWorkMapSelection } from "./use-work-map-selection";
import "./staff-workflow-map-view.css";
import "./staff-workflow-filters.css";

type Props = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  dutyApi: ReturnType<typeof createSharedDutyApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  tasks: readonly SharedDuty[];
  availableTasks: readonly SharedDuty[];
  boardEntries: readonly RailBoardTemplate[];
  calendarSections: readonly {title:string}[];
  categoryByDuty: ReadonlyMap<string, string>;
  middleTitles: ReadonlyMap<string, string>;
  cases: readonly WorkflowCaseSummary[];
  scope: SharedDutyScope;
  actorId: string;
  canManage: boolean;
  focusDutyId: string | null;
  meetingIds: ReadonlySet<string>;
  meetingScope: string;
  onPreviewDuty: (id: string, opener: HTMLButtonElement) => void;
  includeAll?: boolean;
  includeMyCases?: boolean;
  onFocusDuty: (id: string | null) => void;
  onOpenCase: (id: string, stepKey?: string) => void;
  onOpenDuty: (id: string, occurrenceOn?: string | null, childIndex?: number | null, stepKey?: string) => void;
  onRegister?: (context?: MapRegistrationContext) => void;
  procedures: WorkflowProcedureTemplate[];
  onSaveProcedure?: SaveMapProcedure;
  proceduresUnavailable: boolean;
  previewProcedures: (task: SharedDuty) => readonly WorkflowProcedureTemplate[] | undefined;
  onProcedureSaved: (row: WorkflowProcedureTemplate) => void;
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

type MapChoice = {nodeId:string; dutyId:string; linkId?:string; dutyRevision?:number; created?:boolean};

function initialChoice(dutyId: string | null): MapChoice | undefined {
  const params = new URLSearchParams(location.search);
  const id = params.get("dutyMapNode");
  if (!dutyId || !validWorkflowMapNodeId(id) || id.split("/")[0] !== "duty:" + dutyId) return;
  const revision = Number(params.get("dutyMapNodeRevision"));
  if (id.includes("/child:") && (!Number.isSafeInteger(revision) || revision < 1)) return;
  return {nodeId:id, dutyId, dutyRevision:revision || undefined};
}

const noLayoutGroups: MapBoardGroup[] = [];

export function StaffWorkflowMap({ api, dutyApi, fileApi, tasks, availableTasks, categoryByDuty, middleTitles, boardEntries, calendarSections, cases, scope, actorId, canManage, focusDutyId, includeAll,
  meetingIds, meetingScope, onPreviewDuty, includeMyCases, onFocusDuty, onOpenCase: openCase, onOpenDuty: openDuty, onRegister: register, procedures, proceduresUnavailable, previewProcedures, onSaveProcedure, onProcedureSaved, reloadToken, onChanged, onDutiesChanged, onPendingChange, active, locked }: Props) {
  const [read, setRead] = useState<{ api: typeof api; snapshot?: WorkflowMapSnapshot; readAt?: number; error?: string }>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const today = seoulToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<MapFilter>("all");
  const [groupLimit, setGroupLimit] = useState(initialGroups);
  const [choice, setChoice] = useState<MapChoice | undefined>(() => initialChoice(focusDutyId));
  const [editing, setEditing] = useState(false);
  const [writing, setWriting] = useState(false);
  const canvas = useRef<MapCanvasHandle>(null);
  const [jump, setJump] = useState<{id: string}>();
  const [multi, setMulti] = useState(false);
  const [mode, setMode] = useState<"board" | "chart">(() =>
    new URLSearchParams(location.search).get("dutyMapView") === "board" ? "board" : "chart");
  const full = useWorkMapFullView();
  const [showTools, setShowTools] = useState(false);
  const onOpenCase: Props["onOpenCase"] = (...args) => { full.setExpanded(false); openCase(...args); };
  const onOpenDuty: Props["onOpenDuty"] = (...args) => { full.setExpanded(false); openDuty(...args); };
  const onRegister = register && ((context?: MapRegistrationContext) => { full.setExpanded(false); register(context); });
  const chartAccountKey = JSON.stringify([scope.projectId, scope.userId]);
  const directionKey = "staff-workflow:chart-direction:v1:" + chartAccountKey;
  const [orientation, setOrientation] = useState<ChartOrientation>(() => {
    try { return localStorage.getItem(directionKey) === "vertical" ? "vertical" : "horizontal"; }
    catch { return "horizontal"; }
  });
  function changeOrientation(direction: ChartOrientation) {
    setOrientation(direction);
    try { localStorage.setItem(directionKey, direction); }
    catch { /* The selected direction still applies for this session. */ }
  }
  const [panelOpen, setPanelOpen] = useState(!!focusDutyId);
  const dotDialog = useRef<HTMLDialogElement>(null);
  const [discard, setDiscard] = useState(false);
  const resume = useRef<HTMLButtonElement>(null);
  const backdrop = useRef(false);
  const openTimer = useRef<number | undefined>(undefined);
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => () => window.clearTimeout(openTimer.current), []);
  const [groupScope, setGroupScope] = useState("");
  const [sectionScope, setSectionScope] = useState("");
  const [middleScope, setMiddleScope] = useState("");
  const hasMapFilters = !!(query || filter !== "all" || groupScope || sectionScope || middleScope);
  const createdInScope = useRef<string | undefined>(undefined);
  const [pair, setPair] = useState<{source: string; target?: string}>();
  const [dropRequest, setDropRequest] = useState(0);
  const [notice, setNotice, toastMode] = useResultNotice();
  const [boardError, setBoardError] = useState("");
  const [arrangedView, setArrangedView] = useState<BoardArrangement>();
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
    void api.map.overview().then(snapshot => {
      if (current && active()) setRead({ api, snapshot, readAt: Date.now() });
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
  const classification = useMemo(() => mapClassifications(graph.nodes, availableTasks, categoryByDuty, middleTitles, cases, procedures),
    [graph.nodes, availableTasks, categoryByDuty, middleTitles, cases, procedures]);
  useEffect(() => {
    if (!createdInScope.current) return;
    const item = classification.get(createdInScope.current);
    if (item) {
      createdInScope.current = undefined;
      setSectionScope(item.sectionKey); setMiddleScope(middle => middle ? item.middleKey : "");
    }
  }, [classification]);
  const categories = useMemo(() => mapCategoryChoices(classification, boardEntries, calendarSections, procedures),
    [classification, boardEntries, calendarSections, procedures]);
  const sectionOptions = [...categories.sections.values()].sort((a,b) => a.section.localeCompare(b.section, "ko"));
  const currentSection = categories.sections.get(sectionScope);
  const currentMiddles = currentSection && categories.middles.get(currentSection.sectionKey);
  const currentMiddle = currentMiddles?.get(middleScope);
  const middleOptions = useMemo(() => mapMiddleOptions(currentMiddles), [currentMiddles]);
  const selectedSection = currentSection?.section;
  const selectedMiddle = currentMiddle?.middle ?? undefined;
  const selectedBoardTaskId = selectedMiddle ? currentMiddle?.boardTaskId : undefined;
  const byId = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes]);
  const duplicateNumbers = useMemo(() => mapDuplicateNumbers(graph.nodes), [graph.nodes]);
  const calendarIds = useMemo(() => new Set(availableTasks.map(task => task.id)), [availableTasks]);
  const dutyRevisions = useMemo(() => new Map([
    ...snapshot.cases.map(row => [row.id, row.dutyRevision] as const),
    ...availableTasks.map(row => [row.id, row.revision] as const)
  ]), [snapshot.cases, availableTasks]);
  const selected = focusDutyId ? choice?.dutyId === focusDutyId
    ? (!choice.dutyRevision || choice.dutyRevision === dutyRevisions.get(focusDutyId) ? byId.get(choice.nodeId) : undefined)
    : byId.get("duty:" + focusDutyId) : undefined;
  useEffect(() => {
    const frame = dock.current;
    if (panelOpen && selected && !dotDialog.current && frame && getComputedStyle(frame).overflowX === "auto") {
      frame.scrollTo({left:frame.clientWidth});
    }
  }, [panelOpen, selected?.id]);
  const searched = mapSearchText(query);
  const boards = snapshot.whiteboards ?? noBoards;
  const boardHeaders = useMemo(() => new Map(boards.map(item => [item.rootDutyId, item])), [boards]);
  const boardGroups = useMemo(() => mapBoardGroups(groups, boards), [groups, boards]);
  const scopedBoards = useMemo(() => boardGroups.flatMap(board =>
    scopeMapBoard(board, classification, sectionScope, middleScope) ?? []),
    [boardGroups, classification, sectionScope, middleScope]);
  const choices = useMemo(() => scopedBoards.flatMap(({anchor, names}) =>
    names.length ? names.map(board => ({id:board.rootDutyId, title:board.title!})) : [{id:anchor.dutyId, title:anchor.title}]), [scopedBoards]);
  const filtered = useMemo(() => {
    const rank = mapSearchRank(searched);
    return scopedBoards.flatMap(board => {
      const {group, names, anchor} = board;
      if (!matchesMapGroup(group, filter) || groupScope && anchor.dutyId !== groupScope &&
        !names.some(name => name.rootDutyId === groupScope) && !group.nodes.some(node => node.id === "duty:" + groupScope)) return [];
      let score = searched ? Infinity : 0;
      if (searched) {
        for (const name of names) score = Math.min(score,rank(name.title ?? ""));
        for (const node of group.nodes) {
          const category = classification.get(node.id);
          score = Math.min(score,rank(node.title,node.section,node.assigneeName,node.date,node.startOn,node.dueOn,category?.section,category?.middle));
          if (!score) break;
        }
      }
      return Number.isFinite(score) ? [{board,score}] : [];
    }).sort((a,b) => a.score-b.score).map(row=>row.board);
  }, [scopedBoards, filter, groupScope, searched, classification]);
  const selectedBoard = selected && filtered.find(({group}) => group.nodes.some(node => node.id === selected.id));
  const visible = useMemo(() => {
    if (mode === "chart") return filtered;
    const list = filtered.slice(0, groupLimit);
    if (selectedBoard && !list.includes(selectedBoard)) list.push(selectedBoard);
    return list;
  }, [filtered, groupLimit, selectedBoard, mode]);
  const boardByNode = useMemo(() => {
    const result = new Map<string, MapBoardGroup>();
    for (const board of visible) for (const node of board.group.nodes) result.set(node.id, board);
    return result;
  }, [visible]);
  const previewEnabled = mode === "chart" && orientation === "vertical" && !multi && !pair && !editing && !lockedUi && !(panelOpen && selectedBoard);
  const preview = useWorkMapDotPreview(previewEnabled, [sectionScope,middleScope,groupScope,filter,searched,month].join("/"), detail);
  const previewNode = preview.anchor && byId.get(preview.anchor.dataset.nodeId ?? "");
  const inspected = previewNode ?? selected;
  function closePreview() {
    preview.anchor?.focus({preventScroll:true});
    preview.dismiss();
  }
  const field = useMemo(() => ({id: "whiteboard", nodes: visible.flatMap(({group}) => group.nodes),
    edges: visible.flatMap(({group}) => group.edges), hasExpense: visible.some(({group}) => group.hasExpense),
    recorded: visible.some(({group}) => group.recorded)}), [visible]);
  const selection = useWorkMapSelection(byId, selectedBoard ? selected : undefined, multi, availableTasks, snapshot);
  const {checked, selectedNodes} = selection;
  const renamer = useMemo(() => createMapRenamer({api, dutyApi, scope, canManage, tasks:availableTasks, snapshot}),
    [api, dutyApi, scope, canManage, availableTasks, snapshot]);
  // A category slice can omit the anchor (or a formerly separate board). Read
  // positions from the original authorized board, then render only matching cards.
  const layoutGroups = useMemo(() => {
    if (mode !== "board") return noLayoutGroups;
    if (!currentSection) return visible;
    const ids = new Set(visible.map(board => board.group.id));
    return boardGroups.filter(board => ids.has(board.group.id));
  }, [mode, currentSection, visible, boardGroups]);
  const layout = useMapBoardPositions(api.map, layoutGroups, boards, snapshot.cases, availableTasks);
  useLayoutEffect(() => {
    if (!jump || selected?.id !== jump.id || !boardByNode.has(jump.id)) return;
    canvas.current?.focus(jump.id);
    if (!layout.loading || layout.error) setJump(undefined);
  }, [jump, selected?.id, boardByNode, layout.loading, layout.error]);
  const positions = useMemo(() => ({...layout.positions, ...localPositions}), [layout.positions, localPositions]);
  const activeBoard = selectedBoard ?? visible[0];
  const upper = selectedBoard && selected && selected.id === "duty:" + selected.dutyId && selected.kind !== "dot" ? selected : activeBoard?.group.nodes.find(node => node.id === activeBoard.anchor.id)
      ?? activeBoard?.group.nodes.find(node => node.id === "duty:" + node.dutyId && (node.kind === "band" || node.kind === "expense"))
      ?? activeBoard?.group.nodes[0];
  const arrangeRoot = selectedBoard && selected && (selected.kind === "band" || selected.kind === "expense") ? selected : undefined;
  useLayoutEffect(() => {
    if (!arrangedView || (layout.loading && !layout.error)) return;
    if (!layout.error && mode === "board" && arrangeRoot?.id === arrangedView.rootId) canvas.current?.revealArrangement(arrangedView);
    setArrangedView(undefined);
  }, [arrangedView, mode, arrangeRoot?.id, layout.loading, layout.error]);
  const namedAnchor = groupScope && activeBoard?.group.nodes.find(node => node.id === "duty:" + groupScope);
  const nameBoard = namedAnchor && activeBoard ? {...activeBoard, anchor: namedAnchor} : activeBoard;
  const boardName = nameBoard?.names.find(board => board.rootDutyId === nameBoard.anchor.dutyId)?.title ?? "";
  const ownedDuties = useMemo(() => new Set([
    ...availableTasks.filter(row => row.assigneeId === actorId).map(row => row.id),
    ...snapshot.cases.filter(row => row.assigneeId === actorId).map(row => row.id)
  ]), [availableTasks, snapshot.cases, actorId]);
  const origin = inspected && availableTasks.find(row => row.id === inspected.dutyId)?.registrationSource;
  const originNode = origin && byId.get(origin.nodeId);
  // Keep neighbouring categories reachable from either end, even under a category filter.
  const inspectedImpact = useMemo(() => inspected && boardImpact(graph, inspected.id), [graph, inspected]);
  const edges = inspectedImpact?.direct ?? [];
  const relatedLink = inspected && choice?.nodeId === inspected.id && choice.linkId ?
    snapshot.links.find(link => link.id === choice.linkId) : undefined;
  const pending = useCallback((value: boolean) => { setWriting(value); onPendingChange(value); }, [onPendingChange]);

  function closeInspector() {
    preview.dismiss();
    window.clearTimeout(openTimer.current);
    setDiscard(false);
    setPanelOpen(false);
    dock.current?.scrollTo({left:0});
  }
  function showInspector(immediate = false) {
    window.clearTimeout(openTimer.current);
    const open = () => setPanelOpen(true);
    if (immediate || panelOpen) open();
    else openTimer.current = window.setTimeout(open, 420);
  }
  function focusNode(node: WorkflowMapNode, linkId?: string) {
    const dutyRevision = node.childIndex == null ? undefined : dutyRevisions.get(node.dutyId);
    setChoice({nodeId:node.id, dutyId:node.dutyId, linkId, dutyRevision});
    onFocusDuty(node.dutyId);
    if (node.id !== "duty:" + node.dutyId) {
      const url = new URL(location.href);
      url.searchParams.set("dutyMapNode", node.id);
      if (dutyRevision) url.searchParams.set("dutyMapNodeRevision", String(dutyRevision));
      history.replaceState(history.state, "", url);
    }
  }
  function jumpToBand(node: WorkflowMapNode) {
    if (lockedUi) return;
    closeInspector();
    setEditing(false);
    focusNode(node);
    setJump({id:node.id});
  }
  function changeMode(next: "board" | "chart") {
    if (lockedUi || mode === next) return;
    closeInspector();
    setMode(next);
    const url = new URL(location.href);
    url.searchParams.set("dutyMapView", next);
    window.history.replaceState(history.state, "", url);
  }
  async function rename(node: WorkflowMapNode, title: string, plan?: MapPlanEdit) {
    if (lockedUi || !active()) throw new Error("업무 정보를 다시 확인해 주세요.");
    pending(true);
    try { await renamer.rename(node, title, plan); }
    finally { pending(false); if (active()) onDutiesChanged(); }
  }

  function select(node: WorkflowMapNode, linkId?: string, keyboard = false) {
    if (lockedUi) return;
    if (pair && !pair.target && !linkId) {
      if (!node.caseId || node.caseId === pair.source || node.id !== "duty:" + node.dutyId ||
          !["band","expense"].includes(node.kind)) {
        setNotice("연결할 다른 띠 업무 카드를 선택해 주세요.");
        return;
      }
      setPair({source: pair.source, target: node.caseId});
      showInspector(true);
      setNotice("");
      window.requestAnimationFrame(() => document.getElementById("work-map-pair")?.scrollIntoView({block: "nearest"}));
      return;
    }
    const destination = classification.get(node.id);
    if (destination && currentSection && (destination.sectionKey !== currentSection.sectionKey ||
      currentMiddle && destination.middleKey !== currentMiddle.middleKey)) {
      setSectionScope(destination.sectionKey);
      setMiddleScope(currentMiddle ? destination.middleKey : "");
      setGroupScope(""); setQuery(""); setFilter("all"); setGroupLimit(initialGroups);
    }
    setPair(undefined);
    setEditing(!!linkId);
    preview.dismiss();
    showInspector(!!linkId || keyboard);
    focusNode(node, linkId);
    if (linkId || keyboard) window.requestAnimationFrame(() => {
      if (!dotDialog.current) detail.current?.focus();
    });
  }
  function inspectEdge(edge: WorkflowMapEdge) {
    if (edge.dotReference) {
      setPair(undefined); closeInspector(); setMulti(true);
      selection.pick([edge.parentId,edge.childId]);
      requestAnimationFrame(() => dock.current?.querySelector(".work-map-selection-relations")?.scrollIntoView({block:"nearest"}));
      return;
    }
    if (edge.relatedBand) {
      const {sourceCaseId, targetCaseId} = edge.relatedBand;
      setPair({source: sourceCaseId, target: targetCaseId});
      showInspector(true);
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
    closeInspector();
    selection.toggle(node);
  }
  function dropped(node: WorkflowMapNode, x: number, y: number) {
    if (lockedUi || !document.elementFromPoint(x,y)?.closest("[data-map-register-drop]")) return false;
    if (!checked.has(node.id)) selection.pick([node.id]);
    setDropRequest(n => n + 1);
    return true;
  }
  function canSaveBoard(board: MapBoardGroup) {
    const stored = boardHeaders.get(board.anchor.dutyId);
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
        let revision = boardHeaders.get(root)?.revision ?? 0;
        const points = patch.positions ?? [];
        for (let offset = 0; offset < Math.max(points.length,1); offset += 500) {
          const part = patch.positions ? {...patch, positions: points.slice(offset, offset + 500)} : patch;
          const saved = await api.map.saveWhiteboardPatch(root, revision, part);
          if (!active()) return;
          layout.accept(root, revision, part, saved);
          if (saved.replayed && saved.revision > revision + 1 && offset + 500 < points.length) {
            throw new Error("다른 직원이 이 배치를 변경했습니다. 최신 위치에서 다시 정렬해 주세요.");
          }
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
      if (active()) { setNotice(success, true); return true; }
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
  async function moveCards(changed: BoardCoordinates, arranged = false) {
    if (layout.loading || lockedUi || boardWrite.current || !active()) return;
    const movedByBoard = new Map<MapBoardGroup, {nodeId:string; x:number; y:number; dutyRevision?:number}[]>();
    const personal: BoardCoordinates = {};
    for (const [id, point] of Object.entries(changed)) {
      const board = boardByNode.get(id), node = byId.get(id);
      if (!board || !node) continue;
      const before = positions[id];
      if (before && before.x === point.x && before.y === point.y) continue;
      const indexed = node.childIndex != null;
      const dutyRevision = dutyRevisions.get(node.dutyId);
      if (canSaveBoard(board) && (canManage || ownedDuties.has(node.dutyId)) && (!indexed || dutyRevision)) {
        const moved = movedByBoard.get(board) ?? [];
        moved.push({nodeId:id, ...point, ...(indexed && {dutyRevision})});
        movedByBoard.set(board, moved);
      } else personal[id] = point;
    }
    const edits = [...movedByBoard].map(([board, positions]) => ({board, patch:{positions}}));
    if (Object.keys(personal).length) {
      setLocalPositions(current => ({...current, ...personal}));
      setNotice("열람 중인 업무를 내 화면에 배치했습니다.", true);
    }
    if (arranged && !edits.length && !Object.keys(personal).length) setNotice("이미 정렬된 상태입니다.", true);
    if (edits.length) return saveBoard(edits, (arranged ? "선택한 띠 업무를 중심으로 정렬했습니다." : "카드 위치를 저장했습니다.") +
      (Object.keys(personal).length ? " 열람 권한인 카드의 위치는 내 화면에만 적용됩니다." : ""));
    return true;
  }
  async function arrangeSelection() {
    if (!arrangeRoot || lockedUi) return;
    const result = canvas.current?.arrange(arrangeRoot.id);
    if (!result) { setNotice("이 업무를 정렬할 공간을 찾지 못했습니다."); return; }
    if (result.ids.length === 1) {
      setNotice("함께 정렬할 항목이 없습니다.");
      setArrangedView(result);
    } else if (await moveCards(result.coordinates, true) && active()) {
      setArrangedView(result);
    }
  }
  function afterCreate(nodeId: string, dutyRevision?: number) {
    const dutyId = nodeId.split("/")[0].slice(5);
    createdInScope.current = sectionScope ? nodeId : undefined;
    setQuery(""); setFilter("all"); setGroupScope("");
    setChoice({nodeId, dutyId, dutyRevision, created:true}); setPair(undefined); setEditing(false); onFocusDuty(dutyId);
    setMulti(false);
    setJump({id:nodeId});
    showInspector(true);
    if (nodeId !== "duty:" + dutyId) {
      const url = new URL(location.href);
      url.searchParams.set("dutyMapNode", nodeId);
      if (dutyRevision) url.searchParams.set("dutyMapNodeRevision", String(dutyRevision));
      history.replaceState(history.state, "", url);
    }
  }
  function resetViewFocus() { closeInspector(); setPair(undefined); }
  function clearMapFilters() {
    createdInScope.current = undefined;
    setQuery(""); setFilter("all");
    setSectionScope(""); setMiddleScope(""); setGroupScope("");
    setGroupLimit(initialGroups);
    searchInput.current?.focus();
  }
  function changeCategory(section: string, middle: string) {
    createdInScope.current = undefined;
    setSectionScope(section); setMiddleScope(middle); setGroupScope(""); setGroupLimit(initialGroups);
    setChoice(undefined); onFocusDuty(null); resetViewFocus();
  }
  function clearSelection() {
    if (lockedUi) return;
    closeInspector(); setChoice(undefined); setEditing(false); setPair(undefined); onFocusDuty(null);
    const id = selected?.id;
    window.requestAnimationFrame(() => {
      const button = id && dock.current?.querySelector<HTMLButtonElement>('button[data-node-id="' + CSS.escape(id) + '"]');
      if (button) { button.focus({preventScroll:true}); preview.dismiss(); }
      else mapTitle.current?.focus();
    });
  }
  function closeDot() {
    if (lockedUi) return;
    if (discard) { setDiscard(false); return; }
    if (detail.current?.querySelector("[data-map-unsaved]")) setDiscard(true);
    else clearSelection();
  }
  const incomingAttachments = relatedLink ? [relatedLink] : inspected && (inspected.kind === "occurrence" || inspected.childIndex != null || !inspected.caseId)
    ? edges.flatMap(edge => edge.childId === inspected.id && edge.link && edge.link.materialCount > 0 ? [edge.link] : []) : [];
  const selectedCase = inspected?.caseId ? snapshot.cases.find(row => row.id === inspected.caseId) : undefined;
  const selectedCategory = inspected && classification.get(inspected.id);
  const selectedHistory = selectedCase && cases.find(row => row.id === selectedCase.id);
  const materialCase = !previewNode && selectedCase?.stages.length &&
    (inspected?.kind === "stage" || inspected?.id === "duty:" + selectedCase.id) ? selectedCase : undefined;
  const sourceProcedureId = selectedHistory?.mapProcedureId ?? selectedHistory?.templateId;
  const sourceProcedure = sourceProcedureId && procedures.find(row => row.id === sourceProcedureId && row.middleTitle);
  const matchingProcedure = sourceProcedure && (selectedCategory?.boardTaskId
    ? selectedCategory.boardTaskId === sourceProcedure.boardTaskId : !selectedCategory || sourceProcedure.section === selectedCategory.section)
    ? sourceProcedure : undefined;
  const registrationMiddle = selectedCategory?.middle || matchingProcedure?.middleTitle || selectedCase?.title;
  const registrationBoard = selectedCategory?.boardTaskId ?? matchingProcedure?.boardTaskId;
  const archiveContext = inspected && (inspected.stepKey || inspected.id === "duty:" + inspected.dutyId)
    ? { caseId: inspected.dutyId, stepKey: inspected.stepKey, dotKey: inspected.dotKey } : null;
  const linkedEvidence = inspected && incomingAttachments.map(link => <WorkMapEvidence key={"linked-proof:" + link.id} node={inspected}
    link={link} linkLabel={snapshot.cases.find(row => row.id === link.caseId)?.title} api={api} fileApi={fileApi} active={active}
    reloadToken={reloadToken} onOpenCase={onOpenCase} />);
  const dotParent = (inspected?.kind === "dot" || inspected?.childIndex != null) && byId.get("duty:" + inspected.dutyId);
  const dotStage = inspected?.kind === "dot" && selectedCase?.stages.find(stage => stage.key === inspected.stepKey);
  // Hover stays non-modal. Creating a card keeps focus on the board for the
  // next quick action. Only opening a DOT's details takes over the top layer.
  const modalId = panelOpen && !previewNode && !choice?.created && inspected?.kind === "dot"
    && thisRead?.snapshot && boardByNode.has(inspected.id) ? inspected.id : null;
  useLayoutEffect(() => {
    const dialog = dotDialog.current;
    if (!modalId || !dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [modalId]);
  useLayoutEffect(() => {
    if (discard) resume.current?.focus({preventScroll:true});
  }, [discard]);
  const detailContent = inspected && boardByNode.has(inspected.id) && thisRead?.snapshot && <section key={inspected.id} ref={detail} tabIndex={-1}
    className="work-map-inspector" id={preview.panelId} data-dot-preview={previewNode ? true : undefined}
    aria-label={previewNode ? (inspected.childIndex != null ? "체크 항목 미리보기" : "점 업무 미리보기") : "선택한 업무"}
    onPointerEnter={previewNode ? preview.hold : undefined} onPointerLeave={previewNode ? preview.leave : undefined}
    onFocusCapture={previewNode ? preview.hold : undefined} onBlurCapture={previewNode ? preview.leave : undefined}
    onKeyDown={event => {
      if (!modalId && event.key === "Escape" && !event.defaultPrevented && !lockedUi && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation();
        if (previewNode) closePreview();
        else clearSelection();
      }
    }}>
    <div className="work-map-inspector-heading">
      <span className="work-map-kind"><MapMark kind={inspected.kind} />{mapKindName(inspected)}</span>
      <button type="button" disabled={lockedUi} onClick={previewNode ? closePreview : modalId ? closeDot : clearSelection}>
        {previewNode ? "미리보기 닫기" : "선택 닫기"}</button>
      {(renamer.canRename(inspected) || inspected.kind === "dot")
        ? <WorkMapInspectorFields node={inspected} readOnly={!!previewNode || !renamer.canRename(inspected)} revision={inspected.stepKey ? selectedCase?.revision : dutyRevisions.get(inspected.dutyId)}
            get={api.get} refresh={() => setRefresh(n => n + 1)} save={rename} locked={lockedUi} limit={renamer.titleLimit(inspected)} />
        : <h3>{inspected.title}</h3>}
    </div>
    <dl className="work-map-facts">
      {dotParent && dotParent.id !== inspected.id && <div><dt>소속 업무</dt><dd>{dotParent.title}</dd></div>}
      {dotStage && <div><dt>소속 단계</dt><dd>{dotStage.title}</dd></div>}
      {dotParent && dotParent.id !== inspected.id && !inspected.date && !inspected.startOn && !inspected.dueOn &&
        (dotParent.startOn || dotParent.dueOn) && <div><dt>소속 업무 일정</dt><dd>
          {[dotParent.startOn, dotParent.dueOn !== dotParent.startOn && dotParent.dueOn].filter(Boolean).join(" ~ ")}</dd></div>}
      {duplicateNumbers.has(inspected.id) && <div><dt>같은 이름</dt><dd>{duplicateNumbers.get(inspected.id)}번</dd></div>}
      <div><dt>식별 번호</dt><dd title={inspected.id}>{workflowIdLabel(inspected.dutyId)}
        {inspected.stepKey && " / " + workflowIdLabel(inspected.stepKey)}
        {inspected.dotKey && " / " + workflowIdLabel(inspected.dotKey)}
        {inspected.childIndex != null && " / 항목 " + (inspected.childIndex + 1)}</dd></div>
      {origin && <div><dt>등록한 계획</dt><dd>{workflowMapRegisterPeriods[origin.period]} · {origin.anchorOn}</dd></div>}
      {selectedCategory && <div><dt>대분류</dt><dd>{selectedCategory.section}</dd></div>}
      {selectedCategory?.middle && <div><dt>중분류</dt><dd>{selectedCategory.middle}</dd></div>}
      {inspected.assigneeName && <div><dt>담당</dt><dd>{inspected.assigneeName}</dd></div>}
      {(inspected.date || inspected.startOn || inspected.dueOn) && <div><dt>일정</dt><dd>
        {inspected.date ?? [inspected.startOn, inspected.dueOn !== inspected.startOn && inspected.dueOn].filter(Boolean).join(" ~ ")}
        {mapCadence(inspected) && " · " + mapCadence(inspected)}</dd></div>}
      {(mapNodeState(inspected) || inspected.kind === "dot") && <div><dt>상태</dt><dd>{mapNodeState(inspected) || "진행 전"}</dd></div>}
      {!previewNode && selectedCase && inspected.id === "duty:" + inspected.dutyId && <div><dt>지출 구분</dt>
        <dd><MapExpenditureField entry={selectedCase} locked={lockedUi} save={async expenditure => {
          if (!active() || lockedUi) throw new Error("업무 정보를 다시 확인해 주세요.");
          const command = {op:"setExpenditure" as const, id:selectedCase.id, expectedRevision:selectedCase.revision, expenditure};
          pending(true);
          try {
            const request = await reserveStaffWorkflowRequest(scope, command);
            await api.command(command, request.id);
            request.release();
          } finally { pending(false); if (active()) onChanged(); }
        }} /></dd></div>}
      {inspected.unlinked && inspected.kind !== "expense" && <div><dt>업무 간 연결</dt><dd>연결 대기</dd></div>}
      {inspected.archiveClass && <div><dt>보관 구분</dt><dd>{workflowArchiveClassLabels[inspected.archiveClass]}</dd></div>}
    </dl>
    {inspectedImpact && <div className="work-map-links">
      {edges.length ? <details className="work-map-neighbours"><summary>직접 연결 {edges.length}건</summary>
        <p>직접 연결은 이 카드에 닿은 선입니다. 하위 카드는 단계·점·날짜별 실행을 한 번씩 세며 관련 띠 업무는 제외합니다.</p>
        <ul>{edges.map(edge => {
          const parent = edge.childId === inspected.id;
          const other = byId.get(parent ? edge.parentId : edge.childId);
          if (!other) return null;
          const root = byId.get("duty:" + other.dutyId);
          const date = other.date ?? other.dueOn ?? root?.dueOn;
          const number = duplicateNumbers.get(other.id);
          const relationId = edge.link?.id ?? edge.dotReference?.id ?? edge.relatedBand?.id;
          const direction = edge.kind === "related" ? "관련 띠 업무"
            : edge.dotReference ? parent ? "이 점을 참조한 단계" : "참조한 점 업무"
            : (parent ? "상위" : "하위") + " · " + mapKindName(other);
          return <li key={edge.id}><button type="button" title={other.id} disabled={lockedUi} onClick={() => {
            select(other, undefined, true);
            requestAnimationFrame(() => canvas.current?.reveal(other.id));
          }}>
            <span>{[direction, date, number && "같은 이름 " + number + "번"].filter(Boolean).join(" · ")}</span>
            {other.dutyId !== inspected.dutyId && other.stepKey && root && root.title + " › "}{other.title}
            <span>업무 {workflowIdLabel(other.dutyId)}{other.dotKey && " / " + workflowIdLabel(other.dotKey)}</span>
            {edge.link && <span>이 연결의 증빙 원본 {edge.link.materialCount}건</span>}
          </button>
            {relationId && !previewNode && !modalId && <button type="button" title={relationId} disabled={lockedUi} onClick={() => inspectEdge(edge)}>
              관계 보기 · {workflowIdLabel(relationId)}</button>}
          </li>;
        })}</ul>
      </details> : <strong>직접 연결 0건</strong>}
      <span>{mapDescendantLabel(inspectedImpact)}</span>
      <span>{mapEvidenceCaption(inspected, edges)}</span>
    </div>}
    {previewNode ? <button className="work-map-pin-preview" type="button" onClick={() => select(inspected, undefined, true)}>
      상세 열기</button> : <>
    {relatedLink && <p className="work-map-link-meta">저장된 연결 · {relatedLink.title}{relatedLink.occurrenceOn && " · " + relatedLink.occurrenceOn}
      {relatedLink.materialCount > 0 && " · 연결 증빙 " + relatedLink.materialCount + "건"}</p>}
    <div className="work-map-actions">
      {origin && <button type="button" disabled={lockedUi} onClick={() => {
        resetViewFocus(); setQuery(""); setFilter("all"); setGroupScope(""); setSectionScope(""); setMiddleScope("");
        const occurrence = /\/date:(\d{4}-\d{2})-\d{2}$/.exec(origin.nodeId);
        if (occurrence) setMonth(occurrence[1]);
        setChoice({nodeId:origin.nodeId, dutyId:origin.sourceDutyId}); onFocusDuty(origin.sourceDutyId);
        if (originNode) canvas.current?.reveal(originNode.id);
      }}>원래 계획 보기</button>}
      {calendarIds.has(inspected.dutyId) && <button type="button" disabled={lockedUi}
        onClick={() => onOpenDuty(inspected.dutyId, inspected.date ?? inspected.dueOn, inspected.childIndex, inspected.stepKey)}>캘린더에서 열기</button>}
      {inspected.caseId && <button type="button" disabled={lockedUi} onClick={() => onOpenCase(inspected.caseId!, inspected.stepKey)}>보관함에서 열기</button>}
      <button type="button" disabled={lockedUi} aria-expanded={editing} onClick={() => setEditing(open => !open)}>
        {inspected.dotKey ? "소속 단계의 연결 편집" : "연결 편집"}</button>
      {inspected.caseId && inspected.id === "duty:" + inspected.dutyId && (inspected.kind === "band" || inspected.kind === "expense") &&
        <button type="button" disabled={lockedUi} aria-pressed={pair?.source === inspected.caseId}
          onClick={() => { setPair({source: inspected.caseId!}); setMulti(false); setNotice("지도에서 상대 띠 업무를 선택하거나 상세 정보에서 대상 업무를 고르세요.");
            dock.current?.scrollTo({left:0});
            canvas.current?.reveal(inspected.id);
            document.querySelector(".work-map-components")?.scrollIntoView({block:"nearest"}); }}>
          이 카드에서 연결</button>}
      {onRegister && <button type="button" disabled={lockedUi} onClick={() => onRegister({
        section: selectedCategory?.section || inspected.section, middleTitle: registrationMiddle, boardTaskId: registrationBoard,
        mapProcedureId: matchingProcedure?.id, date: inspected.date ?? inspected.dueOn ?? undefined,
        kind: inspected.kind === "occurrence" || inspected.kind === "dot" ? "dot" : "bar",
      })}>이 분류에 업무 등록</button>}
    </div>
    {materialCase && <WorkMapMaterials services={{workflow:api,files:fileApi,actorId}} record={materialCase}
      stepKey={inspected.stepKey} category={selectedHistory?.category ?? materialCase.section} reloadToken={reloadToken}
      active={active} locked={lockedUi} onPending={pending} />}
    {selectedCase && selectedCategory?.section && registrationMiddle && onSaveProcedure &&
      <WorkMapProcedureDefault key={JSON.stringify([selectedCase.id, selectedCategory.section, registrationMiddle])}
        caseId={selectedCase.id} revision={selectedCase.revision} section={selectedCategory.section} middleTitle={registrationMiddle}
        expectedSourceProcedureId={selectedHistory ? selectedHistory.mapProcedureId ?? null : undefined}
        boardTaskId={registrationBoard} procedures={procedures} save={onSaveProcedure} onSaved={onProcedureSaved}
        loadCase={api.get} disabled={lockedUi || proceduresUnavailable} onPending={pending} />}
    {pair && <div id="work-map-pair"><WorkflowMapBandPairEditor sourceCaseId={pair.source} targetCaseId={pair.target}
      snapshot={snapshot} api={api} fileApi={fileApi} actorId={actorId} canManage={canManage} locked={locked}
      onPendingChange={pending} onChanged={onChanged} onClose={(message?: string) => {setPair(undefined); setNotice(message ?? "", !!message);}} /></div>}
    {archiveContext && <WorkflowReferenceFiles mode="archive" context={archiveContext} fileApi={fileApi}
      disabled={lockedUi} onPending={pending} refresh={reloadToken} />}
    {!relatedLink && <WorkMapEvidence key={"own-proof:" + inspected.id} node={inspected}
      api={api} fileApi={fileApi} active={active} reloadToken={reloadToken} onOpenCase={onOpenCase} />}
    {archiveContext ? linkedEvidence : <section className="workflow-reference-linked" aria-label="파일 보관함">
      <h4>파일 보관함</h4>
      {incomingAttachments.some(link => link.materialCount > 0) ? linkedEvidence
        : <p>{inspected.kind === "occurrence" ? "이 회차" : inspected.childIndex != null ? "이 체크 항목" : "이 업무"}에 연결된 파일이 없습니다.</p>}
    </section>}
    </>}
    {!previewNode && editing && <WorkflowMapRelations key={"edit:" + inspected.id + (relatedLink?.id ?? "")}
      focus={{ dutyId: inspected.dutyId, caseId: inspected.caseId, stepKey: inspected.stepKey, childIndex: inspected.childIndex,
        occurrenceOn: inspected.date, linkId: relatedLink?.id }}
      snapshot={snapshot} tasks={availableTasks} cases={cases} api={api} fileApi={fileApi} actorId={actorId} canManage={canManage}
      onPendingChange={pending} locked={locked} onChanged={onChanged} />}
  </section>;

  return <section ref={full.root} className="staff-workflow-workspace work-map" aria-label="공유 업무 지도"
    role={full.expanded ? "dialog" : undefined} aria-modal={full.expanded || undefined}
    data-full-view={full.expanded || undefined} data-tools-open={full.expanded && showTools || undefined} onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
      if (dotDialog.current || event.currentTarget.querySelector(".work-map-band-tip:not([hidden])")) return;
      if (previewNode) { event.preventDefault(); preview.dismiss(); return; }
      if (!full.expanded) return;
      event.preventDefault();
      full.setExpanded(false);
    }}>
    <header className="work-map-heading"><div><h2 ref={mapTitle} tabIndex={-1}>공유 업무 지도</h2>
      <p>{mode === "board" ? "빈 곳을 드래그해 함께 등록할 업무를 선택하세요." : "띠 업무의 진행 단계와 단계별 점 업무를 확인하세요."} 카드 이름은 더블클릭으로 변경할 수 있습니다.</p></div>
      {onRegister && <button type="button" disabled={lockedUi} onClick={() => onRegister({section:selectedSection, middleTitle:selectedMiddle, boardTaskId:selectedBoardTaskId ?? null})}>업무 등록</button>}
    </header>
    <div className="work-map-toolbar">
      <label>지도 검색<input ref={searchInput} type="search" value={query} placeholder="업무명·분류·담당자·날짜" disabled={lockedUi}
        onChange={event => { setQuery(event.currentTarget.value); setGroupLimit(initialGroups); resetViewFocus(); }} /></label>
      <label>업무 범위<select value={filter} disabled={lockedUi} onChange={event => {
        setFilter(event.currentTarget.value as MapFilter); setGroupLimit(initialGroups); resetViewFocus();
      }}>{Object.entries(filterLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>예정 회차 월<input type="month" value={month} disabled={lockedUi} min="1900-01" max="2200-12"
        onChange={event => { const value = event.currentTarget.value;
          if (event.currentTarget.validity.valid && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) { setMonth(value); resetViewFocus(); } }} /></label>
    </div>
    {thisRead?.error && <div role="alert" className="work-map-error">{thisRead.error}
      <button type="button" disabled={loading} onClick={() => setRefresh(n => n + 1)}>다시 조회</button></div>}
    {loading && <p role="status">업무 지도를 불러오고 있습니다.</p>}
    {thisRead?.snapshot && <>
      <div className="work-map-board-bar">
        <div className="work-map-board-title">
          <div className="work-map-modes" role="tablist" aria-label="업무 지도 보기">
            {(["chart","board"] as const).map((value,i) => <button type="button" role="tab" id={"map-tab-" + value}
              key={value} aria-controls="work-map-panel" aria-selected={mode === value}
              tabIndex={mode === value ? 0 : -1} disabled={lockedUi} onClick={() => changeMode(value)}
              onKeyDown={event => {
                if (["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) {
                  event.preventDefault();
                  const next = event.key === "Home" ? "chart" : event.key === "End" ? "board" : i ? "chart" : "board";
                  changeMode(next); document.getElementById("map-tab-" + next)?.focus();
                }
              }}>{value === "board" ? "화이트보드" : "조직도"}</button>)}
          </div>
          <div className="work-map-category-filters" role="group" aria-label="업무 묶음 분류">
            <label>대분류<select value={sectionScope} disabled={lockedUi}
              onChange={event => changeCategory(event.currentTarget.value, "")}>
              <option value="">전체 대분류</option>
              {sectionScope && !currentSection && <option value={sectionScope}>선택한 대분류 (업무 없음)</option>}
              {sectionOptions.map(item => <option key={item.sectionKey} value={item.sectionKey}>{item.section}</option>)}
            </select></label>
            <label>중분류<select value={middleScope} disabled={lockedUi || !currentSection || !middleOptions.length}
              onChange={event => changeCategory(sectionScope, event.currentTarget.value)}>
              <option value="">{!currentSection ? "대분류 먼저 선택" : middleOptions.length ? "전체 중분류" : "등록된 중분류 없음"}</option>
              {middleScope && !currentMiddle && <option value={middleScope}>선택한 중분류 (업무 없음)</option>}
              {middleOptions.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select></label>
          </div>
        </div>
        <div className="work-map-board-tools">
          {full.expanded && <button type="button" data-disclosure="" aria-expanded={showTools}
            onClick={() => setShowTools(open => !open)}>지도 도구</button>}
          <button type="button" ref={full.toggle} aria-pressed={full.expanded}
            onClick={() => { setShowTools(false); full.setExpanded(!full.expanded); }}>
            {full.expanded ? "전체보기 종료" : "전체보기"}</button>
          <button type="button" className="work-map-multi" disabled={lockedUi} aria-pressed={multi} onClick={() => {setMulti(open => !open); resetViewFocus();}}>여러 개 선택</button>
          {mode === "board" && <button type="button" disabled={lockedUi || layout.loading || !arrangeRoot}
            title={arrangeRoot ? arrangeRoot.title + "의 연결 항목 정렬" : "정렬할 띠 업무 선택"}
            onClick={() => void arrangeSelection()}>정렬</button>}
        </div>
      </div>
      {!full.expanded && <div className="work-map-filter-summary">
        <span role="status" aria-atomic="true">전체 {boardGroups.length}묶음
          {hasMapFilters && <> · 검색 결과 {filtered.length}묶음</>}
          {mode === "board" && <> · 펼친 {visible.length}묶음</>}
        </span>
        {groupScope && <span className="work-map-active-group">선택한 묶음 · {choices.find(item => item.id === groupScope)?.title ?? "업무 없음"}</span>}
        {hasMapFilters && <button type="button" disabled={lockedUi} onClick={clearMapFilters}>지도 조건 초기화</button>}
      </div>}
      <div className="work-map-collections" hidden={full.expanded && !showTools}>
      {!full.expanded && !loading && thisRead.readAt && <WorkMapMeeting
        graph={field} ids={meetingIds} active={active} today={today} readAt={thisRead.readAt}
        context={[meetingScope, mode === "chart" ? "조직도" : "화이트보드", filterLabels[filter],
          "예정 회차 " + period.start + " ~ " + period.end,
          currentSection?.section, middleOptions.find(option => option.key === middleScope)?.label, groupScope && choices.find(entry => entry.id === groupScope)?.title,
          query.trim() && "검색 “" + query.trim() + "”",
          visible.length < filtered.length && "현재 펼친 묶음만"].filter(Boolean).join(" · ")}
        disabled={lockedUi || editing || !!pair || multi} onOpen={onPreviewDuty} />}
      <WorkMapPresets api={api} selected={selectedNodes} tasks={availableTasks} locked={lockedUi} onPendingChange={pending}
        onApply={(rows, additive) => {
          selection.apply(rows, additive); setMulti(true); resetViewFocus();
        }} />
      <WorkMapCalendarRegister api={api} nodes={field.nodes} tasks={availableTasks} selectedNodes={selectedNodes} today={today}
        locked={lockedUi} onChanged={onDutiesChanged} onPendingChange={pending} dropRequest={dropRequest}
        onSelectDropped={ids => selection.pick(ids)} onRemove={id => {selection.remove(id); setMulti(true);}} />
      </div>
      {layout.error && <div className="work-map-error" role="alert">{layout.error}
        <button type="button" disabled={loading} onClick={() => setRefresh(n => n + 1)}>배치 다시 조회</button></div>}
      {(notice || boardError) && <p className={boardError ? "work-map-error" : "work-map-message"} role={boardError ? "alert" : "status"} data-status-toast={boardError ? "inline" : toastMode}>{boardError || notice}</p>}
      {!!visible.length && <div className="work-map-legend" data-mode={mode} aria-label="연결선 범례">
        <span data-line="recorded">업무 연결</span><span data-line="plan">단계·점 업무</span>
        <span data-line="related">관련 띠 업무</span><span data-line="muted">날짜별 회차</span>
      </div>}
      <div id="work-map-panel" role="tabpanel" aria-labelledby={"map-tab-" + mode} className="work-map-dock" ref={dock} data-material-board=""
        data-open={panelOpen && !previewNode && !modalId && detailContent ? "true" : undefined}>
      <div className="work-map-components">
      <WorkMapNodeActions dutyApi={dutyApi} selectedSection={selectedSection} selectedMiddle={selectedMiddle} selectedBoardTaskId={selectedBoardTaskId} procedures={procedures}
        previewProcedures={previewProcedures} api={api} scope={scope} selected={selected || null} snapshot={snapshot} tasks={availableTasks}
        canManage={canManage} locked={lockedUi} onPendingChange={pending} onChanged={onDutiesChanged} onCreated={afterCreate} />
        <WorkMapSelectionRelations checked={checked} nodes={byId} snapshot={snapshot} tasks={availableTasks}
          api={api} fileApi={fileApi} scope={scope} canManage={canManage} locked={lockedUi} onPendingChange={pending}
          onChanged={onChanged} onSaved={message => {
            selection.apply([]); setNotice(message, true); onChanged();
          }} onBands={(source,target) => {
            setChoice({nodeId:source.id, dutyId:source.dutyId}); onFocusDuty(source.dutyId);
            setPair({source:source.dutyId,target:target.dutyId}); showInspector(true);
            requestAnimationFrame(() => document.getElementById("work-map-pair")?.scrollIntoView({block:"nearest"}));
          }} />
      {(!!field.nodes.length || mode === "board") && <MapCanvas chartAccountKey={chartAccountKey} hierarchyEdges={graph.edges}
        inspectedImpact={inspectedImpact} duplicateNumbers={duplicateNumbers}
        materialCaseId={panelOpen && materialCase?.canEdit && materialCase.status === "open" ? materialCase.id : undefined}
        dotPreview={previewEnabled ? preview : undefined} orientation={orientation} onOrientationChange={changeOrientation} classification={classification} group={field} canvasRef={canvas}
        bandIndex={<WorkMapBandIndex groups={filtered} classification={classification} selectedId={selected?.id} disabled={lockedUi} onJump={jumpToBand} />}
        day={month === today.slice(0, 7) ? today : month + "-01"} query={searched} disabled={lockedUi}
        positions={positions} checkedIds={checked} multiSelect={multi} onToggle={toggleNode} layoutRootId={upper?.id}
        mode={mode} scopeId={JSON.stringify([mode,!!includeAll,!!includeMyCases,sectionScope,middleScope,groupScope,filter,searched,month])} onSelectArea={(ids,additive) => {
          selection.pick(ids, additive); setMulti(true); resetViewFocus();
        }} canRename={renamer.canRename} titleLimit={renamer.titleLimit} onRename={rename}
        onRenameStart={closeInspector}
        onMove={mode === "board" && !layout.loading ? moveCards : undefined} onDropNode={dropped} selectedId={selected?.id} onSelect={select} onSelectEdge={inspectEdge} />}</div>
      {modalId ? <dialog key={modalId} ref={dotDialog} className="work-map-dot-dialog" aria-label="점 업무 상세"
        onCancel={event => {
          event.preventDefault(); event.stopPropagation();
          if (event.target === event.currentTarget) closeDot();
        }}
        onPointerDown={event => { backdrop.current = event.button === 0 && event.target === event.currentTarget; }}
        onPointerCancel={() => { backdrop.current = false; }}
        onClick={event => {
          if (backdrop.current && event.target === event.currentTarget) closeDot();
          backdrop.current = false;
        }}>
        {discard && <div className="work-map-dot-discard" role="alert">
          <strong>수정한 내용을 저장하지 않고 닫을까요?</strong>
          <button type="button" ref={resume} onClick={() => {
            setDiscard(false);
            requestAnimationFrame(() => detail.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus());
          }}>계속 작성</button>
          <button type="button" disabled={lockedUi} onClick={clearSelection}>저장 없이 닫기</button>
        </div>}
        <div className="work-map-dot-body" inert={discard}>{detailContent}</div>
      </dialog> : (panelOpen || !!previewNode) && detailContent}
      </div>
      <div className="work-map-saved-groups">
          {!!choices.length && <label>업무 묶음<select value={groupScope} disabled={lockedUi} onChange={event => {
            const id = event.target.value; setGroupScope(id); setQuery(""); setFilter("all"); resetViewFocus();
            setGroupLimit(initialGroups); setChoice(undefined); onFocusDuty(id || null);
          }}><option value="">전체 지도</option>{choices.map(({id,title}) => <option key={id} value={id}>{title}</option>)}</select></label>}
      <GroupName key={chartAccountKey} title={boardName} board={nameBoard} locked={lockedUi}
        editable={!!nameBoard && canSaveBoard(nameBoard)}
        onSave={(board, title) => saveBoard([{board,patch:{title}}],"업무 묶음 이름을 저장했습니다.")} />
      </div>
      {filtered.length > visible.length && <button type="button" disabled={lockedUi} className="work-map-more"
        onClick={() => setGroupLimit(n => n + initialGroups)}>업무 묶음 더 보기 · 남은 {filtered.length - visible.length}묶음</button>}
      {!filtered.length && <p className="work-map-empty" role="status">{groups.length ? "조건에 맞는 업무가 없습니다." :
        "표시할 업무가 없습니다. 캘린더에 등록한 업무는 여기에서 연결할 수 있습니다."}</p>}
    </>}
  </section>;
}


function GroupName({title,board,locked,editable,onSave}: {
  title: string; board?: MapBoardGroup; locked: boolean; editable: boolean;
  onSave: (board: MapBoardGroup, value: string | null) => Promise<boolean | undefined>;
}) {
  // A search can temporarily remove the active board, including when it returns no matches.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  if (!board) return null;
  const root = board.anchor.title;
  const key = board.anchor.dutyId + "/" + title;
  const name = drafts[key] ?? title;
  if (!editable) return title ? <p className="work-map-message">{root} · {title}</p> : null;
  return <form className="work-map-board-name" onSubmit={async event => {
    event.preventDefault();
    if (await onSave(board, name.trim() || null)) setDrafts(current => {
      const next = {...current}; delete next[key]; return next;
    });
  }}>
    <label>업무 묶음 이름<input value={name} maxLength={120} placeholder={root} disabled={locked}
      onChange={event => setDrafts({...drafts, [key]: event.target.value})} /></label>
    <button type="submit" disabled={locked || name.trim() === title}>이름 저장</button>
  </form>;
}
