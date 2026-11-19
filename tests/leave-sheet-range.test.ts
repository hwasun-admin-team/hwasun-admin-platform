import { describe, it, expect } from "vitest";
import { sheetAllocations, sheetCategoryFor, sheetDefaultTimes } from "../src/leave-sheet-range";
import { validateScheduleAllocations } from "../src/leave-model";
import type { LeaveForm } from "../src/leave-types";

describe("연차 서식의 일수와 원장 시간대", () => {
  const range = { category: "hourly" as const, start: "2026-07-31", end: "2026-08-03" };
  it("주말을 건너 서로 다른 달의 실제 사용일에 시간 단위 연차를 배분한다", () => {
    expect(sheetAllocations(range)).toEqual([
      { date: range.start, units: .5, startTime: "09:00", endTime: "10:00" },
      { date: range.end, units: .5, startTime: "09:00", endTime: "10:00" },
    ]);
  });
  it("직접 변경한 일수의 합계를 월 경계에서도 1시간 단위로 보존한다", () => {
    const rows = sheetAllocations(range, ".625");
    expect(validateScheduleAllocations(rows).map(r => r.units)).toEqual([1.5, 1]);
    expect(sheetCategoryFor({ kind: "annual", sheetRange: range } as LeaveForm, rows)).toBe("hourly");
    expect(sheetCategoryFor({ kind: "annual" } as LeaveForm, rows)).toBeNull();
  });
  it("일수가 선택 기간보다 크거나 정시 단위와 맞지 않을 때 잘라내지 않는다", () => {
    for (const days of ["", "0", ".2", "2.125"]) expect(() => sheetAllocations(range, days)).toThrow();
    expect(() => sheetAllocations({ ...range, start: "2026-08-01", end: "2026-08-02" })).toThrow();
    expect(() => sheetAllocations({ ...range, start: range.end, end: range.start })).toThrow();
  });
  it("병가의 기존 달력일 기준을 보존한다", () => {
    expect(sheetAllocations({ ...range, category: "sick" })).toHaveLength(4);
  });
  it("선택한 하루의 오후 시간을 원장과 일수에 그대로 반영한다", () => {
    const times = { startTime: "13:00", endTime: "17:00" };
    const rows = sheetAllocations({ category: "half", start: "2026-12-07", end: "2026-12-07" }, null, times);
    expect(rows).toEqual([{ date: "2026-12-07", ...times, units: 2 }]);
    expect(validateScheduleAllocations(rows)).toEqual(rows);
    expect(sheetDefaultTimes("quarter")).toEqual({ startTime: "09:00", endTime: "11:00" });
  });
  it("기간을 늘려도 선택한 시간대를 모든 근무일에 유지한다", () => {
    expect(sheetAllocations(range, null, { startTime: "15:00", endTime: "16:00" })).toEqual([
      { date: range.start, startTime: "15:00", endTime: "16:00", units: .5 },
      { date: range.end, startTime: "15:00", endTime: "16:00", units: .5 },
    ]);
  });
  it("역전된 시간·근무시간 밖·30분 단위를 거절한다", () => {
    for (const [startTime, endTime] of [["13:00", "12:00"], ["09:00", "09:00"], ["08:00", "10:00"], ["16:00", "18:00"], ["09:30", "10:00"]])
      expect(() => sheetAllocations(range, null, { startTime, endTime })).toThrow();
  });
});
