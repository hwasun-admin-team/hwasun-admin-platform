import { describe, expect, it } from "vitest";
import { createEmptyDutyPlan, dutyPlanCsv, moveDutyTask, normalizeDutyRoleTitle, removeDutyDomain, renameDutyEntity, reorderDutyDomain, validateDutyPlan, validateDutySchedule } from "../src/staff-duty-model";
import { issueDutyInstruction } from "../src/staff-duty-calendar-actions";
import { listDutyOccurrences, toggleDutyOccurrence } from "../src/staff-duty-progress";
import { dutyFixture } from "./staff-duty-fixture";

describe("duty plan migration and retained identity", () => {
  it("migrates v1 source records without inferring type, schedule, people or authority", () => {
    const plan = dutyFixture();
    plan.roles[1].title = "행정팀장"; plan.tasks[0].origin.role = "행정팀장";
    const old = { ...plan, version: 1, permission: "coordinator" };
    const checked = validateDutyPlan(old);
    expect(checked.version).toBe(3); expect(checked.roles[1]).toMatchObject({ id: plan.roles[1].id, title: "부원장" });
    expect(checked.tasks[0]).toMatchObject({ id: plan.tasks[0].id, origin: { role: "행정팀장" }, workType: null, schedule: { kind: "none", dueDate: null }, scheduleVersion: 0, checklist: [] });
    expect(checked.progress).toEqual([]); expect(checked.instructions).toEqual([]); expect(checked).not.toHaveProperty("permission");
    expect(old.roles[1].title).toBe("행정팀장");
  });

  it("migrates v2 weekday/month-day without changing historical completion labels", () => {
    const plan = dutyFixture(), task = plan.tasks[0];
    const old = { ...plan, version: 2, tasks: [{ ...task, schedule: { kind: "weekly", startDate: "2027-01-01", endDate: null, weekday: 4 } }],
      progress: [{ id: "synthetic-event", taskId: task.id, roleId: task.roleId, scheduleVersion: 0, periodKey: "2027-01-07", dueDate: "2027-01-07", referenceDate: "2027-01-06", done: true, at: "2027-01-06T09:00:00Z", byRoleId: task.roleId, taskTitle: "과거 합성 업무명", roleTitle: "행정팀장" }] };
    const checked = validateDutyPlan(old);
    expect(checked.tasks[0].schedule).toMatchObject({ kind: "weekly", weekdays: [4] });
    expect(checked.progress[0]).toMatchObject({ taskTitle: "과거 합성 업무명", roleTitle: "행정팀장", periodKey: "2027-01-07" });
    expect(validateDutySchedule({ kind: "monthly", startDate: "2027-01-01", endDate: null, day: 31 })).toMatchObject({ days: [31] });
  });

  it("preserves other edited position labels and validates exactly five unique IDs", () => {
    const plan = dutyFixture(); plan.roles[1].title = "합성 지원 직책";
    expect(validateDutyPlan(plan).roles[1].title).toBe("합성 지원 직책");
    expect(normalizeDutyRoleTitle("행정팀장 보조")).toBe("행정팀장 보조");
    expect(createEmptyDutyPlan().roles.map(role => role.title)).toContain("부원장");
    expect(() => validateDutyPlan({ ...plan, roles: plan.roles.slice(1) })).toThrow();
    expect(() => validateDutyPlan({ ...plan, roles: plan.roles.map(() => plan.roles[0]) })).toThrow();
  });

  it("moves/reorders by immutable ID while retaining original evidence", () => {
    const plan = dutyFixture({}, {}), first = plan.tasks[0], second = plan.tasks[1];
    const moved = moveDutyTask(plan, second.id, { domainId: first.domainId, roleId: first.roleId }, first.id);
    expect(moved.tasks[0].id).toBe(second.id); expect(moved.tasks[1].origin).toEqual(first.origin);
    expect(plan.tasks[0].id).toBe(first.id);
    const renamed = renameDutyEntity(moved, "task", first.id, "수정한 합성 표시명");
    expect(renamed.tasks.find(task => task.id === first.id)?.origin).toEqual(first.origin);
    const ordered = reorderDutyDomain(plan, plan.domains[0].id, null);
    expect(ordered.domains.at(-1)?.id).toBe(plan.domains[0].id);
    expect(() => moveDutyTask(plan, first.id, { roleId: "unknown", domainId: null })).toThrow();
  });

  it("exports all assigned/unassigned tasks and nested items with spreadsheet formula protection", () => {
    const plan = dutyFixture({ title: "=SYNTHETIC_FORMULA", checklist: [{ id: "child", title: "합성 세부 항목", workType: null, schedule: null }] }, { title: "미배정 합성 업무", domainId: null, roleId: null });
    const csv = dutyPlanCsv(plan);
    expect(csv).toContain("'=SYNTHETIC_FORMULA"); expect(csv).toContain("합성 세부 항목"); expect(csv).toContain("미배정 합성 업무"); expect(csv.startsWith("\uFEFF")).toBe(true);
  });
});

