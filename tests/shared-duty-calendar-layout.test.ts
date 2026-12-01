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
    expect(layout.dotRowsByColumn).toEqual([null, null, null, null, null, null, null]);
    expect([...layout.hiddenByColumn]).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it.each([0, 1, 2, 3])("groups all dots in a single row when the day has %i ribbons", ribbonCount => {
    const points = Array.from({ length: 8 }, (_, i) => dot("point " + i));
    const thursday = dot("thursday", "2026-12-10");
    const bars = ["a", "b", "c"].slice(0, ribbonCount).map(name => ribbon(name));
    const layout = layoutCalendarWeek([...points, thursday, ...bars], week, 4);

    expect(layout.segments.map(s => s.entry)).toEqual(bars.map(bar => bar.entry));
    expect(layout.dotRowsByColumn[3]).toEqual({ lane: ribbonCount, dots: points });
    expect(layout.dotRowsByColumn[4]).toEqual({ lane: 0, dots: [thursday] });
    expect(layout.headerDotsByColumn).toEqual([[], [], [], [], [], [], []]);
    expect([...layout.hiddenByColumn]).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("keeps Tuesday's dots below a ribbon continuing alone in the fourth lane", () => {
    const monday = "2026-12-07", tuesday = "2026-12-08";
    const shortRibbons = ["a", "b", "c"].map(name => ribbon(name, monday));
    const span = ribbon("continuing", monday, tuesday);
    span.done = true;
    const mondayDot = dot("monday dot", monday), tuesdayDot = dot("tuesday dot", tuesday);
    const layout = layoutCalendarWeek([...shortRibbons, span, mondayDot, tuesdayDot], week, 4);

    expect(layout.segments.find(s => s.entry === span.entry)).toMatchObject({ firstColumn: 1, lastColumn: 2, lane: 3 });
    expect(layout.headerDotsByColumn[1]).toEqual([mondayDot]);
    expect(layout.dotRowsByColumn[1]).toBeNull();
    expect(layout.dotRowsByColumn[2]).toEqual({ lane: 4, dots: [tuesdayDot] });
    expect(layout.headerDotsByColumn[2]).toEqual([]);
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
    expect(layout.dotRowsByColumn[3]).toBeNull();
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

  it("places a multi-day dot on its final date only, even across two weeks", () => {
    const point = dot("point");
    point.interval.from = "2026-11-28";

    const firstWeek = layoutCalendarWeek([point], "2026-11-29", 4, "2026-12");
    const secondWeek = layoutCalendarWeek([point], week, 4, "2026-12");
    expect(firstWeek.dotRowsByColumn.every(row => row === null)).toBe(true);
    expect(firstWeek.headerDotsByColumn.flat()).toEqual([]);
    expect(secondWeek.dotRowsByColumn).toEqual([null, null, null, { lane: 0, dots: [point] }, null, null, null]);
  });
});
