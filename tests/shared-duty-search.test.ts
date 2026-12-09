import { describe, expect, it } from "vitest";
import { createDutySearch } from "../src/shared-duty-search";

describe("duty search", () => {
  it("matches Hangul initials, composed text and mixed queries", () => {
    for (const query of ["ㄱㅅㅂ", "ᄀᄉᄇ", "강사비", "ㄱ사ㅂ", "ㄱㅅㅂ 결제"]) {
      expect(createDutySearch(query)?.("강사비 관리", "결제", "예산·회계")).toBe(true);
    }
    expect(createDutySearch("ㄱㅈㅂ")?.("강사비 관리")).toBe(false);
  });

  it("handles spacing, punctuation, case and search terms in different visible fields", () => {
    expect(createDutySearch("강사비관리 예산회계 dot5")?.("강사비 관리", "예산·회계", "DOT-5")).toBe(true);
    expect(createDutySearch("예산회계")?.("예산", "회계")).toBe(false);
    expect(createDutySearch("전기")?.("전기 점검", null)).toBe(true);
    expect(createDutySearch("전자")?.("전기 점검", null)).toBe(false);
    expect(createDutySearch("-")?.("강사비 관리")).toBe(false);
    expect(createDutySearch("   ")).toBeUndefined();
  });
});
