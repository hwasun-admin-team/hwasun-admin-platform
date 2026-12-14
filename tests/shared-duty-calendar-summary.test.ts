import { expect, it } from "vitest";
import { calendarSharedDuties, calendarSharedSources, receivedCalendarRows } from "../src/shared-duty-calendar-summary";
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
it("keeps the manager's assignee filter and never infers sharing from a request", () => {
  const ids = (filter = "") => calendarSharedDuties(rows, me, true, null, people, filter).map(row => row.id);
  expect(ids()).toEqual(["own", "peer", "co", "out", "out-co", "missing"]);
  expect(ids(me)).toEqual(["own", "co", "out-co"]);
  expect(ids("peer")).toEqual(["peer", "co"]);
});
it("includes explicitly co-assigned private work, groups once per duty and keeps only open incoming records", () => {
  const teamRows = calendarSharedDuties(rows, me, false, team, people);
  const sources = calendarSharedSources([...rows,
    task("direct", "other", { coAssignees: [{ id: me, name: "본인" }], visibility: "private", dueOn: null }),
    task("done", "peer", { coAssignees: [{ id: me, name: "본인" }], completedAt: "2026-12-10T09:00:00Z" }),
  ], teamRows, me);
  const listed = receivedCalendarRows(sources, me, "2026-12-10", "2026-12-11", noSignalFilters);
  expect(listed.map(row => row.entry.task.id)).toEqual(["co", "out-co", "direct", "peer"]);
  expect(receivedCalendarRows(sources, me, "2026-12-10", "2026-12-11", { ...noSignalFilters, help: "received" })).toEqual([]);
  expect(receivedCalendarRows(sources, me, "2026-12-10", "2026-12-11", noSignalFilters, () => false)).toEqual([]);
});
it("opens recurring work on the chosen occurrence or the next visible day and skips date exclusions", () => {
  const recurring = task("repeat", "peer", { calendar: { startOn: null, recurring: true, repeat: "weekly", importance: "normal", color: null },
    datePresence: [{ date: "2026-12-17", visible: false, childIndex: null }] });
  const forDay = (date: string) => receivedCalendarRows([recurring], me, "2026-12-11", date, noSignalFilters)[0].interval;
  expect(forDay("2026-12-31")).toEqual({ dueOn: "2026-12-31", occurrenceOn: "2026-12-31" });
  expect(forDay("2026-12-17")).toEqual({ dueOn: "2026-12-24", occurrenceOn: "2026-12-24" });
});
