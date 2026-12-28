import { test, expect } from "@playwright/test";
import { mockInventoryReview, openInventoryWorkbench } from "./inventory-review-fixture";

test("the inventory shell keeps tabs compact and the footer clear of mobile navigation", async ({ page }) => {
  await mockInventoryReview(page);
  await openInventoryWorkbench(page);
  await expect(page.locator(".si-workbench")).toBeVisible();
  for (const width of [1149, 651, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const metrics = await page.evaluate(() => {
      const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const header = bounds(".admin-topbar"), tabs = bounds("#main > .admin-tabs");
      const forms = bounds("#main .work-forms-bridge > a");
      const title = bounds(".si-header"), footer = bounds(".portal-public-footer");
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        tabHeight: tabs.height,
        formsHeight: forms.height,
        above: (tabs.height ? tabs.top : forms.top) - header.bottom,
        beforeForms: forms.top - (tabs.height ? tabs.bottom : header.bottom),
        below: title.top - forms.bottom,
        afterContent: footer.top - bounds(".si-app").bottom,
      };
    });
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    if (width > 650) expect(metrics.tabHeight).toBeGreaterThanOrEqual(44);
    expect(metrics.formsHeight).toBeGreaterThanOrEqual(40);
    for (const gap of [metrics.above, metrics.beforeForms, metrics.below, metrics.afterContent]) {
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(24);
    }
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const top = page.getByRole("button", { name: "페이지 상단으로 이동" });
    await expect(top).toBeInViewport({ ratio: 1 });
    await top.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  }
});
