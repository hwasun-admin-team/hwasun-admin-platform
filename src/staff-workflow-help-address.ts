export const stageHelpChanged = "workflow-stage-help-changed";
export const stageHelpLabel = { requested: "답변 대기", answered: "답변 도착", resolved: "확인 완료" } as const;
export const stageHelpHref = (id: string) => "?view=common-staff-duties&stageHelp=" + encodeURIComponent(id);
