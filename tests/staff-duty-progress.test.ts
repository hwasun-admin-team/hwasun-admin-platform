import { describe, expect, it } from "vitest";
import { dutyDateAdd, dutyWeekRange, listDutyOccurrences, toggleDutyChecklistItem, toggleDutyOccurrence } from "../src/staff-duty-progress";
import { validateDutyPlan, type DutySchedule } from "../src/staff-duty-model";
import { dutyFixture } from "./staff-duty-fixture";

const weekly: DutySchedule = { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [1, 2, 4] };
const at = "2027-01-07T03:00:00.000Z";
describe("grouped recurrence and independent completion", () => {
  it("groups multiple weekdays into one cycle and keeps the next week unchecked", () => {
    const plan = dutyFixture({ schedule: weekly });
    const current = listDutyOccurrences(plan, "2027-01-04", "2027-01-10");
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({ workDates: ["2027-01-04", "2027-01-05", "2027-01-07"], dueDate: "2027-01-07", visibleFrom: "2027-01-03", done: false });
    const done = toggleDutyOccurrence(plan, current[0].key, true, plan.roles[0].id, at, "2027-01-07");
    expect(listDutyOccurrences(done, "2027-01-04", "2027-01-10")[0].done).toBe(true);
    expect(listDutyOccurrences(done, "2027-01-11", "2027-01-17")[0].done).toBe(false);
  });

  it.each([[2027, "2027-02-28"], [2028, "2028-02-29"]])("clamps and deduplicates month end in %s", (year, last) => {
    const plan = { ...dutyFixture({ schedule: { kind: "monthly", startDate: `${year}-01-01`, endDate: null, days: [20, 28, 29, 30, 31] } }), year };
    const current = listDutyOccurrences(plan, `${year}-02-01`, last);
    expect(current).toHaveLength(1); expect(current[0].dueDate).toBe(last);
    expect(new Set(current[0].workDates).size).toBe(current[0].workDates.length);
  });

  it("derives monthly deadline from the union of parent and child dates", () => {
    const plan = dutyFixture({ schedule: { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [20] },
      checklist: [{ id: "child", title: "합성 월말 항목", workType: null, schedule: { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [31] } }] });
    const item = listDutyOccurrences(plan, "2027-02-01", "2027-02-28")[0];
    expect(item.workDates).toEqual(["2027-02-20", "2027-02-28"]); expect(item.dueDate).toBe("2027-02-28");
    expect(() => toggleDutyChecklistItem(plan, item.key, "child", true, plan.roles[0].id, "2027-02-20T00:00:00Z", "2027-02-20")).toThrow("표시일부터");
  });

  it("counts children as executable units without counting their parent twice", () => {
    const checklist = [1, 2, 3].map(n => ({ id: `child-${n}`, title: `합성 세부 ${n}`, workType: null, schedule: null }));
    const plan = dutyFixture({ checklist }, {}, {}), occurrences = listDutyOccurrences(plan, "2027-01-01", "2027-12-31");
    expect(occurrences.reduce((sum, item) => sum + item.totalCount, 0)).toBe(5);
    const next = toggleDutyChecklistItem(plan, occurrences[0].key, "child-1", true, plan.roles[0].id, at, "2027-01-07");
    const current = listDutyOccurrences(next, "2027-01-01", "2027-12-31")[0];
    expect(current).toMatchObject({ completedCount: 1, totalCount: 3, done: false });
    expect(() => toggleDutyOccurrence(next, current.key, true, plan.roles[0].id, at, "2027-01-07")).toThrow("각각");
    const undone = toggleDutyChecklistItem(next, current.key, "child-1", false, plan.roles[0].id, at, "2027-01-07");
    expect(undone.progress.map(event => event.done)).toEqual([true, false]);
    expect(undone.progress[0]).toMatchObject({ checklistItemId: "child-1", checklistItemTitle: "합성 세부 1" });
  });

  it("treats several explicit dates as one cycle and weekdays-only daily work as separate cycles", () => {
    const explicit = dutyFixture({ schedule: { kind: "dates", dates: ["2027-01-04", "2027-01-06", "2027-02-01"] } });
    expect(listDutyOccurrences(explicit, "2027-01-01", "2027-12-31")).toHaveLength(1);
    expect(listDutyOccurrences(explicit, "2027-01-04", "2027-01-04")[0].dueDate).toBe("2027-02-01");
    const daily = dutyFixture({ schedule: { kind: "daily", startDate: "2027-01-01", endDate: "2027-01-10", weekdaysOnly: true } });
    expect(listDutyOccurrences(daily, "2027-01-01", "2027-01-10")).toHaveLength(6);
  });

  it("does not invent a parent execution when every bounded child is inactive in a cycle", () => {
    const plan = dutyFixture({ schedule: { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [31] },
      checklist: [{ id: "feb-only", title: "합성 2월 세부", workType: null, schedule: { kind: "monthly", startDate: "2027-02-01", endDate: "2027-02-28", days: [20] } }] });
    expect(listDutyOccurrences(plan, "2027-01-01", "2027-01-31")).toEqual([]);
    expect(listDutyOccurrences(plan, "2027-02-01", "2027-02-28")[0]).toMatchObject({ totalCount: 1, dueDate: "2027-02-28" });
  });

  it("retains migrated v2 completion when its old single-date occurrence still exists", () => {
    const base = dutyFixture(), task = base.tasks[0];
    const plan = validateDutyPlan({ ...base, version: 2, tasks: [{ ...task, schedule: { kind: "weekly", startDate: "2027-01-01", endDate: null, weekday: 4 } }],
      progress: [{ id: "synthetic-old-event", taskId: task.id, roleId: task.roleId, scheduleVersion: 0, periodKey: "2027-01-07", dueDate: "2027-01-07", referenceDate: "2027-01-07", done: true, at, byRoleId: task.roleId, taskTitle: task.title, roleTitle: base.roles[0].title }] });
    expect(listDutyOccurrences(plan, "2027-01-04", "2027-01-10")[0].done).toBe(true);
    expect(listDutyOccurrences(plan, "2027-01-11", "2027-01-17")[0].done).toBe(false);
  });

  it("blocks stale assignments, future instances, forged keys and other positions", () => {
    const plan = dutyFixture({ schedule: weekly }), item = listDutyOccurrences(plan, "2027-01-04", "2027-01-10")[0];
    expect(() => toggleDutyOccurrence(plan, item.key, true, plan.roles[1].id, at, "2027-01-07")).toThrow("선택한 직책");
    expect(() => toggleDutyOccurrence(plan, item.key, true, plan.roles[0].id, at, "2027-01-02")).toThrow("표시일");
    const changed = structuredClone(plan); changed.tasks[0].scheduleVersion++;
    expect(() => toggleDutyOccurrence(changed, item.key, true, plan.roles[0].id, at, "2027-01-07")).toThrow("변경됐습니다");
    expect(() => toggleDutyOccurrence(plan, "not-json", true, plan.roles[0].id, at, "2027-01-07")).toThrow();
    expect(() => toggleDutyOccurrence(plan, item.key, true, plan.roles[0].id, "2027-02-30T00:00:00Z", "2027-01-07")).toThrow();
  });
});

it("uses Monday boundaries and calendar validation without the browser timezone", () => {
  expect(dutyWeekRange("2027-01-03")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  expect(dutyDateAdd("2028-02-28", 1)).toBe("2028-02-29");
  expect(() => dutyDateAdd("2027-02-29", 0)).toThrow();
  expect(() => listDutyOccurrences(dutyFixture(), "2027-01-02", "2027-01-01")).toThrow();
});
