import { useEffect, useState } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import { watchCalendarClock } from "./shared-duty-clock";
import "./shared-duty-row-time.css";

type TimedTask = Pick<SharedDuty, "calendar" | "dueOn" | "structure">;
type DayEntry = { task: TimedTask; childIndex?: number; occurrence?: { occurrenceOn?: string; dueOn: string | null } };
export type DutyRowTime = { start: string | null; end: string | null; startDate?: string; endDate?: string };

// Only children still using the parent schedule share its hours. A separately
// scheduled child (including a DOT) has no saved time of its own.
export function agendaTime({ task, childIndex, occurrence }: DayEntry, day: string): DutyRowTime | undefined {
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  if (childIndex !== undefined && (!child || child.schedule || child.childKind === "dot")) return;
  const first = task.calendar?.startOn ?? task.dueOn;
  const last = task.dueOn ?? first;
  if (!first || !last) return;
  const single = first === last;
  const placed = occurrence?.occurrenceOn === day;
  // A range has two endpoints, not the same opening hours on every day.
  // Later automatic repeats of that range are one-day deadlines.
  const start = first === day || (single && placed) ? task.calendar?.startTime ?? null : null;
  const end = last === day || (placed && (single || occurrence?.dueOn === day)) ? task.calendar?.endTime ?? null : null;
  return start || end ? { start, end } : undefined;
}

export function listTime(task: TimedTask): DutyRowTime | undefined {
  const first = task.calendar?.startOn ?? task.dueOn;
  const last = task.dueOn ?? first;
  const { startTime: start = null, endTime: end = null } = task.calendar ?? {};
  if (!first || !last || (!start && !end)) return;
  return first === last && task.dueOn ? { start, end } : { start, end, startDate: first, endDate: last };
}

export function compareTimes(a?: DutyRowTime, b?: DutyRowTime) {
  return (a?.start ?? a?.end ?? "99:99").localeCompare(b?.start ?? b?.end ?? "99:99");
}

export function compareListTimes(a: TimedTask, b: TimedTask) {
  // Each deadline bucket stays date-first. For a task without a deadline
  // use its actual start date, keeping truly undated records in their old order.
  const ad = a.dueOn ?? listTime(a)?.startDate;
  const bd = b.dueOn ?? listTime(b)?.startDate;
  return (ad ?? "9999").localeCompare(bd ?? "9999") ||
    (ad && bd ? compareTimes(agendaTime({ task: a }, ad), agendaTime({ task: b }, bd)) : 0);
}

const seoulClock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

// One clock for today's agenda, independent of the browser's local time zone.
export function useAgendaClock(enabled: boolean) {
  const [now, setNow] = useState(() => seoulClock.format(new Date()));
  useEffect(() => {
    if (!enabled) return;
    return watchCalendarClock(time => {
      setNow(seoulClock.format(time));
      return time.getTime() + 60_000 - time.getTime() % 60_000;
    });
  }, [enabled]);
  return enabled ? now : undefined;
}

export function currentDutyTime(time?: DutyRowTime, now?: string) {
  return !!(now && time?.start && time.end && time.start <= now && now < time.end);
}

function shortDate(day?: string) {
  return day ? Number(day.slice(5, 7)) + "/" + Number(day.slice(-2)) + " " : "";
}

export function DutyTimeLabel({ time, current, id }: { time?: DutyRowTime; current?: boolean; id: string }) {
  if (!time) return null;
  const { start, end, startDate, endDate } = time;
  return <span className="duty-row-time" id={id}>
    {start && <time dateTime={startDate ? startDate + "T" + start : start}>{shortDate(startDate)}{start}{!end && " 시작"}</time>}
    {start && end && <span>–</span>}
    {end && <time dateTime={endDate ? endDate + "T" + end : end}>{(!start || startDate !== endDate) && shortDate(endDate)}{end}{!start && " 종료"}</time>}
    {current && <strong>현재 시간대</strong>}
  </span>;
}
