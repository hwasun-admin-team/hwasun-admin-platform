import type { WorkMapGroup } from "./staff-workflow-map-layout";
import type { WorkflowMapNode } from "./staff-workflow-map";
import type { WorkflowWhiteboardState } from "./staff-workflow-whiteboard";

export type BoardCoordinates = Record<string, { x: number; y: number }>;
export type MapBoardGroup = { group: WorkMapGroup; anchor: WorkflowMapNode; names: WorkflowWhiteboardState[] };

export function mapBoardGroups(groups: readonly WorkMapGroup[], boards: readonly WorkflowWhiteboardState[]) {
  const byDuty = new Map(boards.map(board => [board.rootDutyId, board]));
  return groups.flatMap(group => {
    const roots = group.nodes.filter(node => node.id === "duty:" + node.dutyId);
    if (!roots.length) return [];
    const incoming = new Set(group.edges.filter(edge => edge.kind !== "related").map(edge => edge.childId));
    const members = roots.flatMap(node => byDuty.get(node.dutyId) ?? []);
    const names = members.filter(board => board.title);
    const prior = new Set(members.map(board => board.rootDutyId));
    const named = new Set(names.map(board => board.rootDutyId));
    const rank = (node: WorkflowMapNode) => Number(named.has(node.dutyId)) * 16 + Number(node.kind === "expense") * 8
      + Number(!incoming.has(node.id)) * 4 + Number(prior.has(node.dutyId)) * 2 + Number(!!node.caseId);
    const anchor = [...roots].sort((a,b) => rank(b) - rank(a) || a.id.localeCompare(b.id))[0];
    return [{ group, names, anchor }];
  });
}

export function mapBoardPositions(groups: readonly MapBoardGroup[], boards: readonly WorkflowWhiteboardState[]) {
  const result: BoardCoordinates = {};
  const byDuty = new Map(boards.map(board => [board.rootDutyId, board]));
  for (const {group, anchor} of groups) {
    const permitted = new Set(group.nodes.map(node => node.id));
    const anchors = [...new Set(group.nodes.map(node => node.dutyId))].sort().filter(id => id !== anchor.dutyId);
    // After two constellations join, keep both layouts until the combined board is arranged.
    for (const id of [...anchors, anchor.dutyId]) {
      for (const {nodeId, x, y} of byDuty.get(id)?.positions ?? []) {
        if (permitted.has(nodeId)) result[nodeId] = {x,y};
      }
    }
  }
  return result;
}
