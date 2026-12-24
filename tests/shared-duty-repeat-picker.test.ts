import { expect, it } from "vitest";
import { calendarQuickCategories } from "../src/shared-duty-calendar-suggestions";
import { completedRepeatKey, repeatChoices } from "../src/shared-duty-repeat-picker";
import { defaultSharedDutyCalendar, type SharedDuty } from "../src/shared-staff-duty-api";

const base: SharedDuty = {
  id: "first", title: "회계 정리", assignedAt: "2026-11-21T02:00:00Z", assigneeId: "actor", assigneeName: "", assignedByName: "",
  structure: null, visibility: "private", completedAt: null, completedByName: null, dueOn: "2026-11-22",
};

it("lists eligible personal originals newest first, preserving same-title identities and excluding automatic repeats", () => {
  const tasks: SharedDuty[] = [
    base, { ...base, id: "second", assignedAt: "2026-11-30T02:00:00Z" },
    { ...base, id: "blocked" }, { ...base, id: "other", assigneeId: "teammate", visibility: "team" },
    { ...base, id: "recurring", calendar: { ...defaultSharedDutyCalendar, recurring: true } },
    { ...base, id: "weekly", calendar: { ...defaultSharedDutyCalendar, recurring: true, repeat: "weekly" } },
    { ...base, id: "past", assignedAt: "2025-11-01T02:00:00Z", completedAt: "2025-11-02T02:00:00Z" },
  ];
  const groups = calendarQuickCategories([{ id: "board", title: "양식", structure: { section: "회계", workType: null, checklist: [] } }],
    tasks, undefined, "2026-12-14", task => !task.completedAt, "actor");
  const sources = new Map(tasks.map(task => [task.id, task]));
  const choices = repeatChoices(groups, sources, new Set(), task => task.parentId !== "blocked");
  expect(choices.map(task => task.id)).toEqual(["task:second", "task:first", "task:past"]);
  const saved = new Set([completedRepeatKey(choices[2], sources)!]);
  sources.delete("first");
  expect(repeatChoices(groups, sources, saved, task => task.parentId !== "blocked").map(task => task.id)).toEqual(["task:second"]);
});

it("ties a completed child shortcut to the original completion and excludes a different completion at the same index", () => {
  const source = { ...base, structure: { section: "회계", workType: null, checklist: [{ title: "전표", workType: null }] },
    completedSubtasks: [{ index: 0, completedAt: "2026-11-24T13:00:00Z", completedByName: "" }] };
  const groups = calendarQuickCategories([], [source], undefined, "2026-12-14", () => false, "actor");
  const sources = new Map([[source.id, source]]);
  const [child] = repeatChoices(groups, sources, new Set(), () => false);
  expect(child.childIndex).toBe(0);
  const key = completedRepeatKey(child, sources);
  expect(key).toBe("task:first:0@2026-11-24T13:00:00Z");
  source.completedSubtasks[0].completedAt = "2026-12-01T03:30:00Z";
  expect(completedRepeatKey(child, sources)).not.toBe(key);
  source.completedSubtasks = [];
  expect(completedRepeatKey(child, sources)).toBeUndefined();
});
