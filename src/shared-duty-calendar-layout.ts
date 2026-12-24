import { repeatWeekdays } from "./shared-duty-repeat-rule";
import type { SharedDuty, SharedDutyDatePlan } from "./shared-staff-duty-api";
import { dutyDateAdd, isDutyScheduledDate } from "./staff-duty-progress";
import type { DutySchedule } from "./staff-duty-progress-types";
import { dutyBandPalette, dutyDefaultColor, resolveDutyCalendarColor } from "./shared-duty-calendar-colors";

type Importance = "normal" | "high" | "low";
export type CalendarInterval = {
  from: string;
  through: string;
  dueOn: string | null;
  importance: Importance;
  color: string | null;
  shape: "bar" | "dot";
  shared?: boolean;
  dotPriority?: number;
  overdue?: boolean;
  occurrenceOn?: string;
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
const columnMask = (first: number, last: number) => ((1 << (last - first + 1)) - 1) << first;

type CalendarTask = Pick<SharedDuty, "dueOn" | "calendar"> & Partial<Pick<SharedDuty, "structure" | "id" | "visibility" | "datePresence" | "linkedDotColors">>;

export function dutyDatePlan(task: CalendarTask, childIndex?: number): SharedDutyDatePlan {
  const child = childIndex === undefined ? undefined : task.structure?.checklist[childIndex];
  if (child?.childKind === "dot" && !child.schedule) return { startOn: null, dueOn: null, recurring: false };
  return child?.schedule ?? {
    startOn: task.calendar?.startOn ?? null,
    dueOn: task.dueOn,
    recurring: task.calendar?.recurring ?? false,
    ...(task.calendar?.repeat ? { repeat: task.calendar.repeat } : {}),
    ...(task.calendar?.repeatRule ? { repeatRule: task.calendar.repeatRule } : {}),
  };
}

export function calendarOccurrenceDates(plan: SharedDutyDatePlan, occurrence?: Pick<CalendarInterval, "occurrenceOn" | "dueOn">): SharedDutyDatePlan {
  if (!occurrence?.occurrenceOn) return plan;
  // A manually placed date has no deadline. A scheduled repeat carries its own deadline.
  return { ...plan, startOn: occurrence.dueOn ? null : occurrence.occurrenceOn, dueOn: occurrence.dueOn };
}

/** Resolve the visible occurrence only. Editing still targets the saved plan. */
export function calendarDetailDates(task: CalendarTask, childIndex: number | undefined, day?: string, completedOn?: string) {
  const plan = dutyDatePlan(task, childIndex);
  if (!day || (!plan.repeat && !task.datePresence?.length)) return plan;
  const explicitOnly = childIndex === undefined && !!task.structure?.checklist.some(child => !child.schedule && child.childKind !== "dot");
  const occurrence = dutyCalendarOccurrences(task, childIndex, { start: day, end: day }, completedOn, explicitOnly)
    .find(item => item.occurrenceOn === day);
  return calendarOccurrenceDates(plan, occurrence);
}

/** Changing the priority must never turn a DOT into a band or detach a stage. */
export function dutyPriority(calendar?: {priority?: Importance; importance: Importance} | null): Importance {
  return calendar?.priority ?? calendar?.importance ?? "normal";
}
export function calendarWithShape<T extends {priority?: Importance; importance: Importance}>(calendar: T, shape: "dot" | "bar"): Omit<T,"priority"|"importance"> & {priority:Importance; importance:"high"|"low"} {
  return { ...calendar, priority: dutyPriority(calendar), importance: shape === "bar" ? "high" as const : "low" as const };
}

export function compareDotPriority(left: CalendarInterval, right: CalendarInterval) {
  return (left.dotPriority ?? 3) - (right.dotPriority ?? 3) || Number(!!right.overdue) - Number(!!left.overdue);
}

export function dutyChecklistShape(task: CalendarTask, index: number | undefined): CalendarInterval["shape"] | undefined {
  const kind = index === undefined ? undefined : task.structure?.checklist[index]?.childKind;
  return kind === "band" ? "bar" : kind;
}

export function dutyCalendarInterval(task: CalendarTask, childIndex?: number): CalendarInterval | null {
  const { dueOn, startOn, recurring } = dutyDatePlan(task, childIndex);
  const from = startOn && (!dueOn || startOn <= dueOn) ? startOn : dueOn;
  if (!from) return null;
  const through = dueOn ?? from;
  const importance = task.calendar?.importance ?? "normal";
  const singleRecurring = from === through && recurring;
  const shared = task.visibility === "team";
  const dot = importance === "low" || !shared && importance === "normal" && singleRecurring;
  return {
    from, through, dueOn, importance, color: resolveDutyCalendarColor(task.calendar, task.id), shared,
    shape: dutyChecklistShape(task,childIndex) ?? (dot ? "dot" : "bar"),
  };
}

/** Project one record across the visible dates. The first item is its saved interval. */
export function dutyCalendarOccurrences(task: CalendarTask, childIndex: number | undefined,
  { start, end }: { start: string; end: string }, completedOn?: string | null, explicitOnly = false): CalendarInterval[] {
  const original = dutyCalendarInterval(task, childIndex);
  const plan = dutyDatePlan(task, childIndex);
  const occurrences: CalendarInterval[] = [];
  if (original && !explicitOnly) {
    if (original.shape === "dot" && original.from !== original.through) {
      occurrences.push({ ...original, through: original.from }, { ...original, from: original.through });
    } else occurrences.push(original);
  }
  if (original && !explicitOnly && plan.recurring && plan.repeat) {
    const anchor = original.through;
    const until = plan.repeatRule?.until;
    const bounds = { startDate: anchor, endDate: until && (!completedOn || until < completedOn) ? until : completedOn ?? null };
    const anchorDate = new Date(anchor + "T00:00:00Z");
    const rule: DutySchedule = plan.repeat === "daily" ? { ...bounds, kind: "daily", weekdaysOnly: false }
      : plan.repeat === "weekly" ? { ...bounds, kind: "weekly", weekdays: repeatWeekdays(anchor, plan.repeatRule) }
        : { ...bounds, kind: "monthly", days: [anchorDate.getUTCDate()] };
    const shape = dutyChecklistShape(task,childIndex) ?? (original.importance === "low" || !original.shared && original.importance === "normal" ? "dot" : "bar");
    const lastDate = bounds.endDate && bounds.endDate < end ? bounds.endDate : end;
    for (let day = anchor < start ? start : dutyDateAdd(anchor, 1); day <= lastDate; day = dutyDateAdd(day, 1)) {
      if (!isDutyScheduledDate(rule, day)) continue;
      occurrences.push({ ...original, from: day, through: day, dueOn: original.dueOn ? day : null, shape, occurrenceOn: day });
    }
  }
  const overrides = task.datePresence?.filter(change => (change.childIndex ?? undefined) === childIndex);
  function applyLinkColors(intervals: CalendarInterval[]) {
    const scope = task.calendar?.bandScope;
    if (childIndex === undefined && scope && scope !== "personal" && task.calendar?.color === dutyBandPalette[scope].color) return intervals;
    const links = task.linkedDotColors?.filter(link => link.childIndex === (childIndex ?? null));
    if (!links?.length) return intervals;
    return intervals.map(interval => {
      if (interval.shape !== "dot") return interval;
      const date = interval.occurrenceOn ?? plan.dueOn ?? plan.startOn;
      const link = links.find(item => item.occurrenceOn === date) ?? links.find(item => !item.occurrenceOn)
        ?? (!plan.recurring && !interval.occurrenceOn ? links[0] : undefined);
      return link ? { ...interval, color: link.color ?? dutyDefaultColor(link.parentId) } : interval;
    });
  }
  if (!overrides?.length) return applyLinkColors(occurrences);
  const excluded = overrides.filter(change => !change.visible).map(change => change.date).sort();
  const placed = occurrences.flatMap(interval => {
    let from = interval.from;
    const pieces: CalendarInterval[] = [];
    for (const date of excluded) {
      if (date < from || date > interval.through) continue;
      // Removing a date can split a ribbon. A DOT endpoint is already one day.
      if (date > from && interval.shape === "bar") pieces.push({ ...interval, from, through: dutyDateAdd(date, -1) });
      from = dutyDateAdd(date, 1);
    }
    if (from <= interval.through) pieces.push({ ...interval, from });
    return pieces;
  });
  for (const { date, visible } of overrides) {
    if (!visible || date < start || date > end || placed.some(interval => date >= interval.from && date <= interval.through)) continue;
    const interval = dutyCalendarInterval({ ...task, structure: undefined, dueOn: date,
      calendar: { importance: "normal", color: null, ...task.calendar, startOn: null, recurring: plan.recurring } });
    if (interval) placed.push({ ...interval, shape: dutyChecklistShape(task,childIndex) ?? interval.shape, from: date, through: date, dueOn: null, occurrenceOn: date });
  }
  return applyLinkColors(placed);
}

export function layoutCalendarWeek<T>(items: readonly Item<T>[], weekStart: string, laneLimit: number, viewMonth?: string, trimWeekendRibbons = false, ribbonRank?: (entry: T) => number) {
  const dates = Array.from({ length: 7 }, (_, column) => dutyDateAdd(weekStart, column));
  const weekEnd = dates[6];
  const startTime = Date.parse(weekStart);
  const monthStart = viewMonth ? viewMonth + "-01" : null;
  const monthEnd = monthStart ? dutyDateAdd(new Date(Date.UTC(
    Number(monthStart.slice(0, 4)),
    Number(monthStart.slice(5, 7)),
    1,
  )).toISOString().slice(0, 10), -1) : null;
  const occupancies = new Uint8Array(laneLimit);
  const hiddenByColumn = new Uint32Array(7);
  const ribbonsByColumn = Array.from({ length: 7 }, (): Item<T>[] => []);
  const dotsByColumn = Array.from({ length: 7 }, (): Item<T>[] => []);
  const segments: Segment<T>[] = [];
  const candidates = items.filter(({ interval }) => interval.from <= weekEnd && interval.through >= weekStart)
    .sort((left, right) => (ribbonRank ? ribbonRank(left.entry) - ribbonRank(right.entry) : 0)
      || Number(right.interval.shared === true) - Number(left.interval.shared === true)
      || Number(left.done) - Number(right.done) || rank[left.interval.importance] - rank[right.interval.importance]
      || left.interval.from.localeCompare(right.interval.from) || right.interval.through.localeCompare(left.interval.through));
  let currentRank: number | undefined;
  for (const item of candidates) {
    const { interval } = item;
    if (interval.shape === "dot") {
      for (const date of new Set([interval.from, interval.through])) {
        if (date < weekStart || date > weekEnd) continue;
        const column = (Date.parse(date) - startTime) / msPerDay;
        dotsByColumn[column].push(item);
      }
      continue;
    }
    const start = interval.from, end = interval.through;
    let from = start < weekStart ? weekStart : start;
    let through = end > weekEnd ? weekEnd : end;
    // Keep one-day appointments in the visible faded cells. Period bars end at the displayed month.
    if (monthStart && monthEnd && start !== end) {
      if (from < monthStart) from = monthStart;
      if (through > monthEnd) through = monthEnd;
    }
    if (trimWeekendRibbons && from < through && from <= dates[5] && through >= dates[1]) {
      if (from === weekStart) from = dates[1];
      if (through === weekEnd) through = dates[5];
    }
    if (from > through) continue;
    const nextRank = ribbonRank?.(item.entry);
    if (currentRank !== undefined && nextRank !== currentRank) {
      // A lower-ranked ribbon must sit below every higher-ranked ribbon it overlaps.
      for (let lane = occupancies.length - 2; lane >= 0; lane--) {
        occupancies[lane] |= occupancies[lane + 1];
      }
    }
    currentRank = nextRank;
    const firstColumn = (Date.parse(from) - startTime) / msPerDay;
    const lastColumn = (Date.parse(through) - startTime) / msPerDay;
    for (let column = firstColumn; column <= lastColumn; column++) ribbonsByColumn[column].push(item);
    const mask = columnMask(firstColumn, lastColumn);
    const wholeLane = occupancies.findIndex(occupied => !(occupied & mask));
    // Prefer an uninterrupted ribbon. At a collision, hide only full days and resume in a free lane.
    let column = firstColumn;
    while (column <= lastColumn) {
      const lane = wholeLane >= 0 ? wholeLane : occupancies.findIndex(occupied => !(occupied & (1 << column)));
      if (lane < 0) {
        hiddenByColumn[column]++;
        column++;
        continue;
      }
      let last = wholeLane >= 0 ? lastColumn : column;
      while (last < lastColumn && !(occupancies[lane] & (1 << (last + 1)))) last++;
      occupancies[lane] |= columnMask(column, last);
      segments.push({
        ...item, from: dates[column], through: dates[last], firstColumn: column, lastColumn: last, lane,
        continuesLeft: start < dates[column],
        continuesRight: end > dates[last],
        deadline: !item.done && dates[last] === interval.dueOn,
      });
      column = last + 1;
    }
  }
  segments.sort((left, right) => left.lane - right.lane || left.firstColumn - right.firstColumn);
  for (const dots of dotsByColumn) dots.sort((a, b) => compareDotPriority(a.interval, b.interval));
  const dotRowsByColumn = dotsByColumn.map((dots, column) => {
    if (!dots.length || hiddenByColumn[column] > 0) return null;
    const dayMask = 1 << column;
    let ribbonCount = 0, belowLastRibbon = 0;
    occupancies.forEach((occupied, lane) => {
      if (occupied & dayMask) {
        ribbonCount++;
        belowLastRibbon = lane + 1;
      }
    });
    return ribbonCount < laneLimit ? { lane: belowLastRibbon, dots } : null;
  });
  const headerDotsByColumn = dotsByColumn.map((dots, column) => dotRowsByColumn[column] ? [] : dots);
  return { segments, ribbonsByColumn, hiddenByColumn, headerDotsByColumn, dotRowsByColumn };
}
