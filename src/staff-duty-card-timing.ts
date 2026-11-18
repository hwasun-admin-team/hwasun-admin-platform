import { effectiveDutyDateOverrides, type DutyTask } from "./staff-duty-model";
import type { DutyOccurrence } from "./staff-duty-progress";

export type DutyCardTiming = { startDate: string | null; dueDate: string };
export type DutyCardTimings = {
  get(taskId: string, itemId?: string | null): DutyCardTiming | undefined;
};

/** Use the execution unit's actual dates, including inherited or individually placed workdays. */
export function dutyCycleTiming(task: DutyTask, itemId: string | null, workDates: readonly string[], dueDate: string | null): DutyCardTiming | undefined {
  if (!dueDate) return;
  const item = itemId === null ? undefined : task.checklist.find(child => child.id === itemId);
  if (itemId !== null && !item) return;
  const schedule = item?.schedule ?? task.schedule;
  if (schedule.kind === "none" && schedule.dueDate && dueDate <= schedule.dueDate) {
    // The deadline marker does not establish a start. Earlier supplemental days
    // belong to that deadline; days after it are shown at their own cycle dates.
    const deadline = schedule.dueDate;
    let startDate: string | null = null;
    for (const date of effectiveDutyDateOverrides(task, item).extra) {
      if (date < deadline && (startDate === null || date < startDate)) startDate = date;
    }
    return { startDate, dueDate: deadline };
  }
  // Occurrence workdays are sorted by the schedule engine.
  return { startDate: workDates[0] ?? null, dueDate };
}

type RankedTiming = DutyCardTiming & { priority: number };
function cardPriority(timing: DutyCardTiming, done: boolean, reference: string): number {
  if (timing.dueDate < reference) return 3;
  if ((timing.startDate ?? timing.dueDate) <= reference) return done ? 2 : 0;
  return done ? 4 : 1;
}

function takesPrecedence(candidate: RankedTiming, current: RankedTiming, reference: string): boolean {
  if (candidate.priority !== current.priority) return candidate.priority < current.priority;
  if (candidate.dueDate < reference) return candidate.dueDate > current.dueDate;
  const start = candidate.startDate ?? candidate.dueDate;
  const currentStart = current.startDate ?? current.dueDate;
  if (start > reference && start !== currentStart) return start < currentStart;
  return candidate.dueDate < current.dueDate;
}

/** Choose the active unfinished cycle, then the nearest upcoming unfinished cycle.
 * A finished active cycle or the latest past cycle can still supply historical dates.
 * The caller reuses the plan-year occurrences already expanded for the calendar.
 */
export function indexDutyCardTimings(occurrences: readonly DutyOccurrence[], referenceDate: string, tasks: readonly DutyTask[]): DutyCardTimings {
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const byTask = new Map<string, Map<string | null, RankedTiming>>();
  for (const occurrence of occurrences) {
    const task = taskById.get(occurrence.taskId);
    if (!task) continue;
    const timings = byTask.get(task.id) ?? new Map<string | null, RankedTiming>();
    byTask.set(task.id, timings);
    const remember = (itemId: string | null, unit: Pick<DutyOccurrence, "workDates" | "dueDate" | "done">) => {
      const timing = dutyCycleTiming(task, itemId, unit.workDates, unit.dueDate);
      if (!timing) return;
      const candidate = { ...timing, priority: cardPriority(timing, unit.done, referenceDate) };
      const current = timings.get(itemId);
      if (!current || takesPrecedence(candidate, current, referenceDate)) timings.set(itemId, candidate);
    };
    remember(null, occurrence);
    for (const item of occurrence.checklist) remember(item.id, item);
  }

  return {
    get(taskId, itemId = null) {
      const timing = byTask.get(taskId)?.get(itemId);
      if (timing) return { startDate: timing.startDate, dueDate: timing.dueDate };
      // A stored single deadline may fall outside the rendered plan year.
      const task = taskById.get(taskId);
      if (!task) return;
      const item = itemId === null ? undefined : task.checklist.find(child => child.id === itemId);
      const schedule = item?.schedule ?? task.schedule;
      if (schedule.kind === "none" && schedule.dueDate) return dutyCycleTiming(task, itemId, [], schedule.dueDate);
    },
  };
}
