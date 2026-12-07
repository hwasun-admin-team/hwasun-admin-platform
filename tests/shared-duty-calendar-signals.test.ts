import { describe, expect, it } from "vitest";
import { calendarDotPriority, calendarDotSignals, dotDeadlineLabel, matchesCalendarSignals, noSignalFilters } from "../src/shared-duty-calendar-signals";
import { dutyCalendarOccurrences } from "../src/shared-duty-calendar-layout";

describe("date and permission-scoped DOT calendar presentation", () => {
  const at = (due: string | null, done = false, help = false) =>
    calendarDotSignals(due, "2026-12-07", done, "b", "a", help ? "b" : null);
  it("starts deadline warnings at D-3, distinguishes overdue and suppresses completed warnings", () => {
    expect(["2026-12-11", "2026-12-10", "2026-12-07", "2026-12-06", null].map(day => dotDeadlineLabel(at(day))))
      .toEqual(["", "마감 D-3", "오늘 마감", "기한초과", ""]);
    expect(at("2026-12-06", true).deadline).toBeNull();
    expect(at("2026-12-06", false).deadline).toBe("overdue");
  });
  it("uses the same cooperation and urgency criteria for row ordering and calendar filters", () => {
    const both = at("2026-12-09", false, true), help = at(null, false, true), soon = at("2026-12-09"), normal = at(null);
    expect([both, help, soon, normal].map(signal => calendarDotPriority(signal, false))).toEqual([0,1,2,3]);
    expect(matchesCalendarSignals({ team:"교육팀", help:"received", deadline:"soon" }, "교육팀", both)).toBe(true);
    expect(matchesCalendarSignals({ team:"행정팀", help:"received", deadline:"soon" }, "교육팀", both)).toBe(false);
    expect(matchesCalendarSignals({ ...noSignalFilters, help:"sent" }, "교육팀", both)).toBe(false);
    expect(matchesCalendarSignals({ ...noSignalFilters, deadline:"overdue" }, null, soon)).toBe(false);
  });
  it("keeps undated DOTs off the grid, one-day DOTs unique and a changed period independent of its siblings", () => {
    const bounds = { start:"2026-11-29", end:"2027-01-03" };
    const a = { startOn:null, dueOn:null, recurring:false };
    const b = { ...a, startOn:"2026-12-07", dueOn:"2026-12-07" };
    const parent = { id:"same-color", dueOn:"2026-12-01", calendar:{ importance:"high" as const, color:"#218341", startOn:null, recurring:false },
      structure:{ section:"운영",workType:null, checklist:[a,b].map(schedule => ({ title:"테스트",workType:null,childKind:"dot" as const,schedule })) } };
    expect(dutyCalendarOccurrences(parent,0,bounds)).toEqual([]);
    const sibling = dutyCalendarOccurrences(parent,1,bounds);
    expect(sibling.map(item => item.from)).toEqual(["2026-12-07"]);
    parent.structure.checklist[0].schedule = { ...a, startOn:"2026-11-30", dueOn:"2027-01-02" };
    expect(dutyCalendarOccurrences(parent,0,bounds).map(item => [item.from,item.through,item.color]))
      .toEqual([["2026-11-30","2026-11-30","#218341"],["2027-01-02","2027-01-02","#218341"]]);
    expect(dutyCalendarOccurrences(parent,1,bounds)).toEqual(sibling);
    expect(dutyCalendarOccurrences(parent,undefined,bounds).map(item => item.through)).toEqual(["2026-12-01"]);
  });
});

it("uses the visible parent color for both endpoints of one linked DOT occurrence and retains other occurrence colors", () => {
  const task = {id:"dot",dueOn:"2026-12-08",calendar:{startOn:"2026-12-07",importance:"low" as const, recurring:true,repeat:"weekly" as const,color:"#987654"},
    linkedDotColors:[{childIndex:null,occurrenceOn:"2026-12-08",parentId:"parent",color:"#002244"}] };
  expect(dutyCalendarOccurrences(task,undefined,{start:"2026-12-01",end:"2026-12-15"}).map(i=>[i.from,i.color]))
    .toEqual([["2026-12-07","#002244"],["2026-12-08","#002244"],["2026-12-15","#987654"]]);
});
