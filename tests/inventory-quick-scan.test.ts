import { describe, expect, it } from "vitest";
import { administrationDashboard } from "../src/administration-home";
import { inventoryQuickScanHref, inventoryQuickScanRequested, inventoryScanLoginHref, inventoryScanLoginRequested } from "../src/inventory-quick-scan";
import { inventoryAddress, inventoryTabs, requestedInventoryTab } from "../src/inventory-navigation";
import { pageFromUrl, pageUrl } from "../src/workspace-route";

describe("inventory quick scan", () => {
  it("resolves the bookmark to the same protected inventory workspace", () => {
    expect(pageFromUrl(new URL(inventoryQuickScanHref, "https://example.invalid/").href)).toBe("구매·물품");
    expect(inventoryQuickScanRequested(inventoryQuickScanHref)).toBe(true);
    expect(inventoryScanLoginRequested(inventoryScanLoginHref)).toBe(true);
    expect(inventoryQuickScanRequested(inventoryScanLoginHref)).toBe(false);
    expect(inventoryScanLoginRequested(inventoryQuickScanHref)).toBe(false);
    expect(inventoryQuickScanRequested("?view=operations-inventory&inventory=receive")).toBe(false);
    expect(inventoryQuickScanRequested("?view=people-staff&inventory=scan")).toBe(false);
    expect(inventoryScanLoginRequested("?view=account&inventory=https://example.invalid")).toBe(false);
  });

  it("round trips each workspace tab through the project choice and preserves the release selector", () => {
    for (const tab of inventoryTabs) {
      const login = inventoryAddress("https://example.invalid/?release=62", "account", tab);
      expect(requestedInventoryTab(login.search, "account")).toBe(tab);
      const ready = inventoryAddress(login.href, "operations-inventory", tab);
      expect(requestedInventoryTab(ready.search) ?? "home").toBe(tab);
      expect(ready.searchParams.get("release")).toBe("62");
    }
    expect(requestedInventoryTab("?view=account&inventory=https://example.invalid/", "account")).toBeUndefined();
  });

  it("removes the shortcut selection on ordinary navigation, including normal inventory entry", () => {
    const source = "https://example.invalid/" + inventoryQuickScanHref;
    for (const page of ["내 계정", "구매·물품", "교육과정"]) {
      expect(new URL(pageUrl(source, page)).searchParams.has("inventory")).toBe(false);
    }
  });

  it("shows a direct link on eligible director and staff dashboards", () => {
    const context = { preview: false, connected: true, authenticated: true };
    for (const role of ["director", "staff"] as const) {
      expect(administrationDashboard(role, { ...context, showInventoryScan: true })).toContain('href="' + inventoryQuickScanHref + '"');
      expect(administrationDashboard(role, context)).not.toContain("data-inventory-quick-scan");
    }
    expect(administrationDashboard("instructor", { ...context, showInventoryScan: true })).not.toContain("data-inventory-quick-scan");
  });
});
