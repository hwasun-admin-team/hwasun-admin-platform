import type { WorkflowMapEdge, WorkflowMapGraph, WorkflowMapNode } from "./staff-workflow-map";

export type WorkMapGroup = WorkflowMapGraph & { id: string; hasExpense: boolean; recorded: boolean };
export type MapFilter = "all" | "expense" | "general" | "unlinked";

export function workMapGroups(graph: WorkflowMapGraph) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const neighbours = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!nodes.has(edge.parentId) || !nodes.has(edge.childId)) continue;
    for (const [id, other] of [[edge.parentId, edge.childId], [edge.childId, edge.parentId]]) {
      const adjacent = neighbours.get(id);
      if (adjacent) adjacent.push(other);
      else neighbours.set(id, [other]);
    }
  }
  const byNode = new Map<string, WorkMapGroup>();
  const groups: WorkMapGroup[] = [];
  for (const start of graph.nodes) {
    if (byNode.has(start.id)) continue;
    const group: WorkMapGroup = { id: start.id, nodes: [], edges: [], recorded: false, hasExpense: false };
    const pending = [start.id];
    byNode.set(start.id, group);
    for (const id of pending) {
      const node = nodes.get(id)!;
      group.nodes.push(node);
      if (node.kind === "expense") group.hasExpense = true;
      for (const next of neighbours.get(id) ?? []) if (!byNode.has(next)) {
        byNode.set(next, group);
        pending.push(next);
      }
    }
    groups.push(group);
  }
  for (const edge of graph.edges) {
    const group = byNode.get(edge.parentId);
    if (group && group === byNode.get(edge.childId)) {
      group.edges.push(edge);
      if (edge.kind === "recorded") group.recorded = true;
    }
  }
  return groups.sort((a, b) => Number(b.hasExpense) - Number(a.hasExpense) || Number(b.recorded) - Number(a.recorded));
}

export function mapSearchText(value: string) { return value.normalize("NFKC").trim().toLocaleLowerCase("ko"); }
export function matchesMapSearch(node: WorkflowMapNode, query: string) {
  return !query || mapSearchText([node.title, node.section, node.assigneeName, node.date].filter(Boolean).join(" ")).includes(query);
}
export function matchesMapGroup(group: WorkMapGroup, filter: MapFilter) {
  if (filter === "expense") return group.hasExpense;
  if (filter === "general") return !group.hasExpense;
  if (filter === "unlinked") return !group.recorded && !group.hasExpense;
  return true;
}

export const mapNodeWidth = 162;
export const mapNodeHeight = 82;
const horizontalGap = 22;
const verticalGap = 30;
const padding = 16;

