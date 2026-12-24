import { useEffect, useState } from "react";
import { isDutyAssignedTo } from "./shared-duty-assignees";
import { calendarCooperation, calendarPersonalDone } from "./shared-duty-calendar-signals";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { WorkflowMapStage, WorkflowMapCase, WorkflowMapLink } from "./staff-workflow-map";
import { workflowOccurrenceDotCompletion } from "./staff-workflow-progress";

type Entry = { task: SharedDuty; done: boolean; childIndex?: number; plan?: WorkflowDotPlan };

// The rail is personal even when the calendar also shows colleagues' work.
// A request for materials has no deadline of its own. Never borrow the parent's.
export function owesCalendarWork({ task, done, childIndex, plan }: Entry, actorId: string) {
  if (done || task.completedAt) return false;
  if (plan) {
    if (plan.done || !plan.canWork || (plan.assigneeId ?? plan.requesterId) !== actorId) return false;
    const request = calendarCooperation(plan, actorId);
    return !!(request ? request.dueOn : plan.dueOn);
  }
  // A visible team item can be read-only. An independently assigned DOT above
  // has its own work permission and does not inherit the parent's visibility.
  if (calendarPersonalDone(task, childIndex) || task.assignmentRole === "viewer" || !isDutyAssignedTo(task, actorId)) return false;
  const children = task.structure?.checklist;
  if (childIndex !== undefined || !children?.length) return true;
  const completed = new Set(task.completedSubtasks?.map(item => item.index));
  return !children.every((_, index) => completed.has(index));
}

type StageProgress = Pick<WorkflowMapStage, "key" | "status"> & {
  dots: Pick<WorkflowMapStage["dots"][number], "key" | "done">[];
};
export type CalendarProgress = {
  cases: (Pick<WorkflowMapCase, "id" | "status" | "workCompletedAt"> & { stages: StageProgress[] })[];
  links: Pick<WorkflowMapLink, "caseId" | "stepKey" | "occurrenceOn" | "completedAt">[];
};
type Progress = {
  closed: boolean;
  excluded: Set<string>;
  stages: StageProgress[];
  links: { occurrenceOn: string | null; done: boolean }[];
};

// Use the complete authorized stage list. Calendar DOTs alone are a subset:
// an unscheduled, unfinished DOT must prevent an "all done" result.
export function overdueProgressIndex(snapshot: CalendarProgress) {
  const index = new Map<string, Progress>();
  for (const work of snapshot.cases) {
    const excluded = new Set(work.stages.filter(stage => stage.status === "skipped" || stage.status === "not_applicable")
      .map(stage => stage.key));
    index.set(work.id, {
      closed: work.status === "closed" || !!work.workCompletedAt,
      excluded,
      stages: work.stages.filter(stage => !excluded.has(stage.key)),
      links: [],
    });
  }
  for (const link of snapshot.links) {
    const work = index.get(link.caseId);
    if (work?.stages.some(stage => stage.key === link.stepKey)) {
      work.links.push({ occurrenceOn: link.occurrenceOn, done: !!link.completedAt });
    }
  }
  return index;
}

export function overdueWorkFinished(index: ReadonlyMap<string, Progress>, caseId: string, occurrence: string | null,
  plans: Parameters<typeof workflowOccurrenceDotCompletion>[2], stepKey?: string) {
  const work = index.get(caseId);
  if (!work) return false;
  if (work.closed || (stepKey && work.excluded.has(stepKey))) return true;
  const { stages } = work;
  if (stages.length && stages.every(stage => stage.status === "done")) return true;
  const completed = occurrence ? workflowOccurrenceDotCompletion(caseId, occurrence, plans) : undefined;
  let dots = 0;
  for (const stage of stages) {
    for (const dot of stage.dots) {
      if (!(completed ? completed(stage, dot) : dot.done)) return false;
      dots++;
    }
  }
  for (const link of work.links) {
    if (occurrence && link.occurrenceOn && link.occurrenceOn !== occurrence) continue;
    if (!link.done) return false;
    dots++;
  }
  return dots > 0;
}

// A completed occurrence belongs to one day, never to every copy of a series.
// Check the full stage list, including unscheduled DOTs and linked work.
export function completedCalendarOccurrences(index: ReadonlyMap<string, Progress> | null | undefined,
  plans: Parameters<typeof workflowOccurrenceDotCompletion>[2]) {
  const result = new Map<string, Set<string>>();
  if (!index) return result;
  const cases = new Map<string, Map<string, Set<string>>>();
  for (const plan of plans) {
    if (!plan.done || !plan.occurrenceOn) continue;
    const days = cases.get(plan.caseId) ?? new Map<string, Set<string>>();
    const dots = days.get(plan.occurrenceOn) ?? new Set<string>();
    dots.add(JSON.stringify([plan.stepKey, plan.dotKey]));
    days.set(plan.occurrenceOn, dots);
    cases.set(plan.caseId, days);
  }
  for (const [caseId, days] of cases) {
    const work = index.get(caseId);
    if (!work?.stages.some(stage => stage.dots.length)) continue;
    const completed = new Set<string>();
    for (const [day, dots] of days) {
      if (!work.stages.every(stage => stage.dots.length
        ? stage.dots.every(dot => dots.has(JSON.stringify([stage.key, dot.key])))
        : stage.status === "done")) continue;
      if (work.links.some(link => (!link.occurrenceOn || link.occurrenceOn === day) && !link.done)) continue;
      completed.add(day);
    }
    if (completed.size) result.set(caseId, completed);
  }
  return result;
}

export type LoadOverdueProgress = () => Promise<CalendarProgress>;
type Result = { load: LoadOverdueProgress; revision: number; index: ReturnType<typeof overdueProgressIndex> | null };

// One metadata read per revision when there is a relevant workflow. Never load
// evidence, notes, or history per row. A failed read is not proof of completion.
export function useOverdueProgress(load: LoadOverdueProgress | undefined, revision: number) {
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!load) return;
    let active = true;
    void load().then(overdueProgressIndex).catch(() => null).then(index => {
      if (active) setResult({ load, revision, index });
    });
    return () => { active = false; };
  }, [load, revision]);
  return result && result.load === load && result.revision === revision ? result.index : undefined;
}
