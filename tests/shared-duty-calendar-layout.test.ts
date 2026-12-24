import { describe, expect, it } from "vitest";
import { calendarWithOwner, dutyBandPalette } from "../src/shared-duty-calendar-colors";
import { calendarDetailDates, dutyCalendarInterval, dutyCalendarOccurrences, layoutCalendarWeek, type CalendarInterval } from "../src/shared-duty-calendar-layout";

const week = "2026-12-06";
const wednesday = "2026-12-09";

it("uses each repeat's own deadline and no deadline for an extra day without editing the base schedule", () => {
  const task = {
    dueOn: wednesday,
    calendar: { startOn: week, importance: "normal", recurring: true, repeat: "weekly", color: null },
    datePresence: [{ childIndex: null, date: "2026-12-14", visible: true }],
  } satisfies Parameters<typeof dutyCalendarOccurrences>[0];
  expect(calendarDetailDates(task, undefined, "2026-12-16")).toMatchObject({ startOn: null, dueOn: "2026-12-16" });
  expect(calendarDetailDates(task, undefined, "2026-12-14")).toMatchObject({ startOn: "2026-12-14", dueOn: null });
  expect(calendarDetailDates(task, undefined, "2026-12-07")).toMatchObject({ startOn: week, dueOn: wednesday });
  expect(calendarDetailDates(task, undefined)).toMatchObject({ startOn: week, dueOn: wednesday });
});

it("applies each selected team's color to new and edited bands and linked dots", () => {
  for (const scope of ["administration", "education", "institution"] as const) {
    for (const color of [null, "#117755"]) {
      const calendar = calendarWithOwner({ color, importance: "low", recurring: false, startOn: week }, scope);
      const expected = dutyBandPalette[scope].color;
      const task = { calendar, dueOn: week, linkedDotColors: [
        { childIndex: null, occurrenceOn: null, parentId: "parent", color: "#123456" },
      ] };
      expect(dutyCalendarOccurrences(task, undefined, { start: week, end: wednesday })[0])
        .toMatchObject({ shape: "dot", color: expected });
      expect(dutyCalendarInterval({ calendar: { ...calendar, importance: "high" }, dueOn: wednesday }))
        .toMatchObject({ shape: "bar", color: expected });
    }
  }
});

function ribbon(entry: string, from = wednesday, through = from) {
  const interval: CalendarInterval = { shape: "bar", importance: "normal", from, through, dueOn: through, color: null };
  return { entry, interval, done: false };
}

function dot(entry: string, date = wednesday) {
  const interval: CalendarInterval = { shape: "dot", importance: "low", from: date, through: date, dueOn: date, color: null };
  return { entry, interval, done: false };
}

