import { expect, it } from "vitest";
import { calendarSharedDuties } from "../src/shared-duty-calendar-summary";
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
