import { academicCalendarBadges, institutionCalendarBadge, serviceCalendarBadges, type InstitutionEvent } from "./institution-calendar";
import { createDutySearch } from "./shared-duty-search";
import { InboxCalendarContext, useInboxFollowUps, type InboxCalendar } from "./workflow-inbox-calendar";
import type { CalendarWindowFilters } from "./shared-duty-calendar-filter-transfer";
import { CalendarWindowLink, readCalendarView, type WindowCalendarRange } from "./shared-duty-calendar-window";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { defaultSharedDutyCalendar, type DutyBandScope, type SharedDuty, type SharedDutyCalendarSettings, type SharedDutyList, type SharedDutyStructure } from "./shared-staff-duty-api";
import {
  CalendarTaskContext, CalendarTaskDialog, CalendarTaskMenu,
  type CalendarHistoryItem, type CalendarTaskAction,
} from "./shared-duty-calendar-actions";
import { WorkflowActionIcon } from "./workflow-action-button";
import { workflowSectionKey } from "./staff-workflow-model";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import { recordedDutyTitles } from "./shared-duty-board-defaults";
import type { CalendarTimelineSource } from "./shared-duty-calendar-timeline";
import { calendarWeekStart } from "./staff-duty-calendar-days";
import { calendarOccurrenceDates, compareDotPriority, dutyCalendarOccurrences, dutyDatePlan, layoutCalendarWeek, type CalendarInterval } from "./shared-duty-calendar-layout";
import { seoulToday } from "./directory-presentation";
import { institutionLogoUrl } from "./institution-brand";
import { opsDate } from "./operations-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { CalendarShareMark } from "./shared-duty-calendar-share-mark";
import { CalendarSharedSummary, calendarSharedSources, receivedCalendarRows } from "./shared-duty-calendar-summary";
import { CalendarOverflowPopover } from "./shared-duty-calendar-overflow";
import { CalendarMemoDialog, CalendarMemoMarker, useCalendarMemos, type CalendarMemoScope } from "./shared-duty-calendar-memos";
import { CalendarQuickRail, calendarTemplateDragType } from "./shared-duty-calendar-quick-rail";
import { CalendarSidebar, calendarCooperationInboxRequested, calendarSharedInboxRequested } from "./shared-duty-calendar-sidebar";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import type { DutyHistoryIsolation, FavoriteDutyShape } from "./shared-duty-personal-categories";
import { boardQuickId } from "./shared-duty-board-defaults";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { useCalendarRows } from "./shared-duty-calendar-dot-plans";
import { calendarStageDirections, type StageDirection, calendarCooperation, isDotCooperation, calendarDotSignals, calendarDotPriority, dotDeadlineLabel, matchesCalendarSignals, noSignalFilters, type CalendarSignalFilters } from "./shared-duty-calendar-signals";
import { CalendarSignalControls, DeadlineSymbol, DotSymbol } from "./shared-duty-calendar-signal-controls";
import { dutyBudgetBadge } from "./shared-duty-metadata";
import { dutyBandPalette, dutyBandScope, dutyBandScopeForTeam, dutyOwnerLabel, resolveDutyCalendarColor } from "./shared-duty-calendar-colors";
import type { WorkflowDotExpense } from "./staff-workflow-dot-expense";
import { openDotAssignment } from "./workflow-dot-assignment-events";
import "./shared-duty-calendar.css";

export type { CalendarQuickTask } from "./shared-duty-calendar-suggestions";

type Mode = "month" | "week";
type WorkflowIntent = "archive" | "evidence";
type Props = {
  institutionEvents?: readonly InstitutionEvent[];
  onInstitutionEvent?: (event:InstitutionEvent)=>void;
  onPeriodChange?: (start:string,end:string)=>void;
  focusToggle?: ReactNode;
  scopeControls?: ReactNode;
  onFindMaterials?: (query: string, opener: HTMLButtonElement) => void;
  sharedStageHelpTasks?: readonly SharedDuty[];
  sharedTasks?: readonly SharedDuty[];
  onShowShared?: () => void;
  loadStageHelp?: () => Promise<StageHelpRequest[]>;
  loadDotPlans?: () => Promise<WorkflowDotPlan[]>;
  dotRevision?: number;
  actorTeam?: string | null;
  assignees?: SharedDutyList["assignees"];
  tasks: readonly SharedDuty[];
  today: string;
  actorId: string;
  busy: boolean;
  saving?: boolean;
  actionError?: string;
  categoryByDuty?: ReadonlyMap<string, string>;
  middleTitles?: ReadonlyMap<string, string>;
  categoryFilter?: string;
  filterTask?: (task: SharedDuty, childIndex?: number) => boolean;
  quickFilters?: ReactNode;
  handoffInbox?: ReactNode;
  cooperationInbox?: ReactNode;
  pinStorageKey?: string;
  historyIsolation?: DutyHistoryIsolation;
  selectionStorageKey?: string;
  windowRange?: WindowCalendarRange;
  windowFilters?: CalendarWindowFilters;
  personalFilterActive?: boolean;
  requestedDay?: { date: string };
  memoScope?: CalendarMemoScope;
  categoryHistory?: ReadonlyMap<string, readonly CalendarHistoryItem[]>;
  onComplete: (task: SharedDuty, childIndex?: number) => void | Promise<boolean | void>;
  canEditTask?: (task: SharedDuty, childIndex?: number) => boolean;
  canDeleteTask?: (task: SharedDuty, childIndex?: number) => boolean;
  onEditCalendar?: (task: SharedDuty, settings: SharedDutyCalendarSettings) => Promise<boolean>;
  recentColors?: readonly string[];
  trashAvailable?: boolean;
  onDeleteTask?: (task: SharedDuty, childIndex?: number) => Promise<boolean>;
  timeline?: CalendarTimelineSource;
  onOpenWorkflow?: (id: string, mode: WorkflowIntent, childIndex?: number, opener?: HTMLButtonElement) => void;
  quickCategories?: readonly CalendarQuickCategory[];
  favoriteShape?: FavoriteDutyShape;
  recurringQuickCategories?: readonly CalendarQuickCategory[];
  canEditQuick?: (task: CalendarQuickTask) => boolean;
  canReuseQuick?: (task: CalendarQuickTask) => boolean;
  onReuseQuick?: (task: CalendarQuickTask, date: string, opener: HTMLButtonElement, customize?: boolean) => void;
  onEditQuick?: (task: CalendarQuickTask, opener: HTMLElement) => void;
  canToggleQuickDate?: (task: CalendarQuickTask) => boolean;
  onToggleQuickDate?: (task: CalendarQuickTask, date: string, present: boolean) => void;
  canToggleQuickRecurring?: (task: CalendarQuickTask) => boolean;
  onToggleQuickRecurring?: (task: CalendarQuickTask) => void;
  onCreateRecurring?: (opener: HTMLElement, date: string) => void;
  onRegisterDate?: (date: string, shape?: "bar" | "dot", templateId?: string, opener?: HTMLElement) => void;
  onOpenTask?: (taskId: string, childIndex: number | undefined, opener: HTMLElement, occurrenceOn?: string, action?: "delete" | "stage") => void;
  onPlaceExisting?: (taskId: string, childIndex: number | undefined, date: string, opener: HTMLElement) => void;
  onEditDetails?: (taskId: string, childIndex: number | undefined, opener: HTMLElement) => void;
  canEditDetails?: (task: SharedDuty, childIndex?: number) => boolean;
};
type CalendarEntry = {
  stageDirection?: StageDirection;
  plan?: WorkflowDotPlan;
  task: SharedDuty;
  childIndex?: number;
  occurrence?: Pick<CalendarInterval, "occurrenceOn" | "dueOn">;
  title: string;
  workType: SharedDutyStructure["workType"];
  done: boolean;
};
type TaskTrigger = { entry: CalendarEntry; date: string; key: string; button: HTMLButtonElement; ribbon?: boolean };
type TaskDialog = { trigger: TaskTrigger; action: CalendarTaskAction };
type MemoEdit = {
  date: string;
  original: string | null;
  scope: NonNullable<ReturnType<typeof useCalendarMemos>["scope"]>;
  opener: HTMLButtonElement;
};

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const workTypeLabels = { primary: "주업무", secondary: "부업무" } as const;
const monthFormat = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", timeZone: "UTC" });
const datedYear = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full", timeZone: "UTC" });
const noHistory: readonly CalendarHistoryItem[] = [];
const headerDotLimit = 4;
const ribbonScopeOrder = Object.keys(dutyBandPalette) as DutyBandScope[];

function restoreDate(key?: string) {
  if (!key) return null;
  try {
    const date = window.sessionStorage.getItem(key);
    return opsDate(date) ? date : null;
  } catch { return null; }
}

function dateAtMonthOffset(value: string, offset: number) {
  const month = new Date(value.slice(0, 7) + "-01T00:00:00Z");
  month.setUTCMonth(month.getUTCMonth() + offset);
  return month.toISOString().slice(0, 10);
}

function range(date: string, mode: Mode) {
  if (mode === "week") {
    const start = calendarWeekStart(date);
    return { start, end: dutyDateAdd(start, 6) };
  }
  const start = calendarWeekStart(dateAtMonthOffset(date, 0));
  const last = dutyDateAdd(dateAtMonthOffset(date, 1), -1);
  return { start, end: dutyDateAdd(calendarWeekStart(last), 6) };
}

function entryKey(entry: CalendarEntry) {
  const key = entry.childIndex === undefined ? entry.task.id : entry.task.id + ":" + entry.childIndex;
  return entry.occurrence?.occurrenceOn ? key + ":" + entry.occurrence.occurrenceOn : key;
}

function calendarEntries(task: SharedDuty, includeParent = false): CalendarEntry[] {
  const parent = { task, title: task.title, workType: task.structure?.workType ?? null, done: !!task.completedAt };
  const children = task.structure?.checklist;
  if (!children?.length) return [parent];
  const completed = new Set(task.completedSubtasks?.map(item => item.index));
  const entries = children.map((child, childIndex) => ({
    task, childIndex, title: child.title, workType: child.workType,
    done: !!task.completedAt || completed.has(childIndex),
  }));
  return includeParent ? [parent, ...entries] : entries;
}

function scopedDotEntry(plan: WorkflowDotPlan, parent: SharedDuty | undefined): CalendarEntry {
  const task: SharedDuty = {
    id: plan.id, title: plan.dotTitle, assigneeId: plan.assigneeId ?? plan.requesterId,
    assigneeName: plan.assigneeName ?? plan.requesterName, assignedByName: plan.requesterName,
    assignedAt: "", completedAt: null, completedByName: null, dueOn: plan.dueOn,
    metadata: plan.metadata, revision: plan.revision, structure: null, visibility: "private",
    calendar: { ...defaultSharedDutyCalendar, importance: "low", startOn: plan.startOn,
      color: parent ? resolveDutyCalendarColor(parent.calendar, parent.id) : plan.color },
  };
  return { task, plan, title: plan.dotTitle, done: plan.done, workType: null };
}

function signals(entry: CalendarEntry, today: string, actorId: string) {
  return calendarDotSignals(entryDates(entry).dueOn, today, entry.done, actorId, entry.plan?.requesterId, entry.plan?.assigneeId, entry.stageDirection);
}

