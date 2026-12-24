import type { SharedDutyTemplate } from "./shared-staff-duty";
import { boardQuickId, type RailBoardTemplate } from "./shared-duty-board-defaults";
import { defaultSharedDutyCalendar, type SharedDuty } from "./shared-staff-duty-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowCaseSummary, WorkflowDetails, WorkflowStepDefinition } from "./staff-workflow-model";
import { workflowCaseSection, workflowCategoryForTitle, workflowProcedures, workflowSectionKey } from "./staff-workflow-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { dutyCalendarInterval, dutyChecklistShape, dutyDatePlan } from "./shared-duty-calendar-layout";
import { resolveDutyCalendarColor } from "./shared-duty-calendar-colors";
import { seoulToday } from "./directory-presentation";
import { isDutyAssignedTo } from "./shared-duty-assignees";

type Usage = { recentCount: number; lastUsedOn: string | null };
export type CalendarQuickTask = Usage & {
  id: string; title: string; category: string; shape: "bar" | "dot"; color?: string;
  kind?: "existing" | "template";
  parentId?: string; childIndex?: number; parentTitle?: string;
  workType?: "primary" | "secondary" | null;
  canPlace?: boolean;
  assigned?: boolean;
  recurring?: boolean;
  boardKey?: string;
  own?: boolean;
  personal?: boolean;
  favoriteSource?: "mine" | "shared";
  sharedBy?: string;
  placementDays?: string[];
  completed?: boolean;
  activityAt?: string;
  repeat?: "daily" | "weekly" | "monthly";
};
export type CalendarQuickCategory = Usage & { key: string; category: string; tasks: CalendarQuickTask[] };

// One ribbon is one registration, irrespective of its length. Only explicitly added
// dates are additional uses. A repeating rule must not count as 90 separate clicks.
function placementDays(task: SharedDuty, childIndex: number | undefined, shape: CalendarQuickTask["shape"], assignedOn: string, today: string) {
  const { startOn, dueOn } = dutyDatePlan(task, childIndex);
  const overrides = task.datePresence?.filter(row => row.childIndex === (childIndex ?? null)) ?? [];
  const hidden = new Set(overrides.filter(row => !row.visible).map(row => row.date));
  const start = startOn ?? dueOn;
  const end = dueOn ?? startOn;
  const alreadyShown = (day: string) => shape === "dot" ? day === start || day === end :
    !!start && !!end && start <= day && day <= end;
  const extra = new Set(overrides.filter(row => row.visible && row.date <= today && !alreadyShown(row.date)).map(row => row.date));
  // Undated registrations are reusable, but must not double-count their first placement.
  if (!start || !end) return overrides.length ? [...extra] : [assignedOn];
  // A DOT with a range is shown only at the endpoints. A ribbon spans the days in between.
  let last = end;
  while (last > start && hidden.has(last)) last = shape === "dot" ? start : dutyDateAdd(last, -1);
  if (hidden.has(last)) return [...extra];
  const recent = last <= today ? last : start;
  return [recent <= today && recent > assignedOn && !hidden.has(recent) ? recent : assignedOn, ...extra];
}

