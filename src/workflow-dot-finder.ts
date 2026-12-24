import { seoulToday } from "./directory-presentation";
import { createDutySearch } from "./shared-duty-search";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import type { WorkflowMapCase, WorkflowMapSnapshot } from "./staff-workflow-map";
import { workflowCaseSection, workflowSectionKey, type WorkflowCaseSummary } from "./staff-workflow-model";
import { linkedOccurrenceDone, workflowDotSeries } from "./workflow-dot-series";

export type FinderOrder = "recommended" | "latest" | "frequent";
export type CopyOption = {
  caseId: string; stepKey: string; key: string; title: string; stage: string; done: boolean;
  repeated?: boolean; dates?: number; series?: string;
};
export const linkKey = (link: Pick<WorkflowFlowLink, "dutyId" | "childIndex">) => "linked:" + link.dutyId + ":" + (link.childIndex ?? "");
export const stamp = (row: WorkflowCaseSummary) => row.dueOn ??
  (row.completedAt ? seoulToday(new Date(row.completedAt)) : row.year + "년");

export function workDate(row: WorkflowCaseSummary) {
  const date = stamp(row);
  if (!row.dueOn && !row.completedAt) return date + " · 날짜 미지정";
  const [year, month, day] = date.split("-").map(Number);
  return year + "년 " + month + "월 " + day + "일 " + (row.dueOn ? "마감" : "완료");
}

export function matchesCase(match: ReturnType<typeof createDutySearch>, row: WorkflowCaseSummary, ...fields: string[]) {
  const date = stamp(row);
  return !match || match(...fields, row.title, workflowCaseSection(row), date,
    date.includes("-") ? Number(date.slice(5,7)) + "월" : "", dutyAssigneeLabel(row));
}

// Count only rows visible through both the archive list and the map. There is
// no request for file metadata or details until a user chooses one source.
export async function copyOptions(map: WorkflowMapSnapshot, allowed: ReadonlySet<string>) {
  const cases = map.cases.filter(row => allowed.has(row.id));
  const ids = new Set(cases.map(row => row.id));
  const links = map.links.filter(link => ids.has(link.caseId) && !link.wholeCase);
  const options: CopyOption[] = [];
  const series = new Map<string, string>();
  for (const group of await workflowDotSeries({cases, links})) {
    for (const item of group.entries) {
      series.set(item.linkId ?? JSON.stringify([item.caseId, item.stepKey, item.dotKey]), group.id);
    }
  }
  const byStage = new Map<string, typeof links>();
  for (const link of links) {
    const id = link.caseId + ":" + link.stepKey;
    if (!byStage.has(id)) byStage.set(id, []);
    byStage.get(id)!.push(link);
  }
  for (const row of cases) for (const step of row.stages) {
    const owner = {caseId: row.id, stepKey: step.key, stage: step.title};
    for (const dot of step.dots) {
      options.push({...owner, key:dot.key, title:dot.title, done:dot.done, repeated:dot.recurrence === "repeat",
        series:series.get(JSON.stringify([row.id, step.key, dot.key]))});
    }
    const byDuty = new Map<string, typeof links>();
    for (const link of byStage.get(row.id + ":" + step.key) ?? []) {
      const key = linkKey(link);
      if (!byDuty.has(key)) byDuty.set(key, []);
      byDuty.get(key)!.push(link);
    }
    for (const [key, items] of byDuty) {
      const [last] = items.sort((a,b) => (b.occurrenceOn ?? "").localeCompare(a.occurrenceOn ?? ""));
      options.push({...owner, key, title:last.title, done:linkedOccurrenceDone(last), repeated:last.recurring,
        dates:new Set(items.flatMap(i => i.occurrenceOn ? [i.occurrenceOn] : [])).size,
        series:items.map(i => series.get(i.id)).find(Boolean)});
    }
  }
  return options;
}

