import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { SharedDuty, SharedDutyCalendarSettings, SharedDutyStructure } from "./shared-staff-duty-api";
import {
  CalendarTaskContext, CalendarTaskDialog, CalendarTaskMenu,
  type CalendarHistoryItem, type CalendarTaskAction,
} from "./shared-duty-calendar-actions";
import { workflowSectionKey } from "./staff-workflow-model";
import { calendarWeekStart } from "./staff-duty-calendar-days";
import { dutyCalendarInterval, layoutCalendarWeek } from "./shared-duty-calendar-layout";
import { dutyDateAdd } from "./staff-duty-progress";
import { CalendarShareMark } from "./shared-duty-calendar-share-mark";
import { CalendarOverflowPopover } from "./shared-duty-calendar-overflow";
import { CalendarQuickRail, calendarTemplateDragType } from "./shared-duty-calendar-quick-rail";
import type { CalendarQuickCategory } from "./shared-duty-calendar-suggestions";
import "./shared-duty-calendar.css";

export type { CalendarQuickTask } from "./shared-duty-calendar-suggestions";

type Mode = "month" | "week";
type WorkflowIntent = "archive" | "evidence";
type Props = {
  tasks: readonly SharedDuty[];
  today: string;
  actorId: string;
  busy: boolean;
  saving?: boolean;
  actionError?: string;
  categoryByDuty?: ReadonlyMap<string, string>;
  categoryFilter?: string;
  rightSidebar?: ReactNode;
  pinStorageKey?: string;
  categoryHistory?: ReadonlyMap<string, readonly CalendarHistoryItem[]>;
  onComplete: (task: SharedDuty, childIndex?: number) => void | Promise<boolean | void>;
  canEditTask?: (task: SharedDuty, childIndex?: number) => boolean;
  canDeleteTask?: (task: SharedDuty, childIndex?: number) => boolean;
  onEditCalendar?: (task: SharedDuty, settings: SharedDutyCalendarSettings) => Promise<boolean>;
  recentColors?: readonly string[];
  onDeleteTask?: (task: SharedDuty, childIndex?: number) => Promise<boolean>;
  workflowDutyIds?: { has(id: string): boolean };
  onOpenWorkflow?: (id: string, mode: WorkflowIntent, childIndex?: number, opener?: HTMLButtonElement) => void;
  quickCategories?: readonly CalendarQuickCategory[];
  onRegisterDate?: (date: string, shape?: "bar" | "dot", templateId?: string, opener?: HTMLElement) => void;
  onOpenTask?: (taskId: string, childIndex: number | undefined, opener: HTMLElement) => void;
  onEditDetails?: (taskId: string, childIndex: number | undefined, opener: HTMLElement) => void;
  canEditDetails?: (task: SharedDuty, childIndex?: number) => boolean;
};
type CalendarEntry = {
  task: SharedDuty;
  childIndex?: number;
  title: string;
  workType: SharedDutyStructure["workType"];
  done: boolean;
};
type TaskTrigger = { entry: CalendarEntry; date: string; key: string; button: HTMLButtonElement };
type TaskDialog = { trigger: TaskTrigger; action: CalendarTaskAction };

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const workTypeLabels = { primary: "주업무", secondary: "부업무" } as const;
const monthFormat = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", timeZone: "UTC" });
const datedYear = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full", timeZone: "UTC" });
const noHistory: readonly CalendarHistoryItem[] = [];
const rowDotLimit = 4;
const headerDotLimit = 2;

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
  return entry.childIndex === undefined ? entry.task.id : entry.task.id + ":" + entry.childIndex;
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

function fromTrigger(trigger: TaskTrigger, tasks: readonly SharedDuty[]) {
  const task = tasks.find(item => item.id === trigger.entry.task.id);
  if (!task) return undefined;
  return calendarEntries(task).find(entry => entry.childIndex === trigger.entry.childIndex);
}

function entryCategory({ task, childIndex }: CalendarEntry, categories?: ReadonlyMap<string, string>) {
  const childSection = childIndex !== undefined ? task.structure?.checklist[childIndex]?.section : undefined;
  return childSection?.trim() || categories?.get(task.id)?.trim() || task.structure?.section?.trim();
}

