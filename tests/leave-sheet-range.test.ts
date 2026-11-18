import { describe, it, expect } from "vitest";
import { sheetAllocations, sheetCategoryFor } from "../src/leave-sheet-range";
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
});
