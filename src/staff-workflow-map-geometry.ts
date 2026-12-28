import {
  layoutWorkMap,
  mapNodeHeight,
  mapNodeWidth,
  workMapGroups,
  type DateFold,
  type MapPosition,
  type WorkMapGroup,
} from "./staff-workflow-map-layout";
import type { WorkflowMapEdge, WorkflowMapGraph } from "./staff-workflow-map";

import type { BoardPoint } from "./staff-workflow-map-routing";
export type { BoardPoint } from "./staff-workflow-map-routing";
export { routeBoard, dragBoardPath } from "./staff-workflow-map-routing";
export type BoardPositions = Readonly<Record<string, BoardPoint>>;
export type BoardImpact = "self" | "upstream" | "downstream" | "both" | "related";
const gutter = 16,
  coordinateLimit = 1_000_000;
export { gutter as boardGutter, coordinateLimit as boardCoordinateLimit };

export function boardImpact(group: WorkflowMapGraph, id: string) {
  function trace(reverse: boolean) {
    const adjacency = new Map<string, WorkflowMapEdge[]>();
    for (const edge of group.edges) {
      if (edge.kind === "related") continue;
      const source = reverse ? edge.childId : edge.parentId;
      const links = adjacency.get(source);
      if (links) links.push(edge);
      else adjacency.set(source, [edge]);
    }
    const nodes = new Set([id]),
      edges = new Set<string>();
    for (const source of nodes)
      for (const edge of adjacency.get(source) ?? []) {
        nodes.add(reverse ? edge.parentId : edge.childId);
        edges.add(edge.id);
      }
    nodes.delete(id);
    return { nodes, edges };
  }
  const up = trace(true),
    down = trace(false);
  const merge = (a: Set<string>, b: Set<string>) => {
    const marks = new Map<string, BoardImpact>();
    for (const key of a) marks.set(key, b.has(key) ? "both" : "upstream");
    for (const key of b) if (!a.has(key)) marks.set(key, "downstream");
    return marks;
  };
  const nodes = merge(up.nodes, down.nodes);
  nodes.set(id, "self");
  const edges = merge(up.edges, down.edges);
  const peers = new Set<string>();
  const direct = group.edges.filter(edge => edge.parentId === id || edge.childId === id);
  for (const edge of direct)
    if (edge.kind === "related") {
      const peer = edge.parentId === id ? edge.childId : edge.parentId;
      peers.add(peer);
      edges.set(edge.id, "related");
      if (!nodes.has(peer)) nodes.set(peer, "related");
    }
  // Count the dated cards, including folded ones, once even when a recorded
  // link and a calendar series both reach the same execution.
  let executions = 0, dots = 0;
  for (const node of group.nodes) if (down.nodes.has(node.id)) {
    if (node.kind === "occurrence") executions++;
    if (node.kind === "dot") dots++;
  }
  return { id, nodes, edges, direct, upstream: up.nodes.size, downstream: down.nodes.size, executions, dots, peers: peers.size };
}

export function mapDescendantLabel(impact: ReturnType<typeof boardImpact>) {
  return `하위 카드 전체 ${impact.downstream}개` + (impact.executions ? ` (날짜별 실행 ${impact.executions}개 포함)` : "")
    + (impact.dots ? " · 점 업무 " + impact.dots + "개 포함" : "");
}

export function autoBoard(
  group: WorkMapGroup,
  day: string,
  query: string,
  selectedId: string | undefined,
  limits: Readonly<Record<string, number>>,
  rootId?: string,
) {
  const components = workMapGroups(group);
  const first = components.findIndex((component) => component.nodes.some((node) => node.id === rootId));
  if (first > 0) components.unshift(...components.splice(first, 1));
  const positions: MapPosition[] = [],
    edges: WorkflowMapEdge[] = [],
    folds: DateFold[] = [];
  let top = 0,
    loneCount = 0;
  const finishLoneRow = () => {
    if (loneCount) top += Math.ceil(loneCount / 3) * (mapNodeHeight + 30) + gutter;
    loneCount = 0;
  };
  for (const component of components) {
    if (!component.edges.length) {
      const row = Math.floor(loneCount / 3),
        column = loneCount % 3;
      positions.push({
        node: component.nodes[0],
        row,
        column,
        left: gutter + column * (mapNodeWidth + 22),
        top: top + gutter + row * (mapNodeHeight + 30),
      });
      loneCount++;
      continue;
    }
    finishLoneRow();
    const anchor = component.nodes.some((node) => node.id === rootId) ? rootId : undefined;
    const layout = layoutWorkMap(component, day, 3, query, selectedId, limits, anchor, false);
    for (const point of layout.positions) positions.push({ ...point, top: point.top + top });
    edges.push(...layout.edges);
    folds.push(...layout.folds);
    top += layout.height + gutter;
  }
  return { positions, edges, folds };
}

