import { goTo } from "../ui-navigation";
import { test, expect } from "@playwright/test";
test("production rejects missing DB config even when demo mode is requested", async ({
  page,
}) => {
  await page.goto("/?mode=demo");
  await expect(page.locator(".demo-banner")).toContainText("업무 화면 미리보기");
  await expect(page.locator(".demo-banner")).toContainText("계정 권한은 바뀌지 않습니다");
  await expect(page.locator("#notice")).toContainText("publishable 키");
  await expect(page.locator(".account-state")).toHaveText("방문자");
  await expect(page.getByLabel("체험 이름")).toHaveCount(0);
  await goTo(page, "작업 보드");
  await expect(page.locator(".work")).toHaveCount(0);
  await goTo(page, "샘플 검토");
  await page.locator("#lesson-summary").click();
  await expect(page.getByLabel("의견", { exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "의견 등록", exact: true })).toBeDisabled();
  // Even bypassing disabled controls cannot bypass the save boundary.
  await page.locator("#feedback-form").evaluate(form => {
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>("input,select,textarea,button").forEach(control => control.disabled = false);
    form.querySelector<HTMLTextAreaElement>("[name=description]")!.value = "가상 차단 검사";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await expect(page.locator("#notice")).toContainText("저장 불가");
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-portal-demo-v1")),
  ).toBeNull();
});
