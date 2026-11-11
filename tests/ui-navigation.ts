import type { Page } from "@playwright/test";
export async function goTo(page: Page, name: string) {
  const mobile = page.locator("#workspace-route");
  if (await mobile.isVisible()) {
    await mobile.selectOption(name);
    await page.locator("#workspace-go").click();
  } else {
    const direct = page.locator(`[data-go="${name}"]`).first();
    if (await direct.isVisible()) await direct.click();
    else {
      await page.locator("#platform-page-search").fill(name);
      await page.getByRole("button", {name:"선택한 화면으로 이동",exact:true}).click();
    }
  }
}
export async function revealAccount(page: Page) {
  if (!(await page.locator(".auth-panel").count()))
    await page.locator('.account-nav [data-go="내 계정"]').click();
}
export async function chooseProject(page: Page, id: string) {
  const previous = new URL(page.url()).searchParams.get("view");
  await revealAccount(page);
  await page.getByLabel("프로젝트 선택").selectOption(id);
  if (previous && previous !== "account" && previous !== "signup") await page.goBack();
}
