import { expect, test } from "@playwright/test";

const title = "개인정보 처리방침";
const href = "?view=privacy-policy";

test("the privacy notice loads directly without authentication or protected data requests", async ({ page }) => {
  const backendRequests: string[] = [];
  await page.route("https://*.supabase.co/**", route => {
    backendRequests.push(route.request().url());
    return route.abort();
  });

  await page.goto("/" + href);
  await expect(page.getByRole("main").getByRole("heading", { name: title, exact: true, level: 1 })).toBeVisible();
  await expect(page.locator("#login-form")).toHaveCount(0);
  expect(backendRequests).toEqual([]);
});

test("login and signup expose privacy information while preserving the signup draft", async ({ page }) => {
  await page.route("https://*.supabase.co/**", route => route.abort());
  await page.goto("/?view=account");
  const panel = page.locator(".auth-panel");
  await expect(page.getByRole("contentinfo").getByRole("link", { name: title, exact: true })).toHaveAttribute("href", href);
  await expect(panel.getByRole("link", { name: title, exact: true })).toHaveAttribute("href", href);

  await panel.getByRole("button", { name: "계정 만들기", exact: true }).click();
  const form = panel.locator("#signup-form");
  const notice = form.locator(".signup-privacy-notice");
  await expect(notice).toBeVisible();
  const email = form.getByLabel("이메일", { exact: true });
  await email.fill("privacy-draft@example.invalid");

  const [policy] = await Promise.all([
    page.context().waitForEvent("page"),
    notice.getByRole("link", { name: title }).click(),
  ]);
  await expect(policy.getByRole("heading", { name: title, exact: true, level: 1 })).toBeVisible();
  await policy.close();
  await expect(email).toHaveValue("privacy-draft@example.invalid");
});
