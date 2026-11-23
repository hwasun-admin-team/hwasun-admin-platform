import { describe, expect, it } from "vitest";
import { inventoryAppActionHref, inventoryAppSource, inventoryHrefFor, inventoryLauncherRequested, inventoryLoginHrefFor, inventoryLoginTarget, inventoryQuickScanHref, inventoryScanLoginRequested, inventoryWorkspaceEntry } from "../src/inventory-quick-scan";

describe("same-origin inventory app entry", () => {
  it("opens the new launcher without reassigning ordinary purchase inventory", () => {
    expect(inventoryLauncherRequested("?view=inventory-app")).toBe(true);
    expect(inventoryLauncherRequested("?view=operations-inventory")).toBe(false);
    expect(inventoryWorkspaceEntry("?view=operations-inventory")).toBeNull();
  });
  it("only defaults to remembering the ID from a supported app destination", () => {
    expect(inventoryAppSource("?view=account&inventory=scan")).toBe(false);
    expect(inventoryAppSource("?view=account&inventory=bogus&inventoryApp=1")).toBe(false);
    expect(inventoryAppSource("?view=home&inventoryApp=1")).toBe(false);
    expect(inventoryAppSource(inventoryAppActionHref("scan").split("/")[1])).toBe(true);
    expect(inventoryAppSource(inventoryLoginHrefFor("launcher", true).split("/")[1])).toBe(true);
  });
  it("preserves the existing QR route and returns only to known pages", () => {
    expect(inventoryHrefFor("scan")).toBe("/" + inventoryQuickScanHref);
    expect(inventoryScanLoginRequested("?view=account&inventory=scan")).toBe(true);
    expect(inventoryWorkspaceEntry("?view=operations-inventory&inventory=scan")).toBe("scan");
    expect(inventoryLoginTarget("?view=account&inventory=https://external.example")).toBeNull();
    expect(inventoryWorkspaceEntry("?view=account&inventory=items")).toBeNull();
    for (const target of ["scan", "stock", "items", "receive", "launcher"] as const) {
      expect(inventoryLoginTarget(new URL(inventoryLoginHrefFor(target), "https://example.test/").search)).toBe(target);
      const page = new URL(inventoryHrefFor(target), "https://example.test/");
      expect(page.origin).toBe("https://example.test");
      if (target === "launcher") expect(inventoryLauncherRequested(page.search)).toBe(true);
      else expect(inventoryWorkspaceEntry(page.search)).toBe(target);
    }
  });
});
