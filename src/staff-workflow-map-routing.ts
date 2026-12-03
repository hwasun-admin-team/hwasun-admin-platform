import type { WorkflowMapEdge, WorkflowMapNode } from "./staff-workflow-map";

export const mapNodeWidth = 162;
export const mapNodeHeight = 82;
export type BoardPoint = { x: number; y: number };
export type MapPosition = { node: WorkflowMapNode; left: number; top: number; row: number; column: number };
export type MapLine = { edge: WorkflowMapEdge; path: string; parent: WorkflowMapNode; child: WorkflowMapNode };

const clearance = 6;
type Obstacle = { left: number; right: number; top: number; bottom: number };
const same = (a: BoardPoint, b: BoardPoint) => a.x === b.x && a.y === b.y;
type ClearSegment = (a: BoardPoint, b: BoardPoint) => boolean;
function makeSegmentCheck(obstacles: readonly Obstacle[]): ClearSegment {
  const rows = new Map<number, Obstacle[]>(),
    columns = new Map<number, Obstacle[]>();
  function index(map: Map<number, Obstacle[]>, start: number, end: number, size: number, rect: Obstacle) {
    for (let i = Math.floor(start / size); i <= Math.floor(end / size); i++) {
      const group = map.get(i);
      if (group) group.push(rect);
      else map.set(i, [rect]);
    }
  }
  for (const rect of obstacles) {
    index(rows, rect.top, rect.bottom, mapNodeHeight, rect);
    index(columns, rect.left, rect.right, mapNodeWidth, rect);
  }
  return (a, b) => {
    const horizontal = a.y === b.y;
    const candidates = horizontal
      ? rows.get(Math.floor(a.y / mapNodeHeight))
      : columns.get(Math.floor(a.x / mapNodeWidth));
    const minX = Math.min(a.x, b.x),
      maxX = Math.max(a.x, b.x),
      minY = Math.min(a.y, b.y),
      maxY = Math.max(a.y, b.y);
    return !candidates?.some((rect) => minX < rect.right && maxX > rect.left && minY < rect.bottom && maxY > rect.top);
  };
}

// Continuous empty strips let a long link cross many rows without searching every card boundary.
function openLanes(ranges: [number, number][]) {
  if (!ranges.length) return [];
  ranges.sort((a, b) => a[0] - b[0]);
  const lanes = [ranges[0][0] - clearance];
  let end = ranges[0][1];
  for (const [from, to] of ranges.slice(1)) {
    if (from > end) lanes.push((end + from) / 2);
    end = Math.max(end, to);
  }
  lanes.push(end + clearance);
  return lanes;
}

function viaLanes(a: BoardPoint, b: BoardPoint, xs: number[], ys: number[], clear: ClearSegment) {
  const nearest = (values: number[], position: number, valid: (value: number) => boolean) => {
    let best: number | undefined;
    for (const v of values)
      if ((best === undefined || Math.abs(v - position) < Math.abs(best - position)) && valid(v)) best = v;
    return best;
  };
  const aY = nearest(ys, a.y, (y) => clear(a, { x: a.x, y })),
    bY = nearest(ys, b.y, (y) => clear(b, { x: b.x, y }));
  const aX = nearest(xs, a.x, (x) => clear(a, { x, y: a.y })),
    bX = nearest(xs, b.x, (x) => clear(b, { x, y: b.y }));
  const candidates: BoardPoint[][] = [];
  if (aY !== undefined && bY !== undefined) {
    const x = nearest(xs, (a.x + b.x) / 2, () => true)!;
    candidates.push([a, { x: a.x, y: aY }, { x, y: aY }, { x, y: bY }, { x: b.x, y: bY }, b]);
  }
  if (aX !== undefined && bX !== undefined) {
    const y = nearest(ys, (a.y + b.y) / 2, () => true)!;
    candidates.push([a, { x: aX, y: a.y }, { x: aX, y }, { x: bX, y }, { x: bX, y: b.y }, b]);
  }
  if (aY !== undefined && bX !== undefined)
    candidates.push([a, { x: a.x, y: aY }, { x: bX, y: aY }, { x: bX, y: b.y }, b]);
  if (aX !== undefined && bY !== undefined)
    candidates.push([a, { x: aX, y: a.y }, { x: aX, y: bY }, { x: b.x, y: bY }, b]);
  const length = (path: BoardPoint[]) =>
    path.reduce((n, p, i) => (i ? n + Math.abs(p.x - path[i - 1].x) + Math.abs(p.y - path[i - 1].y) : n), 0);
  const shortest = candidates.sort((left, right) => length(left) - length(right))[0];
  return shortest && length(shortest) <= 2 * (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) + mapNodeWidth
    ? shortest
    : undefined;
}
function compact(points: BoardPoint[]) {
  const path: BoardPoint[] = [];
  for (const point of points) {
    const last = path.at(-1),
      prior = path.at(-2);
    if (last && same(last, point)) continue;
    if (prior && last && ((prior.x === last.x && last.x === point.x) || (prior.y === last.y && last.y === point.y)))
      path.pop();
    path.push(point);
  }
  return path;
}

