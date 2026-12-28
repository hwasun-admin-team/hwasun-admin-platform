import {ReceivedWork} from "./my-work-shelf";
import {MaterialGaps} from "./material-gaps";
import { academicCalendarBadges, institutionCalendarBadge, serviceCalendarBadges, type InstitutionEvent } from "./institution-calendar";
import { calendarSourceLabel, isDayOff, visibleCalendarMarkers, type CalendarItem } from "./calendar-projection";
import { hasHolidayYear, holidayCaption, holidayName, holidayOverride, nationalHoliday, type InstitutionHolidays } from "./shared-duty-business-days";
import { createDutySearch, createDutySearchIndex } from "./shared-duty-search";
import { CalendarRequestBubble, InboxCalendarContext, useInboxFollowUps, type InboxCalendar, type RequestPreview } from "./workflow-inbox-calendar";
import { useCooperationPreferences } from "./calendar-cooperation-preferences";
import { CalendarOverdueList, overdueDays, type CalendarOverdueRow } from "./calendar-overdue-list";
import { completedCalendarOccurrences, owesCalendarWork, overdueWorkFinished, useOverdueProgress, type LoadOverdueProgress } from "./calendar-overdue-rules";
import { DutyDayCheck, type RecordDutyDay } from "./shared-duty-day-check";
import type { CalendarWindowFilters } from "./shared-duty-calendar-filter-transfer";
import { CalendarWindowLink, readCalendarView, type WindowCalendarRange } from "./shared-duty-calendar-window";
import { Fragment, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { defaultDutyTimes, defaultSharedDutyCalendar, type DutyBandScope, type SharedDuty, type SharedDutyCalendarSettings, type SharedDutyList, type SharedDutyStructure } from "./shared-staff-duty-api";
import { CalendarDrawerShell, type DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import type { FavoriteOptions } from "./calendar-favorite-options";
import { FavoriteReview } from "./calendar-favorite-review";
import type { FavoriteUpload } from "./staff-workflow-received-plan";
import { calendarCopyIndex, copyOwner } from "./calendar-personal-copy";
import { copyNumber } from "./calendar-favorite-title";
import { CalendarCopyReview, type useCopyOutline, type CopyOutline } from "./calendar-copy-outline";
import { dutyRepeatLabels } from "./shared-duty-calendar-settings";
import {
  CalendarTaskContext, CalendarTaskDialog, CalendarTaskMenu,
  type CalendarHistoryItem, type CalendarTaskAction,
} from "./shared-duty-calendar-actions";
import { WorkflowActionIcon } from "./workflow-action-button";
import { DueTodayMark, DutyDeadlineBadge, lateCategory } from "./duty-late-badge";
import { CalendarStateChip, type CalendarTone } from "./calendar-state-chip";
import { workflowSectionKey } from "./staff-workflow-model";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import { recordedDutyTitles } from "./shared-duty-board-defaults";
import type { CalendarTimelineSource } from "./shared-duty-calendar-timeline";
import { CalendarMemoPreview, memoCount, useStageMemoPreviews } from "./staff-stage-memo-previews";
import type { StageMemoPreview } from "./staff-workflow-stage-memos-api";
import { calendarWeekStart } from "./staff-duty-calendar-days";
import { calendarOccurrenceDates, compareDotPriority, dutyCalendarOccurrences, dutyDatePlan, layoutCalendarWeek, type CalendarInterval } from "./shared-duty-calendar-layout";
import { seoulToday } from "./directory-presentation";
import { institutionLogoUrl } from "./institution-brand";
import { opsDate } from "./operations-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { CalendarShareMark } from "./shared-duty-calendar-share-mark";
import { agendaTime, compareTimes, currentDutyTime, DutyTimeLabel, useAgendaClock, type DutyRowTime } from "./shared-duty-row-time";
import { CalendarSharedSummary, calendarSharedSources, receivedCalendarRows } from "./shared-duty-calendar-summary";
import { CalendarOverflowPopover } from "./shared-duty-calendar-overflow";
import { CalendarStickers } from "./shared-duty-stickers";
import { CalendarMemoDialog, CalendarMemoMarker, useCalendarMemos, type CalendarMemoScope } from "./shared-duty-calendar-memos";
import { CalendarQuickRail, calendarTemplateDragType, type QuickRailFilters } from "./shared-duty-calendar-quick-rail";
import { CalendarSidebar, calendarCooperationInboxRequested, calendarSharedInboxRequested } from "./shared-duty-calendar-sidebar";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import type { DutyRailTrash, FavoriteDutyShape } from "./shared-duty-personal-categories";
import { boardQuickId } from "./shared-duty-board-defaults";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import { receivedDotPresence, receivedHelpRows, type ReceivedHelpRow } from "./received-help";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { CalendarInboxRows, useCalendarRows } from "./shared-duty-calendar-dot-plans";
import { calendarStageDirections, type StageDirection, calendarCooperation, calendarPersonalDone, isDotCooperation, calendarDotSignals, calendarDotPriority, dotDeadlineLabel, dutyDeadline, type DutyDeadline, matchesCalendarSignals, noSignalFilters, type CalendarSignalFilters } from "./shared-duty-calendar-signals";
import { CalendarDoneMark, AppliedCalendarFilters, CalendarSignalControls, DeadlineSymbol, DotDeadlineMark, DotSymbol } from "./shared-duty-calendar-signal-controls";
import { dutyBudgetBadge } from "./shared-duty-metadata";
import { dutyBandPalette, dutyBandScope, dutyBandScopeForTeam, dutyOwnerLabel, resolveDutyCalendarColor } from "./shared-duty-calendar-colors";
import type { WorkflowDotExpense } from "./staff-workflow-dot-expense";
import { openDotAssignment } from "./workflow-dot-assignment-events";
import "./shared-duty-calendar.css";
import { DayOrderButtons, dayKey, rankDay, useDayOrder } from "./calendar-day-order";

export type { CalendarQuickTask } from "./shared-duty-calendar-suggestions";

type Mode = "month" | "week";
type WorkflowIntent = "archive" | "evidence";
type Props = {
  sharedOnly?: boolean;
  institutionEvents?: readonly CalendarItem[];
  holidays?: InstitutionHolidays;
  onInstitutionEvent?: (event:InstitutionEvent)=>void;
  onPeriodChange?: (start:string,end:string)=>void;
  focusToggle?: ReactNode;
  scopeControls?: ReactNode;
  onFindMaterials?: (query: string, opener: HTMLButtonElement) => void;
  sharedStageHelpTasks?: readonly SharedDuty[];
  sharedTasks?: readonly SharedDuty[];
  onShowShared?: () => void;
  loadStageHelp?: () => Promise<StageHelpRequest[]>;
  loadOverdueProgress?: LoadOverdueProgress;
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
  quickFilters?: QuickRailFilters;
  cooperationInbox?: ReactNode;
  pinStorageKey?: string;
  favoriteTrash?: DutyRailTrash;
  repeatTrash?: DutyRailTrash;
  selectionStorageKey?: string;
  windowRange?: WindowCalendarRange;
  windowFilters?: CalendarWindowFilters;
  personalFilterActive?: boolean;
  requestedDay?: { date: string };
  memoScope?: CalendarMemoScope;
  onRemoveTaskMemo?: (task: SharedDuty) => Promise<boolean>;
  categoryHistory?: ReadonlyMap<string, readonly CalendarHistoryItem[]>;
  onComplete: (task: SharedDuty, childIndex?: number) => void | Promise<boolean | void>;
  onRecordDay?: RecordDutyDay;
  canEditTask?: (task: SharedDuty, childIndex?: number) => boolean;
  canDeleteTask?: (task: SharedDuty, childIndex?: number) => boolean;
  onEditCalendar?: (task: SharedDuty, settings: SharedDutyCalendarSettings) => Promise<boolean>;
  recentColors?: readonly string[];
  trashAvailable?: boolean;
  onDeleteTask?: (task: SharedDuty, childIndex?: number) => Promise<boolean>;
  timeline?: CalendarTimelineSource;
  onOpenWorkflow?: (id: string, mode: WorkflowIntent, childIndex?: number, opener?: HTMLButtonElement) => void;
  quickCategories?: readonly CalendarQuickCategory[];
  favoriteById?: ReadonlyMap<string, SharedDuty>;
  canManageCopies?: boolean;
  favoriteTitle?: (source: string, input?: string) => string;
  onFavoriteDetail?: (task: CalendarQuickTask, opener: HTMLButtonElement, day: string, start: () => void) => void;
  copySources?: readonly CalendarQuickCategory[];
  copyApi?: Parameters<typeof useCopyOutline>[0];
  onRetryCopy?: () => void;
  onCopyFavorite?: (task: CalendarQuickTask, day: string, outline?: CopyOutline, favorite?: boolean, input?: string, uploads?: FavoriteUpload[], options?:FavoriteOptions) => void;
  favoriteShape?: FavoriteDutyShape;
  recurringQuickCategories?: readonly CalendarQuickCategory[];
  repeatReveal?: { id: string };
  canEditQuick?: (task: CalendarQuickTask) => boolean;
  canReuseQuick?: (task: CalendarQuickTask) => boolean;
  onReuseQuick?: (task: CalendarQuickTask, date: string, opener: HTMLButtonElement, customize?: boolean, favorite?: boolean, outline?: CopyOutline, input?: string, uploads?: FavoriteUpload[], options?:FavoriteOptions) => void;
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
  help?: ReceivedHelpRow;
  plan?: WorkflowDotPlan;
  task: SharedDuty;
  childIndex?: number;
  occurrence?: Pick<CalendarInterval, "occurrenceOn" | "dueOn">;
  title: string;
  workType: SharedDutyStructure["workType"];
  done: boolean;
  personalDone?: boolean;
  occurrenceDone?: boolean;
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
  const parent = { task, title: task.title, workType: task.structure?.workType ?? null,
    done: !!task.completedAt, personalDone: calendarPersonalDone(task) };
  const children = task.structure?.checklist;
  if (!children?.length) return [parent];
  const completed = new Set(task.completedSubtasks?.map(item => item.index));
  const entries = children.map((child, childIndex) => ({
    task, childIndex, title: child.title, workType: child.workType,
    done: !!task.completedAt || completed.has(childIndex),
  }));
  return includeParent ? [parent, ...entries] : entries;
}

// A request is visible independently of both the duty and any assigned DOT.
// Project only its own fields, without looking up a private parent or inventing a deadline.
function receivedHelpEntry(help: ReceivedHelpRow, today: string): CalendarEntry & { help: ReceivedHelpRow } {
  const { request, title, done, date } = help;
  const otherDay = done ? help.completedOn : today;
  const task: SharedDuty = {
    id: help.key, title, assigneeId: request.recipientId, assigneeName: request.recipientName,
    assignedByName: request.senderName, assignedAt: request.requestedAt, dueOn: null,
    completedAt: request.resolvedAt, completedByName: request.resolverName, structure: null, visibility: "private",
    calendar: { ...defaultSharedDutyCalendar, importance: "low", startOn: date },
    datePresence: otherDay && otherDay !== date ? [{ date: otherDay, visible: true, childIndex: null }] : [],
  };
  return { task, title, done, help, workType: null, stageDirection: { received: true, sent: false } };
}

function detailLabel(entry: CalendarEntry) {
  return entry.help ? ["협조 요청 상세 보기", entry.title, entry.help.action, entry.help.context].filter(Boolean).join(" · ")
    : "업무 상세 보기 · " + entry.title;
}

function openReceivedHelp(help: ReceivedHelpRow) {
  window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: help.request.id }));
}

function entryCooperation(entry: CalendarEntry, actorId: string) {
  const { help } = entry;
  if (!help) return calendarCooperation(entry.plan, actorId);
  return {
    direction: "받은 협조", status: help.status, requesterName: help.request.senderName,
    date: help.date, dateLabel: "요청일",
  };
}

function scopedDotEntry(plan: WorkflowDotPlan, parent: SharedDuty | undefined, actorId: string, today: string): CalendarEntry {
  const task: SharedDuty = {
    id: plan.id, title: plan.dotTitle, assigneeId: plan.assigneeId ?? plan.requesterId,
    assigneeName: plan.assigneeName ?? plan.requesterName, assignedByName: plan.requesterName,
    assignedAt: "", completedAt: null, completedByName: null, dueOn: plan.dueOn,
    datePresence: receivedDotPresence(plan,actorId,today),
    metadata: plan.metadata, revision: plan.revision, structure: null, visibility: "private",
    calendar: { ...defaultSharedDutyCalendar, importance: "low", startOn: plan.startOn,
      color: parent ? resolveDutyCalendarColor(parent.calendar, parent.id) : plan.color },
  };
  return { task, plan, title: plan.dotTitle, done: plan.done, workType: null };
}

function signals(entry: CalendarEntry, today: string, actorId: string) {
  return calendarDotSignals(entryDates(entry).dueOn, today, isCalendarDone(entry), actorId, entry.plan?.requesterId, entry.plan?.assigneeId, entry.stageDirection, entry.plan);
}

