import { expect, it } from "vitest";
import {
  leaveDays,
  monthlyUsage,
  formatHrDate,
  seoulDate,
} from "../src/hr-model";
it("calculates full weekdays and exact hourly fractions", () => {
  expect(leaveDays("2026-11-13T09:00", "2026-11-16T18:00", "annual")).toBe(2);
  for (const [kind, hours, days] of [
    ["half", 4, 0.5],
    ["quarter", 2, 0.25],
    ["hourly", 1, 0.125],
  ] as const)
    expect(
      leaveDays(
        "2026-11-12T09:00",
        `2026-11-12T${String(9 + hours).padStart(2, "0")}:00`,
        kind,
      ),
    ).toBe(days);
  expect(() =>
    leaveDays("2026-11-12T09:00", "2026-11-12T11:00", "hourly"),
  ).toThrow();
  expect(() =>
    leaveDays("2026-11-14T09:00", "2026-11-14T18:00", "annual"),
  ).toThrow();
});
it("splits multi-month leave and uses Korean local date", () => {
  expect(
    monthlyUsage([], "x", 2026, {
      start: "2026-11-30T09:00",
      end: "2026-12-01T18:00",
      charge: 2,
    }),
  ).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
  expect(formatHrDate("2026-11-12T15:00")).toBe("2026. 11. 12. (목) 15:00");
  expect(seoulDate(new Date("2026-11-12T16:00:00Z"))).toBe("2026-11-13");
});
