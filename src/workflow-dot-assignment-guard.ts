import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";

// Only use a detail or case snapshot. The compact list omits submitted files.
export function dotAssignmentHold(plan?: WorkflowDotPlan | null): string {
  if (!plan) return "";
  const submitted = !!plan.response.trim() || plan.files.some(f => !plan.assigneeId || f.isResponseOriginal !== false);
  if (plan.done && submitted) return "배정을 바꾸거나 취소하려면 완료를 취소하고 제출자가 수행 내용과 파일을 회수해야 합니다.";
  if (plan.done) return "배정을 바꾸거나 취소하려면 먼저 완료를 취소하세요.";
  if (submitted) return "제출자가 수행 내용과 파일을 회수한 뒤 배정을 바꾸거나 취소할 수 있습니다.";
  return "";
}

export function dotCancelQuestion(plan: WorkflowDotPlan): string {
  return plan.occurrenceOn
    ? plan.occurrenceOn + " 하루의 협조 배정만 취소할까요? 원본 점 업무와 다른 날짜의 배정·완료 기록은 유지됩니다."
    : "협조 배정만 취소할까요? 원본 점 업무와 일정은 유지됩니다.";
}
