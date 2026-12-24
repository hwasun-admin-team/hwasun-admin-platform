import { describe, expect, it } from "vitest";
import { isDayOff, mergeInstitutionEvents, visibleCalendarMarkers } from "../src/calendar-projection";
import { academicPreview, parseInstitutionEvents, type InstitutionEvent } from "../src/institution-calendar-data";
import { calendarEntryHint, dutyHolidayNotice, hasHolidayYear, holidayName, institutionHolidays, matchesNationalHoliday,
  nationalHoliday, remainingKoreanBusinessDays, type HolidayData } from "../src/shared-duty-business-days";

const day = (date: string) => ({ start: date, end: date });
const christmas = day("2026-12-25");
const school: InstitutionEvent = {
  ...christmas, id: "school", title: "크리스마스", kind: "holiday", source: "academic", revision: 3,
};
const draft: InstitutionEvent = {
  ...school, id: "draft:local", title: "기독 탄신일", source: "draft", revision: 0,
};

describe("shared calendar display rules", () => {
  it("retains both originals under one official title and reprojects corrections without changing either record", () => {
    const originals = [school, draft];
    const snapshot = structuredClone(originals);
    const view = mergeInstitutionEvents([school], [draft], christmas);
    expect(view).toMatchObject([{ source: "national", title: "성탄절", originals: snapshot }]);
    expect(holidayName(christmas.start, institutionHolidays([school], christmas.start, christmas.end))).toBe("성탄절");
    const corrected = { ...school, kind: "event" as const, title: "성탄절 발표회" };
    const after = mergeInstitutionEvents([corrected], [draft], christmas);
    expect(after).toMatchObject([{ title: "성탄절", originals: [draft] }, { title: "성탄절 발표회", originals: [corrected] }]);
    expect(originals).toEqual(snapshot);
  });

  it("flags a possible category mistake but does not flag a Christmas performance", () => {
    const { start, end } = christmas;
    expect(calendarEntryHint(start, end, "성탄절", false, true)).toContain("이름이 같습니다");
    expect(calendarEntryHint(start, end, "크리스마스", true, true)).toContain("한 번만");
    expect(calendarEntryHint(start, end, "성탄절 발표회", false, true)).toBe("");
    expect(calendarEntryHint(start, end, "휴무", true, false)).toContain("영향을 주지 않습니다");
  });

  it("matches exact holiday aliases only on the appropriate dates", () => {
    expect(matchesNationalHoliday("2027-12-27", "대체 휴일")).toBe(true);
    expect(matchesNationalHoliday("2027-12-27", "크리스마스 대체공휴일")).toBe(true);
    expect(matchesNationalHoliday("2027-12-27", "성탄절")).toBe(false);
    expect(matchesNationalHoliday("2027-12-25", "대체공휴일")).toBe(false);
    expect(matchesNationalHoliday("2027-12-25", "성탄절 당직")).toBe(false);
  });

  it("keeps an imported combined holiday connected to both names without adding a third entry", () => {
    const may = day("2025-05-05");
    const combined = { ...school, ...may, title: "석가탄신일 · 어린이날" };
    const results = mergeInstitutionEvents([combined], [], may);
    expect(results).toHaveLength(2);
    expect(results.every(row => row.source === "national" && row.originals[0] === combined)).toBe(true);
    expect(holidayName(may.start, institutionHolidays([combined], may.start, may.end))).toBe("어린이날 · 부처님오신날");
    expect(matchesNationalHoliday(may.start, "어린이날 · 원내 휴무")).toBe(false);
  });

  it("shows a confirmed event and leave before previews in a crowded cell without changing the agenda", () => {
    const preview: InstitutionEvent = { ...draft, kind: "other", title: "보강 기간" };
    const confirmed: InstitutionEvent = { ...school, kind: "event", title: "새 행사" };
    const leave: InstitutionEvent = { ...school, source: "service", kind: "leave", title: "반차" };
    const items = [preview, confirmed, { ...confirmed, id: "next" }, leave];
    expect(visibleCalendarMarkers(items)).toEqual([confirmed, leave]);
    expect(items).toHaveLength(4);
    expect(visibleCalendarMarkers(items.slice(0, 3))).toEqual(items.slice(0, 3));
  });

  it("keeps two distinct national holidays on a single day", () => {
    const may = day("2025-05-05");
    const results = mergeInstitutionEvents([{ ...school, ...may, title: "석가탄신일" }],
      [{ ...draft, ...may, title: "어린이날" }], may);
    expect(results).toHaveLength(2);
    expect(results.map(e => [e.title, e.originals.map(o => o.id)])).toEqual(expect.arrayContaining([
      ["부처님오신날", [school.id]], ["어린이날", [draft.id]],
    ]));
  });

  it("matches only overlapping days, rejoins adjacent days and retains the uncut period for editing", () => {
    const span = { ...school, start: "2026-12-22", end: "2026-12-27" };
    const results = mergeInstitutionEvents([span], [], { start: "2026-12-23", end: "2026-12-26" });
    expect(results.map(e => [e.start, e.end, e.source])).toEqual([
      ["2026-12-23", "2026-12-24", "academic"],
      ["2026-12-25", "2026-12-25", "national"],
      ["2026-12-26", "2026-12-26", "academic"],
    ]);
    expect(results.every(e => e.originals[0] === span)).toBe(true);
    expect(span).toMatchObject({ start: "2026-12-22", end: "2026-12-27" });
  });

  it("groups by kind, period and normalized name without collapsing individual leave or unrelated categories", () => {
    const event: InstitutionEvent = { ...school, kind: "event", title: "학기 계획" };
    const leave: InstitutionEvent = { ...event, id: "a", source: "service", kind: "leave" };
    const copy: InstitutionEvent = { ...draft, kind: "event", title: " 학기  계획 " };
    const results = mergeInstitutionEvents([
      event, { ...event, id: "long", end: "2026-12-26" }, { ...event, id: "meeting", kind: "meeting" },
      leave, { ...leave, id: "b" },
    ], [copy, { ...copy, id: "plan", kind: "other", academicCategory: "plan" },
      { ...copy, id: "counsel", kind: "other", academicCategory: "counsel" }], christmas);
    expect(results.filter(e => !isDayOff(e)).map(e => e.id).sort())
      .toEqual(["a", "b", "counsel", "long", "meeting", "plan", "school"]);
    expect(results.find(e => e.id === event.id)?.originals).toEqual([event, copy]);
  });

  it("reconciles the 2026 academic seed and never promotes a local holiday draft to an official day off", () => {
    const seeds = academicPreview({ getItem: () => null }).filter(e => e.kind === "holiday" && e.start.startsWith("2026-"));
    const results = mergeInstitutionEvents([], seeds, { start: "2026-01-01", end: "2026-12-31" });
    expect(results.filter(e => !isDayOff(e))).toMatchObject([
      { source: "draft", start: "2026-01-26", title: "교육원 개원일 휴무" },
    ]);
    expect(new Set(results.flatMap(e => e.originals))).toEqual(new Set(seeds));
  });
});

