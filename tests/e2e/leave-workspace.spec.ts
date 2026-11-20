import { expect, test, type Locator, type Page } from "@playwright/test";

// Only synthetic applicants and schedules. No institution documents or records
// are imported by these public, DB-free editor scenarios.
const rowSelector = "[data-row-index]";
const scheduleDate = "2030-04-08";
function row(workspace: Locator, index: number) { return workspace.locator(rowSelector).nth(index); }
async function setSegment(workspace: Locator, index: number, date: string, startTime: string, endTime: string) {
  const current = row(workspace, index);
  await current.locator('[data-row-field="date"]').fill(date);
  await current.locator('[data-row-field="preset"]').selectOption("custom");
  await current.locator('[data-row-field="startTime"]').fill(startTime);
  await current.locator('[data-row-field="endTime"]').fill(endTime);
}
async function openBlankForm(page: Page) {
  await page.goto("/?view=people-leave");
  const workspace = page.locator("#leave-workspace");
  await expect(workspace.locator("h1")).toHaveText("연차·복무");
  await workspace.locator('[data-leave-action="new"]').click();
  await workspace.locator("#leave-template").selectOption("detailed");
  const form = workspace.locator("#leave-request-form");
  await form.locator('[name="affiliation"]').fill("합성 검증 소속");
  await form.locator('[name="jobTitle"]').fill("합성 검증 직위");
  await form.locator('[name="displayName"]').fill("합성 검증 직원");
  await form.locator('[name="hiredOn"]').fill("2024-04-01");
  await form.locator('[name="reason"]').fill("합성 개인 사유");
  await form.locator('[name="contact"]').fill("synthetic-contact@example.invalid");
  if (!await workspace.locator(rowSelector).count()) {
    await workspace.locator("#leave-add-date").fill(scheduleDate);
    await workspace.locator('[data-leave-action="add-date"]').click();
  }
  await expect(workspace.locator(rowSelector)).toHaveCount(1);
  return workspace;
}

test("same-date hour segments total exactly and print three blank approval columns with escaped personal text", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const workspace = await openBlankForm(page);
  await workspace.locator('[name="reason"]').fill('합성 개인 사유 <img src=x onerror="window.bad=true">');
  await setSegment(workspace, 0, scheduleDate, "09:00", "10:00");
  await row(workspace, 0).locator('[data-row-action="duplicate"]').click();
  await setSegment(workspace, 1, scheduleDate, "15:00", "16:00");
  await expect(workspace.locator("#leave-live-hours")).toContainText("2");
  await expect(workspace.locator("#leave-live-units")).toContainText("0.25");

  await row(workspace, 1).locator('[data-row-action="duplicate"]').click();
  await setSegment(workspace, 2, scheduleDate, "10:00", "11:00");
  await expect(workspace.locator("#leave-live-hours")).toContainText("3");
  await expect(workspace.locator("#leave-live-units")).toContainText("0.375");
  await row(workspace, 2).locator('[data-row-action="remove"]').click();
  await expect(workspace.locator(rowSelector)).toHaveCount(2);
  await expect(workspace.locator("#leave-live-units")).toContainText("0.25");
  await expect(workspace).toContainText(/미제출|제출되지/);
  await expect(workspace.locator('#leave-request-form button[type="submit"]')).toBeDisabled();

  await page.screenshot({ path: testInfo.outputPath(`leave-hours-${testInfo.project.name}.png`), fullPage: true });
  const popupPromise = page.waitForEvent("popup");
  await workspace.locator('[data-leave-action="print-draft"]').click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  await expect(popup.locator("h1")).toHaveText("연차 사용 신청서");
  await expect(popup.locator(".approvals th")).toHaveText(["작성자", "부원장", "원장"]);
  await expect(popup.locator(".approvals td")).toHaveCount(3);
  for (let index = 0; index < 3; index++) await expect(popup.locator(".approvals td").nth(index)).toBeEmpty();
  await expect(popup.locator("body")).toContainText("합성 검증 직원");
  await expect(popup.locator("body")).toContainText("0.125일");
  await expect(popup.locator("body")).toContainText("0.25일");
  await expect(popup.locator("body")).toContainText("09:00");
  await expect(popup.locator("body")).toContainText("15:00");
  await expect(popup.locator("body")).toContainText("긴급 연락처");
  await expect(popup.locator("body")).toContainText('<img src=x onerror="window.bad=true">');
  await expect(popup.locator("[data-approval-stage]")).toHaveCount(0);
  await expect(popup.locator("img")).toHaveCount(0);
  expect(await popup.evaluate(() => (window as unknown as { bad?: boolean }).bad)).toBeUndefined();
  await popup.close();
  expect(errors).toEqual([]);
});

