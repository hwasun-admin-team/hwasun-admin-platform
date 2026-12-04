import { describe, expect, it } from "vitest";
import { fitCamera, nodesInRect, rectBetween, visibleRect, zoomAbout } from "../src/staff-workflow-map-camera";
import { mapNodeWidth, mapNodeHeight, type MapPosition } from "../src/staff-workflow-map-layout";

function item(id: string, left: number, top: number): MapPosition {
  return { left, top, row:0, column:0, node:{id, title:id, kind:"dot", dutyId:id, materialCount:0, scheduled:false, done:false, unlinked:true} };
}

describe("hierarchy chart camera and selection", () => {
  it("keeps the same world point under a wheel gesture after panning", () => {
    const before = {x:-240,y:65,zoom:.75}, focal = {x:370,y:185};
    const after = zoomAbout(before,focal,1.8);
    expect((focal.x-after.x)/after.zoom).toBeCloseTo((focal.x-before.x)/before.zoom);
    expect((focal.y-after.y)/after.zoom).toBeCloseTo((focal.y-before.y)/before.zoom);
  });
  it("fits only the requested cards to the center even when the board origin is negative", () => {
    const near = item("one", -605, -320), far = item("two", 5000, 4600);
    const bounds = visibleRect([near,far]), rect = visibleRect([far]);
    const camera = fitCamera(rect,bounds,390,490);
    expect((rect.x-bounds.x+rect.width/2)*camera.zoom+camera.x).toBeCloseTo(195);
    expect((rect.y-bounds.y+rect.height/2)*camera.zoom+camera.y).toBeCloseTo(245);
    const all = fitCamera(bounds,bounds,390,490);
    expect(all.zoom*bounds.width).toBeLessThanOrEqual(342);
    expect(all.zoom*bounds.height).toBeLessThanOrEqual(442);
  });
  it("collects partially intersecting cards from all drag directions, including negative coordinates", () => {
    const nodes = [item("left",-190,0),item("bottom",0,60),item("outside",180,-120)];
    const start = {x:12,y:70},end = {x:-190+mapNodeWidth-3,y:mapNodeHeight/2};
    expect(nodesInRect(rectBetween(start,end),nodes)).toEqual(["left","bottom"]);
    expect(nodesInRect(rectBetween(end,start),nodes)).toEqual(["left","bottom"]);
  });
});

describe("organization chart layout", () => {
  it("centers parents over their children, keeps components separate, and ignores related links in hierarchy depth", async () => {
    const {layoutHierarchy} = await import("../src/staff-workflow-map-chart-layout");
    const points = [item("root",800,600),item("a",800,400),item("b",-100,750),item("a1",1200,650),item("peer",0,50),item("isolated",0,0)];
    [0,1,1,2,0,0].forEach((d,i) => { points[i].row=d; points[i].column=i; });
    const edges = [["root","a","stage"],["root","b","stage"],["a","a1","dot"],["root","peer","related"]]
      .map(([parentId,childId,kind]) => ({id:parentId+childId,parentId,childId,kind:kind as "stage"|"dot"|"related"}));
    const chart = layoutHierarchy(points,edges);
    const node = (id:string) => chart.positions.find(p => p.node.id===id)!;
    expect(node("root").left).toBe((node("a").left + node("b").left)/2);
    expect(node("root").top).toBeLessThan(node("a").top);
    expect(node("a").top).toBeLessThan(node("a1").top);
    expect(node("peer").top).toBe(node("root").top);
    expect(node("isolated").top).toBeGreaterThan(node("a1").top);
    expect(chart.levels.get("root")).toBe("관");
    expect(chart.levels.get("a")).toBe("항");
    expect(chart.levels.get("a1")).toBe("목");
    expect(chart.levels.get("isolated")).toBe("독립");
    expect(chart.frames).toHaveLength(1);
  });
});