describe("calendar ribbons and date header dots", () => {
  it("places overlapping ribbons in scope order ahead of shared or high-priority work", () => {
    const order = ["institution", "administration", "education", "personal"];
    const personal = ribbon("personal");
    personal.interval.shared = true;
    personal.interval.importance = "high";
    const result = layoutCalendarWeek(
      [personal, ribbon("education"), ribbon("administration"), ribbon("institution")],
      week, 7, undefined, true, entry => order.indexOf(entry),
    );
    expect(result.segments.map(({ entry, lane }) => [entry, lane]))
      .toEqual(order.map((entry, lane) => [entry, lane]));
  });
  it("shows only explicitly scheduled daily and weekly repetitions and keeps the completed date", () => {
    const from = "2026-12-07", through = "2026-12-19";
    const original = { dueOn: wednesday, calendar: { startOn: from, importance: "normal", recurring: true, color: null } } as const;
    expect(dutyCalendarOccurrences(original, undefined, { start: from, end: through }).map(item => item.through)).toEqual([wednesday]);
    const weekly = { ...original, calendar: { ...original.calendar, repeat: "weekly" as const } };
    expect(dutyCalendarOccurrences(weekly, undefined, { start: from, end: through }, "2026-12-16"))
      .toMatchObject([{ from, through: wednesday }, { from: "2026-12-16", through: "2026-12-16", shape: "dot" }]);
    const daily = { ...original, calendar: { ...original.calendar, repeat: "daily" as const } };
    expect(dutyCalendarOccurrences(daily, undefined, { start: from, end: through }, "2026-12-11").map(item => item.through))
      .toEqual([wednesday, "2026-12-10", "2026-12-11"]);
  });

  it("projects a child's monthly repeat to short month ends without moving its parent or sibling", () => {
    const task = { dueOn: "2027-01-15", structure: { section: "교육", workType: null, checklist: [
      { title: "월말 확인", workType: null, schedule: { startOn: null, dueOn: "2027-01-31", recurring: true, repeat: "monthly" as const } },
      { title: "형제", workType: null },
    ] } };
    const view = { start: "2027-02-01", end: "2027-03-31" };
    expect(dutyCalendarOccurrences(task, 0, view).map(item => item.dueOn)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    for (const childIndex of [undefined, 1]) {
      expect(dutyCalendarOccurrences(task, childIndex, view).map(item => item.dueOn)).toEqual(["2027-01-15"]);
    }
  });

  it("removes one child day and adds an independent recurrence without changing the base span", () => {
    const from = "2026-12-07", through = "2026-12-10", selected = "2026-12-12";
    const task = {
      dueOn: through,
      calendar: { startOn: from, importance: "normal", recurring: true, color: null },
      structure: { section: "교육", workType: "primary", checklist: [
        { title: "대상", workType: "secondary" }, { title: "형제", workType: null },
      ] },
      datePresence: [
        { childIndex: 0, date: wednesday, visible: false },
        { childIndex: 0, date: selected, visible: true },
      ],
    } satisfies Parameters<typeof dutyCalendarOccurrences>[0];
    const view = { start: from, end: "2026-12-13" };
    expect(dutyCalendarOccurrences(task, 0, view)).toMatchObject([
      { from, through: "2026-12-08", dueOn: through, shape: "bar" },
      { from: through, through, dueOn: through, shape: "bar" },
      { from: selected, through: selected, dueOn: null, shape: "dot", occurrenceOn: selected },
    ]);
    for (const childIndex of [undefined, 1]) {
      expect(dutyCalendarOccurrences(task, childIndex, view)).toMatchObject([{ from, through, dueOn: through }]);
    }
  });

  it("shows the two DOT endpoints, ignores an interior removal, and never shifts a removed endpoint", () => {
    const deadline = "2026-12-11";
    const task = {
      dueOn: deadline, calendar: { startOn: week, importance: "low", recurring: false, color: null },
      datePresence: [{ childIndex: null, date: wednesday, visible: false }],
    } satisfies Parameters<typeof dutyCalendarOccurrences>[0];
    const view = { start: week, end: "2026-12-12" };
    const remaining = dutyCalendarOccurrences(task, undefined, view);
    expect(remaining).toMatchObject([{ from: week, through: week, dueOn: deadline, shape: "dot" },
      { from: deadline, through: deadline, dueOn: deadline, shape: "dot" }]);
    const withoutDeadline = { ...task, datePresence: [...task.datePresence, { childIndex: null, date: deadline, visible: false }] };
    expect(dutyCalendarOccurrences(withoutDeadline, undefined, view)).toMatchObject([{ from: week, through: week, dueOn: deadline }]);
  });

  it("shows quick placements only on the expressly included dates", () => {
    const selected = "2026-12-11";
    const task = {
      dueOn: wednesday, datePresence: [
        { childIndex: null, date: wednesday, visible: false }, { childIndex: null, date: selected, visible: true },
        { childIndex: null, date: "2026-12-15", visible: true },
      ],
    };
    expect(dutyCalendarOccurrences(task, undefined, { start: week, end: "2026-12-12" }, null, true))
      .toMatchObject([{ from: selected, through: selected, dueOn: null, shape: "bar", occurrenceOn: selected }]);
  });

  it("gives a shared normal recurring task the first ribbon even after completion", () => {
    const importance = "normal" as const;
    const settings = { dueOn: wednesday, calendar: { startOn: wednesday, importance, recurring: true, color: "#4477aa" } };
    const shared = dutyCalendarInterval({ ...settings, visibility: "team" })!;
    const personal = dutyCalendarInterval({ ...settings, visibility: "private" })!;
    expect(shared).toMatchObject({ shape: "bar", shared: true, color: "#4477aa" });
    expect(personal).toMatchObject({ shape: "dot", shared: false });
    const personalRibbons = ["a", "b", "c", "d"].map(name => {
      const item = ribbon(name);
      item.interval.importance = "high";
      return item;
    });
    const schedule = layoutCalendarWeek([...personalRibbons, { entry: "team", interval: shared, done: true }], week, 4);
    expect(schedule.segments.map(s => s.entry)).toEqual(["team", "a", "b", "c"]);
    expect(schedule.segments[0]).toMatchObject({ lane: 0, deadline: false, done: true });
    expect(schedule.hiddenByColumn[3]).toBe(1);
  });

  it("resumes a ribbon after a full day and draws its actual deadline beside lower dots", () => {
    const monday = "2026-12-07", tuesday = "2026-12-08";
    const occupants = ["a", "b", "c", "d"].map(name => ribbon(name, week, monday));
    const hidden = ribbon("hidden", monday, tuesday);
    const crowded = dot("tuesday dot", tuesday), clear = dot("wednesday dot", wednesday);
    const layout = layoutCalendarWeek([...occupants, hidden, crowded, clear], week, 4);

    expect(layout.segments.find(s => s.entry === "hidden")).toMatchObject({
      from: tuesday, through: tuesday, firstColumn: 2, lastColumn: 2, lane: 0,
      continuesLeft: true, continuesRight: false, deadline: true,
    });
    expect([...layout.hiddenByColumn]).toEqual([0, 1, 0, 0, 0, 0, 0]);
    expect(layout.headerDotsByColumn[2]).toEqual([]);
    expect(layout.dotRowsByColumn[2]).toEqual({ lane: 1, dots: [crowded] });
    expect(layout.dotRowsByColumn[3]).toEqual({ lane: 0, dots: [clear] });
  });

  it("shows four Tuesday ribbons when the shared ribbon fills the extra Wednesday lane", () => {
    const monday = "2026-12-07", tuesday = "2026-12-08";
    const team = ribbon("team", wednesday, "2026-12-11");
    team.interval.shared = true;
    const first = ["a", "b", "c"].map(name => ribbon(name, monday, wednesday));
    const fourth = ribbon("fourth", tuesday, wednesday);
    const rest = ["e", "f", "g"].map(name => ribbon(name));
    const tuesdayDot = dot("Tuesday", tuesday), wednesdayDot = dot("Wednesday");
    const layout = layoutCalendarWeek([...first, fourth, ...rest, team, tuesdayDot, wednesdayDot], week, 4);

    expect(layout.segments.find(s => s.entry === "fourth")).toMatchObject({
      from: tuesday, through: tuesday, lane: 0, continuesLeft: false, continuesRight: true, deadline: false,
    });
    expect(layout.ribbonsByColumn[2].map(i => i.entry)).toEqual(["a", "b", "c", "fourth"]);
    expect(layout.ribbonsByColumn[3].map(i => i.entry)).toEqual(["team", "a", "b", "c", "fourth", "e", "f", "g"]);
    expect([...layout.hiddenByColumn]).toEqual([0, 0, 0, 4, 0, 0, 0]);
    expect(layout.headerDotsByColumn[2]).toEqual([tuesdayDot]);
    expect(layout.headerDotsByColumn[3]).toEqual([wednesdayDot]);
  });

  it("splits into adjacent runs when no single lane spans the week but no day is full", () => {
    const monday = "2026-12-07", tuesday = "2026-12-08", thursday = "2026-12-10";
    const fixed = [monday, thursday].map(date => {
      const item = ribbon("shared " + date, date);
      item.interval.shared = true;
      return item;
    });
    const movable = ribbon("movable", tuesday, thursday);
    const layout = layoutCalendarWeek([...fixed, ribbon("before", monday, tuesday), movable], week, 2);
    const parts = layout.segments.filter(s => s.entry === "movable");
    expect(parts).toMatchObject([
      { from: tuesday, through: wednesday, lane: 0, continuesLeft: false, continuesRight: true, deadline: false },
      { from: thursday, through: thursday, lane: 1, continuesLeft: true, continuesRight: false, deadline: true },
    ]);
    expect(layout.hiddenByColumn.some(count => count > 0)).toBe(false);
  });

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
    expect(layout.dotRowsByColumn).toEqual([{lane: 0, dots: [earlyDot]}, null, null, null, null, null, null]);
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
    expect(firstWeek.ribbonsByColumn.map(items => items.length)).toEqual([0, 0, 1, 1, 1, 1, 1]);
  });

  it("places a multi-day DOT only on its endpoints, even with an entire week in between", () => {
    const point = dot("point");
    point.interval.from = "2026-11-28";

    expect(layoutCalendarWeek([point], "2026-11-22", 4, "2026-11").dotRowsByColumn[6]?.dots).toEqual([point]);
    const firstWeek = layoutCalendarWeek([point], "2026-11-29", 4, "2026-12");
    const secondWeek = layoutCalendarWeek([point], week, 4, "2026-12");
    expect(firstWeek.dotRowsByColumn.every(row => row === null)).toBe(true);
    expect(firstWeek.headerDotsByColumn.flat()).toEqual([]);
    expect(secondWeek.dotRowsByColumn).toEqual([null, null, null, { lane: 0, dots: [point] }, null, null, null]);
  });
});

