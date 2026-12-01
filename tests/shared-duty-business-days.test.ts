import { describe, expect, it } from "vitest";
import { remainingKoreanBusinessDays } from "../src/shared-duty-business-days";

describe("calendar deadline business days", () => {
  it("starts after today and includes the deadline if it is a workday", () => {
    expect(remainingKoreanBusinessDays("2026-12-01", "2026-12-02")).toBe(1);
    expect(remainingKoreanBusinessDays("2026-12-01", "2026-12-01")).toBe(0);
  });

  it("omits weekends and public holidays even when the holiday is the deadline", () => {
    expect(remainingKoreanBusinessDays("2026-12-23", "2026-12-25")).toBe(1);
    expect(remainingKoreanBusinessDays("2026-12-23", "2026-12-28")).toBe(2);
  });

  it("handles Korean substitutes, reintroduced holidays, and dates crossing years", () => {
    expect(remainingKoreanBusinessDays("2026-07-16", "2026-07-20")).toBe(1);
    expect(remainingKoreanBusinessDays("2026-12-30", "2027-01-04")).toBe(2);
    expect(remainingKoreanBusinessDays("2027-02-05", "2027-02-10")).toBe(1);
    expect(remainingKoreanBusinessDays("2027-04-30", "2027-05-04")).toBe(1);
  });

  it("omits the countdown when public holiday coverage ends", () => {
    expect(remainingKoreanBusinessDays("2027-12-30", "2028-01-03")).toBeNull();
  });
});
