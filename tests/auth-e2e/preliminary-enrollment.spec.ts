import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

const url = "/?view=education-preliminary-enrollment";

async function verifyPdf(page: Page, info: TestInfo, all: boolean) {
  const download = page.waitForEvent("download", { timeout: 45000 });
  await page.getByRole("button", { name: all ? "일괄 전체출력" : "B4 인쇄용 PDF", exact: true }).click();
  const result = await download;
  expect(result.suggestedFilename()).toBe(all ? "2027-1-예비수강신청-전체-B4.pdf" : "2027-1-예비수강신청-B4.pdf");
  const path = info.outputPath(all ? "batch.pdf" : "individual.pdf");
  await result.saveAs(path);
  const pdf = await PDFDocument.load(await readFile(path));
  expect(pdf.getPageCount()).toBe(all ? 2 : 1);
  for (const sheet of pdf.getPages()) {
    expect(sheet.getWidth() * 25.4 / 72).toBeCloseTo(364, 1);
    expect(sheet.getHeight() * 25.4 / 72).toBeCloseTo(257, 1);
  }
}

for (const width of [1440, 320]) test.describe("예비수강신청 " + width, () => {
  test.use({ viewport: { width, height: width === 320 ? 690 : 960 }, hasTouch: width === 320, isMobile: width === 320 });
  test("교육생별 이력·희망순위를 구분하고 원장을 변경하지 않고 B4로 출력한다", async ({ page }, info) => {
    const service = rolePageRouteService("education");
    service.policies.set("education", ["dashboard-staff", "education-programs", "education-enrollments", "education-students", "education-calendar"]);
    const api = await service.attach(page);
    for (const [i, record] of api.operations.programs.entries()) {
      Object.assign(record.data, {
        title: i ? "합성 독서" : "합성 수학", category: "기초", instructorName: "가상 강사",
        academicYear: 2026, semester: 2, weekday: i + 1, room: "강의실 1", startTime: "10:00", endTime: "11:30",
        scheduleMode: "weekly", sessionDates: [],
      });
    }
    for (const row of [...api.operations.learners, ...api.people.people]) {
      if (row.id === ids.learner) row.data.name = "가상 하나";
      if (row.id === ids.otherLearner) row.data.name = "가상 두리";
    }
    await loginAccessActor(page, width === 320 ? "staff" : "operator");
    await goTo(page, "예비수강신청");
    await expect(page).toHaveURL(/view=education-preliminary-enrollment/);
    const picker = page.locator("#preliminary-learner");
    await expect(picker.locator("option")).toHaveCount(2);
    await expect(page.locator(".preliminary-sheet")).not.toContainText("SYNTHETIC_INACTIVE_LEARNER");
    await picker.selectOption(ids.learner);
    const previous = page.locator(".preliminary-history");
    await expect(previous.locator('[aria-label="합성 수학"]')).toBeVisible();
    await expect(previous.locator('[aria-label="합성 독서"]')).toHaveCount(0);
    const computer = page.getByLabel("컴퓨터 활용 희망순위", { exact: true });
    const music = page.getByLabel("음악교실 희망순위", { exact: true });
    await computer.selectOption("1");
    await music.selectOption("1");
    await expect(music).toHaveValue("");
    await expect(page.locator(".preliminary-rank-status")).toContainText("이미");
    await music.selectOption("8");
    await expect(page.locator(".preliminary-rank-status")).toHaveText("");
    await picker.selectOption(ids.otherLearner);
    await expect(previous.locator('[aria-label="합성 독서"]')).toBeVisible();
    await expect(computer).toHaveValue("");
    await music.selectOption("2");
    await picker.selectOption(ids.learner);
    await expect(computer).toHaveValue("1");
    await expect(music).toHaveValue("8");
    const sections = page.getByRole("navigation", { name: "교육운영 업무 구분" });
    await sections.getByRole("button", { name: "수업 운영" }).click();
    const planned = page.getByRole("link", { name: "예정 시간표" });
    await planned.focus();
    await page.keyboard.press("Enter");
    await expect(planned).toHaveAttribute("aria-current", "page");
    await expect(page.locator("[data-oe-timetable-program]")).toHaveCount(75);
    await expect(page.locator("#oe-print-timetable")).toHaveText("B4 인쇄");
    await page.locator("#oe-room").selectOption("강의실 2");
    await expect(page.locator("[data-oe-timetable-program]")).toHaveCount(25);
    await expect(page.locator("#operations-education")).not.toContainText("범위 밖");
    await expect(page.locator("#oe-print-timetable")).toHaveText("A4 인쇄");
    await expect(page.locator("#operations-education [data-oe-edit]")).toHaveCount(0);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#operations-education .oe-weekly-scroll")).toBeVisible();
    await page.emulateMedia({ media: "screen" });
    await page.getByRole("link", { name: "시간표", exact: true }).click();
    await expect(page).not.toHaveURL(/term=2027-1/);
    await page.goBack();
    await expect(planned).toHaveAttribute("aria-current", "page");
    await sections.getByRole("button", { name: "학기 준비" }).click();
    await expect(page).not.toHaveURL(/term=2027-1/);
    await page.getByRole("navigation", { name: "학기 준비 세부 탭" }).getByRole("button", { name: "예비수강신청" }).click();
    await expect(computer).toHaveValue("1");
    await expect(music).toHaveValue("8");
    await page.screenshot({ path: info.outputPath("enrollment.png"), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await verifyPdf(page, info, false);
    await expect(page.getByRole("link", { name: "B4 PDF 다운로드" })).toBeVisible();
    await music.selectOption("7");
    await expect(page.getByRole("link", { name: "B4 PDF 다운로드" })).toHaveCount(0);
    await music.selectOption("8");
    if (width === 1440) await verifyPdf(page, info, true);
    expect(api.calls.filter(c => c.kind === "operationsCommand" || c.kind === "peopleCommand")).toEqual([]);
  });
});

for (const actor of ["staff", "teacher"] as const) test(actor + " 권한이 부족할 때 예비수강신청 주소에서 교육생과 PDF를 노출하지 않는다", async ({ page }) => {
  const service = rolePageRouteService("education");
  await service.attach(page);
  await loginAccessActor(page, actor);
  await page.goto(url);
  await expect(page.locator("#role-page-access-gate")).toBeVisible();
  await expect(page.locator("#preliminary-learner, #preliminary-print, #preliminary-print-all")).toHaveCount(0);
  await expect(page.locator("#main")).not.toContainText("SYNTHETIC_ASSIGNED_LEARNER");
});
