import { expect, test, type Page } from "@playwright/test";
import { platformScreens } from "../../src/platform-screen-catalog";

async function chooseScreen(page: Page, name: string) {
  if (await page.locator("#platform-route-form").isVisible()) {
    await page.locator("#platform-page-search").fill(name);
    await page.getByRole("button", { name: "선택한 화면으로 이동", exact: true }).click();
  } else {
    await page.locator("#workspace-route").selectOption(name);
    await page.locator("#workspace-go").click();
  }
}

test("the prototype frame exposes actual entry points and screen navigation without sample operational totals", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  const home = page.locator(".platform-home-page");
  await expect(home.getByRole("heading", { name: "오늘의 업무를 한곳에서" })).toBeVisible();
  await expect(home.locator(".platform-launch-card")).toHaveCount(3);
  await expect(home).toContainText("실제 HWP·HWPX·PDF");
  await expect(home).toContainText("브라우저 저장");
  await expect(home).toContainText("후속 연계");
  await expect(home.locator(".kpi,.kpis,[data-role],.role-switch")).toHaveCount(0);
  await expect(page.locator("#staff-focus,#preview-state,.preview-bar")).toHaveCount(0);
  const homeText = await home.innerText();
  expect(homeText).not.toMatch(/\d+[\d,]*\s*(?:건|명|원)|\d{4}년/);
  await expect(page.locator(".platform-primary-nav > .platform-nav-item")).toHaveCount(8);
  const options = await page.locator("#workspace-route option").evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value));
  for (const screen of platformScreens) expect(options).toContain(screen.page);
  if ((page.viewportSize()?.width || 0) <= 700) {
    await expect(page.locator(".platform-sidebar")).toBeHidden();
    await expect(page.locator(".platform-mobile-nav")).toBeVisible();
    await expect(page.locator("#platform-route-form")).toBeHidden();
  } else {
    await expect(page.locator(".platform-sidebar")).toBeVisible();
    await expect(page.locator("#platform-route-form")).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});

test("screen-name navigation validates choices and preserves back navigation to the actual document workroom", async ({ page }) => {
  await page.goto("/");
  if (await page.locator("#platform-route-form").isVisible()) {
    const search = page.locator("#platform-page-search");
    await search.fill("등록되지 않은 업무 화면");
    await page.getByRole("button", { name: "선택한 화면으로 이동", exact: true }).click();
    await expect(search).toHaveJSProperty("validationMessage", "목록에서 이동할 업무 화면을 선택해 주세요.");
    await expect(page.locator(".platform-home-page")).toBeVisible();
  }
  await chooseScreen(page, "월중계획·행사");
  await expect(page).toHaveURL(/view=operations-plans/);
  await expect(page.locator('[data-platform-screen="OPS-01"]')).toContainText("현재 이 화면에서는 업무 자료를 조회하거나 저장하지 않습니다");
  await page.goBack();
  await expect(page.locator(".platform-home-page")).toBeVisible();
  const documents = page.locator(".platform-launch-card").filter({ has: page.getByRole("heading", { name: "교육일지 작업실", exact: true }) });
  await documents.getByRole("button", { name: "열기", exact: true }).click();
  await expect(page).toHaveURL(/view=education-journal/);
  await expect(page.locator("#document-workroom")).toBeVisible();
  await expect(page.locator("#document-upload")).toHaveAttribute("multiple", "");
  await expect(page.locator("#document-library-upload")).toHaveAttribute("multiple", "");
  await expect(page.getByRole("heading", { name: "문서를 선택하세요", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.locator(".platform-home-page")).toBeVisible();
});

test("planned instructor student attendance and inventory views do not fabricate records or issue business-data calls", async ({ page }) => {
  const businessRequests: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/https:\/\/[^/]+\.supabase\.co\//, route => {
    businessRequests.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  for (const [route, id] of [
    ["dashboard-instructor", "DASH-03"],
    ["education-students", "EDU-02"],
    ["education-attendance", "EDU-05"],
    ["operations-inventory", "OPS-03"],
  ]) {
    await page.goto(`/?view=${route}`);
    const panel = page.locator(`[data-platform-screen="${id}"]`);
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("연결 준비");
    await expect(panel).toContainText("업무 자료를 조회하거나 저장하지 않습니다");
    await expect(panel.locator("table,form,input[type=file],[data-role],[data-demo]")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "실제 문서 작업실", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  expect(businessRequests).toEqual([]);
  expect(errors).toEqual([]);
});
