import type { WorkflowMapEdge } from "./staff-workflow-map";
import { boardCoordinateLimit, boardGutter, type BoardPoint } from "./staff-workflow-map-geometry";
import { mapNodeHeight, mapNodeWidth, type MapPosition } from "./staff-workflow-map-layout";

const pitchX = mapNodeWidth + boardGutter, pitchY = mapNodeHeight + boardGutter;
const targetAspectRatio = 4 / 3;
type Lane = { fixed: BoardPoint[]; rows: Map<number, string[]> };
export type BoardArrangement = { rootId: string; ids: string[]; coordinates: Record<string, BoardPoint> };

// Find the closest unoccupied point in this rank. Along a given horizontal
// line each card excludes an interval. The nearest opening can only change at
// the upper or lower edge of one of those intervals.
function nearestSpace(fixed: BoardPoint[], ideal: BoardPoint, floor: number): BoardPoint | undefined {
  const low = -boardCoordinateLimit, high = boardCoordinateLimit;
  const x = Math.min(high, Math.max(low, Math.round(ideal.x)));
  const y = Math.min(high, Math.max(low, Math.round(ideal.y)));
  if (fixed.every(p => Math.abs(p.y - y) >= pitchY || Math.abs(p.x - x) >= pitchX)) return { x, y };
  const heights = new Set([y]);
  for (const p of fixed) {
    for (const edge of [p.y - pitchY, p.y + pitchY]) {
      if (edge >= floor && edge <= high && edge >= low) heights.add(edge);
    }
  }
  let best: BoardPoint | undefined, bestDistance = Infinity;
  for (const top of [...heights].sort((a,b) => Math.abs(a - y) - Math.abs(b - y))) {
    const costY = (top - y) ** 2;
    if (costY >= bestDistance) break;
    let left = x, right = x;
    // fixed is sorted from left to right. Walk away from the desired point
    // until the entire card fits, including its standard collision clearance.
    for (let i = 0; i < fixed.length; i++) {
      const a = fixed[i], b = fixed[fixed.length - i - 1];
      if (Math.abs(a.y - top) < pitchY && Math.abs(a.x - right) < pitchX) right = a.x + pitchX;
      if (Math.abs(b.y - top) < pitchY && Math.abs(b.x - left) < pitchX) left = b.x - pitchX;
    }
    for (const candidate of [left, right]) {
      const distance = costY + (candidate - x) ** 2;
      if (candidate >= low && candidate <= high && distance < bestDistance) {
        bestDistance = distance;
        best = { x: candidate, y: top };
      }
    }
  }
  return best;
}

export function arrangeBoardBranch(
  rootId: string, edges: readonly WorkflowMapEdge[],
  lanes: ReadonlyMap<string, readonly MapPosition[]>,
): BoardArrangement | undefined {
  const raw = new Map<string, MapPosition>();
  for (const lane of lanes.values()) for (const p of lane) raw.set(p.node.id, p);
  const root = raw.get(rootId);
  if (!root || (root.node.kind !== "band" && root.node.kind !== "expense")) return;

  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.kind === "related") continue;
    const children = outgoing.get(edge.parentId);
    if (children) children.push(edge.childId);
    else outgoing.set(edge.parentId, [edge.childId]);
  }
  const depths = new Map([[rootId, 0]]);
  for (const [id, depth] of depths) {
    for (const child of outgoing.get(id) ?? []) if (!depths.has(child)) depths.set(child, depth + 1);
  }
  const ids = [...depths.keys()].filter(id => raw.has(id));
  const byNode = new Map<string, Lane>();
  const arrangedLanes: Lane[] = [];
  for (const points of lanes.values()) {
    const lane: Lane = { fixed: [], rows: new Map() };
    for (const p of points) {
      if (p.node.id === rootId || !depths.has(p.node.id)) lane.fixed.push({ x: p.left, y: p.top });
      byNode.set(p.node.id, lane);
    }
    lane.fixed.sort((a,b) => a.x - b.x);
    arrangedLanes.push(lane);
  }
  for (const id of ids) {
    if (id === rootId) continue;
    const rank = depths.get(id)!, lane = byNode.get(id)!;
    const row = lane.rows.get(rank);
    if (row) row.push(id);
    else lane.rows.set(rank, [id]);
  }

  const coordinates: Record<string, BoardPoint> = {};
  for (const lane of arrangedLanes) {
    // Category origins are independent. Other lanes start at their own header,
    // even if the selected band has been moved far down in its category.
    let top = lane === byNode.get(rootId) ? root.top + pitchY : boardGutter;
    for (const row of lane.rows.values()) {
      const columns = Math.min(row.length, Math.ceil(Math.sqrt(row.length * pitchY / pitchX * targetAspectRatio)));
      for (let start = 0; start < row.length; start += columns) {
        const count = Math.min(columns, row.length - start);
        let bottom = top;
        for (let i = 0; i < count; i++) {
          const id = row[start + i], original = raw.get(id)!;
          const ideal = { x: root.left + (i - (count - 1) / 2) * pitchX, y: top };
          const target = nearestSpace(lane.fixed, ideal, Math.min(top, boardCoordinateLimit));
          if (!target) return;
          if (original.left !== target.x || original.top !== target.y) coordinates[id] = target;
          const index = lane.fixed.findIndex(p => p.x > target.x);
          lane.fixed.splice(index < 0 ? lane.fixed.length : index, 0, target);
          bottom = Math.max(bottom, target.y);
        }
        top = bottom + pitchY;
      }
    }
  }
  return { rootId, ids, coordinates };
}
