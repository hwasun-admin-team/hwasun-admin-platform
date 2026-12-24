import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor, mockAccountAccessRoutes } from "../account-access-route-fixture";

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`signed-in shell omits route banners and restarts a four-second bottom notice at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const reducedMotion = width === 390;
    await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
    await page.clock.install();
    await mockAccountAccessRoutes(page);
    await page.route("**/rest/v1/portal_tasks**", route => {
      expect(route.request().method()).toBe("GET");
      return route.fulfill({ json: [{
        id: "shell-task", title: "합성 알림 확인", phase: "개발", owner: ids.operator,
        status: "접수", blocked: "", revision: 1,
      }] });
    });
    await loginAccessActor(page, "operator");
    const banners = page.locator(".admin-breadcrumb, .admin-environment-note, .admin-content > .demo-banner");
    await expect(banners).toHaveCount(0);
    await page.goto("/?view=tasks");
    const open = page.locator('[data-open-task="shell-task"]');
    await expect(open).toBeVisible();
    await expect(banners).toHaveCount(0);
    await open.click();
    const form = page.locator('[data-task="shell-task"]');
    const title = form.getByLabel("작업명", { exact: true });
    const save = form.getByRole("button", { name: "계획 저장", exact: true });
    await expect(title).toBeEditable();
    await expect(banners).toHaveCount(0);

    // Whitespace passes native required validation but is rejected locally before any write.
    await page.clock.pauseAt(new Date(Date.now() + 3000));
    await title.fill("   ");
    await expect(title).toHaveValue("   ");
    await save.click();
    const notice = page.locator('.admin-content > #notice[role="status"]');
    const message = "작업명과 담당자를 입력해 주세요.";
    await expect(notice).toHaveText(message);
    await expect(notice).toHaveAttribute("aria-live", "polite");
    await expect(notice).toHaveCSS("position", "fixed");
    await expect(notice).toBeInViewport({ ratio: 1 });
    const bounds = (await notice.boundingBox())!;
    expect(bounds.y).toBeGreaterThan(height * 0.7);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    if (reducedMotion) await expect(notice).toHaveCSS("animation-name", "none");
    else await expect(notice).not.toHaveCSS("animation-name", "none");

    await page.clock.fastForward(2200);
    await expect(notice).toHaveText(message);
    await save.press("Enter");
    await page.clock.fastForward(3900);
    await expect(notice).toHaveText(message);
    await page.clock.fastForward(200);
    await expect(notice).toBeHidden();
    await expect(notice).toHaveText("");
    await expect(title).toHaveValue("   ");
  });
}
