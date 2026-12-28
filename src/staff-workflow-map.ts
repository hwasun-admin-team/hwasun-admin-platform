import { dutyAssigneeLabel, type DutyAssignment } from "./shared-duty-assignees";
import type { SharedDuty, SharedDutyRepeat } from "./shared-staff-duty-api";
import type { WorkflowDotSettings, WorkflowStepStatus } from "./staff-workflow-model";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import { dutyCalendarInterval, dutyCalendarOccurrences, dutyDatePlan } from "./shared-duty-calendar-layout";
import { seoulToday } from "./directory-presentation";
import { workflowDateChecked } from "./staff-workflow-source-records";
import type { WorkflowWhiteboardState } from "./staff-workflow-whiteboard";

export const workflowArchiveClassLabels = { evidence: "증빙으로 보관", general: "일반 완료", pending: "검토 전" } as const;
export type WorkflowArchiveClass = keyof typeof workflowArchiveClassLabels;
export type WorkflowMapStage = {
  key: string; title: string; status: WorkflowStepStatus; position: number; materialCount: number;
  dots: (WorkflowDotSettings & { key: string; title: string; done: boolean; important: boolean; materialCount: number })[];
};
export type WorkflowMapCase = DutyAssignment & {
  id: string; title: string; section: string; assigneeId: string; assigneeName: string;
  startOn: string | null; dueOn: string | null; status: "open" | "closed"; revision: number; dutyRevision?: number;
  completedAt: string | null; workCompletedAt?: string | null; archiveClass: WorkflowArchiveClass | null; expenditure: boolean | null;
  recurring: boolean; repeat?: SharedDutyRepeat; purchaseLinked: boolean; canEdit: boolean;
  materialCount: number; rollupMaterialCount: number; stages: WorkflowMapStage[];
};
export type WorkflowMapLink = {
  id: string; caseId: string; stepKey: string; dutyId: string; childIndex: number | null; occurrenceOn: string | null;
  title: string; hasWorkflow: boolean; wholeCase: boolean; sourceRevision: number; revision: number; canMove: boolean; recurring: boolean;
  completedAt: string | null; startOn: string | null; dueOn: string | null; repeat?: SharedDutyRepeat; materialCount: number;
};
export type WorkflowMapRelatedBand = {
  id: string; sourceCaseId: string; targetCaseId: string; revision: number; fileIds: string[]; canEdit: boolean;
};
export type WorkflowMapDotReference = {
  id: string; sourceCaseId: string; sourceStepKey: string; sourceDotKey: string; targetCaseId: string; targetStepKey: string;
  sourceCaseTitle: string; sourceStepTitle: string; sourceDotTitle: string; targetCaseTitle: string; targetStepTitle: string;
  done: boolean; canEdit: boolean;
};
export type WorkflowMapSnapshot = {
  cases: WorkflowMapCase[]; links: WorkflowMapLink[]; whiteboards?: WorkflowWhiteboardState[]; relatedBands?: WorkflowMapRelatedBand[]; dotReferences?: WorkflowMapDotReference[];
};
export type WorkflowMapEvidenceOrigin = {
  caseId: string; caseTitle: string; stepKey: string | null; stepTitle: string | null; dotKey: string | null; dotTitle: string | null;
  kind: "submitted" | "reused" | "linked"; linkId: string | null;
};
export type WorkflowMapEvidenceItem = { file: StaffWorkflowFile; originalCaseTitle: string; direct: boolean; origins: WorkflowMapEvidenceOrigin[] };
export type WorkflowMapEvidencePage = { total: number; hasMore: boolean; items: WorkflowMapEvidenceItem[] };
export type WorkflowMapNode = WorkflowDotSettings & {
  id: string; title: string; kind: "expense" | "band" | "stage" | "dot" | "occurrence";
  caseId?: string; dutyId: string; stepKey?: string; dotKey?: string; childIndex?: number | null; date?: string;
  section?: string; assigneeName?: string; startOn?: string | null; dueOn?: string | null;
  done: boolean; materialCount: number; scheduled: boolean; stageStatus?: WorkflowStepStatus; important?: boolean;
  recurring?: boolean; repeat?: SharedDutyRepeat; unlinked: boolean; archiveClass?: WorkflowArchiveClass | null; rollupMaterialCount?: number;
};
export type WorkflowMapEdge = {
  id: string; parentId: string; childId: string; kind: "stage" | "dot" | "occurrence" | "recorded" | "related";
  link?: WorkflowMapLink; relatedBand?: WorkflowMapRelatedBand; dotReference?: WorkflowMapDotReference;
};
export type WorkflowMapGraph = { nodes: WorkflowMapNode[]; edges: WorkflowMapEdge[] };
export type WorkflowMapOptions = { start: string; end: string; rootDutyIds?: ReadonlySet<string> };

