import { expect, it } from "vitest";
import { normalizeLegacyInventoryUrl, pageFromUrl, pageUrl, viewRoutes } from "../src/workspace-route";
import { workspacePages } from "../src/workspace-navigation";
it("round trips every allowed workspace with stable public slugs", () => {
  expect([...new Set(Object.values(viewRoutes))].sort()).toEqual([...workspacePages].sort());
  for (const page of workspacePages) {
    const url = pageUrl("https://example.invalid/", page);
    expect(pageFromUrl(url)).toBe(page);
    expect(new URL(url).searchParams.get("view")).toMatch(/^[a-z-]+$/);
  }
});
it("unknown URL values cannot inject markup or private state", () => {
  expect(pageFromUrl("https://example.invalid/?view=%3Cscript%3E")).toBe(
    "안내",
  );
  expect(() => pageUrl("https://example.invalid/", "unknown")).toThrow();
});
it("new navigation strips auth callback credentials instead of copying them", () => {
  const url = pageUrl(
    "https://example.invalid/?code=fictional-code#access_token=fictional-token&refresh_token=fictional-refresh",
    "교육 업무실",
  );
  expect(url).toBe("https://example.invalid/?view=education");
});
it("skip-link fragment does not lose current route on refresh", () => {
  expect(pageFromUrl("https://example.invalid/?view=education#main")).toBe(
    "교육 업무실",
  );
});

it("opens old connected inventory bookmarks in the current workspace with their route context", () => {
  const old = "https://example.invalid/?view=inventory&inventory=orders&workflowCase=case&purchaseOrder=order#main";
  const normalized = normalizeLegacyInventoryUrl(old, true);
  expect(normalized).toBe("https://example.invalid/?view=operations-inventory&inventory=orders&workflowCase=case&purchaseOrder=order#main");
  expect(pageFromUrl(normalized)).toBe("구매·물품");
  expect(normalizeLegacyInventoryUrl(normalized, true)).toBe(normalized);
  expect(pageUrl(old, "구매·물품", true)).toContain("?view=operations-inventory&");
});

it("preserves the inventory design workspace and unrelated or account return links", () => {
  const old = "https://example.invalid/?view=inventory";
  expect(normalizeLegacyInventoryUrl(old, false)).toBe(old);
  expect(pageFromUrl(old)).toBe("물품 업무실");
  const design = pageUrl(old, "물품 업무실", true);
  expect(design).toBe("https://example.invalid/?view=inventory-workroom");
  expect(pageFromUrl(design)).toBe("물품 업무실");
  for (const address of [design, "https://example.invalid/?view=operations-library", "https://example.invalid/?view=account&inventory=stock"])
    expect(normalizeLegacyInventoryUrl(address, true)).toBe(address);
});

it("keeps the purchase context on its own screen and drops it when leaving", () => {
  const from = "https://example.invalid/?workflowCase=case&purchaseOrder=order&purchaseExecution=finance";
  const inventory = new URL(pageUrl(from, "구매·물품")).searchParams;
  expect([inventory.get("workflowCase"), inventory.get("purchaseOrder"), inventory.get("purchaseExecution")])
    .toEqual(["case", "order", null]);
  const calendar = new URL(pageUrl(from, viewRoutes["common-staff-duties"])).searchParams;
  expect([calendar.get("workflowCase"), calendar.get("purchaseOrder"), calendar.get("purchaseExecution")])
    .toEqual([null, null, "finance"]);
  expect(new URL(pageUrl(from, "안내")).search).toBe("?view=home");
});

it("retains the board deep link on the duty route and opens the calendar on a fresh visit", () => {
  const duty = viewRoutes["common-staff-duties"];
  const board = "https://example.invalid/?view=common-staff-duties&dutyView=board";
  expect(new URL(pageUrl(board, duty)).searchParams.get("dutyView")).toBe("board");
  const home = pageUrl(board, "안내");
  expect(new URL(pageUrl(home, duty)).searchParams.has("dutyView")).toBe(false);
});

it("prototype property names are not allowed route entries", () => {
  for (const value of [
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
  ])
    expect(pageFromUrl(`https://example.invalid/?view=${value}`)).toBe("안내");
});
