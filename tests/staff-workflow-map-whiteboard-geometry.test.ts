import { expect, it } from "vitest";
import {
  autoBoard,
  boardBounds,
  boardImpact,
  moveBoard,
  placeBoard,
  routeBoard,
  type BoardPoint,
} from "../src/staff-workflow-map-geometry";
import { mapNodeHeight, mapNodeWidth, type MapPosition, type WorkMapGroup } from "../src/staff-workflow-map-layout";
import type { WorkflowMapEdge, WorkflowMapNode } from "../src/staff-workflow-map";

const node = (id: string, kind: WorkflowMapNode["kind"] = "band"): WorkflowMapNode => ({
  id,
  dutyId: id,
  title: id,
  kind,
  done: false,
  scheduled: false,
  unlinked: false,
  materialCount: 0,
});
const edge = (parentId: string, childId: string, kind: WorkflowMapEdge["kind"] = "recorded"): WorkflowMapEdge => ({
  id: parentId + ">" + childId,
  parentId,
  childId,
  kind,
});
function group(nodes: WorkflowMapNode[], edges: WorkflowMapEdge[]): WorkMapGroup {
  return { id: "board", hasExpense: nodes.some((n) => n.kind === "expense"), recorded: true, nodes, edges };
}
function point(id: string, left: number, top: number): MapPosition {
  return { node: node(id), left, top, row: 0, column: 0 };
}
function disjoint(points: MapPosition[]) {
  return points.every((a, i) =>
    points
      .slice(i + 1)
      .every((b) => Math.abs(a.left - b.left) >= mapNodeWidth || Math.abs(a.top - b.top) >= mapNodeHeight),
  );
}
function crosses(a: BoardPoint, b: BoardPoint, box: MapPosition) {
  return (
    Math.min(a.x, b.x) < box.left + mapNodeWidth &&
    Math.max(a.x, b.x) > box.left &&
    Math.min(a.y, b.y) < box.top + mapNodeHeight &&
    Math.max(a.y, b.y) > box.top
  );
}

it("packs disconnected cards into the board; an explicitly chosen parent is above its descendants", () => {
  const graph = group(
    [node("expense", "expense"), node("ledger"), node("step", "stage"), node("peer"), node("alone"), node("two")],
    [edge("expense", "ledger"), edge("ledger", "step"), edge("peer", "ledger", "related")],
  );
  const initial = autoBoard(graph, "2026-12-08", "", undefined, {});
  const reflow = autoBoard(graph, "2026-12-08", "", undefined, {}, "ledger");
  const get = (id: string) => reflow.positions.find((p) => p.node.id === id)!;
  expect(initial.positions).toHaveLength(6);
  expect(disjoint(initial.positions)).toBe(true);
  expect(disjoint(reflow.positions)).toBe(true);
  expect(get("ledger").top).toBeLessThan(get("step").top);
  expect(get("ledger").top).toBe(Math.min(...reflow.positions.map((p) => p.top)));
  expect(reflow.edges).toHaveLength(3);
});

it("uses no dependency direction for a peer-only relation", () => {
  const g = group([node("one"), node("two")], [edge("one", "two", "related")]);
  const [a, b] = autoBoard(g, "2026-12-08", "", undefined, {}).positions;
  expect(a.top).toBe(b.top);
});

it("snaps a group to vacant space without moving fixed nodes or changing the internal offsets", () => {
  const p = [point("a", 16, 16), point("b", 210, 16), point("obstacle", 400, 150)];
  const moved = moveBoard(p, new Set(["a", "b"]), { x: 384, y: 134 });
  expect(Object.keys(moved)).toEqual(["a", "b"]);
  expect(moved.b.x - moved.a.x).toBe(194);
  expect(moved.b.y - moved.a.y).toBe(0);
  const restored = placeBoard(p, { ...moved, obstacle: { x: 400, y: 150 } });
  expect(disjoint(restored)).toBe(true);
  expect(restored.map((p) => [p.left, p.top])).toEqual([
    [moved.a.x, moved.a.y],
    [moved.b.x, moved.b.y],
    [400, 150],
  ]);
  const old = placeBoard(p, { a: { x: -900, y: -300 }, b: { x: -900, y: -300 } });
  expect(disjoint(old)).toBe(true);
  expect(boardBounds(old)).toMatchObject({ x: -916 });
});

it("routes skipped ranks, upward links and sideways peer lines around occupied card interiors", () => {
  const p = [point("a", 0, 0), point("b", 0, 135), point("c", 210, 135), point("d", 0, 300), point("e", 420, 135)];
  const routes = routeBoard(p, [edge("a", "d"), edge("b", "e", "related"), edge("e", "a"), edge("d", "a")]);
  for (const r of routes) {
    expect(r.via.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < r.via.length; i++) {
      const a = r.via[i - 1],
        b = r.via[i];
      expect(a.x === b.x || a.y === b.y).toBe(true);
      expect(p.filter((pos) => crosses(a, b, pos))).toEqual([]);
    }
  }
});

it("traces ancestors and descendants once without highlighting a sibling through a shared parent", () => {
  const g = group(
    ["goal", "a", "b", "low", "last", "peer", "alone"].map((id) => node(id)),
    [edge("goal", "a"), edge("goal", "b"), edge("a", "low"), edge("low", "last"), edge("a", "peer", "related")],
  );
  const result = boardImpact(g, "a");
  expect(Object.fromEntries(result.nodes)).toEqual({
    goal: "upstream",
    a: "self",
    low: "downstream",
    last: "downstream",
    peer: "related",
  });
  expect(result.edges.has("goal>b")).toBe(false);
  expect(result.peers).toBe(1);
  expect(boardImpact(g, "alone")).toMatchObject({ upstream: 0, downstream: 0, peers: 0 });
});

it("keeps long cross-board connections clear on a densely populated free-positioned board", () => {
  const points = Array.from({ length: 96 }, (_, i) =>
    point("c" + i, (i % 12) * 215 + (i % 7) * 3, Math.floor(i / 12) * 135 + (i % 11) * 2),
  );
  const edges = points.map((p, i) => edge(p.node.id, points[(i * 17 + 13) % points.length].node.id, "related"));
  const routes = routeBoard(points, edges);
  expect(routes).toHaveLength(edges.length);
  expect(
    routes.every((route) => route.via.slice(1).every((next, i) => !points.some((p) => crosses(route.via[i], next, p)))),
  ).toBe(true);
});
