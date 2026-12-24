import { expect, it } from "vitest";
import { calendarCooperationInboxRequested, calendarSharedInboxRequested, parseCalendarSidebarLayout } from "../src/shared-duty-calendar-sidebar";

it("restores only recognized sidebar preferences and fills missing cards", () => {
  expect(parseCalendarSidebarLayout(null)).toEqual({ order: ["memo", "cooperation", "shared", "recurring"], hidden: [] });
  expect(parseCalendarSidebarLayout("not-json")).toEqual(parseCalendarSidebarLayout(null));
  expect(parseCalendarSidebarLayout(JSON.stringify({
    version: 1, order: ["recurring", "recurring", "unrecognized"], hidden: ["memo", "memo", { private: "ignore" }],
  }))).toEqual({ order: ["recurring", "memo", "cooperation", "shared"], hidden: ["memo"] });
  const oldPreferences = parseCalendarSidebarLayout(JSON.stringify({
    version: 1, order: ["shared", "recurring", "memo"], hidden: ["shared"],
  }));
  expect(oldPreferences.order).toEqual(["cooperation", "shared", "recurring", "memo"]);
  expect(oldPreferences.hidden).toEqual(["shared"]);
});

it("retains the saved sticker position and hidden cards when defaults change", () => {
  const saved = { order: ["cooperation", "shared", "memo", "recurring"], hidden: ["shared"] };
  expect(parseCalendarSidebarLayout(JSON.stringify({ version: 2, ...saved }))).toEqual(saved);
});

it("only hides the cooperation panel when explicitly chosen in current settings", () => {
  const current = parseCalendarSidebarLayout(JSON.stringify({
    version: 2, order: ["cooperation", "shared"], hidden: ["cooperation"],
  }));
  expect(current.hidden).toEqual(["cooperation"]);
  expect(current.order).toEqual(["cooperation", "shared", "memo", "recurring"]);
});

it("recognizes direct work inbox links independently of saved sidebar visibility", () => {
  expect(calendarSharedInboxRequested("?stageInbox=1")).toBe(true);
  expect(calendarSharedInboxRequested("?stageHelp=example")).toBe(true);
  expect(calendarSharedInboxRequested("?purchaseExecution=example")).toBe(false);
  expect(calendarSharedInboxRequested("?stageInbox=0")).toBe(false);
  expect(calendarSharedInboxRequested("?view=common-staff-duties")).toBe(false);
  expect(calendarCooperationInboxRequested("?stageInbox=1")).toBe(true);
  expect(calendarCooperationInboxRequested("?stageHelp=example")).toBe(true);
  expect(calendarCooperationInboxRequested("?purchaseExecution=example")).toBe(false);
  expect(calendarCooperationInboxRequested("?view=common-staff-duties")).toBe(false);
});
