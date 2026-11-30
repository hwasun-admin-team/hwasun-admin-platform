import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import { calendarWeekStart } from "./staff-duty-calendar-days";
import { dutyDateAdd } from "./staff-duty-progress";
import "./shared-duty-calendar.css";

type Mode = "month" | "week";
type Props = {
  tasks: readonly SharedDuty[];
  today: string;
  actorId: string;
  busy: boolean;
  onComplete: (task: SharedDuty) => void;
  workflowDutyIds?: { has(id: string): boolean };
  onOpenWorkflow?: (id: string) => void;
  onRegisterDate?: (date: string) => void;
};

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

function DutyAgendaRow({ task, actorId, busy, onComplete, onOpenWorkflow }: Pick<Props, "actorId" | "busy" | "onComplete" | "onOpenWorkflow"> & { task: SharedDuty }) {
  const structure = task.structure;
  const workType = structure?.workType;
  return <li className="shared-duty-calendar-task" data-work-type={workType ?? undefined}>
    <div className="shared-duty-calendar-task-line">
      <div className="shared-duty-calendar-task-name">
        <strong>{task.title}</strong>
        {workType && <span className="shared-duty-work-type" data-work-type={workType}>{workTypeLabels[workType]}</span>}
        {task.visibility === "team" && <span className="shared-duty-sharing">팀 공유</span>}
      </div>
      <span>담당 {task.assigneeName}</span>
      <span>마감 <time dateTime={task.dueOn ?? undefined}>{task.dueOn}</time></span>
      {task.completedAt ? <span className="shared-duty-completed">완료</span> : task.assigneeId === actorId &&
        <button type="button" className="shared-duty-complete" disabled={busy}
          aria-label={`달력에서 완료 · ${task.title}`} onClick={() => onComplete(task)}>완료</button>}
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

export function SharedDutyCalendar({ tasks, today, actorId, busy, onComplete, workflowDutyIds, onOpenWorkflow, onRegisterDate }: Props) {
  const [mode, setMode] = useState<Mode>("month");
  const [selected, setSelected] = useState<string | null>(null);
  const date = selected ?? today;
  const agendaId = useId();
  const agendaHeadingId = useId();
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

  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    days.current?.querySelector<HTMLButtonElement>(`[data-shared-calendar-date="${date}"]`)?.focus();
  }, [date]);

  function changePeriod(direction: number) {
    setSelected(mode === "month" ? dateAtMonthOffset(date, direction) : dutyDateAdd(date, 7 * direction));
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
      setSelected(destination);
    }
  }

  return <section className="shared-duty-calendar" aria-label="업무 캘린더" aria-busy={busy}>
    <header className="shared-duty-calendar-toolbar">
      <div className="shared-duty-calendar-navigation" role="group" aria-label="캘린더 기간 이동">
        <button type="button" aria-label={mode === "month" ? "이전 달" : "이전 주"} onClick={() => changePeriod(-1)}>‹</button>
        <h3 aria-live="polite">{period}</h3>
        <button type="button" aria-label={mode === "month" ? "다음 달" : "다음 주"} onClick={() => changePeriod(1)}>›</button>
        <button type="button" onClick={() => setSelected(null)}>오늘</button>
      </div>
      <div className="shared-duty-calendar-modes" role="group" aria-label="캘린더 보기 단위">
        <button type="button" aria-pressed={mode === "month"} onClick={() => setMode("month")}>월간</button>
        <button type="button" aria-pressed={mode === "week"} onClick={() => setMode("week")}>주간</button>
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
          return <button key={value} type="button" className="shared-duty-calendar-day"
            data-shared-calendar-date={value} data-outside={mode === "month" && date.slice(0, 7) !== value.slice(0, 7) ? "true" : undefined}
            aria-current={value === today ? "date" : undefined} aria-pressed={value === date} tabIndex={value === date ? 0 : -1}
            aria-controls={agendaId} aria-label={`${fullDate.format(day)}, 업무 ${entries.length}건`}
            onClick={() => setSelected(value)} onKeyDown={event => handleDateKey(event, value)}>
            <span className="shared-duty-calendar-day-number" aria-hidden="true">{Number(value.slice(8))}</span>
            {!!entries.length && <span className="shared-duty-calendar-count" aria-hidden="true">{entries.length > 99 ? "99+" : entries.length}</span>}
            <span className="shared-duty-calendar-previews" aria-hidden="true">
              {entries.slice(0, previewLimit).map(task => <span key={task.id} className="shared-duty-calendar-preview"
                data-work-type={task.structure?.workType ?? undefined} data-completed={task.completedAt ? "true" : undefined}>
                <strong>{task.title}</strong><span>{task.assigneeName} · {shortDate.format(day)}</span>
              </span>)}
              {entries.length > previewLimit && <span className="shared-duty-calendar-more">+{entries.length - previewLimit}건</span>}
            </span>
          </button>;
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
        {activeTasks.map(task => <DutyAgendaRow key={task.id} task={task} actorId={actorId} busy={busy} onComplete={onComplete}
          onOpenWorkflow={workflowDutyIds?.has(task.id) ? onOpenWorkflow : undefined} />)}
      </ul> : <p className="shared-duty-empty">이 날짜에 마감하는 업무가 없습니다.</p>}
    </section>
  </section>;
}
