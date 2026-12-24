import { describe, expect, it } from "vitest";
import { agendaTime, compareListTimes, compareTimes, currentDutyTime, listTime } from "../src/shared-duty-row-time";
import { defaultSharedDutyCalendar } from "../src/shared-staff-duty-api";

const day = "2026-12-16";
const task = (startTime?: string, endTime?: string, dueOn: string | null = day, startOn: string | null = null) => ({
  dueOn, structure: null, calendar: { ...defaultSharedDutyCalendar, startOn, startTime, endTime },
});
const timing = (startTime?: string, endTime?: string) => agendaTime({ task: task(startTime, endTime) }, day);

describe("업무 목록의 시간", () => {
  it("시간 없는 업무와 날짜 없는 업무에 임의의 시각을 쓰지 않는다", () => {
    expect(timing()).toBeUndefined();
    const undated = task("09:00", "17:00", null);
    expect(listTime(undated)).toBeUndefined();
    expect(agendaTime({ task: undated }, day)).toBeUndefined();
  });

  it("마감일과 시작일이 같을 때 두 시각을 모두 표시한다", () => {
    const row = task("00:00", "09:10", day, day);
    expect(agendaTime({ task: row }, day)).toEqual({ start: "00:00", end: "09:10" });
    expect(listTime(row)).toEqual({ start: "00:00", end: "09:10" });
  });

  it("마감 미정이어도 시작일이 있으면 해당 날짜의 시간으로 표시한다", () => {
    const row = task("09:10", "10:30", null, day);
    expect(listTime(row)).toMatchObject({ startDate: day, start: "09:10", end: "10:30" });
    expect(agendaTime({ task: row }, day)).toEqual({ start: "09:10", end: "10:30" });
    expect(agendaTime({ task: row }, "2026-12-17")).toBeUndefined();
  });

  it("여러 날에 걸친 업무는 양 끝의 시각을 구분한다", () => {
    const row = task("15:10", "09:30", "2026-12-17", "2026-12-15");
    expect(agendaTime({ task: row }, "2026-12-15")).toEqual({ start: "15:10", end: null });
    expect(agendaTime({ task: row }, day)).toBeUndefined();
    expect(agendaTime({ task: row }, "2026-12-17")).toEqual({ start: null, end: "09:30" });
    expect(listTime(row)).toMatchObject({ startDate: "2026-12-15", endDate: "2026-12-17" });
  });

  it("단일 일정 반복에는 시간을 표시하고 여러 날 일정의 자동 반복에는 해당 마감 시각만 표시한다", () => {
    const occurrence = { occurrenceOn: "2026-12-23", dueOn: "2026-12-23" };
    expect(agendaTime({ task: task("10:20", "12:40"), occurrence }, occurrence.occurrenceOn))
      .toEqual({ start: "10:20", end: "12:40" });
    expect(agendaTime({ task: task("16:20", "10:00", day, "2026-12-15"), occurrence }, occurrence.occurrenceOn))
      .toEqual({ start: null, end: "10:00" });
  });

  it("일정을 상속한 하위업무에만 상위 업무의 시간을 표시한다", () => {
    const row = { ...task("10:00", "11:00"), structure: { workType: null, section: "교육", checklist: [
      { title: "출석 확인", workType: null },
      { title: "자료 준비", workType: null, schedule: { startOn: day, dueOn: day, recurring: false } },
      { title: "위원 안내", workType: null, childKind: "dot" as const },
    ] } };
    expect(agendaTime({ task: row, childIndex: 0 }, day)).toEqual({ start: "10:00", end: "11:00" });
    expect(agendaTime({ task: row, childIndex: 1 }, day)).toBeUndefined();
    expect(agendaTime({ task: row, childIndex: 2 }, day)).toBeUndefined();
  });

  it("같은 날은 시작 시간, 종료만 있으면 종료 시간 순으로 정렬하고 시간이 없으면 기존 순서를 유지한다", () => {
    const rows = [timing(), timing("15:30"), timing("08:50", "18:00"), timing(undefined, "09:30")];
    expect(rows.sort(compareTimes)).toEqual([
      timing("08:50", "18:00"), timing(undefined, "09:30"), timing("15:30"), undefined,
    ]);
    expect(compareTimes(undefined, undefined)).toBe(0);
    expect(compareTimes(timing("15:30"), timing("15:30", "18:00"))).toBe(0);
  });

  it("마감일이 다른 업무의 순서는 시간보다 날짜가 우선한다", () => {
    expect(compareListTimes(task("22:00", undefined, "2026-12-15"), task("08:00"))).toBeLessThan(0);
    expect(compareListTimes(task(undefined, "09:00"), task("10:00"))).toBeLessThan(0);
    expect(compareListTimes(task(), task("23:50"))).toBeGreaterThan(0);
    expect(compareListTimes(task(undefined, undefined, null, day), task(undefined, undefined, null))).toBe(0);
  });

  it("현재 시간대는 시작을 포함하고 종료 시각과 불확실한 범위를 제외한다", () => {
    const row = timing("11:20", "12:10");
    expect(currentDutyTime(row, "11:20")).toBe(true);
    expect(currentDutyTime(row, "12:09")).toBe(true);
    expect(currentDutyTime(row, "12:10")).toBe(false);
    expect(currentDutyTime(timing("11:00"), "12:00")).toBe(false);
    expect(currentDutyTime(timing(undefined, "17:00"), "12:00")).toBe(false);
    expect(currentDutyTime(row)).toBe(false);
  });
});