/** Rank actual assignments from the 90 Seoul dates ending today, using only the caller's visible list. */
export function calendarQuickCategories(templates: readonly (SharedDutyTemplate & Partial<RailBoardTemplate>)[], visibleTasks: readonly SharedDuty[],
  categoryByDuty: ReadonlyMap<string, string> | undefined, today: string,
  canPlace?: (task: SharedDuty, childIndex?: number) => boolean, actorId?: string, actorName?: string): CalendarQuickCategory[] {
  const sections = new Map<string, CalendarQuickCategory>();
  const patternUsage = new Map<string, Usage>();
  const lastAssignment = new Map<Usage, number>();
  const patterns = new Map<CalendarQuickTask, string>();
  const earliest = Date.parse(dutyDateAdd(today, -89) + "T00:00:00+09:00");
  const until = Date.parse(dutyDateAdd(today, 1) + "T00:00:00+09:00");
  function sectionFor(category: string) {
    const key = workflowSectionKey(category);
    let section = sections.get(key);
    if (!section) {
      section = { key, category, tasks: [], recentCount: 0, lastUsedOn: null };
      sections.set(key, section);
    }
    return section;
  }
  function count(usage: Usage, time: number) {
    usage.recentCount++;
    if (time > (lastAssignment.get(usage) ?? 0)) {
      lastAssignment.set(usage, time);
      usage.lastUsedOn = seoulToday(new Date(time));
    }
  }
  function add(entry: Omit<CalendarQuickTask, keyof Usage>) {
    const section = sectionFor(entry.category);
    const task = { ...entry, recentCount: 0, lastUsedOn: null };
    section.tasks.push(task);
    patterns.set(task, JSON.stringify([section.key, workflowSectionKey(task.title), task.shape]));
    return task;
  }
  const templateMap = new Map(templates.map(template => [boardQuickId(template.source ?? { taskId: template.id, itemId: null }), template]));
  const materialized = new Set(visibleTasks.flatMap(task =>
    task.assigneeId === actorId && task.boardSource?.quickPlacement && !task.completedAt ? [boardQuickId(task.boardSource)] : []));
  for (const [key, template] of templateMap) {
    if (materialized.has(key)) continue;
    add({ id: key, boardKey: key, kind: "template", title: template.title, category: template.structure.section,
      parentTitle: template.parentTitle, recurring: !!template.recurring, assigned: template.assigned,
      shape: template.recurring ? "dot" : "bar", workType: template.structure.workType });
  }
  const seen = new Set<string>();
  for (const task of visibleTasks) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    const time = Date.parse(task.assignedAt);
    const recent = time >= earliest && time < until;
    const personal = !!actorId && isDutyAssignedTo(task, actorId);
    if (!personal && !recent && task.completedAt) continue;
    // A manager may see other employees' private work. Visibility alone is not sharing.
    const authored = task.assignedByMe ?? (!actorName || task.assignedByName === actorName);
    const mine = actorId === task.assigneeId && authored;
    const shared = !!actorId && !mine && (personal || task.visibility === "team" || task.sharedByStageHelp);
    const assignedOn = mine && Number.isFinite(time) && time < until ? seoulToday(new Date(time)) : undefined;
    const parentCategory = categoryByDuty?.get(task.id) || task.structure?.section ||
      workflowProcedures[workflowCategoryForTitle(task.title)].section;
    const countedSections = new Set<CalendarQuickCategory>();
    const countedPatterns = new Set<string>();
    function addExisting(title: string, category: string, workType: CalendarQuickTask["workType"], childIndex?: number) {
      const schedule = dutyDatePlan(task, childIndex);
      const source = task.boardSource;
      const sourceItem = childIndex === undefined ? source?.itemId : source?.childItemIds?.[childIndex];
      const boardKey = source && sourceItem !== undefined ? boardQuickId({ taskId: source.taskId, itemId: sourceItem }) : undefined;
      const ownSource = task.assigneeId === actorId && boardKey ? templateMap.get(boardKey) : undefined;
      const quickId = childIndex === undefined && source?.quickPlacement && !task.completedAt && task.assigneeId === actorId ? boardKey : undefined;
      const calendar = { ...(task.calendar ?? defaultSharedDutyCalendar), startOn: schedule.startOn, recurring: schedule.recurring };
      const completedAt = childIndex === undefined ? task.completedAt
        : task.completedSubtasks?.find(done => done.index === childIndex)?.completedAt;
      const usedAt = Math.max(time, completedAt ? Date.parse(completedAt) : time);
      const shape = dutyChecklistShape(task,childIndex) ?? dutyCalendarInterval({ dueOn: schedule.dueOn ?? schedule.startOn ?? today, calendar, visibility: task.visibility })?.shape ?? "bar";
      const entry = add({
        id: quickId ?? ("task:" + task.id + (childIndex === undefined ? "" : ":" + childIndex)), kind: "existing", parentId: task.id,
        boardKey, assigned: ownSource?.assigned, recurring: schedule.repeat ? true : (quickId ? ownSource?.recurring : undefined) ?? schedule.recurring,
        own: task.assigneeId === actorId,
        favoriteSource: mine ? "mine" : shared ? "shared" : undefined,
        sharedBy: shared ? task.assignedByName || task.assigneeName : undefined,
        placementDays: assignedOn ? placementDays(task, childIndex, shape, assignedOn, today) : undefined,
        personal, completed: !!completedAt || !!task.completedAt,
        activityAt: Number.isFinite(usedAt) && usedAt < until ? new Date(usedAt).toISOString() : undefined, repeat: schedule.repeat,
        title, category, workType, shape, color:resolveDutyCalendarColor(calendar,task.id) ?? undefined, canPlace: canPlace?.(task, childIndex) ?? false,
        ...(childIndex === undefined ? {} : { childIndex, parentTitle: task.title }),
      });
      const pattern = patterns.get(entry)!;
      if (recent) { countedSections.add(sectionFor(category)); countedPatterns.add(pattern); }
    }
    addExisting(task.title, parentCategory, task.structure?.workType);
    task.structure?.checklist.forEach((child, index) => addExisting(child.title, child.section || parentCategory, child.workType, index));
    countedSections.forEach(section => count(section, time));
    for (const pattern of countedPatterns) {
      const usage = patternUsage.get(pattern) ?? { recentCount: 0, lastUsedOn: null };
      count(usage, time);
      patternUsage.set(pattern, usage);
    }
  }
  for (const [task, pattern] of patterns) {
    const usage = patternUsage.get(pattern);
    if (usage) {
      Object.assign(task, usage);
      lastAssignment.set(task, lastAssignment.get(usage)!);
    }
  }
  const compareUsage = (a: Usage, b: Usage) => b.recentCount - a.recentCount ||
    (lastAssignment.get(b) ?? 0) - (lastAssignment.get(a) ?? 0);
  for (const section of sections.values()) {
    section.tasks.sort((a, b) => Number(!!b.assigned) - Number(!!a.assigned) || compareUsage(a, b) ||
      a.title.localeCompare(b.title, "ko") || a.id.localeCompare(b.id));
  }
  return [...sections.values()].sort((a, b) =>
    Number(b.tasks.some(task => task.assigned)) - Number(a.tasks.some(task => task.assigned)) ||
    compareUsage(a, b) || a.category.localeCompare(b.category, "ko"));
}