function projectEntry(entry: CalendarEntry, start: string, end: string, signalFilters: CalendarSignalFilters, today: string, actorId: string) {
  const explicitOnly = entry.childIndex === undefined && !!entry.task.structure?.checklist.some(child => !child.schedule && child.childKind !== "dot");
  const completedAt = entry.task.completedSubtasks?.find(item => item.index === entry.childIndex)?.completedAt ?? entry.task.completedAt;
  const completedOn = completedAt ? seoulToday(new Date(completedAt)) : null;
  return dutyCalendarOccurrences(entry.task, entry.childIndex, { start, end }, completedOn, explicitOnly)
    .flatMap(interval => {
      const occurrence = interval.occurrenceOn ? { ...entry, occurrence: interval } : entry;
      const state = signals(occurrence, today, actorId);
      if (!matchesCalendarSignals(signalFilters, entry.task.metadata?.leadTeam ?? null, state)) return [];
      return [{ entry: occurrence, interval: { ...interval, dotPriority: calendarDotPriority(state, entry.done), overdue: state.deadline === "overdue" }, done: entry.done }];
    });
}

function entriesOnDate(rows: ReturnType<typeof projectEntry>, date: string) {
  return rows.filter(({ interval }) => date >= interval.from && date <= interval.through)
    .sort((left, right) => Number(left.done) - Number(right.done)
      || Number(left.interval.shape === "dot") - Number(right.interval.shape === "dot")
      || (left.interval.shape === "dot" ? compareDotPriority(left.interval, right.interval) : 0)
      || Number(!!right.interval.shared) - Number(!!left.interval.shared)
      || Number(right.interval.importance === "high") - Number(left.interval.importance === "high")
      || (left.interval.dueOn ?? "9999").localeCompare(right.interval.dueOn ?? "9999")
      || left.entry.title.localeCompare(right.entry.title, "ko"));
}

function dotExpensePairs(entry: CalendarEntry): WorkflowDotExpense[] {
  if (entry.plan) return entry.plan.expense ? [entry.plan.expense] : [];
  if (entry.childIndex !== undefined || !entry.task.dotExpenses?.length) return [];
  const pairs = new Map(entry.task.dotExpenses.map(expense => [dotExpenseLabel(expense), expense]));
  return [...pairs.values()];
}

function dotExpenseLabel({ budgetSource, paymentMethod }: WorkflowDotExpense) {
  return `${budgetSource}·${paymentMethod}`;
}

function dotExpenseSummary(entry: CalendarEntry) {
  return dotExpensePairs(entry).map(dotExpenseLabel).join(", ");
}

function calendarExpenseBadge(budget: Parameters<typeof dutyBudgetBadge>[0]) {
  return budget?.expenditure === true ? dutyBudgetBadge(budget).split("·").filter(part => part !== "미정").join("·") : "";
}

function calendarExpenseSummary(budget: Parameters<typeof dutyBudgetBadge>[0]) {
  if (budget?.expenditure !== true) return "";
  const amount = budget.amount == null ? "" : budget.amount.toLocaleString("ko-KR") + "원";
  return ["지출 있음", budget.budgetSource, budget.paymentMethod, amount].filter(Boolean).join(" · ");
}

function entrySummary(entry: CalendarEntry, today: string, actorId: string) {
  const state = signals(entry, today, actorId);
  const cooperation = calendarCooperation(entry.plan, actorId);
  const expenses = dotExpenseSummary(entry);
  const budget = entry.plan?.expenseSuppressed ? "" : calendarExpenseSummary(entry.task.metadata);
  return [entry.plan && [entry.plan.caseTitle, entry.plan.stepTitle].filter(Boolean).join(" › "),
    entry.task.metadata?.leadTeam, entry.stageDirection && "단계 전체 협조", cooperation && [cooperation.direction, cooperation.status].join(" · "), dotDeadlineLabel(state),
    expenses ? "점 업무 지출 " + expenses : budget && "예산 " + budget].filter(Boolean).join(" · ");
}

function fromTrigger(trigger: TaskTrigger, tasks: readonly SharedDuty[]) {
  const task = tasks.find(item => item.id === trigger.entry.task.id);
  if (!task) return undefined;
  const current = calendarEntries(task, true).find(entry => entry.childIndex === trigger.entry.childIndex);
  return current && trigger.entry.occurrence ? { ...current, occurrence: trigger.entry.occurrence } : current;
}

function entryDates({ task, childIndex, occurrence }: CalendarEntry) {
  return calendarOccurrenceDates(dutyDatePlan(task, childIndex), occurrence);
}

function calendarContextTask(entry: CalendarEntry): SharedDuty {
  const { task, childIndex, occurrence } = entry;
  if (!occurrence && (childIndex === undefined || !task.structure?.checklist[childIndex]?.schedule)) return task;
  const { startOn, dueOn, recurring } = entryDates(entry);
  return { ...task, dueOn, calendar: { ...defaultSharedDutyCalendar, ...task.calendar, startOn, recurring } };
}

function entryCategory({ task, childIndex }: CalendarEntry, categories?: ReadonlyMap<string, string>) {
  const childSection = childIndex !== undefined ? task.structure?.checklist[childIndex]?.section : undefined;
  return childSection?.trim() || categories?.get(task.id)?.trim() || task.structure?.section?.trim();
}

function OverflowTaskRow({ entry, summary, middle, shape, bandLabel, shared, collapsed, actorId, open }: {
  middle?: string;
  summary: string;
  entry: CalendarEntry; shape: "bar" | "dot"; bandLabel?: string; shared?: boolean; collapsed: boolean; actorId: string; open: () => void;
}) {
  const kindId = useId();
  const contextId = useId();
  const cooperation = calendarCooperation(entry.plan, actorId);
  const { dueOn, startOn } = entryDates(entry);
  const shownDate = cooperation ? cooperation.date : dueOn ?? startOn;
  const dateLabel = cooperation?.dateLabel ?? (!dueOn && startOn ? "시작" : "마감");
  return <li data-calendar-overflow-item={entryKey(entry)} data-overflow-hidden={collapsed || undefined}>
    <button type="button" aria-label={"업무 상세 보기 · " + entry.title}
      aria-describedby={kindId + " " + contextId} onClick={open}>
      <span className="shared-calendar-overflow-title">
        <span className="shared-calendar-overflow-kind" id={kindId}>
          <span className="shared-calendar-overflow-shape" data-shape={shape}>{shape === "dot" ? "점" : "띠"}</span>
          {shared && <CalendarShareMark place="overflow" />}
          {bandLabel && <span>{bandLabel}</span>}
        </span>
        <strong>{entry.title}</strong>
      </span>
      <span className="shared-calendar-overflow-context" id={contextId}>
        {middle && <span className="shared-calendar-overflow-parent">중분류 {middle}</span>}
        {collapsed && <span className="shared-calendar-overflow-hidden">접힌 일정</span>}
        {!cooperation && <span className="shared-calendar-overflow-status" data-completed={entry.done}>{entry.done ? "완료" : "진행 중"}</span>}
        {cooperation?.direction === "받은 협조" ? <span>요청자 {cooperation.requesterName}</span>
          : <span>{cooperation ? "협조 담당" : "담당"} {dutyAssigneeLabel(entry.task)}</span>}
        <span>{summary}</span>
        <span>{dateLabel} {shownDate ? <time dateTime={shownDate}>{shownDate}</time> : "미정"}</span>
      </span>
    </button>
  </li>;
}

function DutyAgendaRow({ entry, actorId, today, category, middle, triggerProps, menuProps, canEdit, onEdit, busy }: {
  entry: CalendarEntry;
  actorId: string;
  today: string;
  category?: string;
  middle?: string;
  triggerProps: ButtonHTMLAttributes<HTMLButtonElement>;
  menuProps?: ButtonHTMLAttributes<HTMLButtonElement>;
  canEdit?: Props["canEditDetails"];
  onEdit?: Props["onEditDetails"];
  busy: boolean;
}) {
  const { task, title, workType, done, childIndex, plan } = entry;
  const ownerLabel = dutyOwnerLabel(task);
  const child = childIndex !== undefined;
  const { dueOn, startOn } = entryDates(entry);
  const cooperation = calendarCooperation(plan, actorId);
  const received = cooperation?.direction === "받은 협조";
  const expenses = dotExpenseSummary(entry);
  const budget = plan?.expenseSuppressed ? "" : calendarExpenseSummary(task.metadata);
  const shownDate = cooperation ? cooperation.date : dueOn ?? startOn;
  const deadline = cooperation ? null : signals(entry, today, actorId);
  const deadlineLabel = deadline && dotDeadlineLabel(deadline);
  const dateLabel = cooperation?.dateLabel ?? (!dueOn && startOn ? "시작" : "마감");
  const nameId = useId();
  const showMiddle = middle && (child || title !== middle);
  const editable = !plan && !!onEdit && !!canEdit?.(task, childIndex);
  const editParent = child && !!onEdit && !!canEdit?.(task);
  const recorded = recordedDutyTitles(task, childIndex);
  const subtaskSummary = !child && (recorded.length > 1 || recorded.length === 1 && recorded[0] !== title) && recorded.join(" · ");
  return <li className="shared-duty-calendar-task" data-work-type={workType ?? undefined} data-completed={done || undefined}
    data-agenda-task={task.id} data-agenda-child={childIndex}>
    <div className="shared-duty-calendar-task-line">
      <div className="shared-agenda-title-line">
        {task.visibility === "team" && <CalendarShareMark place="agenda" />}
        <button type="button" className="shared-duty-calendar-task-trigger" {...triggerProps}>
          <span id={nameId}>{title}</span>
        </button>
        {cooperation && <span className="shared-agenda-cooperation">{cooperation.direction}</span>}
        {done && !cooperation && <span className="shared-duty-completed">완료</span>}
        {!done && task.calendar?.importance === "high" && <span className="shared-agenda-importance">중요</span>}
        {workType && <span className="shared-duty-work-type" data-work-type={workType}>{workTypeLabels[workType]}</span>}
      </div>
      {(editable || menuProps) && <div className="shared-agenda-actions">
        {editable && <button type="button" className="shared-agenda-edit" data-agenda-edit="entry" aria-describedby={nameId}
          title="업무 정보 수정" aria-label="업무 정보 수정" disabled={busy}
          onClick={event => onEdit?.(task.id, childIndex, event.currentTarget)}><WorkflowActionIcon icon="edit" /></button>}
        {menuProps && <button type="button" className="shared-calendar-agenda-menu" title="업무 메뉴" {...menuProps}><WorkflowActionIcon icon="more" /></button>}
      </div>}
    </div>
    <dl className="shared-agenda-facts">
      {cooperation && <div><dt>상태</dt><dd>{cooperation.status}</dd></div>}
      <div><dt>{received ? "요청자" : cooperation ? "협조 담당" : "담당"}</dt>
        <dd>{received ? cooperation.requesterName : dutyAssigneeLabel(task)}</dd></div>
      <div><dt>{dateLabel}</dt>
        <dd>{shownDate ? <time dateTime={shownDate}>{shortDate.format(new Date(shownDate))}</time> : "미정"}
          {deadlineLabel && <span className="shared-agenda-deadline" data-deadline={deadline?.deadline}>{deadlineLabel}</span>}</dd></div>
    </dl>
    <dl className="shared-agenda-context">
      {(category || middle) && <div>
        <dt>분류</dt><dd id={editParent ? nameId + "-category" : undefined}>
          {category && <span data-agenda-category="">{category}</span>}
          {category && showMiddle && <span aria-hidden="true"> › </span>}
          {showMiddle && <span>{middle}</span>}
          {!category && !showMiddle && <span>{middle}</span>}
        </dd>
      </div>}
      {plan && <div><dt>연결 업무</dt><dd>{plan.caseTitle} › {plan.stepTitle}</dd></div>}
      {ownerLabel && <div><dt>주관</dt><dd>{ownerLabel}</dd></div>}
      {(expenses || budget) && <div><dt>{expenses ? "점 업무 지출" : "예산"}</dt><dd>{expenses || budget}</dd></div>}
      {subtaskSummary && <div><dt>하위업무</dt><dd>{subtaskSummary}</dd></div>}
    </dl>
    {editParent && <button type="button" className="shared-agenda-parent-edit" data-agenda-edit="parent"
      aria-describedby={category || middle ? nameId + "-category" : nameId} disabled={busy}
      onClick={event => onEdit?.(task.id, undefined, event.currentTarget)}>
      등록 업무 수정
    </button>}
  </li>;
}

