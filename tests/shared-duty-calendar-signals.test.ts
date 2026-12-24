import { describe, expect, it } from "vitest";
import { calendarCooperation, calendarDotPriority, calendarDotSignals, dutyLateDays, calendarStageDirections, dotDeadlineLabel, matchesCalendarSignals, noSignalFilters } from "../src/shared-duty-calendar-signals";
import { calendarOccurrenceDates, dutyCalendarOccurrences, dutyDatePlan, layoutCalendarWeek, type CalendarInterval } from "../src/shared-duty-calendar-layout";

describe("date and permission-scoped DOT calendar presentation", () => {
  const at = (due: string | null, done = false, help = false) =>
    calendarDotSignals(due, "2026-12-07", done, "b", "a", help ? "b" : null);
  it("marks every dot of the matching stage without widening a single-dot request", () => {
    const row = { caseId: "one", stepKey: "prepare", senderId: "a", recipientId: "b" };
    const direction = calendarStageDirections([row, { ...row, stepKey: "other", dotKey: "only" }], "b");
    for (const dotKey of ["first", "second"]) {
      const plan = { ...row, dotKey };
      expect(calendarDotSignals(null, "2026-12-15", false, "b", "b", "b", direction(plan)))
        .toMatchObject({ cooperation: true, received: true, sent: false });
    }
    expect(direction({ ...row, stepKey: "other" })).toBeUndefined();
    expect(direction({ ...row, caseId: "two" })).toBeUndefined();
    expect(calendarStageDirections([row], "a")(row)).toEqual({ sent: true, received: false });
    expect(calendarStageDirections([row], "c")(row)).toBeUndefined();
  });
  it("uses only the assigned end date for overdue cooperation on either side of the inbox", () => {
    const request = { startOn: "2026-12-01", dueOn: "2026-12-05" };
    const result = (assignment: Pick<import("../src/staff-workflow-dot-plans-api").WorkflowDotPlan, "startOn" | "dueOn" | "daily">,
      done = false, actor = "b") => calendarDotSignals("2026-11-01", "2026-12-07", done, actor, "a", "b", undefined, assignment);
    const filter = { ...noSignalFilters, deadline: "overdue" as const };
    expect(result(request)).toMatchObject({ received: true, deadline: "overdue", daysLeft: -2 });
    expect(matchesCalendarSignals({ ...filter, help:"received" }, null, result(request))).toBe(true);
    expect(matchesCalendarSignals({ ...filter, help:"sent" }, null, result(request, false, "a"))).toBe(true);
    for (const row of [{...request, dueOn:null}, {...request, dueOn:request.startOn}, {...request, daily:true}]) {
      expect(result(row).deadline).toBeNull();
    }
    expect(result(request, true).deadline).toBeNull();
    expect(calendarDotSignals(request.dueOn, "2026-12-07", false, "b", undefined, null,
      {sent:false, received:true}).deadline).toBeNull();
  });
  it("uses the same D-3 through today labels for shared work and both sides of a real assignment", () => {
    const today = "2026-12-30";
    const dates = ["2027-01-03","2027-01-02","2027-01-01","2026-12-31",today];
    for (const actor of ["a","b"]) {
      const direct = (dueOn: string, done = false) => calendarDotSignals(null, today, done, actor, "a", "b", undefined,
        {startOn:"2026-12-28", dueOn});
      const filter = { ...noSignalFilters, deadline:"soon" as const };
      expect(dates.map(day => dotDeadlineLabel(direct(day)))).toEqual(["","D-3","D-2","D-1","오늘 마감"]);
      for (const day of dates) {
        const state = direct(day);
        expect(dotDeadlineLabel(state)).toBe(dotDeadlineLabel(calendarDotSignals(day,today,false,actor)));
        expect(matchesCalendarSignals(filter,null,state)).toBe(day !== dates[0]);
        expect(direct(day,true).deadline).toBeNull();
      }
    }
    for (const plan of [{startOn:today,dueOn:today}, {startOn:today,dueOn:"2027-01-01",daily:true},
      {startOn:today,dueOn:null}, {startOn:today,dueOn:"2026-12-32"}]) {
      expect(calendarDotSignals(today,today,false,"b","a","b",undefined,plan).deadline).toBeNull();
    }
    expect(calendarDotSignals(today,today,false,"b",undefined,null,{received:true,sent:false}).deadline).toBeNull();
  });
  it("measures elapsed Seoul days beyond the preview and keeps completed work clear", () => {
    expect(dutyLateDays("2026-12-22","2027-01-05")).toBe(14);
    expect(dutyLateDays("2028-02-28","2028-03-01")).toBe(2);
    for (const due of [null, undefined, "2026-02-29", "2026-03-01", "2026-03-02"])
      expect(dutyLateDays(due,"2026-03-01")).toBeNull();
    expect(dutyLateDays("2026-12-22","2027-01-05",true)).toBeNull();
  });
  it("starts deadline warnings at D-3, distinguishes overdue and suppresses completed warnings", () => {
    expect(["2026-12-11", "2026-12-10", "2026-12-07", "2026-12-06", null].map(day => dotDeadlineLabel(at(day))))
      .toEqual(["", "D-3", "오늘 마감", "기한초과", ""]);
    expect(at("2026-12-06", true).deadline).toBeNull();
    expect(at("2026-12-06", false).deadline).toBe("overdue");
  });
  it("uses the same cooperation and urgency criteria for row ordering and calendar filters", () => {
    const both = at("2026-12-09", false, true), help = at(null, false, true), soon = at("2026-12-09"), normal = at(null);
    expect([both, help, soon, normal].map(signal => calendarDotPriority(signal, false))).toEqual([1,1,2,3]);
    expect(matchesCalendarSignals({ team:"교육팀", help:"received", deadline:"" }, "교육팀", both)).toBe(true);
    expect(matchesCalendarSignals({ team:"교육팀", help:"received", deadline:"soon" }, "교육팀", both)).toBe(false);
    expect(matchesCalendarSignals({ team:"행정팀", help:"received", deadline:"soon" }, "교육팀", both)).toBe(false);
    expect(matchesCalendarSignals({ ...noSignalFilters, help:"sent" }, "교육팀", both)).toBe(false);
    expect(matchesCalendarSignals({ ...noSignalFilters, deadline:"overdue" }, null, soon)).toBe(false);
  });
  it("does not turn a manually placed date into a deadline, while a scheduled repeat keeps its D-3 warning", () => {
    const task = { dueOn:"2026-12-03", calendar:{startOn:"2026-12-01",importance:"low" as const,
      color:null,recurring:true,repeat:"weekly" as const}, datePresence:[{date:"2026-12-07",childIndex:null,visible:true}] };
    const intervals = dutyCalendarOccurrences(task, undefined, { start:"2026-12-01", end:"2026-12-10" });
    const dates = intervals.map(interval => calendarOccurrenceDates(dutyDatePlan(task), interval));
    expect(dates.map(({startOn,dueOn}) => [startOn,dueOn])).toEqual([
      ["2026-12-01","2026-12-03"],["2026-12-01","2026-12-03"],[null,"2026-12-10"],["2026-12-07",null],
    ]);
    const imminent = { ...noSignalFilters, deadline:"soon" as const };
    expect(dates.map(plan => dotDeadlineLabel(at(plan.dueOn)))).toEqual(["기한초과","기한초과","D-3",""]);
    expect(dates.filter(plan => matchesCalendarSignals(imminent, null, at(plan.dueOn))).map(plan => plan.dueOn))
      .toEqual(["2026-12-10"]);
  });
  it("keeps urgency ordering for normal DOTs and leaves cooperation markers free from personal deadlines", () => {
    const day = "2026-12-06";
    const item = (entry: string, dueOn: string | null, cooperate: boolean, done = false) => {
      const state = at(dueOn, done, cooperate);
      const interval: CalendarInterval = { from:day,through:day,dueOn,color:null,shape:"dot",
        shared:state.deadline === "soon", importance:state.deadline === "soon" ? "high" : "normal",
        dotPriority:calendarDotPriority(state, done), overdue:state.deadline === "overdue" };
      return { entry, interval, done };
    };
    const items = [item("기본",null,false), item("일반 임박","2026-12-09", false),
      item("협조 임박","2026-12-09",true), item("완료","2026-12-06",true,true),
      item("일반 초과",day,false), item("협조 일반",null,true), item("협조 초과",day,true)];
    for (const limit of [0, 1]) {
      const layout = layoutCalendarWeek(items, day, limit);
      const dots = layout.dotRowsByColumn[0]?.dots ?? layout.headerDotsByColumn[0];
      expect(dots.map(dot => dot.entry)).toEqual(["협조 임박","협조 일반","협조 초과","일반 초과","일반 임박","기본","완료"]);
    }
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

it("separates a cooperation display date, explicit period end and saved reply state", () => {
  const plan = { startOn:"2026-12-07", dueOn:"2026-12-07", occurrenceOn:null, done:false,
    requesterId:"a", requesterName:"담당 A", assigneeId:"b", assigneeName:"담당 B", response:"", files:[] } satisfies Parameters<typeof calendarCooperation>[0];
  expect(calendarCooperation(plan, "b")).toMatchObject({ direction:"받은 협조", status:"협조 처리 필요",
    dateLabel:"캘린더 표시일", date:"2026-12-07", dueOn:null });
  expect(calendarCooperation({ ...plan, dueOn:"2026-12-09" }, "a")).toMatchObject({ direction:"보낸 협조",
    status:"협조 완료 대기", dateLabel:"협조 마감", date:"2026-12-09", dueOn:"2026-12-09" });
  expect(calendarCooperation({ ...plan, response:"확인했습니다." }, "manager")).toMatchObject({ direction:"협조 요청",
    status:"회신 제출", assigneeName:"담당 B" });
  expect(calendarCooperation({ ...plan, startOn:null, dueOn:null, occurrenceOn:"2026-12-07", done:true }, "b"))
    .toMatchObject({ status:"협조 완료", dateLabel:"요청 회차", dueOn:null });
  expect(calendarCooperation({ ...plan, assigneeId:"a" }, "a")).toBeNull();
});
