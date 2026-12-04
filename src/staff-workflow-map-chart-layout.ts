import {
  mapNodeHeight,
  mapNodeWidth,
  workMapGroups,
  type MapPosition,
} from "./staff-workflow-map-layout";
import type { WorkflowMapEdge } from "./staff-workflow-map";
import { visibleRect, type WorldRect } from "./staff-workflow-map-camera";

export type ChartFrame = WorldRect & { id: string };
const gap = 22,
  levelGap = 44,
  framePad = 18;

// Let each node follow its children while keeping the order of timeline stages.
// A shared descendant is anchored to one branch; its other relationships are
// still drawn. Back-edges in older records never become hierarchy parents.
export function layoutHierarchy(
  points: MapPosition[],
  edges: WorkflowMapEdge[],
) {
  const base = new Map(points.map((point) => [point.node.id, point]));
  const groups = workMapGroups({
    nodes: points.map((point) => point.node),
    edges,
  });
  const frames: ChartFrame[] = [],
    positions: MapPosition[] = [],
    singles: MapPosition[] = [];
  const levels = new Map<string, string>();
  let top = framePad;
  for (const group of groups) {
    if (!group.edges.length) {
      singles.push(base.get(group.nodes[0].id)!);
      continue;
    }
    const parent = new Map<string, MapPosition>();
    for (const edge of group.edges) {
      const from = base.get(edge.parentId)!,
        to = base.get(edge.childId)!;
      if (edge.kind === "related" || from.row >= to.row) continue;
      const previous = parent.get(edge.childId);
      if (!previous || previous.row < from.row) parent.set(edge.childId, from);
    }
    const children = new Map<string, string[]>();
    for (const [id, owner] of parent) {
      const list = children.get(owner.node.id);
      if (list) list.push(id);
      else children.set(owner.node.id, [id]);
    }
    const groupPoints = group.nodes
      .map((node) => base.get(node.id)!)
      .sort((a, b) => a.row - b.row || a.column - b.column);
    const depth = new Map<string, number>(),
      rows: MapPosition[][] = [];
    for (const p of groupPoints) {
      const owner = parent.get(p.node.id);
      const level = owner ? 1 + depth.get(owner.node.id)! : 0;
      depth.set(p.node.id, level);
      levels.set(
        p.node.id,
        level === 0
          ? "관"
          : level === 1
            ? "항"
            : level === 2
              ? "목"
              : "목 · " + (level + 1) + "단계",
      );
      (rows[level] ??= []).push(p);
    }
    const xs = new Map<string, number>(),
      spacing = mapNodeWidth + gap;
    for (let level = rows.length - 1; level >= 0; level--) {
      const row = rows[level];
      const ideals = row.map((p, i) => {
        const columns = (children.get(p.node.id) ?? []).map(
          (id) => xs.get(id)!,
        );
        return columns.length
          ? (Math.min(...columns) + Math.max(...columns)) / 2
          : (i - (row.length - 1) / 2) * spacing;
      });
      // Siblings without descendants can use the neighboring branch's spacing.
      // They should not displace an anchored parent just to recenter a leaf.
      const anchors = row.flatMap((p, i) =>
        children.has(p.node.id) ? [i] : [],
      );
      for (let n = 0; n < anchors.length; n++) {
        const at = anchors[n],
          next = anchors[n + 1];
        if (!n)
          for (let i = 0; i < at; i++)
            ideals[i] = ideals[at] - (at - i) * spacing;
        if (next === undefined) {
          for (let i = at + 1; i < row.length; i++)
            ideals[i] = ideals[at] + (i - at) * spacing;
        } else {
          for (let i = at + 1; i < next; i++)
            ideals[i] =
              ideals[at] +
              ((ideals[next] - ideals[at]) * (i - at)) / (next - at);
        }
      }
      // Pool adjacent overlapping groups about their mean. This keeps parents
      // centered over children without moving a whole row far to one side.
      const blocks: {
        start: number;
        end: number;
        sum: number;
        mean: number;
      }[] = [];
      for (let i = 0; i < ideals.length; i++) {
        const value = ideals[i] - i * spacing;
        blocks.push({ start: i, end: i, sum: value, mean: value });
        while (blocks.length > 1) {
          const end = blocks.at(-1)!,
            prev = blocks.at(-2)!;
          if (prev.mean <= end.mean) break;
          prev.end = end.end;
          prev.sum += end.sum;
          prev.mean = prev.sum / (prev.end - prev.start + 1);
          blocks.pop();
        }
      }
      for (const block of blocks)
        for (let i = block.start; i <= block.end; i++)
          xs.set(row[i].node.id, block.mean + i * spacing);
    }
    const minimum = Math.min(...xs.values());
    const branch = groupPoints.map((p) => ({
      ...p,
      left: Math.round(xs.get(p.node.id)! - minimum) + framePad,
      row: depth.get(p.node.id)!,
      top: top + depth.get(p.node.id)! * (mapNodeHeight + levelGap),
    }));
    positions.push(...branch);
    const area = visibleRect(branch);
    frames.push({
      id: group.id,
      x: area.x - framePad,
      y: area.y - framePad,
      width: area.width + 2 * framePad,
      height: area.height + 2 * framePad,
    });
    top = area.y + area.height + 3 * framePad + 12;
  }
  singles.forEach((p, i) => {
    levels.set(p.node.id, "독립");
    positions.push({
      ...p,
      row: 0,
      column: i % 3,
      left: framePad + (i % 3) * (mapNodeWidth + gap),
      top: top + Math.floor(i / 3) * (mapNodeHeight + gap),
    });
  });
  return { positions, frames, levels };
}