test("overlapping times block printing while the 13:00 half-day boundary permits an exact eight-hour day", async ({ page }) => {
  const workspace = await openBlankForm(page);
  await setSegment(workspace, 0, scheduleDate, "09:00", "10:00");
  await row(workspace, 0).locator('[data-row-action="duplicate"]').click();
  await setSegment(workspace, 1, scheduleDate, "09:00", "11:00");
  await workspace.locator('[data-leave-action="print-draft"]').click();
  await expect(workspace.locator("#leave-status")).toHaveAttribute("role", "alert");
  await expect(workspace.locator("#leave-status")).toContainText(/겹|중복/);
  await expect(workspace.locator('#leave-request-form button[type="submit"]')).toBeDisabled();
  expect(page.context().pages()).toHaveLength(1);

  await row(workspace, 0).locator('[data-row-field="preset"]').selectOption("morning");
  await row(workspace, 1).locator('[data-row-field="preset"]').selectOption("afternoon");
  await expect(row(workspace, 0).locator('[data-row-field="startTime"]')).toHaveValue("09:00");
  await expect(row(workspace, 0).locator('[data-row-field="endTime"]')).toHaveValue("13:00");
  await expect(row(workspace, 1).locator('[data-row-field="startTime"]')).toHaveValue("13:00");
  await expect(row(workspace, 1).locator('[data-row-field="endTime"]')).toHaveValue("17:00");
  await expect(workspace.locator("#leave-live-hours")).toContainText("8");
  await expect(workspace.locator("#leave-live-units")).toContainText("1");
  const popupPromise = page.waitForEvent("popup");
  await workspace.locator('[data-leave-action="print-draft"]').click();
  const popup = await popupPromise;
  await expect(popup.locator("body")).toContainText("1일");
  await popup.close();
});

