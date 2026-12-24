import { expect, it } from "vitest";
import { calendarSharedDuties, calendarSharedSources, receivedCalendarRows, sharedPanelExample } from "../src/shared-duty-calendar-summary";
import { noSignalFilters } from "../src/shared-duty-calendar-signals";
import type { SharedDuty } from "../src/shared-staff-duty-api";

const me = "staff";
const team = "교육팀";
const people = [{ id: "peer", name: "동료", team }, { id: "other", name: "외부", team: "행정팀" }];
const task = (id: string, assigneeId: string, extra: Partial<SharedDuty> = {}): SharedDuty => ({
  id, title: "같은 이름", assigneeId, assigneeName: "동료", assignedByName: "관리자", assignedAt: "2026-12-10T09:00:00Z",
  completedAt: null, completedByName: null, dueOn: "2026-12-10", structure: null, visibility: "team", ...extra,
});
const rows = [
  task("own", me), task("peer", "peer"), task("co", "peer", { coAssignees: [{ id: me, name: "본인" }] }),
  task("out", "other"), task("out-co", "other", { coAssignees: [{ id: me, name: "본인" }] }),
  task("missing", "unknown"), task("hidden", "peer", { visibility: "private", sharedByStageHelp: true }),
];
it("counts only authorized shared duties, including with an empty team or incomplete roster", () => {
  const ids = (actorTeam: string | null, roster = people) => calendarSharedDuties(rows, me, false, actorTeam, roster).map(row => row.id);
  expect(ids(team)).toEqual(["own", "peer", "co"]);
  expect(ids(null)).toEqual(["own"]);
  expect(ids(team, [])).toEqual(["own"]);
  expect(calendarSharedDuties([], me, false, team, people)).toEqual([]);
});
it("uses the displayed title, occurrence deadline and viewer's role without sending names into the guide", () => {
  const example = (index: number) => sharedPanelExample({entry: {task: rows[index], title:"선택한 하위 업무"},
    interval:{dueOn:"2026-12-16"}}, me, false, "2026-12-11", false);
  expect(example(0)).toMatchObject({title:"선택한 하위 업무",schedule:"선택일 · 내 담당 · 12월 16일 마감"});
  expect(example(1).action).toContain("내가 완료할 필요는 없습니다.");
  expect(example(2).action).toContain("공동 담당자");
  expect(JSON.stringify(example(2))).not.toMatch(/동료|본인|관리자/);
  expect(sharedPanelExample(undefined, me, true, "2026-12-11", true)).toEqual({action:expect.stringContaining("검색 결과가 없습니다.")});
});
it("keeps the manager's assignee filter and never infers sharing from a request", () => {
  const ids = (filter = "") => calendarSharedDuties(rows, me, true, null, people, filter).map(row => row.id);
  expect(ids()).toEqual(["own", "peer", "co", "out", "out-co", "missing"]);
  expect(ids(me)).toEqual(["own", "co", "out-co"]);
  expect(ids("peer")).toEqual(["peer", "co"]);
});
it("shows a co-assigned team duty once even with a separate request and excludes a request-only parent", () => {
  const shared = { ...rows[2], sharedByStageHelp: true };
  const requestOnly = rows[6];
  const sources = calendarSharedSources([shared, requestOnly], [shared, requestOnly], me);
  const received = receivedCalendarRows(sources, me, "2026-12-10", "upcoming", noSignalFilters);
  expect(received.map(row => row.entry.task.id)).toEqual(["co"]);
  const guide = sharedPanelExample(received[0], me, true, "2026-12-10", false);
  expect(guide.schedule).toContain("공동 담당");
  expect(guide.action).toContain("대표 담당자가 완료");
});
it("includes explicitly co-assigned private work, groups once per duty and keeps only open incoming records", () => {
  const teamRows = calendarSharedDuties(rows, me, false, team, people);
  const sources = calendarSharedSources([...rows,
    task("direct", "other", { coAssignees: [{ id: me, name: "본인" }], visibility: "private", dueOn: null }),
    task("done", "peer", { coAssignees: [{ id: me, name: "본인" }], completedAt: "2026-12-10T09:00:00Z" }),
  ], teamRows, me);
  const listed = receivedCalendarRows(sources, me, "2026-12-10", "upcoming", noSignalFilters);
  expect(listed.map(row => row.entry.task.id)).toEqual(["direct", "co", "out-co", "peer"]);
  expect(receivedCalendarRows(sources, me, "2026-12-10", "upcoming", { ...noSignalFilters, help: "received" })).toEqual([]);
  expect(receivedCalendarRows(sources, me, "2026-12-10", "upcoming", noSignalFilters, () => false)).toEqual([]);
});
const upcoming = (tasks: SharedDuty[], today = "2026-12-11") =>
  receivedCalendarRows(tasks, me, today, "upcoming", noSignalFilters);
