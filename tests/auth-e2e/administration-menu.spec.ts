import { test, expect, type Page } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { workflowFixture } from "../workflow-fixture";
import { goTo } from "../ui-navigation";

async function expectLanding(page: Page) {
  await expect(page.locator("main#main")).toBeFocused();
  await expect.poll(() => page.evaluate(() => {
    const main = document.querySelector("main")!.getBoundingClientRect();
    const header = document.querySelector(".admin-topbar")!.getBoundingClientRect();
    return main.top >= header.bottom - 1 && main.top < innerHeight - 80 &&
      document.documentElement.scrollWidth <= innerWidth + 1;
  })).toBe(true);
}

for (const width of [1366, 320]) test("업무홈 하단 메뉴에서 첫 화면으로 이동하고 늦은 갱신에도 초점을 유지한다 · " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 320 ? 640 : 768 });
  const service = rolePageRouteService("education");
  await service.attach(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "원장 대시보드");
  const sidebar = page.locator("#admin-sidebar");
  const open = async (label: string) => {
    if (width === 320 && !await sidebar.isVisible()) await page.locator("#admin-menu-toggle").click();
    await sidebar.getByRole("button", { name: label, exact: true }).press("Enter");
    await expect(sidebar.locator(".admin-nav-item.is-active")).toHaveText(label);
    if (width === 320) await expect(sidebar).toBeHidden();
  };
  await open("설정");
  await expect(page).toHaveURL(/view=settings-access/);
  // Leaving while permission data is in flight is deliberately blocked.
  await expect(page.locator("#aa-new-staff")).toBeEnabled();
  await expect(page.getByRole("heading", { name: "전체관리자 임명", exact: true })).toBeVisible();
  await expectLanding(page);

  await open("개발·개선");
  await expect(page).toHaveURL(/view=feedback/);
  await expect(page.locator("#feedback-query")).toBeVisible();
  await expectLanding(page);
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  let profileReads = 0;
  if (width === 320) {
    // Force the mobile menu to open first. Release only the delayed profile response.
    await page.route("**/rpc/portal_account_entry", async route => {
      if (new URL(page.url()).searchParams.get("view") === "operations-meetings") {
        profileReads++;
        await pending;
      }
      await route.fallback();
    });
  }
  await open("기관운영");
  await expect(page).toHaveURL(/view=operations-meetings/);
  await expectLanding(page);

  if (width === 320) await page.locator("#admin-menu-toggle").click();
  const sub = sidebar.locator(".admin-nav-submenu");
  await expect(sub.getByRole("button")).toHaveText(["회의 관리", "월중계획·행사", "급간식", "물품관리", "도서관리", "시설·안전", "자원봉사"]);
  if (width === 320) {
    const visible = sub.locator("button").last();
    try {
      await expect.poll(() => profileReads).toBeGreaterThan(0);
      await expect(visible).toBeInViewport({ ratio: 0.99 });
    } finally { complete(); }
    await expect(page.getByText("보관된 회의가 없습니다. 회차를 확인한 뒤 저장하세요.", { exact: true })).toBeVisible();
    await expect(page.locator("#admin-menu-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(visible).toBeInViewport({ ratio: 0.99 });
    await expect.poll(() => sub.evaluate(element => element.isConnected && element.scrollWidth <= element.clientWidth + 1 &&
      Array.from(element.querySelectorAll("button")).every(b => b.getBoundingClientRect().height >= 44))).toBe(true);
  }
  await sub.getByRole("button", { name: "급간식", exact: true }).click();
  await expect(page.getByRole("heading", { name: "급간식", exact: true }).first()).toBeVisible();
  await expectLanding(page);
  expect(service.commands).toEqual([]);
});

test("좁은 화면의 세부 탭은 이동할 때 현재 페이지를 보여 주고 높이만 바뀌면 그대로 둔다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { policy: service } = await workflowFixture(page);
  await loginAccessActor(page, "operator");
  const strip = page.locator("#main > .admin-tabs");
  const selected = strip.locator('[aria-current="page"]');
  const visible = () => selected.evaluate(button => {
    const link = button.getBoundingClientRect(), bounds = button.parentElement!.getBoundingClientRect();
    return link.left >= bounds.left - 1 && link.right <= bounds.right + 1;
  });
  await goTo(page, "자원봉사");
  await expect(page.locator(".workflow-entry h1")).toHaveText("자원봉사");
  await expect(selected).toHaveText("자원봉사");
  await expect.poll(visible).toBe(true);
  const before = await page.evaluate(() => window.scrollY);
  await strip.evaluate(el => { el.scrollLeft = 0; });
  await page.setViewportSize({ width: 320, height: 460 });
  await expect.poll(() => page.evaluate(() => innerHeight)).toBe(460);
  await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBe(0);
  await page.setViewportSize({ width: 390, height: 640 });
  await expect.poll(visible).toBe(true);
  expect(Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThanOrEqual(1);
  await strip.getByRole("button", { name: "시설·안전" }).press("Enter");
  await expect(selected).toHaveText("시설·안전");
  await expect.poll(visible).toBe(true);
  await expect(page.locator("#main")).toBeFocused();
  await page.goBack();
  await expect(selected).toHaveText("자원봉사");
  await expect.poll(visible).toBe(true);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBe(0);
  await expect.poll(visible).toBe(true);
  expect(service.commands).toEqual([]);
});
