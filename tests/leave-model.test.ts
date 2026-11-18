import { describe, expect, it } from "vitest";
import {
  allocationUnits,
  allocationForPreset,
  formatLeaveDays,
  formatLeaveHours,
  formatLeaveDuration,
  isLeaveDate,
  leaveBalance,
  leaveSheetProjection,
  leaveCsvCell,
  monthlyLeaveStatistics,
  referenceEntitlement,
  renderLeavePrint,
  validateAllocations,
  validateScheduleAllocations,
  workingAllocations,
} from "../src/leave-model";
import type { LeaveGrant, LeaveRequest, LeaveStatus } from "../src/leave-types";

// Synthetic records only. Uploaded employee details are never test fixtures.
const employee = "71000000-0000-4000-8000-000000000001";
const otherEmployee = "71000000-0000-4000-8000-000000000002";
const grantId = "72000000-0000-4000-8000-000000000001";
const grant = (patch: Partial<LeaveGrant> = {}): LeaveGrant => ({
  revision: 1,
  basis: { asOf: "2028-01-01", attendance80: true, confirmedFullMonths: 0 },
  id: grantId,
  userId: employee,
  periodStart: "2028-01-01",
  periodEnd: "2028-12-31",
  totalUnits: 60,
  openingUsage: [{ month: "2028-01", units: 8 }],
  note: "Synthetic opening ledger excludes newly entered requests",
  confirmedBy: otherEmployee,
  confirmedAt: "2028-01-01T00:00:00Z",
  ...patch,
});
function request(id: string, status: LeaveStatus, patch: Partial<LeaveRequest> = {}): LeaveRequest {
  return {
    id,
    userId: employee,
    applicant: { displayName: "검사 직원", affiliation: "검사 기관", jobTitle: "검사 담당", hiredOn: "2024-04-12" },
    form: { kind: "annual", reason: "개인사유", contact: "", startTime: "", endTime: "", appliedOn: "2028-01-03", grantId },
    allocations: [{ date: "2028-02-03", units: 4 }],
    units: 4,
    status,
    cancellationFrom: status === "cancelRequested" ? "approved" : null,
    revision: 1,
    submittedAt: ["draft", "rejected", "cancelled"].includes(status) ? null : "2028-01-03T00:00:00Z",
    decidedBy: ["approved", "used", "cancelRequested"].includes(status) ? otherEmployee : null,
    decidedAt: ["approved", "used", "cancelRequested"].includes(status) ? "2028-01-04T00:00:00Z" : null,
    decisionNote: "",
    createdAt: "2028-01-03T00:00:00Z",
    updatedAt: "2028-01-04T00:00:00Z",
    ...patch,
  };
}

describe("institution rule reference", () => {
  it("accrues the first year monthly after confirmation, up to eleven days", () => {
    expect(referenceEntitlement("2027-04-12", "2027-04-12", 0, false).referenceUnits).toBe(0);
    expect(referenceEntitlement("2027-04-12", "2027-05-11", 0, false).completedMonths).toBe(0);
    expect(referenceEntitlement("2027-04-12", "2027-05-12", 1, false).referenceUnits).toBe(4);
    const eleventh = referenceEntitlement("2027-04-12", "2028-03-12", 11, false);
    expect(eleventh.completedYears).toBe(0);
    expect(eleventh.referenceUnits).toBe(44);
    expect(eleventh.maxUnits).toBe(44);
    expect(referenceEntitlement("2027-04-12", "2027-07-12").referenceUnits).toBeNull();
  });

  it("changes at each completed-year boundary rather than confusing ordinal year with tenure", () => {
    const cases = [
      ["2028-04-11", 0, 44],
      ["2028-04-12", 1, 60],
      ["2029-04-12", 2, 60],
      ["2030-04-11", 2, 60],
      ["2030-04-12", 3, 64],
      ["2031-04-12", 4, 68],
      ["2032-04-12", 5, 80],
      ["2033-04-12", 6, 84],
      ["2047-04-12", 20, 84],
    ] as const;
    for (const [asOf, years, units] of cases) {
      const value = referenceEntitlement("2027-04-12", asOf, years ? undefined : 11, true);
      expect(value.completedYears, asOf).toBe(years);
      expect(value.referenceUnits, asOf).toBe(units);
    }
  });

  it("does not turn unconfirmed attendance into a full-year grant", () => {
    const unconfirmed = referenceEntitlement("2020-04-12", "2028-04-12");
    expect(unconfirmed.referenceUnits).toBeNull();
    expect(unconfirmed.needsAttendanceConfirmation).toBe(true);
    expect(referenceEntitlement("2020-04-12", "2028-04-12", 8, false).referenceUnits).toBe(32);
    expect(referenceEntitlement("2020-04-12", "2028-04-12", 12, false).referenceUnits).toBe(48);
  });

  it("validates real dates and handles a leap-day anniversary without timezone drift", () => {
    expect(isLeaveDate("2028-02-29")).toBe(true);
    for (const value of ["2027-02-29", "2028-02-30", "2028-2-01", "2028-13-01", "2028-00-10", "invalid"]) {
      expect(isLeaveDate(value), value).toBe(false);
    }
    expect(referenceEntitlement("2028-02-29", "2029-02-27", 11, true).completedYears).toBe(0);
    expect(referenceEntitlement("2028-02-29", "2029-02-28", undefined, true).completedYears).toBe(1);
    expect(() => referenceEntitlement("2028-02-29", "2028-02-28", 0, true)).toThrow();
  });
});