/** Same-name numbers are display hints only. Keep them stable across filters and list reordering. */
export function mapDuplicateNumbers(nodes: readonly WorkflowMapNode[]) {
  const groups = new Map<string, string[]>();
  for (const node of nodes) {
    const key = JSON.stringify([node.kind, node.title.normalize("NFKC").trim(), node.date,
      node.kind === "stage" ? node.dutyId : undefined]);
    const ids = groups.get(key);
    if (ids) ids.push(node.id);
    else groups.set(key, [node.id]);
  }
  const numbers = new Map<string, number>();
  for (const ids of groups.values()) {
    if (ids.length > 1) ids.sort().forEach((id, index) => numbers.set(id, index + 1));
  }
  return numbers;
}

/** Case, stage and DOT totals already deduplicate original files on the server.
 * Separate dated links can refer to the same original, so never sum their counts. */
export function mapEvidenceCaption(node: WorkflowMapNode, direct: readonly WorkflowMapEdge[]) {
  if (node.rollupMaterialCount !== undefined) {
    return `증빙 원본 ${node.rollupMaterialCount}건` + (node.rollupMaterialCount > node.materialCount ? " (하위 업무 포함)" : "");
  }
  if (node.stepKey) return `증빙 원본 ${node.materialCount}건`;
  const attached = direct.flatMap(edge => edge.childId === node.id && edge.link?.materialCount ? [edge.link] : []);
  if (attached.length > 1) return `증빙 연결 ${attached.length}곳 · 연결별 원본 확인`;
  return `연결된 증빙 원본 ${attached[0]?.materialCount ?? 0}건`;
}

const dutyKey = (id: string) => "duty:" + id;
const childKey = (id: string, index: number | null) => index === null ? dutyKey(id) : dutyKey(id) + "/child:" + index;
export const stageKey = (id: string, key: string) => dutyKey(id) + "/stage:" + key;
const datedKey = (id: string, index: number | null, date: string) => childKey(id, index) + "/date:" + date;

export const calendarSourceId = (id: string, index: number | null, day: string | null) =>
  day ? datedKey(id, index, day) : childKey(id, index);

/** Keep the visible ancestors and descendants of each selected duty. A sibling merely sharing an ancestor is outside that scope. */
function relatedDuties(links: readonly Pick<WorkflowMapLink, "caseId" | "dutyId">[], roots?: ReadonlySet<string>) {
  if (!roots) return null;
  const seeds = [...roots];
  function follow(forward: boolean) {
    const next = new Map<string, string[]>();
    for (const link of links) {
      const [parent, child] = forward ? [link.caseId, link.dutyId] : [link.dutyId, link.caseId];
      const adjacent = next.get(parent) ?? [];
      adjacent.push(child);
      next.set(parent, adjacent);
    }
    const visited = new Set(seeds);
    const pending = [...seeds];
    for (const id of pending) for (const child of next.get(id) ?? []) {
      if (!visited.has(child)) { visited.add(child); pending.push(child); }
    }
    return visited;
  }
  return new Set([...follow(true), ...follow(false)]);
}