it("keeps each explicitly typed child consistent on the calendar, including repeat and override dates", () => {
  const date = "2026-12-07", override = "2026-12-12";
  for (const [kind, shape] of [["band", "bar"], ["dot", "dot"]] as const) {
    const task = { dueOn:date, visibility:"team" as const, structure:{section:"교육",workType:null,
      checklist:[{title:"하위",workType:null, childKind:kind}, {title:"형제",workType:null}]},
      calendar:{importance:"high" as const, startOn:date, recurring:true, repeat:"weekly" as const,color:null},
      datePresence:[{date:override,childIndex:0,visible:true}] };
    const occurrences = dutyCalendarOccurrences(task,0,{start:date,end:"2026-12-15"});
    expect(occurrences.map(item => [item.from,item.shape])).toEqual(kind === "dot" ? [[override,shape]] : [[date,shape],["2026-12-14",shape],[override,shape]]);
    expect(dutyCalendarInterval(task)?.shape).toBe("bar");
    expect(dutyCalendarInterval(task,1)?.shape).toBe("bar");
  }
});

it("shows an explicitly chosen low-importance team DOT on its saved dates and recurrences", () => {
  const task = {visibility:"team" as const,dueOn:"2026-12-09",calendar:{startOn:"2026-12-07",importance:"low" as const,color:"#ad7422",recurring:true,repeat:"weekly" as const}};
  const occurrences = dutyCalendarOccurrences(task,undefined,{start:"2026-12-06",end:"2026-12-16"});
  expect(occurrences.map(i => [i.from,i.shape,i.shared])).toEqual([["2026-12-07","dot",true],["2026-12-09","dot",true],["2026-12-16","dot",true]]);
});
