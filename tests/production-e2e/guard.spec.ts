import { goTo } from "../ui-navigation";
import { test, expect } from "@playwright/test";
test("production rejects missing DB config even when demo mode is requested", async ({
  page,
}) => {
  const externalRequests: string[] = [];
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1")
      return route.continue();
    externalRequests.push(route.request().method());
    return route.abort();
  });
  await page.goto("/?mode=demo");
  await expect(page.locator(".demo-banner")).toContainText("개발 DB 모드");
  await expect(page.locator("#notice")).toContainText("publishable 키");
  await expect(page.getByLabel("현재 사용자")).toBeDisabled();
  await expect(page.getByLabel("체험 이름")).toHaveCount(0);
  await goTo(page, "작업 보드");
  await expect(page.locator(".work")).toHaveCount(0);
  await goTo(page, "샘플 검토");
  await page.locator("#lesson-summary").click();
  await expect(page.getByLabel("의견", { exact: true })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "의견 등록", exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".feedback-form")).toContainText(
    "참여 권한을 확인한 뒤",
  );
  expect(externalRequests).toEqual([]);
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-portal-demo-v1")),
  ).toBeNull();
});
