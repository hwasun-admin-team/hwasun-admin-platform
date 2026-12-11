import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario } from "./staff-workflow-fixture";

for (const actor of ["operator", "staff"] as const) {
  test(`the cooperation panel starts visible for ${actor} with a previously hidden sharing panel`, async ({ page }) => {
    const key = `hwasun:staff-duty-calendar-date:${ids.project}:${ids[actor]}:sidebar`;
    await page.addInitScript(({ key }) => {
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, JSON.stringify({
          version: 1, order: ["memo", "shared", "recurring"], hidden: ["shared"],
        }));
      }
    }, { key });

    await scenario(page, actor, []);
    const sidebar = page.getByRole("complementary", { name: "캘린더 사이드바", exact: true });
    const mailbox = sidebar.getByRole("group", { name: "협조함", exact: true });
    await expect(mailbox).toBeVisible();
    await expect(sidebar.locator('[data-calendar-sidebar-widget="shared"]')).toBeHidden();

    const settings = sidebar.locator(".shared-calendar-sidebar-settings");
    await settings.locator("summary").click();
    await settings.getByRole("checkbox", { name: "협조함", exact: true }).uncheck();
    await expect(mailbox).toBeHidden();
    await page.reload();
    await expect(page.getByRole("region", { name: "업무 캘린더", exact: true })).toBeVisible();
    await expect(sidebar.locator('[data-calendar-sidebar-widget="cooperation"]')).toHaveAttribute("hidden", "");
    await expect(sidebar.locator('[data-calendar-sidebar-widget="shared"]')).toBeHidden();
  });
}
