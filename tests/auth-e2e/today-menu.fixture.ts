import { expect, type Page } from "@playwright/test";

type TodaySection = "내가 맡은 일" | "완료 내역" | "임시 휴지통";

export async function openTodaySection(page: Page, section: TodaySection) {
  await page.getByRole("button", { name: "메뉴 열기", exact: true }).click();
  const menu = page.getByRole("toolbar", { name: "메뉴", exact: true });
  await menu.getByRole("button", { name: "업무 관리", exact: true }).click();
  await menu.getByRole("button", { name: section + " 이동", exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".tt-heading").getByRole("heading", { name: section, exact: true })).toBeVisible();
}

export async function backToToday(page: Page) {
  await page.getByRole("button", { name: "뒤로가기", exact: true }).click();
  await expect(page.getByRole("region", { name: "업무 목록", exact: true })).toBeVisible();
}

export async function openTodayHistory(page: Page, lane: "내 업무" | "공유 업무" | "협조") {
  await openTodaySection(page, "완료 내역");
  const name = lane + " 완료 내역";
  await page.getByRole("button", { name, exact: true }).click();
  const history = page.getByRole("region", { name, exact: true });
  await expect(history).toBeVisible();
  return history;
}