describe("day and hourly applications", () => {
  it("keeps whole, half and quarter days exact, and sorts a mixed multi-day request", () => {
    const input = [{ date: "2028-03-03", units: 2 }, { date: "2028-03-02", units: 4 }];
    expect(validateAllocations(input)).toEqual([{ date: "2028-03-02", units: 4 }, { date: "2028-03-03", units: 2 }]);
    expect(allocationUnits(input)).toBe(6);
    expect(input[0].date).toBe("2028-03-03");
    expect([0, 1, 2, 4, 6, 21].map(formatLeaveDays)).toEqual(["0", "0.25", "0.5", "1", "1.5", "5.25"]);
  });

  it("rejects duplicate untimed dates, invalid dates and amounts smaller than one confirmed hour", () => {
    for (const input of [
      [],
      [{ date: "2028-02-30", units: 4 }],
      [{ date: "2028-03-02", units: 0 }],
      [{ date: "2028-03-02", units: 5 }],
      [{ date: "2028-03-02", units: 0.25 }],
      [{ date: "2028-03-02", units: NaN }],
      [{ date: "2028-03-02", units: 2 }, { date: "2028-03-02", units: 2 }],
    ]) expect(() => validateAllocations(input)).toThrow();
  });

  it("uses exact one-hour precision while retaining the original quarter-day unit", () => {
    expect(formatLeaveDays(0.5)).toBe("0.125");
    expect(formatLeaveDays(1.5)).toBe("0.375");
    expect([0.5, 1, 2, 4, 6].map(formatLeaveHours)).toEqual(["1", "2", "4", "8", "12"]);
    expect(formatLeaveDuration(0.5)).toBe("1시간 (0.125일)");
    expect(allocationUnits([{ date: "2028-03-02", units: 0.5 }])).toBe(0.5);
  });

  it("presets map to the confirmed 09–17 day and 13:00 half-day boundary", () => {
    const date = "2028-03-02";
    expect(allocationForPreset(date, "full")).toEqual({ date, startTime: "09:00", endTime: "17:00", units: 4 });
    expect(allocationForPreset(date, "morning")).toEqual({ date, startTime: "09:00", endTime: "13:00", units: 2 });
    expect(allocationForPreset(date, "afternoon")).toEqual({ date, startTime: "13:00", endTime: "17:00", units: 2 });
    expect(allocationForPreset(date, "quarter")).toEqual({ date, startTime: "09:00", endTime: "11:00", units: 1 });
    expect(allocationForPreset(date, "hour")).toEqual({ date, startTime: "09:00", endTime: "10:00", units: 0.5 });
    expect(allocationForPreset(date, "quarter", "15:00")).toEqual({ date, startTime: "15:00", endTime: "17:00", units: 1 });
    expect(allocationForPreset(date, "hour", "16:00")).toEqual({ date, startTime: "16:00", endTime: "17:00", units: 0.5 });
    expect(() => allocationForPreset(date, "quarter", "16:00")).toThrow();
  });

  it("accepts adjacent hourly portions on one date and preserves their exact times", () => {
    const input = [
      { date: "2028-03-02", startTime: "10:00", endTime: "11:00", units: 0.5 },
      { date: "2028-03-02", startTime: "09:00", endTime: "10:00", units: 0.5 },
    ];
    const sorted = validateScheduleAllocations(input);
    expect(sorted).toEqual([input[1], input[0]]);
    expect(validateAllocations(input)).toEqual(sorted);
    expect(allocationUnits(sorted)).toBe(1);
  });

  it("rejects overlapping portions, half-hour values, out-of-hours periods and false duration claims", () => {
    const date = "2028-03-02";
    for (const allocations of [
      [{ date, startTime: "09:00", endTime: "11:00", units: 1 }, { date, startTime: "10:00", endTime: "12:00", units: 1 }],
      [{ date, startTime: "09:00", endTime: "10:30", units: 0.5 }],
      [{ date, startTime: "09:30", endTime: "10:30", units: 0.5 }],
      [{ date, startTime: "08:00", endTime: "09:00", units: 0.5 }],
      [{ date, startTime: "17:00", endTime: "18:00", units: 0.5 }],
      [{ date, startTime: "10:00", endTime: "09:00", units: 0.5 }],
      [{ date, startTime: "09:00", endTime: "09:00", units: 0.5 }],
      [{ date, startTime: "09:00", endTime: "13:00", units: 4 }],
    ]) expect(() => validateScheduleAllocations(allocations)).toThrow();
  });

  it("keeps legacy untimed records readable but requires exact times for a newly saved schedule", () => {
    const legacy = [{ date: "2028-03-02", units: 1 }];
    expect(validateAllocations(legacy)).toEqual(legacy);
    expect(() => validateScheduleAllocations(legacy)).toThrow();
    expect(() => validateAllocations([{ ...legacy[0] }, { date: "2028-03-02", startTime: "13:00", endTime: "14:00", units: 0.5 }])).toThrow();
    expect(() => validateScheduleAllocations([{ date: "2028-03-02", startTime: "09:00", units: 0.5 }])).toThrow();
  });

  it("allows eight separate hourly portions for each day of a leap year without exceeding the daily cap", () => {
    const start = Date.parse("2028-01-01T00:00:00Z");
    const rows = Array.from({ length: 366 }, (_, day) => {
      const date = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
      return Array.from({ length: 8 }, (_, hour) => ({ date, startTime: `${String(9 + hour).padStart(2, "0")}:00`, endTime: `${String(10 + hour).padStart(2, "0")}:00`, units: 0.5 }));
    }).flat();
    expect(validateScheduleAllocations(rows)).toHaveLength(2928);
    expect(allocationUnits(rows)).toBe(366 * 4);
    expect(() => validateScheduleAllocations([...rows, { date: "2029-01-01", startTime: "09:00", endTime: "10:00", units: 0.5 }])).toThrow();
  });

  it("creates a weekday draft and excludes only known fixed or explicitly supplied holidays", () => {
    expect(workingAllocations("2028-01-25", "2028-01-28").map(a => a.date)).toEqual(["2028-01-25", "2028-01-27", "2028-01-28"]);
    expect(workingAllocations("2028-01-25", "2028-01-25")).toEqual([{ date: "2028-01-25", startTime: "09:00", endTime: "17:00", units: 4 }]);
    expect(workingAllocations("2028-04-28", "2028-05-03", ["2028-05-02"]).map(a => a.date)).toEqual(["2028-04-28", "2028-05-03"]);
    expect(() => workingAllocations("2028-02-30", "2028-03-01")).toThrow();
    expect(() => workingAllocations("2028-03-02", "2028-03-01")).toThrow();
    expect(() => workingAllocations("2028-01-01", "2030-01-01")).toThrow();
  });
});

