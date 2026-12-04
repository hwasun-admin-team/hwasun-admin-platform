import type { WorkflowMapEdge, WorkflowMapNode } from "./staff-workflow-map";
import type { MapClassifications } from "./staff-workflow-map-categories";
import { applyChartOrder, type ChartOrder, type ChartPeerGroup } from "./staff-workflow-chart-order";
import { mapNodeHeight, mapNodeWidth, type MapPosition } from "./staff-workflow-map-layout";

export type ChartOrientation = "horizontal" | "vertical";
type ChartOptions = {
  orientation?: ChartOrientation;
  order?: ChartOrder;
  classification?: MapClassifications;
  allEdges?: readonly WorkflowMapEdge[];
};

const rankGap = 48;
const siblingGap = 22;
const padding = 18;

// Each node has one layout parent. Keep all the other links for the router.
// Prefer the actual workflow owner over references to a stage in another duty.
// A disjoint set prevents a legacy link cycle from becoming a layout cycle.
function chartParents(edges: readonly WorkflowMapEdge[]) {
  const parents = new Map<string, string>();
  const representative = new Map<string, string>();
  function root(id: string) {
    let next = id;
    while (representative.has(next)) next = representative.get(next)!;
    while (id !== next) {
      const parent = representative.get(id)!;
      representative.set(id, next);
      id = parent;
    }
    return next;
  }
  for (const recorded of [false, true]) {
    for (const edge of edges) {
      if (edge.kind === "related" || (edge.kind === "recorded") !== recorded || parents.has(edge.childId)) continue;
      const source = root(edge.parentId), target = root(edge.childId);
      if (source === target) continue;
      representative.set(target, source);
      parents.set(edge.childId, edge.parentId);
    }
  }
  return parents;
}

function firstRank(node: WorkflowMapNode) {
  if (node.kind === "stage") return 1;
  if (node.kind === "dot" || node.kind === "occurrence") return 2;
  return 0;
}

export function layoutHierarchy(points: readonly MapPosition[], edges: readonly WorkflowMapEdge[], options: ChartOptions = {}) {
  const byId = new Map(points.map((point) => [point.node.id, point]));
  const parents = chartParents(options.allEdges ?? edges);
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  // The projection emits stage edges in workflow position order and DOT edges in
  // checklist order. Neither title changes nor whiteboard moves affect this order.
  for (const [id, parent] of parents) {
    if (!byId.has(id) || !byId.has(parent)) continue;
    const list = children.get(parent);
    if (list) list.push(id);
    else children.set(parent, [id]);
  }
  for (const { node } of points) {
    const owner = parents.get(node.id);
    if (owner === undefined || !byId.has(owner)) roots.push(node.id);
  }

  const slots = new Map<string, ChartPeerGroup>();
  function orderSiblings(ids: string[]) {
    const groups = new Map<string, number[]>();
    ids.forEach((id, index) => {
      const node = byId.get(id)!.node;
      if (node.kind === "occurrence") return;
      const kind = node.kind === "expense" ? "band" : node.kind;
      const section = options.classification?.get(id)?.sectionKey ?? node.section ?? "";
      const key = JSON.stringify([section, parents.get(id) ?? null, kind]);
      const group = groups.get(key);
      if (group) group.push(index);
      else groups.set(key, [index]);
    });
    for (const [key, indices] of groups) {
      if (indices.length < 2) continue;
      const ordered = applyChartOrder(indices.map((i) => ids[i]), options.order?.[key]);
      const slot = { key, ids: ordered };
      indices.forEach((i, n) => {
        ids[i] = ordered[n];
        slots.set(ordered[n], slot);
      });
    }
  }
  orderSiblings(roots);
  for (const list of children.values()) orderSiblings(list);

  // Allocate an uninterrupted run of leaf slots to each subtree. Moving a
  // stage among siblings moves its entire group of DOTs with it.
  const order: string[] = [];
  const ranks = new Map<string, number>();
  const stack = [...roots].reverse();
  let nextLeaf = 0;
  const centers = new Map<string, number>();
  while (stack.length) {
    const id = stack.pop()!;
    const node = byId.get(id)!.node;
    const owner = parents.get(id);
    const parent = owner === undefined ? undefined : byId.get(owner)?.node;
    const directDot = node.kind === "dot" && (parent?.kind === "band" || parent?.kind === "expense");
    const rank = parent ? ranks.get(parent.id)! + (directDot ? 2 : 1) : firstRank(node);
    ranks.set(id, rank);
    order.push(id);
    const list = children.get(id);
    if (list) {
      for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
    } else centers.set(id, nextLeaf++);
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i], list = children.get(id);
    if (list) centers.set(id, (centers.get(list[0])! + centers.get(list[list.length - 1])!) / 2);
  }

  const horizontal = options.orientation !== "vertical";
  // Category areas follow the original board order even when a moved subtree
  // contains the first visible card of a neighboring section.
  const positions = points.map((point) => {
    const id = point.node.id;
    const rank = ranks.get(id)!, slot = centers.get(id)!;
    const column = horizontal ? rank : slot;
    const row = horizontal ? slot : rank;
    return {
      ...point,
      row,
      column,
      left: padding + Math.round(column * (mapNodeWidth + (horizontal ? rankGap : siblingGap))),
      top: padding + Math.round(row * (mapNodeHeight + (horizontal ? siblingGap : rankGap))),
    };
  });
  return { positions, slots };
}
