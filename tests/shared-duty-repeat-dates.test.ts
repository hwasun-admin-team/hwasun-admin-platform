import { afterEach, expect, it, vi } from "vitest";
import { projectRepeatText, rememberRepeatDates, repeatDatePlan, updateRepeatText } from "../src/shared-duty-repeat-dates";

const original = {
  title:"2026년 12월 체험학습", memo:"12월 18일 탑승 명단 / 2026-12-18 예약 확인서. 계약 2025년 12월 18일 / 교통비 120000원",
};
const from = "2026-12-18", next = "2027-01-06";
const pref = {key:"example",revision:3};
afterEach(() => vi.unstubAllGlobals());

it("replaces only source dates in chosen fields, across years without moving later parts", () => {
  const plan = repeatDatePlan(original,from,next)!;
  expect(plan.slots).toHaveLength(3);
  const full = repeatDatePlan({title:"2026. 12. 18. 행사", memo:"예약 2026/12/18"},from,next)!;
  expect(projectRepeatText({...full,appliedOn:next})).toEqual({title:"2027. 01. 06. 행사",memo:"예약 2027/01/06"});
  expect(projectRepeatText(plan)).toEqual(original);
  const applied = {...plan,appliedOn:next};
  const result = { title:"2027년 1월 체험학습",memo:"1월 6일 탑승 명단 / 2027-01-06 예약 확인서. 계약 2025년 12월 18일 / 교통비 120000원" };
  expect(projectRepeatText(applied)).toEqual(result);
  const limited = {...applied,selected:[plan.slots[0].id]};
  expect(projectRepeatText(limited)).toEqual({...original,title:result.title});
  expect(updateRepeatText({...result,memo:"직접 입력"},applied,plan)).toEqual({...original,memo:"직접 입력"});
  expect(updateRepeatText({...original,title:"내 제목"},plan,applied)).toEqual({...result,title:"내 제목"});
  expect(projectRepeatText({...applied,appliedOn:"2027-02-29"})).toBeUndefined();
});
it("does not substitute other dates, identifiers, file paths or unanchored values", () => {
  const source = {title:"계약 2025년 12월 31일 12월 23일",memo:"ABC-2026-12-18 /2026-12-18 https://example.org/12월 12월.pdf 500명"};
  expect(repeatDatePlan(source,from,next)).toBeUndefined();
  expect(repeatDatePlan(original,null,next)).toBeUndefined();
  expect(repeatDatePlan(original,"2026-02-29",next)).toBeUndefined();
  const plan = repeatDatePlan({title:"9월 "+"가".repeat(997),memo:""},"2026-09-01",from)!;
  expect(projectRepeatText({...plan,appliedOn:from})).toBeUndefined();
});
it("maps start and end independently, including a year boundary, without guessing a missing start", () => {
  const text = {title:"12월 17일 ~ 12월 18일 체험학습",memo:"2026-12-18 결과 제출, 2026-12-17 명단 접수"};
  const range = repeatDatePlan(text, from, "2027-01-01", undefined, {source:"2026-12-17",target:"2026-12-31"})!;
  const plan = {...range, appliedOn:"2027-01-01"};
  const result = {title:"12월 31일 ~ 1월 1일 체험학습",memo:"2027-01-01 결과 제출, 2026-12-31 명단 접수"};
  expect(projectRepeatText(plan)).toEqual(result);
  const rebase = {...plan,startOn:"2026-12-25"};
  expect(updateRepeatText({...result,title:"개별 수정"},plan,rebase))
    .toEqual({title:"개별 수정",memo:"2027-01-01 결과 제출, 2026-12-25 명단 접수"});
  expect(projectRepeatText({...plan,startOn:undefined})).toBeUndefined();
  expect(projectRepeatText({...plan,startOn:"2027-01-02"})).toBeUndefined();
  expect(projectRepeatText({...plan,startOn:undefined,selected:plan.slots.filter(s => s.basis === "due").map(s => s.id)}))
    .toEqual({title:"12월 17일 ~ 1월 1일 체험학습",memo:"2027-01-01 결과 제출, 2026-12-17 명단 접수"});
});

it("remembers only opt-in coordinates for this source revision and tolerates unavailable storage", () => {
  const store = new Map<string,string>();
  vi.stubGlobal("window",{localStorage:{getItem:(key:string)=>store.get(key),setItem:(key:string,v:string)=>store.set(key,v),removeItem:(key:string)=>store.delete(key)}});
  const plan = repeatDatePlan(original,from,next,pref)!;
  expect(rememberRepeatDates({...plan,appliedOn:next})).toBe(true);
  expect(store.size).toBe(0);
  const selected = [plan.slots[0].id];
  expect(rememberRepeatDates({...plan,selected,appliedOn:next,preference:{...pref,remembered:true,modified:true}})).toBe(true);
  expect(JSON.parse(store.get(pref.key)!)).toEqual({revision:3,fields:selected});
  expect(projectRepeatText(repeatDatePlan(original,from,next,pref)!)).toEqual({...original,title:"2027년 1월 체험학습"});
  expect(projectRepeatText(repeatDatePlan(original,from,next,{...pref,revision:4})!)).toEqual(original);
  expect(projectRepeatText(repeatDatePlan(original,from,next,{...pref,key:"other"})!)).toEqual(original);
  expect(rememberRepeatDates({...plan,preference:{...pref,remembered:false,modified:true}})).toBe(true);
  expect(store.size).toBe(0);
  vi.stubGlobal("window",{get localStorage(){throw new Error("storage blocked");}});
  expect(projectRepeatText(repeatDatePlan(original,from,next,pref)!)).toEqual(original);
  expect(rememberRepeatDates({...plan,preference:{...pref,remembered:true,modified:true}})).toBe(false);
});
