import { AttachUndoContext, useAttachReceipt, type AttachReceipt } from "./staff-workflow-attach-undo";
import { dutyHolidayNotice } from "./shared-duty-business-days";
import {useInstitutionCalendar,InstitutionCalendarControls,InstitutionEventDialog,type InstitutionEvent} from "./institution-calendar";
import { SharedDutyTrash } from "./shared-duty-trash";
import { StatusToast } from "./status-toast-view";
import { DutyShareForm } from "./shared-duty-share-form";
import { createDutyTrashApi } from "./shared-duty-trash-api";
import { readWindowFilters, storeWindowFilters } from "./shared-duty-calendar-filter-transfer";
import { watchCalendarClock } from "./shared-duty-clock";
import { notifyCalendarSaved, useCalendarWindowRefresh, type CalendarChange } from "./shared-duty-calendar-changes";
import { materialChange, materialUploaded } from "./pending-materials";
import { readCalendarView, type WindowCalendarRange } from "./shared-duty-calendar-window";
import { TodayTimeline } from "./today-timeline";
import { canUndoDot, canUndoDuty } from "./shared-duty-calendar-signals";
import type { AssistantBridge } from "./today-assistant";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import { DotAssignmentRoute } from "./workflow-dot-assignment-inbox";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import { StageHelpRoute } from "./staff-workflow-stage-help";
import { staffReminderApi } from "./staff-request-reminders";
import { CalendarCooperationInbox } from "./calendar-cooperation-inbox";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { favoriteItems, type FavoriteOptions } from "./calendar-favorite-options";
import { DutyDotUpload } from "./duty-dot-upload";
import { copyCommand, copyDateError } from "./calendar-favorite-plan";
import { copyOwner, favoriteMetadata, personalCopy, type CopiedDuty } from "./calendar-personal-copy";
import { favoriteCopyTitle, favoriteTitleIndex } from "./calendar-favorite-title";
import { CalendarCopyRequests } from "./calendar-copy-requests";
import { previousDutyChoices } from "./calendar-task-start";
import { CalendarCopyOrigin } from "./calendar-copy-origin";
import { useCopyOutline, type CopyOutline } from "./calendar-copy-outline";
import { CalendarCopyMaterials } from "./calendar-copy-materials";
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
import { registrationCatalog } from "./shared-duty-classification";
import { buildDutyEntry, dutyEntryTitle, selectEntryHierarchy, type DutyHierarchyDraft } from "./shared-duty-entry-hierarchy";
import { RegistrationChildren } from "./shared-duty-registration-children";
import { reserveSharedDutyRequest } from "./shared-duty-request-key";
import { calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import { useWorkspaceFullView } from "./use-workspace-full-view";
import "./shared-duty-calendar-focus.css";
import { SharedDutyCalendar } from "./shared-duty-calendar";
import { calendarSharedDuties } from "./shared-duty-calendar-summary";
import { readCalendarTimeline } from "./shared-duty-calendar-timeline";
import { completedDutyRecords, CompletedDutyRecord, dutyRecordTime } from "./shared-duty-completion-record";
import { calendarWithOwner, dutyBandPalette, dutyBandScope, dutyLeadTeamForBandScope, dutyOwnerLabel, normalizeRecentDutyColors } from "./shared-duty-calendar-colors";
import type { DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { CalendarDrawerShell, SharedDutyCalendarDrawer } from "./shared-duty-calendar-drawer";
import { calendarWithShape as calendarForShape, dutyPriority, dutyCalendarInterval, dutyCalendarOccurrences, dutyDatePlan } from "./shared-duty-calendar-layout";
import { SavedDutyEditor } from "./shared-duty-saved-editor";
import { DutyAttachmentList, DutyAttachmentPicker } from "./shared-duty-attachments";
import { PriorWorkflowFiles, referenceId } from "./staff-workflow-prior-files";
import { DutyWorkTypeChoice, RegistrationCategoryFields, type CategorySelection } from "./shared-duty-registration-category";
import { RepeatDateFields } from "./shared-duty-repeat-fields";
import { projectRepeatText, rememberRepeatDates, repeatDatePlan, updateRepeatText, type RepeatDatePlan } from "./shared-duty-repeat-dates";
import { AppearanceSuggestion } from "./shared-duty-registration-guide";
import { appearanceHistory, recommendAppearance } from "./shared-duty-appearance";
import { SharedDutyEditor, DutyShapeField, dutyDateSummary, type DutyEditorRow } from "./shared-duty-editor";
import { DutyShapeGuide } from "./shared-duty-shape-guide";
import { DutyExpenditureField, DutyNotesField, DutyOwnerField, DutyScheduleFields, calendarSettingsError, calendarSummary } from "./shared-duty-editor-fields";
import { emptyDutyMetadata, registrationBudgetSummary, type DutyMetadata } from "./shared-duty-metadata";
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
import { dutyPersonalCategoryStorageKey, useDutyRailTrash, useFavoriteRailTrash, useDutyIdSet, useDutyPersonalCategories, type FavoriteDutyShape } from "./shared-duty-personal-categories";
import { completedRepeatKey, repeatChoices, RepeatPicker } from "./shared-duty-repeat-picker";
import { repeatRuleError, type DutyRepeatRule } from "./shared-duty-repeat-rule";
import { RepeatOptions } from "./shared-duty-repeat-options";
import { SharedDutyCategoryReview } from "./shared-duty-category-review";
import { createStaffWorkflowApi, reserveStaffWorkflowRequest } from "./staff-workflow-api";
import { StaffWorkflowMapEntry } from "./staff-workflow-map-entry";
import { CalendarPresetRegistration } from "./work-map-presets";
import { StaffWorkflowArchive, StaffWorkflowCaseDialog } from "./staff-workflow-workspace";
import { createDutyAttachmentApi } from "./shared-duty-attachment-api";
import { createStaffWorkflowFilesApi, type WorkflowFileReference } from "./staff-workflow-files-api";
import { WorkflowReferenceFiles } from "./workflow-reference-files";
import { StaffWorkflowDotLink } from "./staff-workflow-flow-panel";
import { StaffPurchaseFinanceQueue } from "./staff-purchase-execution-panel";
import { DutyBoardAssociation } from "./staff-duty-board-association";
import { StaffWorkflowSetupDialog } from "./staff-workflow-setup-dialog";
import { StaffWorkflowComposer } from "./staff-workflow-composer";
import { DutyCreationReview } from "./duty-creation-review";
import { dailyDotRange, invalidDotPeriod } from "./workflow-dot-rounds";
import { actionName, runStageAction, verifyStageActions, favoriteDotTarget, queueFavoriteUploads,
  type FavoriteUpload, type QueuedStageAction, type StageAction, type WorkflowDesign } from "./staff-workflow-received-plan";
import type { MapRegistrationContext } from "./work-map-procedure-default";
import { createStaffWorkflowProceduresApi, findMapWorkflowProcedure } from "./staff-workflow-procedures-api";
import {
  startFromWorkflowProcedure, stepsFromWorkflowCase, workflowCaseSection, workflowCategoryForTitle, workflowProcedures, workflowSectionKey,
  validWorkflowStepPlan, workflowStepLimit, type WorkflowAttach, type WorkflowCaseSummary, type WorkflowCreate,
  type WorkflowProcedureTemplate,
} from "./staff-workflow-model";
import "./shared-staff-duty.css";
import { JanuaryRoadmap } from "./january-roadmap";
import { januaryMemo, januarySection, januaryWeeks, januaryWorkflow, type JanuaryPlan } from "./january-roadmap-model";
import type { JanuaryGuide } from "./january-roadmap-guides";
import { DutyCompletionList } from "./shared-duty-completion-list";
import { compareListTimes, DutyTimeLabel, listTime } from "./shared-duty-row-time";
import { mobileBackStack } from "./mobile-back-stack";
import "./shared-duty-completion-list.css";

type Props = {
  client: SupabaseClient;
  scope: SharedDutyScope;
  canManage: boolean;
  canViewTeam?: boolean;
  canUseForms?: boolean;
  allowedMenuKeys: readonly string[];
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
  boardDomains?: readonly { id: string; title: string; menuKey?: string | null }[];
};
export type SharedDutyTemplate = {
  id: string; title: string; structure: SharedDutyStructure; roleTitle?: string; domainKey?: string; recurring?: boolean;
  roleId?: string | null; assigned?: boolean;
  checklistSource?: { id: string; title: string; recurring?: boolean }[];
};
type Submission = { fromToday?: boolean; copyFrom?: string; files?: File[]; stageQueue?:QueuedStageAction[]; command: SharedDutyCommand | WorkflowCreate | WorkflowAttach; title: string; quickAction?: "date" | "copy" | "repeat" | { repeatId: string } };
type Attempt = Submission & Awaited<ReturnType<typeof reserveSharedDutyRequest>> & {
  receipt?: { id: string; revision?: number; canUndoAttach?: boolean }; originals?: File[];
};
type WorkType = SharedDutyStructure["workType"];
type InlineWorkflow = { taskId: string; stepKey?: string; caseId?: string; mode: "evidence" | "archive"; childTitle?: string };
type CalendarDrawer = {
  favorite?: { task: CalendarQuickTask; day: string; start: () => void };
  originalEdit?: boolean;
  taskId: string; childIndex?: number; caseId?: string; initialAction?: "edit" | "schedule" | "delete" | "stage"; initialDate?: string; occurrenceOn?: string;
  fromCalendarCell?: boolean; deleteProtected?: boolean; collaborationDeleteRevision?: number;
  initialStepKey?: string;
  previous?: CalendarDrawer;
  returnFocus?: number | "edit-parent";
  childIdentity?: string | null;
  childTitles?: readonly string[];
};
type CalendarShape = "bar" | "dot";
type DutyDisplay = "calendar" | "list" | "archive" | "map" | "category" | "roadmap";
const displayLinks = [
  { view: "list", icon: "checklist", label: "목록·완료 체크", short: "목록" },
  { view: "map", icon: "map", label: "공유 업무 지도", short: "업무 지도" },
  { view: "archive", icon: "archive", label: "공유 업무 보관함", short: "보관함" },
  { view: "roadmap", icon: "calendar", label: "1월 로드맵", short: "1월 로드맵" },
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
  copyFrom?: string;
  favoriteOriginal?: string;
  favoriteUploads?: FavoriteUpload[];
  copyRevision?: number;
  copyDutyRevision?: number;
  copyMaterials?: CopyOutline["selectedMaterials"];
  includeFavoriteChecklist?: boolean;
  favoriteChecks?: FavoriteOptions["checks"];
  repeatSource?: string;
  fromAssistant?: boolean;
  datePlan?: RepeatDatePlan;
  assigneeId: string; coAssigneeIds: string[]; dueOn: string; shared: boolean;
  calendar: SharedDutyCalendarSettings;
};
const emptyDraft: Draft = {
  middleTitle: "", assigneeId: "", coAssigneeIds: [], dueOn: "", shared: false, templateId: "", section: "", workType: null, checklist: [],
  calendar: defaultSharedDutyCalendar, initialOwner: "personal",
};

function newDutyDraft(ownerKey: string, dueOn = "", shape?: CalendarShape): Draft {
  let initialOwner: DutyBandScope = "personal";
  try {
    const stored = window.localStorage.getItem(ownerKey);
    if (isDutyBandScope(stored)) initialOwner = stored;
  } catch { /* Storage may be disabled. The default doesn't change sharing. */ }
  const leadTeam = dutyLeadTeamForBandScope(initialOwner);
  return {
    ...emptyDraft, dueOn, initialOwner,
    calendar: { ...calendarWithOwner(defaultSharedDutyCalendar, initialOwner), ...(dueOn && shape === "dot" ? defaultDutyTimes : {}) },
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
const noBoardDomains: readonly { id: string; title: string; menuKey?: string | null }[] = [];
const noDutyTasks: readonly SharedDuty[] = [];
const noEntryDefaults = new Map<string, RailBoardTemplate>();
const personalFilter = "__personal__";
const defaultCalendarSections = createEmptyDutyPlan().domains;
const noColors: readonly string[] = [];
const workTypeNames = { primary: "주업무", secondary: "부업무" } as const;
const headings = ["오늘", "이번 주", "기한 지남·누락", "마감 미정", "이후 마감"] as const;

// Validated RPC projections contain only JSON data. On a no-op refresh keep
// the previous identities so selectors, popovers and calendar layout stay put.
function retainCalendarData<T>(previous: T, next: T): T {
  return previous != null && JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}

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
  return !!calendar.startOn || !!calendar.startTime || !!calendar.endTime || calendar.importance !== "normal" || dutyPriority(calendar) !== "normal" ||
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
  if (params.get("dutyPanel") === "roadmap") return "roadmap";
  if (params.get("dutyPanel") === "map") return "map";
  return linkedWorkflowCase() || params.get("dutyPanel") === "archive" || params.get("purchaseExecution") ? "archive" : "calendar";
}

function fromTemplate(draft: Draft, template: RailBoardTemplate): Draft {
  return { ...draft, mapMiddleId: undefined, ...selectEntryHierarchy(draft, template.structure.section, template),
    calendar: { ...draft.calendar, recurring: !!template.recurring, repeat: undefined, repeatRule:undefined } };
}

function procedureForEntry(entry: Draft, procedures: readonly WorkflowProcedureTemplate[], boardByKey: ReadonlyMap<string,RailBoardTemplate>) {
  if (entry.mapMiddleId) return procedures.find(row => row.id === entry.mapMiddleId && row.section === entry.section);
  const map = findMapWorkflowProcedure(procedures, {section:entry.section, middleTitle:entry.middleTitle, boardTaskId:entry.templateId || null});
  if (map) return map;
  const domain = entry.boardSource && boardByKey.get(boardQuickId(entry.boardSource))?.domainKey;
  return domain ? procedures.find(row => !row.middleTitle && row.domainKey === domain) : undefined;
}

function WorkTypeBadge({ value }: { value: WorkType }) {
  return value && <span className="shared-duty-work-type" data-work-type={value}>{workTypeNames[value]}</span>;
}

function buckets(tasks: SharedDuty[], today: string) {
  const weekEnd = dutyWeekRange(today).to;
  const groups = headings.map(() => [] as SharedDuty[]);
  for (const task of tasks) {
    if (task.completedAt) continue;
    if (!task.dueOn) groups[3].push(task);
    else if (task.dueOn === today) groups[0].push(task);
    else if (task.dueOn < today) groups[2].push(task);
    else if (task.dueOn <= weekEnd) groups[1].push(task);
    else groups[4].push(task);
  }
  for (const group of groups) {
    group.sort((a, b) => compareListTimes(a, b) || Date.parse(b.assignedAt) - Date.parse(a.assignedAt));
  }
  return groups;
}

function useSeoulDay() {
  const [day, setDay] = useState(seoulToday);
  useEffect(() => watchCalendarClock(now => {
    const today = seoulToday(now);
    setDay(today);
    return Date.parse(dutyDateAdd(today, 1) + "T00:00:00+09:00");
  }), []);
  useEffect(() => {
    // The shell's static date sits outside the React calendar.
    const label = document.querySelector<HTMLTimeElement>(".admin-topbar-actions > time");
    if (label) {
      label.textContent = new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "long",
      }).format(new Date(day));
    }
  }, [day]);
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
  // Combining non-adjacent categories would put an afternoon row above a
  // morning row. Preserve the existing category grouping for untimed lists.
  const timed = tasks.some(task => listTime(task));
  const sections: { section: string | null; rows: SharedDuty[] }[] = [];
  const groups = new Map<string | null, SharedDuty[]>();
  for (const task of tasks) {
    const section = task.structure?.section ?? null;
    const last = sections.at(-1);
    const group = timed ? (last?.section === section ? last.rows : undefined) : groups.get(section);
    if (group) group.push(task);
    else {
      const rows = [task];
      groups.set(section, rows);
      sections.push({ section, rows });
    }
  }
  return <div className="shared-duty-sections">{sections.map(({ section, rows }) => <section key={rows[0].id}>
    <h4>{section ?? "분류 미지정"}</h4>
    <DutyRows {...props} tasks={rows} />
  </section>)}</div>;
}

function DutyRows({ tasks, actorId, blocked, complete, openDetail, workflows, openWorkflow }: DutyRowsProps) {
  const prefix = useId();
  return <ul className="shared-duty-list">{tasks.map(task => {
    const time = listTime(task);
    const timeId = prefix + "-" + task.id;
    return <li key={task.id} className="shared-duty-task">
    <div className="shared-duty-task-line">
      <div className="shared-duty-task-title">
        <DutyTimeLabel id={timeId} time={time} />
        <button type="button" className="shared-duty-list-detail" disabled={blocked} aria-describedby={time ? timeId : undefined}
          data-duty-list-record={task.id} aria-label={"업무 상세 보기 · " + task.title}
          onClick={event => openDetail(task.id, undefined, event.currentTarget)}>{task.title}</button>
        {task.structure && <WorkTypeBadge value={task.structure.workType} />}
        {task.visibility === "team" && <span className="shared-duty-sharing">팀 공유</span>}
      </div>
      <span className="shared-duty-assignee">{dutyAssigneeLabel(task)}</span>
      {task.dueOn ? <time className="shared-duty-deadline" dateTime={task.dueOn}>{task.dueOn}</time> : <span className="shared-duty-deadline">마감 미정</span>}
      {!task.completedAt && (!pendingChildren(task) || !!task.occurrenceChecks) && task.assigneeId === actorId &&
        <button type="button" className="shared-duty-complete" aria-label={`${task.calendar?.repeat ? "반복 관리" : "완료"} · ${task.title}`}
          disabled={blocked} onClick={event => task.calendar?.repeat ? openDetail(task.id,undefined,event.currentTarget) : complete(task)}>
          {task.calendar?.repeat ? "반복 관리" : "완료"}</button>}
      {task.completedAt && <span className="shared-duty-completed">완료</span>}
    </div>
    {task.occurrenceChecks && !!task.structure?.checklist.length &&
      <small>날짜별 체크 {task.structure.checklist.length}개 · 캘린더에서 해당 날짜를 선택하세요.</small>}
    {!task.occurrenceChecks && !!task.structure?.checklist.length && <ul className="shared-duty-checklist" aria-label={`${task.title} 체크 항목`}>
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
    </li>;
  })}</ul>;
}

export function SharedStaffDuty({ client, scope, canManage, canViewTeam, canUseForms, allowedMenuKeys, active, onPendingChange, templates = noTemplates,
  boardOpen = false, onBoardChange, navigationHost, procedureReloadToken = 0,
  defaults, onSaveDefault, defaultsUnavailable, onRefreshDefaults, boardDomains = noBoardDomains }: Props) {
  const { userId, projectId } = scope;
  const api = useMemo(() => createSharedDutyApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const trashApi = useMemo(() => createDutyTrashApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const reminderApi = useMemo(() => staffReminderApi(client, {userId,projectId}, active), [client,userId,projectId,active]);
  const workflowApi = useMemo(() => createStaffWorkflowApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const dutyAttachmentApi = useMemo(() => createDutyAttachmentApi(client, {userId,projectId},active), [client,userId,projectId,active]);
  const workflowFileApi = useMemo(() => createStaffWorkflowFilesApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const copyReader = useMemo(()=>({get:workflowApi.get,flow:workflowApi.flow,materials:workflowFileApi}),[workflowApi,workflowFileApi]);
  const received = useMemo(()=>({workflow:workflowApi,files:workflowFileApi,actorId:userId}),[workflowApi,workflowFileApi,userId]);
  const readTimeline = useCallback((caseId: string) => readCalendarTimeline(caseId, workflowApi, workflowFileApi),
    [workflowApi, workflowFileApi]);
  const proceduresApi = useMemo(() => createStaffWorkflowProceduresApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const [initialCalendarView] = useState(() => readCalendarView(window.location.href));
  const todayWindow=!!initialCalendarView.todayWindow;
  const [todayWrite, setTodayWrite] = useState(false);
  const view = canManage && !todayWindow ? "institution" : "mine";
  const today = useSeoulDay();
  const [snapshot, setSnapshot] = useState<SharedDutyList | null>(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [copiedDuty, setCopiedDuty] = useState<CopiedDuty>();
  const [revision, setRevision] = useState(0);
  // A timeline save refreshes itself. Only outside changes invalidate the open detail.
  const [detailRevision, setDetailRevision] = useState(0);
  const [referenceRevision, setReferenceRevision] = useState(0);
  const [range, setRange] = useState<WindowCalendarRange>(todayWindow ? "mine" : initialCalendarView.range ?? "mine");
  const [display, setDisplay] = useState<DutyDisplay>(initialDutyDisplay);
  const showingCalendar = !boardOpen && display === "calendar";
  const allCalendar = showingCalendar && range === "all";
  const institutionCalendar = useInstitutionCalendar(client, scope, active, showingCalendar && !todayWindow, today);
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
    duty: SharedDuty; caseId?: string; occurrenceOn: string | null; repeats: boolean; onManage?: () => void;
  }>();
  const shareOpener = useRef<HTMLButtonElement | null>(null);
  const [defaultEditor, setDefaultEditor] = useState<{ template: RailBoardTemplate; opener: HTMLElement; openedWith: StaffDutyDefaultValues } | null>(null);
  const [defaultSaving, setDefaultSaving] = useState(false);
  const [repeatCreate, setRepeatCreate] = useState<{
    creating: boolean; title: string; opener: HTMLElement; shape: CalendarShape; date: string; initialDate: string;
    placement: "manual" | "once" | keyof typeof dutyRepeatLabels;
    rule?: DutyRepeatRule;
    existing?: { choice: CalendarQuickTask; revision: number; plan: SharedDutyDatePlan };
  } | null>(null);
  const repeatNavigation = useRef<DrawerNavigation | null>(null);
  const [repeatReveal, setRepeatReveal] = useState<{ id: string }>();
  const completedShortcuts = useDutyIdSet(scope, "calendar-completed-repeats");
  const [categoryEditor, setCategoryEditor] = useState<{
    selected: readonly string[]; includeOther: boolean; favoriteShape: FavoriteDutyShape; includeBoardTemplates: boolean; opener: HTMLElement;
  } | null>(null);
  const [categoryError, setCategoryError] = useState("");
  const [calendarRegistration, setCalendarRegistration] = useState(false);
  const [plannedWorkflow, setWorkflowDraft] = useState<WorkflowDesign | null>(null);
  const [confirmRequests,setConfirmRequests]=useState(false);
  const [awaitingProcedure, setAwaitingProcedure] = useState(false);
  const recentAttach = useAttachReceipt(scope);
  const [workflowCases, setWorkflowCases] = useState<WorkflowCaseSummary[]>([]);
  const [workflowLoading, setWorkflowLoading] = useState(true);
  const [workflowError, setWorkflowError] = useState("");
  const [workflowRevision, setWorkflowRevision] = useState(0);
  const [progressRevision, setProgressRevision] = useState(0);
  const [caseRevision, setCaseRevision] = useState(0);
  const awaitingAttachmentList = useRef(false);
  const [remotePlanRevision, setRemotePlanRevision] = useState(0);
  const [procedures, setProcedures] = useState<WorkflowProcedureTemplate[]>([]);
  const [proceduresLoading, setProceduresLoading] = useState(true);
  const [proceduresError, setProceduresError] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [trashScope, setTrashScope] = useState<typeof trashApi>();
  const trashOpener = useRef<HTMLButtonElement>(null);
  const [windowFilters] = useState(() => readWindowFilters(scope, window.location.href));
  // A tab opened with a middle click only receives a short-lived handoff.
  // Keep those filters for the return trip without applying them to today's work.
  useEffect(() => {
    if (todayWindow && windowFilters?.expires) {
      storeWindowFilters(window, windowFilters.ticket, { ...windowFilters, scope });
    }
  }, [todayWindow, windowFilters, scope.projectId, scope.userId]);
  const [selectedAssignee, setSelectedAssignee] = useState(windowFilters?.assignee ?? "");
  const [calendarSectionKey, setCalendarSectionKey] = useState(initialCalendarView.personal ? personalFilter : windowFilters?.section ?? "");
  const [formOpen, setFormOpen] = useState(false);
  const [readingAttachment,setReadingAttachment] = useState(false);
  const [readingCopy, setReadingCopy] = useState(false);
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
  const interruptedToday = useRef<Attempt | "plan" | "preparing" | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  const writing = useRef(false);
  const archiveWriting = useRef(false);
  const nameInput = useRef<HTMLTextAreaElement>(null);
  const entryInputId = useId();
  const openButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLElement>(null);
  const inlineOpener = useRef<HTMLButtonElement | null>(null);
  const drawerNavigation = useRef<DrawerNavigation | null>(null);
  const calendarOpener = useRef<HTMLElement | null>(null);
  const restoreCalendarFocus = useRef<HTMLElement | null>(null);
  const registrationOpener = useRef<HTMLElement | null>(null);
  const afterRoadmapSave = useRef<(() => void) | null>(null);
  const completedPanel = useRef<HTMLDetailsElement>(null);
  const pendingHeading = useRef<HTMLHeadingElement>(null);
  const openCompletedOnList = useRef(false);
  const groupsId = useId();
  const calendarPanelId = useId();
  const manager = canManage && !!snapshot?.canManage;
  const institution = manager && (range === "institution" || range === "all");
  const teamScope = !manager && canViewTeam && !!snapshot?.actorTeam;
  // A detached window's range is a presentation preference, never an entitlement.
  const sharedOnly = showingCalendar && range !== "mine" && !manager;
  const teamList = teamScope && range !== "mine";
  const teamOnly = teamList && (range === "team" || showingCalendar || display === "list" || display === "roadmap");
  const ownSharedOnly = sharedOnly && !teamScope;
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
    institution ? !assigneeFilter || isDutyAssignedTo(task, assigneeFilter) : isDutyAssignedTo(task, userId)
  ), [displayTasks, institution, assigneeFilter, userId]);
  // Explicit co-assignments already appear in ‘내 업무’, including private and team-visible work.
  const teamTasks = useMemo(() => !manager
    ? displayTasks.filter(task => !isDutyAssignedTo(task, userId) && task.visibility === "team") : [],
    [manager, displayTasks, userId]);
  const stageHelpCalendarTasks = useMemo(() => displayTasks.filter(task => task.sharedByStageHelp), [displayTasks]);
  const calendarTasks = useMemo(() => {
    // On the server-scoped snapshot, the same sharing rule applies to both
    // 공유 업무 and the duty portion of 전체 업무 for non-managers.
    if (sharedOnly) return displayTasks.filter(task => task.visibility === "team" ||
      isDutyAssignedTo(task, userId) &&
        (task.assigneeId !== userId || !!task.coAssignees?.length || task.sharedByStageHelp));
    if (teamOnly) return teamTasks;
    return !teamScope && teamTasks.length ? [...visibleTasks, ...teamTasks] : visibleTasks;
  }, [displayTasks, visibleTasks, teamTasks, teamScope, teamOnly, sharedOnly, userId]);
  // Keep the calendar's range intact when opening a shared row from “내 업무”.
  const sharedCalendarTasks = useMemo(() => calendarSharedDuties(
    range === "mine" ? displayTasks : calendarTasks, userId, manager, snapshot?.actorTeam, snapshot?.assignees, assigneeFilter,
  ), [range, displayTasks, calendarTasks, userId, manager, snapshot, assigneeFilter]);
  const recurringDutyIds = useMemo(() => new Set(snapshot?.tasks.filter(task => task.calendar?.recurring).map(task => task.id)), [snapshot]);
  // Use the destination list scope for its shortcut as well, including detached calendars.
  const listTasks = teamList ? teamTasks : visibleTasks;
  const grouped = useMemo(() => buckets(listTasks, today), [listTasks, today]);
  const pendingCount = grouped.reduce((total, group) => total + group.length, 0);
  const completionRecords = useMemo(() => completedDutyRecords(listTasks), [listTasks]);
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
  const availableDomains = boardDomains.length ? boardDomains : defaultCalendarSections;
  const categories = useMemo(()=>registrationCatalog({
    menus:allowedMenuKeys, manager, domains:availableDomains, canonical:defaultCalendarSections, board:boardEntries, procedures,
    tasks:displayTasks, actor:userId, today, sections:categoryByDuty, middle:middleTitles,
  }),[allowedMenuKeys,manager,availableDomains,boardEntries,procedures,displayTasks,userId,today,categoryByDuty,middleTitles]);
  const calendarSections = useMemo(()=>availableDomains.filter(domain=>categories.allows(domain.title,domain.id))
    .sort((a,b)=>categories.compareSection(a.title,b.title)),[categories,availableDomains]);
  const quickCategories = useMemo(() => calendarQuickCategories(categories.entries, calendarTasks, categoryByDuty, today,
    (task, childIndex) => canEditScheduledWork(task, userId, manager, childIndex), userId),
  [categories.entries, calendarTasks, categoryByDuty, today, userId, manager]);
  const calendarSection = calendarSections.find(section => section.id === calendarSectionKey)?.title ?? "";
  const showPersonalCategories = calendarSectionKey === personalFilter;
  const categoryKeys = useMemo(() => calendarSections.map(section => section.id), [calendarSections]);
  const personalCategories = useDutyPersonalCategories(dutyPersonalCategoryStorageKey(scope), categoryKeys);
  // Narrowing the calendar must not hide the signed-in user's restore controls.
  const favoriteTasks = useMemo(() => displayTasks.filter(task =>
    isDutyAssignedTo(task, userId) || task.visibility === "team" || task.sharedByStageHelp),
  [displayTasks, userId]);
  const favoriteById = useMemo(() => new Map(favoriteTasks.map(task => [task.id, task])), [favoriteTasks]);
  const favoriteTitles = useMemo(() => favoriteTitleIndex(favoriteTasks), [favoriteTasks]);
  const favoriteTitle = (source: string, input?: string) => favoriteCopyTitle(favoriteTitles, source, input);
  const favoriteSources = useMemo(() => calendarQuickCategories(categories.entries, favoriteTasks, categoryByDuty, today,
    (task, childIndex) => canEditScheduledWork(task, userId, manager, childIndex), userId, snapshot?.actorName),
  [categories.entries, favoriteTasks, categoryByDuty, today, userId, manager, snapshot?.actorName]);
  const favoriteTrash = useFavoriteRailTrash(scope, favoriteSources);
  const canonicalSectionKeys = useMemo(() => new Map(calendarSections.map(section => [workflowSectionKey(section.title), section.id])), [calendarSections]);
  const boardDefaultsByActor = useMemo(() => new Map(defaults?.overrides.map(entry => [entry.actorId + ":" + boardQuickId(entry), entry])), [defaults]);
  const { hasDefault, selected, includeOther, includeBoardTemplates } = personalCategories;
  const { filteredCalendarTask, favoriteCategories } = useMemo(() => {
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
      if (showPersonalCategories) return !hasDefault ||
        (key ? selected.includes(key) : includeOther);
      return !calendarSection || key === calendarSectionKey;
    }
    const filteredCalendarTask = calendarSection || showPersonalCategories ? (task: SharedDuty, childIndex?: number) =>
      (!showPersonalCategories || isDutyAssignedTo(task, userId)) && matchCategory(officialCategory(task, childIndex)) : undefined;
    const favoriteCategories = calendarFavoriteGroups(favoriteSources, today, task => {
      const source = task.parentId && favoriteById.get(task.parentId);
      return matchCategory(source ? officialCategory(source, task.childIndex)
        : boardByKey.get(task.id)?.domainKey ?? canonicalSectionKeys.get(workflowSectionKey(task.category)));
    }, includeBoardTemplates);
    return { filteredCalendarTask, favoriteCategories };
  }, [boardDefaultsByActor, templates, canonicalSectionKeys, categoryByDuty, showPersonalCategories, hasDefault,
    selected, includeOther, calendarSection, calendarSectionKey, userId, favoriteSources, today, favoriteById, boardByKey, includeBoardTemplates]);
  const calendarTasksById = useMemo(() => new Map(calendarTasks.map(task => [task.id, task])), [calendarTasks]);
  const repeatingCategories = useMemo(() => {
    const completed: CalendarQuickTask[] = [];
    const shortcuts: CalendarQuickTask[] = [];
    const groups = quickCategories.flatMap(group => {
      const tasks = group.tasks.filter(task => {
        if (!task.recurring) {
          const key = completedRepeatKey(task, calendarTasksById);
          if (key && completedShortcuts.ids.has(key)) shortcuts.push({ ...task, recurring: true });
          return false;
        }
        if (task.own && task.completed) { completed.push(task); return false; }
        return task.id === task.boardKey && !!task.assigned || task.kind === "existing" && !!task.own && !!task.canPlace;
      });
      return tasks.length ? [{ ...group, tasks }] : [];
    });
    if (shortcuts.length) groups.push({ key:"completed-shortcuts", category:completedShortcuts.temporary
      ? "완료 업무 바로가기 · 현재 창" : "완료 업무 바로가기 · 이 브라우저", tasks:shortcuts, recentCount:0, lastUsedOn:null });
    if (completed.length) groups.push({ key:"completed-repeats", category:"완료한 반복 업무", tasks:completed, recentCount:0, lastUsedOn:null });
    return groups;
  }, [quickCategories, calendarTasksById, completedShortcuts.ids, completedShortcuts.temporary]);
  const repeatTrash = useDutyRailTrash(scope, "recurring", repeatingCategories);
  const inlineTask = inlineWorkflow && snapshot?.tasks.find(task => task.id === inlineWorkflow.taskId);
  const inlineCaseId = inlineWorkflow?.caseId ?? (inlineTask ? workflows.get(inlineTask.id)?.id : undefined);
  const calendarDetailTask = (id: string) => calendarTasksById.get(id) ?? favoriteById.get(id) ?? sharedCalendarTasks.find(task => task.id === id);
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
  const favoriteDetail = calendarDrawer?.favorite;
  const previousDuties = useMemo(() => drawerTask && !drawerCaseId && drawerChild===undefined
    ? previousDutyChoices(drawerTask,userId,workflowCases) : [], [drawerTask,drawerCaseId,drawerChild,userId,workflowCases]);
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
    ...categories.procedures.map(procedure => procedure.section), ...boardDomains.map(domain => domain.title), "기타", "미지정",
  ])].filter(section=>categories.allows(section)).sort(categories.compareSection), [categories, boardDomains]);
  const relatedCases = useMemo(() => relatedWorkflowCases(workflowCases, inlineSection, inlineCaseId), [workflowCases, inlineSection, inlineCaseId]);
  const drawerRelatedCases = useMemo(() => relatedWorkflowCases(workflowCases, drawerProcedureSection, drawerCaseId),
    [workflowCases, drawerProcedureSection, drawerCaseId]);
  const staff = manager ? snapshot?.assignees.find(a => a.id === (draft.assigneeId || userId)) : null;
  const team = manager ? staff?.team : snapshot?.actorTeam;
  const draftVisibility = draft.shared && team ? "team" : "private";
  const draftShape = dutyCalendarInterval({ dueOn: draft.dueOn || null, calendar: draft.calendar, visibility: draftVisibility })?.shape
    ?? (draft.calendar.importance === "low" ? "dot" : "bar");
  // Keep manual plans in the draft until the band is selected again.
  const pausedPlan = !draft.copyRevision && draftShape === "dot" && plannedWorkflow && plannedWorkflow.mode !== "template";
  const workflowDraft = pausedPlan ? null : plannedWorkflow;
  const stageActions = draftShape === "bar" ? workflowDraft?.stageActions ?? [] : [];
  // A copied timeline is retained even when its calendar display is a dot.
  // Keep local files outside the workflow command and follow stable keys as rows move.
  const favoriteUploads = draft.favoriteUploads ?? [];
  const missingFavoriteTarget = favoriteUploads.some(upload => !favoriteDotTarget(workflowDraft, upload));
  const privateUpload = draftVisibility==="private" && (!staff || staff.id===userId) && !draft.coAssigneeIds.length &&
    !draft.stageChoice && !workflowDraft?.dotPlans?.some(plan=>plan.assigneeId) && !stageActions.some(row=>row.kind==="ask");
  const latestRequests=stageActions.filter((row):row is Extract<StageAction,{kind:"ask"}>=>row.kind==="ask");
  const activeProcedure = workflowDraft?.mode === "template"
    ? categories.procedures.find(procedure => procedure.id === workflowDraft.templateId && procedure.revision === workflowDraft.templateRevision)
    : undefined;
  const invalidDotPlan = workflowDraft?.dotPlans?.find(plan => Boolean(plan.assigneeId && (!plan.note.trim() || plan.assigneeId === userId ||
    plan.assigneeId === draft.assigneeId || !snapshot?.assignees.some(person => person.id === plan.assigneeId))));
  const period = { startOn: draft.calendar.startOn, dueOn: draft.dueOn || null };
  const periodProblem = invalidDotPeriod(workflowDraft?.dotPlans, period);
  const workflowReady = !workflowDraft || !periodProblem && Number.isInteger(workflowDraft.year) && workflowDraft.year >= 1900 && workflowDraft.year <= 2200
    && workflowDraft.steps.length > 0 && workflowDraft.steps.length <= workflowStepLimit
    && !invalidDotPlan && workflowDraft.steps.every(step => step.title.trim() && validWorkflowStepPlan(step, false))
    && (workflowDraft.mode === "template" ? !!activeProcedure : workflowDraft.mode === "new" || !!workflowDraft.sourceCaseId);
  const enteredTitle = dutyEntryTitle(draft);
  const entryTitle = draft.favoriteOriginal ? favoriteTitle(draft.favoriteOriginal, enteredTitle) : enteredTitle;
  const hasFallbackTitle = !!entryTitle && !draft.checklist[0]?.title.trim();
  const entrySection = draft.section || activeProcedure?.section || "";
  const personalEntry = formOpen && !teamOnly && (!manager || staff?.id === userId) &&
    !draft.shared && !draft.coAssigneeIds.length && !draft.repeatSource;
  const examples = useMemo(() => personalEntry
    ? appearanceHistory(quickCategories,calendarTasksById,userId,favoriteTrash.ids,today) : [],
    [personalEntry,quickCategories,calendarTasksById,userId,favoriteTrash.ids,today]);
  const recommendation = useMemo(() => recommendAppearance(examples,entryTitle,entrySection), [examples,entryTitle,entrySection]);
  const changeShape = (shape: CalendarShape) =>
    setDraft(current => ({ ...current, calendar:calendarForShape(current.calendar,shape) }));
  const multiDay = draft.calendar.startOn && draft.dueOn && draft.calendar.startOn !== draft.dueOn;
  const appearanceHint = recommendation && !(recommendation.shape === "dot" && (plannedWorkflow || multiDay)) &&
    <AppearanceSuggestion value={draftShape} suggestion={recommendation} apply={changeShape} />;
  const selectionUnavailable = !categories.allows(entrySection) ||
    !!draft.boardSource && (!categories.byKey.has(boardQuickId(draft.boardSource)) ||
      draft.checklist.some(child => child.boardItemId && !categories.byKey.has(
        boardQuickId({taskId:draft.boardSource!.taskId,itemId:child.boardItemId})))) ||
    !!draft.mapMiddleId && !proceduresLoading && !categories.procedures.some(p=>p.id===draft.mapMiddleId) ||
    workflowDraft?.mode === "template" && !proceduresLoading && !categories.procedures.some(p=>p.id===workflowDraft.templateId);
  const categoryFileContext = !selectionUnavailable && entrySection && draft.middleTitle ? {
    section: entrySection, middleTitle: draft.middleTitle, boardTaskId: draft.boardSource?.taskId ?? procedures.find(row => row.id === draft.mapMiddleId)?.boardTaskId ?? null,
  } : null;
  const copySource = draft.copyFrom ? favoriteById.get(draft.copyFrom) : undefined;
  const copyCase = copySource ? workflows.get(copySource.id) : undefined;
  const fileContext = draft.referenceCaseId ? { caseId: draft.referenceCaseId, originalsOnly: true as const } : draft.stageChoice?.stepKey
    ? { caseId: draft.stageChoice.caseId, stepKey: draft.stageChoice.stepKey }
    : copyCase ? { caseId: copyCase.id, originalsOnly: true as const } : categoryFileContext;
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
  const entrySections = !selectionUnavailable && entrySection && !categories.names.includes(entrySection) ? [...categories.names,entrySection] : categories.names;
  const middleOptions = categories.parents.filter(item=>item.structure.section===entrySection);
  const selectedMiddle = draft.templateId ? categories.byKey.get(boardQuickId({ taskId: draft.templateId, itemId: null })) : undefined;
  const mapMiddleOptions = categories.procedures.filter(row => row.middleTitle && row.section === entrySection && !row.boardTaskId)
    .sort((a,b)=>categories.compare("map:"+a.id,"map:"+b.id));
  const entryMiddleValue = draft.templateId || (draft.mapMiddleId ? "map:" + draft.mapMiddleId : draft.middleTitle ? "current" : "");
  const entryDomainKey = selectedMiddle?.domainKey;
  const entryProcedures = categories.procedures.filter(item => item.middleTitle
    ? item.id === workflowDraft?.templateId || item.id === draft.mapMiddleId ||
      !!draft.templateId && item.boardTaskId === draft.templateId
    : !draft.section || item.section === draft.section || entryDomainKey !== undefined && item.domainKey === entryDomainKey);
  // Start the authoritative read as soon as a save is acknowledged, without
  // waiting for a render of the entire grid. A late response cannot undo it.
  const listGeneration = useRef(0);
  const loadDuties = useCallback(() => {
    const generation = ++listGeneration.current;
    setLoading(true);
    setReadError("");
    void api.list(view).then(data => {
      if (generation !== listGeneration.current) return;
      if (view === "institution" && !data.canManage) {
        throw new SharedDutyError("access", "기관 업무를 확인하려면 관리자 권한이 필요합니다.");
      }
      setSnapshot(previous => retainCalendarData(previous, data));
      const interrupted = interruptedToday.current;
      if (interrupted && typeof interrupted !== "string" && active()) {
        interruptedToday.current = null;
        const command = interrupted.command;
        if (command.op === "reopen") {
          const task = data.tasks.find(item => item.id === command.id);
          if (task && task.revision && task.revision > command.expectedRevision &&
              !completionRecordAt(task, command.childIndex ?? undefined)) {
            interrupted.release();
            setAttempt(null);
            setFeedback("완료 취소를 확인했습니다.");
          } else setWriteError("완료 취소 결과를 확인해 주세요.");
        } else if (command.op === "complete" || command.op === "completeSubtask" || command.op === "setOccurrenceDone") {
          const task = data.tasks.find(item => item.id === command.id);
          if (task && (command.op === "setOccurrenceDone" ? task.completedOccurrences && (command.checkIndex === undefined
            ? !!task.completedOccurrences[command.date] : !!task.occurrenceChecks?.[command.date]?.[command.checkIndex]) === command.done
            : completionRecordAt(task, command.op === "complete" ? undefined : command.childIndex))) {
            interrupted.release();
            setAttempt(null);
            setFeedback(command.op === "setOccurrenceDone" ? `${command.date} ‘${interrupted.title}’ 처리 결과를 확인했습니다.`
              : `‘${interrupted.title}’ 업무 완료를 확인했습니다.`);
          } else {
            setWriteError("완료 여부를 확인할 수 없습니다. 같은 요청으로 다시 확인해 주세요.");
          }
        }
      }
    }).catch(error => {
      if (generation !== listGeneration.current) return;
      setSnapshot(null);
      setReadError(error instanceof Error ? error.message : "업무를 불러오지 못했습니다. 다시 조회해 주세요.");
    }).finally(() => {
      if (generation === listGeneration.current) setLoading(false);
    });
  }, [api, view, active]);
  useEffect(() => {
    loadDuties();
    return () => { listGeneration.current++; };
  }, [loadDuties, revision]);
  const refreshWorkflows = useCallback(() => setWorkflowRevision(n => n + 1), []);
  useEffect(() => {
    window.addEventListener(materialUploaded, refreshWorkflows);
    return () => window.removeEventListener(materialUploaded, refreshWorkflows);
  }, [refreshWorkflows]);
  useEffect(() => {
    if (workflowRevision || progressRevision) window.dispatchEvent(new Event(materialChange));
  }, [workflowRevision, progressRevision]);
  const calendarSaved = useCallback(() => { notifyCalendarSaved({ projectId, userId }); refreshWorkflows(); },
    [projectId, userId, refreshWorkflows]);
  // Calendar saves do not invalidate notes, templates, files or lookup tables.
  // A plan can change the parent assignee's personal completion as well.
  const refreshSaved = useCallback((kind: "duty" | "plan", linked = true) => {
    if (!active()) return;
    if (showingCalendar && !inlineWorkflow) loadDuties();
    else { setLoading(true); setRevision(n => n + 1); }
    if (kind === "plan") setProgressRevision(n => n + 1);
    if (!todayWindow && linked && (workflows.size || workflowLoading || workflowError)) {
      setCaseRevision(n => n + 1);
    }
  }, [active, todayWindow, workflows, workflowLoading, workflowError, showingCalendar, inlineWorkflow, loadDuties]);
  const planSaved = useCallback(() => {
    if (!active()) return;
    notifyCalendarSaved({projectId, userId}, "plan");
    refreshSaved("plan");
  }, [active, projectId, userId, refreshSaved]);
  const workflowChanged = useCallback((change?: "timeline" | "plan") => {
    if (change === "plan") { planSaved(); return; }
    if (change === "timeline") setRevision(n => n + 1);
    calendarSaved();
  }, [calendarSaved, planSaved]);
  function drawerChanged(change?: "timeline" | "plan", progress?: import("./staff-workflow-model").WorkflowDetails) {
    if (!active()) return;
    if (change === "plan") { planSaved(); return; }
    if (change !== "timeline") { refreshWorkflows(); return; }
    const work = progress?.case;
    const previous = work && workflows.get(work.dutyId);
    const task = work && snapshot?.tasks.find(item => item.id === work.dutyId);
    // Never infer a co-assignee's personal completion from a stage. Re-read
    // externally changed assignments, recurring work and concurrent revisions.
    if (!progress || !work || !task || !previous || loading || workflowLoading ||
        previous.id !== work.id || previous.revision + 1 !== work.revision ||
        task.assigneeId !== userId || work.assigneeId !== userId || task.calendar?.recurring ||
        work.title !== task.title || work.dueOn !== task.dueOn || work.status !== previous.status ||
        progress.workCompletedAt !== task.completedAt || progress.canManage !== snapshot?.canManage) {
      workflowChanged(change);
      return;
    }
    const { steps, outcome, ...summary } = work;
    setWorkflowCases(rows => rows.some(row => row.id === summary.id && row.revision === previous.revision)
      ? [summary, ...rows.filter(row => row.id !== summary.id)] : rows);
    setProgressRevision(n => n + 1);
    notifyCalendarSaved({ projectId, userId });
  }
  const cooperationSaved = useCallback(() => {
    setDetailRevision(n => n + 1);
    workflowChanged("timeline");
  }, [workflowChanged]);
  const refreshDuties = useCallback((includeWorkflows = true) => {
    if (!active()) return;
    setLoading(true);
    setRevision(n => n + 1);
    setDetailRevision(n => n + 1);
    if (includeWorkflows) refreshWorkflows();
  }, [active, refreshWorkflows]);
  const refreshOtherWindow = useCallback(() => {
    if (!active()) return;
    setReferenceRevision(n => n + 1);
    refreshDuties();
  }, [active, refreshDuties]);
  const receiveCalendarChange = useCallback((kind: CalendarChange) => {
    if (kind === "all") { refreshOtherWindow(); return; }
    refreshSaved(kind);
    if (kind === "plan") setRemotePlanRevision(n => n + 1);
    if (calendarDrawer || inlineWorkflow) setDetailRevision(n => n + 1);
  }, [refreshOtherWindow, refreshSaved, calendarDrawer, inlineWorkflow]);
  const openDuty = drawerTask ?? inlineTask;
  const accessCheck = useRef(0);
  useLayoutEffect(() => () => { accessCheck.current++; }, [openDuty, api, view]);
  // A rejected late write can refresh the list before Realtime arrives.
  // Drop the hidden dialog state too, so the calendar tabs stay usable.
  useLayoutEffect(() => {
    const id = calendarDrawer?.taskId ?? inlineWorkflow?.taskId;
    if (!id || loading || !snapshot || snapshot.tasks.some(task => task.id === id)) return;
    if (calendarDrawer) dismissCalendarTask();
    if (inlineWorkflow) closeInlineWorkflow();
    setShareTarget(undefined);
  }, [calendarDrawer, inlineWorkflow, loading, snapshot]);
  const checkOpenDuty = useCallback(async () => {
    if (!openDuty || !active()) return;
    const seq = ++accessCheck.current;
    const generation = listGeneration.current;
    let data: SharedDutyList | null;
    try { data = await api.list(view); }
    catch (error) {
      // A transient error cannot establish a withdrawal. The normal refresh
      // is still queued, and each write or download checks live permissions.
      if (!(error instanceof SharedDutyError) || error.code !== "access") return;
      data = null;
    }
    if (!active() || seq !== accessCheck.current || generation !== listGeneration.current) return;
    const current = data?.tasks.find(task => task.id === openDuty.id);
    // Leave unrelated data and local drafts alone. A former co-assignee may
    // still have team access, but the previous assignment is no longer valid.
    if (current && (view !== "institution" || data?.canManage) &&
        (openDuty.assigneeId !== userId || current.assigneeId === userId) &&
        (!isDutyAssignedTo(openDuty, userId) || isDutyAssignedTo(current, userId))) return;
    if (calendarDrawer) closeCalendarTask();
    if (inlineWorkflow) closeInlineWorkflow();
    setShareTarget(undefined);
    setSnapshot(view === "institution" && !data?.canManage ? null : data);
    setFeedback("업무가 삭제되었거나 담당·열람 권한이 변경되어 상세 화면을 닫았습니다.");
  }, [openDuty, active, api, view, userId, calendarDrawer, inlineWorkflow]);
  const refresh = () => { refreshOtherWindow(); onRefreshDefaults?.(); if (showingCalendar) institutionCalendar.refresh(); };
  const archivePending = useCallback((pending: boolean) => {
    archiveWriting.current = pending;
    setArchiveBusy(pending);
    onPendingChange?.(pending || writing.current);
  }, [onPendingChange]);

  useEffect(() => {
    if(todayWindow)return;
    let current = true;
    setProceduresLoading(true);
    setProceduresError("");
    void proceduresApi.list().then(data => {
      if (current && active()) setProcedures(previous => retainCalendarData(previous, data));
    }).catch(error => {
      if (!current) return;
      setProcedures([]);
      setProceduresError(error instanceof Error ? error.message : "업무분장표 절차를 다시 불러와 주세요.");
    }).finally(() => { if (current) setProceduresLoading(false); });
    return () => { current = false; };
  }, [proceduresApi, procedureReloadToken, referenceRevision, todayWindow]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => onPendingChange?.(false), [onPendingChange]);
  useEffect(() => {
    function restoreToday() {
      if (!mounted.current || !active()) return;
      const interrupted = interruptedToday.current;
      if (!interrupted) {
        if (todayWindow && !writing.current && !archiveWriting.current) refreshOtherWindow();
        return;
      }
      // A reply received while permissions were suspended cannot be trusted.
      // Re-read the account's tasks without submitting the completion again.
      setSaving(false);
      archivePending(false);
      if (typeof interrupted === "string") {
        interruptedToday.current = null;
        if (interrupted === "preparing") setWriteError("업무를 다시 선택해 완료해 주세요.");
      }
      refreshOtherWindow();
      refreshCollaborationInbox();
      notifyCalendarSaved({ projectId, userId });
    }
    window.addEventListener(calendarDrawerAccessRestored, restoreToday);
    return () => window.removeEventListener(calendarDrawerAccessRestored, restoreToday);
  }, [active, archivePending, projectId, userId, refreshOtherWindow, todayWindow]);
  useEffect(() => {
    setRecentColorState({ key: colorHistoryKey, colors: loadRecentColors(colorHistoryKey) });
  }, [colorHistoryKey]);
  useEffect(() => {
    if(todayWindow){setWorkflowLoading(false);return;}
    let current = true;
    setWorkflowLoading(true);
    setWorkflowError("");
    void workflowApi.list().then(cases => {
      if (!current || !active()) return;
      setWorkflowCases(previous => retainCalendarData(previous, cases));
      if (awaitingAttachmentList.current) {
        awaitingAttachmentList.current = false;
        refreshDuties();
      }
    }).catch(error => {
      if (!current) return;
      awaitingAttachmentList.current = false;
      setWorkflowCases([]);
      setWorkflowError(error instanceof Error ? error.message : "보관함을 다시 불러와 주세요.");
    }).finally(() => { if (current) setWorkflowLoading(false); });
    return () => { current = false; };
  }, [workflowApi, workflowRevision, caseRevision, todayWindow, refreshDuties]);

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
    afterRoadmapSave.current = null;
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
    setTodayWrite(!!submission.fromToday);
    writing.current = true;
    onPendingChange?.(true);
    setSaving(true);
    setWriteError("");
    setFeedback("");
    let request = previous;
    let submitted = false;
    try {
      if (!request && submission.stageQueue?.length) {
        const target = submission.command;
        if (submission.stageQueue.some(row => row.kind === "upload" &&
            (!("steps" in target) || target.op!=="create" || target.mode!=="new" || target.sourceCaseId || !favoriteDotTarget(target, row) ||
              target.task.assigneeId!==userId || target.task.visibility!=="private" || target.task.coAssigneeIds?.length ||
              target.task.linkToStage || target.task.boardSource || target.dotPlans?.some(plan=>plan.assigneeId) ||
              submission.stageQueue?.some(action=>action.kind==="ask")))) {
          setWriteError("새 자료를 등록할 점 업무가 바뀌었습니다. 자료를 다시 확인해 주세요.");
          return false;
        }
        try { await verifyStageActions(received,submission.stageQueue); }
        catch (error) {
          if (mounted.current && active()) {
            setWriteError(error instanceof Error ? error.message : "선택한 자료의 권한을 확인해 주세요.");
            if(submission.command.op!=="attach" && !submission.quickAction) setRegistrationRequested({key:"stages"});
          }
          return false;
        }
      }
      request ??= { ...submission, ...await (isWorkflowSubmission(submission.command)
        ? reserveStaffWorkflowRequest(scope, submission.command) : reserveSharedDutyRequest(scope, submission.command)) };
      if (!mounted.current || !active()) return false;
      setAttempt(request);
      const command = request.command;
      submitted = true;
      const receipt: NonNullable<Attempt["receipt"]> = request.receipt ?? (isWorkflowSubmission(command)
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
        if (!request.quickAction) {
          if (afterRoadmapSave.current) {
            if (task.assigneeId === userId) { setRange("mine"); setSelectedAssignee(""); }
            afterRoadmapSave.current();
          }
          dismissForm();
        }
        if (request.quickAction === "repeat") finishRepeat("task:" + receipt.id);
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
        if (request.copyFrom && request.copyFrom !== receipt.id && task.assigneeId === userId) {
          setCopiedDuty({ id: receipt.id, sourceId: request.copyFrom, title: request.title, date: task.dueOn ?? today, actorId: userId, projectId, hasTimeline: !!createdWorkflow });
        }
        if ((request.quickAction === "copy" || request.copyFrom && task.assigneeId === userId) && (teamOnly || ownSharedOnly || assigneeFilter)) {
          setSelectedAssignee("");
          setRange("mine");
        }
        setFeedback(request.quickAction === "copy"
          ? `‘${request.title}’ 업무를 ${task.dueOn} 내 업무로 복사했습니다. 원본은 그대로 유지됩니다.`
          : request.quickAction === "date"
          ? `‘${request.title}’ 업무를 ${task.dueOn}에 추가했습니다.`
          : `‘${request.title}’ 업무를 ${task.assigneeId === userId ? "등록" : "배정"}했습니다.` +
            ("task" in command ? " 업무 보관함 · " + command.steps.length + "단계 · 점 업무 " +
              command.steps.reduce((sum,step)=>sum+(step.subtasks?.length ?? 0),0) + "개" : " 담당자 업무 목록") +
            (task.structure?.checklist.length ? " · 체크 " + task.structure.checklist.length + "개" : "") + preferenceWarning +
            (stageActions.length ? " 단계 자료 "+(stageActions.length-latestRequests.length)+"건 반영 · 최신본 요청 "+latestRequests.length+"건 전송" : ""));
      } else if (command.op === "attach" && createdWorkflow) {
        if (!command.calendarReuse && createdWorkflow.canUndoAttach && createdWorkflow.revision)
          recentAttach.remember({ id: createdWorkflow.id, revision: createdWorkflow.revision, requestId: request.id });
        if (command.calendarReuse) setFeedback("이전 단계와 점 업무를 가져왔습니다. 기존 업무와 일정은 유지했습니다.");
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
      else if (command.op === "setSchedule") {
        if (typeof request.quickAction === "object") {
          finishRepeat(request.quickAction.repeatId);
          setFeedback(`‘${request.title}’을 반복 업무로 지정했습니다.`);
        } else setFeedback(`‘${request.title}’의 일정을 저장했습니다.`);
      }
      else if (request.fromToday && !previous && (command.op === "reopen" || command.op === "setOccurrenceDone" && !command.done)) setFeedback("");
      else if (command.op === "setOccurrenceDone") setFeedback(command.checkIndex !== undefined
        ? `${command.date} ‘${request.title}’ ${command.done ? "체크했습니다." : "체크를 해제했습니다."}` :
        `${command.date} ‘${request.title}’ ${command.done ? "회차를 완료했습니다." : "회차의 완료를 취소했습니다."}`);
      else if (command.op === "setDatePresence") setFeedback(
        command.visible ? `‘${request.title}’ 업무를 ${command.date}에 추가했습니다.`
          : `‘${request.title}’ 업무의 ${command.date} 캘린더 표시를 숨겼습니다.`);
      else if (command.op === "reopen") setFeedback(`‘${request.title}’ 업무를 진행 중으로 되돌렸습니다.`);
      else if (command.op === "delete") {
        // Only clear shortcuts after the server accepted this exact deletion.
        // A restored duty must not stay hidden in either temporary bin.
        for (const bin of [favoriteTrash, repeatTrash]) {
          for (const item of bin.entries) {
            if (item.parentId === command.id && (command.childIndex === null || command.childIndex === item.childIndex))
              bin.update(item.id, false);
          }
        }
        setFeedback(snapshot?.trashAvailable ? `‘${request.title}’ 업무를 휴지통으로 이동했습니다.` : `‘${request.title}’ 업무를 삭제했습니다.`);
        if (command.childIndex === null) refreshCollaborationInbox();
      }
      else if (command.op === "addSubtask") setFeedback(`‘${request.title}’에 체크 항목을 추가했습니다.`);
      else if (!request.fromToday || previous) setFeedback(`‘${request.title}’ 업무를 완료했습니다.`);
      const dutyChange = command.op === "complete" || command.op === "completeSubtask" || command.op === "reopen" ||
        command.op === "setOccurrenceDone" || command.op === "setSchedule" ||
        (command.op === "editDetails" && command.dueOn !== undefined && !request.files?.length &&
          Object.keys(command).every(key => ["op","id","childIndex","expectedRevision","dueOn"].includes(key)));
      if (dutyChange) {
        notifyCalendarSaved(scope, "duty");
        refreshSaved("duty", workflowLoading || !!workflowError || workflows.has(command.id));
        // Dates come from the fresh task. Only changes to workflow completion
        // or the schedule of a recurring case need to reload its open detail.
        if (calendarDrawer && (command.op !== "setSchedule" || command.schedule.recurring ||
          recurringDutyIds.has(command.id))) setDetailRevision(n => n + 1);
      } else {
        notifyCalendarSaved(scope);
        const standaloneDisplay = (command.op === "setCalendar" || command.op === "setDatePresence") &&
          !workflowLoading && !workflowError && !workflows.has(command.id);
        refreshDuties(!standaloneDisplay);
      }
      if (!request.fromToday && command.op !== "attach" && !request.quickAction && !calendarRegistration && !calendarDrawer && display !== "category") {
        requestAnimationFrame(() => result.current?.focus({ preventScroll: true }));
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
      } else if (mounted.current && submission.fromToday) {
        interruptedToday.current = submitted && request ? request : "preparing";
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
    if (!snapshot || blocked || readingCopy || readingAttachment || selectingFiles?.scope === fileScope || !registrationCanSave) return;
    if (stageNeedsReview || (draft.stageChoice && !draft.stageChoice.stepKey)) {
      setRegistrationRequested({key: draftShape === "dot" ? "parent" : "stages"});
      setWriteError("상위 업무에 연결할 진행 단계를 선택해 주세요.");
      return;
    }
    const title = entryTitle;
    const entry = registrationEntry;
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
    if (reviewAudience && !confirmed) { setConfirmRequests(true); return; }
    setConfirmRequests(false);
    let command:WorkflowCreate|typeof task=task;
    if(workflowDraft){
      const {stageActions:localActions,...plan}=workflowDraft;
      command={...plan,task,op:"create",steps:plan.steps.map(step=>({...step,title:step.title.trim()}))};
    }
    if (draft.copyRevision && draft.copyFrom && "task" in command && command.mode === "new" && !command.sourceCaseId) {
      if (task.assigneeId !== userId || task.visibility !== "private" || task.coAssigneeIds?.length ||
          task.linkToStage || task.boardSource || latestRequests.length) {
        setWriteError("단계 자료가 있는 사본은 먼저 내 업무로 저장하세요. 공유·협조와 업무 연결은 저장 후 설정할 수 있습니다.");
        return;
      }
      const problem = copyDateError(command.dotPlans,draft.calendar.startOn,task.dueOn);
      if (problem) { setWriteError(problem); return; }
      command = copyCommand(command,draft.copyDutyRevision,draft.copyMaterials);
      command.calendarCopy = { sourceId:draft.copyFrom, revision:draft.copyRevision };
    }
    const stageQueue=[...queueFavoriteUploads(favoriteUploads),...stageActions.filter(row=>row.kind!=="ask"),...latestRequests];
    void send({ title, command, copyFrom: draft.copyFrom, ...(registrationFiles.length ? {files:registrationFiles} : {}), ...(stageQueue.length?{stageQueue}:{}) });
  }

  async function recordDay(task: SharedDuty, date: string, done: boolean, checkIndex?: number, fromToday = false, history = false) {
    if (blocked || !opsDate(date) || task.completedAt || task.assigneeId !== userId || !task.completedOccurrences ||
        !task.calendar?.repeat || fromToday && seoulToday() !== date && !(history && !done)) return false;
    const items = task.structure?.checklist;
    const dayDone = !!task.completedOccurrences[date];
    const checks = task.occurrenceChecks?.[date];
    if (checkIndex === undefined ? dayDone === done || done && items?.some((_,i)=>!checks?.[i])
      : dayDone || !task.occurrenceChecks || !items?.[checkIndex] || !!checks?.[checkIndex] === done) return false;
    return send({ fromToday, title: checkIndex === undefined ? task.title : items![checkIndex].title, quickAction:"date", command: {
      op:"setOccurrenceDone", id:task.id, date, done, expectedRevision:task.revision ?? 1,
      ...(checkIndex === undefined ? {} : {checkIndex}),
    }});
  }

  async function complete(task: SharedDuty, childIndex?: number, fromToday = false) {
    if (blocked || task.completedAt || task.assigneeId !== userId || task.occurrenceChecks && task.structure?.checklist.length) return false;
    if (childIndex !== undefined) {
      const child = task.structure?.checklist[childIndex];
      if (!child || task.completedSubtasks?.some(entry => entry.index === childIndex)) return false;
      return send({ fromToday, title: child.title, command: { op: "completeSubtask", id: task.id, childIndex, expectedRevision: task.revision ?? 1 } });
    }
    if (pendingChildren(task)) return false;
    return send({ fromToday, title: task.title, command: { op: "complete", id: task.id } });
  }

  async function reopen(task: SharedDuty, childIndex?: number, fromToday = false) {
    const completedAt = completionRecordAt(task, childIndex);
    if (blocked || task.assigneeId !== userId || !completedAt) return false;
    const title = childIndex === undefined ? task.title : task.structure?.checklist[childIndex]?.title;
    if (!title) return false;
    return send({ title, fromToday, command: { op: "reopen", id: task.id, childIndex: childIndex ?? null,
      expectedRevision: task.revision ?? 1, expectedCompletedAt: completedAt } });
  }

  const canEditTask = useCallback((task: SharedDuty, childIndex?: number) =>
    canEditScheduledWork(task, userId, manager, childIndex), [userId, manager]);

  function canDeleteTask(task:SharedDuty, childIndex?:number) {
    return childIndex===undefined ? (task.assigneeId===userId || manager) : canEditTask(task,childIndex);
  }
  function canEditDetails(task: SharedDuty, childIndex?: number) {
    return (task.assigneeId === userId || manager) &&
      (childIndex === undefined || !!task.structure?.checklist[childIndex]);
  }

  function shareTeamFor(task: SharedDuty, assigneeId=task.assigneeId) {
    return assigneeId === userId ? snapshot?.actorTeam : snapshot?.assignees.find(staff => staff.id === assigneeId)?.team;
  }

  function calendarEdit(task: SharedDuty, calendar: SharedDutyCalendarSettings) {
    // Older clients omit rules during appearance edits. Signal an intentional removal.
    return calendar.recurring && !calendar.repeatRule && task.calendar?.repeat &&
      (!calendar.repeat || task.calendar.repeatRule) ? { ...calendar, repeatRule: {} } : calendar;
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
      const transferring = values.assigneeId !== undefined && values.assigneeId !== task.assigneeId;
      if (values.assigneeId !== undefined) {
        if ((transferring && !manager) || !values.coAssigneeIds || !values.expectedCoAssigneeIds) {
          setWriteError("담당자를 다시 확인해 주세요.");
          return Promise.resolve(false);
        }
        patch.assigneeId=values.assigneeId;
        patch.coAssigneeIds=values.coAssigneeIds;
        patch.expectedCoAssigneeIds=values.expectedCoAssigneeIds;
        if (values.expectedShareTeam) patch.expectedShareTeam=values.expectedShareTeam;
      }
      if (values.visibility !== undefined && (transferring || values.visibility !== task.visibility)) {
        if (values.visibility === "team" && !shareTeamFor(task,values.assigneeId)) {
          setWriteError("현재 담당자의 소속 팀을 확인해 주세요.");
          return Promise.resolve(false);
        }
        patch.visibility = values.visibility;
      }
    }
    if (!task.completedAt && childIndex === undefined) {
      if (values.metadata) patch.metadata=values.metadata;
      if (values.calendar) patch.calendar=calendarEdit(task,values.calendar);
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
    return send({ title: task.title, command: { op: "setCalendar", id: task.id, calendar:calendarEdit(task,calendar), expectedRevision: task.revision ?? 1 } });
  }

  function saveSchedule(task: SharedDuty, childIndex: number | undefined, schedule: SharedDutyDatePlan, repeatId?: string) {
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
    const ruleProblem=repeatRuleError(schedule.repeat,schedule.repeatRule,schedule.dueOn ?? schedule.startOn);
    if (ruleProblem) { setWriteError(ruleProblem); return Promise.resolve(false); }
    if (current.startOn === schedule.startOn && current.dueOn === schedule.dueOn && current.recurring === schedule.recurring &&
      current.repeat === schedule.repeat && JSON.stringify(current.repeatRule) === JSON.stringify(schedule.repeatRule)) return Promise.resolve(true);
    const title = childIndex === undefined ? task.title : task.structure!.checklist[childIndex].title;
    return send({ title, quickAction: repeatId ? { repeatId } : undefined, command: { op: "setSchedule", id: task.id, childIndex: childIndex ?? null,
      expectedRevision: task.revision ?? 1, schedule } });
  }

  function addChild(task: SharedDuty, input: string, workType: WorkType) {
    if (blocked || !canEditTask(task)) return Promise.resolve(false);
    const title = input.trim();
    if (!title || title.length > structureLimits.title || (task.structure?.checklist.length ?? 0) >= structureLimits.checklist) {
      setWriteError("체크 항목 이름과 추가할 수 있는 개수를 확인해 주세요.");
      return Promise.resolve(false);
    }
    return send({ title: task.title, command: { op: "addSubtask", id: task.id, title, workType, childKind:"dot", expectedRevision: task.revision ?? 1 } });
  }

  function setDutyAddress(panel: DutyDisplay, id: string | null = null, stepKey?: string, mapNode?: string) {
    const url = new URL(window.location.href);
    if (panel === "archive" || panel === "map" || panel === "roadmap") url.searchParams.set("dutyPanel", panel);
    else url.searchParams.delete("dutyPanel");
    if (panel !== "archive" || id !== url.searchParams.get("dutyCase") || stepKey && stepKey !== url.searchParams.get("dutyStep"))
      url.searchParams.delete("dutyDot");
    if (panel === "archive" && id && stepKey) url.searchParams.set("dutyStep", stepKey);
    else if (panel !== "archive" || id !== url.searchParams.get("dutyCase")) url.searchParams.delete("dutyStep");
    if (panel === "archive" && id) url.searchParams.set("dutyCase", id);
    else url.searchParams.delete("dutyCase");
    if (panel === "map" && id) url.searchParams.set("dutyMapFocus", id);
    else url.searchParams.delete("dutyMapFocus");
    if (panel === "map" && mapNode) url.searchParams.set("dutyMapNode", mapNode);
    else url.searchParams.delete("dutyMapNode");
    url.searchParams.delete("dutyMapNodeRevision");
    if (panel !== "map") url.searchParams.delete("dutyMapView");
    const state = window.history.state;
    if (panel !== "roadmap" && state?.roadmapStaff) {
      const { roadmapStaff, ...rest } = state;
      window.history.replaceState(rest, "", url);
    } else window.history.replaceState(state, "", url);
    if (display === "list" && (panel === "archive" || panel === "map")) {
      mobileBackStack.retainDisclosureDestination(completedPanel.current?.closest<HTMLElement>(".duty-ledger") ?? null);
    }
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
    setMapFocus(id);
    setDutyAddress("map", id, undefined, nodeId);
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
    if (!categories.allows(section) || context?.boardTaskId && !categories.byKey.has(boardQuickId({taskId:context.boardTaskId,itemId:null})) ||
        context?.mapProcedureId && !categories.procedures.some(row=>row.id===context.mapProcedureId)) {
      setWriteError("이 분류에는 새 업무를 등록할 수 없습니다. 다른 분류를 선택해 주세요.");
      return;
    }
    const mapProcedure = (context?.mapProcedureId && categories.procedures.find(row => row.id === context.mapProcedureId && row.middleTitle)) ||
      findMapWorkflowProcedure(categories.procedures, { section, middleTitle, boardTaskId: context?.boardTaskId });
    const matchingBoards = categories.entries.filter(choice => choice.source.itemId === null && choice.structure.section === section && choice.title === middleTitle);
    const board = context?.boardTaskId ? categories.byKey.get(boardQuickId({taskId:context.boardTaskId, itemId:null})) :
      context?.boardTaskId === undefined && !mapProcedure && matchingBoards.length === 1 ? matchingBoards[0] : undefined;
    const dueOn = context?.date && opsDate(context.date) ? context.date : "";
    let next: Draft = { ...newDutyDraft(ownerKey, dueOn, context?.kind), assigneeId: userId,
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
  function selectDutyTab(view: "calendar" | "map" | "archive" | "board" | "roadmap") {
    const board = view === "board";
    if (!onBoardChange || archiveBusy || writing.current || attempt || formOpen || calendarDrawer || inlineWorkflow) return;
    if (onBoardChange(board) === false) return;
    if (view !== "board" && display !== view) changeDisplay(view);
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
    initialAction?: CalendarDrawer["initialAction"],
    options: Pick<CalendarDrawer, "initialDate" | "occurrenceOn" | "favorite" | "originalEdit"> = {}) {
    const task = calendarDetailTask(taskId);
    if (blocked || !task || initialAction === "schedule" && !canEditTask(task, childIndex) ||
        initialAction === "delete" && !canDeleteTask(task, childIndex)) return;
    calendarOpener.current = opener;
    setWriteError("");
    setCalendarDrawer({ taskId, childIndex, initialAction, ...options, fromCalendarCell: !!options.occurrenceOn });
  }

  function dismissCalendarTask() {
    restoreCalendarFocus.current = calendarOpener.current;
    calendarOpener.current = null;
    setCalendarDrawer(null);
  }

  function closeCalendarTask() {
    dismissCalendarTask();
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

  function railDeleteAction(item: CalendarQuickTask) {
    if (item.favoriteSource === "shared") return;
    if (item.kind !== "existing" || item.shape !== "bar" || !item.parentId) return;
    const task = calendarDetailTask(item.parentId);
    if (!task || !canDeleteTask(task, item.childIndex)) return;
    return (opener: HTMLButtonElement) => openCalendarTask(task.id, item.childIndex, opener, "delete");
  }

  function railBoardEntry(task: CalendarQuickTask) {
    const existing = task.parentId && calendarTasks.find(item => item.id === task.parentId);
    return task.boardKey && (!existing || existing.assigneeId === userId) ? categories.byKey.get(task.boardKey) : undefined;
  }

  function canEditRailTask(task: CalendarQuickTask) {
    if (task.favoriteSource === "shared") return false;
    const entry = railBoardEntry(task);
    if (entry) return !!defaults && !!onSaveDefault && (manager || !!entry.assigned || !entry.roleId);
    const existing = task.parentId && calendarTasks.find(item => item.id === task.parentId);
    return !!existing && canEditDetails(existing, task.childIndex);
  }

  function editRailTask(task: CalendarQuickTask, opener: HTMLElement) {
    if (blocked || !canEditRailTask(task)) return;
    const entry = railBoardEntry(task);
    if (!entry) {
      if (task.parentId) openCalendarTask(task.parentId, task.childIndex, opener, "edit", { originalEdit: !!task.favoriteSource });
      return;
    }
    openBoardDefault(entry, opener);
  }

  function openBoardDefault(entry: RailBoardTemplate, opener: HTMLElement) {
    if (blocked || !defaults || !onSaveDefault || !categories.byKey.has(boardQuickId(entry.source))) return;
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
    if (!categories.byKey.has(boardQuickId(editor.template.source)) ||
        (values.domainId && !calendarSections.some(item=>item.id===values.domainId))) {
      throw new Error("분류 권한이 바뀌었습니다. 상위 카테고리를 다시 확인해 주세요.");
    }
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
    if (!present) return copyFavorite(task, date);
    const existing = task.parentId && calendarTasks.find(item => item.id === task.parentId);
    if (existing) void setDutyDatePresence(existing, task.childIndex, date, false, task.title);
  }

  function canToggleRailRepeat(task: CalendarQuickTask) {
    if (task.completed) {
      const key = completedRepeatKey(task, calendarTasksById);
      return !!task.recurring && !!key && completedShortcuts.ids.has(key);
    }
    if (task.kind !== "existing" || !task.own || !task.canPlace) return false;
    const board = task.id === task.boardKey && railBoardEntry(task);
    return !board || board.recurring === undefined || !!task.repeat || canEditRailTask(task);
  }

  function toggleRailRepeat(task: CalendarQuickTask) {
    const existing = task.parentId && calendarTasksById.get(task.parentId);
    if (!existing || blocked || !canToggleRailRepeat(task)) return;
    if (task.completed) {
      const key = completedRepeatKey(task, calendarTasksById);
      if (key) completedShortcuts.update(key, false);
      return;
    }
    if (!canEditTask(existing, task.childIndex)) return;
    const plan = dutyDatePlan(existing, task.childIndex);
    const board = task.id === task.boardKey && railBoardEntry(task);
    // A quick placement follows the staff member's own board defaults in the rail.
    if (board && board.recurring !== undefined && !plan.repeat) {
      const { title, domainId, domainLabel, workType, recurring } = boardDefaultsByActor.get(userId + ":" + task.boardKey) ?? {};
      const openedWith = { title, domainId, domainLabel, workType, recurring };
      setWriteError("");
      void saveRailDefault({ ...openedWith, recurring: !task.recurring }, { template: board, openedWith })
        .then(saved => { if (saved && repeatCreate) finishRepeat(task.id); })
        .catch(error => { if (mounted.current && active()) setWriteError(error instanceof Error ? error.message : "반복 설정을 저장하지 못했습니다."); });
      return;
    }
    void saveSchedule(existing, task.childIndex, { ...plan, recurring: !plan.recurring, repeat: undefined, repeatRule:undefined }, repeatCreate ? task.id : undefined);
  }

  function chooseRepeat(task: CalendarQuickTask) {
    if (blocked || !active() || !canCreateForSelf || teamOnly || task.recurring || task.repeat) return;
    if (!task.completed) return toggleRailRepeat(task);
    const key = completedRepeatKey(task, calendarTasksById);
    if (!key || !reusableItem(task)) return;
    completedShortcuts.update(key, true);
    finishRepeat(task.id);
  }

  function finishRepeat(id: string) {
    if (repeatTrash.ids.has(id)) repeatTrash.update(id, false);
    setRepeatReveal({ id });
    closeRepeatCreate();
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

  function submitRecurring(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const title = repeatCreate?.existing?.choice.title ?? repeatCreate?.title.trim();
    if (!repeatCreate || (!repeatCreate.creating && !repeatCreate.existing) || !title || blocked || !canCreateForSelf || teamOnly) return;
    const { shape, date, placement, rule, existing } = repeatCreate;
    const dueOn = placement === "manual" ? null : date;
    if (dueOn !== null && !opsDate(dueOn)) { setWriteError("첫 날짜를 확인해 주세요."); return; }
    const repeat = placement === "manual" || placement === "once" ? undefined : placement;
    const problem=repeatRuleError(repeat,rule,dueOn);
    if (problem) { setWriteError(problem); return; }
    if (existing) {
      const {choice,plan,revision}=existing;
      const source = choice.parentId && calendarTasksById.get(choice.parentId);
      if (!repeat || !source || (source.revision ?? 1) !== revision || !canEditTask(source,choice.childIndex)) {
        setWriteError("업무가 변경되었습니다. 목록에서 다시 선택해 주세요.");
        return;
      }
      void saveSchedule(source, choice.childIndex, { ...plan, recurring:true, repeat, repeatRule:rule,
        dueOn:plan.startOn ? plan.dueOn : dueOn }, choice.id);
      return;
    }
    const defaults = newDutyDraft(ownerKey, dueOn ?? "", shape);
    void send({ title, quickAction: "repeat", command: {
      op: "create", title, assigneeId: userId, dueOn, visibility: "private",
      structure: { section: "미지정", workType: null, checklist: [] },
      ...(defaults.metadata && { metadata: defaults.metadata }),
      calendar: calendarForShape({ ...defaults.calendar, recurring: true,
        ...(repeat ? { repeat, repeatRule:rule } : {}) }, shape),
    } });
  }

  // A filtered-out procedure is not proof that the server will use the default.
  function previewProcedures(task: SharedDuty) {
    const source = task.boardSource;
    if (proceduresLoading || proceduresError || !categories.allows(task.structure?.section || "미지정") ||
        (source && !categories.byKey.has(boardQuickId({ taskId: source.taskId, itemId: null })))) return undefined;
    return categories.procedures;
  }

  function reloadAttachment(receipt: AttachReceipt, refused: boolean) {
    if (!active() || recentAttach.receipt !== receipt) return;
    // An interrupted response may have committed. Follow the current list
    // instead of pinning either drawer to the case from the create response.
    if (refused) recentAttach.forget();
    setCalendarDrawer(current => current?.caseId === receipt.id ? { ...current, caseId: undefined, initialStepKey: undefined } : current);
    setInlineWorkflow(current => current?.caseId === receipt.id ? { ...current, caseId: undefined } : current);
    // Reconcile the summary before asking for details, files or links. Those
    // reads would address a nonexistent case if the undo already committed.
    awaitingAttachmentList.current = true;
    setWorkflowLoading(true);
    setCaseRevision(n => n + 1);
  }

  async function undoAttachment(receipt: AttachReceipt) {
    if (!active() || writing.current || archiveWriting.current || blocked || recentAttach.receipt !== receipt)
      throw new SharedDutyError("invalid", "처리 중인 작업이 있거나 업무가 변경되었습니다. 다시 확인해 주세요.");
    writing.current = true;
    onPendingChange?.(true);
    setSaving(true);
    try {
      await workflowApi.undoAttach(receipt);
      if (!mounted.current || !active()) return;
      recentAttach.forget();
      setWorkflowCases(rows => rows.filter(row => row.id !== receipt.id || row.revision !== receipt.revision));
      setCalendarDrawer(current => current?.caseId === receipt.id ? { ...current, caseId: undefined, initialStepKey: undefined } : current);
      setFeedback("빈 단계를 되돌렸습니다. 업무와 일정은 그대로입니다.");
      notifyCalendarSaved(scope);
      refreshDuties();
    } finally {
      writing.current = false;
      if (mounted.current && active()) {
        setSaving(false);
        onPendingChange?.(archiveWriting.current);
      }
    }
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
    if (pendingChildren(task)) throw new Error("캘린더에서 남은 체크 항목을 먼저 완료해 주세요.");
    if (!await send({ title: task.title, command: { op: "complete", id: dutyId } }, undefined, true)) {
      throw new Error("업무 수행 완료 결과를 확인하지 못했습니다.");
    }
  }
  function startFromCalendar(dueOn: string, shape?: CalendarShape, quickId?: string, opener?: HTMLElement) {
    if (!snapshot || blocked || !opsDate(dueOn)) return;
    const saved = quickId ? categories.byKey.get(quickId) : undefined;
    if (quickId && !saved) return;
    let next: Draft = formOpen ? { ...draft, dueOn } : newDutyDraft(ownerKey, dueOn, shape);
    if (!next.assigneeId) next.assigneeId = userId;
    if (saved) next = fromTemplate(next, saved);
    if (!quickId && calendarSection && !next.section && categories.allows(calendarSection)) next.section = calendarSection;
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
  function reviewJanuaryPlan(plan: JanuaryPlan, guide: JanuaryGuide | undefined, assigneeId: string,
    opener: HTMLButtonElement, onSaved: () => void) {
    if (!snapshot || blocked || tabLocked || !active() ||
      (manager && !snapshot.assignees.some(person => person.id === assigneeId))) return;
    const base = newDutyDraft(ownerKey, januaryWeeks[3].end);
    registrationOpener.current = opener;
    afterRoadmapSave.current = onSaved;
    setDraft({
      ...base, assigneeId: manager ? assigneeId : userId, section: januarySection,
      checklist: [{ key: "first", title: plan.title.trim(), workType: null }],
      calendar: { ...base.calendar, startOn: januaryWeeks[0].start, importance: "high", priority: "normal" },
      metadata: { ...emptyDutyMetadata, ...base.metadata, memo: januaryMemo(plan, guide) },
    });
    setAwaitingProcedure(false);
    setWorkflowDraft(januaryWorkflow(plan));
    setWriteError("");
    setFeedback("");
    setCalendarRegistration(true);
    setFormOpen(true);
  }
  function reusableItem(candidate: CalendarQuickTask): WorkMapRegistrationItem | undefined {
    const source = candidate.parentId && favoriteById.get(candidate.parentId);
    if (!source || !canCreateForSelf) return;
    const index = candidate.childIndex;
    if ((index === undefined ? source.title : source.structure?.checklist[index]?.title) !== candidate.title) return;
    return { id: "duty:" + source.id + (index === undefined ? "" : "/child:" + index),
      dutyId: source.id, title: candidate.title, childIndex: index, presetDutyRevision: source.revision };
  }

  function copyFavorite(candidate: CalendarQuickTask, date: string, outline?:CopyOutline, favorite = false, input?: string, uploads: FavoriteUpload[] = [], options?:FavoriteOptions) {
    if (options?.fresh && (outline || !favorite || candidate.shape!=="bar" || candidate.childIndex!==undefined)) return;
    const scope = options?.scope;
    if (blocked || formOpen || !snapshot || !opsDate(date) || !canCreateForSelf) return;
    const item = reusableItem(candidate);
    const source = item && favoriteById.get(item.dutyId);
    if (candidate.kind === "template" ? !categories.byKey.has(candidate.id) : !source) return;
    const ownership = copyOwner(source,snapshot.actorTeam,manager);
    if (scope && !ownership.allowed.includes(scope)) { setWriteError("주관 팀 권한이 변경되었습니다. 원본을 다시 확인하세요."); return; }
    const task:Extract<SharedDutyCommand,{op:"create"}> = personalCopy(candidate, source, userId, date,scope ?? ownership.scope);
    if (candidate.childIndex === undefined) task.metadata=favoriteMetadata(source,userId,task.calendar?.bandScope ?? "personal",!!outline);
    if (favorite && source) task.title = favoriteTitle(candidate.title, input);
    if (candidate.childIndex === undefined && task.structure) task.structure.checklist = favoriteItems(source,date,options?.checks);
    if (outline && (source?.id !== outline.sourceId || candidate.childIndex !== undefined)) return;
    const problem=copyDateError(outline?.plan.dotPlans,task.calendar?.startOn ?? null,date);
    if (problem) { setWriteError(problem); return; }
    const command: WorkflowCreate | typeof task = outline ? copyCommand({
      ...outline.plan, task,
      op:"create" as const, calendarCopy:{sourceId:outline.sourceId,revision:outline.revision},
    },source?.revision,outline.selectedMaterials) : options?.fresh ? {...options.fresh,op:"create",task} : task;
    void send({ title: task.title, quickAction: "copy", command,
      ...(uploads.length ? {stageQueue: queueFavoriteUploads(uploads)} : {}),
      copyFrom: candidate.childIndex === undefined ? source?.id : undefined });
  }

  function reuseFromCalendar(candidate: CalendarQuickTask, date: string, opener: HTMLButtonElement, customize = false, favorite = false,
    outline?: CopyOutline, input?: string, uploads: FavoriteUpload[] = [], options?:FavoriteOptions) {
    if (options?.fresh && (outline || !favorite || candidate.shape!=="bar" || candidate.childIndex!==undefined)) return;
    const scope = options?.scope;
    if (formOpen || !snapshot || blocked || !opsDate(date) || !canCreateForSelf) return;
    if (outline && (candidate.parentId !== outline.sourceId || candidate.childIndex !== undefined)) return;
    if (customize && !favorite && candidate.recurring && !teamOnly) {
      const template = candidate.kind === "template" && categories.byKey.get(candidate.id);
      const source = candidate.parentId ? calendarTasksById.get(candidate.parentId) : undefined;
      if (!template && (!source || !reusableItem(candidate))) return;
      startFromCalendar(date, candidate.shape, template ? candidate.id : undefined, opener);
      if (template) {
        setDraft(current => ({ ...current, repeatSource: candidate.title,
          calendar: { ...current.calendar, recurring: false, repeat: undefined, repeatRule: undefined } }));
      } else if (source) {
        const plan = dutyDatePlan(source, candidate.childIndex);
        const span = plan.startOn && plan.dueOn ? (Date.parse(plan.dueOn) - Date.parse(plan.startOn)) / 86_400_000 : 0;
        const startOn = candidate.shape === "bar" && plan.startOn && plan.dueOn ? dutyDateAdd(date, -span) : null;
        const bandScope = candidate.childIndex === undefined ? copyOwner(source,snapshot.actorTeam,manager).scope : "personal";
        const workType = candidate.workType ?? null;
        const calendar = source.calendar;
        // Reuse only the author's note for date matching. Stage and DOT materials
        // are placed by the same private workflow-copy transaction as favorites.
        const original = {title:candidate.title, memo:candidate.childIndex === undefined ? favoriteMetadata(source,userId)?.memo ?? "" : ""};
        const preference = source.assigneeId === userId && source.revision && candidate.childIndex === undefined
          ? {key:`hwasun:shared-duty-date-slots:${projectId}:${userId}:${source.id}`,revision:source.revision} : undefined;
        const range = plan.startOn && startOn && opsDate(startOn) ? {source:plan.startOn,target:startOn} : undefined;
        const datePlan = repeatDatePlan(original,plan.dueOn || plan.startOn,date,preference,range);
        const text = datePlan && projectRepeatText(datePlan) || original;
        const includeFavoriteChecklist = candidate.childIndex === undefined && !!source.structure?.checklist.length;
        if (outline) setWorkflowDraft(outline.plan);
        setDraft(current => ({ ...current, repeatSource: candidate.title, datePlan, section: candidate.category, workType,
          copyFrom: source.id, copyRevision: outline?.revision, copyDutyRevision:source.revision, copyMaterials:outline?.selectedMaterials, includeFavoriteChecklist,
          checklist: [{ key: "first", title: text.title, workType }],
          metadata: { ...emptyDutyMetadata, ...(candidate.childIndex === undefined && favoriteMetadata(source,userId,bandScope)), leadTeam: dutyLeadTeamForBandScope(bandScope), memo:text.memo },
          calendar: { ...current.calendar, priority: calendar?.priority ?? "normal", bandScope, startOn: startOn && opsDate(startOn) ? startOn : null,
            color: personalCopy(candidate,source,userId,date,bandScope).calendar.color,
            ...(candidate.childIndex === undefined && (calendar?.startTime || calendar?.endTime)
              ? { startTime: calendar.startTime ?? null, endTime: calendar.endTime ?? null } : {}) },
        }));
      }
      requestAnimationFrame(() => nameInput.current?.focus({ preventScroll: true }));
      return;
    }
    const item = reusableItem(candidate);
    const source = item && favoriteById.get(item.dutyId);
    const template = candidate.kind === "template" && categories.byKey.has(candidate.id);
    if (!template && !source) return;
    const ownership=copyOwner(source,snapshot.actorTeam,manager);
    if (scope && !ownership.allowed.includes(scope)) { setWriteError("주관 팀 권한이 변경되었습니다. 원본을 다시 확인하세요."); return; }
    startFromCalendar(date, candidate.shape, undefined, opener);
    if (favorite || customize || candidate.favoriteSource === "shared" || template) {
      const copy = personalCopy(candidate, source, userId, date, scope ?? ownership.scope);
      const favoriteOriginal = favorite && source ? candidate.title : undefined;
      if (outline) setWorkflowDraft(outline.plan);
      else if (options?.fresh) setWorkflowDraft(options.fresh);
      const workType = copy.structure.workType;
      setDraft(current => ({ ...current, repeatSource: candidate.title,
        copyFrom: candidate.childIndex === undefined ? source?.id : undefined,
        copyRevision: outline?.revision, copyDutyRevision:source?.revision, copyMaterials:outline?.selectedMaterials,
        includeFavoriteChecklist: candidate.childIndex === undefined && !!(options?.checks ?? source?.structure?.checklist)?.length,
        favoriteChecks:options?.checks,
        section: copy.structure.section, workType, assigneeId: userId, shared: false, coAssigneeIds: [],
        favoriteOriginal, favoriteUploads: uploads.length ? uploads : undefined,
        checklist: [{ key: "first", title: favoriteOriginal ? favoriteTitle(favoriteOriginal, input) : candidate.title, workType }],
        metadata: candidate.childIndex === undefined ? favoriteMetadata(source,userId,copy.calendar.bandScope,!!outline) : undefined, calendar: copy.calendar,
      }));
      requestAnimationFrame(() => nameInput.current?.focus({ preventScroll: true }));
    } else if (item && reuseNeedsShapeDraft(candidate, item)) fillReusableTask(candidate);
    else if (item) {
      setDraft(current => ({ ...current, quickSource: item }));
      setPresetMode(true);
    }
  }
  function reuseNeedsShapeDraft(candidate: CalendarQuickTask, item: WorkMapRegistrationItem) {
    const copiedAsDot = item.childIndex !== undefined || calendarTasksById.get(item.dutyId)?.calendar?.importance === "low";
    return copiedAsDot !== (candidate.shape === "dot");
  }
  function fillReusableTask(candidate: CalendarQuickTask) {
    const source=candidate.childIndex===undefined && candidate.parentId ? favoriteById.get(candidate.parentId) : undefined;
    const bandScope=copyOwner(source,snapshot?.actorTeam,manager).scope;
    setDraft(current => ({ ...current, section: candidate.category, workType: candidate.workType ?? null,
      repeatSource: candidate.title, copyFrom: candidate.childIndex === undefined ? candidate.parentId : undefined,
      checklist: [{ key: "first", title: candidate.title, workType: candidate.workType ?? null }],
      calendar:calendarWithOwner(calendarForShape(current.calendar,candidate.shape),bandScope),
      metadata:{...emptyDutyMetadata,...favoriteMetadata(source,userId,bandScope,false),...current.metadata,leadTeam:dutyLeadTeamForBandScope(bandScope)},
      assigneeId: userId, shared: false, coAssigneeIds: [],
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
      calendar: current.templateId ? { ...current.calendar, recurring: false, repeat: undefined, repeatRule:undefined } : current.calendar }));
    setWorkflowDraft(current => current?.mode === "template" ? null : current);
  }
  function categoryImpacts({level,value,shortcut}: CategorySelection) {
    const lost:string[] = [];
    const suggested = draft.checklist.filter(row => row.seededTitle && row.title === row.seededTitle && !row.workTypeEdited);
    if (suggested.length) lost.push(`분장표에서 불러온 세부 할 일 ${suggested.length}개`);
    if (draft.templateId && draft.calendar.repeat) lost.push("현재 반복 주기");
    if (manualFiles.length && !draft.referenceCaseId && !draft.stageChoice?.stepKey) lost.push("이 분류에서 고른 참고 자료");
    if (!plannedWorkflow) return lost;
    const replacing = plannedWorkflow.mode === "template" || (level === "middle" && !!value &&
      !!procedureForEntry(nextTemplate(value,shortcut?.section),categories.procedures,categories.byKey));
    if (!replacing) return lost;
    const custom = !activeProcedure || JSON.stringify(plannedWorkflow.steps) !==
      JSON.stringify(startFromWorkflowProcedure(activeProcedure,draft.dueOn || today).steps);
    if (custom || plannedWorkflow.dotPlans?.length) lost.push("이번 업무에 작성한 단계와 점 업무 설정");
    if (plannedWorkflow.stageActions?.length || priorFiles.length || revisions.length) lost.push("이전 업무의 자료 선택·수정본과 준비한 요청");
    return lost;
  }
  function nextTemplate(id: string, section = entrySection): Draft {
    const board = categories.parents.find(item => item.structure.section===section && item.id===id);
    const map = categories.procedures.find(item => item.section===section && !item.boardTaskId && "map:" + item.id === id);
    return board ? fromTemplate(draft, board) :
      { ...draft, ...selectEntryHierarchy(draft, section), middleTitle: map?.middleTitle ?? "", mapMiddleId:map?.id,
        calendar: draft.templateId ? { ...draft.calendar, recurring:false, repeat:undefined, repeatRule:undefined } : draft.calendar };
  }
  function chooseTemplate(id: string, section = entrySection) {
    const next = nextTemplate(id, section);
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
    const procedure = procedureForEntry(entry, categories.procedures, categories.byKey);
    setWorkflowDraft(current => procedure ? startFromWorkflowProcedure(procedure, entry.dueOn || today) :
      reset || current?.mode === "template" ? null : current);
  }
  useEffect(() => {
    if (!awaitingProcedure || proceduresLoading || !formOpen) return;
    const procedure = procedureForEntry(draft, categories.procedures, categories.byKey);
    if (procedure) {
      setWorkflowDraft(startFromWorkflowProcedure(procedure, draft.dueOn || today));
      if (procedure.middleTitle && !draft.templateId) setDraft(current => ({...current,mapMiddleId:procedure.id}));
    }
    setAwaitingProcedure(false);
  }, [awaitingProcedure, proceduresLoading, formOpen, draft, categories, today]);
  function changeChild(index: number, title: string) {
    setDraft(current => ({ ...current, checklist: current.checklist.length
      ? current.checklist.map((child, position) => position === index ? { ...child, title } : child)
      : [{ key: "first", title, workType: null }] }));
  }
  // A single workflow DOT selected from the empty editor uses the same source
  // and receipt as dragging it. Leave preset batches and composed drafts alone.
  const [quickRead,setQuickRead] = useState<{task:CalendarQuickTask; draft:Draft; api:typeof workflowApi; revision?:number}>();
  const singleDot = personalEntry && draftShape === "dot" && !entryTitle && !plannedWorkflow && !presetMode &&
    !draft.templateId && !draft.stageChoice && !draft.boardSource && !draft.copyFrom && !awaitingProcedure &&
    draft.checklist.length <= 1 && !draft.referenceCaseId && !registrationFiles.length && !draft.quickSource;
  const quickParent = quickRead?.task.parentId;
  const quickOrigin = singleDot && quickParent && quickRead?.draft === draft && quickRead.api === workflowApi
    ? favoriteById.get(quickParent) : undefined;
  const quickCase = quickOrigin && quickOrigin.revision === quickRead?.revision ? workflows.get(quickOrigin.id) : undefined;
  const quickOutline = useCopyOutline(workflowApi,quickCase,draft.dueOn || today);
  useEffect(()=>{
    if (!quickRead) return;
    if (!quickOrigin || !quickCase) {setQuickRead(undefined); return;}
    const details = quickOutline.data;
    if (blocked || !quickOutline.ready || !details || details.sourceId !== quickOrigin.id) return;
    const task = quickRead.task;
    const workType = task.workType ?? null;
    const scope=copyOwner(quickOrigin,snapshot?.actorTeam,manager).scope;
    const team=draft.calendar.bandScope && draft.calendar.bandScope!==draft.initialOwner ? draft.calendar.bandScope : scope;
    setQuickRead(undefined);
    setWorkflowDraft(details.plan);
    setDraft({...draft, repeatSource:task.title, copyFrom:quickOrigin.id, copyRevision:details.revision, copyDutyRevision:quickOrigin.revision,
      includeFavoriteChecklist:!!quickOrigin.structure?.checklist.length,
      section:draft.section || task.category, workType, dueOn:draft.dueOn || today,
      calendar:calendarWithOwner(draft.calendar,team),
      metadata:{...emptyDutyMetadata,...favoriteMetadata(quickOrigin,userId,team),...draft.metadata,leadTeam:dutyLeadTeamForBandScope(team)},
      checklist:[{key:"first", title:task.title, workType}],
    });
    requestAnimationFrame(()=>nameInput.current?.focus({preventScroll:true}));
  },[quickRead,quickOrigin,quickCase,quickOutline.ready,quickOutline.data,blocked,draft,today,userId,snapshot?.actorTeam,manager]);
  const quickDots = formOpen && draftShape === "dot" && !draft.quickSource && !entryTitle
    ? (favoriteCategories.find(group => group.key === "history")?.tasks ?? [])
      .filter(task => task.shape === "dot" && !favoriteTrash.ids.has(task.id))
      .sort((a, b) => Number(b.repeat === "daily") - Number(a.repeat === "daily"))
      .flatMap(task => {
        const item = reusableItem(task);
        return item ? [{ item, label: [task.title, task.repeat === "daily" ? "매일 반복" : task.category].join(" · "),
          fill: singleDot && task.childIndex === undefined && workflows.has(item.dutyId)
            ? () => setQuickRead({task,draft,api:workflowApi,revision:item.presetDutyRevision})
            : reuseNeedsShapeDraft(task, item) ? () => fillReusableTask(task) : undefined }] : [];
      }).slice(0, 8) : [];

  const tabLocked = archiveBusy || saving || !!attempt || formOpen || !!calendarDrawer || !!inlineWorkflow || !!defaultEditor || !!repeatCreate || !!categoryEditor;
  // Wait for the verified duty snapshot and a free drawer. An alert never grants access.
  useEffect(() => {
    const opener = openButton.current ?? result.current;
    if (!snapshot || blocked || tabLocked || boardOpen || shareTarget || trashScope || institutionEvent ||
      !opener || !active()) return;
    const url = new URL(window.location.href);
    const id = url.searchParams.get("resultDuty");
    if (id === null) return;
    const task = opsUUID(id) && displayTasks.find(row => row.id === id);
    if (task && manager && (!institution || assigneeFilter)) {
      setRange("institution");
      setSelectedAssignee("");
      return;
    }
    const child = url.searchParams.get("resultChild");
    const date = url.searchParams.get("resultDate");
    url.searchParams.delete("resultDuty");
    url.searchParams.delete("resultChild");
    url.searchParams.delete("resultDate");
    window.history.replaceState(window.history.state, "", url);
    if (!task || !calendarDetailTask(id)) {
      setWriteError("현재 계정에서 해당 업무를 찾을 수 없습니다.");
      return;
    }
    const childIndex = child !== null && /^(0|[1-9]\d*)$/.test(child) && task.structure?.checklist[Number(child)]
      ? Number(child) : undefined;
    const occurrence = date && opsDate(date) && dutyDatePlan(task, childIndex).recurring &&
      dutyCalendarOccurrences(task, childIndex, { start: date, end: date }).some(day => day.from <= date && date <= day.through)
      ? date : undefined;
    if (child !== null && childIndex === undefined || date !== null && !occurrence) {
      setWriteError("해당 항목이나 회차를 찾을 수 없습니다. 업무 일정을 다시 확인해 주세요.");
      return;
    }
    openCalendarTask(id, childIndex, opener, undefined, { occurrenceOn: occurrence });
  }, [snapshot, blocked, tabLocked, boardOpen, shareTarget, trashScope, institutionEvent, active, displayTasks, manager, institution, assigneeFilter]);
  useCalendarWindowRefresh(scope, tabLocked || loading || workflowLoading || boardOpen || display !== "calendar",
    receiveCalendarChange, active, todayWindow,
    loading || saving || archiveBusy || !!attempt || formOpen || !!defaultEditor || !!repeatCreate || !!categoryEditor ||
    boardOpen || display !== "calendar", checkOpenDuty);
  const metadata = draft.metadata ?? emptyDutyMetadata;
  const budgetSummary = registrationBudgetSummary(metadata);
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
  // Build once so the preview, direct save and guided save all use the same items.
  const registrationEntry = buildDutyEntry(draft, workflowDraft ? noEntryDefaults : categories.byKey, entrySection, entryTitle);
  if (draft.includeFavoriteChecklist && !registrationEntry.structure?.checklist.length && !registrationEntry.boardSource) {
    const checklist = favoriteItems(copySource, draft.dueOn,draft.favoriteChecks).map(row =>
      row.schedule || row.childKind ? row : { ...row, childKind: "dot" as const });
    if (checklist.length) registrationEntry.structure = { section:entrySection || "미지정", workType:draft.workType,
      ...registrationEntry.structure, checklist };
  }
  const checks = registrationEntry.structure?.checklist ?? [];
  const person = (id:string) => id === userId ? snapshot?.actorName || "본인" :
    snapshot?.assignees.find(a => a.id === id)?.name || "담당자 재선택 필요";
  const dotRequests = workflowDraft?.dotPlans?.filter(p => p.assigneeId) ?? [];
  const recipients = [...new Set([...dotRequests.map(p => person(p.assigneeId!)), ...latestRequests.map(r => r.provider)])];
  const requestCount = dotRequests.reduce((count,p) => count + (p.daily ? dailyDotRange(p).count : 1),latestRequests.length);
  const reviewAudience = recipients.length > 0 || draftVisibility === "team" || !!draft.coAssigneeIds.length ||
    !!staff && staff.id !== userId;
  function registrationLinks(part: "relation" | "references") {
    return <DutyRegistrationLinks part={part} load={workflowApi.map.overview} value={draft.stageChoice} selectedFiles={manualFiles.length}
      reviewRequired={stageNeedsReview} onInvalid={setRejectedStage}
      onChange={stageChoice => setDraft(current => ({ ...current, stageChoice }))}
      source={draft.referenceCaseId ?? ""} onSource={referenceCaseId => setDraft(current => ({ ...current, referenceCaseId }))}
      section={entrySection} title={entryTitle} hasCategory={!!categoryFileContext} revision={registrationLinkRevision} />;
  }
  // Do not silently promote the next check to the duty title when the user clears it.
  const missingFirstTitle = !firstChild?.title.trim() && registrationNames.length > 0;
  const procedureLoadingHint = "이 중분류의 기본 절차를 불러오는 중입니다.";
  const workflowHint = workflowReady || awaitingProcedure ? undefined : periodProblem
    ? "구성에서 점 업무 날짜를 확인하세요. 회차는 띠 기간 안에서 순서대로 지정해 주세요." : invalidDotPlan
    ? "점 업무의 협조 담당자와 요청 내용을 확인해 주세요." : "진행 방식의 단계와 시작 기준을 확인해 주세요.";
  const staffHint = manager && !staff ? "담당·협조·공유에서 대표 담당자를 선택해 주세요." : undefined;
  const copyIssue=draft.copyRevision && workflowDraft?.mode==="new" && !workflowDraft.sourceCaseId
    ? copyDateError(workflowDraft.dotPlans,draft.calendar.startOn,draft.dueOn || null)
      || (!privateUpload ? "단계 자료가 있는 사본은 본인 비공개로 먼저 저장하세요. 공유·협조는 저장 후 설정할 수 있습니다." : "")
    : "";
  const registrationSaveHint = selectionUnavailable ? "분류 권한이 바뀌었습니다. 분류를 다시 선택하거나 해제해 주세요." : stageNeedsReview ? "구성에서 상위 업무의 단계를 다시 선택하거나 연결을 해제해 주세요." : !entryTitle || missingFirstTitle ? "업무명을 입력해 주세요."
    : copyIssue ? copyIssue
    : missingFavoriteTarget ? "기본에서 연결할 점 업무가 없는 새 자료를 제외해 주세요."
    : favoriteUploads.length && !privateUpload ? "새 점 자료는 본인 비공개 업무에 먼저 저장하세요. 담당과 공유는 저장 후 지정하세요."
    : awaitingProcedure ? procedureLoadingHint : workflowHint ?? staffHint ?? (calendarSettingsError(draft.calendar,draft.dueOn || null) || undefined);
  const registrationCanSave = !registrationSaveHint;
  const registrationPeople = [!staff || staff.id === userId ? "본인" : staff.name,
    draft.coAssigneeIds.length ? "공동 " + draft.coAssigneeIds.length + "명" : "",
    draftVisibility === "team" ? "팀 공유" : "비공개"].filter(Boolean).join(" · ");
  const registrationDates = dutyDateSummary(draft.calendar.startOn,draft.dueOn);
  function changeGuideItem(key: string, title: string, stage?: string) {
    if (stage) {
      setWorkflowDraft(current => !current || current.mode !== "new" ? current : {
        ...current, steps: current.steps.map(step => {
          if (step.key !== stage) return step;
          const dots = step.subtasks ?? [];
          const existing = dots.find(dot => dot.key === key);
          return { ...step, subtasks: !title.trim() ? dots.filter(dot => dot.key !== key)
            : existing ? dots.map(dot => dot.key === key ? { ...dot, title } : dot)
            : [...dots, { key, title, important: false, done: false }] };
        }),
      });
    } else {
      setDraft(current => {
        const rows = current.checklist;
        if (!title.trim()) return { ...current, checklist: rows.filter(row => row.key !== key) };
        if (rows.some(row => row.key === key)) {
          return { ...current, checklist: rows.map(row => row.key === key ? { ...row, title } : row) };
        }
        return { ...current, checklist: [
          ...(rows.length ? rows : [{ key: "first", title: current.middleTitle, workType: null }]),
          { key, title, workType: null },
        ] };
      });
    }
  }
  const registration = formOpen && snapshot && <SharedDutyEditor title="새 업무" initialDirty={draft.fromAssistant} dates={registrationDates}
    dateNotice={dutyHolidayNotice(draft.calendar.startOn, draft.dueOn, institutionCalendar.holidays)}
    review={<DutyCreationReview title={missingFirstTitle ? "" : entryTitle} shape={draftShape} calendar={draft.calendar}
      section={entrySection} middle={draft.middleTitle} dueOn={draft.dueOn} workflow={workflowDraft} checks={checks}
      parent={draft.stageChoice} owner={staffHint ? "미정" : person(staff?.id ?? userId)}
      team={draftVisibility === "team" ? team : undefined} coworkers={draft.coAssigneeIds.map(person)}
      recipients={recipients} requestCount={requestCount} person={person} issue={registrationSaveHint} trash={snapshot.trashAvailable}
      onSample={entryTitle.length + 5 <= structureLimits.title || entryTitle.startsWith("[연습] ") ? () =>
        changeChild(0,entryTitle.startsWith("[연습] ") ? entryTitle.slice(5) : "[연습] " + entryTitle) : undefined} />}
    dutyTitle={missingFirstTitle ? undefined : entryTitle} saveHint={registrationSaveHint}
    busy={blocked || readingCopy || readingAttachment || selectingFiles?.scope === fileScope} canSave={registrationCanSave}
    error={<>{selectionUnavailable && <p role="alert">{registrationSaveHint}</p>}{stageNeedsReview && <p role="status">구성에서 상위 업무의 단계를 다시 선택하거나 연결을 해제해 주세요. 작성한 내용은 유지됩니다.</p>}{writeError && <p role="alert">{writeError}</p>}{workflowHint && <p role="status">{workflowHint}</p>}
      {staffHint && <p role="status">{staffHint}</p>}{attempt && !saving &&
      <><button type="button" onClick={() => void send(attempt,attempt)}>{attempt.receipt && !attempt.originals?.length && attempt.stageQueue?.length?"남은 작업 다시 시도":"같은 요청 다시 보내기"}</button>
      {!!attempt.receipt && !attempt.originals?.length && !!attempt.stageQueue?.length && <button type="button" onClick={()=>{
        void send(attempt,{...attempt,stageQueue:[]}).then(ok=>{if(ok)setFeedback("업무는 저장했습니다. 처리 결과를 확인하지 못한 자료와 요청은 해당 단계에서 확인하세요.");});
      }}>남은 작업 중단하고 닫기</button>}
      {attempt.originals?.length ? <button type="button" onClick={() => void finishWithoutPendingOriginals()}>남은 첨부는 나중에</button> : null}</>}</>}
    onCancelConfirmation={()=>setConfirmRequests(false)}
    confirmation={confirmRequests && <section className="swr-confirm" role="group" aria-label={latestRequests.length ? "최신본 요청 확인" : "담당·공유 확인"}>
      <h3>{latestRequests.length ? "최신본 요청 " + latestRequests.length + "건을 함께 보낼까요?" : "저장할 담당자와 공개 범위를 확인하세요"}</h3>
      <p>담당 · {[person(staff?.id ?? userId), ...draft.coAssigneeIds.map(person)].join(", ")}<br/>
        {draftVisibility === "team" ? team + " 팀원에게 공유" : "팀 공유 안 함"}</p>
      {dotRequests.map(p=><div key={p.stepKey+"/"+p.dotKey}><strong>{person(p.assigneeId!)} 님 · 점 업무 배정</strong>
        {p.daily && <p>매일 {dailyDotRange(p).count}회 · {p.startOn} ~ {p.dueOn}<br/>오늘 이후 요청은 해당 날짜부터 협조함에 보입니다.</p>}
        <p>{workflowDraft?.steps.find(s=>s.key===p.stepKey)?.subtasks?.find(d=>d.key===p.dotKey)?.title} · {p.note}</p></div>)}
      {latestRequests.map(row=><div key={row.requestId}><strong>{row.provider} 님 · {row.material}</strong>
        <small>{workflowDraft?.steps.find(s=>s.key===row.stepKey)?.title} 단계</small><p>{row.note}</p></div>)}
      {!!recipients.length && <small>저장하면 협조 요청 {requestCount}건을 등록합니다.{!!latestRequests.length && " 최신본 요청에는 이전 파일과 수정본을 첨부하지 않습니다."}</small>}
      <div className="swr-tools"><button type="button" autoFocus onClick={()=>setConfirmRequests(false)}>돌아가기</button>
        <button type="button" className="shared-duty-primary" disabled={blocked || !registrationCanSave} onClick={()=>submit(true)}>
          {recipients.length ? "저장하고 요청 보내기" : "담당·공유 확인 후 저장"}</button></div>
    </section>}
    signature={JSON.stringify([draft,plannedWorkflow,referenceFiles,favoriteUploads.map(({file:f,stepKey,dotKey})=>[stepKey,dotKey,f.name,f.size,f.lastModified]),uploads.map(({file:f,source})=>[source,f.name,f.size,f.lastModified])])} onClose={dismissForm} onSave={submit} requested={registrationRequested}
    onRestore={() => () => {
      setDraft(draft); setWorkflowDraft(plannedWorkflow); setAwaitingProcedure(awaitingProcedure); setFileSelection(fileSelection); setUploads(uploads);
      setPriorSelection(priorSelection);
    }}
    preset={presetMode} wrap={content => <CalendarPresetRegistration key={scope.projectId + "/" + scope.userId} api={workflowApi} tasks={displayTasks}
      initialItem={draft.quickSource} dotSuggestions={quickDots}
      onRegistered={registration => {
        const source = draft.quickSource ?? quickDots.find(option => option.item.id === registration.created[0]?.nodeId)?.item;
        const row = source && registration.created.find(entry => entry.nodeId === source.id);
        if (source && source.childIndex === undefined && row && row.dutyId !== source.dutyId) {
          setCopiedDuty({ id: row.dutyId, sourceId: source.dutyId, title: source.title, date: registration.dueOn, actorId: userId, projectId });
        }
      }}
      today={draft.dueOn || today} locked={blocked} onModeChange={setPresetMode} onPendingChange={archivePending} onChanged={refresh}>{content}</CalendarPresetRegistration>}
    nameField={<><label>업무 명<textarea aria-label="업무 명" aria-describedby={draft.favoriteOriginal ? entryInputId + "-copy" : hasFallbackTitle ? entryInputId + "-default-title" : undefined} id={entryInputId + (firstChild?.key ?? "first")} ref={nameInput} rows={1}
      maxLength={structureLimits.title} placeholder={draftShape === "dot" ? "예) 버스 예약 확인" : "예) 12월 체험학습 준비"} value={firstChild?.title ?? ""} onChange={event => changeChild(0,event.target.value)} />
      {missingFirstTitle && <small role="status">체크 항목과 별도로 업무명을 입력해 주세요.</small>}
      {hasFallbackTitle && <small id={entryInputId + "-default-title"}>기본 업무명 · {entryTitle}</small>}
      {draft.favoriteOriginal ? <small className="duty-repeat-copy-note" id={entryInputId + "-copy"} aria-live="polite">
        {entryTitle !== enteredTitle ? <>같은 이름이 있어 <strong>‘{entryTitle}’</strong>으로 저장됩니다.</>
          : "원본은 그대로 남습니다. 같은 이름에는 번호가 붙습니다."}
      </small> : draft.repeatSource && <small className="duty-repeat-copy-note">‘{draft.repeatSource}’의 사본입니다. 원본은 유지되고 새 업무로 저장됩니다.
        {draft.metadata?.memo && !draft.copyFrom && " 메모를 확인해 주세요. 지출 금액과 첨부 파일은 복사하지 않습니다."}</small>}</label>
      {quickCase && <div>{quickOutline.preview}
        <button type="button" onClick={()=>setQuickRead(undefined)}>불러오기 취소</button></div>}
      {draft.datePlan && <RepeatDateFields value={{title:firstChild?.title ?? "",memo:metadata.memo}} date={draft.dueOn}
        plan={draft.datePlan} onChange={next => setDraft(current => applyCopyDates(current,next))} />}
      {draft.includeFavoriteChecklist && <small>체크 항목 {draft.favoriteChecks?.length ?? copySource?.structure?.checklist.length}개를 함께 복사합니다. 새 체크 목록을 작성하면 새 목록을 사용합니다.</small>}
      {draft.copyRevision && workflowDraft?.mode === "new" && <p className="duty-repeat-copy-note">
        단계 {workflowDraft.steps.length}개 · 점 업무 {workflowDraft.steps.reduce((sum,s)=>sum+(s.subtasks?.length??0),0)}개 · 원본 자료 연결
        {draft.copyMaterials && <> · 선택한 원본 참조 {draft.copyMaterials.filter(file=>workflowDraft.steps.some(step=>step.key===file.stepKey && (!file.dotKey || step.subtasks?.some(dot=>dot.key===file.dotKey)))).length}건</>}
        <br/>본인 비공개로 먼저 저장하세요. 공유·협조는 저장 후 설정합니다. 이전 대화는 원본에 남습니다.
      </p>}
      {!!favoriteUploads.length && <details className="duty-disclosure" key={String(missingFavoriteTarget)} open={missingFavoriteTarget}>
        <summary>점 업무 새 자료 {favoriteUploads.length}건{missingFavoriteTarget && " · 연결 확인 필요"}</summary>
        {favoriteUploads.map((upload, index) => {
          const dot = favoriteDotTarget(workflowDraft, upload);
          return <div className="swr-tools" key={index}>
            <span style={{overflowWrap:"anywhere"}}>{dot ? dot.title : "연결할 점 업무 없음"} · {upload.file.name}</span>
            <button type="button" disabled={blocked} aria-label={upload.file.name + " 새 자료 제외"}
              onClick={() => setDraft(current => ({ ...current, favoriteUploads: current.favoriteUploads?.filter(row => row !== upload) }))}>제외</button>
          </div>;
        })}
      </details>}
      {copySource && <CalendarCopyMaterials key={copySource.id} source={copySource} api={dutyAttachmentApi} actor={userId}
        disabled={blocked || readingAttachment} files={registrationFiles} hasMemo={!!metadata.memo.trim()} hasSteps={!!copyCase}
        onMemo={memo => updateMetadata({ ...metadata, memo })} onFiles={updateUploads} onPending={setReadingCopy} />}</>}
    shapeField={open => <><DutyShapeGuide shape={draftShape} currentTitle={firstChild?.title || entryTitle}
      hasRange={!!draft.calendar.startOn && !!draft.dueOn && draft.calendar.startOn < draft.dueOn}
      onChange={shape => setDraft(current => ({...current,calendar:calendarForShape(current.calendar,shape)}))}
      onUseTitle={title => {
        changeChild(0, title);
        nameInput.current?.focus();
      }}
      guided={{
        title: firstChild?.title ?? "", dates: registrationDates, people: registrationPeople,
        budget: metadata.expenditure === null ? undefined : budgetSummary,
        plan: workflowDraft, awaiting: awaitingProcedure, checks: draft.checklist, canSave: registrationCanSave,
        onTitle: title => changeChild(0, title), onItem: changeGuideItem,
        onStartTimeline: () => setWorkflowDraft(current => current ?? {
          mode: "new", category: "general", year: Number((draft.dueOn || today).slice(0, 4)),
          basisVersion: workflowProcedures.general.version, sourceCaseId: null, steps: stepsFromWorkflowCase("general"),
        }),
      }}
      onOpenSettings={open} />
      {appearanceHint}
      {pausedPlan && <small role="status">띠의 단계와 이전 자료는 점 업무에 저장되지 않습니다. 띠 업무로 돌아가면 다시 표시됩니다.</small>}
      {draftShape === "dot" && !!workflowDraft?.stageActions?.length &&
        <small role="status">띠에 담은 자료와 요청은 점 업무에 반영되지 않습니다. 띠 업무로 돌아가면 다시 표시됩니다.</small>}
      {draftShape === "dot" && workflowDraft?.mode === "template" && <small>선택한 분류의 기본 절차 {workflowDraft.steps.length}단계가 적용됩니다.</small>}
    </>}
    rows={[
      {key:"classification",summary:selectionUnavailable ? "분류 다시 선택" : [entrySection || "미지정", draft.middleTitle || dutyOwnerLabel(draft),dutyPriority(draft.calendar) === "high" && "★ 중요",displayColor].filter(Boolean).join(" · "),fields:<>
        <RegistrationCategoryFields unavailable={selectionUnavailable} shortcuts={categories.shortcuts} section={selectionUnavailable ? "" : entrySection} sections={entrySections} middle={selectionUnavailable ? "" : entryMiddleValue}
          disabled={!middleOptions.length && !mapMiddleOptions.length && !entryMiddleValue || proceduresLoading}
          impacts={categoryImpacts} onChange={({level,value,shortcut}) => level === "section" ? chooseSection(shortcut?.section ?? value) : chooseTemplate(value,shortcut?.section)}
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
            <summary>캘린더 표시 설정 <small>{dutyPriority(draft.calendar) === "high" && "★ 중요 · "}{draftShape === "dot" ? "점 업무" : "띠 업무"} · {displayColor}</small></summary>
            <SharedDutyCalendarFields value={draft.calendar} dueOn={draft.dueOn || null} recentColors={recentColors} showStart={false} showRecurrence={false}
              onChange={calendar => setDraft(current => ({ ...current, calendar }))} />
          </details>

        </>},
      {key:"schedule",summary:calendarSummary(draft.calendar,draft.dueOn),error:calendarSettingsError(draft.calendar,draft.dueOn || null),
        fields:<DutyScheduleFields newDuty calendar={draft.calendar} dueOn={draft.dueOn || null} singleDay={draftShape === "dot"}
          dueLabel={display === "map" ? "마감일 (선택)" : "마감일"} disabled={blocked} onChange={(calendar,dueOn) => setDraft(current => setCopySchedule(current,calendar,dueOn))} />},
      {key:draftShape === "dot" ? "parent" : "stages",summary:stageNeedsReview ? "연결 다시 확인"
        : draft.stageChoice?.parentTitle ? [draft.stageChoice.parentTitle,draft.stageChoice.stageTitle].filter(Boolean).join(" › ")
        : draftShape === "dot" ? (checks.length ? `체크 ${checks.length}개` : "단독 업무")
        : workflowDraft ? [`단계 ${workflowDraft.steps.length}개`, `점 업무 ${workflowDraft.steps.reduce((sum,item) => sum + (item.subtasks?.length ?? 0),0)}개`,
          checks.length ? `체크 ${checks.length}개` : "",
          priorFiles.length+stageActions.length+favoriteUploads.length-latestRequests.length ? `자료 ${priorFiles.length+stageActions.length+favoriteUploads.length-latestRequests.length}개` : "",
          latestRequests.length ? `요청 ${latestRequests.length}건` : ""].filter(Boolean).join(" · ")
        : checks.length ? `체크 ${checks.length}개` : "일정만 등록",
        error:draftShape === "bar" && workflowDraft && !workflowReady
          ? !workflowDraft.steps.length ? "완료 업무를 고르거나 ‘단계 설정 해제’를 누르세요." : "단계명과 점 업무 설정을 확인해 주세요." : undefined,fields:<>
        {draftShape === "bar" && <>
          <RegistrationLinkPanel label="상위 업무와 단계 연결" expanded={!!draft.stageChoice}
            status={stageNeedsReview ? "다시 확인" : draft.stageChoice ? "선택함" : "선택"}>
            {registrationLinks("relation")}
          </RegistrationLinkPanel>
          {awaitingProcedure ? <p role="status">이 중분류의 기본 절차를 불러오는 중입니다.</p> : <StaffWorkflowComposer value={workflowDraft} received={received} audience={registrationPeople} references={priorFiles.length} onChange={setWorkflowDraft} title={entryTitle} period={period}
            dotFile={(stepKey,dotKey,label)=>{
              const found=favoriteUploads.find(row=>row.stepKey===stepKey && row.dotKey===dotKey);
              return <div className="sw-stage-plan-child-evidence">
                <DutyDotUpload label={label} file={found?.file} locked={blocked || readingAttachment || !privateUpload && !found}
                  onReading={setReadingAttachment} onChange={file=>setDraft(current=>{
                    const next=(current.favoriteUploads ?? []).filter(row=>row.stepKey!==stepKey || row.dotKey!==dotKey);
                    if(file) next.push({stepKey,dotKey,file});
                    return {...current,favoriteUploads:next.length ? next : undefined};
                  })}/>
                <small>새 파일은 본인 비공개 업무에만 등록합니다. 기존 원본은 ‘받은 자료 찾기’에서 참조하세요.</small>
              </div>;
            }}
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
      {key:"people",summary:registrationPeople,fields:
        <DutyRegistrationPeople people={snapshot.assignees} actorId={userId} actorName={snapshot.actorName} canAssign={manager}
          primaryId={manager ? staff?.id ?? "" : userId} team={team} shared={draftVisibility === "team"} coworkerIds={draft.coAssigneeIds}
          onPrimary={id => setDraft(current => ({ ...current, assigneeId: id, shared: false, coAssigneeIds: current.coAssigneeIds.filter(other => other !== id) }))}
          onCoworkers={coAssigneeIds => setDraft(current => ({ ...current, coAssigneeIds }))}
          onShare={shared => setDraft(current => ({ ...current, shared }))} />},
      {key:"budget",summary:budgetSummary,fields:<DutyExpenditureField value={metadata} onChange={updateMetadata} />},
      {key:"notes",summary:[metadata.memo.trim() ? "메모 있음" : "",referenceFiles.length + registrationFiles.length ? `파일 ${referenceFiles.length + registrationFiles.length}개` : ""].filter(Boolean).join(" · ") || "없음",fields:
        <DutyNotesField value={metadata} onChange={updateMetadata}>
          <DutyAttachmentPicker onPendingChange={setReadingAttachment} files={registrationFiles} onChange={files => updateUploads(files)} disabled={blocked || readingCopy} />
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
        <button type="button" aria-controls={groupsId} aria-pressed={ownSharedOnly && !allCalendar} disabled={archiveBusy} onClick={() => chooseRange("team")}>공유 업무</button>
        <button type="button" aria-controls={groupsId} aria-pressed={allCalendar} disabled={archiveBusy} onClick={() => chooseRange("all")}>전체 업무</button>
      </div>}
      {teamScope && (display === "calendar" || display === "list" || display === "map" || display === "roadmap") && <div className="shared-duty-range" role="group" aria-label="업무 범위">
          <span className="shared-duty-scope-label" aria-hidden="true">보기 범위</span>
        <button type="button" aria-controls={groupsId} aria-pressed={!teamOnly && !allCalendar} disabled={archiveBusy} onClick={() => chooseRange("mine")}>내 업무</button>
        <button type="button" aria-controls={groupsId} aria-pressed={teamOnly && !allCalendar} disabled={archiveBusy} onClick={() => chooseRange("team")}>
          {showingCalendar ? "공유 업무" : "팀원 공유 업무"}
        </button>
        {showingCalendar && <button type="button" aria-controls={groupsId} aria-pressed={allCalendar} disabled={archiveBusy} onClick={() => chooseRange("all")}>전체 업무</button>}
      </div>}
  </>;
  const activeView = boardOpen ? "board" : display === "map" || display === "archive" || display === "roadmap" ? display : "calendar";
  function dutyNavigation(shortcuts: boolean) {
    const pages = [
      { view: "calendar", label: "내 캘린더" },
      { view: "board", label: "업무분장표" },
      ...displayLinks.filter(link => link.view !== "list"),
    ] as const;
    return <div className={shortcuts ? "admin-nav-submenu shared-duty-sidebar-tabs" : "shared-duty-main-tabs"}
      role={shortcuts ? "group" : "tablist"} aria-label={shortcuts ? "통합 업무분장 바로가기" : "통합 업무분장 화면"}
      onKeyDown={navigateDutyTabs}>
      {(shortcuts ? pages.slice(0, 2) : pages).map(page => {
        const selected = page.view === activeView;
        const id = (shortcuts ? "shared-duty-shortcut-" : "shared-duty-view-") + page.view;
        return <button key={id} type="button" id={id} role={shortcuts ? undefined : "tab"}
          aria-label={page.label} aria-controls={page.view === "board" ? "common-staff-duty-board" : calendarPanelId}
          aria-pressed={shortcuts ? selected : undefined} aria-selected={shortcuts ? undefined : selected}
          tabIndex={shortcuts || selected ? 0 : -1} disabled={tabLocked}
          onClick={() => selectDutyTab(page.view)}>{"icon" in page ? <>
            <WorkflowActionIcon icon={page.icon} />
            <span className="shared-duty-nav-label">{page.label}</span>
            <span className="shared-duty-nav-short" aria-hidden="true">{page.short}</span>
          </> : page.label}</button>;
      })}
    </div>;
  }
  async function confirmTodayAnswer(row: import("./staff-workflow-stage-help-api").StageHelpRequest) {
    if (!active() || blocked || writing.current || archiveWriting.current || row.state!=="answered" ||
        !row.canResolve || (row.senderId!==userId && row.recipientId!==userId)) return false;
    setTodayWrite(true);
    archivePending(true);
    setWriteError("");
    setFeedback("");
    try {
      const fresh=await workflowApi.help.get(row.id);
      if (!active() || !mounted.current) return false;
      if (!fresh.canResolve || fresh.state!=="answered" || fresh.replyRevision!==row.replyRevision ||
          fresh.answeredAt!==row.answeredAt || fresh.response!==row.response ||
          fresh.files.map(f=>f.id).join()!==row.files.map(f=>f.id).join()) {
        setWriteError("답변이나 처리 상태가 바뀌었습니다. 최신 내용을 다시 확인하세요.");
        refreshOtherWindow();
        return false;
      }
      await workflowApi.help.command({op:"resolve",id:row.id,expectedRevision:row.replyRevision});
      if (!mounted.current || !active()) return false;
      refreshCollaborationInbox();
      notifyCalendarSaved(scope);
      refreshOtherWindow();
      return true;
    } catch (error) {
      if (mounted.current && active()) {
        setWriteError(error instanceof SharedDutyError ? error.message : "확인 결과를 저장하지 못했습니다. 요청 상태를 다시 확인하세요.");
        refreshOtherWindow();
      }
      return false;
    } finally {
      if (mounted.current && active()) archivePending(false);
    }
  }
  async function finishPlan(plan: WorkflowDotPlan, done = true) {
    if (!active() || blocked || writing.current || archiveWriting.current || !plan.canWork || plan.done === done ||
        (plan.assigneeId ?? plan.requesterId) !== userId || (!done && !canUndoDot(plan, userId))) return false;
    setTodayWrite(true);
    archivePending(true);
    setWriteError("");
    setFeedback("");
    try {
      await workflowApi.dotPlans.setDone(plan, done);
      if (!mounted.current || !active()) return false;
      planSaved();
      window.dispatchEvent(new Event(dotAssignmentChanged));
      return true;
    } catch (error) {
      if (mounted.current && active()) {
        setWriteError(error instanceof SharedDutyError ? error.message : "점 업무의 완료 여부를 다시 확인해 주세요.");
        refreshOtherWindow();
      }
      return false;
    } finally {
      if (mounted.current && active()) archivePending(false);
      else if (mounted.current) interruptedToday.current = "plan";
    }
  }
  const reviewAssistantDraft: AssistantBridge["review"] = (value, material) => {
    if (!todayWindow || !active() || !snapshot || blocked || tabLocked || !canCreateForSelf ||
        writing.current || archiveWriting.current || !opsDate(value.date) || !value.title.trim() ||
        value.title.length > structureLimits.title || !["bar","dot"].includes(value.shape)) return false;
    const times = value.startTime || value.endTime
      ? { startTime:value.startTime ?? null, endTime:value.endTime ?? null } : value.shape === "dot" ? defaultDutyTimes : {};
    const calendar = calendarForShape({ ...calendarWithOwner(defaultSharedDutyCalendar, "personal"), ...times }, value.shape);
    if (calendarSettingsError(calendar, value.date)) return false;
    const file = material?.file;
    // Start a separate, private occurrence. No source assignment, workflow, requests or conversations.
    setDraft({ ...emptyDraft, fromAssistant:true, assigneeId:userId, dueOn:value.date, calendar,
      checklist:[{ key:"first", title:value.title.trim(), workType:null }], referenceCaseId:file?.caseId });
    setFileSelection(file ? {
      scope: JSON.stringify([projectId, userId, true, { caseId:file.caseId, originalsOnly:true }]),
      files:[{ sourceCaseId:file.caseId, fileId:file.id }],
    } : undefined);
    try { window.focus(); } catch { /* Focus is controlled by the browser. */ }
    setWriteError("");
    setFeedback("");
    setCalendarRegistration(true);
    setFormOpen(true);
    return true;
  };
  function onTrashRestored() {
    refreshCollaborationInbox();
    notifyCalendarSaved({ projectId, userId });
    refreshOtherWindow();
  }
  if (todayWindow) {
    return <section ref={fullCalendar.root} className="today-host" aria-label="나의 업무" data-calendar-focus="">
      {formOpen && snapshot ? registration : <TodayTimeline key={projectId+":"+userId} today={today} actorId={userId} projectId={projectId}
        tools={{ reminderApi, loadInbox: workflowApi.help.inbox, dotApi: workflowApi.dotPlans, loadProgress: workflowApi.map.overview,
          trash: snapshot?.trashAvailable ? { api: trashApi, restored: onTrashRestored } : undefined,
          loadCalendarProgress: workflowApi.map.calendarProgress, sharedTasks: sharedCalendarTasks }}
        assistant={{files:workflowFileApi,active,read:readTimeline,canCreate:canCreateForSelf,review:reviewAssistantDraft}}
        tasks={snapshot?displayTasks:undefined} teams={snapshot ?? undefined} loadPlans={workflowApi.dotPlans.mine} revision={workflowRevision} planRevision={workflowRevision + progressRevision}
        refresh={refreshOtherWindow} busy={blocked} saving={todayWrite && (saving || archiveBusy)}
        handoffFilters={windowFilters ? () => storeWindowFilters(window, windowFilters.ticket, { ...windowFilters, scope }, true) : undefined}
        error={(todayWrite && writeError) || readError} feedback={feedback}
        retry={attempt?.fromToday && !saving ? () => void send(attempt,attempt) : undefined}
        resolve={confirmTodayAnswer}
        undoCompletion={target=>{
          if (target.kind === "plan") return finishPlan(target.plan,false);
          const {task,day,index} = target;
          if (!active() || !canUndoDuty(task,userId,day,index)) return Promise.resolve(false);
          return day ? recordDay(task,day,false,index,true,true) : reopen(task,index,true);
        }}
        toggleDayItem={(task,date,done,index)=>recordDay(task,date,done,index,true)}
        finish={row=>row.kind==="plan"?finishPlan(row.plan):row.dailyCheck ? recordDay(row.task,today,true,undefined,true) : complete(row.task,row.childIndex,true)}/>}
    </section>;
  }
  return <AttachUndoContext.Provider value={{ ...recentAttach, blocked: blocked || workflowLoading, undo: undoAttachment,
    reload: reloadAttachment }}>
    <section ref={fullCalendar.root} className="shared-duty-workspace shared-calendar-focus-surface" aria-label="나의 업무"
    data-calendar-focus={calendarExpanded || undefined}
    onKeyDown={event => {
      if (!calendarFocus || !calendarExpanded || initialCalendarView.detached || event.key !== "Escape" || event.defaultPrevented ||
          event.nativeEvent.isComposing || event.repeat || document.querySelector("dialog[open]")) return;
      if (event.currentTarget.querySelector(".shared-calendar-action-menu, .shared-calendar-overflow, .shared-duty-calendar-date-picker, :popover-open:not(.portal-status-toast)")) return;
      event.preventDefault(); event.stopPropagation(); setCalendarFocus(false);
    }}
    onClickCapture={event => markDutyFilePicker(event.target)}
    onChangeCapture={event => markDutyFilePicker(event.target)}>
    <DotAssignmentRoute remoteRevision={remotePlanRevision} api={workflowApi} fileApi={workflowFileApi} actorId={userId} onChanged={cooperationSaved} onPlanSaved={planSaved} />
    <StageHelpRoute api={workflowApi.help} workflow={workflowApi} onChanged={cooperationSaved} />
    {trashScope === trashApi && <SharedDutyTrash api={trashApi} onClose={() => {
      setTrashScope(undefined);
      requestAnimationFrame(() => trashOpener.current?.focus());
    }} restored={onTrashRestored} />}
    <div className="shared-duty-viewbar">
      {!calendarExpanded && onBoardChange && <>
        {dutyNavigation(false)}
        {navigationHost && createPortal(dutyNavigation(true), navigationHost)}
      </>}
      {!boardOpen && (!onBoardChange || display !== "roadmap") && <div className="shared-duty-navigation shared-duty-toolbar">
        <div className="shared-duty-range shared-duty-display" role="group" aria-label="업무 표시 방식">
          {!onBoardChange && <button type="button" disabled={archiveBusy} aria-controls={groupsId} aria-pressed={display === "calendar"} onClick={() => changeDisplay("calendar")}>캘린더</button>}
          {displayLinks.filter(link => !onBoardChange || link.view === "list").map(link => <button key={link.view} type="button" disabled={archiveBusy}
            data-duty-view={link.view} aria-controls={groupsId} aria-pressed={display === link.view} aria-label={link.label}
            onClick={() => changeDisplay(link.view)}>
            <WorkflowActionIcon icon={link.icon} />
            <span className="shared-duty-nav-label">{link.label}</span>
            <span className="shared-duty-nav-short" aria-hidden="true">{link.short}</span>
          </button>)}
          <button type="button" disabled={archiveBusy} aria-controls={groupsId} aria-pressed={display === "category"} aria-label="분류 설정 · 체크 항목 카테고리 결정" title="체크 항목 카테고리 결정" onClick={() => changeDisplay("category")}><WorkflowActionIcon icon="settings" />분류 설정</button>
        </div>
        <div className="shared-duty-actions" role="group" aria-label="업무 도구">
          {!!completionRecords.length && <button type="button" onClick={showCompleted}
            title={ownSharedOnly ? "내 업무의 완료 기록 보기" : "완료한 업무 목록 보기"}>완료 기록 {completionRecords.length}건</button>}
          {snapshot?.trashAvailable && <button type="button" ref={trashOpener} className="shared-duty-trash-trigger" aria-label="업무 휴지통"
            aria-haspopup="dialog" disabled={blocked || formOpen} onClick={() => setTrashScope(trashApi)}>
            <WorkflowActionIcon icon="trash" />휴지통
          </button>}
          <WorkflowActionButton icon="refresh" label="새로고침" disabled={blocked} onClick={refresh} />
          <button type="button" ref={openButton} className="shared-duty-primary" aria-expanded={formOpen}
            disabled={!snapshot || blocked || (manager && !snapshot.assignees.length)}
            onClick={() => { if (formOpen) dismissForm(); else { setFeedback(""); setDraft(newDutyDraft(ownerKey)); setFormOpen(true); } }}>
            <WorkflowActionIcon icon="add" />{manager ? "업무 생성" : "내 업무 등록"}
          </button>
        </div>
      </div>}
    </div>
    <section className="shared-duty-top-panel" ref={result} id={calendarPanelId} hidden={boardOpen} tabIndex={-1}
      role={onBoardChange ? "tabpanel" : undefined} aria-label={calendarExpanded ? "내 캘린더" : undefined}
      aria-labelledby={onBoardChange && !calendarExpanded ? `shared-duty-view-${activeView === "board" ? "calendar" : activeView}` : undefined}>
    {!showingCalendar && <div className="shared-duty-view-controls">{scopeControls}
      {onBoardChange && display === "roadmap" && <WorkflowActionButton icon="refresh" label="새로고침" disabled={blocked} onClick={refresh} />}
    </div>}
    {feedback && <StatusToast message={feedback} />}
    {copiedDuty && copiedDuty.actorId === userId && copiedDuty.projectId === projectId &&
      <CalendarCopyRequests key={copiedDuty.id} copy={copiedDuty} api={workflowApi} hasWorkflow={!!copiedDuty.hasTimeline || workflows.has(copiedDuty.id)}
        openTask={!blocked && calendarDetailTask(copiedDuty.id)
          ? opener=>{setFeedback("");openCalendarTask(copiedDuty.id, undefined, opener, undefined, { occurrenceOn: copiedDuty.date });} : undefined}
        onPending={archivePending} refresh={refreshWorkflows} close={message => {
          setCopiedDuty(undefined);
          if (message) setFeedback(message);
        }} />}
    {(readError || writeError && !formOpen && !drawerTask && display !== "category") &&
      <p role="alert" className="shared-duty-error">{writeError || readError}</p>}
    {attempt && !saving && !formOpen && !drawerTask &&
      (attempt.receipt && attempt.quickAction === "copy" && attempt.stageQueue?.length
        ? <div className="swr-tools">
          <button type="button" onClick={() => void send(attempt, attempt)}>남은 자료 다시 등록</button>
          <button type="button" onClick={() => void send(attempt, {...attempt, stageQueue: []}).then(ok => {
            if (ok) setFeedback("업무는 저장했습니다. 남은 자료는 각 점 업무에서 확인하고 등록하세요.");
          })}>남은 자료는 나중에</button>
        </div>
        : <button type="button" onClick={() => void send(attempt, attempt)}>같은 요청 다시 보내기</button>)}
    {allCalendar && <InstitutionCalendarControls calendar={institutionCalendar} allDuties={manager} onCreate={()=>setInstitutionEvent({id:crypto.randomUUID(),title:"",kind:"event",start:today,end:today,revision:0,source:"academic"})}/>}
    {showingCalendar && !allCalendar && institutionCalendar.error && <div className="shared-calendar-service-error">
      <span role="status">직원 연차와 기관 휴일을 불러오지 못했습니다. 전국 공휴일은 표시됩니다.</span>
      <button type="button" onClick={institutionCalendar.refresh}>연차 다시 확인</button>
    </div>}
    {institutionEvent && <InstitutionEventDialog holidayData={institutionCalendar.holidayData} event={institutionEvent} client={client} scope={scope} active={active} canManage={institutionCalendar.canManage} onClose={()=>setInstitutionEvent(null)} onSaved={institutionCalendar.refresh} onPendingChange={archivePending}/>}
    {registration}
    {defaultEditor && <CalendarBoardDefaultsForm template={defaultEditor.template} domains={calendarSections}
      onClose={closeDefaultEditor} onSave={saveRailDefault} />}
    {categoryEditor && <CalendarDrawerShell title="나의 업무 설정" onClose={closeCategoryEditor}>
      <form className="shared-duty-form" onSubmit={saveCategoryEditor}>
        {categoryError && <p role="alert" className="shared-duty-error">{categoryError}</p>}
        <fieldset className="shared-duty-personal-category-options">
          <legend>자주 쓰는 업무</legend>
          <label>처음 볼 목록<select value={categoryEditor.favoriteShape} onChange={event => setCategoryEditor({
            ...categoryEditor, favoriteShape: event.currentTarget.value as FavoriteDutyShape,
          })}><option value="mine">내 업무</option><option value="shared">공유 업무</option></select></label>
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
    {repeatCreate && <CalendarDrawerShell title="반복 업무 추가" onClose={closeRepeatCreate}
      blocked={!!attempt || saving || defaultSaving} navigation={repeatNavigation}
      draft={{ dirty: !!repeatCreate.existing || repeatCreate.creating && (!!repeatCreate.title || repeatCreate.shape !== "dot" || repeatCreate.placement !== "manual"),
        label:"저장하고 닫기", canSave: (!!repeatCreate.existing || !!repeatCreate.title.trim()) && !blocked, save:submitRecurring }}>
      {!repeatCreate.existing && <div className="shared-duty-register-shapes duty-repeat-mode" role="group" aria-label="반복 업무 추가 방법">
        <button type="button" disabled={blocked} aria-pressed={!repeatCreate.creating} onClick={() => {
          if (repeatCreate.creating) repeatNavigation.current?.(() => {
            setWriteError("");
            setRepeatCreate({ ...repeatCreate, creating: false, title:"", shape:"dot", date:repeatCreate.initialDate, placement:"manual",rule:undefined });
          });
        }}>기존 업무 불러오기</button>
        <button type="button" disabled={blocked} aria-pressed={repeatCreate.creating} onClick={() => {
          if (!repeatCreate.creating) { setWriteError(""); setRepeatCreate({ ...repeatCreate, creating: true, placement:"daily" }); }
        }}>새로 만들기</button>
      </div>}
      {writeError && <p role="alert" className="shared-duty-error">{writeError}</p>}
      {attempt && !saving && <button type="button" onClick={() => void send(attempt, attempt)}>같은 요청 다시 보내기</button>}
      {!repeatCreate.creating && <div hidden={!!repeatCreate.existing}><div className="shared-duty-form shared-repeat-form">
        <RepeatPicker choices={repeatChoices(quickCategories, calendarTasksById, completedShortcuts.ids, canToggleRailRepeat)}
          sources={calendarTasksById} busy={blocked} onChoose={chooseRepeat} canPlan={canEditTask}
          onPlan={(choice,source)=>{
            const plan=dutyDatePlan(source,choice.childIndex);
            setWriteError("");
            setRepeatCreate({...repeatCreate, existing:{choice,revision:source.revision ?? 1,plan},
              date:plan.dueOn ?? plan.startOn ?? repeatCreate.initialDate,placement:choice.shape==="dot"?"daily":"weekly",rule:undefined});
          }} />
      </div></div>}
      {(repeatCreate.creating || repeatCreate.existing) && <form className="shared-duty-form shared-repeat-form" onSubmit={submitRecurring}>
        <fieldset disabled={blocked} aria-label="반복 업무">
          {repeatCreate.existing ? <strong>{repeatCreate.existing.choice.title}</strong> : <>
          <label>업무명<input required maxLength={structureLimits.title} value={repeatCreate.title}
            onChange={event => setRepeatCreate({ ...repeatCreate, title: event.currentTarget.value })} /></label>
          <DutyShapeField value={repeatCreate.shape} onChange={shape => setRepeatCreate({ ...repeatCreate, shape })} /></>}
          <label>{repeatCreate.existing ? "반복 주기" : "캘린더에 표시"}<select value={repeatCreate.placement} autoFocus={!!repeatCreate.existing}
            onChange={event => {
              const placement = event.currentTarget.value as typeof repeatCreate.placement;
              setRepeatCreate({ ...repeatCreate, placement, rule: placement !== "manual" && placement !== "once" && repeatCreate.rule?.until
                ? {until:repeatCreate.rule.until} : undefined });
            }}>
            {!repeatCreate.existing && <>
            <option value="manual">보관만 하고 필요한 날에 추가</option>
            <option value="once">보관하고 하루만 추가</option>
            </>}
            {Object.entries(dutyRepeatLabels).map(([value, label]) => <option key={value} value={value}>{label} 자동 반복</option>)}
          </select></label>
          {repeatCreate.placement !== "manual" && <label>첫 날짜<input type="date" required min="1900-01-01" max="2200-12-31"
            readOnly={!!(repeatCreate.existing?.plan.dueOn || repeatCreate.existing?.plan.startOn)}
            value={repeatCreate.date} onChange={event => setRepeatCreate({ ...repeatCreate, date: event.currentTarget.value })} /></label>}
          {repeatCreate.placement !== "manual" && repeatCreate.placement !== "once" ?
          <RepeatOptions anchor={repeatCreate.date} repeat={repeatCreate.placement} rule={repeatCreate.rule}
            onChange={rule=>{ setWriteError(""); setRepeatCreate({...repeatCreate,rule}); }} /> :
          <p className="shared-duty-drawer-inherited shared-repeat-help">내 반복 업무에 보관합니다. {repeatCreate.placement === "manual"
            ? "캘린더에서 날짜를 고른 뒤 추가하거나 업무를 날짜로 끌어 놓으세요."
            : "다른 날에도 같은 업무를 추가할 수 있습니다."}</p>}
          <div className="shared-duty-actions">
            {!repeatCreate.existing && <button type="button" onClick={() => repeatNavigation.current?.(closeRepeatCreate)}>취소</button>}
            {repeatCreate.existing && <button type="button" onClick={()=>{
              setWriteError("");
              setRepeatCreate({...repeatCreate,existing:undefined,date:repeatCreate.initialDate,placement:"manual",rule:undefined});
            }}>목록으로</button>}
            <button type="submit" className="shared-duty-primary" disabled={!repeatCreate.existing && !repeatCreate.title.trim()}>
              {repeatCreate.existing ? "반복 주기 저장" : "반복 업무 추가"}</button>
          </div>
        </fieldset>
      </form>}
    </CalendarDrawerShell>}
    {saving && <p role="status" className="shared-duty-empty">저장 중…</p>}
    {loading && !snapshot && <p role="status" className="shared-duty-empty">업무를 불러오는 중입니다.</p>}
    {initialCalendarView.detached && !snapshot &&
      <a href="?view=common-staff-duties" className="shared-calendar-view-return">일반 화면으로 돌아가기</a>}
    <div id={groupsId} className="shared-duty-content" aria-busy={loading}>
      {snapshot && calendarVisited && <div hidden={display !== "calendar"}>
        <SharedDutyCalendar
          sharedOnly={sharedOnly} institutionEvents={allCalendar ? institutionCalendar.events : institutionCalendar.leaves}
          holidays={institutionCalendar.holidays} onInstitutionEvent={setInstitutionEvent} onPeriodChange={institutionCalendar.onPeriodChange}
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
          loadOverdueProgress={showingCalendar ? workflowApi.map.calendarProgress : undefined}
          loadDotPlans={institution || teamOnly ? workflowApi.dotPlans.calendar : workflowApi.dotPlans.mine}
          actorTeam={snapshot.actorTeam} assignees={snapshot.assignees} dotRevision={workflowRevision + progressRevision} focusToggle={!initialCalendarView.detached && <button type="button" ref={fullCalendar.toggle}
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
          timeline={{ cases: workflows, loading: workflowLoading, error: workflowError, read: readTimeline, stageMemos: workflowApi.stageMemos, listRevision: workflowRevision }} onOpenWorkflow={openTaskWorkflow}
          quickCategories={favoriteCategories} favoriteById={favoriteById} copySources={favoriteSources} copyApi={copyReader} onRetryCopy={refreshWorkflows} onCopyFavorite={canCreateForSelf ? copyFavorite : undefined}
          favoriteTitle={favoriteTitle} canManageCopies={manager}
          onFavoriteDetail={(task, opener, day, start) => {
            if (task.parentId) openCalendarTask(task.parentId, task.childIndex, opener, undefined, { favorite: { task, day, start } });
          }}
          recurringQuickCategories={repeatingCategories} repeatReveal={repeatReveal} favoriteShape={personalCategories.favoriteShape}
          categoryFilter={showPersonalCategories ? "나의 업무" : calendarSection} filterTask={filteredCalendarTask}
          onOpenTask={(taskId, childIndex, opener, date, action) => openCalendarTask(taskId, childIndex, opener, action, { occurrenceOn: date })}
          cooperationInbox={<CalendarCooperationInbox reminderApi={reminderApi} dotApi={workflowApi.dotPlans} stageApi={workflowApi.help} actorId={userId} projectId={projectId} />}
          onPlaceExisting={(taskId, childIndex, date, opener) => {
            const task = calendarTasksById.get(taskId);
            const plan = task && dutyDatePlan(task, childIndex);
            openCalendarTask(taskId, childIndex, opener, "schedule", { initialDate: plan?.recurring && (plan.startOn || plan.dueOn) ? undefined : date });
          }}
          favoriteTrash={favoriteTrash}
          repeatTrash={{ ...repeatTrash, deleteAction: railDeleteAction }}
          pinStorageKey={`hwasun:calendar-pins:${projectId}:${userId}`}
          selectionStorageKey={`hwasun:staff-duty-calendar-date:${projectId}:${userId}`}
          memoScope={{ client, projectId, revision: referenceRevision }}
          onRemoveTaskMemo={task => task.metadata && !task.completedAt
            ? editDetails(task, { metadata: { ...task.metadata, memo: "" } }) : Promise.resolve(false)}
          canEditQuick={canEditRailTask} onEditQuick={editRailTask}
          canToggleQuickDate={task => !teamOnly && (task.kind === "template" ? canCreateForSelf : !!task.canPlace)}
          onToggleQuickDate={toggleRailDate} onRecordDay={recordDay}
          onToggleQuickRecurring={toggleRailRepeat}
          canToggleQuickRecurring={canToggleRailRepeat}
          onCreateRecurring={canCreateForSelf && !teamOnly ? (opener, date) => {
            setWriteError("");
            setRepeatCreate({ creating: false, title: "", opener, date, initialDate:date, shape: "dot", placement: "manual" });
          } : undefined}
          onReuseQuick={canCreateForSelf ? reuseFromCalendar : undefined}
          canReuseQuick={task => task.kind === "template" ? canCreateForSelf && categories.byKey.has(task.id) : !!reusableItem(task)}
          quickFilters={{
            category: <label data-active={!!calendarSection || showPersonalCategories || undefined}
              title={"캘린더 분류 · " + (calendarSection || (showPersonalCategories ? "나의 업무" : "모든 분류"))}>
              <WorkflowActionIcon icon="filter" /><span className="visually-hidden">캘린더 분류</span>
              <select aria-label="캘린더 분류" value={calendarSection || showPersonalCategories ? calendarSectionKey : ""} onChange={event => setCalendarSectionKey(event.currentTarget.value)}>
                <option value="">모든 분류</option>
                <option value={personalFilter}>나의 업무</option>
                {calendarSections.map(section => <option key={section.id} value={section.id}>{section.title}</option>)}
              </select>
            </label>,
            settings: <button type="button" title="나의 업무 설정" aria-label="나의 업무 설정" onClick={event => setCategoryEditor({
                selected: personalCategories.hasDefault ? personalCategories.selected : categoryKeys,
                includeOther: !personalCategories.hasDefault || personalCategories.includeOther,
                favoriteShape: personalCategories.favoriteShape, includeBoardTemplates: personalCategories.includeBoardTemplates, opener: event.currentTarget,
              })}><WorkflowActionIcon icon="settings" /></button>,
            status: defaultsUnavailable && <p className="shared-calendar-defaults-status" role="status">
              직급 배정과 기본값을 불러오지 못했습니다. <button type="button" onClick={onRefreshDefaults}>다시 조회</button>
            </p>
          }}
          canEditDetails={canEditDetails} onEditDetails={(id, childIndex, opener) => openCalendarTask(id, childIndex, opener, "edit")}
          onRegisterDate={manager && !snapshot.assignees.length ? undefined : startFromCalendar} />
      </div>}
      {display === "map" && snapshot && <StaffWorkflowMapEntry key={scope.projectId + "/" + scope.userId} scope={scope} api={workflowApi} dutyApi={api} fileApi={workflowFileApi}
        tasks={calendarTasks} availableTasks={displayTasks} boardEntries={categories.entries} calendarSections={calendarSections} categoryByDuty={categoryByDuty} middleTitles={middleTitles} cases={workflowCases} actorId={userId} canManage={manager}
        includeAll={institution && !assigneeFilter} includeMyCases={!institution && !teamOnly}
        focusDutyId={mapFocus} onFocusDuty={focusMapDuty} onOpenCase={openWorkflow} onOpenDuty={openMappedDuty}
        meetingIds={meetingDutyIds} meetingScope={institution ? assigneeFilter
          ? "담당 " + (snapshot.assignees.find(person => person.id === assigneeFilter)?.name ?? "선택한 담당자")
          : "기관 전체" : teamOnly ? "팀 공유 업무" : "내 업무와 연결 업무"}
        onPreviewDuty={(id, opener) => {
          if (meetingDutyIds.has(id) && active()) openCalendarTask(id, undefined, opener);
        }}
        procedures={categories.procedures} previewProcedures={previewProcedures}
        proceduresUnavailable={proceduresLoading || !!proceduresError} onSaveProcedure={manager ? proceduresApi.saveMap : undefined}
        onProcedureSaved={row => {
          setProcedures(current => [...current.filter(item => item.id !== row.id), row]);
          refreshWorkflows();
        }}
        onRegister={registerFromMap} reloadToken={workflowRevision} onChanged={calendarSaved} onDutiesChanged={refresh}
        onPendingChange={archivePending} active={active} locked={blocked} />}
      {display === "archive" && <>
        {snapshot && <StaffPurchaseFinanceQueue api={workflowApi.purchase} flowApi={workflowApi} fileApi={workflowFileApi}
          active={active} actorId={userId} reloadToken={workflowRevision} />}
        <StaffWorkflowArchive categoryByDuty={categoryByDuty} canUseForms={canUseForms} tasks={calendarTasks} cases={workflowCases} loading={workflowLoading} loadError={workflowError} client={client} scope={scope}
          active={active} canManage={manager} onChanged={workflowChanged} requestedCaseId={requestedCase}
          inbox={snapshot ? { locked: saving || !!attempt, reloadToken: workflowRevision, onOpenCase: openWorkflow } : undefined}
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
      {snapshot && display === "roadmap" && <JanuaryRoadmap key={projectId + "/" + userId} scope={scope} client={client} onPlanSaved={refreshOtherWindow}
        tasks={listTasks} availableTasks={displayTasks} today={today} people={manager ? snapshot.assignees : undefined}
        blocked={blocked || tabLocked} onReview={reviewJanuaryPlan} onDetail={openCalendarTask} />}
      {snapshot && display === "category" && <SharedDutyCategoryReview tasks={visibleTasks} categories={editableSections}
        categoryByDuty={categoryByDuty} quickCategories={quickCategories} today={today} busy={blocked || proceduresLoading} error={writeError}
        canEdit={canEditDetails} onChoose={(task, childIndex, section) => editDetails(task, { section }, childIndex)} />}
      {snapshot && display === "list" && <div className="shared-duty-groups duty-ledger">
        <DutyCompletionList key={JSON.stringify([projectId, userId, range, assigneeFilter])}
          records={completionRecords} panel={completedPanel} sectionByDuty={categoryByDuty}
          pendingCount={pendingCount} jumpToPending={() => {
            pendingHeading.current?.focus({ preventScroll: true });
            pendingHeading.current?.scrollIntoView({ block:"start" });
          }}
          renderRecord={record => <CompletedDutyRecord key={record.task.id + "/" + (record.childIndex ?? "task")} record={record}
            entry={workflows.get(record.task.id)} section={categoryByDuty.get(record.task.id)}
            read={workflowApi.get} loading={workflowLoading} loadError={workflowError} blocked={blocked}
            openDetail={openCalendarTask} openWorkflow={openWorkflow} />} />
        <h3 className="duty-active-heading" ref={pendingHeading} tabIndex={-1}>진행 중인 업무 <small>{pendingCount}건</small></h3>
        {headings.slice(0, 4).map((heading, index) => (index === 0 || grouped[index].length > 0) && <section key={heading}
          className={"shared-duty-group" + (index === 2 ? " duty-late-group" : "")} aria-label={heading}>
          <header><h3>{heading}</h3><span>{grouped[index].length}건</span></header>
          <TaskList tasks={grouped[index]} {...dutyRowProps} />
        </section>)}
        {grouped[4].length > 0 && <details className="shared-duty-group shared-duty-extra">
          <summary>{headings[4]}<span aria-hidden="true">{grouped[4].length}</span></summary>
          <TaskList tasks={grouped[4]} {...dutyRowProps} />
        </details>}
        {!teamScope && !!teamTasks.length && <details className="shared-duty-group shared-duty-extra">
          <summary>팀에서 공유한 업무<span aria-hidden="true">{teamTasks.length}</span></summary>
          <TaskList tasks={teamTasks} {...dutyRowProps} />
        </details>}
      </div>}
    </div>
    </section>
    {drawerTask && availableDrawerChild && <SharedDutyCalendarDrawer key={`${drawerTask.id}:${drawerChild ?? "task"}`}
      occurrenceOn={drawerDate}
      copyHistory={drawerCaseId && drawerChild === undefined && drawerTask.assigneeId === userId ?
        <CalendarCopyOrigin key={drawerCaseId} caseId={drawerCaseId} tasks={calendarTasksById} api={workflowApi}
          fileApi={workflowFileApi} actorId={userId} active={active} dutyAttachmentApi={dutyAttachmentApi}/> : undefined}
      task={drawerTask} childIndex={drawerChild} section={drawerSection ?? dutySection(drawerTask)} middle={middleTitles.get(drawerTask.id)}
      blocked={blocked} saving={saving} error={writeError} trashAvailable={snapshot?.trashAvailable}
      shareAction={drawerChild === undefined && (manager || drawerTask.assigneeId === userId) ?
        manage => <WorkflowActionButton icon="share" label="업무 공유·협조" caption="공유·협조" className="duty-share-trigger"
          data-drawer-action="edit-people"
          aria-haspopup="dialog" disabled={blocked} onClick={event => {
            shareOpener.current = event.currentTarget;
            setShareTarget({ duty: drawerTask, onManage: manage, caseId: drawerCaseId, occurrenceOn: calendarDrawer?.occurrenceOn ?? null,
              repeats: !!drawerTask.calendar?.repeat });
          }} /> : undefined}
      canEdit={canEditDetails(drawerTask, drawerChild)} canDeleteTask={canDeleteTask(drawerTask,drawerChild)} budgetEditable={drawerSummary?.status !== "closed"}
      sections={editableSections} shareTeam={shareTeamFor(drawerTask)}
      initialAction={calendarDrawer?.initialAction} initialDate={calendarDrawer?.initialDate}
      canComplete={!drawerTask.completedAt && !(drawerTask.occurrenceChecks && drawerTask.structure?.checklist.length) && drawerTask.assigneeId === userId && (drawerChild === undefined
        ? !pendingChildren(drawerTask) : !drawerTask.completedSubtasks?.some(entry => entry.index === drawerChild))}
      canReopen={(drawerChild === undefined || !drawerTask.occurrenceChecks) && drawerTask.assigneeId === userId && !!completionRecordAt(drawerTask, drawerChild)}
      canStartWorkflow={drawerTask.assigneeId === userId && !workflowLoading && !workflowError}
      workflowStatus={workflowError || (workflowLoading ? "연결된 업무 절차를 확인하는 중입니다." : undefined)}
      navigation={drawerNavigation} onClose={backCalendarTask} returnFocus={calendarDrawer?.returnFocus}
      favorite={favoriteDetail && {
        day: favoriteDetail.day,
        start: !formOpen && reusableItem(favoriteDetail.task) ? () => {
          closeCalendarTask();
          favoriteDetail.start();
        } : undefined,
      }}
      renderEditor={(close,relations,stage,initialSection) => <SavedDutyEditor holidays={institutionCalendar.holidays} task={drawerTask} index={drawerChild} section={drawerSection ?? dutySection(drawerTask)}
        original={!!favoriteDetail || calendarDrawer?.originalEdit}
        manager={manager} assignees={snapshot?.assignees ?? []} actorName={snapshot?.actorName ?? drawerTask.assigneeName}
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
        entries={categories.entries} client={client} scope={scope} active={active} manager={manager} blocked={blocked}
        onEditDefault={drawerTask.assigneeId === userId && drawerBoardMiddle && categories.byKey.has(boardQuickId(drawerBoardMiddle.source)) && defaults && onSaveDefault &&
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
      onRecordDay={drawerChild === undefined && drawerTask.assigneeId === userId
        ? (date,done,index) => recordDay(drawerTask,date,done,index) : undefined}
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
      skipRevisions={attempt?.receipt && attempt.command.op==="attach" && attempt.command.calendarReuse &&
        !!attempt.stageQueue?.length && !saving ? () => {
          void send(attempt,{...attempt,stageQueue:[]}).then(ok=>{
            if(ok) setFeedback("단계는 저장했습니다. 남은 수정본은 해당 단계에서 확인해 주세요.");
          });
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
        procedures: previewProcedures(drawerTask),
        canStartArchive: drawerTask.assigneeId === userId && !workflowLoading && !workflowError,
        onStartArchive: () => prepareTaskWorkflow(drawerTask), error: writeError,
        retrySave: attempt && !saving ? () => send(attempt, attempt) : undefined,
        onPendingChange: archivePending, onChanged: calendarSaved }}
      connections={drawerChild === undefined && <DutyAttachmentList key={drawerTask.id+":"+workflowRevision} api={dutyAttachmentApi} dutyId={drawerTask.id} />}
      references={drawerChild === undefined && !drawerCaseId && <WorkflowReferenceFiles key={drawerTask.id}
        mode="saved" initiallyOpen dutyId={drawerTask.id} fileApi={workflowFileApi} disabled={blocked} refresh={workflowRevision} />}
      linkedGoals={(dutyCalendarInterval(drawerTask, drawerChild)?.shape === "dot" || drawerTask.calendar?.importance === "low" ||
          dutyDatePlan(drawerTask, drawerChild).recurring || drawerChild !== undefined) &&
          <StaffWorkflowDotLink canShare={manager || drawerTask.assigneeId === userId} onOpenCase={(id,stepKey,opener) => drawerNavigation.current?.(() => {
            inlineOpener.current=opener;
            setInlineWorkflow({taskId:drawerTask.id,caseId:id,stepKey,mode:"archive"});
          })} api={workflowApi} fileApi={workflowFileApi} task={drawerTask} childIndex={drawerChild}
            occurrenceOn={calendarDrawer?.occurrenceOn ?? null} cases={workflowCases} locked={blocked} onPendingChange={archivePending} reloadToken={workflowRevision}
            onChanged={calendarSaved} />}
      retryWorkflow={workflowError && !workflowLoading ? refreshWorkflows : undefined}
      reuse={previousDuties.length && !workflowError ? {
        api:copyReader, date:drawerTask.dueOn ?? today, sources:previousDuties,
        apply:({sourceId, revision, plan},stageQueue)=>send({title:drawerTask.title,stageQueue,command:{
          op:"attach",dutyId:drawerTask.id,category:plan.category,year:plan.year,
          calendarReuse:{sourceId,revision,dutyRevision:drawerTask.revision ?? 1,plan},
        }}),
      } : undefined}
      onStartWorkflow={() => prepareTaskWorkflow(drawerTask)}
      onOpenMap={() => openMap(drawerTask.id)}
      onOpenArchive={drawerCaseId ? () => { closeCalendarTask(); openWorkflow(drawerCaseId); } : undefined}
      workflow={drawerCaseId ? {
        id: drawerCaseId, tasks: calendarTasks, categoryByDuty, cases: workflowCases, relatedCases: drawerRelatedCases,
        onOpenMap: (id, node) => drawerNavigation.current?.(() => openMap(id, node)),
        onOpenSavedMaterial: fileId => drawerNavigation.current?.(() => {
          openWorkflow(drawerCaseId, undefined, fileId);
          closeCalendarTask();
        }),
        initialStepTitle: drawerChild === undefined ? undefined : drawerTask.structure?.checklist[drawerChild]?.title,
        initialStepKey: calendarDrawer.initialStepKey,
        dotOccurrenceOn: dutyDatePlan(drawerTask, drawerChild).recurring ? calendarDrawer.occurrenceOn ?? null : null,
        client, scope, active, canManage: manager,
        reloadToken: detailRevision, onChanged: drawerChanged,
        onPendingChange: archivePending, onCompleteWork: completeArchivedWork,
      } : undefined} />}
    {shareTarget && <DutyShareForm key={shareTarget.duty.id} api={workflowApi} fileApi={workflowFileApi} canManage={manager} {...shareTarget}
      actorId={userId} recipients={snapshot?.assignees ?? []} onClose={closeShare} onShared={(shared, summary) => {
        if (!active()) return;
        setFeedback(summary ?? (shared === "dot" ? "선택한 점 업무를 맡겼습니다." : "업무를 공유했습니다."));
        refreshCollaborationInbox();
        notifyCalendarSaved(scope);
        refreshDuties();
        closeShare();
      }} />}
    {inlineWorkflow && inlineTask && (inlineCaseId
      ? <StaffWorkflowCaseDialog categoryByDuty={categoryByDuty} key={inlineCaseId} id={inlineCaseId} mode={inlineWorkflow.mode} cases={workflowCases}
        dutyAttachmentApi={dutyAttachmentApi} tasks={calendarTasks} relatedCases={relatedCases} initialStepKey={inlineWorkflow.stepKey} initialStepTitle={inlineWorkflow.childTitle} client={client} scope={scope} active={active} canManage={manager}
        reloadToken={revision} onChanged={workflowChanged} onPendingChange={archivePending} onCompleteWork={completeArchivedWork}
        onClose={closeInlineWorkflow} onOpenMap={openMap} />
      : <StaffWorkflowSetupDialog task={inlineTask} section={dutySection(inlineTask)} mode={inlineWorkflow.mode} childTitle={inlineWorkflow.childTitle}
        procedures={previewProcedures(inlineTask)}
        relatedCases={relatedCases} loading={workflowLoading} saving={saving} error={writeError || workflowError} retry={!!attempt}
        onClose={closeInlineWorkflow}
        onOpenPast={caseId => setInlineWorkflow(current => current && { ...current, caseId, mode: "archive" })}
        onPrepare={() => {
          if (attempt) { void send(attempt, attempt); return; }
          prepareTaskWorkflow(inlineTask);
        }} />)}
    </section>
  </AttachUndoContext.Provider>;
}
