import { expect, test } from "@playwright/test";

test("leave form prepares mixed full/half days and prints the original fields without claiming submission", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?view=people-leave");
  const workspace = page.locator("#leave-workspace");
  await expect(workspace.locator("h1")).toHaveText("연차·복무");
  await workspace.locator('[data-leave-action="new"]').click();
  const form = workspace.locator("#leave-request-form");
  await form.locator('[name="affiliation"]').fill("검증용 소속");
  await form.locator('[name="jobTitle"]').fill("검증용 직위");
  await form.locator('[name="displayName"]').fill("검증용 직원");
  await form.locator('[name="hiredOn"]').fill("2024-04-01");
  await form.locator('[name="start"]').fill("2026-12-07");
  await form.locator('[name="end"]').fill("2026-12-08");
  await form.locator('[name="startTime"]').fill("09:00");
  await form.locator('[name="endTime"]').fill("13:00");
  await form.locator('[name="reason"]').fill('개인 사유 <img src=x onerror="window.bad=true">');
  await form.locator('[name="contact"]').fill("010-0000-0000");
  await workspace.locator('[data-leave-action="generate"]').click();
  await expect(workspace.locator("[data-allocation]")).toHaveCount(2);
  await workspace.locator("[data-allocation]").nth(1).selectOption("2");
  await expect(workspace.locator("#leave-live-units")).toContainText("1.5");
  await expect(form.locator('[name="reason"]')).toHaveValue(/개인 사유/);
  await expect(workspace).toContainText(/미제출|제출되지/);
  await expect(form.locator('button[type="submit"]')).toBeDisabled();

  await page.screenshot({ path: testInfo.outputPath(`leave-${testInfo.project.name}.png`), fullPage: true });
  const popupPromise = page.waitForEvent("popup");
  await workspace.locator('[data-leave-action="print-draft"]').click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  await expect(popup.locator("h1")).toHaveText("연차 사용 신청서");
  await expect(popup.locator("body")).toContainText("검증용 직원");
  await expect(popup.locator("body")).toContainText("1.5일");
  await expect(popup.locator("body")).toContainText("긴급 연락처");
  await expect(popup.locator("body")).toContainText("12월");
  await expect(popup.locator("img")).toHaveCount(0);
  await expect(popup.locator('[aria-label="교육원장 결재란"]')).toBeEmpty();
  await popup.close();
  expect(errors).toEqual([]);
});

test("reference calculator honors tenure tiers and does not claim an unverified grant", async ({ page }) => {
  await page.goto("/?view=people-leave");
  const workspace = page.locator("#leave-workspace");
  await workspace.getByRole("tab", { name: "기관 규칙" }).click();
  const form = workspace.locator("#leave-reference-form");
  await form.locator('[name="hiredOn"]').fill("2026-01-31");
  await form.locator('[name="referenceOn"]').fill("2026-02-28");
  await form.locator('[name="confirmedMonths"]').fill("1");
  await form.locator('button[type="submit"]').click();
  await expect(workspace.locator(".leave-reference-result")).toContainText("1일");
  await expect(workspace).toContainText("계산값은 확정 부여가 아닙니다");
  await expect(workspace).toContainText("14일 전");
  await expect(workspace).toContainText("6년 이상");
  await expect(workspace).toContainText("21일");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("cancelling navigation keeps the unsaved memory form intact", async ({ page }) => {
  await page.goto("/?view=people-leave");
  await page.locator('#leave-workspace [data-leave-action="new"]').click();
  const reason = page.locator('#leave-request-form [name="reason"]');
  await reason.fill("보존할 검증용 초안");
  page.once("dialog", dialog => dialog.dismiss());
  await page.locator('.account-nav [data-go="내 계정"]').click();
  await expect(page).toHaveURL(/view=people-leave/);
  await expect(reason).toHaveValue("보존할 검증용 초안");
});