/** Collapse repeat registrations into one selectable example, retaining its real source identity for copying. */
export function calendarFavoriteGroups(groups: readonly CalendarQuickCategory[], today: string,
  matches: (task: CalendarQuickTask) => boolean, includeBoardTemplates = false): CalendarQuickCategory[] {
  const examples = new Map<string, CalendarQuickTask>();
  const personalUsage = new Map<string, Usage>();
  const represented = new Set<string>();
  const fallback: CalendarQuickTask[] = [];
  const recentSince = dutyDateAdd(today, -89);
  // A copy becomes a new, standalone duty. Match its use back to the shared
  // example without merging their identities, permissions, pin or trash state.
  const patternOf = (task: CalendarQuickTask) => JSON.stringify([
    workflowSectionKey(task.category), workflowSectionKey(task.title), task.shape,
  ]);
  const keyOf = (task: CalendarQuickTask) => JSON.stringify([task.favoriteSource ?? "mine", patternOf(task),
    task.boardKey ?? "", workflowSectionKey(task.parentTitle ?? ""), task.repeat ?? ""]);
  for (const group of groups) for (const task of group.tasks) {
    if (!matches(task)) continue;
    if (includeBoardTemplates && task.kind === "template" && task.assigned && !task.recurring) {
      fallback.push({ ...task, favoriteSource: "mine" });
    }
    if (!task.favoriteSource || (!task.activityAt && !task.recurring)) continue;
    const key = keyOf(task);
    const previous = examples.get(key);
    if (!previous || (task.activityAt ?? "") > (previous.activityAt ?? "")) examples.set(key, task);
    if (task.favoriteSource !== "mine") continue;
    if (task.boardKey) represented.add(task.boardKey);
    const pattern = patternOf(task);
    const usage = personalUsage.get(pattern) ?? { recentCount: 0, lastUsedOn: null };
    for (const day of task.placementDays ?? []) {
      if (day >= recentSince && day <= today) usage.recentCount++;
      if (day > (usage.lastUsedOn ?? "")) usage.lastUsedOn = day;
    }
    personalUsage.set(pattern, usage);
  }
  const ranked = [...examples.values()].map(task => ({
    ...task, ...(personalUsage.get(patternOf(task)) ?? { recentCount: 0, lastUsedOn: null }),
  })).sort((a, b) =>
    b.recentCount - a.recentCount || (b.lastUsedOn ?? "").localeCompare(a.lastUsedOn ?? "") ||
    (b.activityAt ?? "").localeCompare(a.activityAt ?? "") ||
    a.title.localeCompare(b.title,"ko") || a.id.localeCompare(b.id));
  return [
    { key: "history", category: "내 사용 빈도순", tasks: ranked.filter(task => task.favoriteSource === "mine"), recentCount: 0, lastUsedOn: null },
    { key: "board", category: "분장표에서 등록", tasks: fallback.filter(task => !represented.has(task.id) && !examples.has(keyOf(task))), recentCount: 0, lastUsedOn: null },
    { key: "shared", category: "내 사용 빈도순", tasks: ranked.filter(task => task.favoriteSource === "shared"), recentCount: 0, lastUsedOn: null },
  ].filter(group => group.tasks.length);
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

type EvidenceFile = Pick<StaffWorkflowFile, "id" | "caseId" | "kind" | "stepKey" | "dotKey" | "mime">;
export type CalendarEvidenceSample = { details: WorkflowDetails; files: readonly EvidenceFile[] };
const formats = new Map([
  ["application/pdf", "PDF 문서"], ["text/csv", "CSV 표"], ["text/plain", "텍스트 문서"],
  ["application/x-hwp", "한글 문서"], ["application/vnd.hancom.hwpx", "한글 문서"],
  ["application/vnd.ms-excel", "엑셀 표"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "엑셀 표"],
  ["image/jpeg", "사진·이미지"], ["image/png", "사진·이미지"], ["image/webp", "사진·이미지"], ["image/heic", "사진·이미지"],
]);

export function workflowMaterialFormat(mime: string) {
  return formats.get(mime);
}

/** Summarize observed document formats by distinct closed case; never return filenames or file contents. */
export function calendarStageEvidence(current: WorkflowCaseSummary, step: Pick<WorkflowStepDefinition, "key" | "title">,
  history: readonly CalendarEvidenceSample[]): { label: string; caseCount: number }[] {
  const byFormat = new Map<string, Set<string>>();
  for (const { details, files } of history) {
    const prior = details.case;
    if (!sameProcedure(current, prior) || !prior.steps.some(stage => stage.key === step.key && stage.status === "done" &&
      workflowSectionKey(stage.title) === workflowSectionKey(step.title))) continue;
    for (const file of files) {
      if (file.caseId !== prior.id || file.kind !== "material" || file.stepKey !== step.key || file.dotKey) continue;
      const label = workflowMaterialFormat(file.mime);
      if (!label) continue;
      const cases = byFormat.get(label);
      if (cases) cases.add(prior.id);
      else byFormat.set(label, new Set([prior.id]));
    }
  }
  return [...byFormat].map(([label, cases]) => ({ label, caseCount: cases.size }))
    .sort((a, b) => b.caseCount - a.caseCount || a.label.localeCompare(b.label, "ko"));
}