// Search the obstacle boundaries only if the short orthogonal connectors are blocked.
function detour(start: BoardPoint, end: BoardPoint, obstacles: readonly Obstacle[], clear: ClearSegment): BoardPoint[] {
  const xs = [...new Set([start.x, end.x, ...obstacles.flatMap((o) => [o.left, o.right])])].sort((a, b) => a - b);
  const ys = [...new Set([start.y, end.y, ...obstacles.flatMap((o) => [o.top, o.bottom])])].sort((a, b) => a - b);
  const columns = xs.length;
  const key = (p: BoardPoint) => ys.indexOf(p.y) * columns + xs.indexOf(p.x);
  const from = key(start),
    to = key(end),
    queue = [from],
    previous = new Map<number, number>([[from, -1]]);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i],
      x = id % columns,
      y = Math.floor(id / columns);
    if (id === to) break;
    const current = { x: xs[x], y: ys[y] };
    const neighbours = [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ].filter(([col, row]) => col >= 0 && col < columns && row >= 0 && row < ys.length);
    neighbours.sort(
      ([a, b], [c, d]) =>
        Math.abs(xs[a] - end.x) + Math.abs(ys[b] - end.y) - Math.abs(xs[c] - end.x) - Math.abs(ys[d] - end.y),
    );
    for (const [col, row] of neighbours) {
      const next = row * columns + col;
      if (previous.has(next) || !clear(current, { x: xs[col], y: ys[row] })) continue;
      previous.set(next, id);
      queue.push(next);
    }
  }
  const path: BoardPoint[] = [];
  for (let id = to; previous.has(id); id = previous.get(id)!)
    path.push({ x: xs[id % columns], y: ys[Math.floor(id / columns)] });
  return compact(path.reverse());
}

