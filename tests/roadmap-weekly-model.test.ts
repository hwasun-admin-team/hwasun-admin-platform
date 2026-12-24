import { expect, it } from "vitest";
import { appendWeek, newWeeklyPlan, validWeeklyDraft, weeklyIssue, type RoadmapWeeklyInput } from "../src/roadmap-weekly-model";

const today = "2026-12-21";
const dates = (plan: RoadmapWeeklyInput) => plan.weeks.map(week => [week.startOn, week.dueOn]);
const month = newWeeklyPlan(today, "");

it("keeps the four January working weeks as the default and respects a closer deadline", () => {
  expect(dates(month)).toEqual([
    ["2027-01-04","2027-01-08"], ["2027-01-11","2027-01-15"],
    ["2027-01-18","2027-01-22"], ["2027-01-25","2027-01-29"],
  ]);
  expect(dates(newWeeklyPlan("2027-01-12", "2027-01-19")))
    .toEqual([["2027-01-12","2027-01-15"],["2027-01-18","2027-01-19"]]);
  expect(dates(newWeeklyPlan("2027-01-19","2027-01-19"))).toEqual([["2027-01-19","2027-01-19"]]);
});

it("keeps future drafts within the saved deadline across calendars and leap days", () => {
  const plan = newWeeklyPlan("2028-02-01","2028-02-29");
  expect(plan.weeks).toHaveLength(4);
  expect(plan.weeks[3]).toMatchObject({ startOn: "2028-02-28", dueOn: "2028-02-29" });
  expect(appendWeek("2028-02-29","2028-02-29")).toBeNull();
  expect(appendWeek("2028-02-29","")).toMatchObject({ startOn: "2028-03-06", dueOn: "2028-03-10" });
  expect(appendWeek("2200-12-31","")).toBeNull();
});

it("restores incomplete drafts but rejects malformed data and plans over eight weeks", () => {
  expect(validWeeklyDraft({goal:"",weeks:[{ title:"", startOn:"", dueOn:"" }]})).toBe(true);
  expect(validWeeklyDraft({goal:"",weeks:[null]})).toBe(false);
  expect(validWeeklyDraft({...month,weeks:Array(9).fill(month.weeks[0])})).toBe(false);
  expect(validWeeklyDraft({goal:"", weeks:[{ title: "", startOn: "2027-02-29", dueOn: "" }]})).toBe(false);
});

it("requires a result, an action and ordered non-overlapping dates, with gaps permitted", () => {
  const plan = { goal:"확인표 1장", weeks:month.weeks.map((w, i) => ({ ...w, title: (i+1)+"차 대조" })) };
  expect(weeklyIssue(month,"")?.field).toBe("goal");
  expect(weeklyIssue({ ...month, goal: "완성" },"")?.field).toBe("title0");
  expect(weeklyIssue(plan,"2027-01-28")?.field).toBe("dueOn3");
  expect(weeklyIssue(plan,"2027-01-29")).toBeNull();
  plan.weeks[1].startOn = "2027-01-08";
  expect(weeklyIssue(plan,"")?.field).toBe("startOn1");
  plan.weeks[1].startOn = "2027-01-11";
  plan.weeks[1].dueOn = "2027-01-18";
  expect(weeklyIssue(plan,"")?.field).toBe("dueOn1");
  plan.weeks[1].dueOn = "2027-01-17";
  expect(weeklyIssue(plan,"")).toBeNull();
});
