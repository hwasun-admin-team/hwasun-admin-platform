import { workflowCurrentStep, workflowStatusLabels } from "./staff-workflow-model";
import type { WorkflowMapGraph, WorkflowMapNode } from "./staff-workflow-map";

type Connection = { kind: "상위" | "하위" | "관련"; id: string; title: string; number: number };
export type MeetingDuty = {
  id: string; number: number; title: string; assignee: string; due: string;
  status: string; stage?: string; links: Connection[];
};

/** Only calendar duties visible in this rendered slice of the map. A stage,
 * occurrence or checked item isn't a second duty, nor proof of a dependency. */
export function meetingDuties(graph: WorkflowMapGraph, calendarIds: ReadonlySet<string>) {
  const nodes = new Map<string, WorkflowMapNode>();
  const stages = new Map<string, { title: string; status: NonNullable<WorkflowMapNode["stageStatus"]> }[]>();
  for (const node of graph.nodes) {
    if (!calendarIds.has(node.dutyId) || nodes.has(node.id)) continue;
    nodes.set(node.id, node);
    if (node.kind !== "stage" || !node.stageStatus) continue;
    const list = stages.get(node.dutyId) ?? [];
    list.push({ title: node.title, status: node.stageStatus });
    stages.set(node.dutyId, list);
  }
  const duties = new Map<string, MeetingDuty>();
  for (const node of nodes.values()) {
    if (node.id !== "duty:" + node.dutyId || !["band","expense","dot"].includes(node.kind)) continue;
    const stage = !node.done && workflowCurrentStep(stages.get(node.dutyId) ?? []);
    duties.set(node.dutyId, {
      id: node.dutyId, number: duties.size + 1, title: node.title,
      assignee: node.assigneeName || "미지정", due: node.dueOn || "미정",
      status: node.done ? "완료" : stage ? workflowStatusLabels[stage.status] : "미완료",
      stage: stage ? stage.title : undefined, links: [],
    });
  }

  // Show the two recorded relation types only when both endpoints (and the
  // exact underlying edge) are in view. Never copy titles or file IDs from an
  // edge; a reference may outlive a renamed, removed or no longer shared duty.
  const seen = new Set<string>();
  function connect(source: MeetingDuty, target: MeetingDuty, kind: Connection["kind"]) {
    const key = [kind, source.id, target.id].join("/");
    if (seen.has(key)) return;
    seen.add(key);
    source.links.push({ kind, id: target.id, title: target.title, number: target.number });
  }
  for (const edge of graph.edges) {
    const from = nodes.get(edge.parentId), to = nodes.get(edge.childId);
    if (!from || !to || from.dutyId === to.dutyId) continue;
    const a = duties.get(from.dutyId), b = duties.get(to.dutyId);
    if (!a || !b) continue;
    const { link, relatedBand } = edge;
    if (edge.kind === "recorded" && link && from.kind === "stage" && link.stepKey === from.stepKey &&
        link.caseId === a.id && link.dutyId === b.id && link.childIndex === null &&
        to.id === "duty:" + b.id && link.wholeCase) {
      connect(a, b, "하위");
      connect(b, a, "상위");
    } else if (edge.kind === "related" && relatedBand &&
        relatedBand.sourceCaseId === a.id && relatedBand.targetCaseId === b.id &&
        from.id === "duty:" + a.id && to.id === "duty:" + b.id) {
      connect(a, b, "관련");
      connect(b, a, "관련");
    }
  }
  return [...duties.values()];
}
