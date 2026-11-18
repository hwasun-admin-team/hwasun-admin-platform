import { describe, expect, it } from "vitest";
import { acknowledgeDutyInstruction, addDutyChecklistItem, issueDutyInstruction, moveDutyWorkDate, placeDutyOnDate, removeDutyFromDate, resolveDutyPlacementKind, setDutyChecklistSchedule, setDutySchedule } from "../src/staff-duty-calendar-actions";
import { listDutyOccurrences, toggleDutyChecklistItem, toggleDutyOccurrence } from "../src/staff-duty-progress";
import { validateDutyPlan, type DutyPlan, type DutySchedule } from "../src/staff-duty-model";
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
    const bounds = { startDate: "2027-01-10", endDate: "2027-02-28" };
    const plan = dutyFixture({ schedule: { kind: "monthly", ...bounds, days: [20] } }), id = plan.tasks[0].id;
    let next = addDutyChecklistItem(plan, id, "합성 세부");
    const child = next.tasks[0].checklist[0];
    next = placeDutyOnDate(next, id, "2027-01-31", "monthly", child.id);
    expect(next.tasks[0].schedule).toMatchObject({ days: [20] });
    expect(next.tasks[0].checklist[0].schedule).toEqual({ kind: "monthly", ...bounds, days: [20, 31] });
    expect(() => placeDutyOnDate(next, id, "2027-03-01", "monthly", child.id)).toThrow("반복 시작일");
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

  it("acknowledges a legacy instruction once for its original recipient after reassignment", () => {
    const plan = dutyFixture();
    const [manager, recipient, nextOwner] = plan.roles, task = plan.tasks[0];
    const at = "2027-01-04T00:00:00Z";
    plan.instructions = [{ id: "old-instruction", taskId: task.id, byRoleId: manager.id, byRoleTitle: manager.title, toRoleId: recipient.id, at, message: "이전 업무 안내" }];
    const moved = issueDutyInstruction(plan, task.id, nextOwner.id, manager.id, "다음 업무 안내", at);
    expect(() => acknowledgeDutyInstruction(moved, "old-instruction", nextOwner.id, at)).toThrow("이 직책");
    const acknowledged = acknowledgeDutyInstruction(moved, "old-instruction", recipient.id, at);
    expect(acknowledged.tasks).toEqual(moved.tasks);
    expect(acknowledged.instructions).toEqual([{ ...plan.instructions[0], acknowledgedAt: at }, moved.instructions[1]]);
    expect(acknowledgeDutyInstruction(acknowledged, "old-instruction", recipient.id, "2027-01-05T00:00:00Z")).toEqual(acknowledged);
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

const twoChildren = () => [
  { id: "chosen-child", title: "합성 선택 업무", workType: null, schedule: null },
  { id: "sibling-child", title: "합성 다른 업무", workType: null, schedule: null },
];
const yearOccurrences = (plan: DutyPlan) => listDutyOccurrences(plan, "2027-01-01", "2027-12-31");

describe("direct first calendar placement", () => {
  it("resolves automatic placement consistently while retaining weekly/monthly inheritance", () => {
    for (const schedule of [{ kind: "none", dueDate: null }, { kind: "daily", startDate: "2027-01-01", endDate: null, weekdaysOnly: true }] as DutySchedule[]) {
      const plan = dutyFixture({ schedule, checklist: twoChildren() }), id = plan.tasks[0].id;
      expect(resolveDutyPlacementKind(plan, id)).toBe("dates");
      expect(resolveDutyPlacementKind(plan, id, "chosen-child")).toBe("dates");
    }
    for (const schedule of [
      { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [1] },
      { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [5] },
    ] as DutySchedule[]) {
      const plan = dutyFixture({ schedule, checklist: twoChildren() });
      expect(resolveDutyPlacementKind(plan, plan.tasks[0].id, "chosen-child")).toBe(schedule.kind);
    }
  });

  it("dates a standing parent directly without transferring old standing completion", () => {
    let plan = dutyFixture(); const id = plan.tasks[0].id, old = yearOccurrences(plan)[0];
    plan = toggleDutyOccurrence(plan, old.key, true, plan.roles[0].id, "2027-01-05T00:00:00Z", "2027-01-05");
    const next = placeDutyOnDate(plan, id, "2027-01-05", resolveDutyPlacementKind(plan, id));
    expect(next.tasks[0]).toMatchObject({ id, schedule: { kind: "dates", dates: ["2027-01-05"] }, scheduleVersion: plan.tasks[0].scheduleVersion, origin: plan.tasks[0].origin });
    expect(next.progress).toEqual(plan.progress); expect(yearOccurrences(next)[0].done).toBe(false);
    expect(yearOccurrences(next)[0].key).not.toBe(old.key);
  });

  it("keeps an existing single deadline when another explicit date is added", () => {
    const plan = dutyFixture({ schedule: { kind: "none", dueDate: "2027-01-04" } });
    const next = placeDutyOnDate(plan, plan.tasks[0].id, "2027-01-05", "dates");
    expect(next.tasks[0].schedule).toEqual({ kind: "dates", dates: ["2027-01-04", "2027-01-05"] });
  });

  it("keeps an already completed one-time parent unchanged when dropped on the same date", () => {
    let plan = dutyFixture({ schedule: { kind: "none", dueDate: "2027-01-05" } });
    const occurrence = yearOccurrences(plan)[0];
    plan = toggleDutyOccurrence(plan, occurrence.key, true, plan.roles[0].id, "2027-01-05T00:00:00Z", "2027-01-05");
    expect(placeDutyOnDate(plan, plan.tasks[0].id, "2027-01-05", "dates")).toEqual(plan);
    expect(yearOccurrences(plan)[0].done).toBe(true);
  });

  it("dates only the selected standing child, leaving parent/sibling plans and completion unchanged", () => {
    let plan = dutyFixture({ checklist: twoChildren() }); const id = plan.tasks[0].id;
    for (const itemId of ["chosen-child", "sibling-child"]) plan = toggleDutyChecklistItem(plan, yearOccurrences(plan)[0].key, itemId, true, plan.roles[0].id, "2027-01-05T00:00:00Z", "2027-01-05");
    const before = structuredClone(plan), next = placeDutyOnDate(plan, id, "2027-01-05", "dates", "chosen-child");
    expect(next.tasks[0].schedule).toEqual(before.tasks[0].schedule);
    expect(next.tasks[0].checklist[1]).toEqual(before.tasks[0].checklist[1]);
    expect(next.tasks[0].scheduleVersion).toBe(before.tasks[0].scheduleVersion);
    expect(next.progress).toEqual(before.progress); expect(plan).toEqual(before);
    const dated = yearOccurrences(next).find(item => item.periodKey === "2027:dates")!, standing = yearOccurrences(next).find(item => item.periodKey === "2027:standing")!;
    expect(dated.checklist).toHaveLength(1); expect(dated.checklist[0]).toMatchObject({ id: "chosen-child", done: false, workDates: ["2027-01-05"] });
    expect(standing.checklist).toHaveLength(1); expect(standing.checklist[0]).toMatchObject({ id: "sibling-child", done: true, workDates: [] });
    expect(dated.scheduleLabel).toContain("이번만");
  });

  it("never aliases old same-day daily child completion into the new one-off dates cycle", () => {
    let plan = dutyFixture({ schedule: { kind: "daily", startDate: "2027-01-04", endDate: "2027-01-08", weekdaysOnly: true }, checklist: twoChildren() });
    const id = plan.tasks[0].id, daily = yearOccurrences(plan).find(item => item.periodKey === "2027-01-05")!;
    for (const itemId of ["chosen-child", "sibling-child"]) plan = toggleDutyChecklistItem(plan, daily.key, itemId, true, plan.roles[0].id, "2027-01-05T00:00:00Z", "2027-01-05");
    expect(placeDutyOnDate(plan, id, "2027-01-05", "dates", "chosen-child")).toEqual(plan);
    const before = structuredClone(plan), next = setDutyChecklistSchedule(plan, id, "chosen-child", { kind: "dates", dates: ["2027-01-05"] });
    expect(next.tasks[0].schedule).toEqual(before.tasks[0].schedule); expect(next.tasks[0].scheduleVersion).toBe(before.tasks[0].scheduleVersion);
    expect(next.tasks[0].checklist[1]).toEqual(before.tasks[0].checklist[1]); expect(next.progress).toEqual(before.progress);
    const oneOff = yearOccurrences(next).find(item => item.periodKey === "2027:dates")!;
    expect(oneOff.checklist[0]).toMatchObject({ id: "chosen-child", done: false, visibleFrom: "2027-01-05" });
    expect(yearOccurrences(next).find(item => item.periodKey === "2027-01-05")!.checklist[0]).toMatchObject({ id: "sibling-child", done: true });
    const completed = toggleDutyChecklistItem(next, oneOff.key, "chosen-child", true, plan.roles[0].id, "2027-01-05T01:00:00Z", "2027-01-05");
    expect(completed.progress).toHaveLength(3); expect(completed.progress[2].periodKey).toBe("2027:dates");
    expect(validateDutyPlan(JSON.parse(JSON.stringify(completed)))).toEqual(completed);
  });

  it("preserves an independently dated child and its completion when its standing parent is dropped", () => {
    let plan = dutyFixture({ checklist: [
      { id: "chosen-child", title: "합성 기존 날짜", workType: null, schedule: { kind: "dates", dates: ["2027-01-05"] } },
      twoChildren()[1],
    ] });
    const dated = yearOccurrences(plan).find(item => item.periodKey === "2027:dates")!;
    plan = toggleDutyChecklistItem(plan, dated.key, "chosen-child", true, plan.roles[0].id, "2027-01-05T00:00:00Z", "2027-01-05");
    const next = placeDutyOnDate(plan, plan.tasks[0].id, "2027-01-06", "dates");
    expect(next.tasks[0].checklist[0]).toEqual(plan.tasks[0].checklist[0]);
    expect(next.tasks[0].scheduleVersion).toBe(plan.tasks[0].scheduleVersion); expect(next.progress).toEqual(plan.progress);
    const current = yearOccurrences(next)[0];
    expect(current).toMatchObject({ key: dated.key, workDates: ["2027-01-05", "2027-01-06"], completedCount: 1, totalCount: 2 });
    expect(current.checklist.find(item => item.id === "chosen-child")?.done).toBe(true);
    expect(current.checklist.find(item => item.id === "sibling-child")?.done).toBe(false);
  });

  it("adds one-time exceptions before or after a daily window without changing the repeat rule", () => {
    const plan = dutyFixture({ schedule: { kind: "daily", startDate: "2027-01-04", endDate: "2027-01-08", weekdaysOnly: true }, checklist: twoChildren() });
    expect(placeDutyOnDate(plan, plan.tasks[0].id, "2027-01-05", "dates")).toEqual(plan);
    const id = plan.tasks[0].id, dates = ["2027-01-03", "2027-01-09", "2027-01-11"];
    const next = dates.reduce((current, date) => placeDutyOnDate(current, id, date, "dates"), plan);
    expect(next.tasks[0]).toEqual({ ...plan.tasks[0], extraDates: dates });
    for (const date of dates) expect(placeDutyOnDate(next, id, date, "dates")).toEqual(next);
    const occurrences = yearOccurrences(next);
    expect(occurrences.map(cycle => cycle.periodKey)).toEqual([
      "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-06",
      "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-11",
    ]);
    expect(occurrences.every(cycle => cycle.totalCount === 2)).toBe(true);
  });

  it("supports the bounded child-dates exception through advanced settings and backup validation", () => {
    const plan = dutyFixture({ checklist: twoChildren() }), task = plan.tasks[0];
    const changed = setDutyChecklistSchedule(plan, task.id, "chosen-child", { kind: "dates", dates: ["2027-01-05"] });
    expect(changed.tasks[0].schedule).toEqual(plan.tasks[0].schedule);
    expect(changed.tasks[0].checklist[1]).toEqual(plan.tasks[0].checklist[1]);
    expect(changed.tasks[0].scheduleVersion).toBe(plan.tasks[0].scheduleVersion);
    expect(validateDutyPlan(JSON.parse(JSON.stringify(changed)))).toEqual(changed);
    expect(setDutyChecklistSchedule(changed, task.id, "chosen-child", null).tasks[0].checklist[0].schedule).toBeNull();
    expect(() => setDutyChecklistSchedule(plan, task.id, "chosen-child", { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [1] })).toThrow("반복 방식");
  });
});

describe("moving an existing calendar bar", () => {
  it("moves one inherited child's date once without moving its sibling or next week's schedule", () => {
    const plan = dutyFixture({
      schedule: { kind: "weekly", startDate: "2027-01-01", endDate: "2027-01-31", weekdays: [1, 3] },
      checklist: twoChildren(),
    });
    const task = plan.tasks[0], original = yearOccurrences(plan).find(cycle => cycle.workDates.includes("2027-01-04"))!;
    const move = (source: DutyPlan, date: string, key = original.key) =>
      moveDutyWorkDate(source, task.id, "2027-01-04", date, "chosen-child", key);
    expect(() => move(plan, "2027-01-05", "obsolete-key")).toThrow("회차");
    expect(() => move(plan, "2027-01-06")).toThrow("이미");
    const next = move(plan, "2027-01-05");
    const [chosen, sibling] = next.tasks[0].checklist;
    expect(chosen).toEqual({ ...task.checklist[0], extraDates: ["2027-01-05"], excludedDates: ["2027-01-04"] });
    expect(sibling).toEqual(task.checklist[1]);
    expect(next.tasks[0].schedule).toEqual(task.schedule);
    const cycles = yearOccurrences(next);
    expect(cycles.find(cycle => cycle.key === original.key)?.checklist.map(item => item.workDates)).toEqual([
      ["2027-01-05", "2027-01-06"], ["2027-01-04", "2027-01-06"],
    ]);
    expect(cycles.find(cycle => cycle.workDates.includes("2027-01-11"))?.checklist.every(item => item.workDates.includes("2027-01-11"))).toBe(true);
    expect(() => move(next, "2027-01-05")).toThrow("원래 날짜");
    expect(validateDutyPlan(JSON.parse(JSON.stringify(next)))).toEqual(next);
    const completed = toggleDutyChecklistItem(plan, original.key, chosen.id, true, plan.roles[0].id, "2027-01-06T01:00:00Z", "2027-01-06");
    expect(() => move(completed, "2027-01-05")).toThrow("완료 기록");
  });
});
