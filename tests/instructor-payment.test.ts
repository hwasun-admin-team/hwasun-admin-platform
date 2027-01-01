import {
  calculateWithholding,
  formatInstructorPhone,
} from "../src/instructor-payment-model";
import { it, expect } from "vitest";
import { instructorLedgerView } from "../src/instructor-ledger-view";
import { emptyPeopleData } from "../src/people-model";
import type { OpsSnapshot } from "../src/operations-types";
import type { PeopleSnapshot } from "../src/people-types";
import {
  paymentLines,
  paymentTotals,
  type Contract,
  type Session,
} from "../src/instructor-payment-model";
const c: Contract = {
  year: 2026,
  semester: 2,
  start: "2026-09-01",
  end: "2026-12-31",
  programIds: ["p"],
  firstRate: 50000,
  extraRate: 20000,
  bank: "Synthetic",
  account: "000",
  holder: "Synthetic",
  state: "active",
  taxMode: "manual",
};
const s: Session = {
  year: 2026,
  semester: 2,
  programId: "p",
  date: "2026-09-01",
  minutes: 90,
  confirmed: true,
  journalFileId: "j",
  incomeTax: 1000,
  localTax: 100,
  content: "Synthetic",
};
it("uses separate plan and attendance records and masks the payout account", () => {
  const meta = { revision: 1, updatedAt: "", updatedBy: "" };
  const people: PeopleSnapshot = {
    contractVersion: "people-directory-1", projectId: "test", fields: [], imports: [],
    people: [{ ...meta, id: "i", kind: "instructor", baseRevision: null, institutionNumber: null, source: null,
      data: { ...emptyPeopleData(), name: "합성 강사", engagementType: "external" } }],
    assignments: [{ programId: "p", instructorId: "i", revision: 1, notes: "" }],
  };
  const ops: OpsSnapshot = {
    contractVersion: "operations-ledger-1", projectId: "test", role: "operator",
    learners: [], enrollments: [], items: [], purchases: [], movements: [],
    programs: [{ ...meta, id: "p", data: { sourceId: null, title: "합성 강의", category: "", academicYear: 2026,
      semester: 2, weekday: 2, startTime: "10:00", endTime: "11:30", room: "", active: true,
      scheduleMode: "specific_dates", sessionDates: ["2026-09-01", "2026-09-08"], capacity: null, instructorName: "", notes: "" } }],
  };
  const vault = { project_id: "test", instructor_id: "i", revision: 1, updated_by: "", updated_at: "" };
  const html = instructorLedgerView("ledger", people, ops, [
    { ...vault, id: "c", kind: "contract", data: { ...c, account: "012-345-6789" } },
    { ...vault, id: "s", kind: "session", data: { ...s, minutes: 80 } },
  ], 2026, 2);
  expect(html).toContain("2회<small>3시간");
  expect(html).toContain("1회<small>1시간 20분");
  expect(html).toContain("•••• 6789");
  expect(html).not.toContain("012-345-6789");
});

it("calculates per-session first and excess minutes with explicit tax and exact totals", () => {
  const lines = paymentLines(
    c,
    [s, { ...s, date: "2026-09-02", minutes: 30, incomeTax: 0, localTax: 0 }],
    ["1", "2"],
  );
  expect(lines[0]).toMatchObject({
    first: 50000,
    extra: 10000,
    gross: 60000,
    net: 58900,
  });
  expect(paymentTotals(lines)).toEqual({
    minutes: 120,
    gross: 85000,
    tax: 1100,
    net: 83900,
  });
});
it("rejects unconfirmed, out-of-contract, duplicate and invalid deductions", () => {
  for (const sessions of [
    [{ ...s, confirmed: false }],
    [{ ...s, date: "2027-01-01" }],
    [{ ...s, programId: "other" }],
    [s, s],
    [{ ...s, incomeTax: 999999 }],
    [{ ...s, minutes: 0 }],
  ])
    expect(() => paymentLines(c, sessions, ["1", "2"])).toThrow();
});

it("formats phone numbers without losing digits", () => {
  expect(formatInstructorPhone("01012345678")).toBe("010-1234-5678");
  expect(formatInstructorPhone("010-1234-5678")).toBe("010-1234-5678");
  expect(formatInstructorPhone("0212345678")).toBe("02-1234-5678");
});
it("defaults to business 3.3 and supports other 8.8 with per-case exemption", () => {
  expect(calculateWithholding(630000)).toEqual({
    incomeTax: 18900,
    localTax: 1890,
    total: 20790,
    net: 609210,
    exempt: false,
  });
  expect(calculateWithholding(200000, "other")).toEqual({
    incomeTax: 16000,
    localTax: 1600,
    total: 17600,
    net: 182400,
    exempt: false,
  });
  expect(calculateWithholding(125000, "other").total).toBe(0);
  const lines = paymentLines(
    { ...c, taxMode: "automatic", incomeType: "other", otherCaseGross: 180000 },
    [s, { ...s, date: "2026-09-02" }, { ...s, date: "2026-09-03" }],
    ["1", "2", "3"],
  );
  expect(paymentTotals(lines).tax).toBe(15840);
  expect(
    paymentTotals(paymentLines({ ...c, taxMode: "automatic" }, [s], ["1"])).tax,
  ).toBe(1980);
});

it("does not exempt a small installment of a larger other-income case", () => {
  expect(calculateWithholding(100000, "other", 300000).total).toBe(8800);
  expect(() =>
    paymentLines(
      { ...c, taxMode: "automatic", incomeType: "other" },
      [s],
      ["1"],
    ),
  ).toThrow("전체 지급액");
});