it("blocks category removal while assigned or unassigned tasks remain in it", () => {
  let plan = dutyFixture({}, { roleId: null }); const task = plan.tasks[0], category = plan.domains[0].id;
  const occurrence = listDutyOccurrences(plan, "2027-01-01", "2027-12-31")[0];
  plan = toggleDutyOccurrence(plan, occurrence.key, true, plan.roles[0].id, "2027-01-04T00:00:00Z", "2027-01-04");
  plan = issueDutyInstruction(plan, task.id, plan.roles[0].id, plan.roles[1].id, "합성 보존 확인", "2027-01-04T01:00:00Z");
  const before = structuredClone(plan);
  expect(() => removeDutyDomain(plan, category)).toThrow("다른 구분으로 옮긴 뒤");
  expect(plan).toEqual(before);
  const unassignedOnly = moveDutyTask(plan, task.id, { domainId: null, roleId: task.roleId });
  expect(() => removeDutyDomain(unassignedOnly, category)).toThrow("다른 구분으로 옮긴 뒤");
});

it("allows removing the last category after moving its tasks and still exports them under 기타", () => {
  const plan = dutyFixture(); plan.domains = [plan.domains[0]];
  const task = plan.tasks[0];
  const moved = moveDutyTask(plan, task.id, { domainId: null, roleId: task.roleId });
  const next = removeDutyDomain(moved, plan.domains[0].id);
  expect(next.domains).toEqual([]); expect(validateDutyPlan(next)).toEqual(next);
  expect(next.tasks[0]).toMatchObject({ domainId: null, roleId: plan.tasks[0].roleId });
  expect(dutyPlanCsv(next)).toContain(next.tasks[0].title);
  expect(() => removeDutyDomain(next, "missing-domain")).toThrow("찾지 못했습니다");
});

it.each([
  { kind: "dates", dates: ["2027-02-29"] },
  { kind: "dates", dates: ["2027-01-01", "2027-01-01"] },
  { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [] },
  { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [0] },
  { kind: "daily", startDate: "2027-02-01", endDate: "2027-01-01", weekdaysOnly: true },
])("rejects invalid recurrence dates: %j", schedule => expect(() => validateDutySchedule(schedule)).toThrow());

it("rejects dangling checklist schedule kinds and imported task references", () => {
  const plan = dutyFixture({ schedule: { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [1] }, checklist: [{ id: "child", title: "합성 세부", workType: null, schedule: { kind: "dates", dates: ["2027-01-01"] } }] });
  expect(() => validateDutyPlan(plan)).toThrow("반복 방식");
  expect(() => validateDutyPlan({ ...dutyFixture(), tasks: [{ ...dutyFixture().tasks[0], roleId: "unlinked" }] })).toThrow();
});
