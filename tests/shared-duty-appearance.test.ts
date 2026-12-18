import { expect, it } from "vitest";
import { calendarQuickCategories } from "../src/shared-duty-calendar-suggestions";
import { appearanceHistory, recommendAppearance } from "../src/shared-duty-appearance";
import type { SharedDuty } from "../src/shared-staff-duty-api";

const today = "2026-12-18";
const title = "12월 체험학습 버스 예약 확인";
function task(month: number, patch: Partial<SharedDuty> = {}): SharedDuty {
  return {
    id: String(month), title: month + "월 체험학습 버스 예약 확인", assigneeName: "합성 담당자", assigneeId:"self",
    assignedByName:"합성 담당자", assignedAt:"2026-11-02T09:00:00+09:00", dueOn:today,
    completedAt:null,completedByName:null, visibility:"private", structure:{section:"교육운영",workType:null,checklist:[]},
    calendar:{importance:"low",recurring:false,color:null,startOn:null}, ...patch,
  };
}
function history(records:SharedDuty[], hidden:string[] = []) {
  const groups = calendarQuickCategories([], records, undefined, today, undefined,"self");
  return appearanceHistory(groups,new Map(records.map(row => [row.id,row])), "self",new Set(hidden),today);
}
const records = [task(9),task(10),task(11)];
it("only recommends after three independent similar personal entries agree, including boundary ties", () => {
  const sample = history(records);
  expect(recommendAppearance(sample,title,"교육운영")).toEqual({shape:"dot",count:3});
  expect(recommendAppearance(sample,title,"예산·회계")).toBeUndefined();
  expect(recommendAppearance(sample,"버스 정류장 점검표","")).toBeUndefined();
  expect(recommendAppearance(sample,"확인","")).toBeUndefined();
  expect(recommendAppearance(history([task(9),task(10),task(10)]),title,"")).toBeUndefined();
  expect(recommendAppearance(history([...records,task(8,{calendar:undefined})]),title,"교육운영")).toBeUndefined();
  expect(recommendAppearance(history(records.map(row => ({...row,calendar:undefined}))),title,"")).toEqual({shape:"bar",count:3});
});
it("never learns from shared, co-assigned, hidden, outdated or future work", () => {
  const others = [
    task(1,{visibility:"team"}), task(2,{assigneeId:"other"}), task(3,{coAssignees:[{id:"other",name:"동료"}]}),
    task(4,{sharedByStageHelp:true}), task(5,{assignedAt:"2026-09-19T23:59:00+09:00"}),
    task(6,{assignedAt:"2026-12-19T00:01:00+09:00"}), task(7,{assignmentRole:"viewer"}),
  ];
  expect(history(others)).toEqual([]);
  expect(history(records,["task:10"])).toHaveLength(2);
  expect(recommendAppearance(history([...records,...others],["task:9"]),title,"")).toBeUndefined();
});
