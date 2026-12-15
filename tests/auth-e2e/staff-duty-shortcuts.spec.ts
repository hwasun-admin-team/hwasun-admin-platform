import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [1366, 360]) test("통합 업무분장 메뉴에서 보관함과 지도를 열고 선택한 날로 돌아온다 · " + width, async ({ page }) => {
  const small = width < 650;
  await page.setViewportSize({ width, height: small ? 740 : 768 });
  const fixture = await scenario(page, "staff", [seedCase(false), seedCase(true)]);
  const tabs = page.getByRole("tablist", { name: "통합 업무분장 화면" });
  await expect(tabs.getByRole("tab")).toHaveText(["내 캘린더", "업무분장표"]);
  const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
  const date = calendar.locator(`[data-shared-calendar-date="${dutyDateAdd(seoulToday(), 1)}"]`);
  await date.click();
  await expect(date).toHaveAttribute("aria-pressed", "true");
  const menu = page.locator("#admin-duty-submenu");
  const show = async () => {
    if (small) await page.getByRole("button", { name: "전체 메뉴 열기", exact: true }).click();
    await expect(menu.getByRole("button")).toHaveText(["내 캘린더", "공유 업무 보관함", "공유 업무 지도", "업무분장표"]);
  };
  const calendarButton = menu.locator("#shared-duty-shortcut-calendar");
  const archiveButton = menu.locator("#shared-duty-shortcut-archive");
  const mapButton = menu.locator("#shared-duty-shortcut-map");
  await show();
  await expect(calendarButton).toHaveAttribute("aria-pressed", "true");
  if (small) await archiveButton.click();
  else await calendarButton.press("ArrowDown");
  await expect(page).toHaveURL(/dutyPanel=archive/);
  await expect(page.getByRole("region", { name: "공유 업무 보관함", exact: true })).toBeVisible();
  await expect(archiveButton).toHaveAttribute("aria-pressed", "true");
  await expect(menu.locator('[aria-pressed="true"]')).toHaveCount(1);
  if (small) await expect(page.locator("#admin-menu-toggle")).toHaveAttribute("aria-expanded", "false");
  await show();
  if (small) await mapButton.click();
  else await archiveButton.press("ArrowDown");
  await expect(page).toHaveURL(/dutyPanel=map/);
  await expect(page.getByRole("region", { name: "공유 업무 지도", exact: true })).toBeVisible();
  await expect(mapButton).toHaveAttribute("aria-pressed", "true");
  await expect(menu.locator('[aria-pressed="true"]')).toHaveCount(1);
  await show();
  if (small) await calendarButton.click();
  else {
    await mapButton.press("ArrowUp");
    await expect(archiveButton).toBeFocused();
    await archiveButton.press("ArrowUp");
    await expect(calendarButton).toBeFocused();
  }
  await expect(page).not.toHaveURL(/dutyPanel|dutyCase|dutyMapFocus/);
  await expect(date).toHaveAttribute("aria-pressed", "true");
  await expect(calendarButton).toHaveAttribute("aria-pressed", "true");
  await expect(tabs.getByRole("tab", { name: "내 캘린더" })).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(fixture.commands).toEqual([]);
});
