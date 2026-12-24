import { describe, expect, it } from "vitest";
import { dutyHolidayNotice, hasHolidayYear, holidayCaption, holidayName, institutionHolidays, remainingKoreanBusinessDays } from "../src/shared-duty-business-days";

describe("Korean holiday names and institution closures", () => {
  // Compare each calendar day with the reviewed annual lists, including weekends.
  it.each([
    ["2025", "0101 0127 0128 0129 0130 0301 0303 0505 0506 0603 0606 0815 1003 1005 1006 1007 1008 1009 1225"],
    ["2026", "0101 0216 0217 0218 0301 0302 0501 0505 0524 0525 0603 0606 0717 0815 0817 0924 0925 0926 1003 1005 1009 1225"],
    ["2027", "0101 0206 0207 0208 0209 0301 0501 0503 0505 0513 0606 0717 0719 0815 0816 0914 0915 0916 1003 1004 1009 1011 1225 1227"],
  ])("matches every holiday and workday in %s", (year, names) => {
    const expected = new Set(names.split(" "));
    const found = [];
    for (let day = Date.UTC(Number(year), 0, 1); day < Date.UTC(Number(year) + 1, 0, 1); day += 86400000) {
      const date = new Date(day);
      const iso = date.toISOString().slice(0, 10);
      const key = iso.slice(5).replace("-", "");
      if (holidayName(iso)) found.push(key);
      const business = date.getUTCDay() % 6 !== 0 && !expected.has(key);
      expect(remainingKoreanBusinessDays(new Date(day - 86400000).toISOString().slice(0, 10), iso), iso).toBe(Number(business));
    }
    expect(found).toEqual([...expected]);
  });

  it("distinguishes overlapping names, elections, weekend exceptions and substitute holidays", () => {
    expect(holidayName("2025-05-05")).toBe("어린이날 · 부처님오신날");
    expect(holidayName("2025-06-03")).toContain("임시공휴일");
    expect(holidayName("2026-06-03")).toContain("지방선거");
    expect(holidayName("2026-12-25")).toBe("성탄절");
    expect(holidayName("2027-12-27")).toBe("성탄절 대체공휴일");
    expect(holidayCaption(holidayName("2027-12-27"))).toBe("대체공휴일");
    expect(holidayName("2028-12-25")).toBe("성탄절");
    expect(hasHolidayYear("2028-12-25")).toBe(false);
  });

  it("shows both endpoints without moving a deadline or repeating a same-day holiday", () => {
    expect(dutyHolidayNotice("2026-12-25", "2026-12-25")).toBe("마감일은 휴일입니다 · 성탄절");
    expect(dutyHolidayNotice("2026-12-25", "2027-01-01")).toBe("시작일은 휴일입니다 · 성탄절 / 마감일은 휴일입니다 · 신정");
    expect(dutyHolidayNotice("2026-12-24", "2026-12-28")).toBe("");
  });

  it("applies only confirmed closures, clamps intervals, and counts overlapping dates once", () => {
    const closed = { id: "1", kind: "holiday", revision: 1, source: "academic", title: "임시공휴일",
      start: "2026-12-22", end: "2026-12-24" } as const;
    const other = { ...closed, start: "2026-12-28", end: "2026-12-28" };
    const confirmed = institutionHolidays([
      closed, { ...closed, id: "2" }, { ...other, source: "draft" }, { ...other, revision: 0 },
      { ...other, kind: "vacation" }, { ...other, kind: "leave", source: "service" },
      { ...closed, start: "2026-12-25", end: "2026-12-25", title: "성탄절" },
    ], "2026-12-23", "2026-12-31");
    expect([...confirmed.days.keys()]).toEqual(["2026-12-23", "2026-12-24", "2026-12-25"]);
    expect(holidayName("2026-12-23", confirmed)).toBe("임시공휴일");
    expect(holidayName("2026-12-25", confirmed)).toBe("성탄절");
    expect(holidayName("2026-12-25", confirmed, true)).toBe("공휴일 · 성탄절");
    expect(holidayName("2026-12-23", confirmed, true)).toBe("기관 확정 휴일 · 임시공휴일");
    expect(holidayName("2026-12-28", confirmed)).toBe("");
    expect(remainingKoreanBusinessDays("2026-12-22", "2026-12-28", confirmed)).toBe(1);
    expect(remainingKoreanBusinessDays("2026-12-22", "2026-12-28")).toBe(3);
  });
});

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