function OverflowTaskRow({ entry, shape, shared, collapsed, open }: {
  entry: CalendarEntry; shape: "bar" | "dot"; shared?: boolean; collapsed: boolean; open: () => void;
}) {
  const kindId = useId();
  const contextId = useId();
  const status = entry.done ? "완료" : "진행 중";
  return <li data-calendar-overflow-item={entryKey(entry)} data-overflow-hidden={collapsed || undefined}>
    <button type="button" aria-label={"업무 상세 보기 · " + entry.title}
      aria-describedby={kindId + " " + contextId} onClick={open}>
      <span className="shared-calendar-overflow-title">
        <span className="shared-calendar-overflow-kind" id={kindId}>
          <span className="shared-calendar-overflow-shape" data-shape={shape}>{shape === "dot" ? "점" : "띠"}</span>
          {shared && <CalendarShareMark place="overflow" />}
        </span>
        <strong>{entry.title}</strong>
      </span>
      <span className="shared-calendar-overflow-context" id={contextId}>
        {entry.childIndex !== undefined && <span className="shared-calendar-overflow-parent">상위 업무 {entry.task.title}</span>}
        {collapsed && <span className="shared-calendar-overflow-hidden">접힌 일정</span>}
        <span className="shared-calendar-overflow-status" data-completed={entry.done}>{status}</span>
        <span>담당 {entry.task.assigneeName}</span>
        <span>{entry.childIndex !== undefined ? "상위 업무 마감" : "마감"} {entry.task.dueOn
          ? <time dateTime={entry.task.dueOn}>{entry.task.dueOn}</time> : "미정"}</span>
      </span>
    </button>
  </li>;
}

function DutyAgendaRow({ entry, category, triggerProps, menuProps, canEdit, onEdit, busy }: {
  entry: CalendarEntry;
  category?: string;
  triggerProps: ButtonHTMLAttributes<HTMLButtonElement>;
  menuProps?: ButtonHTMLAttributes<HTMLButtonElement>;
  canEdit?: Props["canEditDetails"];
  onEdit?: Props["onEditDetails"];
  busy: boolean;
}) {
  const { task, title, workType, done, childIndex } = entry;
  const child = childIndex !== undefined;
  const nameId = useId();
  const parentId = useId();
  const editable = !!onEdit && !!canEdit?.(task, childIndex);
  const editParent = child && !!onEdit && !!canEdit?.(task);
  return <li className="shared-duty-calendar-task" data-work-type={workType ?? undefined}
    data-agenda-task={task.id} data-agenda-child={childIndex}>
    <div className="shared-duty-calendar-task-line">
      <div className="shared-duty-calendar-task-name">
        <div className="shared-agenda-title-line">
          {task.visibility === "team" && <CalendarShareMark place="agenda" />}
          <button type="button" className="shared-duty-calendar-task-trigger" {...triggerProps}>
            <span id={nameId}>{title}</span>
          </button>
          {!done && task.calendar?.importance === "high" && <span className="shared-agenda-importance">중요</span>}
          {workType && <span className="shared-duty-work-type" data-work-type={workType}>{workTypeLabels[workType]}</span>}
          {done && <span className="shared-duty-completed">완료</span>}
        </div>
        {child && <div className="shared-agenda-parent">
          <span>상위 업무</span><strong id={parentId}>{task.title}</strong>
          {editParent && <button type="button" className="shared-agenda-parent-edit" data-agenda-edit="parent"
            aria-describedby={parentId} disabled={busy} onClick={event => onEdit?.(task.id, undefined, event.currentTarget)}>
            상위 업무 수정
          </button>}
        </div>}
        <dl className="shared-agenda-meta">
          <div><dt>분류</dt><dd data-agenda-category="">{category || "미지정"}</dd></div>
          <div><dt>담당</dt><dd>{task.assigneeName}</dd></div>
          <div><dt>{child ? "상위 업무 마감" : "마감"}</dt>
            <dd>{task.dueOn ? <time dateTime={task.dueOn}>{task.dueOn}</time> : "미정"}</dd></div>
        </dl>
      </div>
      {(editable || menuProps) && <div className="shared-agenda-actions">
        {editable && <button type="button" className="shared-agenda-edit" data-agenda-edit="entry" aria-describedby={nameId}
          disabled={busy} onClick={event => onEdit?.(task.id, childIndex, event.currentTarget)}>업무 정보 수정</button>}
        {menuProps && <button type="button" className="shared-calendar-agenda-menu" {...menuProps}>⋯</button>}
      </div>}
    </div>
  </li>;
}