function projectEntry(entry: CalendarEntry, start: string, end: string, signalFilters: CalendarSignalFilters, today: string, actorId: string,
  completedDates?: ReadonlySet<string>) {
  const explicitOnly = entry.childIndex === undefined && !!entry.task.structure?.checklist.some(child => !child.schedule && child.childKind !== "dot");
  const completedAt = entry.task.completedSubtasks?.find(item => item.index === entry.childIndex)?.completedAt ?? entry.task.completedAt;
  const completedOn = completedAt ? seoulToday(new Date(completedAt)) : null;
  const repeat = completedDates && !entry.done && !entry.plan && entry.childIndex === undefined && entry.task.calendar?.recurring;
  return dutyCalendarOccurrences(entry.task, entry.childIndex, { start, end }, completedOn, explicitOnly)
    .flatMap(interval => {
      const current = interval.occurrenceOn ? { ...entry, occurrence: interval } : entry;
      const day = interval.occurrenceOn ?? interval.dueOn ?? interval.from;
      const checked = !entry.done && entry.childIndex === undefined && !entry.plan && !entry.help &&
        interval.shape === "dot" && !!entry.task.completedOccurrences?.[interval.from];
      const occurrence = checked || repeat && completedDates.has(day) ? { ...current, done: true, occurrenceDone: true } : current;
      const state = signals(occurrence, today, actorId);
      if (!matchesCalendarSignals(signalFilters, entry.task.metadata?.leadTeam ?? null, state)) return [];
      const done = isCalendarDone(occurrence);
      return [{ entry: occurrence, interval: { ...interval, dotPriority: calendarDotPriority(state, done), overdue: state.deadline === "overdue" }, done }];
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
  const amount = entry.plan?.expense?.amount;
  if (entry.plan?.expense && amount != null) return dotExpenseLabel(entry.plan.expense) + " · " + amount.toLocaleString("ko-KR") + "원";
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

// Presentation and personal filters only. Actions still require the real entry.done.
function isCalendarDone(entry: CalendarEntry) {
  return entry.done || !!entry.personalDone;
}

function completionLabel(entry: CalendarEntry) {
  if (entry.help) return "협조 완료";
  if (entry.personalDone) return "내 담당 완료";
  return entry.occurrenceDone ? "회차 완료" : "완료";
}

function entrySummary(entry: CalendarEntry, today: string, actorId: string, includeDeadline = true) {
  if (entry.help) {
    const { context, status, request } = entry.help;
    return ["받은 협조", request.unread && "새 소식", context, "요청자 " + request.senderName, status, entry.help.action].filter(Boolean).join(" · ");
  }
  const state = signals(entry, today, actorId);
  const cooperation = calendarCooperation(entry.plan, actorId);
  const expenses = dotExpenseSummary(entry);
  const budget = entry.plan?.expenseSuppressed ? "" : calendarExpenseSummary(entry.task.metadata);
  return [entry.plan && [entry.plan.caseTitle, entry.plan.stepTitle].filter(Boolean).join(" › "),
    entry.task.metadata?.leadTeam, entry.stageDirection && "단계 전체 협조", cooperation && [cooperation.direction, cooperation.status].join(" · "),
    includeDeadline && (state.deadline === "overdue" && state.daysLeft ? `${-state.daysLeft}일 경과` : dotDeadlineLabel(state)),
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
  const { repeat, repeatRule } = dutyDatePlan(task, childIndex);
  return { ...task, dueOn, calendar: { ...defaultSharedDutyCalendar, ...task.calendar, startOn, recurring, repeat, repeatRule } };
}

function entryCategory({ task, childIndex }: CalendarEntry, categories?: ReadonlyMap<string, string>) {
  const childSection = childIndex !== undefined ? task.structure?.checklist[childIndex]?.section : undefined;
  return childSection?.trim() || categories?.get(task.id)?.trim() || task.structure?.section?.trim();
}

function OverflowTaskRow({ entry, summary, deadline, middle, shape, bandLabel, shared, collapsed, actorId, open }: {
  middle?: string;
  summary: string;
  deadline: DutyDeadline;
  entry: CalendarEntry; shape: "bar" | "dot"; bandLabel?: string; shared?: boolean; collapsed: boolean; actorId: string; open: () => void;
}) {
  const kindId = useId();
  const contextId = useId();
  const cooperation = entryCooperation(entry, actorId);
  const { dueOn, startOn } = entryDates(entry);
  const shownDate = cooperation ? cooperation.date : dueOn ?? startOn;
  const dateLabel = cooperation?.dateLabel ?? (!dueOn && startOn ? "시작" : "마감");
  const done = isCalendarDone(entry);
  return <li data-completed={done || undefined} data-personal-completed={entry.personalDone || undefined}
    data-calendar-overflow-item={entryKey(entry)} data-overflow-hidden={collapsed || undefined}>
    <button type="button" aria-label={detailLabel(entry)}
      aria-describedby={kindId + " " + contextId} onClick={open}>
      <span className="shared-calendar-overflow-title">
        <span className="shared-calendar-overflow-kind" id={kindId}>
          {done && <CalendarDoneMark shape={shape} cooperation={!!cooperation || !!entry.stageDirection} />}
          <span className="shared-calendar-overflow-shape" data-shape={shape}>{entry.help ? "협조" : shape === "dot" ? "점" : "띠"}</span>
          {shared && <CalendarShareMark place="overflow" />}
          {bandLabel && <span>{bandLabel}</span>}
        </span>
        <strong className={done && shape === "bar" ? "shared-calendar-done-band-title" : undefined}>{entry.title}</strong>
      </span>
      <span className="shared-calendar-overflow-context" id={contextId}>
        {middle && <span className="shared-calendar-overflow-parent">중분류 {middle}</span>}
        {collapsed && <span className="shared-calendar-overflow-hidden">접힌 일정</span>}
        {!cooperation && <span className="shared-calendar-overflow-status" data-completed={done}>{done ? completionLabel(entry) : "진행 중"}</span>}
        {!entry.help && (cooperation?.direction === "받은 협조" ? <span>요청자 {cooperation.requesterName}</span>
          : <span>{cooperation ? "협조 담당" : "담당"} {dutyAssigneeLabel(entry.task)}</span>)}
        <span>{summary}</span>
        <DutyDeadlineBadge state={deadline} />
        <span>{dateLabel} {shownDate ? <time dateTime={shownDate}>{shownDate}</time> : "미정"}</span>
      </span>
    </button>
  </li>;
}

function DutyAgendaRow({ orderButtons, entry, shape, actorId, today, category, middle, triggerProps, menuProps, canEdit, onEdit, busy, memos, time, now, date, onRecordDay }: {
  orderButtons?: ReactNode;
  date:string;
  onRecordDay?:RecordDutyDay;
  shape: CalendarInterval["shape"];
  time?: DutyRowTime;
  now?: string;
  memos?: StageMemoPreview[];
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
  const { task, title, workType, childIndex, plan } = entry;
  const done = isCalendarDone(entry);
  const ownerLabel = dutyOwnerLabel(task);
  const child = childIndex !== undefined;
  const { dueOn, startOn } = entryDates(entry);
  const cooperation = entryCooperation(entry, actorId);
  const received = cooperation?.direction === "받은 협조";
  const expenses = dotExpenseSummary(entry);
  const budget = plan?.expenseSuppressed ? "" : calendarExpenseSummary(task.metadata);
  const shownDate = cooperation ? cooperation.date : dueOn ?? startOn;
  const deadline = signals(entry, today, actorId);
  const dateLabel = cooperation?.dateLabel ?? (!dueOn && startOn ? "시작" : "마감");
  const nameId = useId();
  const showMiddle = middle && (child || title !== middle);
  const editable = !entry.help && !plan && !!onEdit && !!canEdit?.(task, childIndex);
  const editParent = child && !!onEdit && !!canEdit?.(task);
  const recorded = recordedDutyTitles(task, childIndex);
  const subtaskSummary = !child && (recorded.length > 1 || recorded.length === 1 && recorded[0] !== title) && recorded.join(" · ");
  const current = !done && currentDutyTime(time, now);
  const timeId = nameId + "-time";
  return <li className="shared-duty-calendar-task" data-work-type={workType ?? undefined} data-completed={done || undefined}
    data-agenda-task={task.id} data-agenda-help={entry.help?.request.id} data-agenda-child={childIndex} data-current-time={current || undefined} data-personal-completed={entry.personalDone || undefined}>
    <div className="shared-duty-calendar-task-line">
      <div className="shared-agenda-title-line">
        <DutyTimeLabel id={timeId} time={time} current={current} />
        {task.visibility === "team" && <CalendarShareMark place="agenda" />}
        <button type="button" className="shared-duty-calendar-task-trigger" {...triggerProps}
          aria-describedby={[time && timeId, done && nameId + "-status", triggerProps["aria-describedby"]].filter(Boolean).join(" ") || undefined}>
          <span id={nameId} className={done && shape === "bar" ? "shared-calendar-done-band-title" : undefined}>{title}</span>
          {entry.help && <span className="shared-calendar-help-action">{entry.help.action} ›</span>}
        </button>
        {cooperation && <CalendarStateChip className="shared-agenda-cooperation" tone="info" icon="share">{cooperation.direction}{entry.help && " · 자료 요청"}</CalendarStateChip>}
        {entry.help?.request.unread && <CalendarStateChip className="shared-agenda-cooperation" tone="action">새 소식</CalendarStateChip>}
        {done && <CalendarStateChip id={nameId + "-status"} className="shared-duty-completed" tone="done" icon={false}><CalendarDoneMark shape={shape} cooperation={!!cooperation || !!entry.stageDirection} />{completionLabel(entry)}</CalendarStateChip>}
        {workType && <span className="shared-duty-work-type" data-work-type={workType}>{workTypeLabels[workType]}</span>}
      </div>
      {(editable || menuProps) && <div className="shared-agenda-actions">
        {editable && <button type="button" className="shared-agenda-edit" data-agenda-edit="entry" aria-describedby={nameId}
          title="업무 정보 수정" aria-label="업무 정보 수정" disabled={busy}
          onClick={event => onEdit?.(task.id, childIndex, event.currentTarget)}><WorkflowActionIcon icon="edit" /></button>}
        {menuProps && <button type="button" className="shared-calendar-agenda-menu" title="업무 메뉴" {...menuProps}><WorkflowActionIcon icon="more" /></button>}
      </div>}
    </div>
    {!child && !entry.help && !plan && shape === "dot" && <DutyDayCheck task={task} date={date} disabled={busy}
      onChange={task.assigneeId === actorId && onRecordDay ? (day,checked,index) => onRecordDay(task,day,checked,index) : undefined} />}
    <CalendarMemoPreview rows={memos} />
    <dl className="shared-agenda-facts">
      {cooperation && <div><dt>상태</dt><dd><CalendarStateChip tone={done ? "done" : received ? "action" : "info"}>{cooperation.status}</CalendarStateChip></dd></div>}
      <div><dt>{received ? "요청자" : cooperation ? "협조 담당" : "담당"}</dt>
        <dd>{received ? cooperation.requesterName : dutyAssigneeLabel(task)}</dd></div>
      <div><dt>{dateLabel}</dt>
        <dd>{shownDate ? <time dateTime={shownDate}>{shortDate.format(new Date(shownDate))}</time> : "미정"}
          <DutyDeadlineBadge state={deadline} className="shared-agenda-deadline" /></dd></div>
    </dl>
    <dl className="shared-agenda-context">
      <div><dt className="visually-hidden">표시 방식</dt><dd className="shared-agenda-shape" data-kind={shape}>
        {shape === "dot" ? "점 업무" : "띠 업무"}
      </dd></div>
      {(category || middle) && <div>
        <dt>분류</dt><dd id={editParent ? nameId + "-category" : undefined}>
          {category && <span data-agenda-category="">{category}</span>}
          {category && showMiddle && <span aria-hidden="true"> › </span>}
          {showMiddle && <span>{middle}</span>}
          {!category && !showMiddle && <span>{middle}</span>}
        </dd>
      </div>}
      {entry.help && <div><dt>요청 대상</dt><dd>{entry.help.context}</dd></div>}
      {entry.help?.completedOn && <div><dt>확인일</dt><dd><time dateTime={entry.help.completedOn}>{shortDate.format(new Date(entry.help.completedOn))}</time></dd></div>}
      {plan && <div><dt>연결 업무</dt><dd>{plan.caseTitle} › {plan.stepTitle}</dd></div>}
      {ownerLabel && <div><dt>주관</dt><dd>{ownerLabel}</dd></div>}
      {(expenses || budget) && <div><dt>{expenses ? "점 업무 지출" : "예산"}</dt><dd>{expenses || budget}</dd></div>}
      {subtaskSummary && <div><dt>체크 항목</dt><dd>{subtaskSummary}</dd></div>}
    </dl>
    {editParent && <button type="button" className="shared-agenda-parent-edit" data-agenda-edit="parent"
      aria-describedby={category || middle ? nameId + "-category" : nameId} disabled={busy}
      onClick={event => onEdit?.(task.id, undefined, event.currentTarget)}>
      등록 업무 수정
    </button>}
    {orderButtons}
  </li>;
}

type HintControls = { show: (target: TaskTrigger, hover: boolean) => void; leave: () => void; close: () => void };

// Keep hover state in the portal's owner. Crossing a few ribbons should not
// render all the date cells, agenda and both sidebars on every pointer event.
function CalendarHintLayer({ holidays, controls, id, tasks, categoryByDuty, categoryHistory, middleTitles, today, timeline, memosFor }:
  Pick<Props, "tasks" | "categoryByDuty" | "categoryHistory" | "middleTitles" | "today" | "timeline" | "holidays"> & {
    id: string; controls: Ref<HintControls>; memosFor: (entry: CalendarEntry) => StageMemoPreview[] | undefined;
  }) {
  const [hint, setHint] = useState<TaskTrigger | null>(null);
  const enterTimer = useRef<number | undefined>(undefined);
  const leaveTimer = useRef<number | undefined>(undefined);
  function clearTimers() {
    window.clearTimeout(enterTimer.current);
    window.clearTimeout(leaveTimer.current);
  }
  function close() {
    clearTimers();
    setHint(null);
  }
  function leave() {
    clearTimers();
    leaveTimer.current = window.setTimeout(() => {
      setHint(current => document.activeElement === current?.button ? current : null);
    }, 150);
  }
  useLayoutEffect(() => clearTimers, []);
  useImperativeHandle(controls, () => ({
    close, leave,
    show(target, hover) {
      clearTimers();
      if (target.button === hint?.button && target.key === hint.key) return;
      const reveal = () => {
        if (target.button.isConnected && !target.button.disabled && !target.button.hasAttribute("data-inbox-highlight")) setHint(target);
      };
      // Never mount a timeline for a mouse passing by. Keyboard focus is immediate.
      if (hover) {
        setHint(null);
        enterTimer.current = window.setTimeout(reveal, 120);
      } else reveal();
    },
  }), [hint]);
  const entry = hint && fromTrigger(hint, tasks);
  const active = hint && hint.button.isConnected && entry?.task.revision === hint.entry.task.revision ? hint.button : null;
  useLayoutEffect(() => {
    if (!active) return;
    active.setAttribute("aria-describedby", id);
    return () => { if (active.getAttribute("aria-describedby") === id) active.removeAttribute("aria-describedby"); };
  }, [id, active]);
  if (!hint || !active || !entry) return null;
  const category = entryCategory(entry, categoryByDuty);
  const history = category && categoryHistory?.get(category.trim().normalize("NFKC").toLocaleLowerCase("ko-KR"));
  return <CalendarTaskContext holidays={holidays} id={id} task={calendarContextTask(entry)} entryTitle={entry.title} category={category || undefined}
    personalDone={entry.personalDone} middle={middleTitles?.get(entry.task.id)} anchor={active} today={today} dotExpenseSummary={dotExpenseSummary(entry)}
    history={history || noHistory} timeline={hint.ribbon ? timeline : undefined} memos={memosFor(entry)}
    onPointerEnter={clearTimers} onPointerLeave={leave} onDismiss={close} />;
}

function keepToolbarFocusVisible(target: HTMLElement) {
  if (!target.matches(":focus-visible") || target.closest("[data-calendar-focus]")) return;
  // The fixed navigation sits inside the browser viewport. Native tab scrolling misses it.
  const bottom = target.closest(".admin-app")?.querySelector(".admin-mobile-nav")?.getBoundingClientRect();
  if (!bottom?.height) return;
  const overlap = target.getBoundingClientRect().bottom - bottom.top;
  if (overlap > -4) window.scrollBy({ top: Math.ceil(overlap + 4), behavior: "instant" });
}

function CalendarSources({ originals, official, corrected, onOpen }: {
  originals: InstitutionEvent[]; official?: boolean; corrected?: boolean; onOpen?: (event: InstitutionEvent) => void;
}) {
  return <details className="calendar-sources">
    <summary>{official ? "휴일 출처와 정정 방법" : "원본 보기"}{originals.length > 0 && " · " + originals.length + "건"}</summary>
    {official && <p>{corrected && "관리자가 정정한 공휴일입니다. "}전국 공휴일은 관리자가 ‘학사일정 → 공휴일 관리’에서 정정할 수 있습니다.</p>}
    {!originals.length && <p>교육원 일정과 초안은 전체 업무에서 ‘학사·기관 일정’과 ‘현재 학사 초안 함께 보기’를 켜고 확인하세요.</p>}
    {originals.map(o => <button key={o.source + o.id} type="button" className="calendar-original" onClick={() => onOpen?.(o)}>
      <span>{calendarSourceLabel(o.source)} · {o.start}{o.end !== o.start && " ~ " + o.end}</span>
      {o.title}
    </button>)}
    {originals.some(o => o.source === "draft") && <p>초안은 이 브라우저의 학사일정에서 수정할 수 있습니다.</p>}
  </details>;
}

export function SharedDutyCalendar({ sharedOnly, institutionEvents, holidays, onInstitutionEvent, onPeriodChange, focusToggle, scopeControls, onFindMaterials, sharedTasks, sharedStageHelpTasks, onShowShared, loadStageHelp, loadOverdueProgress, loadDotPlans, dotRevision = 0, actorTeam, assignees, tasks, today, actorId, busy, saving = false, actionError, categoryHistory, onComplete, recentColors,
  categoryByDuty, middleTitles, categoryFilter, filterTask, quickFilters, cooperationInbox, pinStorageKey, selectionStorageKey, windowRange, windowFilters, personalFilterActive = false, requestedDay, memoScope, onRemoveTaskMemo, canEditTask, canDeleteTask,
  onEditCalendar, onDeleteTask, trashAvailable, timeline, onOpenWorkflow, onRegisterDate, quickCategories, favoriteById, favoriteTitle, canManageCopies, onFavoriteDetail, copySources, copyApi, onRetryCopy, onCopyFavorite, favoriteShape, favoriteTrash, repeatTrash, recurringQuickCategories, canEditQuick, onEditQuick, onReuseQuick, canReuseQuick,
  canToggleQuickDate, onToggleQuickDate, canToggleQuickRecurring, onToggleQuickRecurring, onCreateRecurring, repeatReveal, onRecordDay,
  onOpenTask, onPlaceExisting, canEditDetails, onEditDetails }: Props) {
  const [initialView] = useState(() => readCalendarView(window.location.href));
  const [mode, setMode] = useState<Mode>(initialView.mode ?? "month");
  const [signalFilters, setSignalFilters] = useState(windowFilters?.signals ?? noSignalFilters);
  const planList = useCalendarRows(loadDotPlans, dotRevision);
  // A verified progress toggle already emits stageHelpChanged. Only advances
  // of the full workflow list should force a second source of invalidation.
  const stageList = useCalendarRows(loadStageHelp, timeline?.listRevision ?? dotRevision, stageHelpChanged);
  const stageDirection = useMemo(() => calendarStageDirections(stageList.plans, actorId), [stageList.plans, actorId]);
  const receivedHelp = useMemo(() => receivedHelpRows(stageList.plans, actorId, today)
    .map(row => receivedHelpEntry(row, today)), [stageList.plans, actorId, today]);
  const [search, setSearch] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState(() => ({ key: selectionStorageKey, date: initialView.date ?? restoreDate(selectionStorageKey) }));
  const [menu, setMenu] = useState<TaskTrigger | null>(null);
  const hints = useRef<HintControls>(null);
  const [dialog, setDialog] = useState<TaskDialog | null>(null);
  const [pickerDate, setPickerDate] = useState<string | null>(null);
  const memo = useCalendarMemos(memoScope, actorId, busy);
  const [memoEdit, setMemoEdit] = useState<MemoEdit | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dropDate, setDropDate] = useState<string | null>(null);
  type Placement = { task: CalendarQuickTask; favorite: boolean; revision?: number; exactSource?: boolean };
  const dragSource = useRef<Placement | null>(null);
  const [pendingDrop, setPendingDrop] = useState<(Placement & { day: string; opener?: HTMLButtonElement; edit?: boolean; alternate?: {id:string; revision?:number} | null }) | null>(null);
  const dropHelp = useId();
  const pickerHost = useRef<HTMLDivElement>(null);
  const pickerId = useId();
  const [overflow, setOverflow] = useState<{
    value: string; scope: "dots" | "all"; anchor: HTMLButtonElement; source: readonly SharedDuty[];
  } | null>(null);
  const overflowId = useId();
  const date = (selection.key === selectionStorageKey ? selection.date : restoreDate(selectionStorageKey)) ?? today;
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
    const applyWidth = (width: number) => {
      if (!width) return;
      setCompactBoard(width <= 450);
      const ranges = [
        width <= 840 && "short-labels",
        width > 450 && width <= 740 && "medium",
        width <= 450 && "compact",
        width <= 360 && "small",
      ].filter(Boolean).join(" ");
      if (element.dataset.calendarWidth !== ranges) element.dataset.calendarWidth = ranges;
    };
    // The observer may run after the first interaction. Size touch targets
    // synchronously before paint, using the same content box as the observer.
    const style = getComputedStyle(element);
    applyWidth(element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const resize = new ResizeObserver(([entry]) => applyWidth(entry.contentRect.width));
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  const pendingFocus = useRef(false);
  const favorites = useMemo(() => new Map(quickCategories?.flatMap(group =>
    group.tasks.map(task => [task.id, task] as const))), [quickCategories]);
  const repeats = useMemo(() => new Map(recurringQuickCategories?.flatMap(group =>
    group.tasks.map(task => [task.id, task] as const))), [recurringQuickCategories]);
  const copyPlans = useMemo(() => copySources && timeline && favoriteById
    ? calendarCopyIndex(copySources,timeline.cases,favoriteById,favoriteTrash?.ids) : undefined,
    [copySources,timeline?.cases,favoriteById,favoriteTrash?.ids]);
  const quickById = useMemo(() => new Map([...favorites, ...repeats]), [favorites, repeats]);
  const sectionFilter = workflowSectionKey(categoryFilter ?? "");
  const supportsSharedJump = !!onShowShared;
  const taskEntries = useMemo(() => tasks.flatMap(task => calendarEntries(task, true)), [tasks]);
  const ordinary = useMemo(() => taskEntries.filter(entry => filterTask
    ? filterTask(entry.task, entry.childIndex) : !sectionFilter || workflowSectionKey(entryCategory(entry, categoryByDuty) || "미지정") === sectionFilter),
    [taskEntries, filterTask, sectionFilter, categoryByDuty]);
  const parents = useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const { scopedEntries, sentCooperationEntries } = useMemo(() => {
    const sentCooperationEntries = new Map<string, CalendarEntry>();
    const dots = planList.plans.flatMap(plan => {
      const parent = parents.get(plan.dutyId);
      const ownCooperation = isDotCooperation(plan) && (plan.requesterId === actorId || plan.assigneeId === actorId);
      // The authorized DOT row can be shared independently of its parent duty.
      if ((sharedOnly || windowRange === "team") && !parent && !ownCooperation) return [];
      if (windowFilters?.assignee && plan.requesterId !== windowFilters.assignee && plan.assigneeId !== windowFilters.assignee) return [];
      if (personalFilterActive && plan.requesterId !== actorId && plan.assigneeId !== actorId) return [];
      if (sectionFilter && !personalFilterActive && (!parent || filterTask && !filterTask(parent))) return [];
      const entry = { ...scopedDotEntry(plan, parent, actorId, today), stageDirection: stageDirection(plan) };
      if (supportsSharedJump && windowRange === "mine" && ownCooperation && plan.requesterId === actorId) {
        sentCooperationEntries.set(plan.id, entry);
        return [];
      }
      return [entry];
    });
    // A request belongs to its recipient in every range, even with no parent assignment.
    const help = receivedHelp.filter(entry => {
      if (windowFilters?.assignee && windowFilters.assignee !== actorId) return false;
      if (!sectionFilter || personalFilterActive) return true;
      const request = entry.help.request;
      const parent = request.canOpenCase && parents.get(request.caseId);
      return !!parent && (filterTask ? filterTask(parent)
        : workflowSectionKey(categoryByDuty?.get(parent.id) ?? "미지정") === sectionFilter);
    });
    return { scopedEntries: [...ordinary, ...dots, ...help], sentCooperationEntries };
  }, [parents, ordinary, categoryByDuty, sectionFilter, filterTask, planList.plans, stageDirection, receivedHelp, actorId, today, sharedOnly, windowRange, windowFilters?.assignee, personalFilterActive, supportsSharedJump]);
  const { start, end } = useMemo(() => range(date, mode), [date, mode]);
  const overdueCandidates = useMemo(() => {
    const unique = new Map<string, ReturnType<typeof projectEntry>[number]>();
    // A weekly view or the start of a new month must not hide recent deadlines.
    const from = dutyDateAdd(today, -13), through = dutyDateAdd(today, -1);
    for (const entry of scopedEntries) {
      if (entry.help || !owesCalendarWork(entry, actorId)) continue;
      for (const item of projectEntry(entry, from, through, signalFilters, today, actorId)) {
        // Count the deadline endpoint only, even when both ends show the same status.
        const { dueOn, through } = item.interval;
        if (!item.done && dueOn && through === dueOn && overdueDays(dueOn, today))
          unique.set((entry.plan ? "dot:" : "duty:") + entryKey(item.entry), item);
      }
    }
    return [...unique.values()].sort((a, b) => (a.interval.dueOn ?? "").localeCompare(b.interval.dueOn ?? "")
      || a.entry.title.localeCompare(b.entry.title, "ko"));
  }, [scopedEntries, signalFilters, today, actorId]);
  const hasCompletedOccurrences = useMemo(() => planList.plans.some(plan => plan.occurrenceOn && plan.done &&
    timeline?.cases.get(plan.dutyId)?.status === "open"), [planList.plans, timeline?.cases]);
  const needsProgress = useMemo(() => hasCompletedOccurrences || overdueCandidates.some(({ entry }) =>
    timeline?.cases.get(entry.plan?.dutyId ?? entry.task.id)?.status === "open"), [hasCompletedOccurrences, overdueCandidates, timeline?.cases]);
  const progress = useOverdueProgress(needsProgress ? loadOverdueProgress : undefined, dotRevision);
  const completedDates = useMemo(() => completedCalendarOccurrences(progress, planList.plans), [progress, planList.plans]);
  const scheduled = useMemo(() => scopedEntries.flatMap(entry =>
    projectEntry(entry, start, end, signalFilters, today, actorId, completedDates.get(entry.task.id))),
    [scopedEntries, start, end, signalFilters, today, actorId, completedDates]);
  const memoCaseIds = useMemo(() => scheduled.flatMap(({ entry }) => {
    if (entry.help) return [];
    const work = timeline?.cases.get(entry.plan?.dutyId ?? entry.task.id);
    return work ? [work.id] : [];
  }), [scheduled, timeline?.cases]);
  const memoRows = useStageMemoPreviews(timeline?.loading || timeline?.error ? undefined : timeline?.stageMemos,
    memoCaseIds, timeline?.listRevision ?? timeline?.cases);
  function memosFor(entry: CalendarEntry) {
    if (entry.help) return;
    const work = timeline?.cases.get(entry.plan?.dutyId ?? entry.task.id);
    const rows = work && memoRows.get(work.id);
    return entry.plan ? rows?.filter(row => row.stepKey === entry.plan?.stepKey) : rows;
  }
  const inboxEntries = useMemo(() => new Map(scopedEntries.filter(entry => !entry.help && entry.childIndex === undefined)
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
  const { preview } = useCooperationPreferences(memoScope?.projectId, actorId);
  const [spotlight, setSpotlight] = useState<{ id: string; day: string; waitForScope?: boolean; fallback?: () => void; request?: RequestPreview; overdue?: boolean }>();
  const [anchor, setAnchor] = useState<HTMLElement>();
  const clearPreview = useCallback(() => setSpotlight(undefined), []);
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
      return { date: day, reveal(fallback, request) {
        if (revealShared) onShowShared?.();
        selectDate(day);
        setSpotlight({ id: key, day, waitForScope: revealShared, fallback, request });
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
      if (!spotlight.overdue) {
        marked.focus({ preventScroll: true });
        marked.scrollIntoView({ block: "center", inline: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      }
      if (spotlight.request && preview) setAnchor(marked);
      else timer = window.setTimeout(clearPreview, spotlight.overdue ? 5000 : 2600);
    });
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timer); if (marked) delete marked.dataset.inboxHighlight; setAnchor(undefined); };
  }, [spotlight, waitingForScope, preview, clearPreview]);

  const searchIndex = useMemo(createDutySearchIndex, [scopedEntries, quickById, categoryByDuty, middleTitles]);
  const matchesSearch = useMemo(() => createDutySearch(search, searchIndex), [search, searchIndex]);
  const searchResults = useMemo(() => matchesSearch ? scopedEntries.filter(entry =>
    (!pendingOnly || !isCalendarDone(entry)) &&
    matchesCalendarSignals(signalFilters, entry.task.metadata?.leadTeam ?? null, signals(entry, today, actorId)) &&
    matchesSearch(entry.title, entry.help?.context, entry.help?.request.senderName, entry.plan?.caseTitle, entry.plan?.stepTitle, entry.task.title,
      middleTitles?.get(entry.task.id), entryCategory(entry, categoryByDuty)))
    .map(entry => ({ entry, done: Number(isCalendarDone(entry)), due: dutyDatePlan(entry.task, entry.childIndex).dueOn ?? "9999" }))
    .sort((left, right) => left.done - right.done || left.due.localeCompare(right.due) ||
      left.entry.title.localeCompare(right.entry.title, "ko"))
    .map(row => row.entry) : [], [scopedEntries, matchesSearch, categoryByDuty, middleTitles, signalFilters, today, actorId, pendingOnly]);
  const templateResults = useMemo(() => matchesSearch ? [...quickById.values()].filter(task => task.kind === "template" &&
    matchesSearch(task.title, task.category, task.parentTitle)) : [], [quickById, matchesSearch]);
  const searchCount = searchResults.length + templateResults.length;
  const viewMonth = mode === "month" ? date.slice(0, 7) : undefined;
  useEffect(()=>{onPeriodChange?.(start,end);},[start,end,onPeriodChange]);
  // Only assign events to days in this month's or week's visible grid. The day
  // picker, printed markers and agenda must all use the same date boundaries.
  const eventsByDay = useMemo(() => {
    const byDay = new Map<string, CalendarItem[]>();
    for (const event of institutionEvents ?? []) {
      const last = event.end < end ? event.end : end;
      for (let day = event.start > start ? event.start : start; day <= last; day = dutyDateAdd(day, 1)) {
        const items = byDay.get(day) ?? [];
        items.push(event);
        byDay.set(day, items);
        if (day === last) break;
      }
    }
    return byDay;
  }, [institutionEvents, start, end]);
  const selectedDay = eventsByDay.get(date) ?? [];
  const selectedEvents = selectedDay.filter(item => !isDayOff(item));
  const holidayOriginals = [...new Set(selectedDay.filter(isDayOff).flatMap(item => item.originals))];
  const correction = holidayOverride(date, holidays?.holidayData);
  const officialHoliday = !!nationalHoliday(date, holidays?.holidayData);
  const directHoliday = !officialHoliday && holidayOriginals.length === 1 ? holidayOriginals[0] : undefined;
  const selectedHoliday = holidayName(date, holidays, true);
  const weeks = useMemo(() => {
    const results = [];
    const shown = pendingOnly ? scheduled.filter(item => !item.done) : scheduled;
    for (let from = start; from <= end; from = dutyDateAdd(from, 7)) {
      const layout = layoutCalendarWeek(shown, from, 7, viewMonth, true, ({ task }) =>
        ribbonScopeOrder.indexOf(bandScopeFor(task) ?? "personal"));
      const dates = Array.from({ length: 7 }, (_, column) => {
        const value = dutyDateAdd(from, column);
        const ribbons = layout.ribbonsByColumn[column];
        const dots = layout.dotRowsByColumn[column]?.dots ?? layout.headerDotsByColumn[column];
        const visibleDots = dots.slice(0, headerDotLimit);
        // Show one label on the actual due date, even when multiple DOTs are collapsed.
        // A start date or today's temporary inbox placement must not label that day as due.
        const dayState = dutyDeadline(value, today);
        const dueHere = ({entry, interval}: typeof dots[number]) =>
          interval.dueOn === value && signals(entry, today, actorId).deadline === "soon";
        const countdown = value > today && dayState.deadline === "soon" && (dots.some(dueHere) || ribbons.some(dueHere))
          ? dotDeadlineLabel(dayState) : "";
        const events = eventsByDay.get(value) ?? [];
        const markers = events.filter(item => !isDayOff(item)).map(item => item.originals[0]);
        const holiday = holidayName(value, holidays);
        return {
          value, label: fullDate.format(new Date(value)), count: ribbons.length + dots.length, ribbons, dots, visibleDots,
          shared: ribbons.some(item => item.interval.shared),
          hidden: layout.hiddenByColumn[column], extraDots: dots.length - visibleDots.length,
          markers, countdown, holiday: holiday && holidayName(value, holidays, true), caption: holidayCaption(holiday),
        };
      });
      const lanes = Math.min(3, Math.max(...dates.map(day => day.markers.length)));
      results.push({ from, dates, segments: layout.segments, lanes });
    }
    return results;
  }, [scheduled, pendingOnly, start, end, viewMonth, eventsByDay, holidays, today, actorId, actorTeam, assignees]);
  // Use the same authorized, filtered occurrences as the grid. Include tasks
  // behind an overflow button, but never the start marker of a two-date DOT.
  const dueToday = useMemo(() => {
    if (today < start || today > end || (viewMonth && !today.startsWith(viewMonth))) return [];
    const due = scheduled.filter(({interval, done}) => !done && interval.dueOn === today);
    return entriesOnDate(due, today).flatMap(({entry, interval}) => {
      const state = signals(entry, today, actorId);
      return state.daysLeft === 0 ? [{entry, interval, cooperation: state.cooperation}] : [];
    });
  }, [scheduled, today, start, end, viewMonth, actorId]);

  const briefingTasks = useMemo(() => viewMonth ? [...new Map(scheduled.flatMap(({ entry, interval }) => {
    const dueOn = interval.dueOn;
    if (isCalendarDone(entry) || !dueOn || dueOn < today || !dueOn.startsWith(viewMonth)) return [];
    const inputName = entry.task.assignedByName.trim();
    const inputPeople = assignees?.filter(person => entry.plan
      ? person.id === entry.plan.requesterId : !!inputName && person.name.trim() === inputName);
    const inputTeam = entry.plan?.requesterId === actorId ? actorTeam
      : inputPeople?.length === 1 ? inputPeople[0].team : undefined;
    const group = inputTeam === "교육원" ? "institution" : dutyBandScopeForTeam(inputTeam);
    if (!group) return [];
    return [[entryKey(entry), { entry, dueOn, group }] as const];
  })).values()].sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.entry.title.localeCompare(b.entry.title, "ko")).slice(0, 5) : [],
    [viewMonth, scheduled, today, assignees, actorId, actorTeam]);
  const briefingGroups = [
    { key: "important", label: "중요업무", color: "#f4f6f8" },
    ...ribbonScopeOrder.filter(scope => scope !== "personal")
      .map(scope => ({ key: scope, label: dutyBandPalette[scope].label + " 업무", color: dutyBandPalette[scope].color })),
  ];

  const overdueTasks = useMemo(() => overdueCandidates.filter(({ entry, interval }) => {
    if (timeline?.loading) return false;
    const work = timeline?.cases.get(entry.plan?.dutyId ?? entry.task.id);
    if (!work) return true;
    if (work.status === "closed" || (loadOverdueProgress && progress === undefined)) return false;
    const occurrence = entry.plan ? entry.plan.occurrenceOn : dutyDatePlan(entry.task, entry.childIndex).recurring ? interval.dueOn : null;
    return !progress || !overdueWorkFinished(progress, work.id, occurrence, planList.plans, entry.plan?.stepKey);
  }), [overdueCandidates, timeline?.cases, timeline?.loading, loadOverdueProgress, progress, planList.plans]);
  const overdueRows: CalendarOverdueRow[] = overdueTasks.map(({ entry, interval }) => {
    const dueOn = interval.dueOn!;
    const id = (entry.plan ? "dot:" : "duty:") + entryKey(entry);
    return {
      id, dueOn, title: entry.title, kind: interval.shape, color: interval.color,
      category: lateCategory(entry.plan ? parents.get(entry.plan.dutyId) : entry.task, entry.plan),
      joint: !entry.plan && (entry.task.assigneeId !== actorId || entry.task.assignmentRole === "coassignee"),
      context: entry.plan ? [entry.plan.stepTitle, entry.plan.note].filter(Boolean).join(" · ")
        : [entry.childIndex !== undefined && entry.task.title, entryCategory(entry, categoryByDuty), dutyAssigneeLabel(entry.task)].filter(Boolean).join(" · "),
      locate() {
        selectDate(dueOn);
        const target = entry.childIndex === undefined ? (entry.plan ? "dot:" : "duty:") + entry.task.id : id;
        setSpotlight({ id: target, day: dueOn, overdue: true });
      },
      open(button) {
        selectDate(dueOn);
        if (entry.plan) openDotAssignment(entry.plan.id);
        else if (onOpenTask) onOpenTask(entry.task.id, entry.childIndex, button, dueOn);
        else openDayAgenda(dueOn);
      },
    };
  });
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
  const pickerTasks = pendingOnly ? pendingTasks : activeTasks;
  // The selected-day agenda has its own order. Date previews and quick actions
  // continue to use the calendar's existing priority order.
  const personalOrder = useDayOrder(memoScope,actorId,date,busy);
  const timedTasks = useMemo(() => activeTasks.filter(item => !pendingOnly || !item.done)
    .map(({ entry, interval }) => ({
      entry, shape: interval.shape, time: agendaTime(entry, date), title:entry.title, done:isCalendarDone(entry),
      key:dayKey(memoScope?.projectId??"",actorId,date,
        (entry.plan ? "plan:" : entry.help ? "help:" : "duty:")+entryKey(entry))
    }))
    .sort((a, b) => Number(isCalendarDone(a.entry)) - Number(isCalendarDone(b.entry)) || compareTimes(a.time, b.time)),
  [activeTasks, pendingOnly, date, actorId, memoScope?.projectId]);
  const agendaTasks = rankDay(timedTasks,personalOrder.keys);
  const movableCount = agendaTasks.filter(item=>!item.done).length;
  const now = useAgendaClock(date === today && agendaTasks.some(({ entry, time }) => !isCalendarDone(entry) && time?.start && time.end));
  const dayTotals = useMemo(() => {
    let completed = 0, personal = 0, cooperation = 0, open = 0;
    for (const { entry } of activeTasks) {
      if (signals(entry, today, actorId).cooperation) {
        cooperation++;
        if (!entry.done) open++;
      } else {
        if (entry.done) completed++;
        if (entry.personalDone) personal++;
      }
    }
    const ordinary = activeTasks.length - cooperation;
    const totals: {label:string; tone:CalendarTone}[] = [];
    if (ordinary || !cooperation) {
      totals.push({label:`진행 ${ordinary - completed - personal}건`, tone:"info"}, {label:`완료 ${completed}건`, tone:"done"});
    }
    if (personal > 0) totals.push({label:`내 담당 완료 ${personal}건`, tone:"done"});
    if (open > 0) totals.push({label:`협조 진행 ${open}건`, tone:"action"});
    if (cooperation > open) totals.push({label:`협조 완료 ${cooperation - open}건`, tone:"done"});
    return totals;
  }, [activeTasks, today, actorId]);
  const progressLabel = <span className="calendar-day-totals">{dayTotals.map(({label,tone},index) =>
    <Fragment key={label}>
      {index > 0 && " · "}
      <CalendarStateChip tone={tone} icon={tone === "info" ? "checklist" : undefined}>{label}</CalendarStateChip>
    </Fragment>)}</span>;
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
  const railEntries = filtered ? taskEntries : scopedEntries;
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
    const multiple = (task: CalendarQuickTask) => task.id === task.boardKey && !present(task) && activeBoardSources.get(task.id) === null;
    return { present, target, multiple };
  }
  const selectedPlacement = useMemo(() => placementsOn(date), [date, selectedRailRows, railEntries, actorId, canEditTask]);
  const { present, target: dateTarget } = selectedPlacement;
  const selectedDateTaskIds = useMemo(() => new Set([...quickById.values()].flatMap(task => present(dateTarget(task)) ? [task.id] : [])),
    [quickById, present, dateTarget]);
  const endFormat = start.slice(0, 4) === end.slice(0, 4) ? shortDate : datedYear;
  const period = mode === "month" ? monthFormat.format(new Date(date))
    : datedYear.format(new Date(start)) + " ~ " + endFormat.format(new Date(end));
  // Keep one button and its focus when the board crosses the compact breakpoint.
  const viewToggle = focusToggle && <Fragment key="calendar-view">{focusToggle}</Fragment>;
  const liveMenuEntry = menu && fromTrigger(menu, tasks);
  const menuEntry = liveMenuEntry?.task.revision === menu?.entry.task.revision ? liveMenuEntry : undefined;
  const dialogTask = dialog && tasks.find(task => task.id === dialog.trigger.entry.task.id);
  const dialogEntry = dialog && fromTrigger(dialog.trigger, tasks);
  const menuCanOpenWorkflow = menuEntry && !!onOpenWorkflow
    && (menuEntry.task.assigneeId === actorId || !!timeline?.cases.has(menuEntry.task.id));
  const menuCanChange = menuEntry && (!!onOpenTask && canEditDetails?.(menuEntry.task, menuEntry.childIndex) ||
    menuEntry.task.assigneeId === actorId && menuCanOpenWorkflow);

  useEffect(() => {
    if (menu && !menuEntry) setMenu(null);
  }, [menu, menuEntry]);
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    days.current?.querySelector<HTMLButtonElement>('[data-shared-calendar-date="' + date + '"]')?.focus({ preventScroll: true });
  }, [date]);

  useLayoutEffect(() => {
    if (!pickerDate || busy) return;
    const panel = pickerHost.current?.querySelector<HTMLElement>(".shared-calendar-date-picker");
    const anchor = dateButton(pickerDate);
    if (!panel || !anchor) return;
    // Keep the date's normal tab order, but lift the actions above the mobile navigation.
    panel.showPopover?.();
    const compact = window.matchMedia("(max-width: 640px)");
    const viewport = window.visualViewport;
    const position = () => {
      const width = viewport?.width ?? document.documentElement.clientWidth;
      const height = viewport?.height ?? window.innerHeight;
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      panel.style.setProperty("--picker-width", width + "px");
      panel.style.setProperty("--picker-height", height + "px");
      panel.style.setProperty("--picker-offset", x + "px");
      panel.style.setProperty("--picker-bottom", Math.max(0,window.innerHeight - height - y) + "px");
      if (compact.matches) return;
      const rect = anchor.getBoundingClientRect();
      const gap = 8;
      const left = Math.min(rect.left - x, width - panel.offsetWidth - gap);
      const below = rect.bottom - y + gap, above = rect.top - y - panel.offsetHeight - gap;
      const maxTop = height - panel.offsetHeight - gap;
      const top = below <= maxTop ? below : above >= gap ? Math.min(above,maxTop) : maxTop / 2;
      panel.style.setProperty("--picker-left", x + Math.max(gap, left) + "px");
      panel.style.setProperty("--picker-top", y + Math.max(gap, top) + "px");
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    const outside = (event: Event) => {
      if (event.target instanceof Node && !pickerHost.current?.contains(event.target)) setPickerDate(null);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [pickerDate, busy, mode]);

  function dateButton(value: string) {
    return days.current?.querySelector<HTMLButtonElement>('[data-shared-calendar-date="' + value + '"]') ?? undefined;
  }

  function register(value: string, shape?: "bar" | "dot", templateId?: string, opener?: HTMLElement) {
    if (busy || !onRegisterDate) return;
    selectDate(value);
    onRegisterDate(value, shape, templateId, opener ?? dateButton(value));
  }

  function placementSource(task: CalendarQuickTask, favorite: boolean) {
    return task.parentId ? (favorite ? favoriteById?.get(task.parentId) : tasks.find(t => t.id === task.parentId)) : undefined;
  }

  function startDrag(id: string | null, rail: "favorites" | "recurring" = "favorites") {
    const favorite = rail === "favorites";
    const task = id && (favorite ? favorites : repeats).get(id);
    dragSource.current = task ? { task, favorite, revision: placementSource(task, favorite)?.revision } : null;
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
    const drag = dragSource.current;
    if (!drag || drag.task.id !== id) return;
    const task = (drag.favorite ? favorites : repeats).get(id);
    if (!task || task.parentId !== drag.task.parentId || task.title !== drag.task.title || task.childIndex !== drag.task.childIndex) return;
    return onCopyFavorite && canReuseQuick?.(task) ? task : undefined;
  }

  // Freeze a unique matching source when the review opens. Never substitute
  // another record on refresh or after the user explicitly chooses the bare one.
  function reviewCopy(placement:Placement & {day:string; opener?:HTMLButtonElement; edit?:boolean}) {
    const task=placement.task;
    const plans=copyPlans?.(task);
    const original=task.parentId && favoriteById?.get(task.parentId);
    const id=plans?.length===1 && plans[0].parentId!==task.parentId ? plans[0].parentId : undefined;
    const match=id && favoriteById?.get(id);
    const prefer=id && match && original && !timeline?.cases.has(original.id) &&
      match.visibility==="private" && original.visibility==="private" && !original.structure?.checklist.length;
    setPendingDrop(prefer ? {...placement,alternate:{id,revision:match.revision}} : placement);
  }

  function dropOnDate(value: string | undefined, id: string | null) {
    const task = draggedTask(id);
    const drag = dragSource.current;
    startDrag(null);
    if (!task || !drag || !value || busy || pendingDrop) return;
    reviewCopy({ ...drag, day: value });
  }

  function reuseQuick(task:CalendarQuickTask, opener:HTMLButtonElement, favorite:boolean, customize = false) {
    if (busy || pendingDrop) return;
    if (!copyApi || task.kind !== "existing" || task.childIndex !== undefined) {
      onReuseQuick?.(task, date, opener, customize, favorite);
      return;
    }
    reviewCopy({task,day:date,opener,favorite,edit:customize,revision:placementSource(task,favorite)?.revision});
  }

  const currentCopy = pendingDrop && (pendingDrop.favorite ? favorites : repeats).get(pendingDrop.task.id);
  const validCopy = !!(currentCopy && pendingDrop && currentCopy.title === pendingDrop.task.title &&
    currentCopy.parentId === pendingDrop.task.parentId && currentCopy.childIndex === pendingDrop.task.childIndex &&
    currentCopy.shape === pendingDrop.task.shape && currentCopy.favoriteSource === pendingDrop.task.favoriteSource &&
    (!currentCopy.parentId || placementSource(currentCopy,pendingDrop.favorite)?.revision === pendingDrop.revision));
  const alternatives = validCopy && currentCopy && copyPlans && !pendingDrop?.exactSource
    ? copyPlans(currentCopy).filter(item=>item.parentId!==currentCopy.parentId) : [];
  const alternate = pendingDrop?.alternate;
  const selectedCopy = alternate ? alternatives.find(option => option.parentId === alternate.id &&
    favoriteById?.get(alternate.id)?.revision === alternate.revision) : currentCopy;
  const copyId = validCopy && selectedCopy?.kind === "existing" && selectedCopy.childIndex === undefined
    ? selectedCopy.parentId : undefined;
  const copyEntry = copyApi && copyId ? timeline?.cases.get(copyId) : undefined;
  const copyListError = !!copyId && !!copyApi && !!timeline?.error;
  const checkingCopy = copyListError || !!(copyId && copyApi && timeline?.loading);
  // A direct "수정 후 사용" goes straight to the populated editor after the
  // read. Never enter an empty editor while a workflow is still being checked.
  const compareFavorite = pendingDrop?.favorite && pendingDrop.task.kind === "existing" && pendingDrop.task.childIndex === undefined;
  const directCopy = !compareFavorite && pendingDrop?.edit !== undefined && pendingDrop.opener && onReuseQuick &&
    validCopy && selectedCopy && !alternatives.length && !checkingCopy && !busy ? (outline?: CopyOutline) => {
    setPendingDrop(null);
    onReuseQuick(selectedCopy, pendingDrop.day, pendingDrop.opener!, pendingDrop.edit || !!outline, pendingDrop.favorite, outline);
  } : undefined;

  function dropConfirmation(outline: ReturnType<typeof useCopyOutline>) {
    if (!pendingDrop) return null;
    const { day, task: original, favorite, opener: origin } = pendingDrop;
    const dayHoliday = holidayName(day, holidays, true);
    const task = selectedCopy;
    const label = favorite && original.kind === "existing" ? "새 업무 바로 등록" : "그대로 등록";
    const needsSelection = alternatives.length > 0 && !copyEntry && alternate === undefined;
    const copyBlocked = checkingCopy || !outline.ready || needsSelection;
    const close = () => {
      setPendingDrop(null);
      requestAnimationFrame(() => (origin?.isConnected ? origin : dateButton(day))?.focus({ preventScroll: true }));
    };
    // A refresh can replace a checklist row or materialize a board template during review.
    if (!task || !validCopy) {
      return <CalendarDrawerShell title="업무 등록 확인" onClose={close}>
        <p role="alert">업무가 변경되었습니다. 목록에서 다시 선택해 주세요.</p>
      </CalendarDrawerShell>;
    }
    // A matching occurrence can be opened, but it must never be the target of a copy.
    const placement = !favorite ? day === date ? selectedPlacement : placementsOn(day) : undefined;
    const target = placement?.target(original);
    const multiple = placement?.multiple(original);
    const present = target && (placement?.present(target) || multiple);
    const source = placementSource(task, favorite || !!alternate);
    const times = source ? task.childIndex === undefined && source.calendar : defaultDutyTimes;
    const time = times && [times.startTime, times.endTime].filter(Boolean).join(" – ");
    const owner = assignees?.find(person => person.id === actorId)?.name ?? "나";
    const reusable = canReuseQuick?.(task);
    const canAdd = !!onCopyFavorite && reusable;
    const canEditCopy = !!onReuseQuick && reusable;
    const newTitle = favorite && task.kind === "existing" && favoriteTitle ? favoriteTitle(task.title) : task.title;
    function choose(action: "copy" | "edit" | "open", plan = outline.data, input?: string, uploads?: FavoriteUpload[], options?:FavoriteOptions) {
      const date=options?.day ?? day;
      if (!opsDate(date)) return;
      const opener = favorite && origin?.isConnected ? origin : dateButton(day);
      if (busy || !opener || !task || (action !== "open" && copyBlocked)) return;
      setPendingDrop(null);
      selectDate(date);
      if (action === "edit") onReuseQuick?.(task, date, opener, true, favorite, plan, input, uploads,options);
      else if (action === "copy") onCopyFavorite?.(task, date, plan, favorite, input, uploads,options);
      else if (target?.parentId && onOpenTask && !multiple) onOpenTask(target.parentId, target.childIndex, opener, day);
      else openDayAgenda(day);
    }
    const sourceChoices = (navigate: DrawerNavigation) => !!alternatives.length && !checkingCopy && <fieldset className="calendar-copy-source">
        <legend>복사할 원본</legend>
        <p>{needsSelection ? "가져올 원본을 선택하세요." : alternate ? "선택한 날짜의 단계와 자료를 가져옵니다."
          : copyEntry ? "다른 날짜의 원본도 선택할 수 있습니다." : "단계와 자료를 제외하고 복사합니다."}</p>
        {[currentCopy!, ...alternatives].map((option,i)=>{
          const row = favoriteById!.get(option.parentId!)!;
          const selected = !needsSelection && option.parentId === task.parentId;
          return <button type="button" key={row.id} aria-pressed={selected} disabled={busy}
            onClick={() => { if (!selected) navigate(() => setPendingDrop({...pendingDrop,alternate:i ? {id:row.id,revision:row.revision}:null})); }}>
            <span>{row.dueOn ?? seoulToday(new Date(row.assignedAt))}</span><span>{i || timeline?.cases.has(row.id) ? "진행 단계 포함" : "단계 없음"}{selected && " ✓"}</span>
          </button>;
        })}
      </fieldset>;
    const status = copyListError ? <p role="alert">원본 단계를 확인하지 못했습니다. 자료가 빠지지 않도록 다시 확인해 주세요.{" "}
        <button type="button" onClick={onRetryCopy}>단계 다시 확인</button></p>
        : checkingCopy ? <p role="status">원본 확인 중…</p> : outline.preview;
    if (compareFavorite) return <FavoriteReview key={task.parentId} task={task} source={source}
      ownership={copyOwner(source,actorTeam,canManageCopies)}
      day={day} holiday={dayHoliday} time={time || undefined}
      owner={owner} outline={outline} status={checkingCopy || !outline.data ? status : null}
      choices={sourceChoices} pending={needsSelection || checkingCopy || !outline.ready}
      canCopy={!!canAdd} canEdit={!!canEditCopy} busy={busy}
      resolveTitle={favoriteTitle} close={close} choose={choose}/>;
    return <CalendarDrawerShell title="업무 등록 확인" onClose={close}>
      <section className="shared-duty-drawer-summary shared-calendar-drop-summary">
        <time dateTime={day}><WorkflowActionIcon icon="calendar" />{fullDate.format(new Date(day))}</time>
        {dayHoliday && <strong className="shared-calendar-holiday-name">{dayHoliday}</strong>}
        <h3>{newTitle}</h3>
        {newTitle !== task.title && <p className="favorite-copy-caption">같은 이름이 있어 번호를 붙였습니다. 원본은 그대로 남습니다.</p>}
        <dl>
          <div><dt>업무 유형</dt><dd>{task.shape === "dot" ? "점 업무" : "띠 업무"}
            {task.workType && " · " + workTypeLabels[task.workType]}</dd></div>
          {source && !alternatives.length && <div><dt>원본</dt><dd>{source.assignedByName} · {dutyDatePlan(source, task.childIndex).dueOn ?? "날짜 미정"}
            {task.recurring && " · " + (task.repeat ? dutyRepeatLabels[task.repeat] : "필요한 날 반복")}</dd></div>}
          <div><dt>담당</dt><dd>{owner}</dd></div>
          <div><dt>분류</dt><dd>{[task.category, task.parentTitle].filter(Boolean).join(" · ")}</dd></div>
          {time && <div><dt>시간</dt><dd>{time}</dd></div>}
          {copyId && !!source?.structure?.checklist.length && <div><dt>체크 항목</dt><dd>{source.structure.checklist.length}개 포함</dd></div>}
        </dl>
      </section>
      {sourceChoices(next=>next())}
      {status}
      <div className="shared-calendar-drop-actions">
        {canAdd && <button type="button" className="shared-duty-primary" disabled={busy || copyBlocked}
          aria-label={label} aria-describedby={dropHelp} onClick={() => choose("copy")}>
          {label}
          <small id={dropHelp}>{copyEntry
            ? "열람 가능한 자료를 연결하고 미완료로 시작합니다. 이전 배정과 대화는 이어지지 않습니다."
            : "선택한 날에 나만의 새 업무를 만듭니다. 기존 담당자에게 알림을 보내지 않습니다."}</small>
        </button>}
        {canEditCopy && <button type="button" disabled={busy || copyBlocked} aria-label="상세 설정 후 새 업무 등록" aria-describedby={dropHelp + "-edit"}
          onClick={() => choose("edit")}>상세 설정 후 새 업무 등록
          <small id={dropHelp + "-edit"}>{source && task.childIndex === undefined
            ? copyEntry ? "업무명·날짜·예산·첨부를 조정합니다." : "제목과 날짜를 수정하고 필요한 원본 메모와 자료만 선택합니다."
            : "원본은 유지하고 새 업무로 편집합니다."}</small>
        </button>}
        {present && <button type="button" disabled={busy} aria-label="기존 업무 열기" aria-describedby={dropHelp + "-open"}
          onClick={() => choose("open")}>기존 업무 열기
          <small id={dropHelp + "-open"}>이 날짜에 이미 있는 일정을 확인합니다.</small>
        </button>}
        {!present && !canAdd && !canEditCopy && <p role="alert">이 업무를 등록할 권한이 없습니다.</p>}
        <button type="button" onClick={close}>취소</button>
      </div>
    </CalendarDrawerShell>;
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
    if (drop) dropOnDate(value, dragSource.current?.task.id ?? null);
    else setDropDate(value ?? null);
  }

  function closeHint() { hints.current?.close(); }
  function scheduleHintClose() { hints.current?.leave(); }

  function changePeriod(direction: number) {
    selectDate(mode === "month" ? dateAtMonthOffset(date, direction) : dutyDateAdd(date, 7 * direction));
  }

  function selectDate(value: string | null) {
    clearPreview();
    setPickerDate(null);
    setMenu(null);
    closeHint();
    storeDate(value);
  }

  // Follow midnight if the user was looking at today, even if it came from a
  // click, a deep link or session storage. Never move a separately browsed day.
  const previousToday = useRef(today);
  useLayoutEffect(() => {
    const previous = previousToday.current;
    previousToday.current = today;
    if (previous === today || (date !== previous && date !== today)) return;
    setPickerDate(null);
    setMenu(null);
    closeHint();
    if (date === previous) rememberDate(null);
  }, [today]);

  useLayoutEffect(() => {
    if (requestedDay) selectDate(requestedDay.date);
  }, [requestedDay]);

  function storeDate(value: string | null) {
    setPendingOnly(false);
    rememberDate(value);
  }

  function rememberDate(value: string | null) {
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
    if (busy || !memo.scope || !memo.ready || !anchor) return;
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
    const inboxMarker = surface !== "agenda-menu" ? {
      "data-inbox-identity": (entry.plan ? "dot:" : "duty:") + (entry.childIndex === undefined ? entry.task.id : entryKey(entry)), "data-inbox-day": entryDate,
    } : {};
    if (entry.help) {
      const help = entry.help;
      return {
        "aria-label": detailLabel(entry), "aria-description": entrySummary(entry, today, actorId), disabled: busy,
        onClick: () => { selectDate(entryDate); openReceivedHelp(help); },
      };
    }
    if (entry.plan) return {
      ...inboxMarker,
      "aria-label": "업무 상세 보기 · " + entry.title,
      title: [entry.title, entrySummary(entry, today, actorId)].join(" · "), disabled: busy,
      onClick: () => { selectDate(entryDate); openDotAssignment(entry.plan!.id); },
    };
    const key = surface + ":" + entryKey(entry);
    const open = !!menuEntry && menu?.key === key;
    const target = (button: HTMLButtonElement) => ({ entry, date: entryDate, key, button, ribbon: options.ribbon });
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
      onFocus: event => hints.current?.show(target(event.currentTarget), false),
      onBlur: scheduleHintClose,
      onPointerEnter: event => { if (event.pointerType !== "touch") hints.current?.show(target(event.currentTarget), true); },
      onPointerLeave: scheduleHintClose,
      onKeyDown: event => {
        const described = event.currentTarget.getAttribute("aria-describedby") === hintId;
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
    const done = isCalendarDone(entry);
    const description = [done && completionLabel(entry), entrySummary(entry, today, actorId)].filter(Boolean).join(" · ");
    return <button key={key} type="button" className="shared-duty-calendar-swatch"
      data-calendar-header-dot={key} data-calendar-help={entry.help?.request.id} data-completed={done || undefined} data-personal-completed={entry.personalDone || undefined}
      data-work-type={entry.workType ?? undefined} data-color={interval.color ?? undefined}
      style={interval.color ? { "--calendar-entry-color": interval.color } as CSSProperties : undefined}
      tabIndex={value === date ? 0 : -1} {...taskTrigger(entry, value, "header-dot")}
      data-calendar-symbol="" title={description ? entry.title + " · " + description : entry.title}
      aria-description={description || undefined}>
      <DotSymbol cooperation={state.cooperation} done={done} />
      {(state.daysLeft !== 0 || interval.dueOn === value) && <DotDeadlineMark {...state} />}
    </button>;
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

  const showRight = memo.enabled || recurringQuickCategories !== undefined || !!onOpenTask || !!cooperationInbox;
  const showReceived = useRef<(() => void) | null>(null);
  const inboxCalendar: InboxCalendar = { target: inboxTarget, clearPreview, followUps, showReceived, detailHost: cooperationDetailHost, followUpTarget(id, day) {
    if (busy || !reminders.get(day)?.some(plan => plan.id === id)) return;
    return () => { selectDate(day); setSpotlight({ id: "followup:" + id, day, fallback: () => openDotAssignment(id) }); };
  } };
  const sharedSources = useMemo(() => calendarSharedSources(tasks,
    sharedTasks ?? tasks.filter(task => task.visibility === "team"), actorId), [tasks, sharedTasks, actorId]);
  const receivedRows = useMemo(() => receivedCalendarRows(sharedSources, actorId, today, "upcoming", signalFilters, filterTask),
    [sharedSources, actorId, today, signalFilters, filterTask]);
  const sharedToday = useMemo(() => {
    const allowed = new Set(sharedSources.map(task => task.id));
    const listed = new Set(tasks.map(task => task.id));
    // Reuse the main grid's dates and filters. Only project rows outside its range.
    // Cooperation plans belong to the inbox even when their parent is shared.
    const current = activeTasks.filter(({ entry }) => !entry.help && !entry.plan && allowed.has(entry.task.id));
    const extra = sharedSources.filter(task => !listed.has(task.id) && !task.completedAt)
      .flatMap(task => calendarEntries(task, true))
      .filter(entry => !entry.done && (!filterTask || filterTask(entry.task, entry.childIndex)))
      .flatMap(entry => projectEntry(entry, date, date, signalFilters, today, actorId));
    const rows = extra.length ? entriesOnDate([...current, ...extra], date) : current;
    return rows.filter(item => !item.done || (!pendingOnly && item.entry.personalDone));
  }, [activeTasks, sharedSources, tasks, filterTask, date, signalFilters, today, actorId, pendingOnly]);
  const showRail = quickCategories !== undefined && (!!onRegisterDate || !!onOpenTask);
  const railActions = {
    selectedDate: date, busy, query: search, onClearQuery: () => { setSearch(""); searchInput.current?.focus(); },
    canEdit: canEditQuick, onEdit: onEditQuick, selectedDateTaskIds,
    canReuse: canReuseQuick, onReuse: onReuseQuick && ((task: CalendarQuickTask, opener: HTMLButtonElement, customize?: boolean) => reuseQuick(task, opener, false, customize)),
    canToggleDate: canToggleQuickDate ? (task: CalendarQuickTask) => canToggleQuickDate(dateTarget(task)) : undefined,
    onToggleDate: onToggleQuickDate
      ? (task: CalendarQuickTask) => { if (selectedDateTaskIds.has(task.id)) onToggleQuickDate(dateTarget(task), date, true); } : undefined,
    canToggleRecurring: canToggleQuickRecurring, onToggleRecurring: onToggleQuickRecurring,
    onChoose: (task: CalendarQuickTask, opener: HTMLButtonElement) => {
      const placed = task.recurring && selectedDateTaskIds.has(task.id);
      const target = placed ? dateTarget(task) : task;
      if (target.kind === "existing" && target.parentId) onOpenTask?.(target.parentId, target.childIndex, opener, placed ? date : undefined);
      else if (task.recurring) setPendingDrop({ task, day: date, favorite: false, opener, revision:placementSource(task,false)?.revision });
      else register(date, task.shape, task.id, opener);
    },
    onPlace: onPlaceExisting ? (task: CalendarQuickTask, opener: HTMLButtonElement) => placeExisting(task, date, opener) : undefined,
    onDrag: startDrag, onDragPoint: dragAtPoint,
  };
  const showPicker = memo.enabled || !!onRegisterDate || !!onOpenTask;
  function activateDate(value: string) {
    selectDate(value);
    if (showPicker && !busy && pickerDate !== value) setPickerDate(value);
  }
  const appliedFilters = <AppliedCalendarFilters filters={signalFilters} reset={() => {
    setSignalFilters(noSignalFilters);
    searchInput.current?.focus({ preventScroll:true });
  }} />;
  return <section className="shared-duty-calendar" aria-label="업무 캘린더" aria-busy={busy}
    data-has-rail={showRail || overdueTasks.length > 0 || undefined} data-has-right-rail={showRight || undefined}
    data-has-cooperation-inbox={!!cooperationInbox || undefined} data-dragging={dragging || undefined}>
      {scopeControls ? <div className="shared-duty-view-controls shared-calendar-scope-toolbar">
        {scopeControls}
        {appliedFilters}
      </div> : appliedFilters}
      {onOpenTask && <section className="shared-calendar-task-search" aria-label="캘린더 업무 검색">
        <div className="shared-calendar-search-line">
          <label><span>업무 검색</span><input ref={searchInput} type="search" value={search} placeholder="업무명 또는 초성" maxLength={160}
            onChange={event => setSearch(event.currentTarget.value)} /></label>
          <div className="shared-calendar-shortcuts">
            {onFindMaterials && <button type="button" disabled={busy}
              onClick={event => onFindMaterials(search.trim(), event.currentTarget)}>
              <WorkflowActionIcon icon="archive" />제출 자료 찾기
            </button>}
            <button type="button" disabled={busy || planList.loading || stageList.loading} aria-controls={agendaId}
              onClick={() => { openDayAgenda(date); setPendingOnly(true); }}>
              <WorkflowActionIcon icon="checklist" />
              <time dateTime={date}>{shortDate.format(new Date(date))}</time>
              미완료{!planList.error && !planList.loading && !stageList.error && !stageList.loading && " " + pendingTasks.length + "건"}
            </button>
          </div>
        </div>
        <MaterialGaps surface="calendar" disabled={busy}/>
        {cooperationInbox && <ReceivedWork surface="calendar"/>}
        {matchesSearch && <>
          <div className="shared-calendar-search-count">
            <span role="status">{searchCount > 6 ? `검색 ${searchCount}건 중 6건` : `검색 ${searchCount}건`}</span>
            <button type="button" onClick={() => { setSearch(""); searchInput.current?.focus(); }}>초기화</button>
          </div>
          {searchCount > 0 && <ul>
            {searchResults.slice(0, 6).map(entry => {
              const cooperation = entryCooperation(entry, actorId);
              return <li key={entryKey(entry)}>
                <button type="button" disabled={busy} aria-label={detailLabel(entry)}
                  aria-description={entry.help ? entrySummary(entry, today, actorId) : isCalendarDone(entry) ? completionLabel(entry) : undefined}
                  onClick={event => entry.help ? openReceivedHelp(entry.help) : entry.plan ? openDotAssignment(entry.plan.id) : onOpenTask(entry.task.id, entry.childIndex, event.currentTarget)}>
                  <strong>{entry.title}</strong>
                  <small>{entry.help ? entry.help.context : entry.plan ? entry.plan.caseTitle + " › " + entry.plan.stepTitle : entry.childIndex !== undefined ? "하위 · " + (middleTitles?.get(entry.task.id) ?? entry.task.title)
                    : middleTitles?.get(entry.task.id) ? "중분류 · " + middleTitles.get(entry.task.id) : "개별 업무"}</small>
                  <small>{entry.help ? "요청자 " + entry.help.request.senderName : entryCategory(entry, categoryByDuty) || "분류 미지정"}</small>
                  <small>{cooperation ? [cooperation.direction, cooperation.status,
                    cooperation.date && cooperation.dateLabel + " " + cooperation.date].filter(Boolean).join(" · ")
                    : `${isCalendarDone(entry) ? completionLabel(entry) + " · " : ""}${dutyDatePlan(entry.task, entry.childIndex).dueOn ?? "마감일 미정"}`}</small>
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
    {!hasHolidayYear(date, holidays?.holidayData) && <p className="shared-calendar-holiday-notice">{date.slice(0, 4)}년 공휴일 자료가 아직 없습니다. 고정 공휴일과 관리자 정정, 기관 확정 휴일만 표시됩니다.</p>}
    <div className="shared-calendar-heading-legends">
    <ul className="shared-calendar-band-key" aria-label="띠 업무 색상 기준">
      {Object.entries(dutyBandPalette).map(([scope, { label, color }]) =>
        <li key={scope}><span aria-hidden="true" style={{ backgroundColor: color }} />{label}</li>)}
    </ul>
    <div className="shared-calendar-marker-legend" aria-label="캘린더 표시 기준">
      <div><strong>업무표시</strong>
        <span><DotSymbol cooperation={false} />일반 점 업무</span>
        <span title="협조 점 업무와 받은 자료 요청"><DotSymbol cooperation />협조 점 업무·자료 요청</span>
        <span title="완료된 점과 전구에는 체크, 띠에는 체크와 취소선이 표시됩니다"><DotSymbol cooperation={false} done /><DotSymbol cooperation done /><CalendarDoneMark />완료</span>
      </div>
      <div><strong>마감 표시</strong>
        <span title="마감 3일 전부터 전날까지 점과 전구에는 파란 밑줄을 표시합니다.">
          <span className="calendar-late-example"><DotSymbol cooperation /><DotDeadlineMark deadline="soon" daysLeft={1} /></span>
          <DeadlineSymbol deadline="soon" daysLeft={1} />D-3 ~ D-1</span>
        <span title="오늘 마감하는 띠 앞과 점·전구에 느낌표를 붙입니다.">
          <DueTodayMark />
          <span className="calendar-late-example"><DotSymbol cooperation={false} /><DotDeadlineMark deadline="soon" daysLeft={0} /></span>
          <span className="calendar-late-example"><DotSymbol cooperation /><DotDeadlineMark deadline="soon" daysLeft={0} /></span>
          오늘 마감</span>
        <span title="마감이 지나면 점과 전구에 짙은 장밋빛 밑줄을 표시합니다.">
          <span className="calendar-late-example"><DotSymbol cooperation /><DotDeadlineMark deadline="overdue" daysLeft={-1} /></span>
          <DeadlineSymbol deadline="overdue" />기한 경과</span>
      </div>
      {windowRange === "all" && <div><strong>학사일정</strong>
        {Object.values(academicCalendarBadges).map(({ label, fill }) => <span key={label} style={{ backgroundColor: fill }}>{label}</span>)}
      </div>}
      <div><strong>휴일·복무</strong>
        <span className="shared-calendar-holiday-key" title="전국 공휴일과 기관에서 확정한 휴일">공휴일</span>
        {(windowRange === "all" ? Object.values(serviceCalendarBadges) : [serviceCalendarBadges.leave]).map(({ label, fill }) => <span key={label} style={{ backgroundColor: fill }}>{label}</span>)}
      </div>
    </div>
    </div>
    {!!dueToday.length && <section className="calendar-due-today" aria-label="오늘 마감 업무">
      <h4><DueTodayMark />오늘 마감 {dueToday.length}건</h4>
      <div>
        {dueToday.map(({entry, interval, cooperation}) => {
          const bar = interval.shape === "bar";
          const scope = bar && bandScopeFor(entry.task);
          const color = scope ? dutyBandPalette[scope].color : interval.color;
          const type = bar ? "띠 업무" : cooperation ? "협조 점 업무" : "점 업무";
          const description = entrySummary(entry, today, actorId);
          return <button key={entryKey(entry)} type="button" disabled={busy}
            aria-label={type + " 열기 · " + entry.title} aria-description={description}
            title={[entry.title, description].filter(Boolean).join(" · ")}
            style={color ? { "--calendar-entry-color": color } as CSSProperties : undefined}
            onClick={taskTrigger(entry, today, "due-today").onClick}>
            {bar ? <span className="calendar-due-band" aria-hidden="true" /> : <DotSymbol cooperation={cooperation} />}
            <span className="calendar-due-name">{entry.title}</span>
          </button>;
        })}
      </div>
    </section>}
    <div className="shared-duty-calendar-weekdays" aria-hidden="true">
      {weekdays.map(day => <span key={day}>{day}</span>)}
    </div>
    </div>
    {stageList.error && <p className="shared-calendar-dot-load-error" role="status">단계 협조 표시를 불러오지 못했습니다.</p>}
    {planList.error && <p className="shared-calendar-dot-load-error" role="status">단계별 점 업무 일정을 불러오지 못했습니다.</p>}
    {progress === null && <p className="shared-calendar-dot-load-error" role="status">
      {overdueCandidates.length > 0 && "기한 지난 업무의 단계·점 업무 완료 상태를 확인하지 못했습니다. "}
      {hasCompletedOccurrences && "반복 업무의 회차별 완료 상태를 확인하지 못했습니다. "}새로고침해 주세요.</p>}
    <div className="shared-duty-calendar-grid" data-mode={mode} data-registerable={!!onRegisterDate && !busy || undefined}
      style={{ "--calendar-week-count": weeks.length } as CSSProperties}>
      <div className="shared-duty-calendar-days" ref={days} role="group" aria-label="날짜 선택"
        onDragOver={event => {
          const task = draggedTask(dragSource.current?.task.id ?? null);
          if (busy || !task) return;
          const value = dropDateAtPoint(event.clientX, event.clientY);
          if (!value) { setDropDate(null); return; }
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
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
        {weeks.map(week => <div key={week.from} className="shared-duty-calendar-week" data-week-start={week.from}
          data-has-countdown={week.dates.some(day => day.countdown) || undefined} data-has-holiday={week.dates.some(day => day.holiday) || undefined} data-institution={week.lanes || undefined}>
          <div className="shared-duty-calendar-week-cells">
            {week.dates.map(({ value, label, count, hidden, extraDots, visibleDots, holiday, caption, shared, markers, countdown }) => <div key={value} className="shared-duty-calendar-cell"
              data-calendar-cell={value} data-has-tasks={count > 0 || undefined} data-drop-target={value === dropDate || undefined}
              onClick={event => {
                // Only the empty cell surface and the space next to the day number
                // share the date button's action. Cards, memos and popovers own their clicks.
                if (event.target !== event.currentTarget && !(event.target instanceof Element &&
                  event.target.classList.contains("shared-duty-calendar-date-head"))) return;
                if (dragSource.current) return;
                if (!onRegisterDate || busy) { selectDate(value); return; }
                dateButton(value)?.focus({ preventScroll: true });
                activateDate(value);
              }}>
              <div className="shared-duty-calendar-date-head" ref={pickerDate === value ? pickerHost : undefined}
                onKeyDown={event => {
                  if (pickerDate === value && event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setPickerDate(null);
                    dateButton(value)?.focus();
                  }
                }}>
                <button type="button" className="shared-duty-calendar-day" data-holiday={!!holiday || undefined} title={holiday || undefined}
                  data-shared-calendar-date={value} data-inbox-reminder={reminders.has(value) || undefined} data-outside={viewMonth && viewMonth !== value.slice(0, 7) ? "true" : undefined}
                  aria-description={[countdown, onRegisterDate && !busy && "업무 등록 메뉴 열기"].filter(Boolean).join(" · ") || undefined}
                  aria-current={value === today ? "date" : undefined} aria-pressed={value === date} tabIndex={value === date ? 0 : -1}
                  aria-label={label + ", 업무 " + count + "건" + (shared ? ", 공유 업무 있음" : "") + (holiday ? ", " + holiday : "") + (markers.length ? ", 학사·복무 일정 " + markers.length + "건" : "") + (memo.notes.has(value) ? ", 메모 있음" : "") + (reminders.has(value) ? ", 내 협조 후속 일정 있음" : "")}
                  aria-expanded={showPicker ? pickerDate === value : undefined}
                  aria-controls={pickerDate === value ? pickerId + " " + agendaId : agendaId}
                  onClick={() => activateDate(value)} onKeyDown={event => handleDateKey(event, value)}>
                  <span className="shared-duty-calendar-day-number" aria-hidden="true">{Number(value.slice(8))}</span>
                  {countdown && <span className="calendar-day-countdown" aria-hidden="true">{countdown}</span>}
                  {holiday && <span className="shared-duty-calendar-holiday" aria-hidden="true">
                    <span data-long={caption.length > 3 || undefined}>{caption}</span>
                    <span>휴일</span>
                  </span>}
                </button>
                {pickerDate === value && !busy && <div id={pickerId} className="shared-calendar-date-picker" popover="manual"
                  role="group" aria-label={shortDate.format(new Date(value)) + (onRegisterDate ? " 일정 등록" : " 업무")}>
                  <div className="shared-calendar-date-heading">
                    <strong>{shortDate.format(new Date(value))} {activeTasks.length ? progressLabel : <span>예정 업무 없음</span>}</strong>
                    <button type="button" aria-label="날짜 메뉴 닫기" onClick={() => {
                      setPickerDate(null);
                      dateButton(value)?.focus({preventScroll:true});
                    }}><WorkflowActionIcon icon="close" /></button>
                  </div>
                  {holiday && <strong className="shared-calendar-holiday-name">{holiday}</strong>}
                  {onRegisterDate && <div className="shared-calendar-date-register">
                    <button type="button" data-shape="bar" aria-label="띠 일정 등록" aria-description="기간이 있는 일"
                      onClick={() => register(value, "bar")}><span>띠 일정 등록<small>기간이 있는 일</small></span></button>
                    <button type="button" data-shape="dot" aria-label="점 일정 등록" aria-description="한 번에 끝낼 일"
                      onClick={() => register(value, "dot")}><span>점 일정 등록<small>한 번에 끝낼 일</small></span></button>
                  </div>}
                  <div className="shared-calendar-date-details">
                    {selectedEvents.length > 0 && <button type="button" className="shared-calendar-day-agenda-link"
                      onClick={() => openDayAgenda(value)}>학사·복무 일정 {selectedEvents.length}건 보기</button>}
                    {onOpenTask && pickerTasks.length > 0 && <ul className="shared-calendar-date-tasks">
                      {pickerTasks.slice(0, 3).map(({ entry, interval, done }) => <li key={entryKey(entry)}>
                        <button type="button" aria-label={detailLabel(entry)} title={entry.title}
                          aria-description={entry.help ? entrySummary(entry, today, actorId) : done ? completionLabel(entry) : undefined}
                          onClick={event => {
                            const opener = dateButton(value) ?? event.currentTarget;
                            setPickerDate(null);
                            if (entry.help) openReceivedHelp(entry.help);
                            else if (entry.plan) openDotAssignment(entry.plan.id);
                            else onOpenTask(entry.task.id, entry.childIndex, opener, value);
                          }}>
                          <span className="shared-calendar-date-task-name">
                            {done && <CalendarDoneMark shape={interval.shape} cooperation={signals(entry, today, actorId).cooperation} />}
                            <span className={done && interval.shape === "bar" ? "shared-calendar-done-band-title" : undefined}>{entry.title}</span>
                          </span>
                          <small>{[done && !entry.plan && completionLabel(entry), !entry.help && (entryCategory(entry, categoryByDuty) || entry.task.assigneeName),
                            entrySummary(entry, today, actorId)].filter(Boolean).join(" · ")}</small>
                        </button>
                      </li>)}
                    </ul>}
                    {memo.enabled ? memo.error ? <div className="shared-calendar-memo-load">
                      <p role="status">{memo.error}</p>
                      <button type="button" onClick={memo.retry}>메모 다시 불러오기</button>
                    </div> : <button type="button" className="shared-calendar-date-memo-link" aria-haspopup="dialog"
                      disabled={busy || !memo.ready} aria-busy={!memo.ready} onClick={() => openMemo(value)}>
                      <span aria-hidden="true">📝</span>{memo.notes.has(value) ? "메모 수정" : "메모하기"}
                    </button> : <button type="button" className="shared-calendar-day-agenda-link"
                      onClick={() => openDayAgenda(value)}>이날 업무 보기</button>}
                  </div>
                </div>}
                {visibleDots.length > 0 && <span className="shared-duty-calendar-signals">
                  {visibleDots.map(item => dotButton(item, value))}
                </span>}
                {dayMemoMarker(value)}
                {overflowButton(value, hidden, extraDots)}
              </div>
                {markers.length > 0 && <div className="institution-calendar-day-events" aria-label="학사·복무 일정">
                  {visibleCalendarMarkers(markers).map(event => {
                    const { label, fill } = institutionCalendarBadge(event);
                    // The narrow grid fits a badge only. Keep the kind of leave visible
                    // while retaining the full staff name and period in the agenda.
                    const leaveKind = event.kind === "leave" && event.title.match(/·\s*(반반차|반차|연차|시차|휴가)$/)?.[1];
                    return <button type="button" key={event.source + ":" + event.id} data-source={event.source} data-calendar-band-scope="institution"
                      style={{ "--calendar-band-scope-color": dutyBandPalette.institution.color } as CSSProperties}
                      title={label + " · " + event.title} aria-label={label + " · " + event.title}
                      aria-description="교육원 일정" onClick={() => onInstitutionEvent?.(event)}>
                      <span className="institution-calendar-kind" style={{ backgroundColor: fill }}>{compactBoard && leaveKind || label}</span>
                      <span className="institution-calendar-title">{event.title}</span>
                    </button>;
                  })}
                  {markers.length > 3 && <button type="button" className="institution-calendar-more"
                    aria-label={shortDate.format(new Date(value)) + " 학사·복무 일정 " + markers.length + "건 모두 보기"}
                    onClick={() => openDayAgenda(value)}>+{markers.length - 2}</button>}
                </div>}
            </div>)}
          </div>
          {(week.segments.length > 0) && <div className="shared-duty-calendar-tracks">
            {week.segments.map(segment => {
              const { entry, interval, from, through, firstColumn, lastColumn, lane, deadline, continuesLeft, continuesRight } = segment;
              const done = isCalendarDone(entry);
              const status = signals(entry, today, actorId);
              const notes = memoCount(memosFor(entry));
              const within = date >= from && date <= through;
              const triggerDate = within ? date : from;
              const numbered = copyNumber(entry.title);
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
                data-completed={done || undefined} data-personal-completed={entry.personalDone || undefined} data-deadline={deadline ? "true" : undefined}
                data-continues-left={continuesLeft ? "true" : undefined} data-continues-right={continuesRight ? "true" : undefined}>
                <button type="button" className="shared-duty-calendar-preview" {...taskTrigger(entry, triggerDate, week.from + ":" + from, { ribbon: true })}
                  aria-description={[done && completionLabel(entry), bandLabel, interval.shared && "공유 업무", notes && "단계 메모 " + notes + "건", description, entrySummary(entry, today, actorId)].filter(Boolean).join(" · ") || undefined} tabIndex={tabIndex}>
                  {done && <CalendarDoneMark />}
                  {(status.daysLeft !== 0 || (from <= today && through >= today)) && <DeadlineSymbol {...status} />}
                  {interval.shared && <CalendarShareMark place="ribbon" />}
                  <span className="shared-duty-calendar-preview-title">{numbered
                    ? <><span>{numbered.base}</span><b> ({numbered.number})</b></> : entry.title}</span>
                  {entry.personalDone && <span aria-hidden="true" className="shared-calendar-personal-label">{completionLabel(entry)}</span>}
                  {notes > 0 && <span aria-hidden="true" className="calendar-stage-memo-mark"><WorkflowActionIcon icon="memo" /></span>}
                  {hasExpense && <span className="shared-calendar-ribbon-expense">지출O</span>}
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
    {preview && spotlight?.request && anchor && <CalendarRequestBubble key={spotlight.request.key}
      anchor={anchor} request={spotlight.request} dismiss={clearPreview} />}
    <section id={agendaId} className="shared-duty-calendar-agenda" aria-labelledby={agendaHeadingId}>
      <header>
        <div className="shared-duty-calendar-agenda-date">
          <h4 id={agendaHeadingId} tabIndex={-1}><time dateTime={date}>{fullDate.format(new Date(date))}</time> 업무</h4>
          {selectedHoliday && (directHoliday
            ? <div className="institution-selected-events"><button type="button" onClick={() => onInstitutionEvent?.(directHoliday)}>
                <strong className="shared-calendar-holiday-name">{selectedHoliday}</strong>
              </button></div>
            : <strong className="shared-calendar-holiday-name">{selectedHoliday}</strong>)}
          {progressLabel}
        </div>
        <div className="shared-duty-calendar-agenda-tools">
          {(pendingOnly || activeTasks.length > 0) && <button type="button" aria-pressed={pendingOnly}
            onClick={() => setPendingOnly(value => !value)}><WorkflowActionIcon icon={pendingOnly ? "check" : "filter"} />미완료만 보기</button>}
          {onRegisterDate && <button className="calendar-day-add" type="button" disabled={busy} onClick={event => onRegisterDate(date, undefined, undefined, event.currentTarget)}><WorkflowActionIcon icon="add" />이 날짜에 업무 등록</button>}
        </div>
      </header>
      {correction?.title === null && <p className="shared-calendar-holiday-notice">관리자가 이날의 전국 공휴일 표시를 해제했습니다. 정정이 필요하면 교육원 일정 관리자에게 알려 주세요.</p>}
      {selectedHoliday && !directHoliday && <CalendarSources key={date} originals={holidayOriginals} official={officialHoliday} corrected={!!correction} onOpen={onInstitutionEvent} />}
      {selectedEvents.length > 0 && <section className="institution-selected-events" aria-label="선택일 학사·복무 일정">
        <h5>{windowRange === "all" ? "학사·복무 일정" : "직원 연차"} {selectedEvents.length}건</h5>
        <ul>{selectedEvents.map(item => {
          const event = item.originals[0];
          const badge = institutionCalendarBadge(event);
          return <li key={event.source + ":" + event.id}>
            <button type="button" onClick={() => onInstitutionEvent?.(event)}>
              <span className="institution-calendar-kind" style={{ backgroundColor: badge.fill }}>{badge.label}</span>
              <span>{event.title}<small>{event.source === "draft" ? "학사 초안" : event.source === "service" ? "복무" : "학사일정"}
                {" · "}{event.start}{event.end !== event.start && " ~ " + event.end}</small></span>
            </button>
            {item.originals.length > 1 && <CalendarSources originals={item.originals} onOpen={onInstitutionEvent} />}
          </li>;
        })}</ul>
      </section>}
      {reminders.has(date) && <section className="shared-calendar-inbox-reminders" aria-label="내 협조 후속 일정">
        <strong>내 협조 후속 일정</strong>
        <ul>{reminders.get(date)!.map(plan => <li key={plan.id}><button type="button"
          data-inbox-identity={"followup:" + plan.id} data-inbox-day={date} disabled={busy}
          onClick={() => openDotAssignment(plan.id)}>{plan.dotTitle}</button></li>)}</ul>
      </section>}
      {personalOrder.controls(movableCount)}
      {agendaTasks.length ? <ul className="shared-duty-calendar-task-list">
        {agendaTasks.map(({ entry, shape, time, key, done },index) => <DutyAgendaRow key={key}
          orderButtons={personalOrder.open && !done && movableCount>1 && <DayOrderButtons index={index} count={movableCount}
            title={entry.title} enabled={personalOrder.enabled} move={(from,to)=>personalOrder.move(agendaTasks,from,to)} />} entry={entry} shape={shape} time={time} now={now} actorId={actorId} today={today} memos={memosFor(entry)} triggerProps={taskTrigger(entry, date, "agenda")}
          menuProps={!entry.help && !entry.plan && onOpenTask ? taskTrigger(entry, date, "agenda-menu") : undefined}
          category={entryCategory(entry, categoryByDuty)} middle={middleTitles?.get(entry.task.id)} busy={busy} canEdit={canEditDetails}
          date={date} onRecordDay={onRecordDay} onEdit={onEditDetails ? editFromAgenda : undefined} />)}
      </ul> : <p className="shared-duty-empty">{stageList.error ? "받은 협조 요청을 불러오지 못했습니다."
        : stageList.loading ? "업무 확인 중" : pendingOnly
        ? planList.error ? "점 업무 일정을 불러오지 못했습니다." : planList.loading ? "업무 확인 중" : "현재 보기 범위에 미완료 업무가 없습니다."
        : sectionFilter ? "선택한 분류에는 이날 예정된 업무가 없습니다." : "이 날짜에 예정된 업무가 없습니다."}</p>}
    </section>
    </div>
    {(showRail || overdueTasks.length > 0) && <div className="shared-calendar-left-rail">
    {showRail && <CalendarQuickRail key={pinStorageKey ?? ""} pinStorageKey={pinStorageKey} categories={quickCategories}
      {...railActions} filters={quickFilters} defaultShape={favoriteShape} trash={favoriteTrash}
      onCopyDate={(task, opener) => reviewCopy({ task, day: date, favorite: true, revision: placementSource(task, true)?.revision, opener })}
      onChoose={(task, opener) => {
        if (!onFavoriteDetail || !task.parentId || task.kind !== "existing") return railActions.onChoose(task, opener);
        // The drawer is bound to this exact occurrence, even when another
        // same-named duty has a workflow or a repeat falls on the chosen day.
        const revision = placementSource(task, true)?.revision;
        onFavoriteDetail(task, opener, date, () => setPendingDrop({
          task, day: date, favorite: true, revision, opener, edit: true, exactSource: true,
        }));
      }}
      onReuse={onReuseQuick && ((task, opener) => reuseQuick(task, opener, true, true))}
      onCreate={onRegisterDate ? opener => register(date, undefined, undefined, opener) : undefined}
    />}
    <CalendarOverdueList items={overdueRows} scope={selectionStorageKey} today={today} busy={busy} />
    </div>}
    {showRight && <CalendarSidebar dateStorageKey={selectionStorageKey}
      extraSettings={<CalendarSignalControls filters={signalFilters} change={setSignalFilters} />}
      cooperationScope={memoScope && { projectId: memoScope.projectId, userId: actorId }}
      summary={(compact, cooperationVisible) => <CalendarSharedSummary date={date} today={today} rows={sharedToday}
        received={receivedRows} actorId={actorId} cases={timeline?.cases}
        onRequests={cooperationVisible ? () => showReceived.current?.() : undefined}
        compact={compact} busy={busy} open={onOpenTask} />}
      forceShared={calendarSharedInboxRequested(window.location.search)}
      forceCooperation={calendarCooperationInboxRequested(window.location.search)}
      panels={{
        cooperation: cooperationInbox ? <InboxCalendarContext.Provider value={inboxCalendar}>
          <CalendarInboxRows.Provider value={{ dot: planList, stage: stageList }}>{cooperationInbox}</CalendarInboxRows.Provider>
        </InboxCalendarContext.Provider> : undefined,
        memo: memo.enabled ? memo.ready && memo.scope
          ? <CalendarStickers key={memo.scope.projectId + ":" + actorId + ":" + memo.stickerRevision} memo={memo} openDay={openMemo}
            tasks={tasks} openTask={onOpenTask} canRemoveTaskMemo={canEditDetails} removeTaskMemo={onRemoveTaskMemo} />
          : <section className="shared-calendar-sidebar-card" aria-label="스티커 메모">
            <p role="status">{memo.error ?? "메모 확인 중"}</p>
            {memo.error && <button type="button" disabled={busy} onClick={memo.retry}>다시 조회</button>}
          </section> : undefined,
        shared: onOpenTask ? true : undefined,
        recurring: recurringQuickCategories ? <>
          <CalendarQuickRail rail="recurring" categories={recurringQuickCategories} reveal={repeatReveal} trash={repeatTrash} {...railActions}
            onCopyDate={(task, opener) => reviewCopy({ task, day: date, favorite: false, revision: placementSource(task, false)?.revision, opener })}
            onCreateRecurring={onCreateRecurring} />
          {recurringQuickCategories.some(group => group.tasks.some(task => !repeatTrash?.ids.has(task.id))) && <p className="shared-calendar-sidebar-hint">
            날짜로 끌거나 추가를 누르면 원본의 반복 주기는 유지하고 새 업무를 만듭니다.
          </p>}
        </> : undefined,
      }} />}
    </div>
    {pendingDrop && <CalendarCopyReview api={copyApi} entry={copyEntry} day={pendingDrop.day}
      reviewMaterials={!!compareFavorite || pendingDrop.edit === undefined} onDirect={directCopy}>
      {dropConfirmation}
    </CalendarCopyReview>}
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
        <OverflowTaskRow key={entryKey(entry)} entry={entry} summary={entrySummary(entry, today, actorId, false)}
          deadline={signals(entry, today, actorId)} middle={middleTitles?.get(entry.task.id)} shape={interval.shape}
          bandLabel={interval.shape === "bar" ? bandLabelFor(entry.task, bandScopeFor(entry.task)) : undefined} shared={interval.shared} collapsed={collapsed} actorId={actorId} open={() => {
          setOverflow(null);
          if (entry.help) openReceivedHelp(entry.help);
          else if (entry.plan) openDotAssignment(entry.plan.id);
          else if (onOpenTask) onOpenTask(entry.task.id, entry.childIndex, overflow.anchor, overflow.value);
          else showTaskMenu({ entry, date: overflow.value, key: "overflow:" + entryKey(entry), button: overflow.anchor });
        }} />)}</ol>
    </CalendarOverflowPopover>}
    {!menu && !dialog && !busy && !pendingDrop && <CalendarHintLayer holidays={holidays} controls={hints} id={hintId}
      tasks={tasks} categoryByDuty={categoryByDuty} categoryHistory={categoryHistory}
      today={today} timeline={timeline} middleTitles={middleTitles} memosFor={memosFor} />}
    {menu && menuEntry && <CalendarTaskMenu id={menuId} title={menuEntry.title} anchor={menu.button} busy={busy} endsSeries={!!menuEntry.task.calendar?.repeat}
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
