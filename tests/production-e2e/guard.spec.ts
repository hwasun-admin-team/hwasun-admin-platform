import { test, expect } from "@playwright/test";
test("production rejects missing DB config even when demo mode is requested", async ({
  page,
}) => {
  await page.goto("/?mode=demo");
  await expect(page.locator(".demo-banner")).toContainText("개발 DB 모드");
  await expect(page.getByRole("status")).toContainText("publishable 키");
  await expect(page.getByLabel("현재 사용자")).toBeDisabled();
  await expect(page.getByLabel("체험 이름")).toHaveCount(0);
  await page.getByRole("button", { name: "작업 보드", exact: true }).click();
  await expect(page.locator(".work")).toHaveCount(0);
  await page.getByRole("button", { name: "샘플 검토", exact: true }).click();
  await page.locator("#lesson-summary").click();
  await page
    .getByLabel("의견", { exact: true })
    .fill("공개 빌드에서 차단할 가상 입력");
  await page.getByRole("button", { name: "의견 등록", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("저장 불가");
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-portal-demo-v1")),
  ).toBeNull();
});
