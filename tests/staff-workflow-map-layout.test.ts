import { expect, it } from "vitest";
import { layoutWorkMap, workMapGroups } from "../src/staff-workflow-map-layout";
import type { WorkflowMapEdge, WorkflowMapNode } from "../src/staff-workflow-map";

function node(id: string, kind: WorkflowMapNode["kind"], extra: Partial<WorkflowMapNode> = {}): WorkflowMapNode {
  return { id, dutyId: id, title: id, kind, done: false, materialCount: 0, scheduled: false, unlinked: false, ...extra };
}
function edge(parentId: string, childId: string, kind: WorkflowMapEdge["kind"] = "recorded"): WorkflowMapEdge {
  return { id: parentId + "/" + childId, parentId, childId, kind };
}

it("keeps both expense roots above a shared ledger and retains all recorded lines even for a legacy cycle", () => {
  const nodes = [node("expense","expense"), node("other","expense"), node("ledger","band"), node("follow","dot")];
  const edges = [edge("expense","ledger"), edge("other","ledger"), edge("ledger","follow")];
  const [group] = workMapGroups({ nodes, edges });
  const layout = layoutWorkMap(group, "2026-12-01", 3, "");
  const depth = (id: string) => layout.positions.find(point => point.node.id === id)?.row;
  expect([depth("expense"), depth("other"), depth("ledger"), depth("follow")]).toEqual([0, 0, 1, 2]);
  const [cycle] = workMapGroups({ nodes, edges: [...edges, edge("follow","ledger")] });
  const legacy = layoutWorkMap(cycle, "2026-12-01", 3, "");
  expect(legacy.positions).toHaveLength(4);
  expect(legacy.lines).toHaveLength(4);
  expect(legacy.lines.every(line => !/NaN|undefined/.test(line.path))).toBe(true);
});

it("keeps the recorded date and focused date visible while limiting generated dates per recurring series", () => {
  const dates = Array.from({ length: 8 }, (_, index) => node("d" + index, "occurrence",
    { dutyId: "series", scheduled: true, date: "2026-12-0" + (index + 1) }));
  const nodes = [node("goal","expense"), node("series","band"), ...dates];
  const edges = [...dates.map(date => edge("series", date.id, "occurrence")), edge("goal","d7")];
  const [group] = workMapGroups({ nodes, edges });
  const layout = layoutWorkMap(group, "2026-12-01", 2, "", "d6");
  const shown = layout.positions.map(point => point.node.id);
  expect(shown).toEqual(expect.arrayContaining(["d0","d1","d6","d7"]));
  expect(layout.hiddenCount).toBe(4);
  expect(layout.lines.some(line => line.edge.parentId === "goal" && line.edge.childId === "d7")).toBe(true);
});

it("folds hundreds of confirmed days by exact destination and keeps matching days and all other branches discoverable", () => {
  const dates = Array.from({ length: 300 }, (_, index) => node("r" + index, "occurrence",
    { dutyId: "daily", date: new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10) }));
  const nodes = [node("one","expense"), node("two","expense"), ...dates];
  const edges = dates.map(date => edge("one", date.id));
  edges.push(edge("two", "r299"));
  const [group] = workMapGroups({ nodes, edges });
  const initial = layoutWorkMap(group, "2026-01-01", 3, dates[242].date!, "r101");
  expect(initial.width).toBeLessThan(1200);
  expect(initial.folds).toMatchObject([{ total: 299, stored: true }]);
  const present = initial.positions.map(p => p.node.id);
  expect(present).toEqual(expect.arrayContaining(["r101","r242","r299","one","two"]));
  const all = layoutWorkMap(group, "2026-01-01", 3, "", undefined, { [initial.folds[0].key]: 299 });
  expect(all.lines).toHaveLength(301);
});
