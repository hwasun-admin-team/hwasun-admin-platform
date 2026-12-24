import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario } from "./staff-workflow-fixture";

for (const width of [320, 1149]) {
  test("기존 사이드바 항목을 키보드로 여닫을 때 날짜별 메모는 유지되고 인계함은 표시되지 않는다 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const date = seoulToday();
    const text = "합성 일정 · 반납할 교구와 준비물을 확인해 주세요. ".repeat(8).trim();
    await page.route("**/rest/v1/rpc/portal_staff_duty_memo_read_v1", route =>
      route.fulfill({ json: { stickers: [], memos: [{ date, text }] } }));
    const { commands } = await scenario(page, "staff", [], { browserContext: page.context() });
    const panel = page.getByRole("region", { name: "스티커 메모", exact: true });
    const sticky = panel.locator(".duty-sticker-heading");
    await expect(sticky).toBeEnabled();
    await expect(sticky).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("region", { name: "받은 업무 인계" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /인수인계/ })).toHaveCount(0);
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const sidebar = page.getByRole("complementary", { name: "캘린더 사이드바" });
    const gear = sidebar.locator(".shared-calendar-sidebar-settings > summary");
    await expect(sidebar.locator('[title="사이드바 설정"]')).toHaveCount(1);
    expect(await sidebar.locator("[data-calendar-sidebar-widget]:visible").evaluateAll(cards =>
      cards.map(card => card.getAttribute("data-calendar-sidebar-widget")))).toEqual(["memo", "cooperation", "shared", "recurring"]);
    const shared = sidebar.getByRole("region", { name: "선택일 공유 업무", exact: true });
    const toggle = shared.getByRole("button", { name: /^공유 업무/ });
    const scopes = shared.getByRole("group", { name: "공유 업무 범위" });
    if (width <= 720) {
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.press("Space");
      await expect(scopes).toBeVisible();
      await expect(toggle).toBeFocused();
      await toggle.press("Enter");
      await expect(scopes).toBeHidden();
      await expect(toggle).toBeFocused();
    } else {
      await expect(toggle).toHaveCount(0);
      await expect(scopes).toBeVisible();
    }
    const chevron = (item: typeof sticky) => item.evaluate(el => {
      const style = getComputedStyle(el, "::after");
      const rotation = new DOMMatrixReadOnly(style.transform);
      return { width: style.width, height: style.height, stroke: style.borderRightWidth,
        bottom: style.borderBottomWidth, direction: Math.sign(rotation.b), shape: style.content };
    });
    const reference = await chevron(sticky);
    expect(reference.width).toBe("6px");
    expect(reference.height).toBe("6px");
    expect(reference.stroke).toBe(reference.bottom);
    expect(reference.direction).toBe(1);
    const control = sidebar.locator(".calendar-cooperation-inbox > summary");
    const filter = sidebar.locator(".shared-calendar-sidebar-settings .shared-calendar-signal-filters");
    await expect(page.locator(".shared-calendar-scope-toolbar .shared-calendar-signal-filters")).toHaveCount(0);
    await expect(filter).toBeHidden();
    await expect(control).toBeVisible();
    await expect(control).not.toContainText(/펼치기|접기/);
    const isOpen = await control.evaluate(el => el.parentElement!.hasAttribute("open"));
    await expect(control).toHaveCSS("list-style-type", "none");
    expect(await chevron(control)).toEqual({ ...reference, direction: isOpen ? -1 : 1 });
    const point = await control.evaluate(el => {
      const style = getComputedStyle(el, "::after");
      return { x: el.clientWidth - parseFloat(style.right) - 3, y: el.clientHeight / 2 };
    });
    await control.click({ position: point });
    await expect.poll(() => chevron(control)).toEqual({ ...reference, direction: isOpen ? 1 : -1 });
    await expect(page.locator("dialog.calendar-panel-guide[open]")).toHaveCount(0);
    await control.press("Enter");
    await expect.poll(() => chevron(control)).toEqual({ ...reference, direction: isOpen ? -1 : 1 });
    await gear.press("Enter");
    await expect(filter).toBeVisible();
    await expect(filter.getByRole("combobox")).toHaveCount(3);
    await filter.getByLabel("주관 팀").press("Escape");
    await expect(gear).toBeFocused();
    await expect(filter).toBeHidden();
    expect(await gear.evaluate(el => getComputedStyle(el, "::after").content)).toBe("none");
    await sticky.press("Space");
    await expect(sticky).toHaveAttribute("aria-expanded", "true");
    expect((await chevron(sticky)).direction).toBe(-1);
    await sticky.press("Enter");
    await expect(sticky).toHaveAttribute("aria-expanded", "false");
    const list = panel.getByRole("button", { name: "메모 목록" });
    await expect(list).toBeFocused();
    await list.press("Enter");
    const dialog = page.getByRole("dialog", { name: "메모 목록" });
    await expect(dialog).toContainText("합성 일정");
    await dialog.getByRole("button", { name: "목록 닫기" }).click();
    expect(commands).toEqual([]);
  });
}