describe("ledger-derived balances and statistics", () => {
  it("does not invent an entitlement before a verified grant exists", () => {
    expect(leaveBalance(undefined, [request("pending-no-grant", "submitted")])).toBeNull();
  });

  it("separates used, reserved and pending days, retaining the reservation during cancellation review", () => {
    const records = [
      request("used", "used"), request("approved", "approved"), request("cancel-request", "cancelRequested"),
      request("pending", "submitted"), request("draft", "draft"), request("rejected", "rejected"), request("cancelled", "cancelled"),
      request("other-user", "used", { userId: otherEmployee }),
      request("other-period", "used", { form: { ...request("x", "used").form, grantId: "another-grant" } }),
      request("sick", "used", { form: { ...request("x", "used").form, kind: "sick" } }),
    ];
    expect(leaveBalance(grant(), records)).toMatchObject({
      totalUnits: 60, openingUsedUnits: 8, usedUnits: 12, reservedUnits: 8, pendingUnits: 4, remainingUnits: 48, availableUnits: 40,
    });
    expect(leaveBalance(grant(), records.map(r => r.id === "cancel-request" ? { ...r, status: "cancelled" as const } : r)).availableUnits).toBe(44);
  });

  it("keeps completed use as used during cancellation review and restores it once after confirmation", () => {
    const used = request("already-used", "used");
    const cancelling = { ...used, status: "cancelRequested" as const, cancellationFrom: "used" as const, revision: 2 };
    const before = leaveBalance(grant(), [used]);
    const during = leaveBalance(grant(), [used, cancelling]);
    expect(during).toEqual(before);
    expect(during).toMatchObject({ usedUnits: 12, reservedUnits: 0, availableUnits: 48 });
    expect(monthlyLeaveStatistics([grant()], [cancelling], employee, 2028)[1]).toMatchObject({ usedUnits: 4, reservedUnits: 0, annualUnits: 4 });
    const cancelled = { ...cancelling, status: "cancelled" as const, cancellationFrom: null, revision: 3 };
    expect(leaveBalance(grant(), [used, cancelling, cancelled, cancelled])).toMatchObject({ usedUnits: 8, reservedUnits: 0, availableUnits: 52 });
    const approvedCancellation = request("future-approved", "cancelRequested", { cancellationFrom: "approved" });
    expect(leaveBalance(grant(), [approvedCancellation])).toMatchObject({ usedUnits: 8, reservedUnits: 4, availableUnits: 48 });
  });

  it("retains exact hourly precision in balances, month boundaries and cancellation restoration", () => {
    const hourlyGrant = grant({ openingUsage: [{ month: "2028-01", units: 0.5 }] });
    const usedHour = request("hour-used", "used", { allocations: [{ date: "2028-02-29", startTime: "09:00", endTime: "10:00", units: 0.5 }], units: 0.5 });
    const reservedHour = request("hour-reserved", "approved", { allocations: [{ date: "2028-03-01", startTime: "13:00", endTime: "14:00", units: 0.5 }], units: 0.5 });
    const pendingHour = request("hour-pending", "submitted", { allocations: [{ date: "2028-03-02", startTime: "16:00", endTime: "17:00", units: 0.5 }], units: 0.5 });
    const records = [usedHour, reservedHour, pendingHour];
    expect(leaveBalance(hourlyGrant, records)).toMatchObject({ usedUnits: 1, reservedUnits: 0.5, pendingUnits: 0.5, availableUnits: 58.5 });
    const monthly = monthlyLeaveStatistics([hourlyGrant], records, employee, 2028);
    expect(monthly[1]).toMatchObject({ usedUnits: 0.5, annualUnits: 0.5 });
    expect(monthly[2]).toMatchObject({ reservedUnits: 0.5, pendingUnits: 0.5 });
    const cancelling = { ...usedHour, status: "cancelRequested" as const, cancellationFrom: "used" as const, revision: 2 };
    expect(leaveBalance(hourlyGrant, [cancelling, reservedHour, pendingHour]).availableUnits).toBe(58.5);
    const cancelled = { ...cancelling, status: "cancelled" as const, cancellationFrom: null, revision: 3 };
    expect(leaveBalance(hourlyGrant, [usedHour, cancelling, cancelled, reservedHour, pendingHour]).availableUnits).toBe(59);
  });

  it("attributes each portion to its actual month and keeps other service kinds out of annual deductions", () => {
    const records = [
      request("boundary", "used", { allocations: [{ date: "2028-02-29", units: 2 }, { date: "2028-03-01", units: 4 }], units: 6 }),
      request("reserve", "approved", { allocations: [{ date: "2028-03-02", units: 1 }], units: 1 }),
      request("pending", "submitted", { allocations: [{ date: "2028-03-03", units: 2 }], units: 2 }),
      request("sick-pending", "submitted", { form: { ...request("x", "submitted").form, kind: "sick" }, allocations: [{ date: "2028-03-08", units: 4 }] }),
      request("sick", "used", { form: { ...request("x", "used").form, kind: "sick" }, allocations: [{ date: "2028-03-06", units: 4 }] }),
      request("family", "approved", { form: { ...request("x", "used").form, kind: "family" }, allocations: [{ date: "2028-03-07", units: 4 }] }),
      request("unrelated", "used", { userId: otherEmployee }),
      request("draft", "draft"), request("cancelled", "cancelled"), request("rejected", "rejected"),
    ];
    const monthly = monthlyLeaveStatistics([grant()], records, employee, 2028);
    expect(monthly).toHaveLength(12);
    expect(monthly[0]).toMatchObject({ month: "2028-01", openingUnits: 8, usedUnits: 8, annualUnits: 8 });
    expect(monthly[1]).toMatchObject({ month: "2028-02", usedUnits: 2, reservedUnits: 0, pendingUnits: 0 });
    expect(monthly[2]).toMatchObject({ month: "2028-03", usedUnits: 4, reservedUnits: 1, pendingUnits: 2, annualUnits: 5, otherUnits: 8 });
    expect(monthly[2].byKind.sick).toBe(4);
    expect(monthly[2].byKind.family).toBe(4);
  });

  it("does not repeat a cross-year opening ledger or a request outside the selected calendar year", () => {
    const crossYear = grant({ periodStart: "2027-07-01", periodEnd: "2028-06-30", openingUsage: [{ month: "2027-12", units: 3 }, { month: "2028-01", units: 1 }] });
    const records = [request("new-year", "used", { allocations: [{ date: "2027-12-31", units: 2 }, { date: "2028-01-03", units: 4 }], units: 6 })];
    expect(monthlyLeaveStatistics([crossYear], records, employee, 2027)[11]).toMatchObject({ month: "2027-12", openingUnits: 3, usedUnits: 5 });
    expect(monthlyLeaveStatistics([crossYear], records, employee, 2028)[0]).toMatchObject({ month: "2028-01", openingUnits: 1, usedUnits: 5 });
  });

  it("counts one application and grant once when reloaded pages contain a repeated older row", () => {
    const old = request("same-id", "approved", { revision: 1 });
    const latest = request("same-id", "cancelled", { revision: 2 });
    expect(leaveBalance(grant(), [old, latest, latest])).toMatchObject({ usedUnits: 8, reservedUnits: 0, availableUnits: 52 });
    const monthly = monthlyLeaveStatistics([grant(), grant()], [old, latest], employee, 2028);
    expect(monthly[0].openingUnits).toBe(8);
    expect(monthly[1].reservedUnits).toBe(0);
  });

  it("uses the latest confirmed grant revision instead of repeating an older opening ledger", () => {
    const oldGrant = grant();
    const updatedGrant = grant({ revision: 2, openingUsage: [{ month: "2028-01", units: 4 }] });
    expect(monthlyLeaveStatistics([updatedGrant, oldGrant], [], employee, 2028)[0]).toMatchObject({ openingUnits: 4, usedUnits: 4 });
  });
});

