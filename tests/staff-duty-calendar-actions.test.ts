import { describe, expect, it } from "vitest";
import { addDutyChecklistItem, issueDutyInstruction, placeDutyOnDate, removeDutyFromDate, setDutyChecklistSchedule, setDutySchedule } from "../src/staff-duty-calendar-actions";
import { listDutyOccurrences, toggleDutyOccurrence } from "../src/staff-duty-progress";
import { dutyFixture } from "./staff-duty-fixture";

describe("calendar placements change the single plan document", () => {
  it("adds multiple weekdays once, removes one day, and protects the last day", () => {
    const plan = dutyFixture(), id = plan.tasks[0].id;
    let next = placeDutyOnDate(plan, id, "2027-01-04", "weekly");
    next = placeDutyOnDate(next, id, "2027-01-05", "weekly"); next = placeDutyOnDate(next, id, "2027-01-07", "weekly"); next = placeDutyOnDate(next, id, "2027-01-07", "weekly");
    expect(next.tasks[0].schedule).toMatchObject({ weekdays: [1, 2, 4] });
    expect(listDutyOccurrences(next, "2027-01-04", "2027-01-10")).toHaveLength(1);
    next = removeDutyFromDate(next, id, "2027-01-05"); expect(next.tasks[0].schedule).toMatchObject({ weekdays: [1, 4] });
    next = removeDutyFromDate(next, id, "2027-01-04");
    expect(() => removeDutyFromDate(next, id, "2027-01-07")).toThrow("마지막 날짜");
    expect(plan.tasks[0].schedule.kind).toBe("none");
  });

  it("keeps child placements separate and restores explicit parent inheritance", () => {
    const plan = dutyFixture(), id = plan.tasks[0].id;
    let next = addDutyChecklistItem(placeDutyOnDate(plan, id, "2027-02-20", "monthly"), id, "합성 세부");
    const child = next.tasks[0].checklist[0];
    next = placeDutyOnDate(next, id, "2027-01-31", "monthly", child.id);
    expect(next.tasks[0].schedule).toMatchObject({ days: [20] });
    expect(next.tasks[0].checklist[0].schedule).toMatchObject({ days: [31] });
    expect(listDutyOccurrences(next, "2027-02-01", "2027-02-28")[0].dueDate).toBe("2027-02-28");
    expect(setDutyChecklistSchedule(next, id, child.id, null).tasks[0].checklist[0].schedule).toBeNull();
  });

  it("does not let old completion reappear after recurrence shape changes or version reuse", () => {
    let plan = dutyFixture(); const task = plan.tasks[0];
    const occurrence = listDutyOccurrences(plan, "2027-01-01", "2027-12-31")[0];
    plan = toggleDutyOccurrence(plan, occurrence.key, true, plan.roles[0].id, "2027-01-04T00:00:00Z", "2027-01-04");
    plan.tasks[0].scheduleVersion = 0;
    const next = setDutySchedule(plan, task.id, { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [1] });
    expect(next.tasks[0].scheduleVersion).toBeGreaterThan(plan.progress[0].scheduleVersion);
    expect(next.progress).toEqual(plan.progress); expect(listDutyOccurrences(next, "2027-01-04", "2027-01-10")[0].done).toBe(false);
  });

  it("records only explicit instructions and preserves earlier recipient history on reassignment", () => {
    const plan = dutyFixture(); expect(plan.instructions).toEqual([]);
    const task = plan.tasks[0], from = plan.roles[0], to = plan.roles[1];
    const one = issueDutyInstruction(plan, task.id, to.id, from.id, "합성 확인 요청", "2027-01-04T00:00:00Z");
    expect(one.tasks[0].roleId).toBe(to.id); expect(one.instructions[0]).toMatchObject({ taskId: task.id, byRoleId: from.id, byRoleTitle: from.title, toRoleId: to.id, message: "합성 확인 요청" });
    const two = issueDutyInstruction(one, task.id, from.id, to.id, "합성 재배정", "2027-01-05T00:00:00Z");
    expect(two.instructions[0]).toEqual(one.instructions[0]); expect(two.instructions).toHaveLength(2);
    expect(() => issueDutyInstruction(plan, task.id, "unknown", from.id, "합성", "2027-01-04T00:00:00Z")).toThrow();
  });

  it("rejects unknown tasks, out-of-year dates, mismatched child kinds and ranges", () => {
    const plan = dutyFixture({ schedule: { kind: "weekly", startDate: "2027-03-01", endDate: "2027-03-31", weekdays: [1] } }), id = plan.tasks[0].id;
    expect(() => placeDutyOnDate(plan, "missing", "2027-03-01", "weekly")).toThrow();
    expect(() => placeDutyOnDate(plan, id, "2028-03-01", "weekly")).toThrow("계획 연도");
    expect(() => placeDutyOnDate(plan, id, "2027-02-01", "weekly")).toThrow("반복 시작일");
    const next = addDutyChecklistItem(plan, id, "합성 세부");
    expect(() => placeDutyOnDate(next, id, "2027-03-01", "monthly", next.tasks[0].checklist[0].id)).toThrow("같은 반복");
    expect(() => placeDutyOnDate(next, id, "2027-02-01", "weekly", next.tasks[0].checklist[0].id)).toThrow("반복 시작일");
  });
});
