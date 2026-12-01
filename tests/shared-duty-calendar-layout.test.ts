import { describe, expect, it } from "vitest";
import { layoutCalendarWeek, type CalendarInterval } from "../src/shared-duty-calendar-layout";

const week = "2026-12-06";
const wednesday = "2026-12-09";

function ribbon(entry: string, from = wednesday, through = from) {
  const interval: CalendarInterval = { shape: "bar", importance: "normal", from, through, dueOn: through, color: null };
  return { entry, interval, done: false };
}

function dot(entry: string, date = wednesday) {
  const interval: CalendarInterval = { shape: "dot", importance: "low", from: date, through: date, dueOn: date, color: null };
  return { entry, interval, done: false };
}

describe("calendar ribbons and date header dots", () => {
  it("places four ribbons ahead of unfinished dots, including a later completed high-priority ribbon", () => {
    const laterRibbon = ribbon("later", wednesday, "2026-12-10");
    laterRibbon.interval.importance = "high";
    laterRibbon.done = true;
    const earlyDot = dot("first");
    earlyDot.interval.from = week;
    const laterDot = dot("second");
    const bars = [ribbon("a"), ribbon("b"), ribbon("c"), laterRibbon];
    const layout = layoutCalendarWeek([laterDot, earlyDot, ...bars], week, 4);

    expect(layout.segments.map(s => [s.entry, s.lane])).toEqual([["a", 0], ["b", 1], ["c", 2], ["later", 3]]);
    expect(layout.headerDotsByColumn).toEqual([[], [], [], [earlyDot, laterDot], [], [], []]);
    expect([...layout.hiddenByColumn]).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("uses the spare fourth lane for one dot, keeping other dots beside their date", () => {
    const first = dot("first"), second = dot("second"), thursday = dot("thursday", "2026-12-10");
    const layout = layoutCalendarWeek([first, second, thursday, ribbon("a"), ribbon("b"), ribbon("c")], week, 4);

    expect(layout.segments.find(s => s.entry === first.entry)).toMatchObject({ firstColumn: 3, lastColumn: 3, lane: 3 });
    expect(layout.segments.find(s => s.entry === thursday.entry)).toMatchObject({ firstColumn: 4, lastColumn: 4, lane: 0 });
    expect(layout.headerDotsByColumn[3]).toEqual([second]);
    expect([...layout.hiddenByColumn]).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("counts each omitted ribbon only on its covered dates, independently of dot overflow", () => {
    const visible = ["a", "b", "c", "d"].map(name => ribbon(name, week, "2026-12-12"));
    const period = ribbon("e", wednesday, "2026-12-10");
    const appointment = ribbon("f", "2026-12-10");
    const point = dot("point");
    const layout = layoutCalendarWeek([period, point, appointment, ...visible], week, 4);

    expect(layout.segments.map(s => s.entry)).toEqual(["a", "b", "c", "d"]);
    expect([...layout.hiddenByColumn]).toEqual([0, 0, 0, 1, 2, 0, 0]);
    expect(layout.headerDotsByColumn[3]).toEqual([point]);
  });

  it("clips ribbons at month and week boundaries and marks the deadline only where it falls", () => {
    const span = ribbon("across weeks", "2026-11-28", wednesday);
    const firstWeek = layoutCalendarWeek([span], "2026-11-29", 4, "2026-12");
    const secondWeek = layoutCalendarWeek([span], week, 4, "2026-12");

    expect(firstWeek.segments[0]).toMatchObject({
      from: "2026-12-01", through: "2026-12-05", firstColumn: 2, lastColumn: 6,
      continuesLeft: true, continuesRight: true, deadline: false,
    });
    expect(secondWeek.segments[0]).toMatchObject({
      from: week, through: wednesday, firstColumn: 0, lastColumn: 3,
      continuesLeft: true, continuesRight: false, deadline: true,
    });
  });
});
