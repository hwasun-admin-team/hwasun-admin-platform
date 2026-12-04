import { workflowProcedures, workflowStepLimit, type WorkflowStart, type WorkflowDetails, type WorkflowCommand } from "./staff-workflow-model";
import { purchasePhases, purchasePhaseDefinition, purchaseStepKey, type PurchasePhase, type PurchaseIdentifiedStep } from "./staff-workflow-purchase-stages";

export { isPurchaseWorkflow, purchasePhaseForStep, purchasePhases, purchaseStageDefinition, purchaseStepKey, type PurchasePhase, type PurchaseIdentifiedStep } from "./staff-workflow-purchase-stages";

export function missingPurchaseSteps(steps: readonly PurchaseIdentifiedStep[], selected: readonly PurchasePhase[] = purchasePhases.map(plan => plan.phase)) {
  return purchasePhases.filter(plan => selected.includes(plan.phase) && !purchaseStepKey(steps, plan.phase)).map(plan => purchasePhaseDefinition(plan, false));
}

export function usesFreshPurchaseBaseline(plan: WorkflowStart | null): boolean {
  if (!plan) return true;
  if (plan.category !== "general") return false;
  const baseline = workflowProcedures[plan.category].steps;
  return plan.mode === "new" && baseline.length === plan.steps.length && baseline.every((original, i) => {
    const step = plan.steps[i];
    return step.key === original.key && step.title === original.title && step.requirement === original.requirement
      && !step.subtasks?.length && step.estimatedMinutes == null;
  });
}

export function purchasePlanForDraft(plan: WorkflowStart | null, year: number, phases?: readonly PurchasePhase[]): WorkflowStart | null {
  if (!plan || usesFreshPurchaseBaseline(plan)) {
    return { mode: "new", category: "general", year: plan?.year || year, basisVersion: workflowProcedures.general.version,
      sourceCaseId: null, steps: purchasePhases.map(phase => purchasePhaseDefinition(phase, true)) };
  }
  const fromMap = plan.mode === "template" && plan.basisVersion === "map-v1";
  if (!fromMap && (plan.mode === "template" || plan.mode !== "new" && !plan.sourceCaseId)) return null;
  const additions = missingPurchaseSteps(plan.steps, phases);
  if (!additions.length || plan.steps.length + additions.length > workflowStepLimit) return null;
  return { ...plan, mode: plan.mode === "repeat" ? "adapt" : plan.mode, steps: [...plan.steps, ...additions] };
}

type AppendCommand = Extract<WorkflowCommand, { op: "editTimeline" }>;

/** Each add has its own revision and retry receipt. Resume from the authoritative saved timeline after a lost response. */
export async function appendPurchasePhases(
  details: WorkflowDetails,
  selected: readonly PurchasePhase[],
  save: (command: AppendCommand) => Promise<{ revision: number }>,
) {
  const current = details.case;
  const additions = missingPurchaseSteps(current.steps, selected);
  if (current.status !== "open" || (!details.canEdit && !details.canManage)) throw new Error("편집할 수 있는 진행 중 업무를 선택해 주세요.");
  if (current.steps.length + additions.length > workflowStepLimit) throw new Error("타임라인에 남은 단계 수를 확인해 주세요.");
  let revision = current.revision;
  const previousKeys = new Set(details.history.map(item => item.stepKey));
  for (const step of additions) {
    let key = step.key;
    for (let generation = 2; previousKeys.has(key); generation++) key = step.key + "-r" + generation;
    const result = await save({ op: "editTimeline", action: "add", id: current.id, expectedRevision: revision,
      stepKey: key, title: step.title, estimatedMinutes: null, subtasks: step.subtasks ?? [] });
    revision = result.revision;
  }
  return additions.length;
}
