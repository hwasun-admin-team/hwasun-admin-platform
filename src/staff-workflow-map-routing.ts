import type { WorkflowMapEdge, WorkflowMapNode } from "./staff-workflow-map";
import type { ChartOrientation } from "./staff-workflow-map-chart-layout";

import {
  curveEnters,
  cubicPath,
  roundedRoute,
  type Cubic,
  type Obstacle,
  type BoardPoint,
} from "./staff-workflow-map-curves";
export type { BoardPoint } from "./staff-workflow-map-curves";

export const mapNodeWidth = 162;
export const mapNodeHeight = 82;
export type MapPosition = {
  node: WorkflowMapNode;
  left: number;
  top: number;
  row: number;
  column: number;
};
export type MapLine = {
  edge: WorkflowMapEdge;
  path: string;
  parent: WorkflowMapNode;
  child: WorkflowMapNode;
};

const clearance = 6;
const same = (a: BoardPoint, b: BoardPoint) => a.x === b.x && a.y === b.y;
type ClearSegment = (a: BoardPoint, b: BoardPoint, except?: Obstacle) => boolean;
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
  return (a, b, except) => {
    const horizontal = a.y === b.y;
    const candidates = horizontal
      ? rows.get(Math.floor(a.y / mapNodeHeight))
      : columns.get(Math.floor(a.x / mapNodeWidth));
    const minX = Math.min(a.x, b.x),
      maxX = Math.max(a.x, b.x),
      minY = Math.min(a.y, b.y),
      maxY = Math.max(a.y, b.y);
    return !candidates?.some(
      (rect) => rect !== except && minX < rect.right && maxX > rect.left && minY < rect.bottom && maxY > rect.top,
    );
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
  return candidates.sort((left, right) => length(left) - length(right))[0];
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

type MapMode = "board" | "chart";
type Side = "left" | "right" | "top" | "bottom";
const normal = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
} as const;
function nodeBox(p: MapPosition): Obstacle {
  return {
    left: p.left,
    top: p.top,
    right: p.left + mapNodeWidth,
    bottom: p.top + mapNodeHeight,
  };
}
function facingSides(from: Obstacle, to: Obstacle): [Side, Side][] {
  const dx = to.left - from.left,
    dy = to.top - from.top;
  const h: [Side, Side] = dx < 0 ? ["left", "right"] : ["right", "left"];
  const v: [Side, Side] = dy < 0 ? ["top", "bottom"] : ["bottom", "top"];
  const gapX = Math.max(to.left - from.right, from.left - to.right);
  const gapY = Math.max(to.top - from.bottom, from.top - to.bottom);
  const [first, second] = gapY > 0 && (gapX <= 0 || Math.abs(dy) * 1.5 >= Math.abs(dx)) ? [v, h] : [h, v];
  return [
    first,
    [first[0], second[1]],
    [second[0], first[1]],
    second,
    [second[0], second[0]],
    [second[1], second[1]],
    [first[0], first[0]],
    [first[1], first[1]],
  ];
}
// Intersect both ports' visible rays, then subtract only the boxes in between.
// An unrelated card elsewhere on a row cannot rule out a two-turn route here.
function oneLane(a: BoardPoint, b: BoardPoint, from: Side, to: Side, limits: Obstacle, ordered: readonly Obstacle[]) {
  const horizontal = normal[from].x !== 0;
  const lo = horizontal ? "left" : "top",
    hi = horizontal ? "right" : "bottom";
  const crossLo = horizontal ? "top" : "left",
    crossHi = horizontal ? "bottom" : "right";
  const along = horizontal ? "x" : "y",
    cross = horizontal ? "y" : "x";
  const u = a[along],
    v = b[along],
    first = a[cross],
    last = b[cross],
    wanted = (u + v) / 2;
  let low = limits[lo],
    high = limits[hi];
  function restrict(origin: number, across: number, sign: number, box: Obstacle) {
    if (sign > 0) low = Math.max(low, origin);
    else high = Math.min(high, origin);
    if (across <= box[crossLo] || across >= box[crossHi]) return;
    if (sign > 0 && box[hi] > origin) high = Math.min(high, box[lo]);
    if (sign < 0 && box[lo] < origin) low = Math.max(low, box[hi]);
  }
  for (const box of ordered) {
    restrict(u, first, normal[from][along], box);
    restrict(v, last, normal[to][along], box);
    if (low > high) return;
  }
  let cursor = low,
    best: number | undefined;
  const min = Math.min(first, last),
    max = Math.max(first, last);
  const consider = (end: number) => {
    const value = Math.max(cursor, Math.min(wanted, end));
    if (best === undefined || Math.abs(value - wanted) < Math.abs(best - wanted)) best = value;
  };
  for (const box of ordered) {
    if (box[lo] > high) break;
    if (box[crossLo] >= max || box[crossHi] <= min || box[hi] < cursor) continue;
    if (box[lo] >= cursor) consider(box[lo]);
    cursor = Math.max(cursor, box[hi]);
    if (cursor > high) break;
  }
  if (cursor <= high) consider(high);
  return best;
}
function port(box: Obstacle, side: Side, slot: number): BoardPoint {
  const w = box.right - box.left,
    h = box.bottom - box.top;
  const offset = (size: number) => Math.max(-size / 2 + 8, Math.min(size / 2 - 8, slot));
  if (side === "top" || side === "bottom") return { x: box.left + w / 2 + offset(w), y: box[side] };
  return { x: box[side], y: box.top + h / 2 + offset(h) };
}
const towards = (a: BoardPoint, side: Side, length: number): BoardPoint => ({
  x: a.x + normal[side].x * length,
  y: a.y + normal[side].y * length,
});
function directCurve(a: BoardPoint, b: BoardPoint, from: Side, to: Side, limits?: Obstacle): Cubic {
  const opposite = normal[from].x === -normal[to].x && normal[from].y === -normal[to].y;
  const length = Math.max(8, Math.min(150, Math.hypot(b.x - a.x, b.y - a.y) * 0.44));
  const control = (p: BoardPoint, q: BoardPoint, side: Side) => {
    const projected = (q.x - p.x) * normal[side].x + (q.y - p.y) * normal[side].y;
    // The handles of an S-curve should not fold past one another across a narrow gap.
    const handle = opposite && projected > 0 ? Math.min(length, projected * 0.5) : length;
    const c = towards(p, side, handle);
    if (limits) {
      c.x = Math.max(limits.left, Math.min(limits.right, c.x));
      c.y = Math.max(limits.top, Math.min(limits.bottom, c.y));
    }
    return c;
  };
  return [a, control(a, b, from), control(b, a, to), b];
}
type RoutedLine = MapLine & {
  via: BoardPoint[];
  fromSlot: number;
  toSlot: number;
  direction: Side;
  from: Side;
  to: Side;
};
function portSide(point: BoardPoint, box: Obstacle): Side {
  if (point.x === box.left) return "left";
  if (point.x === box.right) return "right";
  return point.y === box.top ? "top" : "bottom";
}
export function dragBoardPath(line: RoutedLine, parent: MapPosition, child: MapPosition) {
  const a = nodeBox(parent),
    b = nodeBox(child);
  const preferred = facingSides(a, b)[0];
  const [from, to] = line.direction === preferred[0] ? [line.from, line.to] : preferred;
  return cubicPath(directCurve(port(a, from, line.fromSlot), port(b, to, line.toSlot), from, to));
}
export function routeBoard(
  points: readonly MapPosition[],
  edges: readonly WorkflowMapEdge[],
  mode: MapMode = "board",
  orientation: ChartOrientation = "horizontal",
): RoutedLine[] {
  if (!points.length || !edges.length) return [];
  const byId = new Map(points.map((point) => [point.node.id, nodeBox(point)]));
  const nodes = new Map(points.map((point) => [point.node.id, point.node]));
  const boxes = [...byId.values()];
  const obstacles = boxes.map((b) => ({
    left: b.left - clearance,
    right: b.right + clearance,
    top: b.top - clearance,
    bottom: b.bottom + clearance,
  }));
  const padded = new Map(boxes.map((box, i) => [box, obstacles[i]]));
  const limits = {
    left: Math.min(0, ...points.map((p) => p.left - 14)),
    right: Math.max(...points.map((p) => p.left + mapNodeWidth + 14)),
    top: Math.min(0, ...points.map((p) => p.top - 14)),
    bottom: Math.max(...points.map((p) => p.top + mapNodeHeight + 14)),
  };
  const byX = [...obstacles].sort((a, b) => a.left - b.left);
  const byY = [...obstacles].sort((a, b) => a.top - b.top);
  const clear = makeSegmentCheck(obstacles),
    xLanes = openLanes(obstacles.map((o) => [o.left, o.right])),
    yLanes = openLanes(obstacles.map((o) => [o.top, o.bottom]));
  if (mode === "chart") {
    // Adjacent ranks share a central trunk. Peers on the same rank connect
    // along the other axis, including peers split into different category areas.
    const horizontalChart = orientation === "horizontal";
    const origin = horizontalChart ? "left" : "top";
    const size = horizontalChart ? mapNodeWidth : mapNodeHeight;
    const ranks = [...new Set(points.map((point) => point[origin]))].sort((a, b) => a - b);
    const trunks = new Map<number, number>();
    for (let i = 1; i < ranks.length; i++) {
      if (ranks[i] - ranks[i - 1] > size + 2 * clearance)
        trunks.set(ranks[i - 1], (ranks[i - 1] + size + ranks[i]) / 2);
    }
    return edges.flatMap((edge) => {
      const source = byId.get(edge.parentId),
        target = byId.get(edge.childId);
      if (!source || !target) return [];
      const differentRank = Math.abs(target[origin] - source[origin]) >= size + 2 * clearance;
      const horizontal = differentRank ? horizontalChart : !horizontalChart;
      const forward = horizontal ? target.left >= source.left : target.top >= source.top;
      const from: Side = horizontal ? (forward ? "right" : "left") : (forward ? "bottom" : "top");
      const to: Side = horizontal ? (forward ? "left" : "right") : (forward ? "top" : "bottom");
      const a = port(source, from, 0),
        b = port(target, to, 0);
      const start = towards(a, from, clearance),
        end = towards(b, to, clearance);
      let middle: BoardPoint[];
      const trunk = differentRank ? trunks.get(Math.min(source[origin], target[origin])) : undefined;
      if (horizontal) {
        const x = trunk ?? (start.x + end.x) / 2;
        middle = [start, { x, y: start.y }, { x, y: end.y }, end];
      } else {
        const y = trunk ?? (start.y + end.y) / 2;
        middle = [start, { x: start.x, y }, { x: end.x, y }, end];
      }
      if (!middle.every((p, i) => i === 0 || clear(middle[i - 1], p))) {
        // Skipped ranks, peers separated by cards, and legacy cycles may need a
        // lane outside the intervening row. Keep the ordinary tree trunks intact.
        middle = viaLanes(start, end, xLanes, yLanes, clear) ?? detour(start, end, obstacles, clear);
      }
      const via = compact([a, ...middle, b]);
      const path = via.map((p, i) => (i === 0 ? "M" : "L") + p.x + " " + p.y).join(" ");
      return [
        {
          edge,
          parent: nodes.get(edge.parentId)!,
          child: nodes.get(edge.childId)!,
          path,
          via,
          from,
          to,
          direction: from,
          fromSlot: 0,
          toSlot: 0,
        },
      ];
    });
  }
  function slots(direction: "parentId" | "childId") {
    const adjacent = new Map<string, WorkflowMapEdge[]>(),
      result = new Map<string, number>();
    const other = direction === "parentId" ? "childId" : "parentId";
    for (const edge of edges) {
      if (!byId.has(edge.parentId) || !byId.has(edge.childId)) continue;
      const list = adjacent.get(edge[direction]);
      if (list) list.push(edge);
      else adjacent.set(edge[direction], [edge]);
    }
    for (const list of adjacent.values()) {
      list.sort(
        (a, b) =>
          byId.get(a[other])!.left - byId.get(b[other])!.left || byId.get(a[other])!.top - byId.get(b[other])!.top,
      );
      list.forEach((value, i) =>
        result.set(
          value.id,
          (i - (list.length - 1) / 2) * Math.min(14, (mapNodeWidth - 16) / Math.max(1, list.length - 1)),
        ),
      );
    }
    return result;
  }
  const out = slots("parentId"),
    incoming = slots("childId");
  return edges.flatMap((edge) => {
    const parent = nodes.get(edge.parentId),
      child = nodes.get(edge.childId);
    if (!parent || !child) return [];
    const source = byId.get(parent.id)!,
      target = byId.get(child.id)!;
    const fromSlot = out.get(edge.id)!,
      toSlot = incoming.get(edge.id)!;
    const sides = facingSides(source, target);
    const base = {
      edge,
      parent,
      child,
      fromSlot,
      toSlot,
      direction: sides[0][0],
    };
    function obstructed(curve: Cubic) {
      const [start, c1, c2, end] = curve;
      const left = Math.min(start.x, c1.x, c2.x, end.x),
        right = Math.max(start.x, c1.x, c2.x, end.x);
      const top = Math.min(start.y, c1.y, c2.y, end.y),
        bottom = Math.max(start.y, c1.y, c2.y, end.y);
      return boxes.some((box, i) => {
        const test = box === source || box === target ? box : obstacles[i];
        return (
          left < test.right && right > test.left && top < test.bottom && bottom > test.top && curveEnters(curve, test)
        );
      });
    }
    const ports = sides.map(([from, to]) => {
      const a = port(source, from, fromSlot),
        b = port(target, to, toSlot);
      return {
        from,
        to,
        a,
        b,
        start: towards(a, from, clearance),
        end: towards(b, to, clearance),
      };
    });
    for (const { a, b, from, to } of ports) {
      const curve = directCurve(a, b, from, to, limits);
      const blocked = obstructed(curve);
      if (!blocked) return [{ ...base, from, to, via: [a, b], path: cubicPath(curve) }];
    }
    const accessible = ports.filter(
      ({ a, start, end, b }) => clear(a, start, padded.get(source)) && clear(b, end, padded.get(target)),
    );
    const { a, b, start, end } = accessible[0] ?? ports[0];
    let via: BoardPoint[] | undefined,
      best = Infinity;
    const tryPath = (points: BoardPoint[]) => {
      const path = compact(points);
      const cost =
        path.reduce((sum, p, i) => (i ? sum + Math.abs(p.x - path[i - 1].x) + Math.abs(p.y - path[i - 1].y) : sum), 0) +
        path.length * 12;
      if (cost < best) {
        best = cost;
        via = path;
      }
    };
    // Match the first and last segment to their ports. A mixed pair has one
    // elbow, and a parallel pair needs only a single intervening lane.
    for (const { a, b, start, end, from, to } of accessible) {
      const candidate = (p: BoardPoint, q: BoardPoint) => {
        if (
          (p.x - start.x) * normal[from].x + (p.y - start.y) * normal[from].y < 0 ||
          (q.x - end.x) * normal[to].x + (q.y - end.y) * normal[to].y < 0
        )
          return;
        if (clear(start, p) && clear(q, end) && clear(p, q)) tryPath([a, start, p, q, end, b]);
      };
      const horizontal = normal[from].x !== 0;
      if (horizontal !== (normal[to].x !== 0)) {
        const elbow = horizontal ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
        candidate(elbow, elbow);
      } else {
        const lane = oneLane(start, end, from, to, limits, horizontal ? byX : byY);
        if (lane === undefined) continue;
        if (horizontal) candidate({ x: lane, y: start.y }, { x: lane, y: end.y });
        else candidate({ x: start.x, y: lane }, { x: end.x, y: lane });
      }
    }
    const reasonable = 1.6 * (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) + mapNodeWidth;
    if (!via || best > reasonable)
      for (const { a, b, start, end } of accessible) {
        const middle = viaLanes(start, end, xLanes, yLanes, clear);
        if (middle) tryPath([a, ...middle, b]);
        if (best <= reasonable) break;
      }
    via ??= compact([a, ...detour(start, end, obstacles, clear), b]);
    return [
      {
        ...base,
        from: portSide(via[0], source),
        to: portSide(via[via.length - 1], target),
        via,
        path: roundedRoute(via, boxes, clearance),
      },
    ];
  });
}