export function routeBoard(
  points: readonly MapPosition[],
  edges: readonly WorkflowMapEdge[],
): (MapLine & { via: BoardPoint[] })[] {
  const byId = new Map(points.map((point) => [point.node.id, point]));
  const obstacles = points.map((p) => ({
    left: p.left - clearance,
    top: p.top - clearance,
    right: p.left + mapNodeWidth + clearance,
    bottom: p.top + mapNodeHeight + clearance,
  }));
  const clear = makeSegmentCheck(obstacles);
  const xLanes = openLanes(obstacles.map((o) => [o.left, o.right])),
    yLanes = openLanes(obstacles.map((o) => [o.top, o.bottom]));
  const outgoing = new Map<string, WorkflowMapEdge[]>(),
    incoming = new Map<string, WorkflowMapEdge[]>();
  for (const edge of edges) {
    const from = outgoing.get(edge.parentId),
      to = incoming.get(edge.childId);
    if (from) from.push(edge);
    else outgoing.set(edge.parentId, [edge]);
    if (to) to.push(edge);
    else incoming.set(edge.childId, [edge]);
  }
  for (const list of outgoing.values())
    list.sort((a, b) => {
      const left = byId.get(a.childId),
        right = byId.get(b.childId);
      return left && right ? left.left - right.left || left.top - right.top : 0;
    });
  for (const list of incoming.values())
    list.sort((a, b) => {
      const left = byId.get(a.parentId),
        right = byId.get(b.parentId);
      return left && right ? left.left - right.left || left.top - right.top : 0;
    });
  // Keep parallel runs in separate lanes when there is clearance between two ranks.
  const tracks = new Map<string, [number, number][]>();
  function track(a: BoardPoint, b: BoardPoint) {
    const horizontal = a.y === b.y;
    return {
      key: (horizontal ? "h" : "v") + Math.round(horizontal ? a.y : a.x),
      low: Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y),
      high: Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y),
    };
  }
  const port = (list: WorkflowMapEdge[], edge: WorkflowMapEdge, size: number) => {
    const spread = Math.min(size - 20, 14 * (list.length - 1));
    return size / 2 + (list.length > 1 ? list.indexOf(edge) / (list.length - 1) - 0.5 : 0) * spread;
  };
  return edges.flatMap((edge) => {
    const parent = byId.get(edge.parentId),
      child = byId.get(edge.childId);
    if (!parent || !child) return [];
    const down =
      child.top >= parent.top + mapNodeHeight + 2 * clearance ||
      parent.top >= child.top + mapNodeHeight + 2 * clearance;
    const sign = down ? Math.sign(child.top - parent.top) : Math.sign(child.left - parent.left) || 1;
    const a = down
      ? {
          x: parent.left + port(outgoing.get(edge.parentId)!, edge, mapNodeWidth),
          y: parent.top + (sign > 0 ? mapNodeHeight : 0),
        }
      : {
          x: parent.left + (sign > 0 ? mapNodeWidth : 0),
          y: parent.top + port(outgoing.get(edge.parentId)!, edge, mapNodeHeight),
        };
    const b = down
      ? {
          x: child.left + port(incoming.get(edge.childId)!, edge, mapNodeWidth),
          y: child.top + (sign > 0 ? 0 : mapNodeHeight),
        }
      : {
          x: child.left + (sign > 0 ? 0 : mapNodeWidth),
          y: child.top + port(incoming.get(edge.childId)!, edge, mapNodeHeight),
        };
    const start = { x: a.x + (down ? 0 : sign * clearance), y: a.y + (down ? sign * clearance : 0) };
    const end = { x: b.x - (down ? 0 : sign * clearance), y: b.y - (down ? sign * clearance : 0) };
    const candidates: BoardPoint[][] = [];
    for (const fraction of [0.5, 0.24, 0.76, 0.1, 0.9]) {
      const x = start.x + fraction * (end.x - start.x),
        y = start.y + fraction * (end.y - start.y);
      const vertical = [start, { x: start.x, y }, { x: end.x, y }, end];
      const horizontal = [start, { x, y: start.y }, { x, y: end.y }, end];
      candidates.push(down ? vertical : horizontal, down ? horizontal : vertical);
    }
    candidates.push([start, { x: start.x, y: end.y }, end], [start, { x: end.x, y: start.y }, end]);
    let middle: BoardPoint[] | undefined,
      best = Infinity;
    for (const candidate of candidates) {
      if (!candidate.every((p, i) => !i || clear(candidate[i - 1], p))) continue;
      let overlap = 0;
      for (let i = 1; i < candidate.length; i++) {
        const { key, low, high } = track(candidate[i - 1], candidate[i]);
        for (const [from, to] of tracks.get(key) ?? [])
          overlap += Math.max(0, Math.min(high, to) - Math.max(low, from));
      }
      if (overlap < best) {
        middle = candidate;
        best = overlap;
      }
      if (best === 0) break;
    }
    middle ??= viaLanes(start, end, xLanes, yLanes, clear) ?? detour(start, end, obstacles, clear);
    const via = compact([a, ...middle, b]);
    for (let i = 1; i < via.length; i++) {
      const { key, low, high } = track(via[i - 1], via[i]);
      const runs = tracks.get(key);
      if (runs) runs.push([low, high]);
      else tracks.set(key, [[low, high]]);
    }
    return [
      {
        edge,
        parent: parent.node,
        child: child.node,
        via,
        path: via.map((p, i) => (i ? "L" : "M") + p.x + " " + p.y).join(" "),
      },
    ];
  });
}
