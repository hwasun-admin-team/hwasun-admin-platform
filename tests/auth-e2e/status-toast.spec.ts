import { expect, test } from "@playwright/test";
import { loginAccessActor, mockAccountAccessRoutes } from "../account-access-route-fixture";

test("action results use the same layer inside a modal, replace one another and leave recovery controls intact", async ({page}) => {
  await mockAccountAccessRoutes(page);
  await loginAccessActor(page, "operator");
  await page.goto("/?view=dashboard-director");
  await expect(page.locator("#notice.portal-status-toast")).toBeVisible();
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.id = "test-status-dialog";
    dialog.innerHTML = '<input aria-label="입력 유지"><button>저장 시험</button>' +
      '<p role="status" id="test-result"></p><p role="status" data-status-toast="inline">기록을 저장했습니다.</p>' +
      '<p role="status" data-status-toast>대기 중 <button>다시 확인</button></p>' +
      '<p role="status" data-status-toast>계정 권한을 변경했습니다.</p>' +
      '<p role="status" data-status-toast id="test-info"></p>' +
      '<div popover="manual" id="test-menu">선택 메뉴</div>';
    dialog.querySelector("button")!.onclick = () => {
      dialog.querySelector("#test-result")!.textContent = "선택 항목을 저장했습니다.";
      dialog.querySelector("input")!.focus();
    };
    document.body.append(dialog);
    dialog.showModal();
  });
  const dialog = page.locator("#test-status-dialog");
  const result = dialog.locator("#test-result");
  await dialog.getByRole("button",{name:"저장 시험"}).click();
  await expect(result).toHaveCSS("position","fixed");
  await expect(dialog.locator(".portal-status-toast:visible")).toHaveCount(1);
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await dialog.locator("#test-info").evaluate(node => { node.textContent = "선택한 자료를 보관함에 넣었습니다."; });
  const info = dialog.locator("#test-info");
  await expect(result).toBeHidden();
  await expect(info).toHaveCSS("animation-duration", "4s");
  await dialog.locator("#test-menu").evaluate(node => (node as HTMLElement).showPopover());
  await expect(info).toBeVisible();
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await info.evaluate(node => { node.textContent = "저장하지 못했습니다. 다시 시도해 주세요."; });
  await expect(info).not.toHaveAttribute("popover");
  await expect(info).toBeVisible();
  await result.evaluate(node => { node.textContent = "다른 업무를 저장했습니다."; });
  await expect(result).toBeVisible();
  await expect(result).toBeHidden({timeout: 5300});
  await expect(dialog.getByRole("button",{name:"다시 확인"})).toBeVisible();
  await expect(dialog.getByText("계정 권한을 변경했습니다.")).toBeVisible();
  await expect(dialog.getByText("기록을 저장했습니다.")).toBeVisible();
  await expect(dialog.getByRole("textbox")).toBeFocused();
});

for (const width of [320, 1149]) {
  test(`shell status is one temporary bottom layer without a layout shift at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 909 });
    await page.emulateMedia({ reducedMotion: width === 320 ? "reduce" : "no-preference" });
    await mockAccountAccessRoutes(page);
    await loginAccessActor(page, "operator");
    await page.goto("/?view=dashboard-director");
    const notice = page.locator("#notice.portal-status-toast");
    await expect(notice).toContainText("회원 권한을 확인합니다");
    const startedAt = Date.now();
    await expect(notice).toBeVisible();
    await expect(notice).toHaveCSS("animation-name", width === 320 ? "none" : "portal-status-fade");
    if (width !== 320) await expect(notice).toHaveCSS("animation-duration", "4s");
    await expect(notice).toHaveCSS("background-color", "rgb(24, 61, 55)");
    await expect(notice).toHaveCSS("position", "fixed");
    await expect(notice).toHaveCSS("pointer-events", "none");
    const box = (await notice.boundingBox())!;
    const nav = await page.locator(".admin-mobile-nav").boundingBox();
    expect(box.y + box.height).toBeLessThan(nav ? nav.y : 909);
    expect(box.y + box.height).toBeGreaterThan((nav ? nav.y : 909) - 40);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const top = () => page.locator("#main").evaluate(el => el.getBoundingClientRect().top + scrollY);
    const before = await top();
    await expect(notice).toBeHidden({ timeout: 5200 });
    expect(Date.now() - startedAt).toBeGreaterThan(3000);
    await expect(notice).toHaveText("");
    expect(await top()).toBeCloseTo(before, 0);
  });
}
