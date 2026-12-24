import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { WorkflowStageSubtask, WorkflowStep } from "./staff-workflow-model";

type ProgressStep = Pick<WorkflowStep, "key" | "status" | "subtasks">;
type OccurrenceDot = Pick<WorkflowDotPlan, "caseId" | "occurrenceOn" | "stepKey" | "dotKey" | "done">;
type DotCompletion = (step: ProgressStep, dot: WorkflowStageSubtask) => boolean;

export function workflowUnitProgress(steps: readonly ProgressStep[], isDone: DotCompletion = (_step, dot) => dot.done) {
  let done = 0;
  let total = 0;
  for (const step of steps) {
    if (step.status === "skipped" || step.status === "not_applicable") continue;
    const dots = step.subtasks ?? [];
    if (!dots.length) {
      total++;
      if (step.status === "done") done++;
      continue;
    }
    total += dots.length;
    done += dots.filter(dot => isDone(step, dot)).length;
  }
  return { done, total };
}

export function workflowOccurrenceDotCompletion(caseId: string, date: string, plans: readonly OccurrenceDot[]):
  (step: Pick<ProgressStep, "key">, dot: Pick<WorkflowStageSubtask, "key">) => boolean {
  const complete = new Set(plans.filter(plan => plan.caseId === caseId && plan.occurrenceOn === date && plan.done)
    .map(plan => JSON.stringify([plan.stepKey, plan.dotKey])));
  return (step, dot) => complete.has(JSON.stringify([step.key, dot.key]));
}

export function workflowOccurrenceStepStatus(step: WorkflowStep, isDone: DotCompletion): WorkflowStep["status"] {
  const dots = step.subtasks ?? [];
  if (!dots.length || step.status === "skipped" || step.status === "not_applicable" ||
      (step.status === "done" && !step.dotAutoCompleted)) return step.status;
  if (dots.every(dot => isDone(step, dot))) return "done";
  return step.dotAutoCompleted ? "pending" : step.status;
}