test("adding a date and repeated range generation preserve edited hour segments", async ({ page }) => {
  const workspace = await openBlankForm(page);
  await setSegment(workspace, 0, scheduleDate, "09:00", "10:00");
  await workspace.locator("#leave-add-date").fill("2030-04-09");
  await workspace.locator('[data-leave-action="add-date"]').click();
  await expect(workspace.locator(rowSelector)).toHaveCount(2);
  await expect(row(workspace, 1).locator('[data-row-field="date"]')).toHaveValue("2030-04-09");
  await workspace.locator('input[name="start"]').fill(scheduleDate);
  await workspace.locator('input[name="end"]').fill("2030-04-10");
  await workspace.locator('[data-leave-action="generate"]').click();
  await expect(workspace.locator(rowSelector)).toHaveCount(3);
  await expect(row(workspace, 0).locator('[data-row-field="startTime"]')).toHaveValue("09:00");
  await expect(row(workspace, 0).locator('[data-row-field="endTime"]')).toHaveValue("10:00");
  const schedule = await workspace.locator(rowSelector).evaluateAll(rows => rows.map(current => Array.from(current.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-row-field]")).map(field => ({ field: field.dataset.rowField, value: field.value }))));
  await workspace.locator('[data-leave-action="generate"]').click();
  expect(await workspace.locator(rowSelector).evaluateAll(rows => rows.map(current => Array.from(current.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-row-field]")).map(field => ({ field: field.dataset.rowField, value: field.value }))))).toEqual(schedule);
  await expect(workspace.locator("#leave-live-hours")).toContainText("17");
  await expect(workspace.locator("#leave-live-units")).toContainText("2.125");
});

test("the first generated future range contains only the chosen dates without an implicit today charge", async ({ page }) => {
  await page.goto("/?view=people-leave");
  const workspace = page.locator("#leave-workspace");
  await workspace.locator('[data-leave-action="new"]').click();
  await workspace.locator("#leave-template").selectOption("detailed");
  await workspace.locator('input[name="start"]').fill(scheduleDate);
  await workspace.locator('input[name="end"]').fill("2030-04-09");
  await workspace.locator('[data-leave-action="generate"]').click();
  await expect(workspace.locator(rowSelector)).toHaveCount(2);
  expect(await workspace.locator('[data-row-field="date"]').evaluateAll(fields => fields.map(field => (field as HTMLInputElement).value))).toEqual([scheduleDate, "2030-04-09"]);
  await expect(workspace.locator("#leave-live-hours")).toContainText("16");
  await expect(workspace.locator("#leave-live-units")).toContainText("2");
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
  await reason.fill("보존할 합성 초안");
  page.once("dialog", dialog => dialog.dismiss());
  await page.locator('.account-nav [data-go="내 계정"]').click();
  await expect(page).toHaveURL(/view=people-leave/);
  await expect(reason).toHaveValue("보존할 합성 초안");
});

test("the default sheet starts with one day, adds an end date, and prints the selected hourly interval", async ({ page }) => {
  await page.goto("/?view=people-leave");
  const workspace = page.locator("#leave-workspace");
  const form = workspace.locator("[data-leave-sheet]");
  await expect(workspace.locator("#leave-template")).toHaveValue("pdf");
  await form.getByRole("checkbox", { name: "연차(1일)", exact: true }).uncheck();
  await form.getByRole("checkbox", { name: "시차(0.125일)", exact: true }).check();
  // Friday through Monday covers two working dates.
  await form.locator('[name="start"]').fill("2030-04-05");
  await expect(form.locator('[name="end"]')).toBeHidden();
  await expect(form.locator('[name="requestedDays"]')).toHaveValue("0.125");
  await form.getByRole("button", { name: "＋ 날짜 추가", exact: true }).click();
  await form.locator('[name="end"]').fill("2030-04-08");
  await expect(form.locator('[name="requestedDays"]')).toHaveValue("0.25");
  await form.locator('[name="sheetStartTime"]').selectOption("13:00");
  await form.locator('[name="sheetEndTime"]').selectOption("15:00");
  await form.locator('[name="reason"]').fill("합성 인쇄 확인");
  await expect(form.locator('[name="requestedDays"]')).toHaveValue("0.5");
  await expect(form.locator('[name="requestedDays"]')).toBeEditable();
  await expect(workspace.getByRole("button", { name: "결재 올리기" })).toBeDisabled();
  const opening = page.waitForEvent("popup");
  await workspace.getByRole("button", { name: "바로 인쇄" }).click();
  const popup = await opening;
  const sheet = popup.locator("[data-leave-sheet]");
  await expect(sheet).toContainText("0.5");
  await expect(sheet).toContainText("13:00 ~ 15:00");
  await expect(sheet).toContainText("합성 인쇄 확인");
  await expect(sheet).toContainText("☑ 반반차(0.25일)");
  await expect(sheet.locator(".leave-sheet-written")).not.toBeEmpty();
  await expect(sheet.locator("footer")).not.toContainText("신청인");
  await expect(sheet.locator("input,textarea,button")).toHaveCount(0);
  await popup.close();
});

test("mixed categories preserve editable totals, weekdays and printed borders", async ({ page }, testInfo) => {
  await page.context().addInitScript(() => { window.print = () => {}; });
  await page.goto("/?view=people-leave");
  const workspace = page.locator("#leave-workspace"), form = workspace.locator("[data-leave-sheet]");
  await expect(form.getByLabel("연차·복무 사유", { exact:true })).toHaveValue("개인사유");
  for (const label of ["반차(0.5일)","반반차(0.25일)","시차(0.125일)","병가(진단서 제출)","경조휴가","기타"]) await form.getByRole("checkbox", { name:label,exact:true }).check();
  await expect(form.locator('[name="sheetCategory"]:checked')).toHaveCount(7);
  for (const label of ["반차(0.5일)","반반차(0.25일)","시차(0.125일)","경조휴가","기타"]) await form.getByRole("checkbox", { name:label,exact:true }).uncheck();
  await form.locator('[name="start"]').fill("2026-12-07");
  await form.getByRole("button", { name:"＋ 날짜 추가",exact:true }).click();
  await form.locator('[name="end"]').fill("2026-12-08");
  await expect(form.locator('[data-sheet-weekday="start"]')).toHaveText("(월)");
  await expect(form.locator('[data-sheet-weekday="end"]')).toHaveText("(화)");
  await expect(form.getByLabel("신청일수", { exact:true })).toHaveValue("2");
  await form.getByLabel("신청일수", { exact:true }).fill("1.5");
  await form.getByLabel("2026-12-07 09:00 사용 구분", { exact:true }).selectOption("sick");
  await expect(form.locator('[data-sheet-month="2026-12"]')).toHaveText("0.75");
  await form.getByLabel("연차·복무 사유", { exact:true }).fill("합성 수정 사유");
  await expect(form.getByLabel("신청일수", { exact:true })).toHaveValue("1.5");
  await expect(form.getByLabel("작성일자", { exact:true })).toHaveAttribute("type","text");
  const opening = page.waitForEvent("popup");
  await workspace.getByRole("button", { name:"바로 인쇄",exact:true }).click();
  const popup = await opening;
  await expect(popup.locator("[data-leave-sheet]")).toContainText("☑ 연차(1일)");
  await expect(popup.locator("[data-leave-sheet]")).toContainText("☑ 병가(진단서 제출)");
  await expect(popup.locator("[data-leave-sheet]")).toContainText("2026. 12. 07.(월)　09:00 ~ 15:00　병가");
  await expect(popup.locator("[data-leave-sheet]")).toContainText("2026. 12. 08.(화)　09:00 ~ 15:00　연차");
  await expect(popup.locator(".leave-sheet-written")).not.toContainText(/[()]/);
  await popup.emulateMedia({ media:"print" });
  expect(await popup.locator(".leave-sheet-signoff td").first().evaluate(el => parseFloat(getComputedStyle(el).borderBottomWidth))).toBeGreaterThan(0);
  expect(await popup.locator(".leave-sheet-main tr").first().locator("td").last().evaluate(el => parseFloat(getComputedStyle(el).borderRightWidth))).toBeGreaterThan(0);
  if (testInfo.project.name === "desktop") await popup.pdf({ path:testInfo.outputPath("leave-mixed-print.pdf"),format:"A4",printBackground:true });
  await popup.close();
  await form.screenshot({ path:testInfo.outputPath("leave-mixed-form.png") });
});
