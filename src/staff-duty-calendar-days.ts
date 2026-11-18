import { dutyDateAdd, type DutyOccurrence } from "./staff-duty-progress";

export type DutyWorkdayRun = { start: string; end: string; count: number };

/** First visible calendar column. Recurrence and completion use their own week keys. */
export function calendarWeekStart(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return dutyDateAdd(date, -weekday);
}

/** A weekend may be skipped up to the next Monday. Any missing weekday breaks the run. */
function nextWeekday(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 5) return dutyDateAdd(date, 3);
  if (weekday === 6) return dutyDateAdd(date, 2);
  return dutyDateAdd(date, 1);
}

/** Index only scheduled dates. Separate occurrences of the same task can share a visual run. */
export function indexDutyWorkdayRuns(occurrences: readonly Pick<DutyOccurrence, "taskId" | "workDates">[]): Map<string, Map<string, DutyWorkdayRun>> {
  const taskDates = new Map<string, Set<string>>();
  for (const { taskId, workDates } of occurrences) {
    if (!workDates.length) continue;
    const dates = taskDates.get(taskId) ?? new Set<string>();
    for (const date of workDates) dates.add(date);
    taskDates.set(taskId, dates);
  }

  const result = new Map<string, Map<string, DutyWorkdayRun>>();
  for (const [taskId, dates] of taskDates) {
    const byDate = new Map<string, DutyWorkdayRun>();
    let run: DutyWorkdayRun | undefined;
    for (const date of [...dates].sort()) {
      if (!run || date > nextWeekday(run.end)) run = { start: date, end: date, count: 0 };
      run.end = date;
      run.count++;
      byDate.set(date, run);
    }
    result.set(taskId, byDate);
  }
  return result;
}
