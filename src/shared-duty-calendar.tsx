import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import { CalendarTaskDialog, CalendarTaskMenu, type CalendarSubtask, type CalendarTaskAction, type CalendarTaskChanges } from "./shared-duty-calendar-actions";
import { calendarWeekStart } from "./staff-duty-calendar-days";
import { dutyDateAdd } from "./staff-duty-progress";
import "./shared-duty-calendar.css";

type Mode = "month" | "week";
type Props = {
  tasks: readonly SharedDuty[];
  today: string;
  actorId: string;
  busy: boolean;
  saving?: boolean;
  actionError?: string;
  onComplete: (task: SharedDuty) => void | Promise<boolean | void>;
  canEditTask?: (task: SharedDuty) => boolean;
  onEditTask?: (task: SharedDuty, changes: CalendarTaskChanges) => Promise<boolean>;
  onAddSubtask?: (task: SharedDuty, item: CalendarSubtask) => Promise<boolean>;
  workflowDutyIds?: { has(id: string): boolean };
  onOpenWorkflow?: (id: string) => void;
  onRegisterDate?: (date: string) => void;
};
type TaskTrigger = { taskId: string; date: string; origin: "date" | "agenda"; button: HTMLButtonElement };
type TaskDialog = { task: SharedDuty; trigger: TaskTrigger; action: CalendarTaskAction };

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const workTypeLabels = { primary: "주업무", secondary: "부업무" } as const;
const monthFormat = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", timeZone: "UTC" });
const datedYear = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full", timeZone: "UTC" });

function dateAtMonthOffset(value: string, offset: number) {
  const month = new Date(`${value.slice(0, 7)}-01T00:00:00Z`);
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

function DutyAgendaRow({ task, busy, menuOpen, menuId, onSelect, onOpenWorkflow }: Pick<Props, "busy" | "onOpenWorkflow"> & {
  task: SharedDuty;
  menuOpen: boolean;
  menuId: string;
  onSelect: (button: HTMLButtonElement) => void;
}) {
  const structure = task.structure;
  const workType = structure?.workType;
  return <li className="shared-duty-calendar-task" data-work-type={workType ?? undefined}>
    <div className="shared-duty-calendar-task-line">
      <div className="shared-duty-calendar-task-name">
        <button type="button" className="shared-duty-calendar-task-trigger" aria-label={`업무 작업 선택 · ${task.title}`}
          disabled={busy} aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined}
          onClick={event => onSelect(event.currentTarget)}>{task.title}</button>
        {workType && <span className="shared-duty-work-type" data-work-type={workType}>{workTypeLabels[workType]}</span>}
        {task.visibility === "team" && <span className="shared-duty-sharing">팀 공유</span>}
      </div>
      <span>담당 {task.assigneeName}</span>
      <span>마감 <time dateTime={task.dueOn ?? undefined}>{task.dueOn}</time></span>
      {task.completedAt && <span className="shared-duty-completed">완료</span>}
    </div>
    {structure && <div className="shared-duty-calendar-structure">
      <span>분류 {structure.section}</span>
      {!!structure.checklist.length && <ul className="shared-duty-checklist" aria-label={`${task.title} 하위업무`}>
        {structure.checklist.map((child, index) => <li key={index}>{child.title}
          {child.workType && <span className="shared-duty-work-type" data-work-type={child.workType}>{workTypeLabels[child.workType]}</span>}
        </li>)}
      </ul>}
    </div>}
    {onOpenWorkflow && <button type="button" className="shared-duty-workflow-link" disabled={busy}
      aria-label={`업무 보관함 · ${task.title}`} onClick={() => onOpenWorkflow(task.id)}>업무 보관함</button>}
  </li>;
}