export function SharedDutyCalendar({ tasks, today, actorId, busy, saving = false, actionError, categoryHistory, onComplete, recentColors,
  categoryByDuty, categoryFilter, rightSidebar, pinStorageKey, canEditTask, canDeleteTask, onEditCalendar, onDeleteTask, workflowDutyIds, onOpenWorkflow, onRegisterDate, quickCategories, onOpenTask, canEditDetails, onEditDetails }: Props) {
  const [mode, setMode] = useState<Mode>("month");
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<TaskTrigger | null>(null);
  const [hint, setHint] = useState<TaskTrigger | null>(null);
  const [dialog, setDialog] = useState<TaskDialog | null>(null);
  const [pickerDate, setPickerDate] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const dragId = useRef<string | null>(null);
  const pickerHost = useRef<HTMLDivElement>(null);
  const pickerId = useId();
  const [overflow, setOverflow] = useState<{
    value: string; scope: "dots" | "all"; anchor: HTMLButtonElement; source: readonly SharedDuty[];
  } | null>(null);
  const overflowId = useId();
  const date = selected ?? today;
  const agendaId = useId();
  const agendaHeadingId = useId();
  const menuId = useId();
  const hintId = useId();
  const days = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(false);
  const hintLeave = useRef<number | undefined>(undefined);
  const sectionFilter = workflowSectionKey(categoryFilter ?? "");
  const scopedEntries = useMemo(() => tasks.flatMap(task => calendarEntries(task, true))
    .filter(entry => !sectionFilter || workflowSectionKey(entryCategory(entry, categoryByDuty) || "미지정") === sectionFilter),
  [tasks, categoryByDuty, sectionFilter]);
  const scheduled = useMemo(() => {
    const intervals = new Map(tasks.map(task => [task.id, dutyCalendarInterval(task)]));
    return scopedEntries.flatMap(entry => {
      const interval = intervals.get(entry.task.id);
      // Checklist entries already occupy the parent's date range on the grid.
      if (!interval || entry.childIndex === undefined && entry.task.structure?.checklist.length) return [];
      return [{ entry, interval, done: entry.done }];
    });
  }, [scopedEntries, tasks]);
  const term = workflowSectionKey(search);
  const searchResults = useMemo(() => term ? scopedEntries.filter(entry => workflowSectionKey(entry.title).includes(term))
    .sort((left, right) => Number(left.done) - Number(right.done) ||
      (left.task.dueOn ?? "9999").localeCompare(right.task.dueOn ?? "9999") ||
      left.title.localeCompare(right.title, "ko")) : [], [scopedEntries, term]);
  const { start, end } = range(date, mode);
  const viewMonth = mode === "month" ? date.slice(0, 7) : undefined;
  const weeks = useMemo(() => {
    const results = [];
    for (let from = start; from <= end; from = dutyDateAdd(from, 7)) {
      const layout = layoutCalendarWeek(scheduled, from, 4, viewMonth);
      const dates = Array.from({ length: 7 }, (_, column) => {
        const value = dutyDateAdd(from, column);
        const ribbons = layout.ribbonsByColumn[column];
        const dots = layout.dotRowsByColumn[column]?.dots ?? layout.headerDotsByColumn[column];
        const count = scheduled.filter(({ interval }) => value >= interval.from && value <= interval.through).length;
        return {
          value, count, ribbons, dots, shared: ribbons.some(item => item.interval.shared), hidden: layout.hiddenByColumn[column],
          headerDots: layout.headerDotsByColumn[column], dotRow: layout.dotRowsByColumn[column],
        };
      });
      results.push({ from, dates, segments: layout.segments });
    }
    return results;
  }, [scheduled, start, end, viewMonth]);
  const overflowWeek = overflow && overflow.source === tasks && !busy
    ? weeks.find(week => week.dates.some(day => day.value === overflow.value)) : undefined;
  const overflowDay = overflowWeek?.dates.find(day => day.value === overflow?.value);
  const overflowRows = useMemo(() => {
    if (!overflow || !overflowWeek || !overflowDay) return [];
    const visibleDots = overflowDay.dotRow?.dots.slice(0, rowDotLimit) ?? overflowDay.headerDots.slice(0, headerDotLimit);
    const visible = new Set(visibleDots.map(item => entryKey(item.entry)));
    const items = overflow.scope === "dots" ? overflowDay.dots : [...overflowDay.ribbons, ...overflowDay.dots];
    if (overflow.scope === "all") {
      for (const segment of overflowWeek.segments) {
        if (segment.from <= overflow.value && overflow.value <= segment.through) visible.add(entryKey(segment.entry));
      }
    }
    return items.map(item => ({ ...item, collapsed: !visible.has(entryKey(item.entry)) }))
      .sort((left, right) => Number(right.collapsed) - Number(left.collapsed));
  }, [overflow, overflowDay, overflowWeek]);
  useLayoutEffect(() => { setOverflow(null); }, [scheduled, busy, mode, start, date]);

  const activeTasks = useMemo(() => scheduled.filter(({ interval }) => date >= interval.from && date <= interval.through)
    .sort((left, right) => Number(left.done) - Number(right.done)
      || Number(!!right.interval.shared) - Number(!!left.interval.shared)
      || Number(right.interval.importance === "high") - Number(left.interval.importance === "high")
      || (left.interval.dueOn ?? "9999").localeCompare(right.interval.dueOn ?? "9999")
      || left.entry.title.localeCompare(right.entry.title, "ko")),
  [scheduled, date]);
  const completedCount = activeTasks.filter(item => item.done).length;
  const progressLabel = `진행 ${activeTasks.length - completedCount}건 · 완료 ${completedCount}건`;
  const endFormat = start.slice(0, 4) === end.slice(0, 4) ? shortDate : datedYear;
  const period = mode === "month" ? monthFormat.format(new Date(date))
    : datedYear.format(new Date(start)) + " ~ " + endFormat.format(new Date(end));
  const liveMenuEntry = menu && fromTrigger(menu, tasks);
  const menuEntry = liveMenuEntry?.task.revision === menu?.entry.task.revision ? liveMenuEntry : undefined;
  const liveHintEntry = hint && fromTrigger(hint, tasks);
  const hintEntry = liveHintEntry?.task.revision === hint?.entry.task.revision ? liveHintEntry : undefined;
  const hintCategory = hintEntry && entryCategory(hintEntry, categoryByDuty);
  const hintHistory = hintCategory && categoryHistory?.get(hintCategory.trim().normalize("NFKC").toLocaleLowerCase("ko-KR"));
  const dialogTask = dialog && tasks.find(task => task.id === dialog.trigger.entry.task.id);
  const dialogEntry = dialog && fromTrigger(dialog.trigger, tasks);
  const menuCanOpenWorkflow = menuEntry && !!onOpenWorkflow
    && (menuEntry.task.assigneeId === actorId || !!workflowDutyIds?.has(menuEntry.task.id));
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
    dragId.current = id;
    setDragging(id !== null);
    setDropDate(null);
    if (id) { setPickerDate(null); setMenu(null); closeHint(); }
  }

  function dropTemplate(value: string | undefined, id: string | null) {
    if (id && value && id === dragId.current && !busy && onRegisterDate) {
      const template = quickCategories?.flatMap(group => group.tasks).find(item => item.id === id);
      if (template) register(value, template.shape, template.id);
    }
    startDrag(null);
  }

  function dragAtPoint(x: number, y: number, drop: boolean) {
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-calendar-cell]");
    const value = target && days.current?.contains(target) ? target.dataset.calendarCell : undefined;
    if (drop) dropTemplate(value, dragId.current);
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
    setSelected(value);
  }

  function openDayAgenda(value: string) {
    selectDate(value);
    requestAnimationFrame(() => document.getElementById(agendaHeadingId)?.focus());
  }

  function showTaskMenu(trigger: TaskTrigger) {
    if (busy) return;
    closeHint();
    setSelected(trigger.date);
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
      delete: !done && !!onDeleteTask && !!(canDeleteTask ?? canEditTask)?.(task, childIndex),
      settings: !!onEditCalendar && !!canEditTask?.(task),
    };
  }

  function taskTrigger(entry: CalendarEntry, entryDate: string, surface: string, swatch = false): ButtonHTMLAttributes<HTMLButtonElement> {
    const key = surface + ":" + entryKey(entry);
    const open = !!menuEntry && menu?.key === key;
    const described = !!hintEntry && hint?.key === key && !menu && !dialog;
    const target = (button: HTMLButtonElement) => ({ entry, date: entryDate, key, button });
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
          onOpenTask(entry.task.id, entry.childIndex, event.currentTarget);
        },
      };
    }
    if (surface === "agenda-menu") action["aria-label"] = "업무 메뉴 · " + entry.title;
    if (swatch && (availableActions(entry).settings || !canShowDetail)) {
      action = availableActions(entry).settings ? {
        "aria-label": "업무 표시 색 변경 · " + entry.title, "aria-haspopup": "dialog",
        onClick: event => showTaskSettings(target(event.currentTarget)),
      } : {
        "aria-label": "날짜별 업무 보기 · " + entry.title, "aria-controls": agendaId,
        onClick: () => openDayAgenda(entryDate),
      };
    }
    return {
      ...action,
      disabled: busy,
      "aria-describedby": described ? hintId : undefined,
      onFocus: event => showHint(event.currentTarget),
      onBlur: scheduleHintClose,
      onPointerEnter: event => { if (event.pointerType !== "touch") showHint(event.currentTarget); },
      onPointerLeave: scheduleHintClose,
      onKeyDown: event => {
        if (event.key === "Escape" && described) {
          event.preventDefault();
          event.stopPropagation();
          closeHint();
        }
      },
    };
  }

  function dotButton({ entry, interval }: typeof scheduled[number], value: string, position: "header" | "row") {
    const key = entryKey(entry);
    return <button key={key} type="button" className="shared-duty-calendar-swatch"
      data-calendar-header-dot={position === "header" ? key : undefined}
      data-calendar-row-dot={position === "row" ? key : undefined}
      data-work-type={entry.workType ?? undefined} data-color={interval.color ?? undefined}
      style={interval.color ? { "--calendar-entry-color": interval.color } as CSSProperties : undefined}
      tabIndex={value === date ? 0 : -1} {...taskTrigger(entry, value, position + "-dot", true)} />;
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
      onOpenTask(menuEntry.task.id, menuEntry.childIndex, menu.button);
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

  const showRight = rightSidebar != null && rightSidebar !== false || !!onOpenTask;
  const showRail = quickCategories !== undefined && !!onRegisterDate;
  return <section className="shared-duty-calendar" aria-label="업무 캘린더" aria-busy={busy}
    data-has-rail={showRail || undefined} data-has-right-rail={showRight || undefined} data-dragging={dragging || undefined}>
    <div className="shared-duty-calendar-main">
    {showRail && <CalendarQuickRail key={pinStorageKey ?? ""} pinStorageKey={pinStorageKey} categories={quickCategories} selectedDate={date} busy={busy}
      onCreate={opener => register(date, undefined, undefined, opener)}
      onChoose={(task, opener) => register(date, task.shape, task.id, opener)}
      onDrag={startDrag} onDragPoint={dragAtPoint} />}
    <div className="shared-duty-calendar-board">
    <header className="shared-duty-calendar-toolbar">
      <div className="shared-duty-calendar-navigation" role="group" aria-label="캘린더 기간 이동">
        <button type="button" aria-label={mode === "month" ? "이전 달" : "이전 주"} onClick={() => changePeriod(-1)}>‹</button>
        <h3 aria-live="polite">{period}</h3>
        <button type="button" aria-label={mode === "month" ? "다음 달" : "다음 주"} onClick={() => changePeriod(1)}>›</button>
        <button type="button" onClick={() => selectDate(null)}>오늘</button>
      </div>
      <div className="shared-duty-calendar-modes" role="group" aria-label="캘린더 보기 단위">
        <button type="button" aria-pressed={mode === "month"} onClick={() => changeMode("month")}>월간</button>
        <button type="button" aria-pressed={mode === "week"} onClick={() => changeMode("week")}>주간</button>
      </div>
    </header>
    <div className="shared-duty-calendar-grid" data-mode={mode}>
      <div className="shared-duty-calendar-weekdays" aria-hidden="true">
        {weekdays.map(day => <span key={day}>{day}</span>)}
      </div>
      <div className="shared-duty-calendar-days" ref={days} role="group" aria-label="날짜 선택">
        {weeks.map(week => <div key={week.from} className="shared-duty-calendar-week" data-week-start={week.from}>
          <div className="shared-duty-calendar-week-cells">
            {week.dates.map(({ value, count, hidden, headerDots, shared }) => <div key={value} className="shared-duty-calendar-cell"
              data-calendar-cell={value} data-has-tasks={count > 0 || undefined} data-drop-target={value === dropDate || undefined}
              onDragOver={event => {
                if (!dragId.current || busy || !onRegisterDate) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
                setDropDate(value);
              }} onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
                  setDropDate(current => current === value ? null : current);
                }
              }} onDrop={event => {
                if (!dragId.current) return;
                event.preventDefault();
                dropTemplate(value, event.dataTransfer.getData(calendarTemplateDragType));
              }} onClick={event => {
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
                <button type="button" className="shared-duty-calendar-day"
                  data-shared-calendar-date={value} data-outside={viewMonth && viewMonth !== value.slice(0, 7) ? "true" : undefined}
                  aria-current={value === today ? "date" : undefined} aria-pressed={value === date} tabIndex={value === date ? 0 : -1}
                  aria-label={fullDate.format(new Date(value)) + ", 업무 " + count + "건" + (shared ? ", 공유 업무 있음" : "")}
                  aria-expanded={onRegisterDate || onOpenTask ? pickerDate === value : undefined}
                  aria-controls={pickerDate === value ? pickerId + " " + agendaId : agendaId}
                  onClick={() => {
                    selectDate(value);
                    if ((onRegisterDate || onOpenTask) && !busy && pickerDate !== value) setPickerDate(value);
                  }} onKeyDown={event => handleDateKey(event, value)}>
                  <span className="shared-duty-calendar-day-number" aria-hidden="true">{Number(value.slice(8))}</span>
                  {shared && <CalendarShareMark place="date" />}
                </button>
                {pickerDate === value && !busy && <div id={pickerId} className="shared-calendar-date-picker"
                  role="group" aria-label={shortDate.format(new Date(value)) + (onRegisterDate ? " 일정 등록" : " 업무")}>
                  <strong>{shortDate.format(new Date(value))} <span>{activeTasks.length ? progressLabel : "예정 업무 없음"}</span></strong>
                  {onOpenTask && activeTasks.length > 0 && <ul className="shared-calendar-date-tasks">
                    {activeTasks.slice(0, 3).map(({ entry }) => <li key={entryKey(entry)}>
                      <button type="button" aria-label={"업무 상세 보기 · " + entry.title}
                        onClick={event => {
                          const opener = dateButton(value) ?? event.currentTarget;
                          setPickerDate(null);
                          onOpenTask(entry.task.id, entry.childIndex, opener);
                        }}>
                        <span className="shared-calendar-date-task-name">{entry.title}</span>
                        <small>{entry.done ? "완료" : entry.task.assigneeName}</small>
                      </button>
                    </li>)}
                  </ul>}
                  <button type="button" className="shared-calendar-day-agenda-link" onClick={() => openDayAgenda(value)}>이날 업무 보기</button>
                  {onRegisterDate && <div className="shared-calendar-date-register">
                    <button type="button" data-shape="bar" onClick={() => register(value, "bar")}>띠 일정 등록</button>
                    <button type="button" data-shape="dot" onClick={() => register(value, "dot")}>점 일정 등록</button>
                  </div>}
                </div>}
                {headerDots.slice(0, headerDotLimit).map(item => dotButton(item, value, "header"))}
                {hidden > 0 && overflowButton(value, hidden, Math.max(0, headerDots.length - headerDotLimit))}
              </div>
            </div>)}
          </div>
          {(week.segments.length > 0 || week.dates.some(day => day.dotRow)) && <div className="shared-duty-calendar-tracks">
            {week.segments.map(segment => {
              const { entry, interval, from, through, firstColumn, lastColumn, lane, deadline, continuesLeft, continuesRight } = segment;
              const within = date >= from && date <= through;
              const triggerDate = within ? date : from;
              const tabIndex = within ? 0 : -1;
              const style = {
                gridColumn: (firstColumn + 1) + " / " + (lastColumn + 2), gridRow: lane + 1,
                ...(interval.color ? { "--calendar-entry-color": interval.color } : {}),
              } as CSSProperties;
              const description = [
                interval.from !== interval.dueOn && "시작 " + interval.from,
                interval.dueOn && "마감 " + interval.dueOn,
                continuesRight && "다음 달력 구간으로 이어짐",
              ].filter(Boolean).join(" · ");
              return <div key={entryKey(entry) + ":" + from} className="shared-duty-calendar-segment" style={style}
                data-shape={interval.shape} data-importance={interval.importance} data-color={interval.color ?? undefined}
                data-segment-from={from} data-segment-through={through} data-work-type={entry.workType ?? undefined}
                data-completed={entry.done ? "true" : undefined} data-deadline={deadline ? "true" : undefined}
                data-continues-left={continuesLeft ? "true" : undefined} data-continues-right={continuesRight ? "true" : undefined}>
                <button type="button" className="shared-duty-calendar-preview" {...taskTrigger(entry, triggerDate, week.from + ":" + from)}
                  aria-description={[(interval.shared && "공유 업무"), description].filter(Boolean).join(" · ") || undefined} tabIndex={tabIndex}>
                  {interval.shared && <CalendarShareMark place="ribbon" />}
                  <span className="shared-duty-calendar-preview-title">{entry.title}</span>
                  {continuesRight && <span className="shared-duty-calendar-continue" aria-hidden="true" />}
                  {deadline && <span className="shared-duty-calendar-deadline-edge" aria-hidden="true" />}
                </button>
              </div>;
            })}
            {week.dates.map(({ value, dotRow }, column) => dotRow && <div key={value}
              className="shared-duty-calendar-dot-row" data-calendar-dot-row={value}
              role="group" aria-label={fullDate.format(new Date(value)) + " 점 일정"}
              style={{ gridColumn: column + 1, gridRow: dotRow.lane + 1 }}>
              {dotRow.dots.slice(0, rowDotLimit).map(item => <div key={entryKey(item.entry)}
                className="shared-duty-calendar-dot-item" data-titled={dotRow.dots.length <= 2 || undefined}
                data-completed={item.done || undefined}>
                {dotButton(item, value, "row")}
                {dotRow.dots.length <= 2 && <button type="button" className="shared-duty-calendar-preview"
                  {...taskTrigger(item.entry, value, "dot-title")} tabIndex={value === date ? 0 : -1}>
                  <span className="shared-duty-calendar-preview-title">{item.entry.title}</span>
                </button>}
              </div>)}
              {overflowButton(value, 0, Math.max(0, dotRow.dots.length - rowDotLimit))}
            </div>)}
            {week.dates.map(({ value, hidden, headerDots }, column) => !hidden && headerDots.length > headerDotLimit &&
              <div key={value} className="shared-duty-calendar-dot-row" data-only-overflow=""
                style={{ gridColumn: column + 1, gridRow: 5 }}>
                {overflowButton(value, 0, headerDots.length - headerDotLimit)}
              </div>)}
          </div>}
        </div>)}
      </div>
    </div>
    <ul className="shared-duty-calendar-legend" aria-label="캘린더 표시 기준">
      <li><span className="shared-duty-calendar-dot" aria-hidden="true" />낮은 중요도·하루 반복</li>
      <li><span className="shared-duty-calendar-continue" aria-hidden="true" />다음 구간으로 이어짐</li>
      <li><span className="shared-duty-calendar-deadline-edge" aria-hidden="true" />마감일</li>
    </ul>
    <section id={agendaId} className="shared-duty-calendar-agenda" aria-labelledby={agendaHeadingId}>
      <header><h4 id={agendaHeadingId} tabIndex={-1}>{fullDate.format(new Date(date))} 업무</h4>
        <div className="shared-duty-calendar-agenda-tools">
          <span>{progressLabel}</span>
          {onRegisterDate && <button type="button" disabled={busy} onClick={event => onRegisterDate(date, undefined, undefined, event.currentTarget)}>이 날짜에 업무 등록</button>}
        </div>
      </header>
      {activeTasks.length ? <ul className="shared-duty-calendar-task-list">
        {activeTasks.map(({ entry }) => <DutyAgendaRow key={entryKey(entry)} entry={entry} triggerProps={taskTrigger(entry, date, "agenda")}
          menuProps={onOpenTask ? taskTrigger(entry, date, "agenda-menu") : undefined}
          category={entryCategory(entry, categoryByDuty)} busy={busy} canEdit={canEditDetails}
          onEdit={onEditDetails ? editFromAgenda : undefined} />)}
      </ul> : <p className="shared-duty-empty">{sectionFilter ? "선택한 분류에는 이날 예정된 업무가 없습니다." : "이 날짜에 예정된 업무가 없습니다."}</p>}
    </section>
    </div>
    {showRight && <div className="shared-duty-calendar-right">
      {rightSidebar}
      {onOpenTask && <section className="shared-calendar-task-search" aria-label="캘린더 업무 찾기">
        <label>업무 찾기<input ref={searchInput} type="search" value={search} placeholder="상위·하위 업무명"
          onChange={event => setSearch(event.currentTarget.value)} /></label>
        {term && <>
          <div className="shared-calendar-search-count">
            <span role="status">{searchResults.length > 6 ? `검색 ${searchResults.length}건 중 6건` : `검색 ${searchResults.length}건`}</span>
            <button type="button" onClick={() => { setSearch(""); searchInput.current?.focus(); }}>초기화</button>
          </div>
          {searchResults.length > 0 && <ul>
            {searchResults.slice(0, 6).map(entry => <li key={entryKey(entry)}>
              <button type="button" disabled={busy} aria-label={"업무 상세 보기 · " + entry.title}
                onClick={event => onOpenTask(entry.task.id, entry.childIndex, event.currentTarget)}>
                <strong>{entry.title}</strong>
                <small>{entry.childIndex !== undefined ? "하위 · " + entry.task.title : "상위 업무"}</small>
                <small>{entry.done ? "완료 · " : ""}{entry.task.dueOn ?? "마감일 미정"}</small>
              </button>
            </li>)}
          </ul>}
        </>}
      </section>}
    </div>}
    </div>
    {overflow && overflowDay && <CalendarOverflowPopover id={overflowId} anchor={overflow.anchor} scope={overflow.scope}
      title={shortDate.format(new Date(overflow.value)) + (overflow.scope === "all" ? " 전체 일정" : " 점 일정")}
      onDismiss={restore => {
        setOverflow(null);
        if (restore && overflow.anchor.isConnected) overflow.anchor.focus({ preventScroll: true });
      }}>
      <ol>{overflowRows.map(({ entry, interval, collapsed }) =>
        <OverflowTaskRow key={entryKey(entry)} entry={entry} shape={interval.shape} shared={interval.shared} collapsed={collapsed} open={() => {
          setOverflow(null);
          if (onOpenTask) onOpenTask(entry.task.id, entry.childIndex, overflow.anchor);
          else showTaskMenu({ entry, date: overflow.value, key: "overflow:" + entryKey(entry), button: overflow.anchor });
        }} />)}</ol>
    </CalendarOverflowPopover>}
    {hint && hintEntry && !menu && !dialog && <CalendarTaskContext id={hintId} task={hintEntry.task} entryTitle={hintEntry.title} category={hintCategory || undefined}
      child={hintEntry.childIndex !== undefined} anchor={hint.button} today={today}
      history={hintHistory || noHistory} />}
    {menu && menuEntry && <CalendarTaskMenu id={menuId} title={menuEntry.title} anchor={menu.button} busy={busy}
      allowed={availableActions(menuEntry)} onChoose={action => {
        setDialog({ trigger: menu, action });
        setMenu(null);
      }} onDismiss={restore => {
        setMenu(null);
        if (restore) restoreTaskFocus(menu);
      }} onChangeOrAdd={menuCanChange ? openChangeOrAdd : undefined}
      onOpenArchive={menuCanOpenWorkflow ? () => openWorkflow("archive") : undefined} />}
    {dialog && dialogTask && <CalendarTaskDialog key={entryKey(dialog.trigger.entry) + ":" + dialog.action}
      task={dialog.trigger.entry.task} targetTitle={dialog.trigger.entry.title} child={dialog.trigger.entry.childIndex !== undefined}
      action={dialog.action} busy={busy} saving={saving} actionError={actionError} recentColors={recentColors}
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
