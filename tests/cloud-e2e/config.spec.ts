import { test, expect } from "@playwright/test";
test("DB configuration missing: fail closed without copying browser demo data", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText("publishable 키");
  await expect(page.locator(".demo-banner")).toContainText(
    "연결/로그인 확인 필요",
  );
  await page.getByRole("button", { name: "작업 보드", exact: true }).click();
  await expect(page.locator(".work")).toHaveCount(0);
  await expect(page.getByLabel("현재 사용자")).toBeDisabled();
  await page.getByRole("button", { name: "샘플 검토", exact: true }).click();
  await page.locator("#lesson-summary").click();
  await page
    .getByLabel("의견", { exact: true })
    .fill("DB에 저장되면 안 되는 가상 입력");
  await page.getByRole("button", { name: "의견 등록", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("저장 불가");
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-portal-demo-v1")),
  ).toBeNull();
});
