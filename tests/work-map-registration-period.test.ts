import { describe, expect, it } from "vitest";
import { mapRegistrationBounds } from "../src/staff-workflow-whiteboard";

describe("work map calendar registration period", () => {
  it("previews a Monday–Sunday week including the selected Sunday across a year boundary", () => {
    expect(mapRegistrationBounds("week", "2027-01-03")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(mapRegistrationBounds("week", "2027-01-04")).toEqual({ from: "2027-01-04", to: "2027-01-10" });
  });
  it("previews the full calendar period including leap days and dates before the anchor", () => {
    expect(mapRegistrationBounds("today", "2028-02-29")).toEqual({ from: "2028-02-29", to: "2028-02-29" });
    expect(mapRegistrationBounds("month", "2028-02-15")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(mapRegistrationBounds("year", "2028-06-11")).toEqual({ from: "2028-01-01", to: "2028-12-31" });
  });
  it("keeps invalid and partially typed dates out of the preview", () => {
    expect(mapRegistrationBounds("month", "2027-02-29")).toBeNull();
    expect(mapRegistrationBounds("year", "")).toBeNull();
  });
});