function overlap(a: BoardPoint, b: BoardPoint) {
  return Math.abs(a.x - b.x) < mapNodeWidth + gutter && Math.abs(a.y - b.y) < mapNodeHeight + gutter;
}

function bounded(value: number) {
  return Math.min(coordinateLimit, Math.max(-coordinateLimit, Math.round(value)));
}
function freeTranslation(movers: BoardPoint[], fixed: BoardPoint[], requested: BoardPoint) {
  const minX = Math.min(...movers.map((p) => p.x)),
    maxX = Math.max(...movers.map((p) => p.x));
  const minY = Math.min(...movers.map((p) => p.y)),
    maxY = Math.max(...movers.map((p) => p.y));
  const clamp = (value: BoardPoint) => ({
    x: Math.max(-coordinateLimit - minX, Math.min(coordinateLimit - maxX, Math.round(value.x))),
    y: Math.max(-coordinateLimit - minY, Math.min(coordinateLimit - maxY, Math.round(value.y))),
  });
  const desired = clamp(requested);
  const collisions: BoardPoint[] = [];
  const valid = (delta: BoardPoint) =>
    movers.every((p) => !fixed.some((other) => overlap({ x: p.x + delta.x, y: p.y + delta.y }, other)));
  for (const p of movers)
    for (const other of fixed) {
      if (!overlap({ x: p.x + desired.x, y: p.y + desired.y }, other)) continue;
      collisions.push(
        { x: other.x - p.x - mapNodeWidth - gutter, y: desired.y },
        { x: other.x - p.x + mapNodeWidth + gutter, y: desired.y },
        { x: desired.x, y: other.y - p.y - mapNodeHeight - gutter },
        { x: desired.x, y: other.y - p.y + mapNodeHeight + gutter },
      );
    }
  if (!collisions.length) return desired;
  const distance = (value: BoardPoint) => (value.x - desired.x) ** 2 + (value.y - desired.y) ** 2;
  for (const candidate of collisions.map(clamp).sort((a, b) => distance(a) - distance(b)))
    if (valid(candidate)) return candidate;
  // A grid cell is at least as large as a card, so a finite occupied region has a free boundary.
  for (let radius = 1; radius <= fixed.length + movers.length + 1; radius++) {
    for (let y = -radius; y <= radius; y++)
      for (let x = -radius; x <= radius; x++) {
        if (Math.max(Math.abs(x), Math.abs(y)) !== radius) continue;
        const candidate = clamp({
          x: desired.x + x * (mapNodeWidth + gutter),
          y: desired.y + y * (mapNodeHeight + gutter),
        });
        if (valid(candidate)) return candidate;
      }
  }
  return { x: 0, y: 0 };
}

export function placeBoard(base: readonly MapPosition[], saved: BoardPositions): MapPosition[] {
  const fixed: BoardPoint[] = [],
    result = new Map<string, MapPosition>();
  for (const item of [...base].sort((a, b) => Number(!!saved[b.node.id]) - Number(!!saved[a.node.id]))) {
    const target = saved[item.node.id] ?? { x: item.left, y: item.top };
    const position = freeTranslation([{ x: 0, y: 0 }], fixed, target);
    result.set(item.node.id, { ...item, left: position.x, top: position.y });
    fixed.push(position);
  }
  return base.map((item) => result.get(item.node.id)!);
}

export function moveBoard(points: readonly MapPosition[], moving: ReadonlySet<string>, delta: BoardPoint) {
  const chosen = points.filter((point) => moving.has(point.node.id));
  if (!chosen.length || !Number.isFinite(delta.x + delta.y)) return {};
  const coords = (point: MapPosition) => ({ x: point.left, y: point.top });
  const shift = freeTranslation(chosen.map(coords), points.filter((p) => !moving.has(p.node.id)).map(coords), delta);
  return Object.fromEntries(
    chosen.map((item) => [item.node.id, { x: bounded(item.left + shift.x), y: bounded(item.top + shift.y) }]),
  );
}

export function boardBounds(points: readonly MapPosition[]) {
  const x = Math.min(0, ...points.map((point) => point.left - gutter)),
    y = Math.min(0, ...points.map((point) => point.top - gutter));
  const width = Math.max(1, ...points.map((point) => point.left + mapNodeWidth + gutter)) - x;
  const height = Math.max(1, ...points.map((point) => point.top + mapNodeHeight + gutter)) - y;
  return { x, y, width, height };
}
