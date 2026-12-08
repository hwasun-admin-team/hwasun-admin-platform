import { join } from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import { scenario, seedCase } from "./staff-workflow-fixture";

async function pressVisibleButton(button: Locator) {
  await expect(button).toBeInViewport();
  const bounds = (await button.boundingBox())!;
  await button.page().mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}

for (const width of [1280, 598, 360, 320]) {
  test(`the title bar remains available when pinned and restores the user's preference at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 681 });
    await scenario(page, "operator", [seedCase(false)], {
      helpAlertsRpc: route => route.fulfill({ json: { count: 1, alerts: [{
        id: "501e1260-093a-4978-b97a-0128c6999061", kind: "request",
        title: "합성 업무", stepTitle: "계획", occurredAt: "2026-12-08T01:00:00Z",
      }] } }),
    });
    const header = page.locator(".admin-topbar");
    const pin = header.getByRole("button", { name: "상단 제목줄 고정", exact: true });
    const logo = header.getByRole("link", { name: "화순장애인평생교육원 행정망 시작 화면" });
    const bell = header.getByRole("button", { name: "내 알림 · 단계 요청 1건" });
    const menu = header.locator("#admin-menu-toggle");
    await expect(pin).toHaveAttribute("aria-pressed", "true");
    await expect(bell).toBeVisible();

    const pinBox = (await pin.boundingBox())!;
    const logoBox = (await logo.boundingBox())!;
    const bellBox = (await bell.boundingBox())!;
    expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(logoBox.x);
    expect(logoBox.width).toBeGreaterThan(50);
    expect(logoBox.x + logoBox.width).toBeLessThanOrEqual(bellBox.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    const scroll = async () => {
      await expect(page.getByRole("region", { name: "업무 캘린더", exact: true })).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 420));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(80);
      return page.evaluate(() => window.scrollY);
    };
    const before = await scroll();
    await expect(header).toHaveCSS("position", "sticky");
    expect((await header.boundingBox())!.y).toBe(0);

    const screenshots = process.env.STAFF_WORKFLOW_SCREENSHOTS;
    if (screenshots && (width === 598 || width === 360)) {
      await page.screenshot({ path: join(screenshots, `상단-제목줄-고정-${width}.png`) });
    }

    if (width <= 650) {
      await pressVisibleButton(menu);
      const sidebar = page.getByRole("complementary", { name: "업무 탐색" });
      await expect(menu).toHaveAttribute("aria-expanded", "true");
      await expect(sidebar).toBeInViewport();
      expect((await sidebar.boundingBox())!.y).toBeGreaterThanOrEqual((await header.boundingBox())!.height - 1);
      expect(await page.evaluate(() => window.scrollY)).toBe(before);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveAccessibleName("전체 메뉴 열기");
      await expect(menu).toBeFocused();
    }

    await pressVisibleButton(pin);
    await expect(pin).toHaveAttribute("aria-pressed", "false");
    await expect(header).not.toHaveCSS("position", "sticky");
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    expect((await header.boundingBox())!.y).toBeLessThan(0);

    await page.reload();
    await expect(pin).toHaveAttribute("aria-pressed", "false");
    await page.evaluate(() => window.scrollTo(0, 0));
    await pin.focus();
    await page.keyboard.press("Space");
    await expect(pin).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(pin).toHaveAttribute("aria-pressed", "true");
    await scroll();
    expect((await header.boundingBox())!.y).toBe(0);

    if (width === 598) {
      await page.goto("/?view=common-staff-duties&stageHelp=501e1260-093a-4978-b97a-0128c6999061");
      const modal = page.getByRole("dialog", { name: "단계 자료 요청", exact: true });
      const close = modal.getByRole("button", { name: "닫기", exact: true });
      await expect(close).toBeVisible();
      const { x, y, width: w, height: h } = (await close.boundingBox())!;
      expect(y + h / 2).toBeLessThan((await header.boundingBox())!.height);
      expect(await close.evaluate(node => {
        const box = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })).toBe(true);
      await page.mouse.click(x + w / 2, y + h / 2);
      await expect(modal).toHaveCount(0);
      await expect(pin).toHaveAttribute("aria-pressed", "true");
    }
  });
}