export function projectWorkflowMap(snapshot: WorkflowMapSnapshot, tasks: readonly SharedDuty[], options: WorkflowMapOptions): WorkflowMapGraph {
  const nodes = new Map<string, WorkflowMapNode>();
  const edges = new Map<string, WorkflowMapEdge>();
  const dotReferences = snapshot.dotReferences ?? [];
  const relations = [...snapshot.links, ...dotReferences.map(ref => ({caseId:ref.targetCaseId,dutyId:ref.sourceCaseId}))];
  const scope = relatedDuties(relations, options.rootDutyIds);
  const included = (id: string) => !scope || scope.has(id);
  const connected = new Set(relations.flatMap(link => [link.caseId, link.dutyId]));
  for (const related of snapshot.relatedBands ?? []) {
    connected.add(related.sourceCaseId);
    connected.add(related.targetCaseId);
  }
  const cases = new Map(snapshot.cases.map(entry => [entry.id, entry]));
  const calendar = new Map(tasks.map(task => [task.id, task]));
  function add(node: Omit<WorkflowMapNode, "unlinked">) {
    nodes.set(node.id, { ...node, unlinked: !connected.has(node.dutyId) });
  }
  function edge(kind: WorkflowMapEdge["kind"], parentId: string, childId: string, link?: WorkflowMapLink) {
    const id = link ? "link:" + link.id : parentId + ">" + childId;
    if (parentId !== childId && nodes.has(parentId) && nodes.has(childId)) edges.set(id, { id, parentId, childId, kind, ...(link && { link }) });
  }

  for (const entry of snapshot.cases) {
    if (!included(entry.id)) continue;
    const base = { caseId: entry.id, dutyId: entry.id, section: entry.section, assigneeName: dutyAssigneeLabel(entry), scheduled: false };
    const id = dutyKey(entry.id);
    const task = calendar.get(entry.id);
    const workCompletedAt = task ? task.completedAt : entry.workCompletedAt;
    const done = workCompletedAt === undefined ? entry.status === "closed" || !!entry.completedAt : !!workCompletedAt;
    const asDot = task && (dutyCalendarInterval(task)?.shape === "dot" || !task.dueOn && !task.calendar?.startOn && task.calendar?.importance === "low");
    add({ ...base, id, kind: entry.expenditure === true || entry.purchaseLinked ? "expense" : asDot ? "dot" : "band",
      title: entry.title, done, materialCount: entry.materialCount,
      rollupMaterialCount: entry.rollupMaterialCount,
      startOn: entry.startOn, dueOn: entry.dueOn, recurring: entry.recurring, repeat: entry.repeat ?? task?.calendar?.repeat, archiveClass: entry.archiveClass });
    for (const stage of [...entry.stages].sort((a,b) => a.position - b.position)) {
      const parent = stageKey(entry.id, stage.key);
      add({ ...base, id: parent, kind: "stage", title: stage.title, stepKey: stage.key,
        stageStatus: stage.status, done: stage.status === "done", materialCount: stage.materialCount });
      edge("stage", id, parent);
      for (const dot of stage.dots) {
        const child = parent + "/dot:" + dot.key;
        add({ ...base, id: child, kind: "dot", title: dot.title, stepKey: stage.key, dotKey: dot.key,
          ...(dot.color && { color: dot.color }), ...(dot.recurrence && { recurrence: dot.recurrence }),
          done: dot.done, important: dot.important, materialCount: dot.materialCount });
        edge("dot", parent, child);
      }
    }
  }
  for (const task of tasks) {
    if (!included(task.id)) continue;
    const entry = cases.get(task.id);
    const items = task.structure?.checklist ?? [];
    for (const index of [null, ...items.map((_, i) => i)]) {
      const item = index === null ? undefined : items[index];
      const plan = dutyDatePlan(task, index ?? undefined);
      const interval = dutyCalendarInterval(task, index ?? undefined);
      const done = index === null ? task.completedAt : task.completedSubtasks?.find(record => record.index === index)?.completedAt ?? task.completedAt;
      const completedOn = done ? seoulToday(new Date(done)) : null;
      const id = childKey(task.id, index);
      const title = item?.title ?? task.title;
      const base = { dutyId: task.id, ...(entry && {caseId: entry.id}), childIndex: index, section: item?.section ?? task.structure?.section,
        assigneeName: dutyAssigneeLabel(task), title, materialCount: 0, recurring: plan.recurring, repeat: plan.repeat };
      if (!nodes.has(id)) add({ ...base, id, kind: item?.childKind ?? (interval?.shape === "dot" || !interval && task.calendar?.importance === "low" ? "dot" : "band"),
        done: !!done, startOn: plan.startOn, dueOn: plan.dueOn, scheduled: false });
      if (index !== null) edge("dot", dutyKey(task.id), id);
      const explicitOnly = index === null && items.some(check => !check.schedule && check.childKind !== "dot");
      for (const occurrence of dutyCalendarOccurrences(task, index ?? undefined, options, completedOn, explicitOnly)) {
        const date = occurrence.occurrenceOn ?? occurrence.through;
        if (date < options.start || date > options.end || !plan.recurring && !occurrence.occurrenceOn) continue;
        const dayKey = datedKey(task.id, index, date);
        add({ ...base, id: dayKey, kind: "occurrence", date, done: date === completedOn || workflowDateChecked(task, index, date), scheduled: true,
          startOn: occurrence.from, dueOn: occurrence.through });
        edge("occurrence", id, dayKey);
      }
    }
  }
  for (const link of snapshot.links) {
    const parent = stageKey(link.caseId, link.stepKey);
    if (!nodes.has(parent) || !included(link.dutyId)) continue;
    const entry = cases.get(link.dutyId);
    const task = calendar.get(link.dutyId);
    const base = childKey(link.dutyId, link.childIndex);
    const day = link.occurrenceOn;
    // The DB uses this same flag to decide whether descendant evidence is available.
    const to = calendarSourceId(link.dutyId, link.childIndex, link.wholeCase ? null : day);
    const prior = nodes.get(to);
    if (!prior || to !== base) {
      add({ ...prior, id: to, kind: to === base ? "dot" : "occurrence", dutyId: link.dutyId, childIndex: link.childIndex,
        ...(entry && { caseId: entry.id, section: entry.section }), ...(day && { date: day }),
        assigneeName: entry ? dutyAssigneeLabel(entry) : task ? dutyAssigneeLabel(task) : undefined, title: link.title,
        materialCount: prior?.materialCount ?? 0, startOn: link.startOn, dueOn: link.dueOn,
        done: (!link.wholeCase && workflowDateChecked(task, link.childIndex, day)) ||
          (!!link.completedAt && (!link.recurring || !day || seoulToday(new Date(link.completedAt)) === day)),
        scheduled: false, recurring: link.recurring, repeat: link.repeat ?? prior?.repeat });
    }
    if (day && to !== base) edge("occurrence", base, to);
    edge("recorded", parent, to, link);
  }
  for (const ref of dotReferences) {
    const parentId = stageKey(ref.targetCaseId, ref.targetStepKey);
    const childId = stageKey(ref.sourceCaseId, ref.sourceStepKey) + "/dot:" + ref.sourceDotKey;
    if (nodes.has(parentId) && nodes.has(childId)) {
      const id = "dot-ref:" + ref.id;
      edges.set(id, {id, parentId, childId, kind:"recorded", dotReference:ref});
    }
  }
  // Neutral references do not expand the user's duty scope or imply either case depends on the other.
  for (const relatedBand of snapshot.relatedBands ?? []) {
    const parentId = dutyKey(relatedBand.sourceCaseId), childId = dutyKey(relatedBand.targetCaseId);
    if (!nodes.has(parentId) || !nodes.has(childId)) continue;
    const id = "related:" + relatedBand.id;
    edges.set(id, { id, parentId, childId, kind: "related", relatedBand });
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}