export function SharedDutyCalendar({ tasks, today, actorId, busy, saving = false, actionError, onComplete,
  canEditTask, onEditTask, onAddSubtask, workflowDutyIds, onOpenWorkflow, onRegisterDate }: Props) {
  const [mode, setMode] = useState<Mode>("month");
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<TaskTrigger | null>(null);
  const [dialog, setDialog] = useState<TaskDialog | null>(null);
  const date = selected ?? today;
  const agendaId = useId();
  const agendaHeadingId = useId();
  const menuId = useId();
  const days = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(false);
  const byDate = useMemo(() => {
    const result = new Map<string, SharedDuty[]>();
    for (const task of tasks) {
      if (!task.dueOn) continue;
      const group = result.get(task.dueOn);
      if (group) group.push(task);
      else result.set(task.dueOn, [task]);
    }
    for (const group of result.values()) group.sort((a, b) => Number(!!a.completedAt) - Number(!!b.completedAt));
    return result;
  }, [tasks]);
  const { start, end } = range(date, mode);
  const dates: string[] = [];
  for (let value = start; value <= end; value = dutyDateAdd(value, 1)) dates.push(value);
  const activeTasks = byDate.get(date) ?? [];
  const endFormat = start.slice(0, 4) === end.slice(0, 4) ? shortDate : datedYear;
  const period = mode === "month" ? monthFormat.format(new Date(date))
    : `${datedYear.format(new Date(start))} ~ ${endFormat.format(new Date(end))}`;
  const previewLimit = mode === "month" ? 2 : 4;
  const menuTask = menu && tasks.find(task => task.id === menu.taskId);
  const dialogTask = dialog && tasks.find(task => task.id === dialog.task.id);

  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    days.current?.querySelector<HTMLButtonElement>(`[data-shared-calendar-date="${date}"]`)?.focus();
  }, [date]);

  function changePeriod(direction: number) {
    selectDate(mode === "month" ? dateAtMonthOffset(date, direction) : dutyDateAdd(date, 7 * direction));
  }

  function selectDate(value: string | null) {
    setMenu(null);
    setSelected(value);
  }

  function showTaskMenu(trigger: TaskTrigger) {
    if (busy) return;
    setSelected(trigger.date);
    setMenu(trigger);
  }

  function restoreTaskFocus(trigger: TaskTrigger) {
    requestAnimationFrame(() => {
      if (trigger.button.isConnected && !trigger.button.disabled && trigger.button.getClientRects().length) {
        trigger.button.focus();
        return;
      }
      const day = days.current?.querySelector<HTMLButtonElement>(`[data-shared-calendar-date="${trigger.date}"]`);
      (day ?? days.current?.querySelector<HTMLButtonElement>("[data-shared-calendar-date][tabindex='0']"))?.focus();
    });
  }

  function availableActions(task: SharedDuty): Record<CalendarTaskAction, boolean> {
    const edit = !task.completedAt && !!canEditTask?.(task);
    return {
      complete: !task.completedAt && task.assigneeId === actorId,
      edit: edit && !!onEditTask,
      add: edit && !!onAddSubtask && (task.structure?.checklist.length ?? 0) < 100,
    };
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

  return <section className="shared-duty-calendar" aria-label="업무 캘린더" aria-busy={busy}>
    <header className="shared-duty-calendar-toolbar">
      <div className="shared-duty-calendar-navigation" role="group" aria-label="캘린더 기간 이동">
        <button type="button" aria-label={mode === "month" ? "이전 달" : "이전 주"} onClick={() => changePeriod(-1)}>‹</button>
        <h3 aria-live="polite">{period}</h3>
        <button type="button" aria-label={mode === "month" ? "다음 달" : "다음 주"} onClick={() => changePeriod(1)}>›</button>
        <button type="button" onClick={() => selectDate(null)}>오늘</button>
      </div>
      <div className="shared-duty-calendar-modes" role="group" aria-label="캘린더 보기 단위">
        <button type="button" aria-pressed={mode === "month"} onClick={() => { setMenu(null); setMode("month"); }}>월간</button>
        <button type="button" aria-pressed={mode === "week"} onClick={() => { setMenu(null); setMode("week"); }}>주간</button>
      </div>
    </header>
    <div className="shared-duty-calendar-grid" data-mode={mode}>
      <div className="shared-duty-calendar-weekdays" aria-hidden="true">
        {weekdays.map(day => <span key={day}>{day}</span>)}
      </div>
      <div className="shared-duty-calendar-days" ref={days} role="group" aria-label="날짜 선택">
        {dates.map(value => {
          const entries = byDate.get(value) ?? [];
          const day = new Date(value);
          return <div key={value} className="shared-duty-calendar-cell" onClick={event => {
            if (event.target === event.currentTarget) selectDate(value);
          }}>
            <button type="button" className="shared-duty-calendar-day"
              data-shared-calendar-date={value} data-outside={mode === "month" && date.slice(0, 7) !== value.slice(0, 7) ? "true" : undefined}
              aria-current={value === today ? "date" : undefined} aria-pressed={value === date} tabIndex={value === date ? 0 : -1}
              aria-controls={agendaId} aria-label={`${fullDate.format(day)}, 업무 ${entries.length}건`}
              onClick={() => selectDate(value)} onKeyDown={event => handleDateKey(event, value)}>
              <span className="shared-duty-calendar-day-number" aria-hidden="true">{Number(value.slice(8))}</span>
              {!!entries.length && <span className="shared-duty-calendar-count" aria-hidden="true">{entries.length > 99 ? "99+" : entries.length}</span>}
            </button>
            {!!entries.length && <div className="shared-duty-calendar-previews">
              {entries.slice(0, previewLimit).map(task => {
                const open = menu?.taskId === task.id && menu.origin === "date";
                return <button key={task.id} type="button" className="shared-duty-calendar-preview"
                  data-work-type={task.structure?.workType ?? undefined} data-completed={task.completedAt ? "true" : undefined}
                  aria-label={`달력에서 업무 선택 · ${task.title}`} title={task.title} disabled={busy} tabIndex={value === date ? 0 : -1}
                  aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={event => showTaskMenu({
                    taskId: task.id, date: value, origin: "date", button: event.currentTarget,
                  })}>
                  <strong>{task.title}</strong><span>{task.assigneeName} · {shortDate.format(day)}</span>
                </button>;
              })}
              {entries.length > previewLimit && <span className="shared-duty-calendar-more">+{entries.length - previewLimit}건</span>}
            </div>}
          </div>;
        })}
      </div>
    </div>
    <section id={agendaId} className="shared-duty-calendar-agenda" aria-labelledby={agendaHeadingId}>
      <header><h4 id={agendaHeadingId}>{fullDate.format(new Date(date))} 업무</h4>
        <div className="shared-duty-calendar-agenda-tools">
          <span>{activeTasks.length}건</span>
          {onRegisterDate && <button type="button" disabled={busy} onClick={() => onRegisterDate(date)}>이 날짜에 업무 등록</button>}
        </div>
      </header>
      {activeTasks.length ? <ul className="shared-duty-calendar-task-list">
        {activeTasks.map(task => <DutyAgendaRow key={task.id} task={task} busy={busy} menuId={menuId}
          menuOpen={menu?.taskId === task.id && menu.origin === "agenda"}
          onSelect={button => showTaskMenu({ taskId: task.id, date, origin: "agenda", button })}
          onOpenWorkflow={workflowDutyIds?.has(task.id) ? onOpenWorkflow : undefined} />)}
      </ul> : <p className="shared-duty-empty">이 날짜에 마감하는 업무가 없습니다.</p>}
    </section>
    {menu && menuTask && <CalendarTaskMenu id={menuId} task={menuTask} anchor={menu.button} busy={busy}
      allowed={availableActions(menuTask)} onChoose={action => {
        setDialog({ task: menuTask, trigger: menu, action });
        setMenu(null);
      }} onDismiss={restore => {
        setMenu(null);
        if (restore) restoreTaskFocus(menu);
      }} onOpenWorkflow={workflowDutyIds?.has(menuTask.id) && onOpenWorkflow ? () => {
        setMenu(null);
        onOpenWorkflow(menuTask.id);
      } : undefined} />}
    {dialog && dialogTask && <CalendarTaskDialog key={`${dialog.task.id}:${dialog.action}`} task={dialog.task}
      action={dialog.action} busy={busy} saving={saving} actionError={actionError}
      allowed={availableActions(dialogTask)[dialog.action]} stale={dialog.action !== "complete" && dialog.task.revision !== dialogTask.revision}
      handlers={{
        complete: () => onComplete(dialog.task),
        edit: changes => onEditTask?.(dialog.task, changes),
        add: item => onAddSubtask?.(dialog.task, item),
      }} onClose={() => {
        setDialog(null);
        restoreTaskFocus(dialog.trigger);
      }} />}
  </section>;
}
