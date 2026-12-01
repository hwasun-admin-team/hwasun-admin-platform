import type { SharedDutyTemplate } from "./shared-staff-duty";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowCaseSummary, WorkflowDetails, WorkflowStepDefinition } from "./staff-workflow-model";
import { workflowCaseSection, workflowCategoryForTitle, workflowProcedures, workflowSectionKey } from "./staff-workflow-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { dutyCalendarInterval } from "./shared-duty-calendar-layout";
import { seoulToday } from "./directory-presentation";

type Usage = { recentCount: number; lastUsedOn: string | null };
export type CalendarQuickTask = Usage & { id: string; title: string; category: string; shape: "bar" | "dot" };
export type CalendarQuickCategory = Usage & { key: string; category: string; tasks: CalendarQuickTask[] };

/** Rank actual assignments from the 90 Seoul dates ending today, using only the caller's visible list. */
export function calendarQuickCategories(templates: readonly SharedDutyTemplate[], visibleTasks: readonly SharedDuty[],
  categoryByDuty: ReadonlyMap<string, string> | undefined, today: string): CalendarQuickCategory[] {
  const cutoff = dutyDateAdd(today, -89);
  const sections = new Map<string, CalendarQuickCategory>();
  const entries = new Map<string, CalendarQuickTask>();
  const lastAssignment = new Map<Usage, number>();
  function quickTask(id: string, title: string, category: string, shape: CalendarQuickTask["shape"]) {
    const key = workflowSectionKey(category);
    let section = sections.get(key);
    if (!section) {
      section = { key, category, tasks: [], recentCount: 0, lastUsedOn: null };
      sections.set(key, section);
    }
    const pattern = JSON.stringify([key, workflowSectionKey(title), shape]);
    let task = entries.get(pattern);
    if (!task) {
      task = { id, title, category: section.category, shape, recentCount: 0, lastUsedOn: null };
      entries.set(pattern, task);
      section.tasks.push(task);
    }
    return { section, task };
  }
  for (const template of templates) {
    quickTask("board:" + template.id, template.title, template.structure.section, template.recurring ? "dot" : "bar");
  }
  const earliest = Date.parse(cutoff + "T00:00:00+09:00");
  const until = Date.parse(dutyDateAdd(today, 1) + "T00:00:00+09:00");
  const recent = visibleTasks.map(task => ({ task, time: Date.parse(task.assignedAt) }))
    .filter(({ time }) => time >= earliest && time < until)
    .sort((a, b) => b.time - a.time || a.task.id.localeCompare(b.task.id));
  const seen = new Set<string>();
  for (const { task: previous, time } of recent) {
    if (seen.has(previous.id)) continue;
    seen.add(previous.id);
    const sectionName = categoryByDuty?.get(previous.id) || previous.structure?.section ||
      workflowProcedures[workflowCategoryForTitle(previous.title)].section;
    // An undated example is offered as a single-day registration on the calendar.
    const dueOn = previous.dueOn ?? previous.calendar?.startOn ?? today;
    const shape = dutyCalendarInterval({ dueOn, calendar: previous.calendar })!.shape;
    const { section, task } = quickTask("task:" + previous.id, previous.title, sectionName, shape);
    for (const item of [section, task]) {
      item.recentCount++;
      if (!lastAssignment.has(item)) {
        lastAssignment.set(item, time);
        item.lastUsedOn = seoulToday(new Date(time));
      }
    }
  }
  const compareUsage = (a: Usage, b: Usage) => b.recentCount - a.recentCount ||
    (lastAssignment.get(b) ?? 0) - (lastAssignment.get(a) ?? 0);
  for (const section of sections.values()) {
    section.tasks.sort((a, b) => compareUsage(a, b) || a.title.localeCompare(b.title, "ko") || a.id.localeCompare(b.id));
  }
  return [...sections.values()].sort((a, b) => compareUsage(a, b) || a.category.localeCompare(b.category, "ko"));
}

function sameProcedure(current: WorkflowCaseSummary, prior: WorkflowCaseSummary) {
  if (current.id === prior.id || prior.status !== "closed" || current.category !== prior.category ||
      workflowSectionKey(workflowCaseSection(current)) !== workflowSectionKey(workflowCaseSection(prior))) return false;
  return current.templateId || prior.templateId ? current.templateId === prior.templateId : current.basisVersion === prior.basisVersion;
}

/** Return only eligible summaries before the caller requests scoped case and file metadata. */
export function calendarEvidenceCases(current: WorkflowCaseSummary, visibleCases: readonly WorkflowCaseSummary[]) {
  return visibleCases.filter(prior => sameProcedure(current, prior)).sort((a, b) =>
    (Date.parse(b.completedAt ?? "") || 0) - (Date.parse(a.completedAt ?? "") || 0) || b.year - a.year || a.id.localeCompare(b.id));
}

type EvidenceFile = Pick<StaffWorkflowFile, "id" | "caseId" | "kind" | "stepKey" | "mime">;
export type CalendarEvidenceSample = { details: WorkflowDetails; files: readonly EvidenceFile[] };
const formats = new Map([
  ["application/pdf", "PDF 문서"], ["text/csv", "CSV 표"], ["text/plain", "텍스트 문서"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "엑셀 표"],
  ["image/jpeg", "사진·이미지"], ["image/png", "사진·이미지"], ["image/webp", "사진·이미지"],
]);

/** Summarize observed document formats by distinct closed case; never return filenames or file contents. */
export function calendarStageEvidence(current: WorkflowCaseSummary, step: Pick<WorkflowStepDefinition, "key" | "title">,
  history: readonly CalendarEvidenceSample[]): { label: string; caseCount: number }[] {
  const byFormat = new Map<string, Set<string>>();
  for (const { details, files } of history) {
    const prior = details.case;
    if (!sameProcedure(current, prior) || !prior.steps.some(stage => stage.key === step.key && stage.status === "done" &&
      workflowSectionKey(stage.title) === workflowSectionKey(step.title))) continue;
    for (const file of files) {
      if (file.caseId !== prior.id || file.kind !== "material" || file.stepKey !== step.key) continue;
      const label = formats.get(file.mime);
      if (!label) continue;
      const cases = byFormat.get(label);
      if (cases) cases.add(prior.id);
      else byFormat.set(label, new Set([prior.id]));
    }
  }
  return [...byFormat].map(([label, cases]) => ({ label, caseCount: cases.size }))
    .sort((a, b) => b.caseCount - a.caseCount || a.label.localeCompare(b.label, "ko"));
}
