import type { StageHelpRequest } from "./staff-workflow-stage-help-api";

export type HelpDraft = { note?: string; material?: string; dotKey?: string };
export const stageHelpCompose = "workflow-stage-help-compose";
export function composeStageHelp(caseId: string, stepKey: string, draft: HelpDraft) {
  window.dispatchEvent(new CustomEvent(stageHelpCompose, { detail: {caseId, stepKey, ...draft} }));
}

export const stageHelpChanged = "workflow-stage-help-changed";
export const stageHelpLabel = { requested: "답변 대기", answered: "답변 도착", resolved: "확인 완료" } as const;
export const stageHelpHref = (id: string) => "?view=common-staff-duties&stageHelp=" + encodeURIComponent(id);

export function stageHelpCaseHref(row: StageHelpRequest) {
  const params = new URLSearchParams({ view: "common-staff-duties", dutyCase: row.caseId, dutyStep: row.stepKey });
  if (row.dotKey) params.set("dutyDot", row.dotKey);
  return "?" + params;
}

export function stageHelpTargetLabel(row: StageHelpRequest) {
  if (!row.dotTitle) return "단계 전체";
  if (!row.requestedDotPosition) return "점 업무 · " + row.dotTitle;
  const stage = row.requestedStepTitle && row.requestedStepTitle !== row.stepTitle ? row.requestedStepTitle + " " : "";
  return `점 업무 · ${row.dotTitle} (요청 당시 ${stage}${row.requestedDotPosition}번)`;
}