describe("application sheet projection", () => {
  it("loads the monthly ledger for an empty form and adds each edited date to its own month", () => {
    const current = request("current", "draft", { allocations: [] });
    const previous = request("previous", "used");
    const before = leaveSheetProjection(current, grant(), [previous]);
    expect(before).toMatchObject({ years: [2028], totalUnits: 60, remainingUnits: 48, projectedUnits: 12 });
    const after = leaveSheetProjection({
      ...current,
      allocations: [
        { date: "2028-02-29", units: 0.5 }, { date: "2028-03-01", units: 0.5 },
      ],
    }, grant(), [previous, current]);
    expect(after.rows.slice(0, 3).map(row => row.annualUnits)).toEqual([8, 4.5, 0.5]);
    expect(after.remainingUnits).toBe(47);
  });

  it("totals every grant in the calendar year, but charges only the selected grant", () => {
    const earlier = grant({ id: "earlier", periodEnd: "2028-06-30" });
    const later = grant({ periodStart: "2028-07-01", openingUsage: [] });
    const previous = request("earlier-use", "used");
    previous.form.grantId = earlier.id;
    const current = request("new", "draft", { allocations: [{ date: "2028-09-01", units: 0.5 }] });
    const annual = leaveSheetProjection(current, later, [previous], [earlier, later]);
    expect(annual).toMatchObject({ projectedUnits: 12.5, remainingUnits: 59.5 });
    const sick = { ...current, form: { ...current.form, kind: "sick" as const, grantId: null } };
    expect(leaveSheetProjection(sick, later, [previous], [earlier, later])).toMatchObject({ projectedUnits: 12, remainingUnits: 60 });
  });

  it("respects the latest cancellation and keeps another employee's records outside the projection", () => {
    const stale = request("current", "approved");
    const cancelled = { ...stale, status: "cancelled" as const, revision: stale.revision + 1 };
    const foreign = request("different", "used", { userId: otherEmployee });
    const result = leaveSheetProjection(stale, grant(), [cancelled, stale, foreign]);
    expect(result).toMatchObject({ remainingUnits: 52, projectedUnits: 8 });
    expect(leaveSheetProjection(stale, grant({ userId: otherEmployee }), [foreign]).remainingUnits).toBeNull();
  });

  it("withholds an unconfirmed balance for an invalid or out-of-period draft", () => {
    const invalid = request("editing", "draft", { allocations: [{ date: "", units: 0 }] });
    expect(leaveSheetProjection(invalid, grant(), [])).toMatchObject({ remainingUnits: null, projectedUnits: 8 });
    const outside = { ...invalid, allocations: [{ date: "2029-01-01", units: 0.5 }] };
    expect(leaveSheetProjection(outside, grant()).remainingUnits).toBeNull();
  });
});

