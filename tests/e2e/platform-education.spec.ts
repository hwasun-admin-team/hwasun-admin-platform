import { expect, test, type Page } from "@playwright/test";
import { goTo } from "../ui-navigation";

// Synthetic planning data stays in the isolated test browser. No real teacher,
// learner, document, payment, or remote database is used by these checks.
const teacher = "검증 전용 강사";
const course = "검증 전용 <과목>";

test("new academic navigation opens the existing local planning controllers", async ({ page }) => {
  await page.goto("/?view=education-calendar");
  await expect(page.getByRole("heading", { name: "시간표", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator("#timetable-edit")).toBeVisible();
  await expect(page.locator(".timetable-save")).toContainText("이 브라우저에 학기별로 저장");
  await expect(page.locator(".admin-screen[data-admin-screen=EDU-01]")).toHaveCount(0);

  await goTo(page, "교육과정");
  await expect(page).toHaveURL(/view=curriculum$/);
  await expect(page.getByRole("heading", { name: "교육과정", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator(".curriculum-storage")).toContainText("이 브라우저에 저장");
  await expect(page.locator(".curriculum-empty")).toBeVisible();
  await expect(page.locator(".admin-screen[data-admin-screen=EDU-03]")).toHaveCount(0);

  await goTo(page, "시간표");
  await expect(page).toHaveURL(/view=timetable$/);
  await expect(page.locator("#timetable-edit")).toBeVisible();
});

async function openTerm(page: Page, semester: number) {
  const form = page.locator("#timetable-semester");
  await form.locator('[name="year"]').fill("2030");
  await form.locator('[name="semester"]').selectOption(String(semester));
  await form.getByRole("button", { name: "학기 열기", exact: true }).click();
  await expect(page.locator("#timetable-edit h2")).toHaveText(`2030학년도 ${semester}학기`);
  await page.locator("#timetable-day").selectOption("0");
}

test("curriculum starts empty and restores only the user's browser-local teacher and course", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", request => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) writes.push(request.url());
  });
  await page.goto("/?view=curriculum");
  await expect(page.locator(".curriculum-storage")).toContainText("이 브라우저에 저장");
  await expect(page.locator(".curriculum-empty")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("hwasun-curriculum-v1"))).toBeNull();

  await page.locator('#curriculum-instructor-form [name="instructorName"]').fill(teacher);
  await page.locator("#curriculum-instructor-form").getByRole("button", { name: "강사 등록", exact: true }).click();
  await expect(page.locator("#curriculum-notice")).toContainText("강사를 등록했습니다");
  const form = page.locator("#curriculum-course-form");
  await form.locator('[name="name"]').fill(course);
  await expect(form.locator('[name="instructorId"] option:checked')).toContainText(teacher);
  await form.getByRole("button", { name: "과목 등록 저장", exact: true }).click();
  await expect(page.locator("#curriculum-notice")).toContainText("이 브라우저에 저장했습니다");
  await expect(page.locator(".curriculum-table tbody tr")).toHaveCount(1);
  await expect(page.locator(".curriculum-table")).toContainText(course);
  await expect(page.locator(".curriculum-table")).toContainText(teacher);
  await expect(page.locator(".curriculum-table img, .curriculum-table script")).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("hwasun-curriculum-v1")!));
  expect(saved.instructors).toHaveLength(1);
  expect(saved.courses).toHaveLength(1);
  expect(saved.courses[0].instructorId).toBe(saved.instructors[0].id);

  await page.reload();
  await expect(page.locator(".curriculum-table")).toContainText(course);
  await expect(page.locator(".curriculum-storage")).toContainText("이 브라우저에 저장");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("hwasun-curriculum-v1")!))).toEqual(saved);
  expect(writes).toEqual([]);
});

