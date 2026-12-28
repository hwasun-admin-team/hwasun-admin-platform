import { seoulToday } from "./directory-presentation";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { dutyDatePlan } from "./shared-duty-calendar-layout";
import { mapSearchRank } from "./staff-workflow-map-layout";
import type { SharedDuty } from "./shared-staff-duty-api";
import { calendarSourceId, mapDuplicateNumbers, stageKey, type WorkflowMapNode, type WorkflowMapSnapshot } from "./staff-workflow-map";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import { workflowDateChecked, workflowSourceBase, workflowSourceRecords } from "./staff-workflow-source-records";

export const sourceKinds = { calendar:"캘린더 점", child:"하위 점", dot:"단계 점", stage:"단계" };
export type SourceKind = keyof typeof sourceKinds;
export type OriginalSource = {
  node: WorkflowMapNode; kind: SourceKind; period?: "현재 업무" | "지난 회차" | "진행 회차";
  path: string; date: string; linked: boolean; stages: string[]; revision?: number; number?: number;
};
export type OriginalScope = "all" | "past" | "file" | SourceKind;
type SearchData = {
  nodes: ReadonlyMap<string, WorkflowMapNode>; tasks: readonly SharedDuty[]; snapshot: WorkflowMapSnapshot;
  cases: readonly Pick<WorkflowCaseSummary,"id" | "sourceCaseId">[]; destination: WorkflowMapNode;
};

// Timeline sources require both archive and map visibility. Calendar sources
// come from the current calendar, never from a historical link title alone.
export function workflowOriginals({nodes, tasks, snapshot, cases, destination}: SearchData, date: string) {
  const archive = new Map(cases.map(row => [row.id, row]));
  const allowed = new Map(snapshot.cases.filter(row => archive.has(row.id)).map(row => [row.id, row]));
  const linked = new Set(snapshot.dotReferences?.filter(ref => ref.targetCaseId === destination.dutyId &&
    ref.targetStepKey === destination.stepKey).map(ref => stageKey(ref.sourceCaseId, ref.sourceStepKey) + "/dot:" + ref.sourceDotKey));
  const recorded = new Map<string,string[]>();
  const parents = new Map<string,string[]>();
  for (const link of snapshot.links) {
    if (link.wholeCase || !allowed.has(link.caseId)) continue;
    const stage = stageKey(link.caseId, link.stepKey);
    if (!nodes.has(stage)) continue;
    const id = calendarSourceId(link.dutyId, link.childIndex, link.occurrenceOn);
    if (stage === destination.id) linked.add(id);
    const stages = parents.get(id) ?? [];
    stages.push(stage);
    parents.set(id, stages);
    if (link.occurrenceOn) {
      const base = workflowSourceBase(link.dutyId, link.childIndex);
      const previous = recorded.get(base) ?? [];
      previous.push(link.occurrenceOn);
      recorded.set(base, previous);
    }
  }

  const owners = mapDuplicateNumbers([...nodes.values()].filter(node => node.id === "duty:" + node.dutyId && allowed.has(node.dutyId)));
  function caseTitle(id: string) {
    const number = owners.get("duty:" + id);
    return allowed.get(id)!.title + (number ? " (동명 업무 " + number + ")" : "");
  }
  const rows: OriginalSource[] = [];
  const prior = archive.get(destination.dutyId)?.sourceCaseId;
  for (const node of nodes.values()) {
    if (!node.stepKey || !node.dotKey && node.kind !== "stage") continue;
    const stage = stageKey(node.dutyId, node.stepKey);
    const parent = nodes.get(stage);
    const owner = allowed.get(node.dutyId);
    if (!parent || !owner || stage === destination.id) continue;
    const current = node.dutyId === destination.dutyId;
    const past = owner.status === "closed" || !!owner.workCompletedAt || prior === owner.id;
    const day = owner.dueOn ?? owner.startOn ?? (owner.completedAt ? seoulToday(new Date(owner.completedAt)) : "");
    rows.push({ node, kind:node.dotKey ? "dot" : "stage", period:current ? "현재 업무" : past ? "지난 회차" : "진행 회차",
      date:day, path:caseTitle(owner.id) + (node.dotKey ? " › " + parent.title : ""),
      linked:linked.has(node.id), stages:node.dotKey ? [stage] : [], revision:owner.revision });
  }
  for (const record of workflowSourceRecords(tasks, "", date, "dot", undefined, recorded)) {
    const { task, childIndex, occurrenceOn, title } = record;
    if (task.id === destination.dutyId && childIndex === null && !occurrenceOn) continue;
    const id = calendarSourceId(task.id, childIndex, occurrenceOn);
    const plan = dutyDatePlan(task, childIndex ?? undefined);
    const completed = task.completedSubtasks?.find(row => row.index === childIndex)?.completedAt ?? task.completedAt;
    const done = workflowDateChecked(task, childIndex, occurrenceOn) ||
      (record.done && (!plan.recurring || !occurrenceOn || !!completed && seoulToday(new Date(completed)) === occurrenceOn));
    const stages = parents.get(id) ?? [];
    const node: WorkflowMapNode = {
      id, dutyId:task.id, title, childIndex, date:occurrenceOn ?? undefined, done,
      kind:occurrenceOn ? "occurrence" : "dot", recurring:plan.recurring, scheduled:!!occurrenceOn,
      assigneeName:dutyAssigneeLabel(task), section:task.structure?.section, unlinked:!stages.length, materialCount:0,
    };
    const paths = stages.map(stage => {
      const parent = nodes.get(stage)!;
      return caseTitle(parent.dutyId) + " › " + parent.title;
    });
    if (childIndex !== null) paths.unshift(task.title);
    rows.push({node, kind:childIndex === null ? "calendar" : "child", path:paths.join(" · "),
      date:occurrenceOn ?? "", linked:linked.has(id), stages, revision:task.revision});
  }
  const numbers = mapDuplicateNumbers(rows.map(row => row.node));
  for (const row of rows) row.number = numbers.get(row.node.id);
  return rows.sort((a, b) => Number(b.linked) - Number(a.linked) || Number(a.kind === "stage") - Number(b.kind === "stage")
    || b.date.localeCompare(a.date) || a.node.title.localeCompare(b.node.title, "ko") || a.node.id.localeCompare(b.node.id));
}

export function filterOriginals(rows: OriginalSource[], query: string, scope: OriginalScope, stage?: string) {
  if (stage) return rows.filter(row => row.stages.includes(stage));
  const rank = mapSearchRank(query);
  // Keep linked items first within a match tier and preserve the date order for ties.
  return rows.flatMap(row => {
    if (scope === "past" ? row.period !== "지난 회차" : scope !== "all" && row.kind !== scope) return [];
    const score = rank(row.node.title, row.path, row.node.section, row.node.assigneeName, row.date, row.period, sourceKinds[row.kind]);
    return Number.isFinite(score) ? [{row, score}] : [];
  }).sort((a, b) => a.score - b.score).map(item => item.row);
}