export type MapPosition = { node: WorkflowMapNode; left: number; top: number; row: number; column: number };
export type MapLine = { edge: WorkflowMapEdge; path: string; parent: WorkflowMapNode; child: WorkflowMapNode };
type DateFold = { key: string; title: string; targets: string; stored: boolean; total: number; shown: number };
export function layoutWorkMap(group: WorkMapGroup, day: string, occurrenceLimit: number, query: string, selectedId?: string,
  limits: Readonly<Record<string, number>> = {}) {
  const targetsByDate = new Map<string, string[]>();
  const parents = new Set<string>();
  const allNodes = new Map(group.nodes.map(node => [node.id, node]));
  for (const edge of group.edges) {
    parents.add(edge.parentId);
    if (edge.kind !== "recorded") continue;
    const targets = targetsByDate.get(edge.childId);
    if (targets) targets.push(edge.parentId); else targetsByDate.set(edge.childId, [edge.parentId]);
  }
  const series = new Map<string, { dates: WorkflowMapNode[]; targets: string[] }>();
  for (const node of group.nodes) {
    if (node.kind !== "occurrence" || parents.has(node.id)) continue;
    const targets = (targetsByDate.get(node.id) ?? []).sort();
    if (!node.scheduled && !targets.length) continue;
    // Two occurrences can share a fold only if they lead to the identical set of goal stages.
    const key = JSON.stringify([node.dutyId, node.childIndex ?? null, targets]);
    const existing = series.get(key);
    if (existing) existing.dates.push(node); else series.set(key, { dates: [node], targets });
  }
  const hidden = new Set<string>();
  const folds: DateFold[] = [];
  const distance = (date: string | undefined) => date ? Math.abs(Date.parse(date) - Date.parse(day)) : Infinity;
  for (const [key, { dates, targets }] of series) {
    if (dates.length <= occurrenceLimit) continue;
    dates.sort((a, b) => Number(!!query && matchesMapSearch(b, query)) - Number(!!query && matchesMapSearch(a, query))
      || distance(a.date) - distance(b.date) || a.id.localeCompare(b.id));
    const limit = limits[key] ?? occurrenceLimit;
    const omitted = dates.slice(limit).filter(node => node.id !== selectedId);
    for (const node of omitted) hidden.add(node.id);
    const targetNames = targets.map(id => {
      const stage = allNodes.get(id);
      const goal = stage && allNodes.get("duty:" + stage.dutyId);
      return [goal?.title, stage?.title].filter(Boolean).join(" › ");
    });
    folds.push({ key, title: dates[0].title, targets: targetNames.join(" · "), total: dates.length,
      shown: dates.length - omitted.length, stored: !!targets.length });
  }
  const visible = group.nodes.filter(node => !hidden.has(node.id));
  const edges = group.edges.filter(edge => !hidden.has(edge.parentId) && !hidden.has(edge.childId));
  const nodes = new Map(visible.map(node => [node.id, node]));
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const pendingParents = new Map(visible.map(node => [node.id, 0]));
  for (const edge of edges) {
    const child = nodes.get(edge.childId);
    if (!child || child.kind === "expense" || edge.parentId === child.id) continue;
    const targets = outgoing.get(edge.parentId);
    if (targets) targets.push(child.id); else outgoing.set(edge.parentId, [child.id]);
    const parents = incoming.get(child.id);
    if (parents) parents.push(edge.parentId); else incoming.set(child.id, [edge.parentId]);
    pendingParents.set(child.id, (pendingParents.get(child.id) ?? 0) + 1);
  }
  const queue = visible.filter(node => !pendingParents.get(node.id)).map(node => node.id);
  const rowById = new Map<string, number>();
  if (group.hasExpense) for (const id of queue) if (nodes.get(id)?.kind !== "expense") rowById.set(id, 1);
  let start = 0;
  const visited = new Set<string>();
  // Normally a DAG; older records can still contain a cycle. Keep those links visible.
  let fallback = 0;
  while (visited.size < visible.length) {
    if (start === queue.length) {
      while (visited.has(visible[fallback].id)) fallback++;
      queue.push(visible[fallback].id);
    }
    while (start < queue.length) {
      const id = queue[start++];
      if (visited.has(id)) continue;
      visited.add(id);
      const row = rowById.get(id) ?? 0;
      for (const childId of outgoing.get(id) ?? []) {
        if (visited.has(childId)) continue;
        rowById.set(childId, Math.max(rowById.get(childId) ?? 0, row + 1));
        const remaining = pendingParents.get(childId)! - 1;
        pendingParents.set(childId, remaining);
        if (!remaining) queue.push(childId);
      }
    }
  }
  const rows: WorkflowMapNode[][] = [];
  for (const node of visible) (rows[rowById.get(node.id) ?? 0] ??= []).push(node);
  const slots = new Map<string, number>();
  const width = Math.max(1, ...rows.map(row => row.length)) * (mapNodeWidth + horizontalGap) - horizontalGap + 2 * padding;
  const positions: MapPosition[] = [];
  rows.forEach((row, depth) => {
    const parentPosition = (node: WorkflowMapNode) => {
      const parents = incoming.get(node.id) ?? [];
      const previous = parents.flatMap(id => slots.has(id) ? [slots.get(id)!] : []);
      return previous.length ? previous.reduce((a, b) => a + b, 0) / previous.length : 0;
    };
    row.sort((a, b) => parentPosition(a) - parentPosition(b) || Number(a.scheduled) - Number(b.scheduled)
      || (a.date ?? "").localeCompare(b.date ?? ""));
    const leftMargin = (width - (row.length * (mapNodeWidth + horizontalGap) - horizontalGap)) / 2;
    row.forEach((node, column) => {
      const left = leftMargin + column * (mapNodeWidth + horizontalGap);
      slots.set(node.id, left);
      positions.push({ node, left, top: padding + depth * (mapNodeHeight + verticalGap), row: depth, column });
    });
  });
  const points = new Map(positions.map(point => [point.node.id, point]));
  const lines: MapLine[] = edges.flatMap(edge => {
    const parent = points.get(edge.parentId), child = points.get(edge.childId);
    if (!parent || !child) return [];
    const x1 = parent.left + mapNodeWidth / 2, x2 = child.left + mapNodeWidth / 2;
    const y1 = parent.top + mapNodeHeight, y2 = child.top;
    const middle = (y2 - y1) / 2;
    // Links that return to an existing expense root run around the side of that card.
    const path = y2 < y1
      ? `M ${x1} ${y1} C ${x1 + mapNodeWidth} ${y1 + 28}, ${x2 + mapNodeWidth} ${y2 - 15}, ${x2 + mapNodeWidth / 2} ${y2 + 22}`
      : `M ${x1} ${y1} C ${x1} ${y1 + middle}, ${x2} ${y2 - middle}, ${x2} ${y2}`;
    return [{ edge, path, parent: parent.node, child: child.node }];
  });
  return { positions, lines, width, height: rows.length * (mapNodeHeight + verticalGap) - verticalGap + 2 * padding,
    hiddenCount: hidden.size, folds };
}