test("timetable keeps term drafts and rejects overwriting a newer browser-tab save", async ({ page, context }, testInfo) => {
  await page.goto("/?view=timetable");
  if (testInfo.project.name === "mobile") {
    await expect(page.locator("#timetable-day")).not.toHaveValue("");
    const visibleInput = page.locator('.timetable td:not([hidden]) input').first();
    expect(await visibleInput.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
  } else await expect(page.locator("#timetable-day")).toHaveValue("");

  await openTerm(page, 1);
  const subject = page.locator('[name="subject-0-0-0"]');
  await subject.fill("검증 1학기 초안");
  await openTerm(page, 2);
  await subject.fill("검증 2학기 초안");
  await openTerm(page, 1);
  await expect(subject).toHaveValue("검증 1학기 초안");
  await page.getByRole("button", { name: "시간표 저장", exact: true }).click();
  await expect(page.locator("#timetable-status")).toContainText("이 브라우저에 저장했습니다");
  await expect(page.locator(".timetable-save")).toContainText("이 브라우저에 학기별로 저장");

  const other = await context.newPage();
  await other.goto("/?view=timetable");
  await openTerm(other, 1);
  await expect(other.locator('[name="subject-0-0-0"]')).toHaveValue("검증 1학기 초안");
  await subject.fill("검증 오래된 탭의 미저장 입력");
  await other.locator('[name="subject-0-0-0"]').fill("검증 다른 탭의 최신 저장본");
  await other.getByRole("button", { name: "시간표 저장", exact: true }).click();
  await expect(other.locator("#timetable-status")).toContainText("이 브라우저에 저장했습니다");
  await page.getByRole("button", { name: "시간표 저장", exact: true }).click();
  await expect(page.locator("#timetable-status")).toContainText("다른 탭에서");
  await expect(subject).toHaveValue("검증 오래된 탭의 미저장 입력");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("hwasun-timetable-v1-2030-1")!).lessons["0-0-0"].subject)).toBe("검증 다른 탭의 최신 저장본");
  await openTerm(page, 2);
  await expect(subject).toHaveValue("검증 2학기 초안");
  await other.close();
});

test("the A4 payment template keeps both forms on one page and hides platform navigation", async ({ page }) => {
  await page.addInitScript(({ teacher, course }) => {
    localStorage.setItem("hwasun-curriculum-v1", JSON.stringify({
      schemaVersion: 1,
      instructors: [{ id: "test-teacher", name: teacher }],
      courses: [{
        id: "test-course", year: 2030, semester: 1, name: course,
        instructorId: "test-teacher", category: "external", weekday: 0,
        start: "10:00", end: "11:30", room: "검증용 강의실",
        sessionCount: 20, plannedHours: "", firstDate: "", lastDate: "", paymentEvery: 10,
      }],
    }));
  }, { teacher, course });
  await page.goto("/?view=curriculum");
  const term = page.locator("#curriculum-term");
  await term.locator('[name="year"]').fill("2030");
  await term.locator('[name="semester"]').selectOption("1");
  await term.getByRole("button", { name: "학기 열기", exact: true }).click();
  await page.getByRole("button", { name: "A4 서식 보기", exact: true }).click();
  await page.locator("#payment-range").selectOption("1");
  await expect(page.locator(".payment-identification")).toContainText("2차 · 11~20강");
  await expect(page.locator(".payment-preview-controls")).toContainText("실제 출강·금액·비공개 강사정보 연결 전");
  await page.evaluate(() => { window.print = () => {}; });
  await page.locator("#payment-layout-print").click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".payment-statement h2")).toBeVisible();
  await expect(page.locator(".lecture-confirmation h2")).toBeVisible();
  await expect(page.locator(".payment-preview-controls")).toBeHidden();
  const nonPaper = page.locator("#app > :not(.workspace-shell), .workspace-shell > :not(.workspace-surface)");
  for (const element of await nonPaper.all()) await expect(element).toBeHidden();
  const paper = page.locator(".payment-a4");
  const dimensions = await paper.evaluate(element => ({
    width: element.getBoundingClientRect().width,
    height: element.getBoundingClientRect().height,
    contentHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  expect(dimensions.width).toBeCloseTo(190 * 96 / 25.4, 0);
  expect(dimensions.height).toBeCloseTo(276 * 96 / 25.4, 0);
  expect(dimensions.contentHeight).toBeLessThanOrEqual(dimensions.clientHeight + 2);
  const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const pdf = bytes.toString("latin1");
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  const media = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf);
  expect(media).not.toBeNull();
  expect(Number(media![1])).toBeCloseTo(595, -1);
  expect(Number(media![2])).toBeCloseTo(842, -1);
});