// Retain only the stages behind the accessible choices. The map can contain
// cases outside the current list scope, and repeated links can span dates.
export type CaseOutline = {
  stages: (Pick<WorkflowMapCase["stages"][number], "key" | "title" | "status"> & {count:number})[];
  total: number; done: boolean; titles: string[];
};
export function caseOutlines(cases: WorkflowMapCase[], options: CopyOption[], allowed: ReadonlySet<string>) {
  const byCase = new Map<string, CopyOption[]>();
  for (const option of options) {
    if (!byCase.has(option.caseId)) byCase.set(option.caseId, []);
    byCase.get(option.caseId)!.push(option);
  }
  const outlines = new Map<string, CaseOutline>();
  for (const row of cases) {
    if (!allowed.has(row.id)) continue;
    const dots = byCase.get(row.id) ?? [];
    const counts = new Map<string,number>();
    for (const dot of dots) counts.set(dot.stepKey, (counts.get(dot.stepKey) ?? 0) + 1);
    const stages = [...row.stages].sort((a,b)=>a.position-b.position).map(({key,title,status})=>({
      key, title, status, count:counts.get(key) ?? 0,
    }));
    outlines.set(row.id, {
      stages, total:dots.length, titles:dots.map(dot=>dot.title),
      done:row.workCompletedAt !== undefined ? !!row.workCompletedAt : row.status==="closed" || !!row.completedAt,
    });
  }
  return outlines;
}

const normalized = (name:string) => workflowSectionKey(name).replace(/\s+/g, " ");
function relevance(row: WorkflowCaseSummary, step: string, current: WorkflowCaseSummary, destination: string) {
  if (row.id === current.id) return {sameSection:true, score:0, reason:"현재 업무"};
  const a = current.registrationSource, b = row.registrationSource;
  const prior = current.sourceCaseId === row.id || !!(a && b && a.sourceDutyId === b.sourceDutyId && a.nodeId === b.nodeId);
  const procedure = !!(row.templateId && row.templateId === current.templateId ||
    row.mapProcedureId && row.mapProcedureId === current.mapProcedureId);
  const section = normalized(workflowCaseSection(row)) === normalized(workflowCaseSection(current));
  const stage = normalized(step) === normalized(destination);
  const title = normalized(row.title).split(" ").some(word => /[가-힣a-z]{2,}/i.test(word) && normalized(current.title).includes(word));
  const score = (prior ? 16 : 0) + (procedure ? 8 : 0) + (stage ? 3 : 0) + (title ? 2 : 0);
  const reason = prior ? "이전 회차" : procedure ? "같은 절차" : section && stage ? "같은 분류·단계"
    : section ? "같은 분류" : stage ? "같은 단계" : title ? "비슷한 업무명" : "";
  return {sameSection:section, score, reason};
}

export type RankedDot = CopyOption & ReturnType<typeof relevance> & { row: WorkflowCaseSummary; recent: number };
export type FinderGroup = { id: string; label: string; times: number; entries: RankedDot[] };
export function findDots(options: CopyOption[], records: ReadonlyMap<string, WorkflowCaseSummary>,
  current: WorkflowCaseSummary, destination: string, order: FinderOrder, query: string, section: string, stage: string) {
  // portal_staff_workflow_list_v1 is ordered by the last workflow action.
  // The overview is sorted by id and the deadline is not an edit timestamp.
  const positions = new Map(Array.from(records.keys(), (id,index) => [id,index]));
  const match = createDutySearch(query);
  const groups = new Map<string, RankedDot[]>();
  for (const dot of options) {
    const row = records.get(dot.caseId);
    if (!row || section && section !== workflowCaseSection(row) || stage && dot.stage !== stage) continue;
    // Same-name suggestions are display-only. Never use names to link records.
    const id = dot.series ?? JSON.stringify([workflowCaseSection(row),normalized(dot.stage),normalized(dot.title)]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push({...dot, row, recent:positions.get(row.id)!, ...relevance(row, dot.stage, current, destination)});
  }
  const result: FinderGroup[] = [];
  for (const [id, all] of groups) {
    const times = all.reduce((sum,item) => sum + (item.dates || 1),0);
    const repeated = all.some(item=>item.repeated);
    if (order === "frequent" && times < 2 && !repeated) continue;
    const entries = all.filter(dot=>matchesCase(match, dot.row, dot.title, dot.stage));
    if (!entries.length) continue;
    entries.sort((a,b) => (order === "recommended" ? Number(b.sameSection) - Number(a.sameSection) || b.score - a.score : 0) || a.recent - b.recent);
    const label = times === 1 ? (repeated ? "반복 설정" : "") : all[0].series ? "묶음 " + times + "회"
      : all.length === times ? "같은 이름 " + times + "건" : "일정 " + times + "회";
    result.push({id, label, times, entries});
  }
  return result.sort((a,b) => {
    const left = a.entries[0], right = b.entries[0];
    if (order === "recommended" && left.sameSection !== right.sameSection) return left.sameSection ? -1 : 1;
    if (order !== "latest" && a.times !== b.times) return b.times - a.times;
    if (order === "recommended" && left.score !== right.score) return right.score - left.score;
    return left.recent - right.recent;
  });
}
