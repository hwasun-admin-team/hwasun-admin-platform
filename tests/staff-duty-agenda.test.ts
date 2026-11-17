import { describe, expect, it } from "vitest";
import { buildDutyAgenda, type DutyAgendaDays } from "../src/staff-duty-agenda";
import { toggleDutyChecklistItem } from "../src/staff-duty-progress";
import { type DutyPlan, type DutySchedule } from "../src/staff-duty-model";
import { dutyFixture } from "./staff-duty-fixture";

function weeklyPlan(): DutyPlan {
  const parent: DutySchedule = { kind: "weekly", startDate: "2027-01-04", endDate: null, weekdays: [1, 4] };
  return dutyFixture({ title: "합성 부모", schedule: parent, checklist: [
    { id: "inherited", title: "합성 상위 일정", workType: null, schedule: null },
    { id: "custom", title: "합성 별도 일정", workType: "secondary", schedule: { kind: "weekly", startDate: "2027-01-04", endDate: null, weekdays: [2, 5] } },
  ] });
}
function agenda(plan: DutyPlan, referenceDate: string, horizonDays: DutyAgendaDays = 7, includeCompleted = false) {
  return buildDutyAgenda(plan, { roleId: plan.roles[0].id, referenceDate, horizonDays, includeCompleted });
}

describe("actual leaf work in the next days", () => {
  it("shows every real upcoming child date before early-check eligibility, once per execution", () => {
    const plan = weeklyPlan(), before = JSON.stringify(plan), result = agenda(plan, "2027-01-01");
    expect(result).toMatchObject({ referenceDate: "2027-01-01", horizonDays: 7, from: "2027-01-02", to: "2027-01-08", planYear: 2027 });
    expect(result.upcoming).toHaveLength(2);
    const inherited = result.upcoming.find(item => item.itemId === "inherited")!, custom = result.upcoming.find(item => item.itemId === "custom")!;
    expect(inherited).toMatchObject({ workDates: ["2027-01-04", "2027-01-07"], upcomingDates: ["2027-01-04", "2027-01-07"], inheritsSchedule: true, dueDate: "2027-01-07", cycleDueDate: "2027-01-08", canComplete: false });
    expect(custom).toMatchObject({ workDates: ["2027-01-05", "2027-01-08"], upcomingDates: ["2027-01-05", "2027-01-08"], inheritsSchedule: false, dueDate: "2027-01-08", cycleDueDate: "2027-01-08", canComplete: false });
    expect(inherited.occurrenceKey).toBe(custom.occurrenceKey); expect(inherited.key).not.toBe(custom.key);
    expect(result.upcoming.every(item => item.itemId !== null)).toBe(true);
    expect(() => toggleDutyChecklistItem(plan, inherited.occurrenceKey, inherited.itemId!, true, plan.roles[0].id, "2027-01-01T00:00:00Z", "2027-01-01")).toThrow("표시일");
    expect(JSON.stringify(plan)).toBe(before);
  });

  it.each([[7, 2], [14, 4], [30, 8]] as const)("shows exactly %s future dates without merging the next recurrence", (days, count) => {
    const result = agenda(weeklyPlan(), "2027-01-01", days);
    expect(result.upcoming).toHaveLength(count);
    expect(new Set(result.upcoming.map(item => item.key)).size).toBe(count);
    expect(result.upcoming.every(item => item.upcomingDates.every(date => date >= result.from && date <= result.to))).toBe(true);
  });

  it("separates an actual selected workday from an unfinished cycle already in progress", () => {
    const result = agenda(weeklyPlan(), "2027-01-05");
    expect(result.selected).toHaveLength(2);
    expect(result.selected.find(item => item.itemId === "custom")).toMatchObject({ state: "scheduled", scheduledOnReferenceDate: true, nextWorkDate: "2027-01-05", canComplete: true });
    expect(result.selected.find(item => item.itemId === "inherited")).toMatchObject({ state: "in-progress", scheduledOnReferenceDate: false, nextWorkDate: "2027-01-07", canComplete: true });
    expect(result.upcoming).toHaveLength(2);
    expect(new Set(result.upcoming.map(item => item.occurrenceKey)).size).toBe(1);
    expect(result.upcoming[0].occurrenceKey).not.toBe(result.selected[0].occurrenceKey);
  });

  it("suppresses completed past/future warnings while keeping checked selected units available to reopen", () => {
    const plan = weeklyPlan(), item = agenda(plan, "2027-01-05").selected.find(item => item.itemId === "custom")!;
    const completed = toggleDutyChecklistItem(plan, item.occurrenceKey, item.itemId!, true, plan.roles[0].id, "2027-01-05T03:00:00Z", "2027-01-05");
    expect(agenda(completed, "2027-01-05").selected.some(row => row.itemId === "custom")).toBe(false);
    expect(agenda(completed, "2027-01-05", 7, true).selected.find(row => row.itemId === "custom")).toMatchObject({ done: true, canComplete: true });
    const later = agenda(completed, "2027-01-09", 7, true);
    expect(later.overdue.map(row => row.itemId)).toEqual(["inherited"]);
    expect(later.upcoming).toHaveLength(2); expect(later.upcoming.every(row => !row.done)).toBe(true);
    expect(later.upcoming.every(row => row.occurrenceKey !== item.occurrenceKey)).toBe(true);
  });

  it("keeps name editing separate from cycle identity and historical child labels", () => {
    const plan = weeklyPlan(), item = agenda(plan, "2027-01-05").selected.find(item => item.itemId === "custom")!;
    const completed = toggleDutyChecklistItem(plan, item.occurrenceKey, item.itemId!, true, plan.roles[0].id, "2027-01-05T03:00:00Z", "2027-01-05");
    completed.tasks[0].title = "합성 부모 표시 수정"; completed.tasks[0].checklist[1].title = "합성 하위 표시 수정";
    const renamed = agenda(completed, "2027-01-05", 7, true).selected.find(row => row.itemId === "custom")!;
    expect(renamed).toMatchObject({ key: item.key, occurrenceKey: item.occurrenceKey, title: "합성 하위 표시 수정", taskTitle: "합성 부모 표시 수정", done: true });
    expect(completed.progress[0].checklistItemTitle).toBe("합성 별도 일정");
  });
});

