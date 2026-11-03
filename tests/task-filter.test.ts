import { expect, it } from "vitest";
import { emptyTaskFilters, filterTasks } from "../src/task-filter";
import type { Task } from "../src/model";
const tasks: Task[] = [
  {
    id: "T1",
    title: "교육일지 A4 인쇄",
    phase: "검토",
    owner: "개발 A",
    status: "검수",
    blocked: "사진 여백 확인",
  },
  {
    id: "T2",
    title: "지출품의 결재",
    phase: "개발",
    owner: "개발 B",
    status: "개발",
    blocked: "",
  },
];
it("empty filters preserve input without mutation", () => {
  expect(filterTasks(tasks, emptyTaskFilters())).toEqual(tasks);
  expect(tasks).toHaveLength(2);
});
it("all words can match across fields, case and full width normalize", () => {
  expect(
    filterTasks(tasks, {
      ...emptyTaskFilters(),
      query: "교육일지 ａ４ 여백",
    }).map((t) => t.id),
  ).toEqual(["T1"]);
});
it("owner, phase, status and blocked filters combine", () => {
  expect(
    filterTasks(tasks, {
      ...emptyTaskFilters(),
      owner: "개발 A",
      phase: "검토",
      status: "검수",
      blockedOnly: true,
    }),
  ).toHaveLength(1);
  expect(
    filterTasks(tasks, {
      ...emptyTaskFilters(),
      owner: "개발 B",
      blockedOnly: true,
    }),
  ).toHaveLength(0);
});
it("query is literal text not a regex or executable expression", () => {
  expect(
    filterTasks(tasks, { ...emptyTaskFilters(), query: ".*" }),
  ).toHaveLength(0);
  expect(
    filterTasks(tasks, { ...emptyTaskFilters(), query: "<script>" }),
  ).toHaveLength(0);
});
it("layout does not change data and whitespace-only blocked is not blocker", () => {
  expect(filterTasks(tasks, { ...emptyTaskFilters(), layout: "list" })).toEqual(
    tasks,
  );
  expect(
    filterTasks([{ ...tasks[0], blocked: "  " }], {
      ...emptyTaskFilters(),
      blockedOnly: true,
    }),
  ).toHaveLength(0);
});

it("unfinished queue excludes completion and composes with other constraints", () => {
  const data = [...tasks, { ...tasks[0], id: "T3", status: "완료" as const }];
  expect(
    filterTasks(data, { ...emptyTaskFilters(), unfinishedOnly: true }),
  ).toHaveLength(2);
  expect(
    filterTasks(data, {
      ...emptyTaskFilters(),
      unfinishedOnly: true,
      status: "완료",
    }),
  ).toHaveLength(0);
});
