import { expect, it } from "vitest";
import {
  mapCategoryChoices,
  mapCategoryLayout,
  mapClassifications,
  mapMiddleOptions,
  scopeMapBoard,
} from "../src/staff-workflow-map-categories";
import type { WorkflowMapNode } from "../src/staff-workflow-map";
import { mapNodeHeight, mapNodeWidth } from "../src/staff-workflow-map-layout";
import type { WorkflowProcedureTemplate } from "../src/staff-workflow-model";
import type { SharedDuty } from "../src/shared-staff-duty-api";

function node(duty: string, sub = "", data: Partial<WorkflowMapNode> = {}): WorkflowMapNode {
  return {
    id: "duty:" + duty + sub,
    dutyId: duty,
    title: duty,
    kind: sub ? "stage" : "band",
    done: false,
    materialCount: 0,
    scheduled: false,
    unlinked: false,
    ...data,
  };
}
function duty(id: string, board: string): SharedDuty {
  return {
    id,
    title: id,
    assigneeId: "worker",
    assigneeName: "직원",
    assignedByName: "담당",
    assignedAt: "2026-12-01",
    dueOn: null,
    visibility: "team",
    completedByName: null,
    completedAt: null,
    structure: {
      section: "예산·회계",
      workType: null,
      checklist: [{ title: "하위", section: "직원 인사", workType: null }],
    },
    boardSource: { taskId: board, itemId: null },
  };
}

it("matches calendar categories, including a child's own category and two official duties with the same title", () => {
  const band = node("a"),
    step = node("a", "/stage:evidence"),
    child = node("a", "/child:0", { childIndex: 0 });
  const another = node("b"),
    archived = node("c", "", { section: "교육생 관리" });
  const nodes = [band, step, child, another, archived];
  const lookup = mapClassifications(
    nodes,
    [duty("a", "one"), duty("b", "two")],
    new Map([
      ["a", "예산·회계"],
      ["b", "예산·회계"],
    ]),
    new Map([
      ["a", "정산"],
      ["b", "정산"],
    ]),
  );
  const menu = mapCategoryChoices(lookup);
  expect([...menu.sections.keys()]).toEqual(["예산·회계", "직원 인사", "교육생 관리"]);
  expect([...menu.middles.get("예산·회계")!.keys()]).toEqual(["board:one", "board:two"]);
  expect(lookup.get(step.id)).toEqual(lookup.get(band.id));
  expect(lookup.get(child.id)).toMatchObject({ section: "직원 인사", middle: "정산" });
  expect(lookup.get(archived.id)).toMatchObject({ section: "교육생 관리", middle: null });
  const edge = { id: "parent-stage", parentId: band.id, childId: step.id, kind: "stage" as const };
  const cross = { id: "parent-child", parentId: step.id, childId: child.id, kind: "recorded" as const };
  const board = {
    group: { id: "one", nodes, edges: [edge, cross], hasExpense: false, recorded: true },
    anchor: band,
    names: [],
  };
  expect(scopeMapBoard(board, lookup, "", "")).toBe(board);
  expect(scopeMapBoard(board, lookup, "예산·회계", "board:one")?.group).toMatchObject({
    nodes: [band, step],
    edges: [edge],
  });
  const staff = scopeMapBoard(board, lookup, "직원 인사", "");
  expect(staff?.group.nodes).toEqual([child]);
  expect(staff?.group.edges).toEqual([]);
  expect(staff?.anchor).toBe(band);
});

it("displays disjoint labeled areas in either mode and keeps category offsets out of stored positions", () => {
  const finance = node("a", "", { section: "예산·회계" }),
    personnel = node("b", "", { section: "직원 인사" });
  const sub = node("b", "/stage:x", { section: "직원 인사" });
  const base = [finance, personnel, sub].map((node, i) => ({
    node,
    left: (i % 2) * 220,
    top: i === 2 ? 144 : 16,
    row: i === 2 ? 1 : 0,
    column: 0,
  }));
  const lookup = mapClassifications(
    base.map((p) => p.node),
    [],
    new Map(),
    new Map(),
  );
  const saved = { [personnel.id]: { x: -38, y: -60 }, [sub.id]: { x: 80, y: 100 } };
  for (const moves of [null, saved]) {
    const all = mapCategoryLayout(base, moves, lookup);
    expect(all.frames.map((f) => f.label)).toEqual(["예산·회계", "직원 인사"]);
    expect(all.frames[0].y + all.frames[0].height).toBeLessThan(all.frames[1].y);
    for (const p of all.positions) {
      const box = all.frames.find((f) => f.label === p.node.section)!;
      expect(p.left).toBeGreaterThanOrEqual(box.x);
      expect(p.top).toBeGreaterThanOrEqual(box.y + 30);
      expect(p.left + mapNodeWidth).toBeLessThanOrEqual(box.x + box.width);
      expect(p.top + mapNodeHeight).toBeLessThanOrEqual(box.y + box.height);
    }
    if (moves)
      for (const [id, savedPoint] of Object.entries(moves)) {
        expect(all.raw.get(id)).toMatchObject({ left: savedPoint.x, top: savedPoint.y });
        const only = mapCategoryLayout(
          base.filter((p) => p.node.dutyId === "b"),
          moves,
          lookup,
        );
        expect(only.raw.get(id)).toEqual(all.raw.get(id));
      }
  }
});

it("offers a published middle for a category's first registration, even when the map has no recorded duties", () => {
  const rows: WorkflowProcedureTemplate[] = [
    {
      id: "p",
      domainKey: "budget",
      section: "예산·회계",
      category: "general",
      middleTitle: "정산",
      boardTaskId: null,
      revision: 1,
      steps: [],
    },
  ];
  const menu = mapCategoryChoices(new Map(), [], [{ title: "직원 인사" }], rows);
  expect(menu.sections.has("직원 인사")).toBe(true);
  expect(mapMiddleOptions(menu.middles.get("예산·회계"))).toEqual([{ key: "title:정산", label: "정산" }]);
});