describe("public holiday snapshots and institution overrides", () => {
  const date = "2028-12-25";
  const temp = "2028-12-26";
  const stamp = "2028-01-01T00:00:00Z";
  const year: HolidayData["years"][number] = {
    year: 2028, status: "ok", provider: "test", checkedAt: stamp, updatedAt: stamp,
    days: { "2028-01-01": ["1월1일"], "2028-10-03": ["개천절", "추석"],
      [date]: ["기독탄신일"], [temp]: ["임시공휴일"] },
  };
  const data: HolidayData = { years: [year], overrides: [] };
  const correction = { date, title: "합성 휴일", active: true, revision: 3 };
  const corrected: HolidayData = { ...data, overrides: [correction] };
  const suppressed: HolidayData = { ...data, overrides: [{ ...correction, title: null }] };
  const calendar = (input: HolidayData) => institutionHolidays([], "2028-01-01", "2028-12-31", input);

  it("uses the scoped public year for both views, overlap hints, deadline notices and business days", () => {
    expect(hasHolidayYear(date, data)).toBe(true);
    expect(nationalHoliday("2028-01-01", data)).toBe("신정");
    expect(nationalHoliday(date, data)).toBe("성탄절");
    expect(mergeInstitutionEvents([], [], day("2028-10-03"), data).map(e => e.title).sort()).toEqual(["개천절", "추석"]);
    expect(mergeInstitutionEvents([{ ...school, ...day(date) }], [{ ...draft, ...day(date) }], day(date), data))
      .toMatchObject([{ title: "성탄절", originals: [{ id: school.id }, { id: draft.id }] }]);
    expect(calendarEntryHint(temp, temp, "임시휴일", true, true, data)).toContain("한 번만");
    expect(dutyHolidayNotice(date, temp, calendar(data))).toContain("마감일은 휴일입니다 · 임시공휴일");
    expect(remainingKoreanBusinessDays("2028-12-22", "2028-12-27", calendar(data))).toBe(1);
    expect(remainingKoreanBusinessDays("2028-12-22", "2028-12-27", calendar(suppressed))).toBe(2);
    expect(nationalHoliday(temp)).toBe("");
  });

  it("applies an override before refreshed titles and reverts to the latest source on reset", () => {
    const updated = { ...year, days: { ...year.days, [date]: ["갱신된 휴일"] } };
    expect(nationalHoliday(date, { ...corrected, years: [updated] })).toBe(correction.title);
    expect(holidayName(date, calendar(corrected), true)).toContain("관리자 정정");
    expect(nationalHoliday(date, { years: [updated], overrides: [{ ...correction, active: false }] })).toBe("갱신된 휴일");
    expect(nationalHoliday(date, data)).toBe("성탄절");
    expect(nationalHoliday(date, { years: [], overrides: suppressed.overrides })).toBe("");
  });

  it("suppression affects only the national row, never a separate school day off, draft, event or leave", () => {
    const schoolDay = { ...school, ...day(date) };
    const schoolDraft = { ...draft, ...day(date) };
    const event = { ...schoolDay, kind: "event" as const, id: "performance" };
    const leave = { ...schoolDay, source: "service" as const, kind: "leave" as const, id: "leave" };
    const items = mergeInstitutionEvents([schoolDay, event, leave], [schoolDraft], day(date), suppressed);
    expect(items.some(e => e.source === "national")).toBe(false);
    expect(items.flatMap(e => e.originals)).toHaveLength(4);
    expect(holidayName(date, institutionHolidays([schoolDay], date, date, suppressed), true)).toBe("기관 확정 휴일 · 크리스마스");
  });

  it("uses the last successful year during a failed weekly check and avoids guessing an unpublished year", () => {
    const failed = { ...year, status: "failed" as const };
    expect(nationalHoliday(temp, { ...data, years: [failed] })).toBe("임시공휴일");
    const pending: HolidayData = { ...data, years: [{ ...year, status: "pending", days: {}, updatedAt: null }] };
    expect(hasHolidayYear(date, pending)).toBe(false);
    expect(nationalHoliday(date, pending)).toBe("성탄절");
    expect(remainingKoreanBusinessDays(date, temp, calendar(pending))).toBeNull();
  });

  it("rejects invalid snapshot dates without discarding valid events and checks scope first", () => {
    const response = { actorId: "a", projectId: "p", canManage: false, events: [school], holidayData: data };
    expect(parseInstitutionEvents(response, "p", "a").holidayData).toEqual(data);
    expect(() => parseInstitutionEvents(response, "other", "a")).toThrow();
    const broken = parseInstitutionEvents({ ...response, holidayData: {
      years: [{ ...year, days: { ...year.days, "2028-02-31": ["잘못된 휴일"] } }],
      overrides: [correction, { ...correction, date: temp, title: "" }],
    } }, "p", "a");
    expect(broken.events).toEqual([school]);
    expect(broken.holidayData).toEqual({ years: [], overrides: [correction] });
  });
});
