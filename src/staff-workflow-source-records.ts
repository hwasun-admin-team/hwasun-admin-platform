import { dutyDatePlan, dutyCalendarInterval, dutyCalendarOccurrences, dutyChecklistShape } from "./shared-duty-calendar-layout";
import { seoulToday } from "./directory-presentation";
import type { SharedDuty } from "./shared-staff-duty-api";

export type WorkflowSourceRecord = {
  task: SharedDuty; childIndex: number | null; occurrenceOn: string | null; title: string; done: boolean; wholeCase?: true;
};

export const workflowSourceBase = (id: string, childIndex: number | null) => id + "/" + (childIndex ?? "");
export function workflowSourceKey(record: WorkflowSourceRecord) {
  return workflowSourceBase(record.task.id, record.childIndex) + "/" + (record.wholeCase ? "whole" : record.occurrenceOn ?? "");
}

export function workflowDateChecked(task: SharedDuty | undefined, index: number | null, day: string | null) {
  return !!day && (index === null ? !!task?.completedOccurrences?.[day] : !!task?.occurrenceChecks?.[day]?.[index]);
}

export function isWorkflowCalendarBand(task: SharedDuty, childIndex?: number) {
  const shape = dutyCalendarInterval(task, childIndex)?.shape ?? dutyChecklistShape(task, childIndex)
    ?? (task.calendar?.importance === "low" ? "dot" : "bar");
  return shape === "bar";
}

/** Calendar occurrences a user can actually select, including explicit placements and recurring dates. */
export function workflowSourceRecords(tasks: readonly SharedDuty[], targetDutyId: string, date: string,
  shapes: "dot" | "all", caseIds?: ReadonlySet<string>,
  recordedDates?: ReadonlyMap<string, readonly string[]>): WorkflowSourceRecord[] {
  const records = new Map<string, WorkflowSourceRecord>();
  for (const task of tasks) {
    if (task.id === targetDutyId) continue;
    const hasWhole = shapes === "all" && caseIds && (caseIds.has(task.id) || isWorkflowCalendarBand(task));
    if (hasWhole) {
      const record: WorkflowSourceRecord = { task, childIndex: null, occurrenceOn: null, title: task.title,
        done: !!task.completedAt, wholeCase: true };
      records.set(workflowSourceKey(record), record);
    }
    const children = task.structure?.checklist ?? [];
    const indices: (number | undefined)[] = [undefined, ...children.map((_, index) => index)];
    for (const child of indices) {
      const interval = dutyCalendarInterval(task, child);
      const completed = task.completedSubtasks?.find(item => item.index === child)?.completedAt ?? task.completedAt;
      const recurring = dutyDatePlan(task, child).recurring;
      const completedOn = completed ? seoulToday(new Date(completed)) : null;
      const title = child === undefined ? task.title : children[child].title;
      const explicitOnly = child === undefined && children.some(item => !item.schedule && item.childKind !== "dot");
      function add(occurrenceOn: string | null) {
        const record = { task, childIndex: child ?? null, occurrenceOn, title,
          done: workflowDateChecked(task, child ?? null, occurrenceOn) ||
            (!!completed && (!recurring || !occurrenceOn || completedOn === occurrenceOn)) };
        records.set(workflowSourceKey(record), record);
      }
      const dates = date ? [date] : [...new Set([
        ...(interval ? [interval.through] : []),
        ...(recordedDates?.get(workflowSourceBase(task.id, child ?? null)) ?? []),
        ...(task.datePresence ?? []).filter(item => item.visible && (item.childIndex ?? undefined) === child).map(item => item.date),
      ])];
      for (const day of dates) {
        const occurrences = dutyCalendarOccurrences(task, child, { start: day, end: day }, completedOn, explicitOnly);
        for (const item of occurrences) {
          if (item.shape === "dot" && item.through === day) add(day);
          if (shapes === "all" && item.shape === "bar" && item.from <= day && day <= item.through)
            add(item.occurrenceOn ?? interval?.through ?? day);
        }
      }
      // The parent of an inherited checklist is a real work record even when its dates
      // are represented by the child rows. Offer the full record separately from its children.
      if (!date && !(hasWhole && child === undefined) && (shapes === "all" && (!interval || explicitOnly) ||
          !interval && !explicitOnly && !isWorkflowCalendarBand(task, child)))
        add(interval?.through ?? null);
    }
  }
  return [...records.values()].sort((a, b) => (b.occurrenceOn ?? "").localeCompare(a.occurrenceOn ?? "") ||
    a.title.localeCompare(b.title, "ko"));
}