const calendar = { startOn: null, recurring: false, importance: "normal" as const, color: null };
it("lists only pending work by first relevant date, keeping the separate Today summary intact", () => {
  const inputs = [
    task("late", "peer"), task("done", "peer", { dueOn: null, completedAt: "2026-12-11T00:00:00Z" }),
    task("personal", "peer", { dueOn: null, personalCompletedAt: "2026-12-11T00:00:00Z" }),
    task("later", "peer", { dueOn: "2027-05-01" }), task("unknown", "peer", { dueOn: null }),
    task("due", "peer", { dueOn: "2026-12-11" }),
    task("band", "peer", { dueOn: "2026-12-31", calendar: { ...calendar, startOn: "2026-12-10" } }),
    task("start", "peer", { dueOn: null, calendar: { ...calendar, startOn: "2026-12-12" } }),
  ];
  expect(upcoming(inputs).map(row=>row.entry.task.id)).toEqual(["unknown","due","band","start","later"]);
  const today = receivedCalendarRows(inputs,me,"2026-12-11","today",noSignalFilters);
  expect(today.map(row=>row.entry.task.id)).toEqual(expect.arrayContaining(["personal","late"]));
});
it("uses the first unfinished repeat, never a completed, hidden or expired occurrence", () => {
  const recurring = task("repeat", "peer", { calendar: { ...calendar, recurring: true, repeat: "weekly" },
    datePresence: [{ date: "2026-12-17", visible: false, childIndex: null }],
    completedOccurrences: { "2026-12-24": "2026-12-24T00:00:00Z" } });
  expect(receivedCalendarRows([recurring],me,"2026-12-24","today",noSignalFilters)[0].interval)
    .toEqual({dueOn:"2026-12-31",occurrenceOn:"2026-12-31"});
  expect(upcoming([recurring])[0].interval).toEqual({dueOn:"2026-12-31",occurrenceOn:"2026-12-31"});
  expect(upcoming([{...recurring,calendar:{...recurring.calendar!,repeatRule:{until:"2026-12-24"}}}])).toEqual([]);
  expect(upcoming([{...recurring,completedOccurrences:{},datePresence:[]}],"2026-12-10")[0].interval)
    .toEqual({dueOn:"2026-12-10",occurrenceOn:"2026-12-10"});
});
it("finds a future monthly occurrence beyond one hidden month, and preserves undated manual placements", () => {
  const monthly = task("repeat", "peer", {dueOn:"2026-12-31", calendar:{ ...calendar, recurring:true,repeat:"monthly" },
    datePresence:[{date:"2027-01-31",visible:false,childIndex:null}]});
  expect(upcoming([monthly],"2027-01-01")[0].interval.occurrenceOn).toBe("2027-02-28");
  const manual = task("manual","peer",{dueOn:null,datePresence:[{date:"2026-12-28",visible:true,childIndex:null}]});
  expect(upcoming([manual])[0].interval).toEqual({dueOn:null,occurrenceOn:"2026-12-28"});
});
