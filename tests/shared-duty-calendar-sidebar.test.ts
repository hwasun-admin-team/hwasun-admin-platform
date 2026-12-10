import { expect, it } from "vitest";
import { calendarSharedInboxRequested, parseCalendarSidebarLayout } from "../src/shared-duty-calendar-sidebar";

it("restores only recognized sidebar preferences and fills missing cards", () => {
  expect(parseCalendarSidebarLayout(null)).toEqual({ order: ["memo", "shared", "recurring"], hidden: [] });
  expect(parseCalendarSidebarLayout("not-json")).toEqual(parseCalendarSidebarLayout(null));
  expect(parseCalendarSidebarLayout(JSON.stringify({
    version: 1, order: ["recurring", "recurring", "unrecognized"], hidden: ["memo", "memo", { private: "ignore" }],
  }))).toEqual({ order: ["recurring", "memo", "shared"], hidden: ["memo"] });
});

it("recognizes direct work inbox links independently of saved sidebar visibility", () => {
  expect(calendarSharedInboxRequested("?stageInbox=1")).toBe(true);
  expect(calendarSharedInboxRequested("?stageHelp=example")).toBe(true);
  expect(calendarSharedInboxRequested("?purchaseExecution=example")).toBe(true);
  expect(calendarSharedInboxRequested("?stageInbox=0")).toBe(false);
  expect(calendarSharedInboxRequested("?view=common-staff-duties")).toBe(false);
});
