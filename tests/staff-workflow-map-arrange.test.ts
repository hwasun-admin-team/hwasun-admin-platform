import { expect, it } from "vitest";
import { arrangeBoardBranch } from "../src/staff-workflow-map-arrange";
import { boardGutter } from "../src/staff-workflow-map-geometry";
import { mapNodeWidth, mapNodeHeight, type MapPosition } from "../src/staff-workflow-map-layout";
import type { WorkflowMapEdge, WorkflowMapNode } from "../src/staff-workflow-map";

function at(id: string, kind: WorkflowMapNode["kind"], left: number, top: number): MapPosition {
  return { node: { id, kind, title:id, dutyId:id, scheduled:false, done:false, unlinked:false, materialCount:0 }, left, top, row:0, column:0 };
}
function link(from: string, to: string, kind: WorkflowMapEdge["kind"]): WorkflowMapEdge {
  return { id:from + to, parentId:from, childId:to, kind };
}
const width = mapNodeWidth + boardGutter, height = mapNodeHeight + boardGutter;

it("arranges only the visible descendants of the chosen band, preserving its root and cross-category links", () => {
  const lane = [
    at("above", "band", 0, 0), at("band", "band", 532, 300), at("stage", "stage", -600, -200),
    at("peer", "band", 1100, 300), at("peer-stage", "stage", 1000, 15), at("stray", "band", 240, 30),
  ];
  const other = [at("linked", "expense", -340, 290), at("inner", "stage", -766, 120), at("dot", "dot", -193, -60)];
  const edges = [
    link("above", "band", "recorded"), link("band", "stage", "stage"), link("stage", "linked", "recorded"),
    link("linked", "inner", "stage"), link("inner", "dot", "dot"), link("dot", "linked", "recorded"),
    link("band", "peer", "related"), link("peer", "peer-stage", "stage"),
  ];
  const lanes = new Map([["A", lane], ["B", other]]);
  const result = arrangeBoardBranch("band", edges, lanes)!;
  expect(result.ids).toEqual(["band", "stage", "linked", "inner", "dot"]);
  expect(Object.keys(result.coordinates)).toEqual(["stage", "linked", "inner", "dot"]);
  expect(result.coordinates.stage).toEqual({x:532, y:300+height});
  expect(result.coordinates.linked).toEqual({x:532, y:boardGutter});
  expect(result.coordinates.inner.y - result.coordinates.linked.y).toBe(height);
  expect(result.coordinates.dot.y - result.coordinates.inner.y).toBe(height);
  expect(arrangeBoardBranch("stage", edges, lanes)).toBeUndefined();
});

it("wraps many siblings compactly and finds the nearest open spots around fixed cards without moving the root", () => {
  const root = at("band", "band", -117, 21);
  const idealY = root.top + height;
  const blocker = at("block", "band", root.left, idealY);
  const below = at("below", "band", root.left + width, idealY + height);
  const cards = Array.from({length:9}, (_, i) => at("child" + i, "stage", i*500, -200));
  const edges = cards.map(p => link(root.node.id, p.node.id, "stage"));
  const points = [root, blocker, below, ...cards];
  const lanes = new Map([["A", points]]);
  const result = arrangeBoardBranch(root.node.id, edges, lanes)!;
  expect(Object.keys(result.coordinates)).toEqual(cards.map(c => c.node.id));
  const placed = points.map(p => {
    const update = result.coordinates[p.node.id];
    return update ? {...p, left:update.x, top:update.y} : p;
  });
  for (let i = 0; i < placed.length; i++) {
    for (const other of placed.slice(i+1))
      expect(Math.abs(placed[i].left-other.left) >= width || Math.abs(placed[i].top-other.top) >= height).toBe(true);
  }
  expect(Math.max(...placed.map(p => p.left)) - Math.min(...placed.map(p => p.left))).toBeLessThan(5*width);
  expect(Math.max(...placed.map(p => p.top))-root.top).toBeLessThanOrEqual(5*height);
  expect(arrangeBoardBranch(root.node.id, edges, new Map([["A", placed]]))?.coordinates).toEqual({});
  // Fixed cards are never emitted in delta patches, even when every ideal
  // position on the first row is occupied.
  const single = arrangeBoardBranch(root.node.id, edges.slice(0,1), new Map([["A",[root,blocker,cards[0]]]]))!;
  expect(single.coordinates.child0).toEqual({x:root.left, y:idealY+height});
});
