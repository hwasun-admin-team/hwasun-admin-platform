import { expect, type Page } from "@playwright/test";

/** The missing-config guard must render the new route without creating a client or fallback. */
export async function checkEducationSharedWithoutConfig(page: Page): Promise<void> {
  const outbound: string[] = [];
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => {
    outbound.push(route.request().url());
    return route.abort("failed");
  });
  await page.addInitScript(() => localStorage.setItem("hwasun-education-dev-v1", "FAKE_PRACTICE_DO_NOT_IMPORT"));
  await page.goto("/?view=education-shared&mode=demo");
  await expect(page.getByRole("heading", { name: "공동 교육일지 DEV", exact: true })).toBeVisible();
  await expect(page.locator(".education-shared-workspace")).toContainText("publishable 키");
  await expect(page.locator(".education-shared-editor")).toHaveCount(0);
  await expect(page.locator("#identity,#education-role")).toHaveCount(0);
  await expect(page.locator('[data-shared-education-action="create"],[data-shared-education-action="save"]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("hwasun-education-dev-v1"))).toBe("FAKE_PRACTICE_DO_NOT_IMPORT");
  expect(await page.evaluate(() => localStorage.getItem("hwasun-portal-demo-v1"))).toBeNull();
  expect(outbound).toEqual([]);
}
