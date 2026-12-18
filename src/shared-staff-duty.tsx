import {useInstitutionCalendar,InstitutionCalendarControls,InstitutionEventDialog,type InstitutionEvent} from "./institution-calendar";
import { SharedDutyTrash } from "./shared-duty-trash";
import { DutyShareForm } from "./shared-duty-share-form";
import { createDutyTrashApi } from "./shared-duty-trash-api";
import { readWindowFilters } from "./shared-duty-calendar-filter-transfer";
import { notifyCalendarSaved, useCalendarWindowRefresh } from "./shared-duty-calendar-changes";
import { readCalendarView, type WindowCalendarRange } from "./shared-duty-calendar-window";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import { DotAssignmentRoute } from "./workflow-dot-assignment-inbox";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import { StageHelpRoute } from "./staff-workflow-stage-help";
import { CalendarCooperationInbox } from "./calendar-cooperation-inbox";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { seoulToday } from "./directory-presentation";
import { opsDate, opsUUID } from "./operations-model";
import { dutyDateAdd, dutyWeekRange } from "./staff-duty-progress";
import { createEmptyDutyPlan } from "./staff-duty-model";
import {
  createSharedDutyApi, defaultDutyTimes, defaultSharedDutyCalendar, isDutyBandScope, structureLimits, SharedDutyError,
  type DutyBandScope, type DutyDetailsChanges, type SharedDuty, type SharedDutyCalendarSettings, type SharedDutyCommand,
  type SharedDutyDatePlan, type SharedDutyList, type SharedDutyScope, type SharedDutyStructure,
} from "./shared-staff-duty-api";
import { buildDutyEntry, dutyEntryMiddleOptions, dutyEntrySections, dutyEntryTitle, selectEntryHierarchy, type DutyHierarchyDraft } from "./shared-duty-entry-hierarchy";
import { RegistrationChildren } from "./shared-duty-registration-children";
import { reserveSharedDutyRequest } from "./shared-duty-request-key";
import { useWorkspaceFullView } from "./use-workspace-full-view";
import "./shared-duty-calendar-focus.css";
import { SharedDutyCalendar } from "./shared-duty-calendar";
import { calendarSharedDuties } from "./shared-duty-calendar-summary";
import { readCalendarTimeline } from "./shared-duty-calendar-timeline";
import { completedDutyRecords, CompletedDutyRecord, dutyRecordTime } from "./shared-duty-completion-record";
import { calendarWithOwner, dutyBandPalette, dutyBandScope, dutyLeadTeamForBandScope, dutyOwnerLabel, normalizeRecentDutyColors } from "./shared-duty-calendar-colors";
import type { DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { CalendarDrawerShell, SharedDutyCalendarDrawer } from "./shared-duty-calendar-drawer";
import { dutyCalendarInterval, dutyDatePlan } from "./shared-duty-calendar-layout";
import { SavedDutyEditor } from "./shared-duty-saved-editor";
import { DutyAttachmentList, DutyAttachmentPicker } from "./shared-duty-attachments";
import { PriorWorkflowFiles, referenceId } from "./staff-workflow-prior-files";
import { DutyWorkTypeChoice, RegistrationCategoryFields, type CategorySelection } from "./shared-duty-registration-category";
import { RepeatDateFields } from "./shared-duty-repeat-fields";
import { projectRepeatText, rememberRepeatDates, repeatDatePlan, updateRepeatText, type RepeatDatePlan } from "./shared-duty-repeat-dates";
import { AppearanceSuggestion, DutyShapeGuide } from "./shared-duty-registration-guide";
import { appearanceHistory, recommendAppearance } from "./shared-duty-appearance";
import { SharedDutyEditor, DutyShapeField, dutyDateSummary, type DutyEditorRow } from "./shared-duty-editor";
import { DutyExpenditureField, DutyNotesField, DutyOwnerField, DutyScheduleFields, calendarSettingsError, calendarSummary } from "./shared-duty-editor-fields";
import { emptyDutyMetadata, type DutyMetadata } from "./shared-duty-metadata";
import { dutyColorLabel, dutyRepeatLabels, SharedDutyCalendarFields } from "./shared-duty-calendar-settings";
import { DutyRegistrationPeople } from "./shared-duty-registration-people";
import { DutyRegistrationLinks, RegistrationLinkPanel, type RegistrationStageChoice } from "./shared-duty-registration-links";
import "./shared-duty-registration-links.css";
import { calendarFavoriteGroups, calendarQuickCategories } from "./shared-duty-calendar-suggestions";
import type { WorkMapRegistrationItem } from "./staff-workflow-presets-api";
import type { CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import {
  boardQuickId, dutyMiddleTitles, linkedDutyDefaults, railBoardTemplates, type RailBoardTemplate,
} from "./shared-duty-board-defaults";
import type { StaffDutyDefaultSnapshot, StaffDutyDefaultValues } from "./staff-duty-defaults-api";
import { CalendarBoardDefaultsForm } from "./shared-duty-board-defaults-form";
import { dutyPersonalCategoryStorageKey, useDutyHistoryIsolation, useDutyPersonalCategories, type FavoriteDutyShape } from "./shared-duty-personal-categories";
import { SharedDutyCategoryReview } from "./shared-duty-category-review";
import { createStaffWorkflowApi, reserveStaffWorkflowRequest } from "./staff-workflow-api";
import { StaffWorkflowMapEntry } from "./staff-workflow-map-entry";
import { CalendarPresetRegistration } from "./work-map-presets";
import { StaffWorkflowArchive, StaffWorkflowCaseDialog } from "./staff-workflow-workspace";
import { createDutyAttachmentApi } from "./shared-duty-attachment-api";
import { createStaffWorkflowFilesApi, type WorkflowFileReference } from "./staff-workflow-files-api";
import { WorkflowReferenceFiles } from "./workflow-reference-files";
import { StaffWorkflowDotLink, StaffWorkflowInbox } from "./staff-workflow-flow-panel";
import { StaffPurchaseFinanceQueue } from "./staff-purchase-execution-panel";
import { DutyBoardAssociation } from "./staff-duty-board-association";
import { StaffWorkflowSetupDialog } from "./staff-workflow-setup-dialog";
import { StaffWorkflowComposer } from "./staff-workflow-composer";
import { actionName, runStageAction, verifyStageActions, type StageAction, type WorkflowDesign } from "./staff-workflow-received-plan";
import type { MapRegistrationContext } from "./work-map-procedure-default";
import { createStaffWorkflowProceduresApi, findMapWorkflowProcedure } from "./staff-workflow-procedures-api";
import {
  startFromWorkflowProcedure, workflowCaseSection, workflowCategoryForTitle, workflowProcedures, workflowSectionKey,
  validWorkflowStepPlan, workflowStepLimit, type WorkflowAttach, type WorkflowCaseSummary, type WorkflowCreate,
  type WorkflowProcedureTemplate,
} from "./staff-workflow-model";
import "./shared-staff-duty.css";

type Props = {
  client: SupabaseClient;
  scope: SharedDutyScope;
  canManage: boolean;
  canViewTeam?: boolean;
  active: () => boolean;
  onPendingChange?: (pending: boolean) => void;
  templates?: SharedDutyTemplate[];
  boardOpen?: boolean;
  onBoardChange?: (open: boolean) => boolean | void;
  navigationHost?: HTMLElement | null;
  procedureReloadToken?: number;
  defaults?: StaffDutyDefaultSnapshot;
  defaultsUnavailable?: boolean;
  onSaveDefault?: (taskId: string, itemId: string | null, values: StaffDutyDefaultValues, openedWith?: StaffDutyDefaultValues) => Promise<void>;
  onRefreshDefaults?: () => void;
  boardDomains?: readonly { id: string; title: string }[];
};
export type SharedDutyTemplate = {
  id: string; title: string; structure: SharedDutyStructure; roleTitle?: string; domainKey?: string; recurring?: boolean;
  roleId?: string | null; assigned?: boolean;
  checklistSource?: { id: string; title: string; recurring?: boolean }[];
};
type Submission = { files?: File[]; stageQueue?:StageAction[]; command: SharedDutyCommand | WorkflowCreate | WorkflowAttach; title: string; quickAction?: "date" | "repeat" };
type Attempt = Submission & Awaited<ReturnType<typeof reserveSharedDutyRequest>> & {
  receipt?: {id: string; revision?: number}; originals?: File[];
};
type WorkType = SharedDutyStructure["workType"];
type InlineWorkflow = { taskId: string; caseId?: string; mode: "evidence" | "archive"; childTitle?: string };
type CalendarDrawer = {
  taskId: string; childIndex?: number; caseId?: string; initialAction?: "edit" | "schedule" | "delete" | "stage"; initialDate?: string; occurrenceOn?: string;
  fromCalendarCell?: boolean; deleteProtected?: boolean; collaborationDeleteRevision?: number;
  initialStepKey?: string;
  previous?: CalendarDrawer;
  returnFocus?: number | "edit-parent";
  childIdentity?: string | null;
  childTitles?: readonly string[];
};
type CalendarShape = "bar" | "dot";
type DutyDisplay = "calendar" | "list" | "archive" | "map" | "category";
const displayLinks = [
  { view: "list", icon: "checklist", label: "목록·완료 체크", short: "목록" },
  { view: "map", icon: "map", label: "공유 업무 지도", short: "업무 지도" },
  { view: "archive", icon: "archive", label: "공유 업무 보관함", short: "보관함" },
] as const;
type CategoryHistoryEntry = { id: string; title: string; completedOn: string; completedAt: string };
type Draft = DutyHierarchyDraft & {
  metadata?: DutyMetadata;
  initialOwner: DutyBandScope;
  rememberOwner?: boolean;
  mapMiddleId?: string;
  stageChoice?: RegistrationStageChoice;
  referenceCaseId?: string;
  quickSource?: WorkMapRegistrationItem;
  repeatSource?: string;
  datePlan?: RepeatDatePlan;
  assigneeId: string; coAssigneeIds: string[]; dueOn: string; shared: boolean;
  calendar: SharedDutyCalendarSettings;
};
const emptyDraft: Draft = {
  middleTitle: "", assigneeId: "", coAssigneeIds: [], dueOn: "", shared: false, templateId: "", section: "", workType: null, checklist: [],
  calendar: defaultSharedDutyCalendar, initialOwner: "personal",
};

function newDutyDraft(ownerKey: string, dueOn = ""): Draft {
  let initialOwner: DutyBandScope = "personal";
  try {
    const stored = window.localStorage.getItem(ownerKey);
    if (isDutyBandScope(stored)) initialOwner = stored;
  } catch { /* Storage may be disabled. The default doesn't change sharing. */ }
  const leadTeam = dutyLeadTeamForBandScope(initialOwner);
  return {
    ...emptyDraft, dueOn, initialOwner,
    calendar: { ...calendarWithOwner(defaultSharedDutyCalendar, initialOwner), ...(dueOn ? defaultDutyTimes : {}) },
    ...(leadTeam ? { metadata: { ...emptyDutyMetadata, leadTeam } } : {}),
  };
}
function applyCopyDates(draft:Draft, next:RepeatDatePlan):Draft {
  if (!draft.datePlan || !draft.checklist.length) return draft;
  const metadata = draft.metadata ?? emptyDutyMetadata;
  const [first,...rest] = draft.checklist;
  const updated = updateRepeatText({title:first.title,memo:metadata.memo},draft.datePlan,next);
  if (!updated) return draft;
  return {...draft,datePlan:next,checklist:[{...first,title:updated.title},...rest],metadata:{...metadata,memo:updated.memo}};
}

function setCopySchedule(draft:Draft, calendar:SharedDutyCalendarSettings, dueOn:string|null) {
  const next = {...draft,calendar,dueOn:dueOn ?? ""};
  if (!draft.datePlan || (draft.dueOn === dueOn && draft.calendar.startOn === calendar.startOn)) return next;
  const plan = {...draft.datePlan,startOn:calendar.startOn || undefined,
    appliedOn:draft.datePlan.appliedOn && dueOn || undefined};
  return applyCopyDates(next,projectRepeatText(plan) ? plan : {...plan,appliedOn:undefined});
}

const noTemplates: SharedDutyTemplate[] = [];
const noBoardDomains: readonly { id: string; title: string }[] = [];
const noDutyTasks: readonly SharedDuty[] = [];
const noEntryDefaults = new Map<string, RailBoardTemplate>();
const personalFilter = "__personal__";
const defaultCalendarSections = createEmptyDutyPlan().domains;
const noColors: readonly string[] = [];
const workTypeNames = { primary: "주업무", secondary: "부업무" } as const;
const headings = ["오늘", "이번 주", "기한 지남·누락", "마감 미정", "이후 마감", "완료한 업무"] as const;

function isWorkflowSubmission(command: Submission["command"]): command is WorkflowCreate | WorkflowAttach {
  return command.op === "attach" || "task" in command;
}

function completionRecordAt(task: SharedDuty, childIndex?: number) {
  return childIndex === undefined ? task.completedAt : task.completedSubtasks?.find(item => item.index === childIndex)?.completedAt;
}

function pendingChildren(task: SharedDuty) {
  return (task.structure?.checklist.length ?? 0) > (task.completedSubtasks?.length ?? 0);
}

function markDutyFilePicker(target: EventTarget | null) {
  if (!(target instanceof HTMLInputElement) || target.type !== "file") return;
  for (const prior of Array.from(document.querySelectorAll<HTMLInputElement>("input[data-workflow-file-choice]"))) {
    delete prior.dataset.workflowFileChoice;
  }
  target.dataset.workflowFileChoice = "true";
}

function canEditScheduledWork(task: SharedDuty, actorId: string, manager: boolean, childIndex?: number) {
  return !task.completedAt && (task.assigneeId === actorId || manager) &&
    (childIndex === undefined || !!task.structure?.checklist[childIndex] &&
      !task.completedSubtasks?.some(entry => entry.index === childIndex));
}

function hasCalendarSettings(calendar: SharedDutyCalendarSettings) {
  return !!calendar.startOn || !!calendar.startTime || !!calendar.endTime || calendar.importance !== "normal" ||
    !!calendar.color || !!calendar.defaultColor || !!calendar.bandScope || calendar.recurring;
}

function loadRecentColors(key: string): string[] {
  try { return normalizeRecentDutyColors(JSON.parse(window.localStorage.getItem(key) ?? "[]")); }
  catch { return []; }
}

function dutySection(task: SharedDuty, entry?: WorkflowCaseSummary) {
  return task.structure?.section || (entry
    ? workflowCaseSection(entry) : workflowProcedures[workflowCategoryForTitle(task.title)].section);
}

function relatedWorkflowCases(cases: readonly WorkflowCaseSummary[], section: string | undefined, currentId?: string) {
  if (!section) return [];
  const category = workflowSectionKey(section);
  return cases.filter(entry => entry.status === "closed" && entry.id !== currentId &&
    workflowSectionKey(workflowCaseSection(entry)) === category)
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
}

function linkedWorkflowCase() {
  const id = new URLSearchParams(window.location.search).get("dutyCase");
  return opsUUID(id) ? id : null;
}
function initialDutyDisplay() {
  const params = new URLSearchParams(window.location.search);
  if (readCalendarView(window.location.href).detached) return "calendar";
  if (params.get("dutyPanel") === "map") return "map";
  return linkedWorkflowCase() || params.get("dutyPanel") === "archive" || params.get("purchaseExecution") ? "archive" : "calendar";
}

function fromTemplate(draft: Draft, template: RailBoardTemplate): Draft {
  return { ...draft, mapMiddleId: undefined, ...selectEntryHierarchy(draft, template.structure.section, template),
    calendar: { ...draft.calendar, recurring: !!template.recurring, repeat: undefined } };
}

function procedureForEntry(entry: Draft, procedures: readonly WorkflowProcedureTemplate[], boardByKey: ReadonlyMap<string,RailBoardTemplate>) {
  if (entry.mapMiddleId) return procedures.find(row => row.id === entry.mapMiddleId && row.section === entry.section);
  const map = findMapWorkflowProcedure(procedures, {section:entry.section, middleTitle:entry.middleTitle, boardTaskId:entry.templateId || null});
  if (map) return map;
  const domain = entry.boardSource && boardByKey.get(boardQuickId(entry.boardSource))?.domainKey;
  return domain ? procedures.find(row => !row.middleTitle && row.domainKey === domain) : undefined;
}

function calendarForShape(calendar: SharedDutyCalendarSettings, shape: CalendarShape): SharedDutyCalendarSettings {
  return { ...calendar, importance: shape === "bar" ? "high" : "low" };
}

function WorkTypeBadge({ value }: { value: WorkType }) {
  return value && <span className="shared-duty-work-type" data-work-type={value}>{workTypeNames[value]}</span>;
}

function buckets(tasks: SharedDuty[], today: string) {
  const weekEnd = dutyWeekRange(today).to;
  const groups = headings.slice(0, 5).map(() => [] as SharedDuty[]);
  for (const task of tasks) {
    if (task.completedAt) continue;
    if (!task.dueOn) groups[3].push(task);
    else if (task.dueOn === today) groups[0].push(task);
    else if (task.dueOn < today) groups[2].push(task);
    else if (task.dueOn <= weekEnd) groups[1].push(task);
    else groups[4].push(task);
  }
  for (const group of groups) {
    group.sort((a,b) => (a.dueOn ?? "").localeCompare(b.dueOn ?? "") || Date.parse(b.assignedAt) - Date.parse(a.assignedAt));
  }
  return groups;
}

function useSeoulDay() {
  const [day, setDay] = useState(seoulToday);
  useEffect(() => {
    let timer: number;
    const syncDay = () => {
      window.clearTimeout(timer);
      const today = seoulToday();
      setDay(today);
      const midnight = Date.parse(dutyDateAdd(today, 1) + "T00:00:00+09:00");
      timer = window.setTimeout(syncDay, Math.max(1000, midnight - Date.now() + 50));
    };
    syncDay();
    document.addEventListener("visibilitychange", syncDay);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", syncDay);
    };
  }, []);
  return day;
}

type DutyRowsProps = {
  tasks: SharedDuty[]; actorId: string; blocked: boolean; complete: (task: SharedDuty, childIndex?: number) => void;
  openDetail: (taskId: string, childIndex: number | undefined, opener: HTMLElement) => void;
  workflows: ReadonlyMap<string, WorkflowCaseSummary>; openWorkflow: (id: string) => void;
};

function TaskList(props: DutyRowsProps) {
  const { tasks } = props;
  if (tasks.length === 0) return <p className="shared-duty-empty">업무 없음</p>;
  if (!tasks.some(task => task.structure)) {
    return <DutyRows {...props} />;
  }
  const sections = new Map<string | null, SharedDuty[]>();
  for (const task of tasks) {
    const section = task.structure?.section ?? null;
    const group = sections.get(section);
    if (group) group.push(task);
    else sections.set(section, [task]);
  }
  return <div className="shared-duty-sections">{Array.from(sections, ([section, rows]) => <section key={section ?? ""}>
    <h4>{section ?? "분류 미지정"}</h4>
    <DutyRows {...props} tasks={rows} />
  </section>)}</div>;
}

function DutyRows({ tasks, actorId, blocked, complete, openDetail, workflows, openWorkflow }: DutyRowsProps) {
  return <ul className="shared-duty-list">{tasks.map(task => <li key={task.id} className="shared-duty-task">
    <div className="shared-duty-task-line">
      <div className="shared-duty-task-title"><button type="button" className="shared-duty-list-detail" disabled={blocked}
        data-duty-list-record={task.id} aria-label={"업무 상세 보기 · " + task.title}
        onClick={event => openDetail(task.id, undefined, event.currentTarget)}>{task.title}</button>
        {task.structure && <WorkTypeBadge value={task.structure.workType} />}
        {task.visibility === "team" && <span className="shared-duty-sharing">팀 공유</span>}
      </div>
      <span className="shared-duty-assignee">{dutyAssigneeLabel(task)}</span>
      {task.dueOn ? <time className="shared-duty-deadline" dateTime={task.dueOn}>{task.dueOn}</time> : <span className="shared-duty-deadline">마감 미정</span>}
      {!task.completedAt && !pendingChildren(task) && task.assigneeId === actorId &&
        <button type="button" className="shared-duty-complete" aria-label={`완료 · ${task.title}`}
          disabled={blocked} onClick={() => complete(task)}>완료</button>}
      {task.completedAt && <span className="shared-duty-completed">완료</span>}
    </div>
    {!!task.structure?.checklist.length && <ul className="shared-duty-checklist" aria-label={`${task.title} 하위업무`}>
      {task.structure.checklist.map((child, index) => {
        const finished = !!task.completedAt || task.completedSubtasks?.some(entry => entry.index === index);
        return <li key={index}><button type="button" disabled={blocked} className="shared-duty-list-detail"
          data-duty-list-record={task.id + "/" + index} aria-label={"업무 상세 보기 · " + child.title}
          onClick={event => openDetail(task.id, index, event.currentTarget)}>{child.title}</button><WorkTypeBadge value={child.workType} />
          {finished ? <span className="shared-duty-completed">완료</span> : task.assigneeId === actorId &&
            <button type="button" disabled={blocked} aria-label={`완료 · ${child.title}`}
              onClick={() => complete(task, index)}>완료</button>}
        </li>;
      })}
    </ul>}
    {workflows.has(task.id) && <button type="button" className="shared-duty-workflow-link" disabled={blocked}
      aria-label={`업무 보관함 · ${task.title}`} onClick={() => openWorkflow(workflows.get(task.id)!.id)}>업무 보관함</button>}
    <details className="shared-duty-audit">
      <summary aria-label={`${task.completedAt ? "완료 기록" : "배정 기록"} · ${task.title}`}>
        {task.completedAt ? "완료 기록" : "배정 기록"}
      </summary>
      <dl>
        <dt>배정</dt><dd>{task.assignedByName} · <time dateTime={task.assignedAt}>{dutyRecordTime.format(new Date(task.assignedAt))}</time></dd>
        {task.completedAt && <>
          <dt>완료</dt><dd>{task.completedByName} · <time dateTime={task.completedAt}>{dutyRecordTime.format(new Date(task.completedAt))}</time></dd>
        </>}
      </dl>
    </details>
  </li>)}</ul>;
}

export function SharedStaffDuty({ client, scope, canManage, canViewTeam, active, onPendingChange, templates = noTemplates,
  boardOpen = false, onBoardChange, navigationHost, procedureReloadToken = 0,
  defaults, onSaveDefault, defaultsUnavailable, onRefreshDefaults, boardDomains = noBoardDomains }: Props) {
  const { userId, projectId } = scope;
  const api = useMemo(() => createSharedDutyApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const trashApi = useMemo(() => createDutyTrashApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const workflowApi = useMemo(() => createStaffWorkflowApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const dutyAttachmentApi = useMemo(() => createDutyAttachmentApi(client, {userId,projectId},active), [client,userId,projectId,active]);
  const workflowFileApi = useMemo(() => createStaffWorkflowFilesApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const received = useMemo(()=>({workflow:workflowApi,files:workflowFileApi,actorId:userId}),[workflowApi,workflowFileApi,userId]);
  const readTimeline = useCallback((caseId: string) => readCalendarTimeline(caseId, workflowApi, workflowFileApi),
    [workflowApi, workflowFileApi]);
  const proceduresApi = useMemo(() => createStaffWorkflowProceduresApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const view = canManage ? "institution" : "mine";
  const today = useSeoulDay();
  const [snapshot, setSnapshot] = useState<SharedDutyList | null>(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revision, setRevision] = useState(0);
  const [initialCalendarView] = useState(() => readCalendarView(window.location.href));
  const [range, setRange] = useState<WindowCalendarRange>(initialCalendarView.range ?? "mine");
  const [display, setDisplay] = useState<DutyDisplay>(initialDutyDisplay);
  const showingCalendar = !boardOpen && display === "calendar";
  const allCalendar = showingCalendar && range === "all";
  const institutionCalendar = useInstitutionCalendar(client, scope, active, allCalendar, today);
  const [institutionEvent, setInstitutionEvent] = useState<InstitutionEvent | null>(null);
  const [calendarFocus, setCalendarFocus] = useState(false);
  const calendarExpanded = showingCalendar && (calendarFocus || initialCalendarView.detached === true);
  const fullCalendar = useWorkspaceFullView(calendarExpanded);
  useEffect(() => { if (!showingCalendar) setCalendarFocus(false); }, [showingCalendar]);
  const [calendarVisited, setCalendarVisited] = useState(display === "calendar");
  const colorHistoryKey = `hwasun:shared-duty-recent-colors:${projectId}:${userId}`;
  const ownerKey = `hwasun:shared-duty-default-owner:${projectId}:${userId}`;
  const [recentColorState, setRecentColorState] = useState(() => ({ key: colorHistoryKey, colors: loadRecentColors(colorHistoryKey) }));
  const recentColors = recentColorState.key === colorHistoryKey ? recentColorState.colors : noColors;
  const [requestedCase, setRequestedCase] = useState(linkedWorkflowCase);
  const [archiveEntry, setArchiveEntry] = useState<{
    opener: HTMLElement | null; query?: string; originalId?: string;
  }>();
  const [mapFocus, setMapFocus] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("dutyMapFocus");
    return params.get("dutyPanel") === "map" && opsUUID(id) ? id : null;
  });
  const [calendarJump, setCalendarJump] = useState<{ date: string }>();
  const [inlineWorkflow, setInlineWorkflow] = useState<InlineWorkflow | null>(null);
  const [calendarDrawer, setCalendarDrawer] = useState<CalendarDrawer | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    duty: SharedDuty; caseId?: string; occurrenceOn: string | null; repeats: boolean;
  }>();
  const shareOpener = useRef<HTMLButtonElement | null>(null);
  const [defaultEditor, setDefaultEditor] = useState<{ template: RailBoardTemplate; opener: HTMLElement; openedWith: StaffDutyDefaultValues } | null>(null);
  const [defaultSaving, setDefaultSaving] = useState(false);
  const [repeatCreate, setRepeatCreate] = useState<{
    title: string; opener: HTMLElement; shape: CalendarShape; date: string;
    placement: "manual" | "once" | keyof typeof dutyRepeatLabels;
  } | null>(null);
  const [categoryEditor, setCategoryEditor] = useState<{
    selected: readonly string[]; includeOther: boolean; favoriteShape: FavoriteDutyShape; includeBoardTemplates: boolean; opener: HTMLElement;
  } | null>(null);
  const [categoryError, setCategoryError] = useState("");
  const [calendarRegistration, setCalendarRegistration] = useState(false);
  const [plannedWorkflow, setWorkflowDraft] = useState<WorkflowDesign | null>(null);
  const [confirmRequests,setConfirmRequests]=useState(false);
  const [awaitingProcedure, setAwaitingProcedure] = useState(false);
  const [workflowCases, setWorkflowCases] = useState<WorkflowCaseSummary[]>([]);
  const [workflowLoading, setWorkflowLoading] = useState(true);
  const [workflowError, setWorkflowError] = useState("");
  const [workflowRevision, setWorkflowRevision] = useState(0);
  const [procedures, setProcedures] = useState<WorkflowProcedureTemplate[]>([]);
  const [proceduresLoading, setProceduresLoading] = useState(true);
  const [proceduresError, setProceduresError] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [trashScope, setTrashScope] = useState<typeof trashApi>();
  const trashOpener = useRef<HTMLButtonElement>(null);
  const [windowFilters] = useState(() => readWindowFilters(scope, window.location.href));
  const [selectedAssignee, setSelectedAssignee] = useState(windowFilters?.assignee ?? "");
  const [calendarSectionKey, setCalendarSectionKey] = useState(initialCalendarView.personal ? personalFilter : windowFilters?.section ?? "");
  const [formOpen, setFormOpen] = useState(false);
  const [readingAttachment,setReadingAttachment] = useState(false);
  const [uploads, setUploads] = useState<{ file: File; source?: string }[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [registrationRequested, setRegistrationRequested] = useState<{key:DutyEditorRow["key"]}>();
  const [registrationLinkRevision, setRegistrationLinkRevision] = useState(0);
  // Keep a rejected choice outside the per-section undo snapshot. Only an explicit
  // fresh selection (a new object) or unlink can make the draft savable again.
  const [rejectedStage, setRejectedStage] = useState<RegistrationStageChoice>();
  const stageNeedsReview = !!draft.stageChoice && draft.stageChoice === rejectedStage;
  const [presetMode,setPresetMode] = useState(false);
  const [selectingFiles, setSelectingFiles] = useState<{ scope: string }>();
  const [fileSelection, setFileSelection] = useState<{ scope: string; files: WorkflowFileReference[] }>();
  const [priorSelection, setPriorSelection] = useState<{ scope: string; files: WorkflowFileReference[] }>();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  const writing = useRef(false);
  const archiveWriting = useRef(false);
  const nameInput = useRef<HTMLTextAreaElement>(null);
  const entryInputId = useId();
  const openButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const inlineOpener = useRef<HTMLButtonElement | null>(null);
  const drawerNavigation = useRef<DrawerNavigation | null>(null);
  const calendarOpener = useRef<HTMLElement | null>(null);
  const restoreCalendarFocus = useRef<HTMLElement | null>(null);
  const registrationOpener = useRef<HTMLElement | null>(null);
  const completedPanel = useRef<HTMLDetailsElement>(null);
  const openCompletedOnList = useRef(false);
  const groupsId = useId();
  const calendarPanelId = useId();
  const manager = canManage && !!snapshot?.canManage;
  const institution = manager && (range === "institution" || range === "all");
  const teamScope = !manager && canViewTeam && !!snapshot?.actorTeam;
  const teamOnly = teamScope && range === "team";
  const ownSharedOnly = showingCalendar && !manager && !teamScope && range === "team";
  const assigneeFilter = institution ? snapshot?.assignees.find(person => person.id === selectedAssignee)?.id ?? "" : "";
  const boardEntries = useMemo(() => railBoardTemplates(templates, defaults?.overrides, boardDomains), [templates, defaults, boardDomains]);
  const boardByKey = useMemo(() => new Map(boardEntries.map(template => [boardQuickId(template.source), template])), [boardEntries]);
  const displayTasks = useMemo(() => linkedDutyDefaults(snapshot?.tasks ?? noDutyTasks, defaults?.overrides, boardDomains, templates),
    [snapshot, defaults, boardDomains, templates]);
  const middleTitles = useMemo(() => {
    const titles = dutyMiddleTitles(displayTasks, templates, defaults?.overrides);
    const byId = new Map(procedures.filter(row => row.middleTitle).map(row => [row.id, row]));
    const published = new Map(procedures.filter(row => row.middleTitle && !row.boardTaskId)
      .map(row => [JSON.stringify([row.section.trim().normalize(), row.middleTitle!.trim().normalize()]), row.middleTitle!]));
    const official = new Set(displayTasks.filter(task => task.boardSource).map(task => task.id));
    for (const entry of workflowCases) {
      if (official.has(entry.dutyId) && titles.has(entry.dutyId)) continue;
      const sourceId = entry.mapProcedureId ?? entry.templateId;
      const source = sourceId ? byId.get(sourceId) : undefined;
      const middle = source?.middleTitle ?? published.get(JSON.stringify([workflowCaseSection(entry).trim().normalize(), entry.title.trim().normalize()]));
      if (middle) titles.set(entry.dutyId, middle);
    }
    return titles;
  }, [displayTasks, templates, defaults, workflowCases, procedures]);
  const visibleTasks = useMemo(() => displayTasks.filter(task =>
    institution ? !assigneeFilter || isDutyAssignedTo(task, assigneeFilter) : isDutyAssignedTo(task, userId) &&
      (!ownSharedOnly || task.visibility === "team" || task.assigneeId !== userId)
  ), [displayTasks, institution, assigneeFilter, userId,ownSharedOnly]);
  // Explicit co-assignments already appear in ‘내 업무’, including private and team-visible work.
  const teamTasks = useMemo(() => !manager
    ? displayTasks.filter(task => !isDutyAssignedTo(task, userId) && task.visibility === "team") : [],
    [manager, displayTasks, userId]);
  const stageHelpCalendarTasks = useMemo(() => displayTasks.filter(task => task.sharedByStageHelp), [displayTasks]);
  const calendarTasks = useMemo(() => {
    const current = teamOnly ? (showingCalendar ? [...teamTasks, ...visibleTasks.filter(task => task.assigneeId !== userId)] : teamTasks) : (!teamScope || allCalendar) && teamTasks.length
      ? [...visibleTasks, ...teamTasks] : visibleTasks;
    if (!showingCalendar || range !== "team" || manager || !stageHelpCalendarTasks.length) return current;
    const listed = new Set(current.map(task => task.id));
    return [...current, ...stageHelpCalendarTasks.filter(task => !listed.has(task.id))];
  }, [visibleTasks, teamTasks, teamScope, teamOnly, allCalendar, showingCalendar, range, manager, stageHelpCalendarTasks, userId]);
  // Keep the calendar's range intact when opening a shared row from “내 업무”.
  const sharedCalendarTasks = useMemo(() => calendarSharedDuties(
    range === "mine" ? displayTasks : calendarTasks, userId, manager, snapshot?.actorTeam, snapshot?.assignees, assigneeFilter,
  ), [range, displayTasks, calendarTasks, userId, manager, snapshot, assigneeFilter]);
  const recurringDutyIds = useMemo(() => new Set(snapshot?.tasks.filter(task => task.calendar?.recurring).map(task => task.id)), [snapshot]);
  const grouped = useMemo(() => buckets(teamOnly ? teamTasks : visibleTasks, today), [visibleTasks, teamTasks, teamOnly, today]);
  const completionRecords = useMemo(() => completedDutyRecords(teamOnly ? teamTasks : visibleTasks), [visibleTasks, teamTasks, teamOnly]);
  const blocked = !!attempt || loading || saving || archiveBusy || defaultSaving;
  const workflows = useMemo(() => new Map(workflowCases.map(item => [item.dutyId, item])), [workflowCases]);
  const { categoryByDuty, categoryHistory } = useMemo(() => {
    const categories = new Map<string, string>();
    const history = new Map<string, CategoryHistoryEntry[]>();
    const assigned = new Map(displayTasks.map(task => [task.id, task]));
    const boardSections = new Map(templates.map(template => [template.id, template.structure.section]));
    const domainTitles = new Map(boardDomains.map(domain => [domain.id, domain.title]));
    function displaySection(task: SharedDuty, workflow?: WorkflowCaseSummary) {
      const source = task.boardSource;
      const archivedDomain = source?.retrospective?.domainId;
      return task.structure?.section || (source && boardSections.get(source.taskId)) ||
        (archivedDomain && domainTitles.get(archivedDomain)) || dutySection(task, workflow);
    }
    const add = (section: string, id: string, title: string, value: string) => {
      const key = workflowSectionKey(section);
      const entry = { id, title, completedOn: seoulToday(new Date(value)), completedAt: value };
      const group = history.get(key);
      if (group) group.push(entry);
      else history.set(key, [entry]);
    };
    for (const entry of workflowCases) {
      if (!assigned.has(entry.dutyId) && entry.status === "closed" && entry.completedAt)
        add(workflowCaseSection(entry), entry.dutyId, entry.title, entry.completedAt);
    }
    for (const task of displayTasks) {
      const section = displaySection(task, workflows.get(task.id));
      categories.set(task.id, section);
      if (task.completedAt) add(section, task.id, task.title, task.completedAt);
    }
    return { categoryByDuty: categories, categoryHistory: history };
  }, [displayTasks, workflows, workflowCases, templates, boardDomains]);
  const quickCategories = useMemo(() => calendarQuickCategories(boardEntries, calendarTasks, categoryByDuty, today,
    (task, childIndex) => canEditScheduledWork(task, userId, manager, childIndex), userId),
  [boardEntries, calendarTasks, categoryByDuty, today, userId, manager]);
  const calendarSections = boardDomains.length ? boardDomains : defaultCalendarSections;
  const calendarSection = calendarSections.find(section => section.id === calendarSectionKey)?.title ?? "";
  const showPersonalCategories = calendarSectionKey === personalFilter;
  const categoryKeys = useMemo(() => calendarSections.map(section => section.id), [calendarSections]);
  const personalCategories = useDutyPersonalCategories(dutyPersonalCategoryStorageKey(scope), categoryKeys);
  const historyIsolation = useDutyHistoryIsolation(scope);
  const canonicalSectionKeys = useMemo(() => new Map(calendarSections.map(section => [workflowSectionKey(section.title), section.id])), [calendarSections]);
  const boardDefaultsByActor = useMemo(() => new Map(defaults?.overrides.map(entry => [entry.actorId + ":" + boardQuickId(entry), entry])), [defaults]);
  function officialCategory(task: SharedDuty, childIndex?: number) {
    const source = task.boardSource;
    const itemId = childIndex === undefined ? source?.itemId : source?.childItemIds?.[childIndex];
    if (source && itemId !== undefined) {
      const changed = boardDefaultsByActor.get(task.assigneeId + ":" + boardQuickId({ taskId: source.taskId, itemId }));
      if (changed?.domainId !== undefined) return changed.domainId ?? undefined;
      const original = templates.find(template => template.id === source.taskId);
      if (source.retrospective) return original?.domainKey ?? source.retrospective.domainId ?? undefined;
      if (changed?.domainLabel && original?.domainKey) return original.domainKey;
    }
    const childSection = childIndex === undefined ? undefined : task.structure?.checklist[childIndex]?.section;
    return canonicalSectionKeys.get(workflowSectionKey(childSection || categoryByDuty.get(task.id) || ""));
  }
  function matchCategory(key?: string) {
    if (showPersonalCategories) return !personalCategories.hasDefault ||
      (key ? personalCategories.selected.includes(key) : personalCategories.includeOther);
    return !calendarSection || key === calendarSectionKey;
  }
  const filteredCalendarTask = calendarSection || showPersonalCategories ? (task: SharedDuty, childIndex?: number) =>
    (!showPersonalCategories || isDutyAssignedTo(task, userId)) && matchCategory(officialCategory(task, childIndex)) : undefined;
  const calendarTasksById = useMemo(() => new Map(calendarTasks.map(task => [task.id, task])), [calendarTasks]);
  const favoriteCategories = calendarFavoriteGroups(quickCategories, today, task => {
    const source = task.parentId && calendarTasksById.get(task.parentId);
    return matchCategory(source ? officialCategory(source, task.childIndex)
      : boardByKey.get(task.id)?.domainKey ?? canonicalSectionKeys.get(workflowSectionKey(task.category)));
  }, personalCategories.includeBoardTemplates);
  const repeatingCategories = useMemo(() => {
    const completed: CalendarQuickTask[] = [];
    const groups = quickCategories.flatMap(group => {
      const tasks = group.tasks.filter(task => {
        if (!task.recurring) return false;
        if (task.own && task.completed) { completed.push(task); return false; }
        return task.id === task.boardKey && !!task.assigned || task.kind === "existing" && !!task.own && !!task.canPlace;
      });
      return tasks.length ? [{ ...group, tasks }] : [];
    });
    if (completed.length) groups.push({ key:"completed-repeats", category:"완료한 반복 업무", tasks:completed, recentCount:0, lastUsedOn:null });
    return groups;
  }, [quickCategories]);
  const inlineTask = inlineWorkflow && snapshot?.tasks.find(task => task.id === inlineWorkflow.taskId);
  const inlineCaseId = inlineWorkflow?.caseId ?? (inlineTask ? workflows.get(inlineTask.id)?.id : undefined);
  const calendarDetailTask = (id: string) => calendarTasksById.get(id) ?? sharedCalendarTasks.find(task => task.id === id);
  // A meeting row must be both on this map and openable by the same
  // calendar drawer. Only an explicit assignment or team visibility counts.
  const meetingDutyIds = useMemo(() => {
    const ids = new Set<string>();
    if (display !== "map") return ids;
    for (const task of calendarTasks) {
      if (manager || isDutyAssignedTo(task, userId)) ids.add(task.id);
    }
    for (const task of sharedCalendarTasks) ids.add(task.id);
    return ids;
  }, [display, manager, calendarTasks, sharedCalendarTasks, userId]);
  const drawerTask = calendarDrawer && calendarDetailTask(calendarDrawer.taskId);
  const drawerTaskId = drawerTask?.id;
  const loadDrawerHistory = useCallback(() => drawerTaskId ? api.detailsHistory(drawerTaskId) : Promise.resolve([]), [api, drawerTaskId]);
  const drawerCaseId = calendarDrawer?.caseId ?? (drawerTask ? workflows.get(drawerTask.id)?.id : undefined);
  const drawerChild = calendarDrawer?.childIndex;
  const drawerQuickTask = drawerTask && drawerTask.assigneeId === userId
    ? quickCategories.flatMap(group => group.tasks).find(task => task.parentId === drawerTask.id && task.childIndex === drawerChild)
    : undefined;
  const drawerDate = calendarDrawer?.fromCalendarCell ? calendarDrawer.occurrenceOn : undefined;
  const drawerBoardMiddle = drawerTask?.boardSource && boardByKey.get(boardQuickId({ taskId: drawerTask.boardSource.taskId, itemId: null }));
  const availableDrawerChild = drawerChild === undefined || !!drawerTask?.structure?.checklist[drawerChild];
  const inlineSection = inlineTask ? categoryByDuty.get(inlineTask.id) : undefined;
  const drawerSummary = drawerTask ? workflows.get(drawerTask.id) : undefined;
  const drawerParentSection = drawerTask ? categoryByDuty.get(drawerTask.id) : undefined;
  const drawerSection = (drawerChild === undefined ? undefined : drawerTask?.structure?.checklist[drawerChild]?.section) ?? drawerParentSection;
  const drawerProcedureSection = drawerSummary ? workflowCaseSection(drawerSummary) : drawerParentSection;
  const editableSections = useMemo(() => [...new Set([
    ...Object.values(workflowProcedures).map(procedure => procedure.section),
    ...procedures.map(procedure => procedure.section), ...boardDomains.map(domain => domain.title), "기타", "미지정",
  ])].sort((left, right) => left.localeCompare(right, "ko")), [procedures, boardDomains]);
  const relatedCases = useMemo(() => relatedWorkflowCases(workflowCases, inlineSection, inlineCaseId), [workflowCases, inlineSection, inlineCaseId]);
  const drawerRelatedCases = useMemo(() => relatedWorkflowCases(workflowCases, drawerProcedureSection, drawerCaseId),
    [workflowCases, drawerProcedureSection, drawerCaseId]);
  const staff = manager ? snapshot?.assignees.find(a => a.id === (draft.assigneeId || userId)) : null;
  const team = manager ? staff?.team : snapshot?.actorTeam;
  const draftVisibility = draft.shared && team ? "team" : "private";
  const draftShape = dutyCalendarInterval({ dueOn: draft.dueOn || null, calendar: draft.calendar, visibility: draftVisibility })?.shape
    ?? (draft.calendar.importance === "low" ? "dot" : "bar");
  // Calendar shape can also change via importance. Pause manual band plans until the band is selected again.
  const pausedPlan = draftShape === "dot" && plannedWorkflow && plannedWorkflow.mode !== "template";
  const workflowDraft = pausedPlan ? null : plannedWorkflow;
  const stageActions = draftShape === "bar" ? workflowDraft?.stageActions ?? [] : [];
  const latestRequests=stageActions.filter((row):row is Extract<StageAction,{kind:"ask"}>=>row.kind==="ask");
  const activeProcedure = workflowDraft?.mode === "template"
    ? procedures.find(procedure => procedure.id === workflowDraft.templateId && procedure.revision === workflowDraft.templateRevision)
    : undefined;
  const invalidDotPlan = workflowDraft?.dotPlans?.find(plan => Boolean(plan.assigneeId && (!plan.note.trim() || plan.assigneeId === userId ||
    plan.assigneeId === draft.assigneeId || !snapshot?.assignees.some(person => person.id === plan.assigneeId))));
  const workflowReady = !workflowDraft || Number.isInteger(workflowDraft.year) && workflowDraft.year >= 1900 && workflowDraft.year <= 2200
    && workflowDraft.steps.length > 0 && workflowDraft.steps.length <= workflowStepLimit
    && !invalidDotPlan && workflowDraft.steps.every(step => step.title.trim() && validWorkflowStepPlan(step, false))
    && (workflowDraft.mode === "template" ? !!activeProcedure : workflowDraft.mode === "new" || !!workflowDraft.sourceCaseId);
  const entryTitle = dutyEntryTitle(draft);
  const hasFallbackTitle = !!entryTitle && !draft.checklist[0]?.title.trim();
  const entrySection = draft.section || activeProcedure?.section || "";
  const personalEntry = formOpen && !teamOnly && (!manager || staff?.id === userId) &&
    !draft.shared && !draft.coAssigneeIds.length && !draft.repeatSource;
  const examples = useMemo(() => personalEntry
    ? appearanceHistory(quickCategories,calendarTasksById,userId,historyIsolation.ids,today) : [],
    [personalEntry,quickCategories,calendarTasksById,userId,historyIsolation.ids,today]);
  const recommendation = useMemo(() => recommendAppearance(examples,entryTitle,entrySection), [examples,entryTitle,entrySection]);
  const changeShape = (shape: CalendarShape) =>
    setDraft(current => ({ ...current, calendar:calendarForShape(current.calendar,shape) }));
  const multiDay = draft.calendar.startOn && draft.dueOn && draft.calendar.startOn !== draft.dueOn;
  const appearanceHint = recommendation && !(recommendation.shape === "dot" && (plannedWorkflow || multiDay)) &&
    <AppearanceSuggestion value={draftShape} suggestion={recommendation} apply={changeShape} />;
  const categoryFileContext = entrySection && draft.middleTitle ? {
    section: entrySection, middleTitle: draft.middleTitle, boardTaskId: draft.boardSource?.taskId ?? procedures.find(row => row.id === draft.mapMiddleId)?.boardTaskId ?? null,
  } : null;
  const fileContext = draft.referenceCaseId ? { caseId: draft.referenceCaseId, originalsOnly: true as const } : draft.stageChoice?.stepKey
    ? { caseId: draft.stageChoice.caseId, stepKey: draft.stageChoice.stepKey } : categoryFileContext;
  const fileScope = JSON.stringify([projectId, userId, formOpen, fileContext]);
  const priorScope = JSON.stringify([projectId, userId, formOpen, plannedWorkflow?.sourceCaseId]);
  const manualFiles = fileSelection?.scope === fileScope ? fileSelection.files : [];
  const priorFiles = workflowDraft?.sourceCaseId && priorSelection?.scope === priorScope ? priorSelection.files : [];
  const visibleUpload = (upload: typeof uploads[number]) => !upload.source || !!workflowDraft?.sourceCaseId && upload.source === priorScope;
  const registrationFiles = uploads.filter(visibleUpload).map(upload => upload.file);
  const revisions = uploads.filter(upload => upload.source === priorScope).map(upload => upload.file);
  function updateUploads(files: File[], source?: string) {
    setUploads(previous => [
      ...previous.filter(upload => source ? upload.source !== source : !visibleUpload(upload)),
      ...files.map(file => previous.find(upload => upload.file === file) ?? { file, source }),
    ]);
  }
  const referenceFiles = [...new Map([...manualFiles, ...priorFiles].map(file => [referenceId(file),file])).values()];
  useEffect(() => {
    setPriorSelection(previous => previous?.scope === priorScope ? previous : undefined);
    setUploads(previous => previous.filter(upload => !upload.source || upload.source === priorScope));
  }, [priorScope]);
  useEffect(() => {
    setFileSelection(previous => previous?.scope === fileScope ? previous : undefined);
  }, [fileScope]);
  const entrySections = useMemo(() => [...new Set([...dutyEntrySections(calendarSections, boardEntries, entrySection),
    ...procedures.filter(row => row.middleTitle).map(row => row.section)])], [calendarSections, boardEntries, entrySection, procedures]);
  const middleOptions = useMemo(() => dutyEntryMiddleOptions(boardEntries, entrySection, draft.templateId), [boardEntries, entrySection, draft.templateId]);
  const selectedMiddle = draft.templateId ? boardByKey.get(boardQuickId({ taskId: draft.templateId, itemId: null })) : undefined;
  const mapMiddleOptions = procedures.filter(row => row.middleTitle && row.section === entrySection &&
    (!row.boardTaskId || !middleOptions.some(board => board.id === row.boardTaskId)));
  const entryMiddleValue = draft.templateId || (draft.mapMiddleId ? "map:" + draft.mapMiddleId : draft.middleTitle ? "current" : "");
  const entryDomainKey = selectedMiddle?.domainKey;
  const entryProcedures = procedures.filter(item => item.middleTitle
    ? item.id === workflowDraft?.templateId || item.id === draft.mapMiddleId ||
      !!draft.templateId && item.boardTaskId === draft.templateId
    : !draft.section || item.section === draft.section || entryDomainKey !== undefined && item.domainKey === entryDomainKey);
  const refreshWorkflows = useCallback(() => setWorkflowRevision(n => n + 1), []);
  const calendarSaved = useCallback(() => { notifyCalendarSaved({ projectId, userId }); refreshWorkflows(); },
    [projectId, userId, refreshWorkflows]);
  const workflowChanged = useCallback((change?: "timeline") => {
    if (change === "timeline") setRevision(n => n + 1);
    calendarSaved();
  }, [calendarSaved]);
  const refreshOtherWindow = useCallback(() => {
    if (!active()) return;
    setLoading(true);
    setRevision(n => n + 1);
    refreshWorkflows();
  }, [active, refreshWorkflows]);
  const refresh = () => { refreshOtherWindow(); onRefreshDefaults?.(); };
  const archivePending = useCallback((pending: boolean) => {
    archiveWriting.current = pending;
    setArchiveBusy(pending);
    onPendingChange?.(pending || writing.current);
  }, [onPendingChange]);

  useEffect(() => {
    let current = true;
    setProceduresLoading(true);
    setProceduresError("");
    void proceduresApi.list().then(data => {
      if (current) setProcedures(data);
    }).catch(error => {
      if (!current) return;
      setProcedures([]);
      setProceduresError(error instanceof Error ? error.message : "업무분장표 절차를 다시 불러와 주세요.");
    }).finally(() => { if (current) setProceduresLoading(false); });
    return () => { current = false; };
  }, [proceduresApi, procedureReloadToken, workflowRevision]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => onPendingChange?.(false), [onPendingChange]);
  useEffect(() => {
    setRecentColorState({ key: colorHistoryKey, colors: loadRecentColors(colorHistoryKey) });
  }, [colorHistoryKey]);
  useEffect(() => {
    let current = true;
    setWorkflowLoading(true);
    setWorkflowError("");
    void workflowApi.list().then(cases => {
      if (current) setWorkflowCases(cases);
    }).catch(error => {
      if (!current) return;
      setWorkflowCases([]);
      setWorkflowError(error instanceof Error ? error.message : "보관함을 다시 불러와 주세요.");
    }).finally(() => { if (current) setWorkflowLoading(false); });
    return () => { current = false; };
  }, [workflowApi, workflowRevision]);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setReadError("");
    void api.list(view).then(data => {
      if (!current) return;
      if (view === "institution" && !data.canManage) {
        throw new SharedDutyError("access", "기관 업무를 확인하려면 관리자 권한이 필요합니다.");
      }
      setSnapshot(data);
    }).catch(error => {
      if (!current) return;
      setSnapshot(null);
      setReadError(error instanceof Error ? error.message : "업무를 불러오지 못했습니다. 다시 조회해 주세요.");
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [api, view, revision]);
  useEffect(() => {
    if (formOpen) nameInput.current?.focus({ preventScroll: true });
  }, [formOpen]);
  useLayoutEffect(() => {
    if (calendarDrawer || blocked || !restoreCalendarFocus.current) return;
    const opener = restoreCalendarFocus.current;
    restoreCalendarFocus.current = null;
    const listId = opener.dataset.dutyListRecord;
    const moved = listId && document.querySelector<HTMLButtonElement>(`button[data-duty-list-record="${CSS.escape(listId)}"]`);
    const target = opener.isConnected && !opener.matches(":disabled") ? opener : moved || openButton.current;
    const group = moved && target?.closest("details.shared-duty-group");
    if (group instanceof HTMLDetailsElement) group.open = true;
    target?.focus({ preventScroll: true });
  }, [calendarDrawer, blocked]);
  useEffect(() => {
    if (display === "list" && openCompletedOnList.current && completedPanel.current) {
      openCompletedOnList.current = false;
      revealCompleted();
    }
  }, [display, snapshot]);

  function dismissForm() {
    setConfirmRequests(false);
    const opener = registrationOpener.current;
    registrationOpener.current = null;
    setFormOpen(false);
    setRegistrationRequested(undefined);
    setRejectedStage(undefined);
    setPresetMode(false);
    setCalendarRegistration(false);
    setDraft(emptyDraft);
    setUploads([]);
    setWorkflowDraft(null);
    setAwaitingProcedure(false);
    setWriteError("");
    requestAnimationFrame(() => {
      (opener?.isConnected ? opener : openButton.current)?.focus({ preventScroll: !!opener });
    });
  }

  function rememberSavedCalendarColor(calendar: SharedDutyCalendarSettings | undefined, current?: SharedDutyCalendarSettings) {
    if (!calendar) return;
    const color = calendar.color ?? calendar.defaultColor;
    const prior = current?.color ?? current?.defaultColor;
    if (!color || color.toLowerCase() === prior?.toLowerCase()) return;
    const next = normalizeRecentDutyColors([color, ...loadRecentColors(colorHistoryKey), ...recentColors]);
    setRecentColorState({ key: colorHistoryKey, colors: next });
    try { window.localStorage.setItem(colorHistoryKey, JSON.stringify(next)); }
    catch { /* Keep the current tab's colors if device storage is unavailable. */ }
  }

  function refreshCollaborationInbox() {
    if (!active()) return;
    window.dispatchEvent(new Event(stageHelpChanged));
    window.dispatchEvent(new Event(dotAssignmentChanged));
  }

  function closeShare() {
    setShareTarget(undefined);
    requestAnimationFrame(() => shareOpener.current?.focus({ preventScroll: true }));
  }

  async function send(submission: Submission, previous?: Attempt, fromArchive = false) {
    if (writing.current || archiveWriting.current && !fromArchive || !active()) return false;
    writing.current = true;
    onPendingChange?.(true);
    setSaving(true);
    setWriteError("");
    setFeedback("");
    let request = previous;
    try {
      if (!request && submission.stageQueue?.length) {
        try { await verifyStageActions(received,submission.stageQueue); }
        catch (error) {
          if (mounted.current && active()) {
            setWriteError(error instanceof Error ? error.message : "선택한 자료의 권한을 확인해 주세요.");
            setRegistrationRequested({key:"stages"});
          }
          return false;
        }
      }
      request ??= { ...submission, ...await (isWorkflowSubmission(submission.command)
        ? reserveStaffWorkflowRequest(scope, submission.command) : reserveSharedDutyRequest(scope, submission.command)) };
      if (!mounted.current || !active()) return false;
      setAttempt(request);
      const command = request.command;
      const receipt = request.receipt ?? (isWorkflowSubmission(command)
        ? await workflowApi.command(command, request.id) : await api.command(command, request.id));
      if (!mounted.current || !active()) return false;
      if (request.files?.length) {
        const originals = request.originals ?? request.files;
        request = {...request,receipt,originals};
        setAttempt(request);
        for (const original of originals) {
          await dutyAttachmentApi.upload(receipt.id,original,request.id);
          request = {...request, originals:request.originals!.filter(item => item !== original)};
          if (!mounted.current || !active()) return false;
          setAttempt(request);
        }
      }
      // Keep the creation receipt and exact operation IDs until all stage writes are acknowledged.
      if (request.stageQueue?.length) {
        const pending = request.stageQueue;
        request={...request,receipt};
        setAttempt(request);
        for(const action of pending){
          await runStageAction(received,receipt.id,action);
          if (!mounted.current || !active()) return false;
          request={...request,stageQueue:request.stageQueue!.filter(row=>row.requestId!==action.requestId)};
          setAttempt(request);
          if(action.kind==="ask")refreshCollaborationInbox();
        }
      }
      const createdWorkflow = isWorkflowSubmission(command) ? receipt : null;
      if (!mounted.current || !active()) return false;
      request.release();
      setAttempt(null);
      if (command.op === "create") {
        const task = "task" in command ? command.task : command;
        rememberSavedCalendarColor(task.calendar);
        let preferenceWarning = "";
        if (!request.quickAction && draft.rememberOwner && task.calendar?.bandScope && task.calendar.bandScope !== draft.initialOwner) {
          try { window.localStorage.setItem(ownerKey, task.calendar.bandScope); }
          catch { preferenceWarning = " 이 브라우저에 주관 기본값을 저장하지 못했습니다."; }
        }
        if (!request.quickAction && !rememberRepeatDates(draft.datePlan)) {
          preferenceWarning += " 이 브라우저에 날짜 변경 설정을 저장하지 못했습니다.";
        }
        if (!request.quickAction) dismissForm();
        if (request.quickAction === "repeat") closeRepeatCreate();
        if (!request.quickAction && display === "map") {
          focusMapDuty(receipt.id);
        } else if (!request.quickAction && !calendarRegistration) {
          if (createdWorkflow) openWorkflow(createdWorkflow.id);
          else changeDisplay("list");
        }
        if (task.assigneeId !== userId && !task.coAssigneeIds?.includes(userId)) {
          setRange("institution");
          setSelectedAssignee("");
        }
        setFeedback(request.quickAction === "date"
          ? `‘${request.title}’ 업무를 ${task.dueOn}에 추가했습니다.`
          : `‘${request.title}’ 업무를 ${task.assigneeId === userId ? "등록" : "배정"}했습니다.` + preferenceWarning +
            (stageActions.length ? " 단계 자료 "+(stageActions.length-latestRequests.length)+"건 반영 · 최신본 요청 "+latestRequests.length+"건 전송" : ""));
      } else if (command.op === "attach" && createdWorkflow) {
        setInlineWorkflow(current => current?.taskId === command.dutyId ? { ...current, caseId: createdWorkflow.id } : current);
        setCalendarDrawer(current => current?.taskId === command.dutyId ? { ...current, caseId: createdWorkflow.id } : current);
      } else if (command.op === "editDetails") {
        if (command.calendar) rememberSavedCalendarColor(command.calendar, snapshot?.tasks.find(task => task.id === command.id)?.calendar);
        if (command.dueOn === undefined) setFeedback(`‘${request.title}’ 업무를 수정했습니다.`);
        else setFeedback(`‘${request.title}’ 업무의 마감일을 ${command.dueOn ?? "미정"}으로 변경했습니다.`);
      } else if (command.op === "edit" || command.op === "renameSubtask") setFeedback(`‘${request.title}’ 업무를 수정했습니다.`);
      else if (command.op === "setCalendar") {
        rememberSavedCalendarColor(command.calendar, snapshot?.tasks.find(task => task.id === command.id)?.calendar);
        setFeedback(`‘${request.title}’의 캘린더 표시를 저장했습니다.`);
      }
      else if (command.op === "setSchedule") setFeedback(`‘${request.title}’의 일정을 저장했습니다.`);
      else if (command.op === "setDatePresence") setFeedback(
        command.visible ? `‘${request.title}’ 업무를 ${command.date}에 추가했습니다.`
          : `‘${request.title}’ 업무의 ${command.date} 캘린더 표시를 숨겼습니다.`);
      else if (command.op === "reopen") setFeedback(`‘${request.title}’ 업무를 진행 중으로 되돌렸습니다.`);
      else if (command.op === "delete") {
        setFeedback(snapshot?.trashAvailable ? `‘${request.title}’ 업무를 휴지통으로 이동했습니다.` : `‘${request.title}’ 업무를 삭제했습니다.`);
        if (command.childIndex === null) refreshCollaborationInbox();
      }
      else if (command.op === "addSubtask") setFeedback(`‘${request.title}’의 세부업무를 추가했습니다.`);
      else setFeedback(`‘${request.title}’ 업무를 완료했습니다.`);
      notifyCalendarSaved(scope);
      refresh();
      if (command.op !== "attach" && !request.quickAction && !calendarRegistration && !calendarDrawer && display !== "category") {
        requestAnimationFrame(() => result.current?.focus());
      }
      return true;
    } catch (error) {
      if (!mounted.current || !active()) return false;
      if (request?.receipt && request.originals?.length) {
        const reason = error instanceof Error ? error.message : "저장소 연결을 확인해 주세요.";
        setWriteError(`업무는 저장했습니다. 원본 ${request.originals.length}개의 첨부가 남았습니다. ${reason}`);
      } else if (request?.receipt && request.stageQueue?.length) {
        const first=request.stageQueue[0];
        setWriteError(`업무는 저장했습니다. ${actionName[first.kind]} ‘${first.file.name}’ 등 ${request.stageQueue.length}건의 처리가 남았습니다. `+
          (error instanceof Error?error.message:"다시 시도해 주세요."));
      } else if (error instanceof SharedDutyError && error.code !== "unavailable") {
        if (error.code === "access") setSnapshot(null);
        else request?.release();
        const command = request?.command;
        const needsCollaborationConfirmation = error.reason === "collaborationConfirmation" && command?.op === "delete" && !command.unlinkCollaboration;
        if ((needsCollaborationConfirmation || error.reason === "linkedRecords") && command?.op === "delete") {
          setCalendarDrawer(current => current?.taskId === command.id && (current.childIndex ?? null) === command.childIndex
            ? { ...current, deleteProtected: error.reason === "linkedRecords",
              collaborationDeleteRevision: needsCollaborationConfirmation ? command.expectedRevision : undefined }
            : current);
        }
        if (error.reason === "revision" && calendarDrawer?.childIndex !== undefined) {
          if (request?.command.op === "reopen") {
            // Checklist indices can shift between revisions. Return to the same task to select the current child.
            setCalendarDrawer({ taskId: calendarDrawer.taskId });
          } else if (request?.command.op !== "editDetails" && request?.command.op !== "setSchedule") {
            restoreCalendarFocus.current = calendarOpener.current;
            calendarOpener.current = null;
            setCalendarDrawer(null);
          }
        }
        setAttempt(null);
        if (error.reason === "referenceFiles") { setFileSelection(undefined); setPriorSelection(undefined); }
        if (error.reason === "stageLink") {
          setRegistrationRequested({key: draftShape === "dot" ? "parent" : "stages"});
          setRegistrationLinkRevision(n => n + 1);
          setRejectedStage(draft.stageChoice);
        }
        const confirmingDelete = needsCollaborationConfirmation && command?.op === "delete" && calendarDrawer?.taskId === command.id &&
          (calendarDrawer.childIndex ?? null) === command.childIndex;
        setWriteError(confirmingDelete || (error.reason === "stageLink" && draft.stageChoice) ? "" : error.message);
        refresh();
      } else {
        setWriteError(request
          ? "저장 결과를 확인하지 못했습니다. 같은 요청을 다시 보내면 중복 저장 없이 확인할 수 있습니다."
          : "저장 요청을 준비하지 못했습니다. 다시 시도해 주세요.");
      }
      return false;
    } finally {
      writing.current = false;
      if (mounted.current && active()) {
        onPendingChange?.(archiveWriting.current);
        setSaving(false);
      }
    }
  }

  // Returning after a partial upload keeps the already-confirmed duty and originals.
  function finishWithoutPendingOriginals() {
    if (!attempt?.receipt || !attempt.originals?.length) return Promise.resolve(false);
    return send(attempt,{...attempt,files:[],originals:[]}).then(finished => {
      if (finished) setFeedback("업무와 첨부가 끝난 원본을 저장했습니다. 나머지 파일은 업무 수정에서 추가할 수 있습니다.");
      return finished;
    });
  }

  function submit(confirmed=false) {
    if (!snapshot || blocked || readingAttachment || selectingFiles?.scope === fileScope || awaitingProcedure || !workflowReady || !entryTitle || (manager && !staff)) return;
    if (stageNeedsReview || (draft.stageChoice && !draft.stageChoice.stepKey)) {
      setRegistrationRequested({key: draftShape === "dot" ? "parent" : "stages"});
      setWriteError("상위 업무에 연결할 진행 단계를 선택해 주세요.");
      return;
    }
    const title = entryTitle;
    const entry = buildDutyEntry(draft, workflowDraft ? noEntryDefaults : boardByKey, entrySection);
    const calendarError = calendarSettingsError(draft.calendar, draft.dueOn || null);
    if (calendarError) { setWriteError(calendarError); return; }
    if (entry.title.length > structureLimits.title || entrySection.length > structureLimits.section ||
        draft.checklist.length > structureLimits.checklist || draft.checklist.some(child => child.title.trim().length > structureLimits.title)) {
      setWriteError("분류와 세부 할 일의 길이 및 개수를 확인해 주세요.");
      return;
    }
    if (draft.coAssigneeIds.some(id => id === (staff?.id ?? userId) || !snapshot.assignees.some(person => person.id === id))) {
      setWriteError("함께 수행할 직원 목록이 변경되었습니다. 참여자에서 공동 담당을 다시 선택해 주세요.");
      return;
    }
    const task: Extract<SharedDutyCommand, { op: "create" }> = {
      op: "create", ...entry, assigneeId: staff?.id ?? userId, dueOn: draft.dueOn || null,
      visibility: draftVisibility,
      ...(draft.metadata && JSON.stringify(draft.metadata) !== JSON.stringify(emptyDutyMetadata) ? {metadata:draft.metadata} : {}),
      ...(referenceFiles.length ? { referenceFiles } : {}),
      ...(draft.stageChoice?.stepKey ? { linkToStage: { caseId: draft.stageChoice.caseId, stepKey: draft.stageChoice.stepKey, expectedRevision: draft.stageChoice.expectedRevision, kind: draftShape === "bar" ? "band" as const : "dot" as const } } : {}),
      ...(draft.coAssigneeIds.length ? { coAssigneeIds: draft.coAssigneeIds } : {}),
      ...(hasCalendarSettings(draft.calendar) ? { calendar: draft.calendar } : {}),
    };
    if (latestRequests.length && !confirmed) { setConfirmRequests(true); return; }
    setConfirmRequests(false);
    let command:WorkflowCreate|typeof task=task;
    if(workflowDraft){
      const {stageActions:localActions,...plan}=workflowDraft;
      command={...plan,task,op:"create",steps:plan.steps.map(step=>({...step,title:step.title.trim()}))};
    }
    const stageQueue=[...stageActions.filter(row=>row.kind!=="ask"),...latestRequests];
    void send({ title, command, ...(registrationFiles.length ? {files:registrationFiles} : {}), ...(stageQueue.length?{stageQueue}:{}) });
  }

  async function complete(task: SharedDuty, childIndex?: number) {
    if (blocked || task.completedAt || task.assigneeId !== userId) return false;
    if (childIndex !== undefined) {
      const child = task.structure?.checklist[childIndex];
      if (!child || task.completedSubtasks?.some(entry => entry.index === childIndex)) return false;
      return send({ title: child.title, command: { op: "completeSubtask", id: task.id, childIndex, expectedRevision: task.revision ?? 1 } });
    }
    if (pendingChildren(task)) return false;
    return send({ title: task.title, command: { op: "complete", id: task.id } });
  }

  async function reopen(task: SharedDuty, childIndex?: number) {
    const completedAt = completionRecordAt(task, childIndex);
    if (blocked || task.assigneeId !== userId || !completedAt) return false;
    const title = childIndex === undefined ? task.title : task.structure?.checklist[childIndex]?.title;
    if (!title) return false;
    return send({ title, command: { op: "reopen", id: task.id, childIndex: childIndex ?? null,
      expectedRevision: task.revision ?? 1, expectedCompletedAt: completedAt } });
  }

  function canEditTask(task: SharedDuty, childIndex?: number) {
    return canEditScheduledWork(task, userId, manager, childIndex);
  }

  function canDeleteTask(task:SharedDuty, childIndex?:number) {
    return childIndex===undefined ? (task.assigneeId===userId || manager) : canEditTask(task,childIndex);
  }
  function canEditDetails(task: SharedDuty, childIndex?: number) {
    return (task.assigneeId === userId || manager) &&
      (childIndex === undefined || !!task.structure?.checklist[childIndex]);
  }

  function shareTeamFor(task: SharedDuty) {
    return task.assigneeId === userId ? snapshot?.actorTeam : snapshot?.assignees.find(staff => staff.id === task.assigneeId)?.team;
  }

  function editDetails(task: SharedDuty, values: Partial<DutyDetailsChanges>, childIndex?: number, files:File[] = []) {
    if (blocked || !canEditDetails(task, childIndex)) return Promise.resolve(false);
    const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
    const currentTitle = child?.title ?? task.title;
    const currentSection = child ? child.section ?? null : categoryByDuty.get(task.id) ?? dutySection(task);
    const title = values.title === undefined ? currentTitle : values.title.trim();
    const section = values.section === undefined ? currentSection : values.section?.trim() || null;
    const patch: Partial<DutyDetailsChanges> = {};
    const structured = task.structure || values.workType || section && section !== currentSection;
    if (!title || title.length > (structured ? structureLimits.title : 200)) {
      setWriteError("업무명을 확인해 주세요.");
      return Promise.resolve(false);
    }
    if (title !== currentTitle) patch.title = title;
    if (values.workType !== undefined && values.workType !== ((child ? child.workType : task.structure?.workType) ?? null)) patch.workType = values.workType;
    if (section !== currentSection && (section !== null || child)) {
      if (section && !editableSections.includes(section)) {
        setWriteError("현재 기관에서 사용할 수 있는 업무 카테고리를 다시 선택해 주세요.");
        return Promise.resolve(false);
      }
      patch.section = section;
    }
    if (!child && !task.completedAt) {
      if (values.dueOn !== undefined && values.dueOn !== task.dueOn) {
        const error = values.dueOn && !opsDate(values.dueOn) ? "마감일을 확인해 주세요." :
          values.calendar || task.calendar ? calendarSettingsError((values.calendar ?? task.calendar)!, values.dueOn) : "";
        if (error) { setWriteError(error); return Promise.resolve(false); }
        patch.dueOn = values.dueOn;
      }
      if (values.visibility !== undefined && values.visibility !== task.visibility) {
        if (values.visibility === "team" && !shareTeamFor(task)) {
          setWriteError("현재 담당자의 소속 팀을 확인해 주세요.");
          return Promise.resolve(false);
        }
        patch.visibility = values.visibility;
      }
    }
    if (!task.completedAt && childIndex === undefined) {
      if (values.metadata) patch.metadata=values.metadata;
      if (values.calendar) patch.calendar=values.calendar;
    }
    if (values.schedule && childIndex !== undefined && canEditTask(task,childIndex)) patch.schedule=values.schedule;
    if (!Object.keys(patch).length) {
      if (!files.length) return Promise.resolve(true);
      patch.title=title;
    }
    return send({ title, ...(files.length ? {files} : {}), command: {
      op: "editDetails", id: task.id, childIndex: childIndex ?? null, expectedRevision: task.revision ?? 1, ...patch,
    } });
  }

  function deleteTask(task: SharedDuty, childIndex?: number, unlinkCollaboration?: true) {
    if (blocked || !canDeleteTask(task, childIndex)) return Promise.resolve(false);
    const title = childIndex === undefined ? task.title : task.structure!.checklist[childIndex].title;
    return send({ title, command: { op: "delete", id: task.id, childIndex: childIndex ?? null, expectedRevision: task.revision ?? 1,
      ...(unlinkCollaboration ? { unlinkCollaboration } : {}) } });
  }

  function setDutyDatePresence(task: SharedDuty, childIndex: number | undefined, date: string, visible: boolean, displayTitle?: string) {
    if (blocked || !opsDate(date) || !canEditTask(task, childIndex)) return Promise.resolve(false);
    const title = displayTitle ?? (childIndex === undefined ? task.title : task.structure!.checklist[childIndex].title);
    return send({ title, quickAction: "date", command: { op: "setDatePresence", id: task.id,
      childIndex: childIndex ?? null, date, visible, expectedRevision: task.revision ?? 1 } });
  }

  function editCalendar(task: SharedDuty, calendar: SharedDutyCalendarSettings) {
    if (blocked || !canEditTask(task)) return Promise.resolve(false);
    const error = calendarSettingsError(calendar, task.dueOn);
    if (error) { setWriteError(error); return Promise.resolve(false); }
    return send({ title: task.title, command: { op: "setCalendar", id: task.id, calendar, expectedRevision: task.revision ?? 1 } });
  }

  function saveSchedule(task: SharedDuty, childIndex: number | undefined, schedule: SharedDutyDatePlan) {
    if (blocked || !canEditTask(task, childIndex)) return Promise.resolve(false);
    if (schedule.startOn !== null && !opsDate(schedule.startOn) || schedule.dueOn !== null && !opsDate(schedule.dueOn)) {
      setWriteError("시작일과 마감일을 확인해 주세요.");
      return Promise.resolve(false);
    }
    const current = dutyDatePlan(task, childIndex);
    if (schedule.startOn && schedule.dueOn && schedule.startOn > schedule.dueOn) {
      setWriteError("시작일은 마감일과 같거나 그보다 앞서야 합니다.");
      return Promise.resolve(false);
    }
    if (current.startOn === schedule.startOn && current.dueOn === schedule.dueOn && current.recurring === schedule.recurring &&
      current.repeat === schedule.repeat) return Promise.resolve(true);
    const title = childIndex === undefined ? task.title : task.structure!.checklist[childIndex].title;
    return send({ title, command: { op: "setSchedule", id: task.id, childIndex: childIndex ?? null,
      expectedRevision: task.revision ?? 1, schedule } });
  }

  function addChild(task: SharedDuty, input: string, workType: WorkType) {
    if (blocked || !canEditTask(task)) return Promise.resolve(false);
    const title = input.trim();
    if (!title || title.length > structureLimits.title || (task.structure?.checklist.length ?? 0) >= structureLimits.checklist) {
      setWriteError("하위업무 이름과 추가할 수 있는 개수를 확인해 주세요.");
      return Promise.resolve(false);
    }
    return send({ title: task.title, command: { op: "addSubtask", id: task.id, title, workType, expectedRevision: task.revision ?? 1 } });
  }

  function setDutyAddress(panel: DutyDisplay, id: string | null = null, stepKey?: string) {
    const url = new URL(window.location.href);
    if (panel === "archive" || panel === "map") url.searchParams.set("dutyPanel", panel);
    else url.searchParams.delete("dutyPanel");
    if (panel !== "archive" || id !== url.searchParams.get("dutyCase") || stepKey && stepKey !== url.searchParams.get("dutyStep"))
      url.searchParams.delete("dutyDot");
    if (panel === "archive" && id && stepKey) url.searchParams.set("dutyStep", stepKey);
    else if (panel !== "archive" || id !== url.searchParams.get("dutyCase")) url.searchParams.delete("dutyStep");
    if (panel === "archive" && id) url.searchParams.set("dutyCase", id);
    else url.searchParams.delete("dutyCase");
    if (panel === "map" && id) url.searchParams.set("dutyMapFocus", id);
    else url.searchParams.delete("dutyMapFocus");
    url.searchParams.delete("dutyMapNode");
    url.searchParams.delete("dutyMapNodeRevision");
    if (panel !== "map") url.searchParams.delete("dutyMapView");
    window.history.replaceState(window.history.state, "", url);
  }
  function updateCaseAddress(id: string | null, archive: boolean) {
    setDutyAddress(archive ? "archive" : "calendar", id);
    setRequestedCase(id);
  }
  function focusMapDuty(id: string | null) {
    setMapFocus(id);
    setDutyAddress("map", id);
  }
  function changeDisplay(next: DutyDisplay) {
    if (archiveWriting.current || writing.current && next !== "list") return;
    if (next === "calendar") setCalendarVisited(true);
    if (next !== display) {
      setArchiveEntry(undefined);
      setRequestedCase(null);
      setDutyAddress(next, next === "map" ? mapFocus : null);
    }
    setDisplay(next);
  }
  function openMap(id: string, nodeId?: string) {
    if (archiveWriting.current || !active()) return;
    calendarOpener.current = null;
    restoreCalendarFocus.current = null;
    inlineOpener.current = null;
    setCalendarDrawer(null);
    setInlineWorkflow(null);
    setWriteError("");
    setRequestedCase(null);
    focusMapDuty(id);
    if (nodeId) {
      const url = new URL(location.href);
      url.searchParams.set("dutyMapNode", nodeId);
      window.history.replaceState(history.state, "", url);
    }
    setDisplay("map");
  }
  function openMappedDuty(id: string, occurrenceOn?: string | null, childIndex?: number | null, initialStepKey?: string) {
    if (blocked || !active()) return;
    const task = displayTasks.find(entry => entry.id === id);
    if (!task) {
      if (workflows.has(id)) openWorkflow(id, initialStepKey);
      return;
    }
    if (!calendarTasks.some(item => item.id === id)) {
      if (manager) { setRange("institution"); setSelectedAssignee(""); }
      else if (teamScope) setRange(isDutyAssignedTo(task, userId) ? "mine" : "team");
    }
    const index = childIndex ?? undefined;
    const schedule = dutyDatePlan(task, index);
    const date = occurrenceOn || schedule.dueOn || schedule.startOn;
    if (date && opsDate(date)) setCalendarJump({ date });
    setCalendarSectionKey("");
    changeDisplay("calendar");
    setCalendarDrawer({ taskId: id, childIndex: index, occurrenceOn: occurrenceOn ?? undefined, initialStepKey });
  }
  function chooseRange(next: typeof range) {
    if (display === "map" && next !== range) focusMapDuty(null);
    setRange(next);
  }
  function registerFromMap(context?: MapRegistrationContext) {
    if (!snapshot || blocked || !active()) return;
    registrationOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const section = context?.section ?? "";
    const middleTitle = context?.middleTitle ?? "";
    const mapProcedure = (context?.mapProcedureId && procedures.find(row => row.id === context.mapProcedureId && row.middleTitle)) ||
      findMapWorkflowProcedure(procedures, { section, middleTitle, boardTaskId: context?.boardTaskId });
    const matchingBoards = boardEntries.filter(choice => choice.source.itemId === null && choice.structure.section === section && choice.title === middleTitle);
    const board = context?.boardTaskId ? boardByKey.get(boardQuickId({taskId:context.boardTaskId, itemId:null})) :
      context?.boardTaskId === undefined && !mapProcedure && matchingBoards.length === 1 ? matchingBoards[0] : undefined;
    const dueOn = context?.date && opsDate(context.date) ? context.date : "";
    let next: Draft = { ...newDutyDraft(ownerKey, dueOn), assigneeId: userId,
      section, middleTitle, mapMiddleId:mapProcedure?.id };
    if (board) next = fromTemplate(next, board);
    if (context?.kind) next.calendar = calendarForShape(next.calendar, context.kind);
    setDraft(next);
    applyEntryProcedure(next, true);
    setWriteError("");
    setFeedback("");
    setCalendarRegistration(true);
    setFormOpen(true);
  }
  function selectDutyTab(board: boolean) {
    if (!onBoardChange || archiveBusy || writing.current || attempt || formOpen || calendarDrawer || inlineWorkflow) return;
    if (onBoardChange(board) === false) return;
    if (!board && display !== "calendar") changeDisplay("calendar");
    const menu = navigationHost && document.querySelector<HTMLButtonElement>('#admin-menu-toggle[aria-expanded="true"]');
    if (menu) {
      menu.click();
      requestAnimationFrame(() => document.getElementById(board ? "common-staff-duty-board" : calendarPanelId)?.focus({preventScroll:true}));
    }
  }
  function navigateDutyTabs(event: KeyboardEvent<HTMLDivElement>) {
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    if (!tabs.length) return;
    event.preventDefault();
    const position = tabs.indexOf(event.target as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (position + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    tabs[next].click();
  }
  function openWorkflow(id: string, stepKey?: string, originalId?: string) {
    setArchiveEntry(originalId ? { opener: calendarOpener.current, originalId } : undefined);
    setDutyAddress("archive", id, stepKey);
    setRequestedCase(id);
    setDisplay("archive");
  }
  function openTaskWorkflow(taskId: string, mode: InlineWorkflow["mode"], childIndex?: number, opener?: HTMLButtonElement) {
    const task = snapshot?.tasks.find(item => item.id === taskId);
    if (blocked || !task || !workflows.has(taskId) && task.assigneeId !== userId) return;
    inlineOpener.current = opener ?? null;
    setWriteError("");
    setInlineWorkflow({ taskId, mode, childTitle: childIndex === undefined ? undefined : task.structure?.checklist[childIndex]?.title });
  }

  function closeInlineWorkflow() {
    const opener = inlineOpener.current;
    inlineOpener.current = null;
    setInlineWorkflow(null);
    requestAnimationFrame(() => { if (opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true }); });
  }

  function openCalendarTask(taskId: string, childIndex: number | undefined, opener: HTMLElement,
    initialAction?: CalendarDrawer["initialAction"], initialDate?: string, occurrenceOn?: string) {
    const task = calendarDetailTask(taskId);
    if (blocked || !task || initialAction === "schedule" && !canEditTask(task, childIndex) ||
        initialAction === "delete" && !canDeleteTask(task, childIndex)) return;
    calendarOpener.current = opener;
    setWriteError("");
    setCalendarDrawer({ taskId, childIndex, initialAction, initialDate, occurrenceOn, fromCalendarCell: !!occurrenceOn });
  }

  function closeCalendarTask() {
    restoreCalendarFocus.current = calendarOpener.current;
    calendarOpener.current = null;
    setCalendarDrawer(null);
    setWriteError("");
  }

  function backCalendarTask() {
    let previous = calendarDrawer?.previous;
    if (previous?.childIndex !== undefined && drawerTask) {
      const index = previous.childIndex;
      const children = drawerTask.structure?.checklist ?? [];
      const sameChild = previous.childIdentity ? drawerTask.boardSource?.childItemIds?.[index] === previous.childIdentity
        : previous.childTitles?.length === children.length && previous.childTitles.every((title, i) => title === children[i].title);
      if (!sameChild) previous = previous.previous ?? { taskId: drawerTask.id };
    }
    if (!previous) { closeCalendarTask(); return; }
    setWriteError("");
    setCalendarDrawer(previous);
  }

  function railBoardEntry(task: CalendarQuickTask) {
    const existing = task.parentId && calendarTasks.find(item => item.id === task.parentId);
    return task.boardKey && (!existing || existing.assigneeId === userId) ? boardByKey.get(task.boardKey) : undefined;
  }

  function canEditRailTask(task: CalendarQuickTask) {
    const entry = railBoardEntry(task);
    if (entry) return !!defaults && !!onSaveDefault && (manager || !!entry.assigned || !entry.roleId);
    const existing = task.parentId && calendarTasks.find(item => item.id === task.parentId);
    return !!existing && canEditDetails(existing, task.childIndex);
  }

  function editRailTask(task: CalendarQuickTask, opener: HTMLElement) {
    if (blocked || !canEditRailTask(task)) return;
    const entry = railBoardEntry(task);
    if (!entry) {
      if (task.parentId) openCalendarTask(task.parentId, task.childIndex, opener, "edit");
      return;
    }
    openBoardDefault(entry, opener);
  }

  function openBoardDefault(entry: RailBoardTemplate, opener: HTMLElement) {
    if (blocked || !defaults || !onSaveDefault || !(manager || entry.assigned || !entry.roleId)) return;
    const initial = defaults.overrides.find(value => value.own && boardQuickId(value) === boardQuickId(entry.source));
    const { title, domainId, domainLabel, workType, recurring } = initial ?? {};
    setDefaultEditor({ template: entry, opener, openedWith: { title, domainId, domainLabel, workType, recurring } });
  }

  function closeDefaultEditor() {
    const opener = defaultEditor?.opener;
    setDefaultEditor(null);
    requestAnimationFrame(() => (opener?.isConnected ? opener : openButton.current)?.focus({ preventScroll: true }));
  }

  async function saveRailDefault(values: StaffDutyDefaultValues,
    editor: { template: RailBoardTemplate; openedWith: StaffDutyDefaultValues } | null = defaultEditor) {
    if (!editor || !onSaveDefault || blocked || writing.current || !active()) return false;
    setDefaultSaving(true);
    onPendingChange?.(true);
    try {
      const { taskId, itemId } = editor.template.source;
      await onSaveDefault(taskId, itemId, values, editor.openedWith);
      if (!mounted.current || !active()) return false;
      setFeedback(`‘${values.title ?? editor.template.title}’ 업무의 기본값을 저장했습니다.`);
      return true;
    } finally {
      if (mounted.current && active()) {
        setDefaultSaving(false);
        onPendingChange?.(writing.current || archiveWriting.current);
      }
    }
  }

  const canCreateForSelf = !!snapshot && (!manager || snapshot.assignees.some(person => person.id === userId));

  function toggleRailDate(task: CalendarQuickTask, date: string, present: boolean) {
    if (blocked || !opsDate(date)) return;
    const existing = task.parentId && calendarTasks.find(item => item.id === task.parentId);
    if (existing) {
      void setDutyDatePresence(existing, task.childIndex, date, !present, task.title);
      return;
    }
    const template = task.boardKey ? boardByKey.get(task.boardKey) : undefined;
    if (!template || !canCreateForSelf || present) return;
    const defaults = newDutyDraft(ownerKey, date);
    const settings = calendarForShape({ ...defaults.calendar, recurring: !!template.recurring }, task.shape);
    void send({ title: task.title, quickAction: "date", command: {
      op: "create", title: template.originalTitle, assigneeId: userId, dueOn: date, visibility: "private",
      structure: { section: template.originalSection, workType: template.originalWorkType, checklist: [] }, calendar: settings,
      boardSource: { ...template.source, quickPlacement: true },
      ...(defaults.metadata && { metadata: defaults.metadata }),
    } });
  }

  function canToggleRailRepeat(task: CalendarQuickTask) {
    if (task.kind !== "existing" || !task.own || !task.canPlace) return false;
    const board = task.id === task.boardKey && railBoardEntry(task);
    return !board || board.recurring === undefined || !!task.repeat || canEditRailTask(task);
  }

  function toggleRailRepeat(task: CalendarQuickTask) {
    const existing = task.parentId && calendarTasksById.get(task.parentId);
    if (!existing || blocked || !canToggleRailRepeat(task) || !canEditTask(existing, task.childIndex)) return;
    const plan = dutyDatePlan(existing, task.childIndex);
    const board = task.id === task.boardKey && railBoardEntry(task);
    // A quick placement follows the staff member's own board defaults in the rail.
    if (board && board.recurring !== undefined && !plan.repeat) {
      const { title, domainId, domainLabel, workType, recurring } = boardDefaultsByActor.get(userId + ":" + task.boardKey) ?? {};
      const openedWith = { title, domainId, domainLabel, workType, recurring };
      setWriteError("");
      void saveRailDefault({ ...openedWith, recurring: !task.recurring }, { template: board, openedWith })
        .catch(error => { if (mounted.current && active()) setWriteError(error instanceof Error ? error.message : "반복 설정을 저장하지 못했습니다."); });
      return;
    }
    void saveSchedule(existing, task.childIndex, { ...plan, recurring: !plan.recurring, repeat: undefined });
  }

  function closeRepeatCreate() {
    const opener = repeatCreate?.opener;
    setRepeatCreate(null);
    setWriteError("");
    requestAnimationFrame(() => (opener?.isConnected ? opener : openButton.current)?.focus({ preventScroll: true }));
  }

  function closeCategoryEditor() {
    const opener = categoryEditor?.opener;
    setCategoryEditor(null);
    setCategoryError("");
    requestAnimationFrame(() => opener?.focus({ preventScroll: true }));
  }

  function saveCategoryEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!categoryEditor) return;
    const previous = new Set(personalCategories.hasDefault ? personalCategories.selected : categoryKeys);
    const categoriesChanged = categoryEditor.includeOther !== (!personalCategories.hasDefault || personalCategories.includeOther) ||
      categoryEditor.selected.length !== previous.size || categoryEditor.selected.some(id => !previous.has(id));
    if (!personalCategories.save(categoryEditor)) {
      setCategoryError("이 브라우저에 나의 업무 설정을 저장하지 못했습니다.");
      return;
    }
    if (categoriesChanged) setCalendarSectionKey(personalFilter);
    closeCategoryEditor();
  }

  function submitRecurring(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = repeatCreate?.title.trim();
    if (!repeatCreate || !title || blocked || !canCreateForSelf || teamOnly) return;
    const { shape, date, placement } = repeatCreate;
    const dueOn = placement === "manual" ? null : date;
    if (dueOn !== null && !opsDate(dueOn)) { setWriteError("첫 날짜를 확인해 주세요."); return; }
    const defaults = newDutyDraft(ownerKey, dueOn ?? "");
    void send({ title, quickAction: "repeat", command: {
      op: "create", title, assigneeId: userId, dueOn, visibility: "private",
      structure: { section: "미지정", workType: null, checklist: [] },
      ...(defaults.metadata && { metadata: defaults.metadata }),
      calendar: calendarForShape({ ...defaults.calendar, recurring: true,
        ...(placement === "manual" || placement === "once" ? {} : { repeat: placement }) }, shape),
    } });
  }

  function prepareTaskWorkflow(task: SharedDuty) {
    if (blocked || task.assigneeId !== userId) return;
    void send({ title: task.title, command: {
      op: "attach", dutyId: task.id, category: "general",
      year: Number((task.dueOn ?? today).slice(0, 4)),
    } });
  }

  async function completeArchivedWork(dutyId: string) {
    const task = snapshot?.tasks.find(item => item.id === dutyId);
    if (!task || task.assigneeId !== userId || saving || attempt) throw new Error("담당 업무를 다시 확인해 주세요.");
    if (task.completedAt) return;
    if (pendingChildren(task)) throw new Error("캘린더에서 남은 하위업무를 먼저 완료해 주세요.");
    if (!await send({ title: task.title, command: { op: "complete", id: dutyId } }, undefined, true)) {
      throw new Error("업무 수행 완료 결과를 확인하지 못했습니다.");
    }
  }
  function startFromCalendar(dueOn: string, shape?: CalendarShape, quickId?: string, opener?: HTMLElement) {
    if (!snapshot || blocked || !opsDate(dueOn)) return;
    const saved = quickId ? boardByKey.get(quickId) : undefined;
    if (quickId && !saved) return;
    let next: Draft = formOpen ? { ...draft, dueOn } : newDutyDraft(ownerKey, dueOn);
    if (!next.assigneeId) next.assigneeId = userId;
    if (saved) next = fromTemplate(next, saved);
    if (!quickId && calendarSection && !next.section) next.section = calendarSection;
    if (shape) next.calendar = calendarForShape(next.calendar, shape);
    if (next.calendar.startOn && next.calendar.startOn > dueOn) next.calendar = { ...next.calendar, startOn: null };
    registrationOpener.current = opener ?? null;
    setDraft(next);
    if (saved) applyEntryProcedure(next, true);
    setWriteError("");
    setFeedback("");
    setCalendarRegistration(true);
    setFormOpen(true);
  }
  function reusableItem(candidate: CalendarQuickTask): WorkMapRegistrationItem | undefined {
    const source = candidate.parentId && calendarTasksById.get(candidate.parentId);
    if (!source || !isDutyAssignedTo(source, userId) || !canCreateForSelf || teamOnly) return;
    const index = candidate.childIndex;
    if (index !== undefined && source.structure?.checklist[index]?.title !== candidate.title) return;
    return { id: "duty:" + source.id + (index === undefined ? "" : "/child:" + index),
      dutyId: source.id, title: candidate.title, childIndex: index, presetDutyRevision: source.revision };
  }

  function reuseFromCalendar(candidate: CalendarQuickTask, date: string, opener: HTMLButtonElement, customize = false) {
    if (customize && candidate.recurring && !formOpen && snapshot && !blocked && opsDate(date) && canCreateForSelf && !teamOnly) {
      const template = candidate.kind === "template" && boardByKey.get(candidate.id);
      const source = candidate.parentId ? calendarTasksById.get(candidate.parentId) : undefined;
      if (!template && (!source || !reusableItem(candidate))) return;
      startFromCalendar(date, candidate.shape, template ? candidate.id : undefined, opener);
      if (template) {
        setDraft(current => ({ ...current, repeatSource: candidate.title,
          calendar: { ...current.calendar, recurring: false, repeat: undefined } }));
      } else if (source) {
        const plan = dutyDatePlan(source, candidate.childIndex);
        const span = plan.startOn && plan.dueOn ? (Date.parse(plan.dueOn) - Date.parse(plan.startOn)) / 86_400_000 : 0;
        const startOn = candidate.shape === "bar" && plan.startOn && plan.dueOn ? dutyDateAdd(date, -span) : null;
        const bandScope = dutyBandScope(source, snapshot.actorTeam) ?? "personal";
        const workType = candidate.workType ?? null;
        const calendar = source.calendar;
        // A copy never carries completion, requests, financial data, links, or sharing permissions.
        const original = {title:candidate.title, memo:candidate.childIndex === undefined ? source.metadata?.memo ?? "" : ""};
        const preference = source.assigneeId === userId && source.revision && candidate.childIndex === undefined
          ? {key:`hwasun:shared-duty-date-slots:${projectId}:${userId}:${source.id}`,revision:source.revision} : undefined;
        const range = plan.startOn && startOn && opsDate(startOn) ? {source:plan.startOn,target:startOn} : undefined;
        const datePlan = repeatDatePlan(original,plan.dueOn || plan.startOn,date,preference,range);
        const text = datePlan && projectRepeatText(datePlan) || original;
        setDraft(current => ({ ...current, repeatSource: candidate.title, datePlan, section: candidate.category, workType,
          checklist: [{ key: "first", title: text.title, workType }],
          metadata: { ...emptyDutyMetadata, leadTeam: dutyLeadTeamForBandScope(bandScope), memo:text.memo },
          calendar: { ...current.calendar, bandScope, startOn: startOn && opsDate(startOn) ? startOn : null,
            color: calendar?.color ?? null, defaultColor: calendar?.defaultColor,
            ...(candidate.childIndex === undefined && (calendar?.startTime || calendar?.endTime)
              ? { startTime: calendar.startTime ?? null, endTime: calendar.endTime ?? null } : {}) },
        }));
      }
      requestAnimationFrame(() => nameInput.current?.focus({ preventScroll: true }));
      return;
    }
    const item = reusableItem(candidate);
    if (!item || !snapshot || blocked || !opsDate(date) || formOpen) return;
    startFromCalendar(date, candidate.shape, undefined, opener);
    if (reuseNeedsShapeDraft(candidate, item)) fillReusableTask(candidate);
    else {
      setDraft(current => ({ ...current, quickSource: item }));
      setPresetMode(true);
    }
  }
  function reuseNeedsShapeDraft(candidate: CalendarQuickTask, item: WorkMapRegistrationItem) {
    const copiedAsDot = item.childIndex !== undefined || calendarTasksById.get(item.dutyId)?.calendar?.importance === "low";
    return copiedAsDot !== (candidate.shape === "dot");
  }
  function fillReusableTask(candidate: CalendarQuickTask) {
    setDraft(current => ({ ...current, section: candidate.category, workType: candidate.workType ?? null,
      checklist: [{ key: "first", title: candidate.title, workType: candidate.workType ?? null }],
      calendar: calendarForShape(current.calendar, candidate.shape),
    }));
    requestAnimationFrame(() => nameInput.current?.focus({ preventScroll: true }));
  }
  const dutyRowProps = { actorId: userId, blocked, complete, openDetail: openCalendarTask, workflows, openWorkflow };

  function revealCompleted() {
    const panel = completedPanel.current;
    if (!panel) return;
    panel.open = true;
    panel.querySelector("summary")?.focus();
  }
  function showCompleted() {
    if (display === "list") revealCompleted();
    else {
      openCompletedOnList.current = true;
      changeDisplay("list");
    }
  }
  function chooseSection(section: string) {
    setAwaitingProcedure(false);
    setDraft(current => ({ ...current, mapMiddleId:undefined, ...selectEntryHierarchy(current, section),
      calendar: current.templateId ? { ...current.calendar, recurring: false, repeat: undefined } : current.calendar }));
    setWorkflowDraft(current => current?.mode === "template" ? null : current);
  }
  function categoryImpacts({level,value}: CategorySelection) {
    const lost:string[] = [];
    const suggested = draft.checklist.filter(row => row.seededTitle && row.title === row.seededTitle && !row.workTypeEdited);
    if (suggested.length) lost.push(`분장표에서 불러온 세부 할 일 ${suggested.length}개`);
    if (draft.templateId && draft.calendar.repeat) lost.push("현재 반복 주기");
    if (manualFiles.length && !draft.referenceCaseId && !draft.stageChoice?.stepKey) lost.push("이 분류에서 고른 참고 자료");
    if (!plannedWorkflow) return lost;
    const replacing = plannedWorkflow.mode === "template" || (level === "middle" && !!value &&
      !!procedureForEntry(nextTemplate(value),procedures,boardByKey));
    if (!replacing) return lost;
    const custom = !activeProcedure || JSON.stringify(plannedWorkflow.steps) !==
      JSON.stringify(startFromWorkflowProcedure(activeProcedure,draft.dueOn || today).steps);
    if (custom || plannedWorkflow.dotPlans?.length) lost.push("이번 업무에 작성한 단계와 점 업무 설정");
    if (plannedWorkflow.stageActions?.length || priorFiles.length || revisions.length) lost.push("이전 업무의 자료 선택·수정본과 준비한 요청");
    return lost;
  }
  function nextTemplate(id: string) {
    const board = middleOptions.find(item => item.id === id);
    const map = mapMiddleOptions.find(item => "map:" + item.id === id);
    return board ? fromTemplate(draft, board) :
      { ...draft, ...selectEntryHierarchy(draft, entrySection), middleTitle: map?.middleTitle ?? "", mapMiddleId:map?.id,
        calendar: draft.templateId ? { ...draft.calendar, recurring:false, repeat:undefined } : draft.calendar };
  }
  function chooseTemplate(id: string) {
    const next = nextTemplate(id);
    setDraft(next);
    applyEntryProcedure(next, false);
  }
  function applyEntryProcedure(entry: Draft, reset: boolean) {
    if (proceduresLoading && entry.middleTitle) {
      setAwaitingProcedure(true);
      setWorkflowDraft(null);
      return;
    }
    setAwaitingProcedure(false);
    const procedure = procedureForEntry(entry, procedures, boardByKey);
    setWorkflowDraft(current => procedure ? startFromWorkflowProcedure(procedure, entry.dueOn || today) :
      reset || current?.mode === "template" ? null : current);
  }
  useEffect(() => {
    if (!awaitingProcedure || proceduresLoading || !formOpen) return;
    const procedure = procedureForEntry(draft, procedures, boardByKey);
    if (procedure) {
      setWorkflowDraft(startFromWorkflowProcedure(procedure, draft.dueOn || today));
      if (procedure.middleTitle && !draft.templateId) setDraft(current => ({...current,mapMiddleId:procedure.id}));
    }
    setAwaitingProcedure(false);
  }, [awaitingProcedure, proceduresLoading, formOpen, draft, procedures, boardByKey, today]);
  function changeChild(index: number, title: string) {
    setDraft(current => ({ ...current, checklist: current.checklist.length
      ? current.checklist.map((child, position) => position === index ? { ...child, title } : child)
      : [{ key: "first", title, workType: null }] }));
  }
  const quickDots = formOpen && draftShape === "dot" && !draft.quickSource && !entryTitle
    ? (favoriteCategories.find(group => group.key === "history")?.tasks ?? [])
      .filter(task => task.shape === "dot" && !historyIsolation.ids.has(task.id))
      .sort((a, b) => Number(b.repeat === "daily") - Number(a.repeat === "daily"))
      .flatMap(task => {
        const item = reusableItem(task);
        return item ? [{ item, label: [task.title, task.repeat === "daily" ? "매일 반복" : task.category].join(" · "),
          fill: reuseNeedsShapeDraft(task, item) ? () => fillReusableTask(task) : undefined }] : [];
      }).slice(0, 8) : [];

  const tabLocked = archiveBusy || saving || !!attempt || formOpen || !!calendarDrawer || !!inlineWorkflow || !!defaultEditor || !!repeatCreate || !!categoryEditor;
  useCalendarWindowRefresh(scope, tabLocked || loading || workflowLoading || boardOpen || display !== "calendar", refreshOtherWindow);
  const metadata = draft.metadata ?? emptyDutyMetadata;
  const updateMetadata = (value:DutyMetadata) => setDraft(current => ({...current,metadata:value}));
  const chooseBandOwner = (bandScope: DutyBandScope) => setDraft(current => ({
    ...current,
    calendar: calendarWithOwner(current.calendar, bandScope),
    metadata: { ...(current.metadata ?? emptyDutyMetadata), leadTeam: dutyLeadTeamForBandScope(bandScope) },
  }));
  const palette = draft.calendar.bandScope && draft.calendar.bandScope !== "personal"
    ? dutyBandPalette[draft.calendar.bandScope] : undefined;
  const displayColor = palette && draft.calendar.color === palette.color ? "팀 대표색" : dutyColorLabel(draft.calendar);
  const firstChild = draft.checklist[0];
  const registrationNames = draft.checklist.filter(item => item.title.trim());
  function registrationLinks(part: "relation" | "references") {
    return <DutyRegistrationLinks part={part} load={workflowApi.map.overview} value={draft.stageChoice} selectedFiles={manualFiles.length}
      reviewRequired={stageNeedsReview} onInvalid={setRejectedStage}
      onChange={stageChoice => setDraft(current => ({ ...current, stageChoice }))}
      source={draft.referenceCaseId ?? ""} onSource={referenceCaseId => setDraft(current => ({ ...current, referenceCaseId }))}
      section={entrySection} title={entryTitle} hasCategory={!!categoryFileContext} revision={registrationLinkRevision} />;
  }
  const registration = formOpen && snapshot && <SharedDutyEditor title="새 업무" dates={dutyDateSummary(draft.calendar.startOn,draft.dueOn)}
    busy={blocked || readingAttachment || selectingFiles?.scope === fileScope} canSave={!!entryTitle && !stageNeedsReview && !awaitingProcedure && workflowReady && (!manager || !!staff)}
    error={<>{stageNeedsReview && <p role="status">구성에서 상위 업무의 단계를 다시 선택하거나 연결을 해제해 주세요. 작성한 내용은 유지됩니다.</p>}
      {writeError && <p role="alert">{writeError}</p>}{!workflowReady && !awaitingProcedure &&
      <p role="status">{invalidDotPlan ? "점 업무의 협조 담당자와 요청 내용을 확인해 주세요." : "진행 방식의 단계와 시작 기준을 확인해 주세요."}</p>}
      {manager && !staff && <p role="status">담당·협조·공유에서 대표 담당자를 선택해 주세요.</p>}{attempt && !saving &&
      <><button type="button" onClick={() => void send(attempt,attempt)}>{attempt.receipt && !attempt.originals?.length && attempt.stageQueue?.length?"남은 작업 다시 시도":"같은 요청 다시 보내기"}</button>
      {!!attempt.receipt && !attempt.originals?.length && !!attempt.stageQueue?.length && <button type="button" onClick={()=>{
        void send(attempt,{...attempt,stageQueue:[]}).then(ok=>{if(ok)setFeedback("업무는 저장했습니다. 처리 결과를 확인하지 못한 자료와 요청은 해당 단계에서 확인하세요.");});
      }}>남은 작업 중단하고 닫기</button>}
      {attempt.originals?.length ? <button type="button" onClick={() => void finishWithoutPendingOriginals()}>남은 첨부는 나중에</button> : null}</>}</>}
    onCancelConfirmation={()=>setConfirmRequests(false)}
    confirmation={confirmRequests && <section className="swr-confirm" role="group" aria-label="최신본 요청 확인">
      <h3>최신본 요청 {latestRequests.length}건을 함께 보낼까요?</h3>
      {latestRequests.map(row=><div key={row.requestId}><strong>{row.provider} 님 · {row.material}</strong>
        <small>{workflowDraft?.steps.find(s=>s.key===row.stepKey)?.title} 단계</small><p>{row.note}</p></div>)}
      <small>새 업무를 저장한 다음 협조함에 요청을 보냅니다. 이전 파일과 수정본은 첨부하지 않습니다.</small>
      <div className="swr-tools"><button type="button" autoFocus onClick={()=>setConfirmRequests(false)}>돌아가기</button>
        <button type="button" className="shared-duty-primary" disabled={blocked} onClick={()=>submit(true)}>저장하고 요청 보내기</button></div>
    </section>}
    signature={JSON.stringify([draft,plannedWorkflow,referenceFiles,uploads.map(({file:f,source})=>[source,f.name,f.size,f.lastModified])])} onClose={dismissForm} onSave={submit} requested={registrationRequested}
    onRestore={() => () => {
      setDraft(draft); setWorkflowDraft(plannedWorkflow); setAwaitingProcedure(awaitingProcedure); setFileSelection(fileSelection); setUploads(uploads);
      setPriorSelection(priorSelection);
    }}
    preset={presetMode} wrap={content => <CalendarPresetRegistration key={scope.projectId + "/" + scope.userId} api={workflowApi} tasks={displayTasks}
      initialItem={draft.quickSource} dotSuggestions={quickDots}
      today={draft.dueOn || today} locked={blocked} onModeChange={setPresetMode} onPendingChange={archivePending} onChanged={refresh}>{content}</CalendarPresetRegistration>}
    nameField={<><label>업무 명<textarea aria-label="업무 명" aria-describedby={hasFallbackTitle ? entryInputId + "-default-title" : undefined} id={entryInputId + (firstChild?.key ?? "first")} ref={nameInput} rows={1}
      maxLength={structureLimits.title} placeholder={draftShape === "dot" ? "예) 버스 예약 확인" : "예) 12월 체험학습 준비"} value={firstChild?.title ?? ""} onChange={event => changeChild(0,event.target.value)} />
      {hasFallbackTitle && <small id={entryInputId + "-default-title"}>기본 업무명 · {entryTitle}</small>}
      {draft.repeatSource && <small className="duty-repeat-copy-note">‘{draft.repeatSource}’의 사본입니다. 원본은 유지되고 새 업무로 저장됩니다.</small>}</label>
      {draft.datePlan && <RepeatDateFields value={{title:firstChild?.title ?? "",memo:metadata.memo}} date={draft.dueOn}
        plan={draft.datePlan} onChange={next => setDraft(current => applyCopyDates(current,next))} />}
    </>}
    shapeField={<><DutyShapeGuide value={draftShape} recommendation={appearanceHint} onChange={changeShape} />
      {pausedPlan && <small role="status">띠의 단계와 이전 자료는 점 업무에 저장되지 않습니다. 띠 업무로 돌아가면 다시 표시됩니다.</small>}
      {draftShape === "dot" && !!workflowDraft?.stageActions?.length &&
        <small role="status">띠에 담은 자료와 요청은 점 업무에 반영되지 않습니다. 띠 업무로 돌아가면 다시 표시됩니다.</small>}
      {draftShape === "dot" && workflowDraft?.mode === "template" && <small>선택한 분류의 기본 절차 {workflowDraft.steps.length}단계가 적용됩니다.</small>}
    </>}
    rows={[
      {key:"classification",summary:[entrySection || "미지정", draft.middleTitle || dutyOwnerLabel(draft),displayColor].filter(Boolean).join(" · "),fields:<>
        <RegistrationCategoryFields section={entrySection} sections={entrySections} middle={entryMiddleValue}
          disabled={!middleOptions.length && !mapMiddleOptions.length && !entryMiddleValue || proceduresLoading}
          impacts={categoryImpacts} onChange={({level,value}) => level === "section" ? chooseSection(value) : chooseTemplate(value)}
          middleOptions={<>
            <option value="">{middleOptions.length || mapMiddleOptions.length ? "중분류 미지정" : "등록된 중분류 없음"}</option>
            {middleOptions.map(template => <option key={template.id} value={template.id}>
              {template.title}{template.roleTitle ? ` · ${template.roleTitle}` : ""}
            </option>)}
            {mapMiddleOptions.map(item => <option key={"map:" + item.id} value={"map:" + item.id}>{item.middleTitle}</option>)}
            {entryMiddleValue === "current" && <option value="current">{draft.middleTitle}</option>}
            {draft.templateId && !middleOptions.some(template => template.id === draft.templateId) &&
              <option value={draft.templateId}>{draft.middleTitle}</option>}
          </>} />
        {draft.boardSource ? draft.workType && <small>분장표 업무 구분 · {workTypeNames[draft.workType]}</small> :
          <DutyWorkTypeChoice value={draft.workType} change={workType => setDraft(current => ({...current,workType}))} />}
          <DutyOwnerField value={draft.calendar.bandScope} team={team} onChange={chooseBandOwner}
            preference={{ initial: draft.initialOwner, remember: !!draft.rememberOwner,
              onRemember: rememberOwner => setDraft(current => ({...current, rememberOwner})) }} />
          {appearanceHint}
          <details className="duty-disclosure duty-registration-display" onInvalidCapture={event => {event.currentTarget.open = true;}}>
            <summary>캘린더 표시 설정 <small>{draftShape === "dot" ? "점 업무" : "띠 업무"} · {displayColor}</small></summary>
            <SharedDutyCalendarFields value={draft.calendar} dueOn={draft.dueOn || null} recentColors={recentColors} showStart={false} showRecurrence={false}
              onChange={calendar => setDraft(current => ({ ...current, calendar }))} />
          </details>

        </>},
      {key:"schedule",summary:calendarSummary(draft.calendar,draft.dueOn),error:calendarSettingsError(draft.calendar,draft.dueOn || null),
        fields:<DutyScheduleFields newDuty calendar={draft.calendar} dueOn={draft.dueOn || null} singleDay={draftShape === "dot"}
          dueLabel={display === "map" ? "마감일 (선택)" : "마감일"} disabled={blocked} onChange={(calendar,dueOn) => setDraft(current => setCopySchedule(current,calendar,dueOn))} />},
      {key:draftShape === "dot" ? "parent" : "stages",summary:stageNeedsReview ? "연결 다시 확인"
        : draft.stageChoice?.parentTitle ? [draft.stageChoice.parentTitle,draft.stageChoice.stageTitle].filter(Boolean).join(" › ")
        : draftShape === "dot" ? (registrationNames.length > 1 ? `세부 할 일 ${registrationNames.length}개` : "단독 업무")
        : workflowDraft ? [`단계 ${workflowDraft.steps.length}개`, `점 업무 ${workflowDraft.steps.reduce((sum,item) => sum + (item.subtasks?.length ?? 0),0)}개`,
          priorFiles.length+stageActions.length-latestRequests.length ? `자료 ${priorFiles.length+stageActions.length-latestRequests.length}개` : "",
          latestRequests.length ? `요청 ${latestRequests.length}건` : ""].filter(Boolean).join(" · ")
        : registrationNames.length > 1 ? `세부 할 일 ${registrationNames.length}개` : "일정만 등록",
        error:draftShape === "bar" && workflowDraft && !workflowReady
          ? !workflowDraft.steps.length ? "완료 업무를 고르거나 ‘단계 설정 해제’를 누르세요." : "단계명과 점 업무 설정을 확인해 주세요." : undefined,fields:<>
        {draftShape === "bar" && <>
          <RegistrationLinkPanel label="상위 업무와 단계 연결" expanded={!!draft.stageChoice}
            status={stageNeedsReview ? "다시 확인" : draft.stageChoice ? "선택함" : "선택"}>
            {registrationLinks("relation")}
          </RegistrationLinkPanel>
          {awaitingProcedure ? <p role="status">이 중분류의 기본 절차를 불러오는 중입니다.</p> : <StaffWorkflowComposer value={workflowDraft} received={received} onChange={setWorkflowDraft} title={entryTitle}
            onUseTitle={title => changeChild(0, title)}
            priorFiles={prior => <PriorWorkflowFiles key={priorScope} source={prior} api={workflowFileApi} flow={workflowApi.flow}
              existing={manualFiles} selected={priorFiles} change={files => setPriorSelection({ scope: priorScope, files })}>
              <DutyAttachmentList prior api={dutyAttachmentApi} dutyId={prior.dutyId} />
              <details className="duty-disclosure"><summary>수정본 따로 첨부{revisions.length ? " · " + revisions.length + "개" : ""}</summary>
                <p>원본을 받아 수정한 뒤 여기에 놓으세요. 새 파일은 이번 업무에만 첨부됩니다.</p>
                <DutyAttachmentPicker onPendingChange={setReadingAttachment} files={revisions} onChange={files => updateUploads(files, priorScope)} disabled={blocked} />
              </details>
            </PriorWorkflowFiles>}
            today={today} date={draft.dueOn || today} people={snapshot.assignees.filter(person => person.id !== userId && person.id !== staff?.id)} cases={workflowCases} loading={workflowLoading} error={workflowError}
            procedures={entryProcedures} proceduresLoading={proceduresLoading} proceduresError={proceduresError}
            loadCase={workflowApi.get} onRefresh={refreshWorkflows} />}

        </>}
        <RegistrationChildren draft={draft} middle={selectedMiddle} update={checklist => setDraft(current => ({...current,checklist}))} />
        {draftShape === "dot" && registrationLinks("relation")}</>},
      {key:"people",summary:[!staff || staff.id === userId ? "본인" : staff.name,draft.coAssigneeIds.length ? "공동 " + draft.coAssigneeIds.length + "명" : "",draftVisibility === "team" ? "팀 공유" : "비공개"].filter(Boolean).join(" · "),fields:
        <DutyRegistrationPeople people={snapshot.assignees} actorId={userId} actorName={snapshot.actorName} canAssign={manager}
          primaryId={manager ? staff?.id ?? "" : userId} team={team} shared={draftVisibility === "team"} coworkerIds={draft.coAssigneeIds}
          onPrimary={id => setDraft(current => ({ ...current, assigneeId: id, shared: false, coAssigneeIds: current.coAssigneeIds.filter(other => other !== id) }))}
          onCoworkers={coAssigneeIds => setDraft(current => ({ ...current, coAssigneeIds }))}
          onShare={shared => setDraft(current => ({ ...current, shared }))} />},
      {key:"budget",summary:metadata.expenditure === null ? "미입력" : metadata.expenditure ? "지출 있음" : "지출 없음",
        fields:<DutyExpenditureField value={metadata.expenditure} onChange={expenditure =>
          updateMetadata({...metadata,expenditure,budgetSource:null,paymentMethod:null,amount:null})} />},
      {key:"notes",summary:[metadata.memo.trim() ? "메모 있음" : "",referenceFiles.length + registrationFiles.length ? `파일 ${referenceFiles.length + registrationFiles.length}개` : ""].filter(Boolean).join(" · ") || "없음",fields:
        <DutyNotesField value={metadata} onChange={updateMetadata}>
          <DutyAttachmentPicker onPendingChange={setReadingAttachment} files={registrationFiles} onChange={files => updateUploads(files)} disabled={blocked} />
          <RegistrationLinkPanel label="상세정보 연동" expanded={!!draft.referenceCaseId}>{registrationLinks("references")}</RegistrationLinkPanel>
        {fileContext && <WorkflowReferenceFiles key={fileScope} mode="picker" context={fileContext} fileApi={workflowFileApi}
          disabled={blocked} refresh={workflowRevision} selection={manualFiles} reservedCount={priorFiles.length} alreadyLinked={new Set(priorFiles.map(referenceId))}
          onSelect={files => setFileSelection({ scope: fileScope, files })}
          beginSelection={() => {
            const pending = { scope: fileScope };
            setSelectingFiles(pending);
            return () => setSelectingFiles(current => current === pending ? undefined : current);
          }} />}

        </DutyNotesField>},
    ]} />;
  const scopeControls = <>
      {manager && display !== "archive" && <div className="shared-duty-scope-controls">
        <div className="shared-duty-range" role="group" aria-label="업무 범위">
          <span className="shared-duty-scope-label" aria-hidden="true">보기 범위</span>
          <button type="button" aria-controls={groupsId} aria-pressed={!institution && !allCalendar} disabled={archiveBusy} onClick={() => chooseRange("mine")}>내 업무</button>
          <button type="button" aria-controls={groupsId} aria-pressed={institution && !allCalendar} disabled={archiveBusy} onClick={() => chooseRange("institution")}>
            {showingCalendar ? "공유 업무" : "전체 업무"}
          </button>
          {showingCalendar && <button type="button" aria-controls={groupsId} aria-pressed={allCalendar} disabled={archiveBusy} onClick={() => chooseRange("all")}>전체 업무</button>}
        </div>
        {institution && <label className="shared-duty-assignee-filter">담당자별 보기
          <select value={assigneeFilter} aria-controls={groupsId} disabled={archiveBusy} onChange={event => { if (display === "map") focusMapDuty(null); setSelectedAssignee(event.target.value); }}>
            <option value="">모든 담당자</option>
            {snapshot?.assignees.map(person => <option key={person.id} value={person.id}>
              {person.name}{person.id === userId ? " · 본인" : person.team ? ` · ${person.team}` : ""}
            </option>)}
          </select>
        </label>}
      </div>}
      {showingCalendar && !manager && !teamScope && <div className="shared-duty-range" role="group" aria-label="업무 범위">
        <button type="button" aria-controls={groupsId} aria-pressed={!allCalendar && !ownSharedOnly} disabled={archiveBusy} onClick={() => chooseRange("mine")}>내 업무</button>
        <button type="button" aria-controls={groupsId} aria-pressed={ownSharedOnly} disabled={archiveBusy} onClick={() => chooseRange("team")}>공유 업무</button>
        <button type="button" aria-controls={groupsId} aria-pressed={allCalendar} disabled={archiveBusy} onClick={() => chooseRange("all")}>전체 업무</button>
      </div>}
      {teamScope && (display === "calendar" || display === "list" || display === "map") && <div className="shared-duty-range" role="group" aria-label="업무 범위">
          <span className="shared-duty-scope-label" aria-hidden="true">보기 범위</span>
        <button type="button" aria-controls={groupsId} aria-pressed={!teamOnly && !allCalendar} disabled={archiveBusy} onClick={() => chooseRange("mine")}>내 업무</button>
        <button type="button" aria-controls={groupsId} aria-pressed={teamOnly && !allCalendar} disabled={archiveBusy} onClick={() => chooseRange("team")}>
          {showingCalendar ? "공유 업무" : "팀원 공유 업무"}
        </button>
        {showingCalendar && <button type="button" aria-controls={groupsId} aria-pressed={allCalendar} disabled={archiveBusy} onClick={() => chooseRange("all")}>전체 업무</button>}
      </div>}
  </>;
  function dutyNavigation(shortcuts: boolean) {
    return <div className={shortcuts ? "admin-nav-submenu shared-duty-sidebar-tabs" : "shared-duty-main-tabs"}
      role={shortcuts ? "group" : "tablist"} aria-label={shortcuts ? "통합 업무분장 바로가기" : "통합 업무분장 화면"}
      onKeyDown={navigateDutyTabs}>
      {([false, true] as const).map(board => {
        const selected = board === boardOpen;
        const id = (shortcuts ? "shared-duty-shortcut-" : "shared-duty-view-") + (board ? "board" : "calendar");
        return <button key={id} type="button" id={id} role={shortcuts ? undefined : "tab"}
          aria-controls={board ? "common-staff-duty-board" : calendarPanelId}
          aria-pressed={shortcuts ? selected : undefined} aria-selected={shortcuts ? undefined : selected}
          tabIndex={shortcuts || selected ? 0 : -1} disabled={tabLocked}
          onClick={() => selectDutyTab(board)}>{board ? "업무분장표" : "내 캘린더"}</button>;
      })}
    </div>;
  }
  return <section ref={fullCalendar.root} className="shared-duty-workspace shared-calendar-focus-surface" aria-label="나의 업무"
    data-calendar-focus={calendarExpanded || undefined}
    onKeyDown={event => {
      if (!calendarFocus || !calendarExpanded || initialCalendarView.detached || event.key !== "Escape" || event.defaultPrevented ||
          event.nativeEvent.isComposing || event.repeat || document.querySelector("dialog[open]")) return;
      if (event.currentTarget.querySelector(".shared-calendar-action-menu, .shared-calendar-overflow, .shared-duty-calendar-date-picker, :popover-open")) return;
      event.preventDefault(); event.stopPropagation(); setCalendarFocus(false);
    }}
    onClickCapture={event => markDutyFilePicker(event.target)}
    onChangeCapture={event => markDutyFilePicker(event.target)}>
    <DotAssignmentRoute api={workflowApi} fileApi={workflowFileApi} actorId={userId} onChanged={calendarSaved} />
    <StageHelpRoute api={workflowApi.help} workflow={workflowApi} onChanged={calendarSaved} />
    {trashScope === trashApi && <SharedDutyTrash api={trashApi} onClose={() => {
      setTrashScope(undefined);
      requestAnimationFrame(() => trashOpener.current?.focus());
    }} restored={() => {
      refreshCollaborationInbox();
      notifyCalendarSaved({ projectId, userId });
      refreshOtherWindow();
    }} />}
    <div className="shared-duty-viewbar">
      {!calendarExpanded && onBoardChange && <>
        {dutyNavigation(false)}
        {navigationHost && createPortal(dutyNavigation(true), navigationHost)}
      </>}
      {!boardOpen && <div className="shared-duty-navigation shared-duty-toolbar">
        <div className="shared-duty-range shared-duty-display" role="group" aria-label="업무 표시 방식">
          {!onBoardChange && <button type="button" disabled={archiveBusy} aria-controls={groupsId} aria-pressed={display === "calendar"} onClick={() => changeDisplay("calendar")}>캘린더</button>}
          {displayLinks.map(link => <button key={link.view} type="button" disabled={archiveBusy}
            aria-controls={groupsId} aria-pressed={display === link.view} aria-label={link.label}
            onClick={() => changeDisplay(link.view)}>
            <WorkflowActionIcon icon={link.icon} />
            <span className="shared-duty-nav-label">{link.label}</span>
            <span className="shared-duty-nav-short" aria-hidden="true">{link.short}</span>
          </button>)}
          <button type="button" disabled={archiveBusy} aria-controls={groupsId} aria-pressed={display === "category"} aria-label="분류 설정 · 하위업무 카테고리 결정" title="하위업무 카테고리 결정" onClick={() => changeDisplay("category")}><WorkflowActionIcon icon="settings" />분류 설정</button>
        </div>
        <div className="shared-duty-actions" role="group" aria-label="업무 도구">
          {!!completionRecords.length && <button type="button" onClick={showCompleted}>완료 기록 {completionRecords.length}건</button>}
          {snapshot?.trashAvailable && <button type="button" ref={trashOpener} className="shared-duty-trash-trigger" aria-label="업무 휴지통"
            aria-haspopup="dialog" disabled={blocked || formOpen} onClick={() => setTrashScope(trashApi)}>
            <WorkflowActionIcon icon="trash" />휴지통
          </button>}
          <WorkflowActionButton icon="refresh" label="새로고침" disabled={blocked} onClick={refresh} />
          <button type="button" ref={openButton} className="shared-duty-primary" aria-expanded={formOpen}
            disabled={!snapshot || blocked || (manager && !snapshot.assignees.length)}
            onClick={() => { if (formOpen) dismissForm(); else { setFeedback(""); setDraft(newDutyDraft(ownerKey)); setFormOpen(true); } }}>
            <WorkflowActionIcon icon="add" />{manager ? "업무 배정" : "내 업무 등록"}
          </button>
        </div>
      </div>}
    </div>
    <section className="shared-duty-top-panel" id={calendarPanelId} hidden={boardOpen} tabIndex={-1}
      role={onBoardChange ? "tabpanel" : undefined} aria-label={calendarExpanded ? "내 캘린더" : undefined}
      aria-labelledby={onBoardChange && !calendarExpanded ? "shared-duty-view-calendar" : undefined}>
    {!showingCalendar && <div className="shared-duty-view-controls">{scopeControls}</div>}
    <p role="status" tabIndex={-1} ref={result} className="shared-duty-feedback">{feedback}</p>
    {(readError || writeError && !formOpen && !drawerTask && display !== "category") &&
      <p role="alert" className="shared-duty-error">{writeError || readError}</p>}
    {attempt && !saving && !formOpen && !drawerTask &&
      <button type="button" onClick={() => void send(attempt, attempt)}>같은 요청 다시 보내기</button>}
    {allCalendar && <InstitutionCalendarControls calendar={institutionCalendar} onCreate={()=>setInstitutionEvent({id:crypto.randomUUID(),title:"",kind:"event",start:today,end:today,revision:0,source:"academic"})}/>}
    {institutionEvent && <InstitutionEventDialog event={institutionEvent} client={client} scope={scope} active={active} canManage={institutionCalendar.canManage} onClose={()=>setInstitutionEvent(null)} onSaved={institutionCalendar.refresh} onPendingChange={archivePending}/>}
    {registration}
    {defaultEditor && <CalendarBoardDefaultsForm template={defaultEditor.template} domains={boardDomains}
      onClose={closeDefaultEditor} onSave={saveRailDefault} />}
    {categoryEditor && <CalendarDrawerShell title="나의 업무 설정" onClose={closeCategoryEditor}>
      <form className="shared-duty-form" onSubmit={saveCategoryEditor}>
        {categoryError && <p role="alert" className="shared-duty-error">{categoryError}</p>}
        <fieldset className="shared-duty-personal-category-options">
          <legend>자주 쓰는 업무</legend>
          <label>처음 볼 업무 유형<select value={categoryEditor.favoriteShape} onChange={event => setCategoryEditor({
            ...categoryEditor, favoriteShape: event.currentTarget.value as FavoriteDutyShape,
          })}><option value="all">전체</option><option value="bar">띠 업무</option><option value="dot">점 업무</option></select></label>
          <label><input type="checkbox" checked={categoryEditor.includeBoardTemplates} onChange={event =>
            setCategoryEditor({ ...categoryEditor, includeBoardTemplates: event.currentTarget.checked })} />분장표의 직급 배정 업무도 보기</label>
        </fieldset>
        <fieldset className="shared-duty-personal-category-options">
          <legend>캘린더에서 볼 분류</legend>
          {calendarSections.map(section => <label key={section.id}>
            <input type="checkbox" checked={categoryEditor.selected.includes(section.id)} onChange={event => {
              const selected = event.currentTarget.checked ? [...categoryEditor.selected, section.id]
                : categoryEditor.selected.filter(id => id !== section.id);
              setCategoryEditor({ ...categoryEditor, selected });
            }} />{section.title}
          </label>)}
          <label><input type="checkbox" checked={categoryEditor.includeOther} onChange={event =>
            setCategoryEditor({ ...categoryEditor, includeOther: event.currentTarget.checked })} />개인 분류·미지정 포함</label>
        </fieldset>
        <div className="shared-duty-actions">
          {personalCategories.hasDefault && <button type="button" onClick={() => {
            if (personalCategories.reset()) closeCategoryEditor();
            else setCategoryError("이 브라우저의 분류 설정을 초기화하지 못했습니다.");
          }}>기본값 복원</button>}
          <button type="button" onClick={closeCategoryEditor}>취소</button>
          <button type="submit" className="shared-duty-primary">저장</button>
        </div>
      </form>
    </CalendarDrawerShell>}
    {repeatCreate && <CalendarDrawerShell title="반복 업무 추가" onClose={closeRepeatCreate} blocked={!!attempt || saving}>
      <form className="shared-duty-form shared-repeat-form" onSubmit={submitRecurring}>
        {writeError && <p role="alert" className="shared-duty-error">{writeError}</p>}
        {attempt && !saving && <button type="button" onClick={() => void send(attempt, attempt)}>같은 요청 다시 보내기</button>}
        <fieldset disabled={blocked} aria-label="반복 업무">
          <label>업무명<input required maxLength={structureLimits.title} value={repeatCreate.title}
            onChange={event => setRepeatCreate({ ...repeatCreate, title: event.currentTarget.value })} /></label>
          <DutyShapeField value={repeatCreate.shape} onChange={shape => setRepeatCreate({ ...repeatCreate, shape })} />
          <label>캘린더에 표시<select value={repeatCreate.placement}
            onChange={event => setRepeatCreate({ ...repeatCreate, placement: event.currentTarget.value as typeof repeatCreate.placement })}>
            <option value="manual">보관만 하고 필요한 날에 추가</option>
            <option value="once">보관하고 하루만 추가</option>
            {Object.entries(dutyRepeatLabels).map(([value, label]) => <option key={value} value={value}>{label} 자동 반복</option>)}
          </select></label>
          {repeatCreate.placement !== "manual" && <label>첫 날짜<input type="date" required min="1900-01-01" max="2200-12-31"
            value={repeatCreate.date} onChange={event => setRepeatCreate({ ...repeatCreate, date: event.currentTarget.value })} /></label>}
          <p className="shared-duty-drawer-inherited shared-repeat-help">내 반복 업무에 보관합니다. {repeatCreate.placement === "manual"
            ? "캘린더에서 날짜를 고른 뒤 추가하거나 업무를 날짜로 끌어 놓으세요."
            : repeatCreate.placement === "once" ? "다른 날에도 같은 업무를 추가할 수 있습니다."
            : "첫 날짜부터 자동으로 표시합니다. 업무 도구에서 반복 일정을 바꿀 수 있습니다."}</p>
          <div className="shared-duty-actions">
            <button type="button" onClick={closeRepeatCreate}>취소</button>
            <button type="submit" className="shared-duty-primary" disabled={!repeatCreate.title.trim()}>반복 업무 추가</button>
          </div>
        </fieldset>
      </form>
    </CalendarDrawerShell>}
    {saving && <p role="status" className="shared-duty-empty">저장 중…</p>}
    {loading && !snapshot && <p role="status" className="shared-duty-empty">업무를 불러오는 중입니다.</p>}
    {initialCalendarView.detached && !snapshot &&
      <a href="?view=common-staff-duties" className="shared-calendar-view-return">일반 화면으로 돌아가기</a>}
    <div id={groupsId} className="shared-duty-content" aria-busy={loading}>
      {snapshot && calendarVisited && <div hidden={display !== "calendar"}>
        <SharedDutyCalendar institutionEvents={allCalendar?institutionCalendar.events:undefined} onInstitutionEvent={setInstitutionEvent} onPeriodChange={institutionCalendar.onPeriodChange}
          onFindMaterials={(query, opener) => {
            if (writing.current || archiveWriting.current || !active()) return;
            changeDisplay("archive");
            setArchiveEntry({ query, opener });
          }}
          scopeControls={scopeControls} sharedTasks={sharedCalendarTasks} sharedStageHelpTasks={stageHelpCalendarTasks} onShowShared={() => {
            if (manager) setSelectedAssignee("");
            chooseRange(manager ? "institution" : "team");
          }}
          loadStageHelp={workflowApi.help.inbox}
          loadDotPlans={institution || teamOnly || allCalendar && teamScope ? workflowApi.dotPlans.calendar : workflowApi.dotPlans.mine}
          actorTeam={snapshot.actorTeam} assignees={snapshot.assignees} dotRevision={workflowRevision} focusToggle={!initialCalendarView.detached && <button type="button" ref={fullCalendar.toggle}
            className="shared-calendar-view-toggle" aria-pressed={calendarExpanded}
            aria-label={calendarExpanded ? "캘린더 전체보기 종료" : "캘린더 전체보기"}
            title={calendarExpanded ? "캘린더 전체보기 종료" : "캘린더 전체보기"}
            onClick={() => setCalendarFocus(value => !value)}>
            <WorkflowActionIcon icon={calendarExpanded ? "minimize" : "maximize"} />
            {calendarExpanded ? "전체보기 종료" : "전체보기"}
          </button>} windowFilters={{scope, assignee: assigneeFilter, signals: windowFilters?.signals, section: calendarSection ? calendarSectionKey : ""}} windowRange={allCalendar ? "all" : institution ? "institution" : teamOnly || ownSharedOnly ? "team" : "mine"} personalFilterActive={showPersonalCategories} tasks={calendarTasks} requestedDay={calendarJump} today={today} actorId={userId} busy={blocked} onComplete={complete}
          saving={saving} actionError={writeError} canEditTask={canEditTask} canDeleteTask={canDeleteTask} onDeleteTask={deleteTask} trashAvailable={snapshot?.trashAvailable}
          onEditCalendar={editCalendar} recentColors={recentColors}
          categoryByDuty={categoryByDuty} middleTitles={middleTitles} categoryHistory={categoryHistory}
          timeline={{ cases: workflows, loading: workflowLoading, error: workflowError, read: readTimeline }} onOpenWorkflow={openTaskWorkflow}
          quickCategories={favoriteCategories} recurringQuickCategories={repeatingCategories} favoriteShape={personalCategories.favoriteShape}
          categoryFilter={showPersonalCategories ? "나의 업무" : calendarSection} filterTask={filteredCalendarTask}
          onOpenTask={(taskId, childIndex, opener, date, action) => openCalendarTask(taskId, childIndex, opener, action, undefined, date)}
          cooperationInbox={<CalendarCooperationInbox dotApi={workflowApi.dotPlans} stageApi={workflowApi.help} actorId={userId} projectId={projectId} />}
          handoffInbox={<StaffWorkflowInbox api={workflowApi} fileApi={workflowFileApi} actorId={userId} cases={workflowCases} onOpenCase={openWorkflow} canManage={manager}
            locked={saving || !!attempt} onPendingChange={archivePending} reloadToken={workflowRevision} />}
          onPlaceExisting={(taskId, childIndex, date, opener) => {
            const task = calendarTasksById.get(taskId);
            const plan = task && dutyDatePlan(task, childIndex);
            openCalendarTask(taskId, childIndex, opener, "schedule", plan?.recurring && (plan.startOn || plan.dueOn) ? undefined : date);
          }}
          historyIsolation={historyIsolation}
          pinStorageKey={`hwasun:calendar-pins:${projectId}:${userId}`}
          selectionStorageKey={`hwasun:staff-duty-calendar-date:${projectId}:${userId}`}
          memoScope={{ client, projectId }}
          onRemoveTaskMemo={task => task.metadata && !task.completedAt
            ? editDetails(task, { metadata: { ...task.metadata, memo: "" } }) : Promise.resolve(false)}
          canEditQuick={canEditRailTask} onEditQuick={editRailTask}
          canToggleQuickDate={task => !teamOnly && (task.kind === "template" ? canCreateForSelf : !!task.canPlace)}
          onToggleQuickDate={toggleRailDate}
          onToggleQuickRecurring={toggleRailRepeat}
          canToggleQuickRecurring={canToggleRailRepeat}
          onCreateRecurring={canCreateForSelf && !teamOnly ? (opener, date) => {
            setWriteError("");
            setRepeatCreate({ title: "", opener, date, shape: "dot", placement: "manual" });
          } : undefined}
          onReuseQuick={canCreateForSelf && !teamOnly ? reuseFromCalendar : undefined}
          canReuseQuick={task => task.kind === "template" ? !!task.recurring && boardByKey.has(task.id) : !!reusableItem(task)}
          quickFilters={<>
            <div className="shared-calendar-board-rail shared-quick-category-icons"><label data-active={!!calendarSection || showPersonalCategories || undefined}
              title={"캘린더 분류 · " + (calendarSection || (showPersonalCategories ? "나의 업무" : "모든 분류"))}>
              <WorkflowActionIcon icon="filter" /><span className="visually-hidden">캘린더 분류</span>
              <select aria-label="캘린더 분류" value={calendarSection || showPersonalCategories ? calendarSectionKey : ""} onChange={event => setCalendarSectionKey(event.currentTarget.value)}>
                <option value="">모든 분류</option>
                <option value={personalFilter}>나의 업무</option>
                {calendarSections.map(section => <option key={section.id} value={section.id}>{section.title}</option>)}
              </select>
            </label>
              <button type="button" title="나의 업무 설정" aria-label="나의 업무 설정" onClick={event => setCategoryEditor({
                selected: personalCategories.hasDefault ? personalCategories.selected : categoryKeys,
                includeOther: !personalCategories.hasDefault || personalCategories.includeOther,
                favoriteShape: personalCategories.favoriteShape, includeBoardTemplates: personalCategories.includeBoardTemplates, opener: event.currentTarget,
              })}><WorkflowActionIcon icon="settings" /></button>
            </div>
            {defaultsUnavailable && <p className="shared-calendar-defaults-status" role="status">
              직급 배정과 기본값을 불러오지 못했습니다. <button type="button" onClick={onRefreshDefaults}>다시 조회</button>
            </p>}
          </>}
          canEditDetails={canEditDetails} onEditDetails={(id, childIndex, opener) => openCalendarTask(id, childIndex, opener, "edit")}
          onRegisterDate={manager && !snapshot.assignees.length ? undefined : startFromCalendar} />
      </div>}
      {display === "map" && snapshot && <StaffWorkflowMapEntry key={scope.projectId + "/" + scope.userId} scope={scope} api={workflowApi} dutyApi={api} fileApi={workflowFileApi}
        tasks={calendarTasks} availableTasks={displayTasks} boardEntries={boardEntries} calendarSections={calendarSections} categoryByDuty={categoryByDuty} middleTitles={middleTitles} cases={workflowCases} actorId={userId} canManage={manager}
        includeAll={institution && !assigneeFilter} includeMyCases={!institution && !teamOnly}
        focusDutyId={mapFocus} onFocusDuty={focusMapDuty} onOpenCase={openWorkflow} onOpenDuty={openMappedDuty}
        meetingIds={meetingDutyIds} meetingScope={institution ? assigneeFilter
          ? "담당 " + (snapshot.assignees.find(person => person.id === assigneeFilter)?.name ?? "선택한 담당자")
          : "기관 전체" : teamOnly ? "팀 공유 업무" : "내 업무와 연결 업무"}
        onPreviewDuty={(id, opener) => {
          if (meetingDutyIds.has(id) && active()) openCalendarTask(id, undefined, opener);
        }}
        procedures={procedures} proceduresUnavailable={proceduresLoading || !!proceduresError} onSaveProcedure={manager ? proceduresApi.saveMap : undefined}
        onProcedureSaved={row => {
          setProcedures(current => [...current.filter(item => item.id !== row.id), row]);
          refreshWorkflows();
        }}
        onRegister={registerFromMap} reloadToken={workflowRevision} onChanged={calendarSaved} onDutiesChanged={refresh}
        onPendingChange={archivePending} active={active} locked={blocked} />}
      {display === "archive" && <>
        {snapshot && <StaffPurchaseFinanceQueue api={workflowApi.purchase} flowApi={workflowApi} fileApi={workflowFileApi}
          active={active} actorId={userId} reloadToken={workflowRevision} />}
        <StaffWorkflowArchive tasks={calendarTasks} cases={workflowCases} loading={workflowLoading} loadError={workflowError} client={client} scope={scope}
          active={active} canManage={manager} onChanged={workflowChanged} requestedCaseId={requestedCase}
          dutyAttachmentApi={dutyAttachmentApi} initialMaterialQuery={archiveEntry?.query} initialOriginalId={archiveEntry?.originalId}
          onReturnCalendar={archiveEntry && (() => {
            changeDisplay("calendar");
            const opener = archiveEntry.opener;
            requestAnimationFrame(() => (opener?.isConnected ? opener : openButton.current)?.focus());
          })}
          reloadToken={revision} onPendingChange={archivePending} onCloseCase={() => updateCaseAddress(null, true)}
          onCaseAddressChange={id => setDutyAddress("archive", id)} onOpenMap={openMap}
          onCompleteWork={completeArchivedWork} recurringDutyIds={recurringDutyIds} materialSections={calendarSections.map(section => section.title)} />
      </>}
      {snapshot && display === "category" && <SharedDutyCategoryReview tasks={visibleTasks} categories={editableSections}
        categoryByDuty={categoryByDuty} quickCategories={quickCategories} today={today} busy={blocked || proceduresLoading} error={writeError}
        canEdit={canEditDetails} onChoose={(task, childIndex, section) => editDetails(task, { section }, childIndex)} />}
      {snapshot && display === "list" && <div className="shared-duty-groups">
        {headings.slice(0, 4).map((heading, index) => <section key={heading} className="shared-duty-group" aria-label={heading}>
          <header><h3>{heading}</h3><span aria-label={`${grouped[index].length}건`}>{grouped[index].length}</span></header>
          <TaskList tasks={grouped[index]} {...dutyRowProps} />
        </section>)}
        {grouped[4].length > 0 && <details className="shared-duty-group shared-duty-extra">
          <summary>{headings[4]}<span aria-hidden="true">{grouped[4].length}</span></summary>
          <TaskList tasks={grouped[4]} {...dutyRowProps} />
        </details>}
        <details ref={completedPanel} className="shared-duty-group shared-duty-extra">
          <summary>{headings[5]}<span aria-hidden="true">{completionRecords.length}</span></summary>
          {completionRecords.length ? <ul className="shared-duty-list">{completionRecords.map(record =>
            <CompletedDutyRecord key={projectId + "/" + userId + "/" + record.task.id + "/" + (record.childIndex ?? "task")} record={record}
              entry={workflows.get(record.task.id)} section={categoryByDuty.get(record.task.id)}
              read={workflowApi.get} loading={workflowLoading} loadError={workflowError} blocked={blocked}
              openDetail={openCalendarTask} openWorkflow={openWorkflow} />)}</ul> :
            <p className="shared-duty-empty">완료 기록 없음</p>}
        </details>
        {!teamScope && !!teamTasks.length && <details className="shared-duty-group shared-duty-extra">
          <summary>팀에서 공유한 업무<span aria-hidden="true">{teamTasks.length}</span></summary>
          <TaskList tasks={teamTasks} {...dutyRowProps} />
        </details>}
      </div>}
    </div>
    </section>
    {drawerTask && availableDrawerChild && <SharedDutyCalendarDrawer key={`${drawerTask.id}:${drawerChild ?? "task"}`}
      task={drawerTask} childIndex={drawerChild} section={drawerSection ?? dutySection(drawerTask)} middle={middleTitles.get(drawerTask.id)}
      blocked={blocked} saving={saving} error={writeError} trashAvailable={snapshot?.trashAvailable}
      shareAction={drawerChild === undefined && (manager || drawerTask.assigneeId === userId) ?
        <WorkflowActionButton icon="share" label="업무 공유" caption="공유" className="duty-share-trigger"
          aria-haspopup="dialog" disabled={blocked} onClick={event => {
            shareOpener.current = event.currentTarget;
            setShareTarget({ duty: drawerTask, caseId: drawerCaseId, occurrenceOn: calendarDrawer?.occurrenceOn ?? null,
              repeats: !!drawerTask.calendar?.repeat });
          }} /> : undefined}
      canEdit={canEditDetails(drawerTask, drawerChild)} canDeleteTask={canDeleteTask(drawerTask,drawerChild)} budgetEditable={drawerSummary?.status !== "closed"}
      sections={editableSections} shareTeam={shareTeamFor(drawerTask)}
      initialAction={calendarDrawer?.initialAction} initialDate={calendarDrawer?.initialDate}
      canComplete={!drawerTask.completedAt && drawerTask.assigneeId === userId && (drawerChild === undefined
        ? !pendingChildren(drawerTask) : !drawerTask.completedSubtasks?.some(entry => entry.index === drawerChild))}
      canReopen={drawerTask.assigneeId === userId && !!completionRecordAt(drawerTask, drawerChild)}
      canStartWorkflow={drawerTask.assigneeId === userId && !workflowLoading && !workflowError}
      workflowStatus={workflowError || (workflowLoading ? "연결된 업무 절차를 확인하는 중입니다." : undefined)}
      navigation={drawerNavigation} onClose={backCalendarTask} returnFocus={calendarDrawer?.returnFocus}
      renderEditor={(close,relations,stage,initialSection) => <SavedDutyEditor task={drawerTask} index={drawerChild} section={drawerSection ?? dutySection(drawerTask)}
        sections={editableSections} shareTeam={shareTeamFor(drawerTask)} colors={recentColors} stage={stage} initialSection={initialSection} calendarCase={drawerCaseId} summary={drawerSummary} loadCase={workflowApi.get}
        filesApi={dutyAttachmentApi} actor={userId} busy={blocked} error={writeError} onClose={close} onRelations={relations}
        onRetry={attempt && !saving ? () => send(attempt,attempt):undefined}
        onSkipFiles={attempt?.originals?.length && !saving ? finishWithoutPendingOriginals : undefined}
        onSave={(changes,files)=>editDetails(drawerTask,changes,drawerChild,files)} />}
      onSchedule={canEditTask(drawerTask, drawerChild) ? plan => saveSchedule(drawerTask, drawerChild, plan) : undefined}
      repeatAction={drawerQuickTask && canToggleRailRepeat(drawerQuickTask)
        ? { selected: !!drawerQuickTask.recurring, toggle: () => toggleRailRepeat(drawerQuickTask) } : undefined}
      onAddChild={drawerChild === undefined && canEditTask(drawerTask) ? (title, workType) => addChild(drawerTask, title, workType) : undefined}
      onSelectChild={index => {
        setWriteError("");
        setCalendarDrawer({ taskId: drawerTask.id, childIndex: index,
          previous: { ...calendarDrawer!, initialAction: undefined, returnFocus: index } });
      }}
      loadDetailsHistory={canEditDetails(drawerTask, drawerChild) ? loadDrawerHistory : undefined}
      middleSettings={<DutyBoardAssociation task={drawerTask} childIndex={drawerChild} middle={middleTitles.get(drawerTask.id)}
        entries={boardEntries} client={client} scope={scope} active={active} manager={manager} blocked={blocked}
        onEditDefault={drawerTask.assigneeId === userId && drawerBoardMiddle && defaults && onSaveDefault &&
          (manager || drawerBoardMiddle.assigned || !drawerBoardMiddle.roleId)
          ? opener => openBoardDefault(drawerBoardMiddle, opener) : undefined}
        onSaved={() => { notifyCalendarSaved(scope); refresh(); }} />}
      onEditParent={drawerChild !== undefined && canEditDetails(drawerTask) ? () => {
        setWriteError("");
        setCalendarDrawer({ taskId: drawerTask.id, initialAction: "edit",
          previous: { ...calendarDrawer!, initialAction: undefined, returnFocus: "edit-parent",
            childIdentity: drawerTask.boardSource?.childItemIds?.[drawerChild],
            childTitles: drawerTask.structure?.checklist.map(child => child.title) } });
      } : undefined}
      onComplete={() => complete(drawerTask, drawerChild)}
      onReopen={() => reopen(drawerTask, drawerChild)}
      checkDeleteCollaboration={drawerChild === undefined ? api.checkDeleteCollaboration : undefined}
      confirmCollaborationDelete={calendarDrawer?.collaborationDeleteRevision === (drawerTask.revision ?? 1)}
      deleteProtected={calendarDrawer?.deleteProtected}
      onDelete={async unlinkCollaboration => {
        const deleted = await deleteTask(drawerTask, drawerChild, unlinkCollaboration);
        if (deleted) closeCalendarTask();
        return deleted;
      }}
      onHideDate={calendarDrawer?.deleteProtected && drawerDate && canEditTask(drawerTask, drawerChild) ? async () => {
        const hidden = await setDutyDatePresence(drawerTask, drawerChild, drawerDate, false);
        if (hidden) closeCalendarTask();
        return hidden;
      } : undefined}
      onRetry={attempt && !saving ? async () => {
        const accepted = await send(attempt, attempt);
        if (accepted && (attempt.command.op === "delete" || attempt.command.op === "setDatePresence" &&
            attempt.command.id === drawerTask.id && attempt.command.childIndex === (drawerChild ?? null) &&
            attempt.command.date === drawerDate && !attempt.command.visible)) closeCalendarTask();
        return accepted;
      } : undefined}
      savedRelations={{ task: drawerTask, childIndex: drawerChild, occurrenceOn: calendarDrawer?.occurrenceOn,
        caseId: drawerCaseId, api: workflowApi, fileApi: workflowFileApi, tasks: calendarTasks, cases: workflowCases,
        scope, client, active, canManage: manager, reloadToken: workflowRevision, locked: blocked,
        canStartArchive: drawerTask.assigneeId === userId && !workflowLoading && !workflowError,
        onStartArchive: () => prepareTaskWorkflow(drawerTask), error: writeError,
        retrySave: attempt && !saving ? () => send(attempt, attempt) : undefined,
        onPendingChange: archivePending, onChanged: calendarSaved }}
      connections={<>
        {drawerChild === undefined && <DutyAttachmentList key={drawerTask.id+":"+workflowRevision} api={dutyAttachmentApi} dutyId={drawerTask.id} />}
        {drawerChild === undefined && !drawerCaseId && <WorkflowReferenceFiles key={drawerTask.id}
          mode="saved" dutyId={drawerTask.id} fileApi={workflowFileApi} disabled={blocked} refresh={workflowRevision} />}
        {(dutyCalendarInterval(drawerTask, drawerChild)?.shape === "dot" || drawerTask.calendar?.importance === "low" ||
          dutyDatePlan(drawerTask, drawerChild).recurring || drawerChild !== undefined) &&
          <StaffWorkflowDotLink canShare={manager || drawerTask.assigneeId === userId} onOpenCase={id => drawerNavigation.current?.(() => { closeCalendarTask(); openWorkflow(id); })} api={workflowApi} fileApi={workflowFileApi} task={drawerTask} childIndex={drawerChild}
            occurrenceOn={calendarDrawer?.occurrenceOn ?? null} cases={workflowCases} locked={blocked} onPendingChange={archivePending} reloadToken={workflowRevision}
            onChanged={calendarSaved} />}
      </>}
      onStartWorkflow={() => prepareTaskWorkflow(drawerTask)}
      onOpenMap={() => openMap(drawerTask.id)}
      onOpenArchive={drawerCaseId ? () => { closeCalendarTask(); openWorkflow(drawerCaseId); } : undefined}
      workflow={drawerCaseId ? {
        id: drawerCaseId, tasks: calendarTasks, cases: workflowCases, relatedCases: drawerRelatedCases,
        onOpenMap: (id, node) => drawerNavigation.current?.(() => openMap(id, node)),
        onOpenSavedMaterial: fileId => drawerNavigation.current?.(() => {
          openWorkflow(drawerCaseId, undefined, fileId);
          closeCalendarTask();
        }),
        initialStepTitle: drawerChild === undefined ? undefined : drawerTask.structure?.checklist[drawerChild]?.title,
        initialStepKey: calendarDrawer.initialStepKey,
        dotOccurrenceOn: dutyDatePlan(drawerTask, drawerChild).recurring ? calendarDrawer.occurrenceOn ?? null : null,
        client, scope, active, canManage: manager,
        reloadToken: revision, onChanged: change => change === "timeline" ? workflowChanged(change) : refreshWorkflows(),
        onPendingChange: archivePending, onCompleteWork: completeArchivedWork,
      } : undefined} />}
    {shareTarget && <DutyShareForm key={shareTarget.duty.id} api={workflowApi} {...shareTarget}
      actorId={userId} recipients={snapshot?.assignees ?? []} onClose={closeShare} onShared={(shared, summary) => {
        if (!active()) return;
        setFeedback(summary ?? (shared === "dot" ? "선택한 점 업무를 맡겼습니다." : "업무를 공유했습니다."));
        refreshCollaborationInbox();
        notifyCalendarSaved(scope);
        refresh();
        closeShare();
      }} />}
    {inlineWorkflow && inlineTask && (inlineCaseId
      ? <StaffWorkflowCaseDialog key={inlineCaseId} id={inlineCaseId} mode={inlineWorkflow.mode} cases={workflowCases}
        dutyAttachmentApi={dutyAttachmentApi} tasks={calendarTasks} relatedCases={relatedCases} initialStepTitle={inlineWorkflow.childTitle} client={client} scope={scope} active={active} canManage={manager}
        reloadToken={revision} onChanged={workflowChanged} onPendingChange={archivePending} onCompleteWork={completeArchivedWork}
        onClose={closeInlineWorkflow} onOpenMap={openMap} />
      : <StaffWorkflowSetupDialog task={inlineTask} section={dutySection(inlineTask)} mode={inlineWorkflow.mode} childTitle={inlineWorkflow.childTitle}
        relatedCases={relatedCases} loading={workflowLoading} saving={saving} error={writeError || workflowError} retry={!!attempt}
        onClose={closeInlineWorkflow}
        onOpenPast={caseId => setInlineWorkflow(current => current && { ...current, caseId, mode: "archive" })}
        onPrepare={() => {
          if (attempt) { void send(attempt, attempt); return; }
          prepareTaskWorkflow(inlineTask);
        }} />)}
  </section>;
}
