import { expect, type Page } from "@playwright/test";
import { openLegacyWorkroom } from "./ui-navigation";

/** Missing configuration blocks cloud files; local real-file editing never seeds a demo. */
export async function checkEducationSharedWithoutConfig(page: Page): Promise<void> {
  const outbound: string[] = [];
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => {
    outbound.push(route.request().url());
    return route.abort("failed");
  });
  await page.addInitScript(() => localStorage.setItem("hwasun-education-dev-v1", "FAKE_PRACTICE_DO_NOT_IMPORT"));
  for (const route of ["education-journal", "education-shared"]) {
    await page.goto(`/?view=${route}&mode=demo`);
    const heading = route === "education-journal" ? "교육일지" : "교육일지 작업실";
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await openLegacyWorkroom(page);
    await expect(page.getByRole("heading", { name: "교육일지 작업실", exact: true })).toBeVisible();
    await expect(page.locator("#notice")).toContainText("publishable 키");
    await expect(page.locator("#document-list")).toContainText("등록된 문서가 없습니다");
    await expect(page.locator("#document-canvas")).toBeEmpty();
    await expect(page.locator("#document-save")).toBeDisabled();
    await expect(page.locator("#document-refresh")).toBeDisabled();
    await expect(page.locator("#document-upload")).toBeEnabled();
    await expect(page.locator("[data-shared-document],#identity,#education-role,#education-journal-form")).toHaveCount(0);
  }
  expect(await page.evaluate(() => localStorage.getItem("hwasun-education-dev-v1"))).toBe("FAKE_PRACTICE_DO_NOT_IMPORT");
  expect(await page.evaluate(() => localStorage.getItem("hwasun-portal-demo-v1"))).toBeNull();
  expect(outbound).toEqual([]);
}