function keepToolbarFocusVisible(target: HTMLElement) {
  if (!target.matches(":focus-visible") || target.closest("[data-calendar-focus]")) return;
  // The fixed navigation sits inside the browser viewport. Native tab scrolling misses it.
  const bottom = target.closest(".admin-app")?.querySelector(".admin-mobile-nav")?.getBoundingClientRect();
  if (!bottom?.height) return;
  const overlap = target.getBoundingClientRect().bottom - bottom.top;
  if (overlap > -4) window.scrollBy({ top: Math.ceil(overlap + 4), behavior: "instant" });
}

export function SharedDutyCalendar({ institutionEvents, onInstitutionEvent, onPeriodChange, focusToggle, scopeControls, onFindMaterials, sharedTasks, sharedStageHelpTasks, onShowShared, loadStageHelp, loadDotPlans, dotRevision = 0, actorTeam, assignees, tasks, today, actorId, busy, saving = false, actionError, categoryHistory, onComplete, recentColors,
  categoryByDuty, middleTitles, categoryFilter, filterTask, quickFilters, handoffInbox, cooperationInbox, pinStorageKey, selectionStorageKey, windowRange, windowFilters, personalFilterActive = false, requestedDay, memoScope, canEditTask, canDeleteTask,
  onEditCalendar, onDeleteTask, trashAvailable, timeline, onOpenWorkflow, onRegisterDate, quickCategories, favoriteShape, historyIsolation, recurringQuickCategories, canEditQuick, onEditQuick, onReuseQuick, canReuseQuick,
  canToggleQuickDate, onToggleQuickDate, canToggleQuickRecurring, onToggleQuickRecurring, onCreateRecurring,
  onOpenTask, onPlaceExisting, canEditDetails, onEditDetails }: Props) {
  const [initialView] = useState(() => readCalendarView(window.location.href));
  const [mode, setMode] = useState<Mode>(initialView.mode ?? "month");
  const [signalFilters, setSignalFilters] = useState(windowFilters?.signals ?? noSignalFilters);
  const planList = useCalendarRows(loadDotPlans, dotRevision);
  const stageList = useCalendarRows(loadStageHelp, dotRevision, stageHelpChanged);
  const stageDirection = useMemo(() => calendarStageDirections(stageList.plans, actorId), [stageList.plans, actorId]);
  const [search, setSearch] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState(() => ({ key: selectionStorageKey, date: initialView.date ?? restoreDate(selectionStorageKey) }));
  const [menu, setMenu] = useState<TaskTrigger | null>(null);
  const [hint, setHint] = useState<TaskTrigger | null>(null);
  const [dialog, setDialog] = useState<TaskDialog | null>(null);
  const [pickerDate, setPickerDate] = useState<string | null>(null);
  const memo = useCalendarMemos(memoScope, actorId, busy);
  const [memoEdit, setMemoEdit] = useState<MemoEdit | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const dragSource = useRef<CalendarQuickTask | null>(null);
  const pickerHost = useRef<HTMLDivElement>(null);
  const pickerId = useId();
  const [overflow, setOverflow] = useState<{
    value: string; scope: "dots" | "all"; anchor: HTMLButtonElement; source: readonly SharedDuty[];
  } | null>(null);
  const overflowId = useId();
  const date = (selection.key === selectionStorageKey ? selection.date : restoreDate(selectionStorageKey)) ?? today;
  const compactSummary = useRef<HTMLDivElement>(null);
  const agendaId = useId();
  const [cooperationDetailHost, setCooperationDetailHost] = useState<HTMLDivElement | null>(null);
  const agendaHeadingId = useId();
  const menuId = useId();
  const hintId = useId();
  const board = useRef<HTMLDivElement>(null);
  const printDate = useRef<HTMLTimeElement>(null);
  useEffect(() => {
    const updatePrintDate = () => {
      const date = printDate.current;
      if (!date) return;
      date.dateTime = seoulToday(new Date());
      date.textContent = date.dateTime;
    };
    window.addEventListener("beforeprint", updatePrintDate);
    return () => window.removeEventListener("beforeprint", updatePrintDate);
  }, []);
  const days = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = board.current;
    const topbar = element?.closest(".admin-app")?.querySelector<HTMLElement>(".admin-topbar");
    if (!element || !topbar) return;
    const measure = () => element.style.setProperty("--shared-calendar-topbar-height", topbar.getBoundingClientRect().height + "px");
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(topbar);
    return () => resize.disconnect();
  }, []);
  const [compactBoard, setCompactBoard] = useState(false);
  useLayoutEffect(() => {
    const element = board.current;
    if (!element) return;
    // Read the board itself so embedded calendars respond to their available width.
    // Nested size queries on each date cell can force repeated intrinsic grid layout.
    const resize = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (!width) return;
      setCompactBoard(width <= 450);
      const ranges = [
        width <= 840 && "short-labels",
        width > 450 && width <= 740 && "medium",
        width <= 450 && "compact",
        width <= 360 && "small",
      ].filter(Boolean).join(" ");
      if (element.dataset.calendarWidth !== ranges) element.dataset.calendarWidth = ranges;
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  const pendingFocus = useRef(false);
  const hintLeave = useRef<number | undefined>(undefined);
  const quickById = useMemo(() => new Map([...(quickCategories ?? []), ...(recurringQuickCategories ?? [])]
    .flatMap(group => group.tasks.map(task => [task.id, task] as const))), [quickCategories, recurringQuickCategories]);
  const sectionFilter = workflowSectionKey(categoryFilter ?? "");
  const supportsSharedJump = !!onShowShared;
  const { scopedEntries, sentCooperationEntries } = useMemo(() => {
    const ordinary = tasks.flatMap(task => calendarEntries(task, true)).filter(entry => filterTask
      ? filterTask(entry.task, entry.childIndex) : !sectionFilter || workflowSectionKey(entryCategory(entry, categoryByDuty) || "미지정") === sectionFilter);
    const parents = new Map(tasks.map(task => [task.id, task]));
    const sentCooperationEntries = new Map<string, CalendarEntry>();
    const dots = planList.plans.flatMap(plan => {
      const parent = parents.get(plan.dutyId);
      const ownCooperation = isDotCooperation(plan) && (plan.requesterId === actorId || plan.assigneeId === actorId);
      // The authorized DOT row can be shared independently of its parent duty.
      if (windowRange === "team" && !parent && !ownCooperation) return [];
      if (windowFilters?.assignee && plan.requesterId !== windowFilters.assignee && plan.assigneeId !== windowFilters.assignee) return [];
      if (personalFilterActive && plan.requesterId !== actorId && plan.assigneeId !== actorId) return [];
      if (sectionFilter && !personalFilterActive && (!parent || filterTask && !filterTask(parent))) return [];
      const entry = { ...scopedDotEntry(plan, parent), stageDirection: stageDirection(plan) };
      if (supportsSharedJump && windowRange === "mine" && ownCooperation && plan.requesterId === actorId) {
        sentCooperationEntries.set(plan.id, entry);
        return [];
      }
      return [entry];
    });
    return { scopedEntries: [...ordinary, ...dots], sentCooperationEntries };
  }, [tasks, categoryByDuty, sectionFilter, filterTask, planList.plans, stageDirection, actorId, windowRange, windowFilters?.assignee, personalFilterActive, supportsSharedJump]);
  const { start, end } = range(date, mode);
  const scheduled = useMemo(() => scopedEntries.flatMap(entry => projectEntry(entry, start, end, signalFilters, today, actorId)),
    [scopedEntries, start, end, signalFilters, today, actorId]);
  const inboxEntries = useMemo(() => new Map(scopedEntries.filter(entry => entry.childIndex === undefined)
    .map(entry => [(entry.plan ? "dot:" : "duty:") + entry.task.id, entry])), [scopedEntries]);
  const followUps = useInboxFollowUps(selectionStorageKey);
  const reminders = useMemo(() => {
    const byDay = new Map<string, WorkflowDotPlan[]>();
    for (const [id, day] of Object.entries(followUps.dates)) {
      const entry = inboxEntries.get("dot:" + id) ?? sentCooperationEntries.get(id), plan = entry?.plan;
      if (!entry || !plan || !isDotCooperation(plan) || plan.done || (plan.requesterId !== actorId && plan.assigneeId !== actorId)
        || !matchesCalendarSignals(signalFilters, plan.leadTeam, signals(entry, today, actorId))) continue;
      const items = byDay.get(day) ?? [];
      items.push(plan);
      byDay.set(day, items);
    }
    return byDay;
  }, [inboxEntries, sentCooperationEntries, followUps.dates, actorId, signalFilters, today]);
  const [spotlight, setSpotlight] = useState<{ id: string; day: string; waitForScope?: boolean; fallback?: () => void }>();
  const waitingForScope = !!spotlight?.waitForScope && planList.loading;
  const inboxTarget: InboxCalendar["target"] = (kind, id) => {
    const key = kind + ":" + id;
    const sent = kind === "dot" && sentCooperationEntries.get(id);
    if (busy) return;
    const current = inboxEntries.get(key) ?? (sent || undefined);
    const shared = !current && kind === "duty" && supportsSharedJump && windowRange === "mine"
      ? sharedStageHelpTasks?.find(task => task.id === id) : undefined;
    const candidate = shared && calendarEntries(shared, true).find(item => item.childIndex === undefined);
    const visible = candidate && (filterTask ? filterTask(candidate.task) :
      !sectionFilter || workflowSectionKey(entryCategory(candidate, categoryByDuty) || "미지정") === sectionFilter);
    const entry = current ?? (visible ? candidate : undefined);
    if (!entry) return;
    const revealShared = !!sent || !!shared;
    const plan = dutyDatePlan(entry.task);
    const choices = [plan.dueOn, plan.startOn, date, ...(entry.task.datePresence ?? []).filter(item =>
      item.visible && item.childIndex == null).map(item => item.date)];
    for (const day of new Set(choices)) {
      if (!day || !projectEntry(entry, day, day, signalFilters, today, actorId)
        .some(item => item.interval.from <= day && day <= item.interval.through)) continue;
      return { date: day, reveal(fallback) {
        if (revealShared) onShowShared?.();
        selectDate(day);
        setSpotlight({ id: key, day, waitForScope: revealShared, fallback });
      } };
    }
  };
  useLayoutEffect(() => {
    if (!spotlight || waitingForScope) return;
    let marked: HTMLElement | undefined;
    let timer: number | undefined;
    const frame = requestAnimationFrame(() => {
      const selector = '[data-inbox-identity="' + CSS.escape(spotlight.id) + '"][data-inbox-day="' + CSS.escape(spotlight.day) + '"]';
      const elements = Array.from(board.current?.querySelectorAll<HTMLElement>(selector) ?? [])
        .filter(element => element.offsetWidth && element.offsetHeight);
      marked = elements.find(element => element.classList.contains("shared-duty-calendar-preview")) ?? elements[0];
      if (!marked) { setSpotlight(undefined); spotlight.fallback?.(); return; }
      marked.dataset.inboxHighlight = "";
      marked.focus({ preventScroll: true });
      marked.scrollIntoView({ block: "center", inline: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      timer = window.setTimeout(() => setSpotlight(undefined), 1300);
    });
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timer); if (marked) delete marked.dataset.inboxHighlight; };
  }, [spotlight, waitingForScope]);

  const matchesSearch = useMemo(() => createDutySearch(search), [search]);
  const searchResults = useMemo(() => matchesSearch ? scopedEntries.filter(entry =>
    matchesCalendarSignals(signalFilters, entry.task.metadata?.leadTeam ?? null, signals(entry, today, actorId)) &&
    matchesSearch(entry.title, entry.plan?.caseTitle, entry.plan?.stepTitle, entry.task.title,
      middleTitles?.get(entry.task.id), entryCategory(entry, categoryByDuty)))
    .sort((left, right) => Number(left.done) - Number(right.done) ||
      (dutyDatePlan(left.task, left.childIndex).dueOn ?? "9999").localeCompare(dutyDatePlan(right.task, right.childIndex).dueOn ?? "9999") ||
      left.title.localeCompare(right.title, "ko")) : [], [scopedEntries, matchesSearch, categoryByDuty, middleTitles, signalFilters, today, actorId]);
  const templateResults = useMemo(() => matchesSearch ? [...quickById.values()].filter(task => task.kind === "template" &&
    matchesSearch(task.title, task.category, task.parentTitle)) : [], [quickById, matchesSearch]);
  const searchCount = searchResults.length + templateResults.length;
  const viewMonth = mode === "month" ? date.slice(0, 7) : undefined;
  useEffect(()=>{onPeriodChange?.(start,end);},[start,end,onPeriodChange]);
  const weeks = useMemo(() => {
    const results = [];
    for (let from = start; from <= end; from = dutyDateAdd(from, 7)) {
      const layout = layoutCalendarWeek(scheduled, from, 7, viewMonth, true, ({ task }) =>
        ribbonScopeOrder.indexOf(bandScopeFor(task) ?? "personal"));
      const dates = Array.from({ length: 7 }, (_, column) => {
        const value = dutyDateAdd(from, column);
        const ribbons = layout.ribbonsByColumn[column];
        const dots = layout.dotRowsByColumn[column]?.dots ?? layout.headerDotsByColumn[column];
        const visibleDots = dots.slice(0, headerDotLimit);
        return {
          value, count: ribbons.length + dots.length, ribbons, dots, visibleDots,
          shared: ribbons.some(item => item.interval.shared),
          hidden: layout.hiddenByColumn[column], extraDots: dots.length - visibleDots.length,
          holiday: institutionEvents?.filter(event => event.kind === "holiday" && event.start <= value && event.end >= value)
            .map(event => event.title).join(" · "),
        };
      });
      results.push({ from, dates, segments: layout.segments });
    }
    return results;
  }, [scheduled, start, end, viewMonth, institutionEvents, actorId, actorTeam, assignees]);
  const briefingTasks = viewMonth ? [...new Map(scheduled.flatMap(({ entry, interval }) => {
    const dueOn = interval.dueOn;
    if (entry.done || !dueOn || dueOn < today || !dueOn.startsWith(viewMonth)) return [];
    const inputName = entry.task.assignedByName.trim();
    const inputPeople = assignees?.filter(person => entry.plan
      ? person.id === entry.plan.requesterId : !!inputName && person.name.trim() === inputName);
    const inputTeam = entry.plan?.requesterId === actorId ? actorTeam
      : inputPeople?.length === 1 ? inputPeople[0].team : undefined;
    const group = inputTeam === "교육원" ? "institution" : dutyBandScopeForTeam(inputTeam);
    if (!group) return [];
    return [[entryKey(entry), { entry, dueOn, group }] as const];
  })).values()].sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.entry.title.localeCompare(b.entry.title, "ko")).slice(0, 5) : [];
  const briefingGroups = [
    { key: "important", label: "중요업무", color: "#f4f6f8" },
    ...ribbonScopeOrder.filter(scope => scope !== "personal")
      .map(scope => ({ key: scope, label: dutyBandPalette[scope].label + " 업무", color: dutyBandPalette[scope].color })),
  ];
  const overdueTasks = useMemo(() => {
    const unique = new Map<string, (typeof scheduled)[number]>();
    for (const item of scheduled) {
      if (item.interval.overdue && item.interval.dueOn) unique.set(entryKey(item.entry), item);
    }
    return [...unique.values()].sort((a, b) => (a.interval.dueOn ?? "").localeCompare(b.interval.dueOn ?? "")
      || a.entry.title.localeCompare(b.entry.title, "ko"));
  }, [scheduled]);
  const overflowWeek = overflow && overflow.source === tasks && !busy
    ? weeks.find(week => week.dates.some(day => day.value === overflow.value)) : undefined;
  const overflowDay = overflowWeek?.dates.find(day => day.value === overflow?.value);
  const overflowRows = useMemo(() => {
    if (!overflow || !overflowWeek || !overflowDay) return [];
    const visible = new Set(overflowDay.visibleDots.map(item => entryKey(item.entry)));
    const items = overflow.scope === "dots" ? overflowDay.dots : [...overflowDay.ribbons, ...overflowDay.dots];
    if (overflow.scope === "all") {
      for (const segment of overflowWeek.segments) {
        if (segment.from <= overflow.value && overflow.value <= segment.through) visible.add(entryKey(segment.entry));
      }
    }
    return items.map(item => ({ ...item, collapsed: !visible.has(entryKey(item.entry)) }))
      .sort((left, right) => Number(left.interval.shape === "dot") - Number(right.interval.shape === "dot")
        || (left.interval.shape === "dot" ? compareDotPriority(left.interval, right.interval) : 0)
        || Number(right.collapsed) - Number(left.collapsed));
  }, [overflow, overflowDay, overflowWeek]);
  useLayoutEffect(() => { setOverflow(null); }, [scheduled, busy, mode, start, date, compactBoard]);

  const activeTasks = useMemo(() => entriesOnDate(scheduled, date), [scheduled, date]);
  const pendingTasks = activeTasks.filter(item => !item.done);
  const agendaTasks = pendingOnly ? pendingTasks : activeTasks;
  const ordinaryTasks = activeTasks.filter(({ entry }) => !signals(entry, today, actorId).cooperation);
  const completedCount = ordinaryTasks.filter(item => item.done).length;
  const cooperationCount = activeTasks.length - ordinaryTasks.length;
  const cooperationOpenCount = activeTasks.filter(({ entry }) => signals(entry, today, actorId).cooperation && !entry.done).length;
  const identity = (id: string, childIndex?: number) => id + ":" + (childIndex ?? "");
  function selectedBoardSources(entries: readonly CalendarEntry[]) {
    const bySource = new Map<string, CalendarEntry | null>();
    for (const entry of entries) {
      const { task, childIndex } = entry;
      const source = task.boardSource;
      if (!source || task.assigneeId !== actorId || entry.done) continue;
      const itemId = childIndex === undefined ? source.itemId : source.childItemIds?.[childIndex];
      if (itemId === undefined || childIndex !== undefined && itemId === null) continue;
      const key = boardQuickId({ taskId: source.taskId, itemId });
      bySource.set(key, bySource.has(key) ? null : entry);
    }
    return bySource;
  }
  // A filter can hide an existing occurrence. Resolve the actual placement before offering to add it.
  const filtered = !!(filterTask || sectionFilter || signalFilters.team || signalFilters.help || signalFilters.deadline);
  const railEntries = useMemo(() => filtered ? tasks.flatMap(task => calendarEntries(task, true)) : scopedEntries,
    [filtered, tasks, scopedEntries]);
  function railRows(day: string) {
    const rows = filtered ? railEntries.flatMap(entry => projectEntry(entry, day, day, noSignalFilters, today, actorId)) : scheduled;
    return entriesOnDate(rows, day);
  }
  const selectedRailRows = useMemo(() => filtered ? railRows(date) : activeTasks, [railEntries, filtered, date, activeTasks, today, actorId]);
  function placementsOn(day: string) {
    const active = (day === date ? selectedRailRows : railRows(day)).map(({ entry }) => entry);
    const activeIdentities = new Set(active.map(entry => identity(entry.task.id, entry.childIndex)));
    const activeBoardSources = selectedBoardSources(active);
    const removedBoardSources = selectedBoardSources(railEntries.filter(({ task, childIndex }) =>
      task.datePresence?.some(change => change.date === day && !change.visible && change.childIndex === (childIndex ?? null))));
    function present(task: CalendarQuickTask) {
      return !!task.parentId && activeIdentities.has(identity(task.parentId, task.childIndex));
    }
    function target(task: CalendarQuickTask): CalendarQuickTask {
      if (present(task)) return task;
      const entry = task.id === task.boardKey ? activeBoardSources.has(task.id)
        ? activeBoardSources.get(task.id) : removedBoardSources.get(task.id) : undefined;
      return entry ? { ...task, kind: "existing", parentId: entry.task.id, childIndex: entry.childIndex,
        canPlace: !!canEditTask?.(entry.task, entry.childIndex) } : task;
    }
    return { present, target };
  }
  const { present, target: dateTarget } = placementsOn(date);
  const selectedDateTaskIds = new Set([...quickById.values()].flatMap(task => present(dateTarget(task)) ? [task.id] : []));
  const progressLabel = [
    (ordinaryTasks.length || !cooperationCount) && `진행 ${ordinaryTasks.length - completedCount}건 · 완료 ${completedCount}건`,
    cooperationOpenCount > 0 && `협조 진행 ${cooperationOpenCount}건`,
    cooperationCount > cooperationOpenCount && `협조 완료 ${cooperationCount - cooperationOpenCount}건`,
  ].filter(Boolean).join(" · ");
  const endFormat = start.slice(0, 4) === end.slice(0, 4) ? shortDate : datedYear;
  const period = mode === "month" ? monthFormat.format(new Date(date))
    : datedYear.format(new Date(start)) + " ~ " + endFormat.format(new Date(end));
  // Keep one button and its focus when the board crosses the compact breakpoint.
  const viewToggle = focusToggle && <Fragment key="calendar-view">{focusToggle}</Fragment>;
  const liveMenuEntry = menu && fromTrigger(menu, tasks);
  const menuEntry = liveMenuEntry?.task.revision === menu?.entry.task.revision ? liveMenuEntry : undefined;
  const liveHintEntry = hint && fromTrigger(hint, tasks);
  const hintEntry = liveHintEntry?.task.revision === hint?.entry.task.revision ? liveHintEntry : undefined;
  const hintCategory = hintEntry && entryCategory(hintEntry, categoryByDuty);
  const hintHistory = hintCategory && categoryHistory?.get(hintCategory.trim().normalize("NFKC").toLocaleLowerCase("ko-KR"));
  const dialogTask = dialog && tasks.find(task => task.id === dialog.trigger.entry.task.id);
  const dialogEntry = dialog && fromTrigger(dialog.trigger, tasks);
  const menuCanOpenWorkflow = menuEntry && !!onOpenWorkflow
    && (menuEntry.task.assigneeId === actorId || !!timeline?.cases.has(menuEntry.task.id));
  const menuCanChange = menuEntry && (!!onOpenTask && canEditDetails?.(menuEntry.task, menuEntry.childIndex) ||
    menuEntry.task.assigneeId === actorId && menuCanOpenWorkflow);

  useEffect(() => () => window.clearTimeout(hintLeave.current), []);
  useEffect(() => {
    if (menu && !menuEntry) setMenu(null);
  }, [menu, menuEntry]);
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    days.current?.querySelector<HTMLButtonElement>('[data-shared-calendar-date="' + date + '"]')?.focus({ preventScroll: true });
  }, [date]);

  useEffect(() => {
    if (!pickerDate) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !pickerHost.current?.contains(event.target)) setPickerDate(null);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [pickerDate]);

  function dateButton(value: string) {
    return days.current?.querySelector<HTMLButtonElement>('[data-shared-calendar-date="' + value + '"]') ?? undefined;
  }

  function register(value: string, shape?: "bar" | "dot", templateId?: string, opener?: HTMLElement) {
    if (busy || !onRegisterDate) return;
    selectDate(value);
    onRegisterDate(value, shape, templateId, opener ?? dateButton(value));
  }

  function startDrag(id: string | null) {
    dragSource.current = id ? quickById.get(id) ?? null : null;
    setDragging(dragSource.current !== null);
    setDropDate(null);
    if (dragSource.current) { setPickerDate(null); setMenu(null); closeHint(); }
  }

  function placeExisting(task: CalendarQuickTask, value: string, opener?: HTMLElement) {
    if (busy || !onPlaceExisting || task.kind !== "existing" || !task.parentId || task.canPlace === false) return;
    const anchor = opener ?? dateButton(value);
    if (!anchor) return;
    selectDate(value);
    onPlaceExisting(task.parentId, task.childIndex, value, anchor);
  }

  function draggedTask(id: string | null) {
    const task = dragSource.current;
    if (task?.id === id && quickById.get(id) === task) return task;
    return undefined;
  }

  function dropOnDate(value: string | undefined, id: string | null) {
    if (id && value && !busy) {
      const task = draggedTask(id);
      if (task?.recurring && onToggleQuickDate) {
        const placement = placementsOn(value);
        const target = placement.target(task);
        if (canToggleQuickDate?.(target)) {
          selectDate(value);
          if (!placement.present(target)) onToggleQuickDate(target, value, false);
        }
      } else if (task?.kind === "existing") placeExisting(task, value);
      else if (task) register(value, task.shape, task.id);
    }
    startDrag(null);
  }

  function dropDateAtPoint(x: number, y: number) {
    const hit = document.elementFromPoint(x, y);
    const grid = days.current;
    if (!hit || !grid?.contains(hit)) return undefined;
    const cell = hit.closest<HTMLElement>("[data-calendar-cell]");
    if (cell) return cell.dataset.calendarCell;
    // The schedule bars share a separate layer over the date cells.
    return Array.from(grid.querySelectorAll<HTMLElement>("[data-calendar-cell]")).find(element => {
      const rect = element.getBoundingClientRect();
      return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
    })?.dataset.calendarCell;
  }

  function dragAtPoint(x: number, y: number, drop: boolean) {
    const value = dropDateAtPoint(x, y);
    if (drop) dropOnDate(value, dragSource.current?.id ?? null);
    else setDropDate(value ?? null);
  }

  function stopHintClose() { window.clearTimeout(hintLeave.current); }

  function closeHint() {
    stopHintClose();
    setHint(null);
  }

  function scheduleHintClose() {
    stopHintClose();
    hintLeave.current = window.setTimeout(() => {
      setHint(current => document.activeElement === current?.button ? current : null);
    }, 150);
  }

  function changePeriod(direction: number) {
    selectDate(mode === "month" ? dateAtMonthOffset(date, direction) : dutyDateAdd(date, 7 * direction));
  }

  function selectDate(value: string | null) {
    setPickerDate(null);
    setMenu(null);
    closeHint();
    storeDate(value);
  }

  useLayoutEffect(() => {
    if (requestedDay) selectDate(requestedDay.date);
  }, [requestedDay]);

  function storeDate(value: string | null) {
    setPendingOnly(false);
    setSelection({ key: selectionStorageKey, date: value });
    if (!selectionStorageKey) return;
    try {
      if (value) window.sessionStorage.setItem(selectionStorageKey, value);
      else window.sessionStorage.removeItem(selectionStorageKey);
    } catch { /* Date navigation is also available when local storage is restricted. */ }
  }

  function openDayAgenda(value: string) {
    selectDate(value);
    requestAnimationFrame(() => document.getElementById(agendaHeadingId)?.focus());
  }

  function openMemo(value: string, opener?: HTMLButtonElement) {
    const anchor = opener ?? dateButton(value);
    if (!memo.scope || !memo.ready || !anchor) return;
    selectDate(value);
    setOverflow(null);
    setMemoEdit({ date: value, original: memo.notes.get(value) ?? null, scope: memo.scope, opener: anchor });
  }

  function closeMemo(edit: MemoEdit) {
    setMemoEdit(null);
    requestAnimationFrame(() => {
      const trigger = edit.opener.isConnected ? edit.opener : dateButton(edit.date);
      trigger?.focus({ preventScroll: true });
    });
  }

  function dayMemoMarker(value: string) {
    const note = memo.notes.get(value);
    if (!note) return null;
    return <CalendarMemoMarker date={value} dateLabel={fullDate.format(new Date(value))}
      text={note} selected={value === date} onEdit={opener => openMemo(value, opener)} />;
  }

  function showTaskMenu(trigger: TaskTrigger) {
    if (busy) return;
    closeHint();
    storeDate(trigger.date);
    setMenu(trigger);
  }

  function showTaskSettings(trigger: TaskTrigger) {
    if (busy || !availableActions(trigger.entry).settings) return;
    closeHint();
    setMenu(null);
    setDialog({ trigger, action: "settings" });
  }

  function restoreTaskFocus(trigger: TaskTrigger) {
    requestAnimationFrame(() => {
      if (trigger.button.isConnected && !trigger.button.disabled && trigger.button.getClientRects().length) {
        trigger.button.focus();
        return;
      }
      const day = days.current?.querySelector<HTMLButtonElement>('[data-shared-calendar-date="' + trigger.date + '"]');
      (day ?? days.current?.querySelector<HTMLButtonElement>("[data-shared-calendar-date][tabindex='0']"))?.focus();
    });
  }

  function availableActions({ task, childIndex, done }: CalendarEntry): Record<CalendarTaskAction, boolean> {
    return {
      complete: !done && task.assigneeId === actorId,
      delete: !!onDeleteTask && (canDeleteTask ? canDeleteTask(task,childIndex) : !done && !!canEditTask?.(task,childIndex)),
      settings: !!onEditCalendar && !!canEditTask?.(task),
    };
  }

  function taskTrigger(entry: CalendarEntry, entryDate: string, surface: string, options: { swatch?: boolean; ribbon?: boolean } = {}): ButtonHTMLAttributes<HTMLButtonElement> & { "data-inbox-identity"?: string; "data-inbox-day"?: string } {
    const inboxMarker = entry.childIndex === undefined && surface !== "agenda-menu" ? {
      "data-inbox-identity": (entry.plan ? "dot:" : "duty:") + entry.task.id, "data-inbox-day": entryDate,
    } : {};
    if (entry.plan) return {
      ...inboxMarker,
      "aria-label": "업무 상세 보기 · " + entry.title,
      title: [entry.title, entrySummary(entry, today, actorId)].join(" · "), disabled: busy,
      onClick: () => { selectDate(entryDate); openDotAssignment(entry.plan!.id); },
    };
    const key = surface + ":" + entryKey(entry);
    const open = !!menuEntry && menu?.key === key;
    const described = !!hintEntry && hint?.key === key && !menu && !dialog;
    const target = (button: HTMLButtonElement) => ({ entry, date: entryDate, key, button, ribbon: options.ribbon });
    const showHint = (button: HTMLButtonElement) => {
      if (menu || dialog) return;
      stopHintClose();
      setHint(target(button));
    };
    let action: ButtonHTMLAttributes<HTMLButtonElement> = {
      "aria-label": (surface === "agenda" ? "업무 작업 선택 · " : "달력에서 업무 선택 · ") + entry.title,
      "aria-expanded": open, "aria-controls": open ? menuId : undefined,
      onClick: event => showTaskMenu(target(event.currentTarget)),
    };
    const canShowDetail = onOpenTask && surface !== "agenda-menu";
    if (canShowDetail) {
      action = {
        "aria-label": "업무 상세 보기 · " + entry.title,
        onClick: event => {
          selectDate(entryDate);
          onOpenTask(entry.task.id, entry.childIndex, event.currentTarget, entryDate);
        },
      };
    }
    if (surface === "agenda-menu") action["aria-label"] = "업무 메뉴 · " + entry.title;
    if (options.swatch && (availableActions(entry).settings || !canShowDetail)) {
      action = availableActions(entry).settings ? {
        "aria-label": "업무 표시 색 변경 · " + entry.title, "aria-haspopup": "dialog",
        onClick: event => showTaskSettings(target(event.currentTarget)),
      } : {
        "aria-label": "날짜별 업무 보기 · " + entry.title, "aria-controls": agendaId,
        onClick: () => openDayAgenda(entryDate),
      };
    }
    return {
      ...inboxMarker,
      ...action,
      disabled: busy,
      "aria-describedby": described ? hintId : undefined,
      onFocus: event => showHint(event.currentTarget),
      onBlur: scheduleHintClose,
      onPointerEnter: event => { if (event.pointerType !== "touch") showHint(event.currentTarget); },
      onPointerLeave: scheduleHintClose,
      onKeyDown: event => {
        if (described && options.ribbon && (event.key === "PageDown" || event.key === "PageUp")) {
          const panel = document.getElementById(hintId);
          if (panel && panel.scrollHeight > panel.clientHeight) {
            event.preventDefault();
            panel.scrollBy(0, (event.key === "PageDown" ? 1 : -1) * panel.clientHeight * 0.8);
          }
        }
        if (event.key === "Escape" && described) {
          event.preventDefault();
          event.stopPropagation();
          closeHint();
        }
      },
    };
  }

  function bandScopeFor(task: SharedDuty) {
    return dutyBandScope(task, task.assigneeId === actorId ? actorTeam : assignees?.find(person => person.id === task.assigneeId)?.team);
  }

  function bandLabelFor(task: SharedDuty, scope: DutyBandScope | undefined) {
    if (!scope) return undefined;
    return scope === "personal" && !isDutyAssignedTo(task, actorId) ? "개인 업무" : dutyBandPalette[scope].label;
  }

  function dotButton({ entry, interval }: {entry: CalendarEntry; interval: CalendarInterval}, value: string) {
    const key = entryKey(entry);
    const state = signals(entry, today, actorId);
    return <button key={key} type="button" className="shared-duty-calendar-swatch"
      data-calendar-header-dot={key}
      data-work-type={entry.workType ?? undefined} data-color={interval.color ?? undefined}
      style={interval.color ? { "--calendar-entry-color": interval.color } as CSSProperties : undefined}
      tabIndex={value === date ? 0 : -1} {...taskTrigger(entry, value, "header-dot")}
      data-calendar-symbol="" title={entry.title + " · " + entrySummary(entry, today, actorId)}
      aria-description={entrySummary(entry, today, actorId)}><DotSymbol cooperation={state.cooperation} /></button>;
  }

  function overflowButton(value: string, ribbons: number, dots: number) {
    if (!ribbons && !dots) return null;
    const breakdown = [ribbons && "띠 일정 " + ribbons + "건", dots && "점 일정 " + dots + "건"].filter(Boolean).join(" · ");
    const scope = ribbons ? "all" : "dots";
    const open = !!overflowDay && overflow?.value === value && overflow.scope === scope;
    return <button className="shared-duty-calendar-more" type="button" aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? overflowId : undefined} data-calendar-overflow={scope} data-overflow-date={value}
      aria-label={breakdown + " 더 보기 · " + fullDate.format(new Date(value))}
      tabIndex={value === date ? 0 : -1} onClick={event => {
        setPickerDate(null);
        closeHint();
        setMenu(null);
        setOverflow(open ? null : { value, scope, anchor: event.currentTarget, source: tasks });
      }}>+{ribbons + dots}</button>;
  }

  function editFromAgenda(taskId: string, childIndex: number | undefined, opener: HTMLElement) {
    closeHint();
    setMenu(null);
    setPickerDate(null);
    setOverflow(null);
    onEditDetails?.(taskId, childIndex, opener);
  }

  function openWorkflow(intent: WorkflowIntent) {
    if (!menuEntry || !onOpenWorkflow || !menuCanOpenWorkflow || busy) return;
    setMenu(null);
    onOpenWorkflow(menuEntry.task.id, intent, menuEntry.childIndex, menu?.button);
  }

  function openChangeOrAdd() {
    if (!menu || !menuEntry || !menuCanChange || busy) return;
    if (onOpenTask) {
      setMenu(null);
      onOpenTask(menuEntry.task.id, menuEntry.childIndex, menu.button, menu.date);
    } else {
      openWorkflow("evidence");
    }
  }

  function handleDateKey(event: KeyboardEvent<HTMLButtonElement>, value: string) {
    let destination: string;
    switch (event.key) {
      case "ArrowLeft": destination = dutyDateAdd(value, -1); break;
      case "ArrowRight": destination = dutyDateAdd(value, 1); break;
      case "ArrowUp": destination = dutyDateAdd(value, -7); break;
      case "ArrowDown": destination = dutyDateAdd(value, 7); break;
      case "Home": destination = calendarWeekStart(value); break;
      case "End": destination = dutyDateAdd(calendarWeekStart(value), 6); break;
      default: return;
    }
    event.preventDefault();
    if (destination !== value) {
      pendingFocus.current = true;
      selectDate(destination);
    }
  }

  function changeMode(value: Mode) {
    setPickerDate(null);
    setMenu(null);
    closeHint();
    setMode(value);
  }

  const showRight = memo.enabled || recurringQuickCategories !== undefined || !!onOpenTask || !!handoffInbox || !!cooperationInbox;
  const showReceived = useRef<(() => void) | null>(null);
  const showHandoffs = useRef<(() => void) | null>(null);
  const inboxCalendar: InboxCalendar = { target: inboxTarget, followUps, showReceived, showHandoffs, detailHost: cooperationDetailHost, followUpTarget(id, day) {
    if (busy || !reminders.get(day)?.some(plan => plan.id === id)) return;
    return () => { selectDate(day); setSpotlight({ id: "followup:" + id, day, fallback: () => openDotAssignment(id) }); };
  } };
  const memoText = memo.ready ? memo.notes.get(date) : undefined;
  const sharedSources = useMemo(() => calendarSharedSources(tasks,
    sharedTasks ?? tasks.filter(task => task.visibility === "team"), actorId), [tasks, sharedTasks, actorId]);
  const receivedRows = useMemo(() => receivedCalendarRows(sharedSources, actorId, today, date, signalFilters, filterTask),
    [sharedSources, actorId, today, date, signalFilters, filterTask]);
  const sharedToday = useMemo(() => {
    const allowed = new Set(sharedSources.map(task => task.id));
    const listed = new Set(tasks.map(task => task.id));
    // Reuse the main grid's dates and filters. Only project rows outside its range.
    // Cooperation plans belong to the inbox even when their parent is shared.
    const current = activeTasks.filter(({ entry }) => !entry.plan && allowed.has(entry.task.id));
    const extra = sharedSources.filter(task => !listed.has(task.id) && !task.completedAt)
      .flatMap(task => calendarEntries(task, true))
      .filter(entry => !entry.done && (!filterTask || filterTask(entry.task, entry.childIndex)))
      .flatMap(entry => projectEntry(entry, date, date, signalFilters, today, actorId));
    const rows = extra.length ? entriesOnDate([...current, ...extra], date) : current;
    return rows.filter(item => !item.done);
  }, [activeTasks, sharedSources, tasks, filterTask, date, signalFilters, today, actorId]);
  const showRail = quickCategories !== undefined && (!!onRegisterDate || !!onOpenTask);
  const railActions = {
    selectedDate: date, busy, query: search, onClearQuery: () => { setSearch(""); searchInput.current?.focus(); },
    canEdit: canEditQuick, onEdit: onEditQuick, selectedDateTaskIds,
    canReuse: canReuseQuick, onReuse: onReuseQuick && ((task: CalendarQuickTask, opener: HTMLButtonElement, customize?: boolean) => onReuseQuick(task, date, opener, customize)),
    canToggleDate: canToggleQuickDate ? (task: CalendarQuickTask) => canToggleQuickDate(dateTarget(task)) : undefined,
    onToggleDate: onToggleQuickDate
      ? (task: CalendarQuickTask) => onToggleQuickDate(dateTarget(task), date, selectedDateTaskIds.has(task.id)) : undefined,
    canToggleRecurring: canToggleQuickRecurring, onToggleRecurring: onToggleQuickRecurring,
    onChoose: (task: CalendarQuickTask, opener: HTMLButtonElement) => {
      const placed = task.recurring && selectedDateTaskIds.has(task.id);
      const target = placed ? dateTarget(task) : task;
      if (target.kind === "existing" && target.parentId) onOpenTask?.(target.parentId, target.childIndex, opener, placed ? date : undefined);
      else register(date, task.shape, task.id, opener);
    },
    onPlace: onPlaceExisting ? (task: CalendarQuickTask, opener: HTMLButtonElement) => placeExisting(task, date, opener) : undefined,
    onDrag: startDrag, onDragPoint: dragAtPoint,
  };
  const showPicker = memo.enabled || !!onRegisterDate || !!onOpenTask;
  const summarySlot = showRight && <div ref={compactSummary} className="calendar-shared-slot" />;
  return <section className="shared-duty-calendar" aria-label="업무 캘린더" aria-busy={busy}
    data-has-rail={showRail || overdueTasks.length > 0 || undefined} data-has-right-rail={showRight || undefined}
    data-has-cooperation-inbox={!!cooperationInbox || undefined} data-dragging={dragging || undefined}>
      {scopeControls ? <div className="shared-duty-view-controls shared-calendar-scope-toolbar">
        {scopeControls}
        <CalendarSignalControls filters={signalFilters} change={setSignalFilters} />
        {summarySlot}
      </div> : summarySlot}
      {onOpenTask && <section className="shared-calendar-task-search" aria-label="캘린더 업무 검색">
        <div className="shared-calendar-search-line">
          <label><span>업무 검색</span><input ref={searchInput} type="search" value={search} placeholder="업무명 또는 초성" maxLength={160}
            onChange={event => setSearch(event.currentTarget.value)} /></label>
          <div className="shared-calendar-shortcuts">
            {onFindMaterials && <button type="button" disabled={busy}
              onClick={event => onFindMaterials(search.trim(), event.currentTarget)}>
              <WorkflowActionIcon icon="archive" />제출 자료 찾기
            </button>}
            <button type="button" disabled={busy || planList.loading} aria-controls={agendaId}
              onClick={() => { openDayAgenda(date); setPendingOnly(true); }}>
              <WorkflowActionIcon icon="checklist" />
              <time dateTime={date}>{shortDate.format(new Date(date))}</time>
              미완료{!planList.error && !planList.loading && " " + pendingTasks.length + "건"}
            </button>
          </div>
        </div>
        {matchesSearch && <>
          <div className="shared-calendar-search-count">
            <span role="status">{searchCount > 6 ? `검색 ${searchCount}건 중 6건` : `검색 ${searchCount}건`}</span>
            <button type="button" onClick={() => { setSearch(""); searchInput.current?.focus(); }}>초기화</button>
          </div>
          {searchCount > 0 && <ul>
            {searchResults.slice(0, 6).map(entry => {
              const cooperation = calendarCooperation(entry.plan, actorId);
              return <li key={entryKey(entry)}>
                <button type="button" disabled={busy} aria-label={"업무 상세 보기 · " + entry.title}
                  onClick={event => entry.plan ? openDotAssignment(entry.plan.id) : onOpenTask(entry.task.id, entry.childIndex, event.currentTarget)}>
                  <strong>{entry.title}</strong>
                  <small>{entry.plan ? entry.plan.caseTitle + " › " + entry.plan.stepTitle : entry.childIndex !== undefined ? "하위 · " + (middleTitles?.get(entry.task.id) ?? entry.task.title)
                    : middleTitles?.get(entry.task.id) ? "중분류 · " + middleTitles.get(entry.task.id) : "개별 업무"}</small>
                  <small>{entryCategory(entry, categoryByDuty) || "분류 미지정"}</small>
                  <small>{cooperation ? [cooperation.direction, cooperation.status,
                    cooperation.date && cooperation.dateLabel + " " + cooperation.date].filter(Boolean).join(" · ")
                    : `${entry.done ? "완료 · " : ""}${dutyDatePlan(entry.task, entry.childIndex).dueOn ?? "마감일 미정"}`}</small>
                </button>
              </li>;
            })}
            {templateResults.slice(0, Math.max(0, 6 - searchResults.length)).map(task => <li key={task.id}>
              <button type="button" disabled={busy} aria-label={"분장표 업무 · " + task.title}
                onClick={event => canEditQuick?.(task) && onEditQuick
                  ? onEditQuick(task, event.currentTarget) : register(date, task.shape, task.id, event.currentTarget)}>
                <strong>{task.title}</strong>
                <small>{task.parentTitle ? "하위 · " + task.parentTitle : "분장표 업무"}</small>
                <small>{task.category}</small>
              </button>
            </li>)}
          </ul>}
        </>}
      </section>}
    <div className="shared-duty-calendar-main">
    <div ref={board} className="shared-duty-calendar-board">
    <div className="shared-calendar-period-panel">
    <div className="shared-calendar-sticky-heading">
    <header className="shared-duty-calendar-toolbar"
      onFocus={compactBoard ? event => keepToolbarFocusVisible(event.target) : undefined}>
      <h3 aria-live="polite">{period}</h3>
      {compactBoard && viewToggle}
      <div className="shared-duty-calendar-navigation" role="group" aria-label="캘린더 기간 이동">
        <button type="button" aria-label={mode === "month" ? "이전 달" : "이전 주"} onClick={() => changePeriod(-1)}><span className="shared-calendar-prev"><WorkflowActionIcon icon="expand" /></span></button>
        <button type="button" aria-label={mode === "month" ? "다음 달" : "다음 주"} onClick={() => changePeriod(1)}><WorkflowActionIcon icon="expand" /></button>
        <button type="button" onClick={() => selectDate(null)}>오늘</button>
      </div>
      <div className="shared-duty-calendar-modes" role="group" aria-label="캘린더 보기 단위">
        <button type="button" aria-pressed={mode === "month"} onClick={() => changeMode("month")}>월간</button>
        <button type="button" aria-pressed={mode === "week"} onClick={() => changeMode("week")}>주간</button>
      </div>
      {!compactBoard && viewToggle}
      {mode === "month" && <button type="button" onClick={() => window.print()}>인쇄</button>}
      {windowRange && windowFilters && <CalendarWindowLink filters={{ ...windowFilters, signals: signalFilters }} date={date} mode={mode} range={windowRange} personal={personalFilterActive} />}
    </header>
    {!scopeControls && <CalendarSignalControls filters={signalFilters} change={setSignalFilters} />}
    <div className="shared-calendar-heading-legends">
    <ul className="shared-calendar-band-key" aria-label="띠 업무 색상 기준">
      {Object.entries(dutyBandPalette).map(([scope, { label, color }]) =>
        <li key={scope}><span aria-hidden="true" style={{ backgroundColor: color }} />{label}</li>)}
    </ul>
    <div className="shared-calendar-marker-legend" aria-label="캘린더 표시 기준">
      <div><strong>업무표시</strong>
        <span><DotSymbol cooperation={false} />일반 점 업무</span>
        <span><DotSymbol cooperation />협조 점 업무</span>
        <span><DeadlineSymbol deadline="soon" />마감 3일 전~당일</span>
      </div>
      <div><strong>학사일정</strong>
        {Object.values(academicCalendarBadges).map(({ label, fill }) => <span key={label} style={{ backgroundColor: fill }}>{label}</span>)}
      </div>
      <div><strong>복무사항</strong>
        {Object.values(serviceCalendarBadges).map(({ label, fill }) => <span key={label} style={{ backgroundColor: fill }}>{label}</span>)}
      </div>
    </div>
    </div>
    <div className="shared-duty-calendar-weekdays" aria-hidden="true">
      {weekdays.map(day => <span key={day}>{day}</span>)}
    </div>
    </div>
    {stageList.error && <p className="shared-calendar-dot-load-error" role="status">단계 협조 표시를 불러오지 못했습니다.</p>}
    {planList.error && <p className="shared-calendar-dot-load-error" role="status">단계별 점 업무 일정을 불러오지 못했습니다.</p>}
    <div className="shared-duty-calendar-grid" data-mode={mode}
      style={{ "--calendar-week-count": weeks.length } as CSSProperties}>
      <div className="shared-duty-calendar-days" ref={days} role="group" aria-label="날짜 선택"
        onDragOver={event => {
          const task = draggedTask(dragSource.current?.id ?? null);
          if (busy || !task || (task.kind === "existing" ? !onPlaceExisting || task.canPlace === false : !onRegisterDate)) return;
          const value = dropDateAtPoint(event.clientX, event.clientY);
          if (!value) { setDropDate(null); return; }
          event.preventDefault();
          event.dataTransfer.dropEffect = task.kind === "existing" && !task.recurring ? "move" : "copy";
          setDropDate(value);
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropDate(null);
        }}
        onDrop={event => {
          if (!dragSource.current) return;
          event.preventDefault();
          dropOnDate(dropDateAtPoint(event.clientX, event.clientY), event.dataTransfer.getData(calendarTemplateDragType));
        }}>
        {weeks.map(week => <div key={week.from} className="shared-duty-calendar-week" data-week-start={week.from} data-institution={institutionEvents?.some(e=>e.kind !== "holiday"&&e.start<=dutyDateAdd(week.from,6)&&e.end>=week.from)||undefined}>
          <div className="shared-duty-calendar-week-cells">
            {week.dates.map(({ value, count, hidden, extraDots, visibleDots, holiday, shared }) => <div key={value} className="shared-duty-calendar-cell"
              data-calendar-cell={value} data-has-tasks={count > 0 || undefined} data-drop-target={value === dropDate || undefined}
              onClick={event => {
                if (event.target === event.currentTarget) selectDate(value);
              }}>
              <div className="shared-duty-calendar-date-head" ref={pickerDate === value ? pickerHost : undefined}
                onKeyDown={event => {
                  if (pickerDate === value && event.key === "Escape") {
                    event.preventDefault();
                    setPickerDate(null);
                    dateButton(value)?.focus();
                  }
                }}>
                <button type="button" className="shared-duty-calendar-day" data-holiday={!!holiday || undefined} title={holiday || undefined}
                  data-shared-calendar-date={value} data-inbox-reminder={reminders.has(value) || undefined} data-outside={viewMonth && viewMonth !== value.slice(0, 7) ? "true" : undefined}
                  aria-current={value === today ? "date" : undefined} aria-pressed={value === date} tabIndex={value === date ? 0 : -1}
                  aria-label={fullDate.format(new Date(value)) + ", 업무 " + count + "건" + (shared ? ", 공유 업무 있음" : "") + (holiday ? ", " + holiday : "") + (memo.notes.has(value) ? ", 메모 있음" : "") + (reminders.has(value) ? ", 내 협조 후속 일정 있음" : "")}
                  aria-expanded={showPicker ? pickerDate === value : undefined}
                  aria-controls={pickerDate === value ? pickerId + " " + agendaId : agendaId}
                  onClick={() => {
                    selectDate(value);
                    if (showPicker && !busy && pickerDate !== value) setPickerDate(value);
                  }} onKeyDown={event => handleDateKey(event, value)}>
                  <span className="shared-duty-calendar-day-number" aria-hidden="true">{Number(value.slice(8))}</span>
                </button>
                {dayMemoMarker(value)}
                {pickerDate === value && !busy && <div id={pickerId} className="shared-calendar-date-picker"
                  role="group" aria-label={shortDate.format(new Date(value)) + (onRegisterDate ? " 일정 등록" : " 업무")}>
                  <strong>{shortDate.format(new Date(value))} <span>{activeTasks.length ? progressLabel : "예정 업무 없음"}</span></strong>
                  {onOpenTask && activeTasks.length > 0 && <ul className="shared-calendar-date-tasks">
                    {activeTasks.slice(0, 3).map(({ entry }) => <li key={entryKey(entry)}>
                      <button type="button" aria-label={"업무 상세 보기 · " + entry.title}
                        onClick={event => {
                          const opener = dateButton(value) ?? event.currentTarget;
                          setPickerDate(null);
                          if (entry.plan) openDotAssignment(entry.plan.id);
                          else onOpenTask(entry.task.id, entry.childIndex, opener, value);
                        }}>
                        <span className="shared-calendar-date-task-name">{entry.title}</span>
                        <small>{entry.done ? "완료 · " : ""}{entryCategory(entry, categoryByDuty) || entry.task.assigneeName}</small>
                        <small>{entrySummary(entry, today, actorId)}</small>
                      </button>
                    </li>)}
                  </ul>}
                  {memo.enabled ? memo.error ? <div className="shared-calendar-memo-load">
                    <p role="status">{memo.error}</p>
                    <button type="button" onClick={memo.retry}>메모 다시 불러오기</button>
                  </div> : <button type="button" className="shared-calendar-date-memo-link" aria-haspopup="dialog"
                    disabled={!memo.ready} aria-busy={!memo.ready} onClick={() => openMemo(value)}>
                    <span aria-hidden="true">📝</span>{memo.notes.has(value) ? "메모 수정" : "메모하기"}
                  </button> : <button type="button" className="shared-calendar-day-agenda-link"
                    onClick={() => openDayAgenda(value)}>이날 업무 보기</button>}
                  {onRegisterDate && <div className="shared-calendar-date-register">
                    <button type="button" data-shape="bar" onClick={() => register(value, "bar")}>띠 일정 등록</button>
                    <button type="button" data-shape="dot" onClick={() => register(value, "dot")}>점 일정 등록</button>
                  </div>}
                </div>}
                {visibleDots.map(item => dotButton(item, value))}
                {overflowButton(value, 0, extraDots)}
                {overflowButton(value, hidden, 0)}
              </div>
                {institutionEvents && <div className="institution-calendar-day-events" aria-label="학사·복무 일정">
                  {institutionEvents.filter(event => event.kind !== "holiday" && event.start <= value && event.end >= value).map(event => {
                    const { label, fill } = institutionCalendarBadge(event);
                    return <button type="button" key={event.id} data-source={event.source} data-calendar-band-scope="institution"
                      style={{ "--calendar-band-scope-color": dutyBandPalette.institution.color } as CSSProperties}
                      title={label + " · " + event.title} aria-label={label + " · " + event.title}
                      aria-description="교육원 일정" onClick={() => onInstitutionEvent?.(event)}>
                      <span className="institution-calendar-kind" style={{ backgroundColor: fill }}>{label}</span>
                      <span className="institution-calendar-title">{event.title}</span>
                    </button>;
                  })}
                </div>}
            </div>)}
          </div>
          {(week.segments.length > 0) && <div className="shared-duty-calendar-tracks">
            {week.segments.map(segment => {
              const { entry, interval, from, through, firstColumn, lastColumn, lane, deadline, continuesLeft, continuesRight } = segment;
              const within = date >= from && date <= through;
              const triggerDate = within ? date : from;
              const tabIndex = within ? 0 : -1;
              const bandScope = bandScopeFor(entry.task);
              const bandLabel = bandLabelFor(entry.task, bandScope);
              const hasExpense = dotExpensePairs(entry).length > 0 ||
                (!entry.plan?.expenseSuppressed && !!calendarExpenseBadge(entry.task.metadata));
              const style = {
                gridColumn: (firstColumn + 1) + " / " + (lastColumn + 2), gridRow: lane + 1,
                ...(interval.color ? { "--calendar-entry-color": interval.color } : {}),
                ...(bandScope ? { "--calendar-band-scope-color": dutyBandPalette[bandScope].color } : {}),
              } as CSSProperties;
              const description = [
                interval.from !== interval.dueOn && "시작 " + interval.from,
                interval.dueOn && "마감 " + interval.dueOn,
                continuesRight && "다음 달력 구간으로 이어짐",
              ].filter(Boolean).join(" · ");
              return <div key={entryKey(entry) + ":" + from} className="shared-duty-calendar-segment" style={style}
                data-shape={interval.shape} data-importance={interval.importance} data-color={interval.color ?? undefined}
                data-calendar-band-scope={bandScope} data-band-custom-color={!!(entry.task.calendar?.color || entry.task.calendar?.defaultColor) || undefined}
                data-segment-from={from} data-segment-through={through} data-single-day={from === through || undefined} data-work-type={entry.workType ?? undefined}
                data-completed={entry.done ? "true" : undefined} data-deadline={deadline ? "true" : undefined}
                data-continues-left={continuesLeft ? "true" : undefined} data-continues-right={continuesRight ? "true" : undefined}>
                <button type="button" className="shared-duty-calendar-preview" {...taskTrigger(entry, triggerDate, week.from + ":" + from, { ribbon: true })}
                  aria-description={[bandLabel, interval.shared && "공유 업무", description, entrySummary(entry, today, actorId)].filter(Boolean).join(" · ") || undefined} tabIndex={tabIndex}>
                  <DeadlineSymbol deadline={signals(entry, today, actorId).deadline === "soon" ? "soon" : null} />
                  {interval.shared && <CalendarShareMark place="ribbon" />}
                  <span className="shared-duty-calendar-preview-title">{entry.title}</span>{hasExpense && <span className="shared-calendar-ribbon-expense">지출O</span>}
                </button>
              </div>;
            })}
          </div>}
        </div>)}
      </div>
    </div>
    </div>
    {viewMonth && <section className="shared-calendar-print-briefing">
      <h4>월간 업무 브리핑</h4>
      <div style={{ gridTemplateColumns: "repeat(" + briefingGroups.length + ", minmax(0, 1fr))" }}>
        {briefingGroups.map(({ key, label, color }) =>
          <section key={key} style={{ backgroundColor: color }}>
            <h5>{label}</h5>
            <ul>{briefingTasks.filter(task => task.group === key).map(({ entry, dueOn }) =>
              <li key={entryKey(entry)}>
                <time dateTime={dueOn}>{dueOn.slice(5).replace("-", "/")}</time>
                <span>{entry.title}</span>
              </li>)}</ul>
          </section>)}
      </div>
    </section>}
    {viewMonth && <footer className="shared-calendar-print-brand">
      <img src={institutionLogoUrl} width="1134" height="227" alt="화순장애인평생교육원" />
      <span>출력일자 <time ref={printDate} dateTime={today}>{today}</time></span>
    </footer>}
    {cooperationInbox && <div className="calendar-cooperation-detail-host" ref={setCooperationDetailHost} />}
    <section id={agendaId} className="shared-duty-calendar-agenda" aria-labelledby={agendaHeadingId}>
      <header>
        <div className="shared-duty-calendar-agenda-date">
          <h4 id={agendaHeadingId} tabIndex={-1}><time dateTime={date}>{fullDate.format(new Date(date))}</time> 업무</h4>
          <span>{progressLabel}</span>
        </div>
        <div className="shared-duty-calendar-agenda-tools">
          {(pendingOnly || activeTasks.length > 0) && <button type="button" aria-pressed={pendingOnly}
            onClick={() => setPendingOnly(value => !value)}>미완료만 보기</button>}
          {onRegisterDate && <button type="button" disabled={busy} onClick={event => onRegisterDate(date, undefined, undefined, event.currentTarget)}><WorkflowActionIcon icon="add" />이 날짜에 업무 등록</button>}
        </div>
      </header>
      {institutionEvents && institutionEvents.some(e=>e.start<=date&&e.end>=date) && <section className="institution-selected-events" aria-label="선택일 학사·복무 일정"><h5>학사·복무 일정</h5><ul>{institutionEvents.filter(e=>e.start<=date&&e.end>=date).map(e=><li key={e.id}><button type="button" onClick={()=>onInstitutionEvent?.(e)}>{e.title} <small>{e.source==="draft"?"학사 초안":e.source==="service"?"복무":"기관 확정"} · {e.start}{e.end!==e.start?" ~ "+e.end:""}</small></button></li>)}</ul></section>}
      {reminders.has(date) && <section className="shared-calendar-inbox-reminders" aria-label="내 협조 후속 일정">
        <strong>내 협조 후속 일정</strong>
        <ul>{reminders.get(date)!.map(plan => <li key={plan.id}><button type="button"
          data-inbox-identity={"followup:" + plan.id} data-inbox-day={date} disabled={busy}
          onClick={() => openDotAssignment(plan.id)}>{plan.dotTitle}</button></li>)}</ul>
      </section>}
      {agendaTasks.length ? <ul className="shared-duty-calendar-task-list">
        {agendaTasks.map(({ entry }) => <DutyAgendaRow key={entryKey(entry)} entry={entry} actorId={actorId} today={today} triggerProps={taskTrigger(entry, date, "agenda")}
          menuProps={!entry.plan && onOpenTask ? taskTrigger(entry, date, "agenda-menu") : undefined}
          category={entryCategory(entry, categoryByDuty)} middle={middleTitles?.get(entry.task.id)} busy={busy} canEdit={canEditDetails}
          onEdit={onEditDetails ? editFromAgenda : undefined} />)}
      </ul> : <p className="shared-duty-empty">{pendingOnly
        ? planList.error ? "점 업무 일정을 불러오지 못했습니다." : planList.loading ? "업무 확인 중" : "현재 보기 범위에 미완료 업무가 없습니다."
        : sectionFilter ? "선택한 분류에는 이날 예정된 업무가 없습니다." : "이 날짜에 예정된 업무가 없습니다."}</p>}
    </section>
    </div>
    {(showRail || overdueTasks.length > 0) && <div className="shared-calendar-left-rail">
    {showRail && <CalendarQuickRail key={pinStorageKey ?? ""} pinStorageKey={pinStorageKey} categories={quickCategories}
      {...railActions} filters={quickFilters} defaultShape={favoriteShape} isolation={historyIsolation}
      onCreate={onRegisterDate ? opener => register(date, undefined, undefined, opener) : undefined}
    />}
    {overdueTasks.length > 0 && <details className="shared-calendar-sidebar-card shared-calendar-overdue-list" open>
      <summary>기한 지난 업무 {overdueTasks.length}건</summary>
      <ul className="shared-calendar-sidebar-list">
        {overdueTasks.map(({ entry, interval }) => <li key={entryKey(entry)}>
          <button type="button" {...taskTrigger(entry, interval.dueOn ?? interval.through, "overdue")} disabled={busy}>
            <strong>{entry.title}</strong>
            <small>마감일 <time dateTime={interval.dueOn ?? undefined}>{interval.dueOn}</time></small>
          </button>
        </li>)}
      </ul>
    </details>}
    </div>}
    {showRight && <CalendarSidebar dateStorageKey={selectionStorageKey} compactHost={compactSummary}
      summary={(compact, cooperationVisible) => <CalendarSharedSummary date={date} today={today} rows={sharedToday}
        received={receivedRows} actorId={actorId} cases={timeline?.cases}
        onHandoffs={handoffInbox ? () => showHandoffs.current?.() : undefined}
        onRequests={cooperationVisible ? () => showReceived.current?.() : undefined}
        compact={compact} busy={busy} open={onOpenTask} />}
      forceShared={calendarSharedInboxRequested(window.location.search)}
      forceCooperation={calendarCooperationInboxRequested(window.location.search)}
      panels={{
        cooperation: cooperationInbox ? <InboxCalendarContext.Provider value={inboxCalendar}>{cooperationInbox}</InboxCalendarContext.Provider> : undefined,
        memo: memo.enabled ? <section className="shared-calendar-sidebar-card" aria-label="선택일 메모">
          <h4><WorkflowActionIcon icon="memo" />선택일 메모</h4>
          <p><time dateTime={date}>{shortDate.format(new Date(date))}</time> · 나만 보기</p>
          {memo.error ? <><p role="status">{memo.error}</p><button type="button" disabled={busy} onClick={memo.retry}>다시 조회</button></>
            : memoText ? <p className="shared-calendar-sidebar-note">{memoText}</p>
              : <p>{memo.ready ? "저장한 메모가 없습니다." : "메모 확인 중"}</p>}
          {!memo.error && <button type="button" disabled={busy || !memo.ready} onClick={event => openMemo(date, event.currentTarget)}>
            {memoText ? "메모 수정" : "메모 작성"}
          </button>}
        </section> : undefined,
        shared: onOpenTask || handoffInbox ? <>
          <InboxCalendarContext.Provider value={inboxCalendar}>{handoffInbox}</InboxCalendarContext.Provider>
        </> : undefined,
        recurring: recurringQuickCategories ? <>
          <CalendarQuickRail rail="recurring" categories={recurringQuickCategories} {...railActions} onCreateRecurring={onCreateRecurring} />
          {recurringQuickCategories.some(group => group.tasks.length > 0) && <p className="shared-calendar-sidebar-hint">
            끌어 놓으면 날짜만 추가됩니다. ‘수정 후 사용’은 원본을 유지하고 새 업무를 만듭니다.
          </p>}
        </> : undefined,
      }} />}
    </div>
    {memoEdit && memo.scope === memoEdit.scope && <CalendarMemoDialog
      dateLabel={fullDate.format(new Date(memoEdit.date))} original={memoEdit.original}
      save={text => memo.save(memoEdit.date, text, memoEdit.original)} close={() => closeMemo(memoEdit)} />}
    {overflow && overflowDay && <CalendarOverflowPopover id={overflowId} anchor={overflow.anchor} scope={overflow.scope}
      title={shortDate.format(new Date(overflow.value)) + (overflow.scope === "all" ? " 전체 일정" : " 점 일정")}
      onDismiss={restore => {
        setOverflow(null);
        if (restore && overflow.anchor.isConnected) overflow.anchor.focus({ preventScroll: true });
      }}>
      <ol>{overflowRows.map(({ entry, interval, collapsed }) =>
        <OverflowTaskRow key={entryKey(entry)} entry={entry} summary={entrySummary(entry, today, actorId)} middle={middleTitles?.get(entry.task.id)} shape={interval.shape}
          bandLabel={interval.shape === "bar" ? bandLabelFor(entry.task, bandScopeFor(entry.task)) : undefined} shared={interval.shared} collapsed={collapsed} actorId={actorId} open={() => {
          setOverflow(null);
          if (entry.plan) openDotAssignment(entry.plan.id);
          else if (onOpenTask) onOpenTask(entry.task.id, entry.childIndex, overflow.anchor, overflow.value);
          else showTaskMenu({ entry, date: overflow.value, key: "overflow:" + entryKey(entry), button: overflow.anchor });
        }} />)}</ol>
    </CalendarOverflowPopover>}
    {hint && hintEntry && !menu && !dialog && !busy && <CalendarTaskContext id={hintId} task={calendarContextTask(hintEntry)} entryTitle={hintEntry.title} category={hintCategory || undefined}
      middle={middleTitles?.get(hintEntry.task.id)} anchor={hint.button} today={today} dotExpenseSummary={dotExpenseSummary(hintEntry)}
      history={hintHistory || noHistory} timeline={hint.ribbon ? timeline : undefined}
      onPointerEnter={stopHintClose} onPointerLeave={scheduleHintClose} onDismiss={closeHint} />}
    {menu && menuEntry && <CalendarTaskMenu id={menuId} title={menuEntry.title} anchor={menu.button} busy={busy}
      allowed={availableActions(menuEntry)} onChoose={action => {
        setMenu(null);
        if (action === "delete" && onOpenTask) {
          onOpenTask(menuEntry.task.id, menuEntry.childIndex, menu.button, menu.date, action);
        } else setDialog({ trigger: menu, action });
      }} onDismiss={restore => {
        setMenu(null);
        if (restore) restoreTaskFocus(menu);
      }} onChangeOrAdd={menuCanChange ? openChangeOrAdd : undefined}
      onOpenArchive={menuCanOpenWorkflow ? () => openWorkflow("archive") : undefined} />}
    {dialog && dialogTask && <CalendarTaskDialog key={entryKey(dialog.trigger.entry) + ":" + dialog.action}
      task={dialog.action === "settings" ? dialog.trigger.entry.task : calendarContextTask(dialog.trigger.entry)} targetTitle={dialog.trigger.entry.title} child={dialog.trigger.entry.childIndex !== undefined}
      middle={middleTitles?.get(dialog.trigger.entry.task.id)} action={dialog.action} trashAvailable={trashAvailable} busy={busy} saving={saving} actionError={actionError} recentColors={recentColors}
      allowed={!!dialogEntry && availableActions(dialogEntry)[dialog.action]}
      stale={dialog.trigger.entry.task.revision !== dialogTask.revision}
      handlers={{
        complete: () => onComplete(dialog.trigger.entry.task, dialog.trigger.entry.childIndex),
        delete: () => onDeleteTask?.(dialog.trigger.entry.task, dialog.trigger.entry.childIndex),
        settings: settings => onEditCalendar?.(dialog.trigger.entry.task, settings),
      }} onClose={() => {
        setDialog(null);
        restoreTaskFocus(dialog.trigger);
      }} />}
  </section>;
}
