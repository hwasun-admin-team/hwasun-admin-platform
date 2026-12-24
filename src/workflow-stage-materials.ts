import { staffWorkflowOriginalKey, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { materialHint } from "./duty-material-reminder";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import type { WorkflowStep } from "./staff-workflow-model";

type MaterialSource = { key: string; title: string; label: string; hint?: string };
export type StageMaterial = { file: StaffWorkflowFile; sources: (MaterialSource & { file: StaffWorkflowFile })[] };

export function stageMaterialSources(caseId: string, step: WorkflowStep, files: readonly StaffWorkflowFile[], links: readonly WorkflowFlowLink[]) {
  const entries: { file: StaffWorkflowFile; source: MaterialSource }[] = [];
  for (const file of files) {
    if (file.caseId !== caseId || file.stepKey !== step.key) continue;
    const dot = step.subtasks?.find(item => item.key === file.dotKey);
    const title = dot?.title ?? (file.dotKey ? "이전 점 업무" : "단계 자료");
    entries.push({ file, source: file.dotKey
      ? { key: "dot:" + file.dotKey, title, label: "점 업무 · " + title, hint: materialHint(dot?.evidenceHint) || undefined }
      : { key: "stage", title, label: "단계 공통 자료" } });
  }
  for (const link of links) {
    if (link.caseId !== caseId || link.stepKey !== step.key || !link.sourceCaseId) continue;
    for (const file of link.files) {
      if (file.caseId === link.sourceCaseId && file.kind === "material") {
        entries.push({ file, source: { key: "link:" + link.id, title: link.title, label: "연결 업무 · " + link.title } });
      }
    }
  }
  return entries;
}

export function stageMaterials(caseId: string, step: WorkflowStep, files: readonly StaffWorkflowFile[], links: readonly WorkflowFlowLink[]) {
  const grouped = new Map<string, StageMaterial>();
  for (const { file, source } of stageMaterialSources(caseId, step, files, links)) {
    if (file.kind !== "material") continue;
    const key = staffWorkflowOriginalKey(file);
    const existing = grouped.get(key);
    if (!existing) grouped.set(key, { file, sources: [{ ...source, file }] });
    else if (!existing.sources.some(item => item.key === source.key)) existing.sources.push({ ...source, file });
  }
  return [...grouped.values()];
}
