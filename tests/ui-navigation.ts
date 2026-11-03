import type { Page } from "@playwright/test";
export async function goTo(page: Page, name: string) {
  const mobile = page.locator("#workspace-route");
  if (await mobile.isVisible()) {
    await mobile.selectOption(name);
    await page.locator("#workspace-go").click();
  } else await page.locator(`[data-go="${name}"]`).first().click();
}
export async function revealAccount(page: Page) {
  const drawer = page.locator(".account-drawer");
  if ((await drawer.count()) && (await drawer.getAttribute("open")) === null)
    await drawer.locator(":scope > summary").click();
}
export async function chooseProject(page: Page, id: string) {
  await revealAccount(page);
  await page.getByLabel("프로젝트 선택").selectOption(id);
}
