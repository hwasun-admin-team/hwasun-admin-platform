import { describe, expect, it } from "vitest";
import {
  allocationUnits,
  formatLeaveDays,
  isLeaveDate,
  leaveBalance,
  leaveCsvCell,
  monthlyLeaveStatistics,
  referenceEntitlement,
  renderLeavePrint,
  validateAllocations,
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

describe("quarter-day applications", () => {
  it("keeps whole, half and quarter days exact, and sorts a mixed multi-day request", () => {
    const input = [{ date: "2028-03-03", units: 2 }, { date: "2028-03-02", units: 4 }];
    expect(validateAllocations(input)).toEqual([{ date: "2028-03-02", units: 4 }, { date: "2028-03-03", units: 2 }]);
    expect(allocationUnits(input)).toBe(6);
    expect(input[0].date).toBe("2028-03-03");
    expect([0, 1, 2, 4, 6, 21].map(formatLeaveDays)).toEqual(["0", "0.25", "0.5", "1", "1.5", "5.25"]);
  });

  it("rejects duplicate dates, invalid dates and amounts outside the form's quarter-day unit", () => {
    for (const input of [
      [],
      [{ date: "2028-02-30", units: 4 }],
      [{ date: "2028-03-02", units: 0 }],
      [{ date: "2028-03-02", units: 5 }],
      [{ date: "2028-03-02", units: 0.5 }],
      [{ date: "2028-03-02", units: NaN }],
      [{ date: "2028-03-02", units: 2 }, { date: "2028-03-02", units: 2 }],
    ]) expect(() => validateAllocations(input)).toThrow();
  });

  it("creates a weekday draft and excludes only known fixed or explicitly supplied holidays", () => {
    expect(workingAllocations("2028-01-25", "2028-01-28").map(a => a.date)).toEqual(["2028-01-25", "2028-01-27", "2028-01-28"]);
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

describe("original-form output", () => {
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
