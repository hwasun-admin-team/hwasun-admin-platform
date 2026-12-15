import { describe, expect, it } from "vitest";
import { isMealsArchive, validMealMonth } from "../src/meals-model";
import { mealsEntry } from "../src/meals-entry";

describe("기관운영의 급간식 기록 연결", () => {
  it("원본을 열 수 없는 경우 기록 버튼, 월, 보관본 수가 없다", () => {
    const view = mealsEntry(null);
    expect(view).toContain("현재 계정에서 급간식 기록을 열 수 없습니다");
    expect(view).not.toMatch(/data-open-meals|type="month"|보관본 찾기|data-ml-load/);
  });
  it("선택한 기간의 모든 기존 양식만 구분한다", () => {
    for (const month of ["2026-00", "2026-13", "2026-2", "2026-12-01", "2001-12a", "2201-01"]) {
      expect(validMealMonth(month)).toBe(false);
    }
    const month = "2027-01";
    const meta = { bundleId: "operations", documentKind: "evidence", referenceLocation: "meals/v1/2027-01/menu" };
    expect(isMealsArchive(month, meta)).toBe(true);
    expect(isMealsArchive(month, { ...meta, referenceLocation: "meals/v1/2027-01/photos" })).toBe(true);
    expect(isMealsArchive(month, { ...meta, referenceLocation: "meals/v1/2027-01/applications", documentKind: "personalRecord" })).toBe(true);
    expect(isMealsArchive(month, { ...meta, bundleId: "attendance" })).toBe(false);
    expect(isMealsArchive(month, { ...meta, documentKind: "signedCopy" })).toBe(false);
    expect(isMealsArchive(month, { ...meta, referenceLocation: meta.referenceLocation + "/1" })).toBe(false);
    expect(isMealsArchive("2026-12", meta)).toBe(false);
  });
});
