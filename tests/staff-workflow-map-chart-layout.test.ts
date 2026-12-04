import { describe, expect, it } from "vitest";
import { layoutHierarchy, type ChartOrientation } from "../src/staff-workflow-map-chart-layout";
import { mapCategoryLayout, type MapClassifications } from "../src/staff-workflow-map-categories";
import { mapNodeHeight, mapNodeWidth, routeBoard, type MapPosition } from "../src/staff-workflow-map-routing";
import type { WorkflowMapEdge, WorkflowMapNode } from "../src/staff-workflow-map";

function point(id: string, kind: WorkflowMapNode["kind"], section = "회계"): MapPosition {
  return {
    left: 0, top: 0, row: 0, column: 0,
    node: { id, kind, section, title: id, dutyId: id, done: false, scheduled: false, unlinked: false, materialCount: 0 },
  };
}
function edge(parentId: string, childId: string, kind: WorkflowMapEdge["kind"]): WorkflowMapEdge {
  return { id: JSON.stringify([parentId, childId]), parentId, childId, kind };
}
const points = [
  point("root", "expense"), point("a", "stage"), point("z", "stage"), point("dot-a", "dot"), point("dot-z", "dot"),
  point("linked", "band", "운영"), point("nested", "stage", "운영"), point("peer", "band"), point("lone", "band"),
  point("loose-dot", "dot"), point("occurrence", "occurrence"),
];
const edges = [
  edge("root", "z", "stage"), edge("z", "dot-z", "dot"), edge("z", "dot-a", "dot"), edge("root", "a", "stage"),
  edge("root", "loose-dot", "dot"), edge("z", "linked", "recorded"), edge("linked", "nested", "stage"),
  edge("linked", "occurrence", "occurrence"), edge("root", "peer", "related"), edge("nested", "root", "recorded"),
];
const classification: MapClassifications = new Map(points.map(({ node }) => [
  node.id, { sectionKey: node.section!, section: node.section!, middle: null, middleKey: "" },
]));
const nodeAt = (positions: MapPosition[], id: string) => positions.find((p) => p.node.id === id)!;

describe("organization chart", () => {
  it.each(["horizontal", "vertical"] as const)("keeps timeline order and centers each branch in %s view", (orientation) => {
    const chart = layoutHierarchy(points, edges, { orientation, classification });
    const at = (id: string) => nodeAt(chart.positions, id);
    const rank = orientation === "horizontal" ? "left" : "top";
    const slot = orientation === "horizontal" ? "top" : "left";
    expect(at("root")[rank]).toEqual(at("peer")[rank]);
    expect(at("root")[rank]).toEqual(at("lone")[rank]);
    expect(at("root")[rank]).toBeLessThan(at("z")[rank]);
    expect(at("z")[rank]).toBeLessThan(at("dot-z")[rank]);
    expect(at("linked")[rank]).toBeLessThan(at("nested")[rank]);
    expect(at("loose-dot")[rank]).toBe(at("dot-z")[rank]);
    expect(at("z")[slot]).toBeLessThan(at("a")[slot]);
    expect(at("dot-z")[slot]).toBeLessThan(at("dot-a")[slot]);
    expect(at("z")[slot]).toBeCloseTo((at("dot-z")[slot] + at("linked")[slot]) / 2, 0);
    expect(chart.slots.get("z")?.ids).toEqual(["z", "a"]);
    expect(chart.slots.get("dot-z")?.ids).toEqual(["dot-z", "dot-a"]);
    expect(chart.slots.get("root")?.ids).toEqual(["root", "peer", "lone"]);
    expect(chart.slots.has("occurrence")).toBe(false);
    expect(chart.positions).toHaveLength(points.length);
  });

  it("moves a complete stage branch and leaves other ranks and peers intact", () => {
    const original = layoutHierarchy(points, edges, { classification });
    const key = original.slots.get("z")!.key;
    const chart = layoutHierarchy(points, edges, { classification, order: { [key]: ["missing", "a", "z", "nested"] } });
    const at = (id: string) => nodeAt(chart.positions, id);
    expect(at("a").top).toBeLessThan(at("z").top);
    expect(at("a").top).toBeLessThan(at("dot-z").top);
    expect(at("dot-z").top).toBeLessThan(at("dot-a").top);
    expect(at("nested").left).toBe(nodeAt(original.positions, "nested").left);
    expect(chart.slots.get("a")?.ids).toEqual(["a", "z"]);
  });

  it("keeps true parents when a category filter hides one or more links", () => {
    const items = [point("parent", "stage"), point("x", "band"), point("y", "expense"), point("unrelated", "band")];
    const links = [edge("parent", "x", "recorded"), edge("parent", "y", "recorded")];
    const whole = layoutHierarchy(items, links);
    const filtered = layoutHierarchy(items.slice(1), [], { allEdges: links });
    expect(filtered.slots.get("x")).toEqual(whole.slots.get("x"));
    expect(filtered.slots.has("unrelated")).toBe(false);
    expect(filtered.positions).toHaveLength(3);
  });

  it.each<ChartOrientation>(["horizontal", "vertical"])("routes all cross-category and legacy references clear of every card in %s view", (orientation) => {
    const chart = layoutHierarchy(points, edges, { orientation, classification });
    const areas = mapCategoryLayout(chart.positions, null, classification);
    const lines = routeBoard(areas.positions, edges, "chart", orientation);
    expect(areas.frames).toHaveLength(2);
    expect(lines).toHaveLength(edges.length);
    for (const { via } of lines) {
      for (let i = 1; i < via.length; i++) {
        const a = via[i - 1], b = via[i];
        expect(a.x === b.x || a.y === b.y).toBe(true);
        for (const { left, top } of areas.positions) {
          expect(Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < left + mapNodeWidth &&
            Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < top + mapNodeHeight).toBe(false);
        }
      }
    }
    for (let i = 0; i < areas.positions.length; i++) {
      const a = areas.positions[i];
      for (const b of areas.positions.slice(i + 1))
        expect(Math.abs(a.left - b.left) >= mapNodeWidth || Math.abs(a.top - b.top) >= mapNodeHeight).toBe(true);
    }
  });
});
