import { expect, test } from "@playwright/test";
import { loginAccessActor, mockAccountAccessRoutes } from "../account-access-route-fixture";
import { login, mockPeopleOperations } from "../people-route-fixture";
import { goTo } from "../ui-navigation";

for (const instructor of [false, true]) {
  const source = instructor ? "외부강사 대시보드" : "시간표";
  test(`${source} allows navigation while its ledger read is pending`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = instructor ? await mockAccountAccessRoutes(page) : await mockPeopleOperations(page);
    if (instructor) await loginAccessActor(page, "teacher");
    else {
      await page.goto("/?view=account");
      await login(page);
    }
    const rpc = instructor ? "portal_teacher_programs" : "portal_operations_read";
    const sourceView = instructor ? "dashboard-instructor" : "timetable";
    await goTo(page, source);
    await expect(page).toHaveURL(new RegExp(`view=${sourceView}`));
    const refresh = page.locator(instructor ? "#tp-refresh" : "#oe-refresh");
    await expect(refresh).toBeEnabled();
    const destinationView = instructor ? "account" : "people-instructors";
    const url = `**/rest/v1/rpc/${rpc}`;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(url, async route => { await held; await route.fallback(); }, { times: 1 });
    try {
      const loading = page.waitForRequest(url);
      await refresh.click();
      await loading;
      if (instructor) await page.locator('.account-nav [data-go="내 계정"]').click();
      else await goTo(page, "강사·계약");
      await expect(page).toHaveURL(new RegExp(`view=${destinationView}`));
    } finally {
      release();
    }
    await expect(page.locator(instructor ? "#account-password-workspace" : "#pw-new")).toBeVisible();
    await expect(refresh).toHaveCount(0);
    expect(api.unexpected).toEqual([]);
  });
}
