import { expect,it } from "vitest";
import { defaultSharedDutyCalendar, type SharedDuty } from "../src/shared-staff-duty-api";
import { repeatRuleError, repeatWeekdays } from "../src/shared-duty-repeat-rule";
import { dutyCalendarOccurrences, dutyDatePlan } from "../src/shared-duty-calendar-layout";

const calendar = {...defaultSharedDutyCalendar,recurring:true,repeat:"weekly" as const,repeatRule:{days:[2,3,4],until:"2027-01-07"}};
const task={calendar,dueOn:"2026-12-28"};
const range={start:"2026-12-26",end:"2027-01-31"};
it("uses real dates across a year boundary with an inclusive final Thursday",()=>{
  expect(dutyCalendarOccurrences(task,undefined,range).map(x=>x.dueOn)).toEqual([
    "2026-12-28","2026-12-29","2026-12-30","2026-12-31","2027-01-04","2027-01-05","2027-01-06","2027-01-07"
  ]);
  expect(repeatWeekdays("2026-12-28",{days:[1,2,7]})).toEqual([1,2,7]);
  expect(dutyDatePlan(task).repeatRule).toEqual(calendar.repeatRule);
});
it("keeps an explicit omission or addition separate and stops automatic repeats after completion",()=>{
  const dated = {...task,datePresence:[{childIndex:null,date:"2026-12-29",visible:false},{childIndex:null,date:"2027-01-12",visible:true}]};
  const dates=dutyCalendarOccurrences(dated,undefined,range,"2026-12-30");
  expect(dates.map(x=>x.from)).toEqual(["2026-12-28","2026-12-30","2027-01-12"]);
  expect(dates.at(-1)?.dueOn).toBeNull();
});
it("supports child schedule overrides and leap-month end dates",()=>{
  const child={...task,structure:{section:"수업",workType:null,checklist:[{title:"정리",workType:null,
    schedule:{startOn:"2028-01-31",dueOn:null,repeat:"monthly",recurring:true,repeatRule:{until:"2028-03-30"}}}]} as SharedDuty["structure"]};
  expect(dutyCalendarOccurrences(child,0,{start:"2028-01-01",end:"2028-05-31"}).map(x=>x.from)).toEqual(["2028-01-31","2028-02-29"]);
});
it("refuses invalid, duplicate and unanchored options",()=>{
  for(const r of [{days:[8]},{days:[2,2]},{days:[]},{days:[null]},{until:"2026-02-29"},{until:"2026-12-27"},{days:3},null]){
    expect(repeatRuleError("weekly",r,task.dueOn)).toBeTruthy();
  }
  expect(repeatRuleError("daily",{days:[3]},task.dueOn)).toBeTruthy();
  expect(repeatRuleError(undefined,{until:"2027-04-16"},task.dueOn)).toBeTruthy();
});
