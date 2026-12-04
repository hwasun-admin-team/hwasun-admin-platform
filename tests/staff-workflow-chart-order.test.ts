import { describe, expect, it } from "vitest";
import { applyChartOrder, moveChartPeer, readChartOrder } from "../src/staff-workflow-chart-order";

const key = JSON.stringify(["section", "parent", "stage"]);
const full = ["prep", "run", "file", "close"];

describe("personal organization chart order", () => {
  it("keeps the slots of hidden and newly added siblings", () => {
    const filtered = { key, ids: ["run", "close"] };
    const order = moveChartPeer({}, filtered, "close", "run");
    expect(applyChartOrder(full, order[key])).toEqual(["prep", "close", "file", "run"]);
    const complete = moveChartPeer(order, { key, ids: full }, "run", "prep");
    const partial = moveChartPeer(complete, filtered, "run", "close");
    expect(applyChartOrder(full, complete[key])).toEqual(["run", "prep", "close", "file"]);
    expect(applyChartOrder(full, partial[key])).toEqual(["close", "prep", "run", "file"]);
    expect(applyChartOrder(["first", ...full, "last"], partial[key])).toEqual(["first", "close", "prep", "run", "file", "last"]);
  });

  it("rejects foreign targets, and reads only valid arrays of ids", () => {
    const original = { [key]: ["run", "prep"] };
    expect(moveChartPeer(original, {key, ids: full}, "prep", "foreign")).toBe(original);
    expect(readChartOrder("{")).toEqual({});
    expect(readChartOrder(JSON.stringify({ ...original, injected: ["x", "y"], '["bad"]': [false, "x"] }))).toEqual(original);
  });
});
