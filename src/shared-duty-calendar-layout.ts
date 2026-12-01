import type { SharedDuty } from "./shared-staff-duty-api";
import { dutyDateAdd } from "./staff-duty-progress";

type Importance = "normal" | "high" | "low";
export type CalendarInterval = {
  from: string;
  through: string;
  dueOn: string | null;
  importance: Importance;
  color: string | null;
  shape: "bar" | "dot";
};
type Item<T> = { entry: T; interval: CalendarInterval; done: boolean };
type Segment<T> = Item<T> & {
  from: string;
  through: string;
  firstColumn: number;
  lastColumn: number;
  lane: number;
  continuesLeft: boolean;
  continuesRight: boolean;
  deadline: boolean;
};

const rank = { high: 0, normal: 1, low: 2 } as const;
const msPerDay = 86_400_000;

export function dutyCalendarInterval(task: Pick<SharedDuty, "dueOn" | "calendar">): CalendarInterval | null {
  const dueOn = task.dueOn;
  const startOn = task.calendar?.startOn;
  const from = startOn && (!dueOn || startOn <= dueOn) ? startOn : dueOn;
  if (!from) return null;
  const through = dueOn ?? from;
  const importance = task.calendar?.importance ?? "normal";
  const singleRecurring = from === through && task.calendar?.recurring;
  return {
    from, through, dueOn, importance, color: task.calendar?.color ?? null,
    shape: importance === "low" || importance === "normal" && singleRecurring ? "dot" : "bar",
  };
}

export function layoutCalendarWeek<T>(items: readonly Item<T>[], weekStart: string, laneLimit: number, viewMonth?: string) {
  const weekEnd = dutyDateAdd(weekStart, 6);
  const startTime = Date.parse(weekStart);
  const monthStart = viewMonth ? viewMonth + "-01" : null;
  const monthEnd = monthStart ? dutyDateAdd(new Date(Date.UTC(
    Number(monthStart.slice(0, 4)),
    Number(monthStart.slice(5, 7)),
    1,
  )).toISOString().slice(0, 10), -1) : null;
  const occupancies = new Uint8Array(laneLimit);
  const hiddenByColumn = new Uint32Array(7);
  const headerDotsByColumn = Array.from({ length: 7 }, (): Item<T>[] => []);
  const segments: Segment<T>[] = [];
  const candidates = items.filter(({ interval }) => interval.from <= weekEnd && interval.through >= weekStart)
    .sort((left, right) => Number(left.interval.shape === "dot") - Number(right.interval.shape === "dot")
      || Number(left.done) - Number(right.done) || rank[left.interval.importance] - rank[right.interval.importance]
      || left.interval.from.localeCompare(right.interval.from) || right.interval.through.localeCompare(left.interval.through));
  for (const item of candidates) {
    const { interval } = item;
    // Dots mark the task's scheduled end and do not take up a multi-day lane.
    const point = interval.shape === "dot" ? interval.through : null;
    const start = point ?? interval.from;
    const end = point ?? interval.through;
    let from = start < weekStart ? weekStart : start;
    let through = end > weekEnd ? weekEnd : end;
    // Keep one-day appointments in the visible faded cells. Period bars end at the displayed month.
    if (monthStart && monthEnd && start !== end) {
      if (from < monthStart) from = monthStart;
      if (through > monthEnd) through = monthEnd;
    }
    if (from > through) continue;
    const firstColumn = (Date.parse(from) - startTime) / msPerDay;
    const lastColumn = (Date.parse(through) - startTime) / msPerDay;
    const mask = ((1 << (lastColumn - firstColumn + 1)) - 1) << firstColumn;
    const lane = occupancies.findIndex(occupied => !(occupied & mask));
    if (lane === -1) {
      if (interval.shape === "dot") {
        headerDotsByColumn[firstColumn].push(item);
      } else {
        for (let column = firstColumn; column <= lastColumn; column++) hiddenByColumn[column]++;
      }
      continue;
    }
    occupancies[lane] |= mask;
    const bar = interval.shape === "bar";
    segments.push({
      ...item,
      from, through, firstColumn, lastColumn, lane,
      continuesLeft: bar && start < from,
      continuesRight: bar && end > through,
      deadline: bar && through === interval.dueOn,
    });
  }
  segments.sort((left, right) => left.lane - right.lane || left.firstColumn - right.firstColumn);
  return { segments, hiddenByColumn, headerDotsByColumn };
}