describe("original-form output", () => {
  it("prints three blank handwriting columns and only actual authenticated approval records separately", () => {
    const current = request("three-stages", "approved", {
      allocations: [{ date: "2028-02-03", startTime: "13:00", endTime: "14:00", units: 0.5 }], units: 0.5,
      approval: {
        stage: "complete", viceApproverId: otherEmployee, directorApproverId: "71000000-0000-4000-8000-000000000003",
        author: { userId: employee, displayName: "작성자 <검사>", at: "2028-01-03T00:00:00Z", note: "작성 제출" },
        vice: { userId: otherEmployee, displayName: "부원장 & 검토", at: "2028-01-04T00:00:00Z", note: "<검토 기록>" },
        director: { userId: "71000000-0000-4000-8000-000000000003", displayName: "원장 검사", at: "2028-01-05T00:00:00Z", note: "확인" },
      },
    });
    const html = renderLeavePrint(current, grant(), [current]);
    expect(html).toContain('<th>작성자</th><th>부원장</th><th>원장</th>');
    const handwriting = html.match(/<table class="approvals"[^>]*>([\s\S]*?)<\/table>/)?.[1];
    expect(handwriting).toBeDefined();
    expect(handwriting).toContain('aria-label="작성자 서명란"');
    expect(handwriting).toContain('aria-label="부원장 결재란"');
    expect(handwriting).toContain('aria-label="원장 결재란"');
    expect(handwriting).not.toContain("작성자 &lt;검사&gt;");
    expect(handwriting).not.toContain("부원장 &amp; 검토");
    expect(handwriting).not.toContain("2028-01-05");
    expect(html).toContain('data-approval-stage="author"');
    expect(html).toContain('data-approval-stage="vice"');
    expect(html).toContain('data-approval-stage="director"');
    expect(html).toContain("작성자 &lt;검사&gt;");
    expect(html).toContain("부원장 &amp; 검토");
    expect(html).not.toContain("<검토 기록>");
    expect(html).toContain("2028-01-05");
    expect(html).toContain("2028-02-03 13:00~14:00");
    expect(html).toContain("1시간 (0.125일)");
    expect(html).toContain('data-print-annual-total-units="8.5"');
  });

  it("does not convert legacy manager approval into invented vice and director signatures", () => {
    const current = request("legacy-approval", "approved", { decidedBy: otherEmployee, decidedAt: "2028-01-04T00:00:00Z" });
    const html = renderLeavePrint(current, grant(), [current]);
    expect(html).not.toContain('data-approval-stage="vice"');
    expect(html).not.toContain('data-approval-stage="director"');
    const handwriting = html.match(/<table class="approvals"[^>]*>([\s\S]*?)<\/table>/)?.[1];
    expect(handwriting).not.toContain(otherEmployee);
    expect(handwriting).not.toContain("2028-01-04");
  });

  it("keeps selected approver IDs distinct from an actual completed approval record", () => {
    const current = request("awaiting-vice", "submitted", {
      approval: {
        stage: "vice", viceApproverId: otherEmployee, directorApproverId: "71000000-0000-4000-8000-000000000003",
        author: { userId: employee, displayName: "검사 작성자", at: "2028-01-03T00:00:00Z", note: "제출" },
        vice: null, director: null,
      },
    });
    const html = renderLeavePrint(current, grant(), [current]);
    expect(html).toContain('data-approval-stage="author"');
    expect(html).not.toContain('data-approval-stage="vice"');
    expect(html).not.toContain('data-approval-stage="director"');
    expect(html).not.toContain(otherEmployee);
  });

  it("adds the current annual application once whether it is new, pending or already approved", () => {
    for (const status of ["draft", "submitted", "approved", "used", "cancelRequested"] as const) {
      const current = request("current", status, { allocations: [{ date: "2028-02-03", units: 4 }, { date: "2028-02-04", units: 2 }], units: 6 });
      const html = renderLeavePrint(current, grant(), [current]);
      expect(html, status).toContain('data-print-annual-total-units="14"');
      expect(html, status).toContain('data-print-month="2028-02" data-print-units="6"');
      expect(html).toContain("당일 신청하는 연차를 포함");
    }
  });

  it("prints every calendar year of a grant and reconciles the full-period total with the remaining balance", () => {
    const crossingGrant = grant({ periodStart: "2027-07-01", periodEnd: "2028-06-30", openingUsage: [{ month: "2027-12", units: 3 }, { month: "2028-01", units: 1 }] });
    for (const status of ["draft", "approved"] as const) {
      const current = request("cross-year-print", status, { allocations: [{ date: "2027-12-31", units: 2 }, { date: "2028-01-03", units: 4 }], units: 6 });
      const html = renderLeavePrint(current, crossingGrant, [current]);
      expect(html).toContain("2027년 월별 연차 사용 현황");
      expect(html).toContain("2028년 월별 연차 사용 현황");
      expect(html).toContain('data-print-month="2027-12" data-print-units="5"');
      expect(html).toContain('data-print-month="2028-01" data-print-units="5"');
      expect(html).toContain('data-print-annual-total-units="10"');
      expect(html).toContain("<th>총 연차</th><td>15일</td><th>신청 반영 잔여</th><td>12.5일</td>");
    }
  });

  it("escapes employee input, leaves signatures unsigned and does not turn sickness into annual use", () => {
    const current = request("sick-print", "draft", {
      applicant: { displayName: '<img src=x onerror="alert(1)">', affiliation: "A&B", jobTitle: "<담당>", hiredOn: "2024-04-12" },
      form: { ...request("x", "draft").form, kind: "sick", reason: "<script>secret</script>", contact: "<전화>" },
    });
    const html = renderLeavePrint(current, grant(), []);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>secret");
    expect(html).toContain("&lt;img");
    expect(html).toContain("A&amp;B");
    expect(html).toContain('data-print-annual-total-units="8"');
    expect(html).toContain("서명");
    expect(html).not.toContain("자동 서명");
  });

  it("neutralizes spreadsheet formula strings and escapes commas, quotes and newlines", () => {
    expect(leaveCsvCell("=SUM(1,2)")).toBe('"\'=SUM(1,2)"');
    expect(leaveCsvCell(" +1")).toBe('"\' +1"');
    expect(leaveCsvCell("@HYPERLINK(x)")).toBe('"\'@HYPERLINK(x)"');
    expect(leaveCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(leaveCsvCell(1.5)).toBe('"1.5"');
  });
});