describe("monthly deadlines, plan boundaries and missing schedules", () => {
  it("allows child day 5 before a parent's union deadline on day 23", () => {
    const plan = dutyFixture({ schedule: { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [23] }, checklist: [
      { id: "day-5", title: "합성 5일 업무", workType: null, schedule: { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [5] } },
      { id: "day-23", title: "합성 상위 날짜", workType: null, schedule: null },
    ] });
    const current = agenda(plan, "2027-02-05").selected;
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({ itemId: "day-5", dueDate: "2027-02-05", cycleDueDate: "2027-02-23", canComplete: true });
    expect(() => toggleDutyChecklistItem(plan, current[0].occurrenceKey, "day-5", true, plan.roles[0].id, "2027-02-05T00:00:00Z", "2027-02-05")).not.toThrow();
    const later = agenda(plan, "2027-02-05", 30).upcoming.find(item => item.itemId === "day-23" && item.cycleDueDate === "2027-02-23")!;
    expect(later.canComplete).toBe(false);
  });

  it("uses inherited multiple dates and the real last monthly workday without waiting to check the first", () => {
    const plan = dutyFixture({ schedule: { kind: "monthly", startDate: "2027-01-01", endDate: null, days: [5, 23] }, checklist: [
      { id: "both", title: "합성 복수 날짜", workType: null, schedule: null },
    ] });
    const current = agenda(plan, "2027-02-05").selected[0];
    expect(current).toMatchObject({ workDates: ["2027-02-05", "2027-02-23"], dueDate: "2027-02-23", canComplete: true });
    expect(() => toggleDutyChecklistItem(plan, current.occurrenceKey, "both", true, plan.roles[0].id, "2027-02-05T00:00:00Z", "2027-02-05")).not.toThrow();
  });

  it("preserves leap-month deadlines and exact horizon endpoints", () => {
    const plan = { ...dutyFixture({ schedule: { kind: "monthly", startDate: "2028-01-01", endDate: null, days: [20, 31] } }), year: 2028 };
    const result = agenda(plan, "2028-02-22");
    expect(result.to).toBe("2028-02-29");
    expect(result.selected).toHaveLength(1);
    expect(result.selected[0]).toMatchObject({ state: "in-progress", dueDate: "2028-02-29", upcomingDates: ["2028-02-29"] });
    const endpoint = dutyFixture({ schedule: { kind: "dates", dates: ["2027-01-08"] } }, { schedule: { kind: "dates", dates: ["2027-01-09"] } });
    expect(agenda(endpoint, "2027-01-01").upcoming.map(row => row.workDates)).toEqual([["2027-01-08"]]);
  });

  it("does not project new-year recurrences outside the selected annual plan", () => {
    const plan = dutyFixture({ schedule: { kind: "weekly", startDate: "2027-01-01", endDate: null, weekdays: [1, 4] } });
    const result = agenda(plan, "2027-12-29");
    expect(result).toMatchObject({ from: "2027-12-30", to: "2028-01-05", planYear: 2027 });
    const dates = [...result.selected, ...result.upcoming].flatMap(item => item.workDates);
    expect(dates.every(date => date.startsWith("2027-"))).toBe(true);
    expect(result.upcoming.some(item => item.workDates.includes("2028-01-03"))).toBe(false);
  });

  it("leaves unscheduled source work undated, including child inheritance and reopening", () => {
    const plan = dutyFixture({ origin: { kind: "hwp", title: "합성 원문", role: "합성 직책" }, checklist: [{ id: "undated", title: "합성 일정 미정", workType: null, schedule: null }] });
    const result = agenda(plan, "2027-06-01");
    expect(result.upcoming).toEqual([]); expect(result.overdue).toEqual([]); expect(result.selected).toEqual([]);
    expect(result.unscheduled).toHaveLength(1);
    expect(result.unscheduled[0]).toMatchObject({ itemId: "undated", workDates: [], upcomingDates: [], nextWorkDate: null, dueDate: null, cycleDueDate: null, inheritsSchedule: true });
    const done = toggleDutyChecklistItem(plan, result.unscheduled[0].occurrenceKey, "undated", true, plan.roles[0].id, "2027-06-01T00:00:00Z", "2027-06-01");
    expect(agenda(done, "2027-06-01").unscheduled).toEqual([]);
    expect(agenda(done, "2027-06-01", 7, true).unscheduled[0]).toMatchObject({ done: true, workDates: [] });
  });

  it("omits unassigned/other-role work and validates explicit date and horizon inputs", () => {
    const plan = dutyFixture({ roleId: null }, {}); plan.tasks[1].roleId = plan.roles[1].id;
    const result = agenda(plan, "2027-01-01");
    expect([...result.selected, ...result.upcoming, ...result.unscheduled, ...result.overdue]).toEqual([]);
    expect(() => agenda(plan, "2027-02-29")).toThrow();
    expect(() => agenda(plan, "1999-12-31")).toThrow();
    expect(() => agenda(plan, "2027-01-01", 8 as DutyAgendaDays)).toThrow();
    expect(() => buildDutyAgenda(plan, { roleId: "missing", referenceDate: "2027-01-01" })).toThrow();
  });
});
