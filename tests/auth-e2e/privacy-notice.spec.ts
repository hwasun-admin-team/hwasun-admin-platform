import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds, loginAccessActor, mockAccountAccessRoutes } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";

const title = "개인정보 처리 안내";
const href = "/privacy.html";

async function expectCommonFooter(page: Page) {
  const footer = page.locator("footer.portal-public-footer");
  await expect(footer.getByRole("link", { name: title, exact: true })).toHaveAttribute("href", href);
  await expect(footer.getByRole("link", { name: "기관 문의 061-372-8396", exact: true })).toBeVisible();
}

test("the public privacy information loads without authentication or protected data requests", async ({ page, context }) => {
  const protectedRequests: string[] = [];
  await context.route("https://*.supabase.co/**", route => {
    protectedRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto(href);
  await expect(page.getByRole("main").getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole("heading", { name: "권리 행사와 문의", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "061-372-8396", exact: true })).toHaveAttribute("href", "tel:0613728396");
  expect(protectedRequests).toEqual([]);
});

test("the logged-out footer and signup preserve the same public privacy link and draft", async ({ page }) => {
  await page.route("https://*.supabase.co/**", route => route.abort());
  await page.goto("/?view=account");
  await expectCommonFooter(page);
  await page.getByRole("button", { name: "계정 만들기", exact: true }).click();
  const email = page.locator("#signup-form").getByLabel("이메일", { exact: true });
  await email.fill("privacy-draft@example.invalid");
  const [notice] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator("#signup-form").getByRole("link", { name: "개인정보 처리 안내 (새 창)", exact: true }).click(),
  ]);
  await expect(notice.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await notice.close();
  await expect(email).toHaveValue("privacy-draft@example.invalid");
});

for (const actor of ["operator", "staff"] as const) {
  test("the common privacy footer leaves the existing learner permissions intact: " + actor, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, actor);
    await goTo(page, "교육생");
    await expect(page.locator(`[data-pw-person="${accessFixtureIds.learner}"]`)).toBeVisible();
    if (actor === "staff") await expect(page.locator("#pw-new")).toBeDisabled();
    else await expect(page.locator("#pw-new")).toBeEnabled();
    await expectCommonFooter(page);
    expect(api.calls.filter(call => call.command !== undefined)).toEqual([]);
  });
}

test("the pending account displays the common privacy footer", async ({ page }) => {
  await mockAccountAccessRoutes(page);
  await loginAccessActor(page, "applicant");
  await expect(page.locator("#ae-link-form")).toBeVisible();
  await expectCommonFooter(page);
});

test("the inventory shell includes the same privacy link", async ({ page }) => {
  await mockAccountAccessRoutes(page);
  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-inventory");
  await expect(page.locator("footer.inventory-privacy-footer")).toBeVisible();
  await expectCommonFooter(page);
});
