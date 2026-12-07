import { workflowMaterialFormat } from "./shared-duty-calendar-suggestions";
import { staffWorkflowOriginalKey, type StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { workflowStepTitleLimit, type WorkflowDotSettings, type WorkflowStageSubtask, type WorkflowStep } from "./staff-workflow-model";

export type ReusableDotChoice = WorkflowDotSettings & {
  key: string;
  title: string;
  important: boolean;
  evidenceHint?: string;
  linkedCount: number;
  files: StaffWorkflowFile[];
};

export function submissionFormats(files: readonly StaffWorkflowFile[]) {
  return [...new Set(files.map(file => workflowMaterialFormat(file.mime)).filter(Boolean))].join(", ");
}

export function distinctMaterials(files: readonly StaffWorkflowFile[]) {
  return [...new Map(files.map(file => [staffWorkflowOriginalKey(file), file])).values()];
}

/** Sources are the scoped get/list/flow results for the case explicitly selected by the worker. */
export function stageDotChoices(caseId: string, step: WorkflowStep, materials: readonly StaffWorkflowFile[], links: readonly WorkflowFlowLink[]) {
  const choices: ReusableDotChoice[] = (step.subtasks ?? []).map(dot => ({
    color: dot.color, recurrence: dot.recurrence, key: dot.key, title: dot.title, important: dot.important, evidenceHint: dot.evidenceHint, linkedCount: 0,
    files: materials.filter(file => file.kind === "material" && file.caseId === caseId && file.stepKey === step.key && file.dotKey === dot.key),
  }));
  const linked = new Map<string, ReusableDotChoice>();
  for (const link of links) {
    if (link.caseId !== caseId || link.stepKey !== step.key) continue;
    // Several dates can record the same recurring DOT. A new plan needs one definition.
    const key = "linked:" + link.dutyId + ":" + (link.childIndex ?? "");
    const choice = linked.get(key) ?? { key, title: link.title, important: false, linkedCount: 0, files: [] };
    choice.linkedCount++;
    choice.files = distinctMaterials([...choice.files, ...link.files.filter(file => file.kind === "material" && file.caseId === link.sourceCaseId)]);
    linked.set(key, choice);
  }
  for (const choice of linked.values()) {
    choice.evidenceHint = submissionFormats(choice.files) || undefined;
    choices.push(choice);
  }
  return choices;
}

export function planFromChoice(choice: ReusableDotChoice, evidenceHint = choice.evidenceHint): WorkflowStageSubtask {
  return {
    key: crypto.randomUUID(), title: [...choice.title].slice(0, workflowStepTitleLimit).join(""), important: choice.important, done: false,
    ...(choice.color && { color: choice.color }), ...(choice.recurrence && { recurrence: choice.recurrence }),
    ...(evidenceHint ? { evidenceHint } : {}),
  };
}
