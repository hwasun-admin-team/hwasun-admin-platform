import { expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import { workflowSourceKey, workflowSourceRecords } from "../src/staff-workflow-source-records";

const band: SharedDuty = {
  id: "ledger", title: "정산대장", assigneeId: "person", assigneeName: "교육 담당",
  assignedAt: "2026-12-01T01:00:00Z", assignedByName: "관리자", visibility: "team",
  completedAt: null, completedByName: null, structure: null, dueOn: "2026-12-07",
  calendar: { startOn: "2026-12-01", importance: "high", recurring: true, repeat: "weekly", color: null },
};

it("keeps a multi-day ledger as one recorded source, while its weekly occurrences and overrides have distinct keys", () => {
  const source: SharedDuty = { ...band, datePresence: [
    { date: "2026-12-14", childIndex: null, visible: false }, { date: "2026-12-16", childIndex: null, visible: true },
  ] };
  const keys = (date: string) => workflowSourceRecords([source], "", date, "all").map(workflowSourceKey);
  expect(keys("2026-12-03")).toEqual(["ledger//2026-12-07"]);
  expect(keys("2026-12-14")).toEqual([]);
  expect(keys("2026-12-16")).toEqual(["ledger//2026-12-16"]);
  expect(keys("2026-12-21")).toEqual(["ledger//2026-12-21"]);
  expect(workflowSourceRecords([source], "", "2026-12-21", "dot")).toEqual([]);
});

it("offers unscheduled work on an unfiltered search and stops a closed child's daily DOT after its completion date", () => {
  const source: SharedDuty = { ...band, visibility: "private", dueOn: null, calendar: undefined,
    completedSubtasks: [{ index: 0, completedAt: "2026-12-04T02:00:00Z", completedByName: "교육 담당" }],
    structure: { section: "운영", workType: null, checklist: [{ title: "수령 확인", workType: null,
      schedule: { startOn: "2026-12-01", dueOn: "2026-12-01", recurring: true, repeat: "daily" } }] },
  };
  expect(workflowSourceRecords([source], "", "", "all").map(workflowSourceKey)).toContain("ledger//");
  expect(workflowSourceRecords([source], "", "2026-12-04", "all").map(workflowSourceKey)).toEqual(["ledger/0/2026-12-04"]);
  expect(workflowSourceRecords([source], "", "2026-12-05", "all")).toEqual([]);
  expect(workflowSourceRecords([source], source.id, "", "all")).toEqual([]);
});

it("offers an explicit whole workflow and a distinct first dated occurrence, including on the anchor day", () => {
  const records = workflowSourceRecords([band], "", "2026-12-07", "all", new Set([band.id]));
  const choices = new Map(records.map(record => [workflowSourceKey(record), record]));
  expect([...choices.keys()].sort()).toEqual(["ledger//2026-12-07", "ledger//whole"]);
  expect(choices.get("ledger//whole")).toMatchObject({ wholeCase: true, childIndex: null, occurrenceOn: null });
  expect(choices.get("ledger//2026-12-07")?.wholeCase).toBeUndefined();
  const unscheduled = { ...band, dueOn: null, calendar: undefined };
  expect(workflowSourceRecords([unscheduled], "", "", "all", new Set([band.id])).map(workflowSourceKey))
    .toEqual(["ledger//whole"]);
  expect(workflowSourceRecords([band], "", "2026-12-07", "all").some(row => row.wholeCase)).toBe(false);
});

it("offers a plain calendar band as an entire source and keeps a bare DOT occurrence-specific", () => {
  const noCases = new Set<string>();
  const date = "2026-12-07";
  expect(workflowSourceRecords([band], "", date, "all", noCases).map(workflowSourceKey)).toContain("ledger//whole");
  const dot: SharedDuty = { ...band, visibility: "private", calendar: { ...band.calendar!, importance: "low" } };
  expect(workflowSourceRecords([dot], "", date, "all", noCases).some(row => row.wholeCase)).toBe(false);
});
