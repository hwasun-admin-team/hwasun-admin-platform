import { expect, type Page } from "@playwright/test";
export async function goTo(page: Page, name: string) {
  const target = `[data-go=${JSON.stringify(name)}]`;
  // Session rechecks hide navigation until the permitted shell is ready.
  await expect(page.locator(`${target}:visible, #workspace-route:visible, #admin-menu-search:visible`).first()).toBeVisible();
  const mobile = page.locator("#workspace-route");
  if (await mobile.isVisible()) {
    await mobile.selectOption(name);
    await page.locator("#workspace-go").click();
    return;
  }

  // Prefer a control already visible to the user. The first data-go match may
  // now live inside the collapsed legacy-workflow menu.
  const visible = page.locator(`${target}:visible`).first();
  if (await visible.isVisible()) {
    await visible.click();
    return;
  }

  const legacy = page.locator(".admin-legacy-menu");
  if (await legacy.locator(target).count()) {
    const summary = legacy.locator("summary");
    await expect(summary).toBeVisible();
    if ((await legacy.getAttribute("open")) === null) await summary.click();
    await legacy.locator(target).first().click();
    return;
  }

  const search = page.locator("#admin-menu-search");
  await expect(search).toBeVisible();
  await search.fill(name);
  await page.locator(`#admin-search-results [data-search-page=${JSON.stringify(name)}]`).click();
}
export async function revealAccount(page: Page) {
  const panel = page.locator(".auth-panel");
  const link = page.locator('.account-nav [data-go="내 계정"]');
  await expect(panel.or(link).first()).toBeVisible();
  if (!(await panel.isVisible())) await link.click();
  await expect(panel).toBeVisible();
}
export async function chooseProject(page: Page, id: string) {
  const previous = new URL(page.url()).searchParams.get("view");
  await revealAccount(page);
  await page.getByLabel("프로젝트 선택").selectOption(id);
  // Project data and account-entry authorization load independently. The
  // account workspace rejects Back while its authorization check is busy.
  await expect(page.locator("#project-select")).toHaveValue(id);
  await expect(page.locator("#reload-data")).toBeEnabled();
  const accountEntry = page.locator("#account-entry-workspace");
  if (await accountEntry.count()) await expect(accountEntry.locator("#ae-refresh")).toBeEnabled();
  if (previous && previous !== "account" && previous !== "signup") {
    await page.goBack();
    await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBe(previous);
  }
}

export async function openLegacyWorkroom(page: Page) {
 if (await page.locator(".document-raw-files").count()) await goTo(page, "공동 교육일지 DEV");
 await expect(page.getByRole("heading",{name:"교육일지 작업실",exact:true})).toBeVisible();
}
