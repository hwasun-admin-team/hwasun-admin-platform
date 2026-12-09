import { describe, expect, it } from "vitest";
import { calendarLeaveEvents, calendarTripEvents } from "../src/shared-duty-calendar-overlays";
import type { LeaveRequest } from "../src/leave-types";

type LeaveInput = Parameters<typeof calendarLeaveEvents>[0][number];
const base: LeaveInput = {
  id: "example", status: "approved", cancellationFrom: null,
  form: { kind: "annual", reason: "민감한 신청 사유", contact: "연락처", startTime: "", endTime: "", appliedOn: "2026-12-01", grantId: null },
  allocations: [{ date: "2026-12-11", units: 2, category: "half" }, { date: "2026-12-11", units: 1, category: "hourly" }],
};

describe("calendar overlays", () => {
  it("projects approved or used leave and excludes pending, rejected and cancelled dates", () => {
    const statuses: LeaveRequest["status"][] = ["draft", "submitted", "rejected", "cancelled"];
    const events = calendarLeaveEvents([
      ...statuses.map(id => ({ ...base, id, status: id })),
      base,
      { ...base, id: "used", status: "used" },
      { ...base, id: "awaiting-cancellation", status: "cancelRequested", cancellationFrom: "approved" },
    ]);
    expect(events.map(event => event.id)).toEqual([
      "leave:example:2026-12-11", "leave:used:2026-12-11", "leave:awaiting-cancellation:2026-12-11",
    ]);
  });

  it("projects only a generic type and date for other service records", () => {
    const events = calendarLeaveEvents([{
      ...base, form: { ...base.form, kind: "sick" }, allocations: [{ date: "2026-12-11", units: 4 }],
    }]);
    expect(events).toEqual([{ id: "service:example:2026-12-11", kind: "service", title: "복무", start: "2026-12-11", end: "2026-12-11" }]);
  });

  it("keeps existing travel date ranges and discards invalid dates", () => {
    expect(calendarTripEvents([
      { id: "trip", start: "2026-12-11T09:00", end: "2026-12-12T18:00" },
      { id: "invalid", start: "2026-02-30T09:00", end: "2026-03-02T18:00" },
      { id: "backward", start: "2026-12-13T09:00", end: "2026-12-11T18:00" },
    ])).toEqual([{ id: "trip:trip", kind: "service", title: "출장", start: "2026-12-11", end: "2026-12-12" }]);
  });
});
