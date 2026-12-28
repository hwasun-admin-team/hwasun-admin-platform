import { test, expect, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { educationOrigin } from "./education-shared-fixture";
import { goTo } from "../ui-navigation";

const rpc = educationOrigin + "/rest/v1/rpc/portal_journal_";
const dates = ["2025-03-07", "2025-04-04", "2025-05-02", "2025-06-06"];
const courses = [
  [ids.program, "문화예술", "그림으로 만나는 우리 동네", "11:30", [10, 12, 11], ["approved", "submitted", "reviewed"]],
  [ids.otherProgram, "기초문해", "생활 속 한글", "11:00", [9, 4], ["returned", "approved", "draft"]],
  ["94000000-0000-4000-8000-000000000003", "시민참여", "함께 만드는 마을 소식지", "11:00", [5, 7], ["approved", "submitted"]],
] as const;

async function visit(page: Page, overview = false) {
  const api = await rolePageRouteService(overview ? "deputy" : "education").attach(page);
  const source = api.operations.programs.find(p => p.id === ids.program)!;
  const actorId = overview ? ids.staff : ids.operator;
  const base = { projectId: ids.project, actorId };
  const programs = courses.map(([id, category, title, endTime, attendance]) => ({
    id, instructorId: ids.instructor, instructorName: "합성 강사", assignmentRevision: 1, revision: 1, canWrite: !overview,
    data: { ...source.data, title, category, academicYear: 2025, semester: 1, weekday: 5,
      notes: "", scheduleMode: "specific_dates", sessionDates: dates, startTime: "10:00", endTime },
    ...(!overview && { attendanceByDate: Object.fromEntries(attendance.map((n, i) => [dates[i], n])) }),
  }));
  const journals = courses.flatMap(([programId, , , , , states]) => states.map((status, i) => ({
    programId, session: i + 1, instructorId: ids.instructor, status, sessionDate: dates[i],
    submittedAt: status === "draft" ? null : dates[i] + "T03:30:00Z",
    ...(!overview && { revision: 1, topic: "개별 주제", content: "개별 본문", reason: "개별 사유", photos: [null, null],
      updatedAt: dates[i] + "T03:30:00Z", canReview: true, canApprove: true }),
  })));
  const reads: string[] = [];
  await page.route(rpc + "snapshot", route => {
    reads.push("snapshot");
    return route.fulfill({ json: { ...base, programs, journals, canManage: true, canReview: true, canApprove: true,
      instructors: [{ id: ids.instructor, name: "합성 강사", linked: true }] } });
  });
  await page.route(rpc + "overview", route => {
    reads.push("overview");
    return route.fulfill({ json: { ...base, programs, journals, overviewOnly: true, canManage: false, canReview: false,
      instructors: [{ id: ids.instructor, name: "합성 강사" }] } });
  });
  await page.route(rpc + "notifications", route => route.fulfill({ json: { ...base, items: [] } }));
  await loginAccessActor(page, overview ? "staff" : "operator");
  await goTo(page, "교육일지 작업실");
  await page.locator('[data-mode="report"]').press("Enter");
  await expect(page.locator(".journal-report")).toBeVisible();
  return reads;
}

test("교육 통계에서 집계 기준을 바꾸고 탭 이동 후 작성한 의견을 보존해 A4 보고서로 인쇄한다", async ({ page }, info) => {
  await visit(page);
  const panel = page.locator(".journal-report");
  const filter = (key: string) => panel.locator(`[data-jr-filter="${key}"]`);
  await expect(panel.locator(".jr-metrics")).toContainText("6회");
  await expect(panel.locator(".jr-metrics")).toContainText("7시간 30분");
  await expect(panel.locator(".jr-metrics")).toContainText("49명");
  await expect(panel.locator(".jr-progress")).toContainText("50.0%");
  await expect(panel.locator(".jr-ring circle")).toHaveCount(3);
  await expect(panel).not.toContainText("개별 본문");
  await page.screenshot({ path: info.outputPath("journal-report.png"), fullPage: true });
  await filter("term").selectOption("2025년 1학기");
  await filter("month").selectOption("2025-04");
  await filter("area").selectOption("문화예술");
  await filter("measure").selectOption("minutes");
  await filter("group").selectOption("course");
  await expect(panel.locator(".jr-detail")).toContainText("그림으로 만나는 우리 동네");
  await expect(panel.locator(".jr-detail")).not.toContainText("생활 속 한글");
  await expect(panel.locator(".jr-ring-layout")).toContainText("90분");
  await filter("basis").selectOption("approved");
  await expect(panel.locator(".jr-metrics strong").first()).toHaveText("0회");
  const title = "1학기 교육 프로그램 운영 보고서";
  const note = "분야별 제출 추이를 확인했습니다.\n다음 학기에 <그림 교실> 시간을 검토합니다.";
  await panel.locator("[data-jr-title]").fill(title);
  await panel.locator("[data-jr-note]").fill(note);
  await page.locator('[data-mode="status"]').click();
  await page.locator('[data-mode="report"]').click();
  await expect(filter("area")).toHaveValue("문화예술");
  await expect(panel.locator("[data-jr-note]")).toHaveValue(note);
  await panel.locator("[data-jr-clear]").click();
  await expect(panel.locator("[data-jr-title]")).toHaveValue(title);
  await expect(filter("area")).toHaveValue("");
  await page.evaluate(() => {
    window.print = () => { document.body.dataset.jrRequested = "true"; };
  });
  await panel.locator("[data-jr-print]").last().click();
  await expect(page.locator("body")).toHaveAttribute("data-jr-requested", "true");
  await page.emulateMedia({ media: "print" });
  const printed = page.locator("body > .jr-printout");
  await expect(printed).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(printed.locator("h1")).toHaveText(title);
  await expect(printed.locator(".jr-comments p")).toHaveText(note);
  await expect(printed).not.toContainText(/개별 본문|개별 사유|합성 강사/);
  const pdf = await PDFDocument.load(await page.pdf({
    path: info.outputPath("journal-report.pdf"), preferCSSPageSize: true, printBackground: true,
  }));
  expect(pdf.getPageCount()).toBe(1);
  const { width, height } = pdf.getPage(0).getSize();
  expect(Math.abs(width - 595.28)).toBeLessThan(2);
  expect(Math.abs(height - 841.89)).toBeLessThan(2);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(printed).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 760 });
  await filter("group").selectOption("course");
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(panel.locator("[data-jr-note]")).toHaveValue(note);
  await page.screenshot({ path: info.outputPath("journal-report-320.png"), fullPage: true });
});

test("조회 전용 통계는 제출현황 요약만 사용하고 출석·원문·편집 기능을 노출하지 않는다", async ({ page }) => {
  const reads = await visit(page, true);
  await expect(page.locator(".jr-progress")).toContainText("50.0%");
  await expect(page.locator(".jr-metrics")).toContainText("7시간 30분");
  await expect(page.locator(".journal-report")).not.toContainText(/출석 연인원|개별 주제|개별 사유/);
  await expect(page.locator('[data-mode="edit"],[data-mode="instructors"],[data-assign-manager]')).toHaveCount(0);
  expect(reads).toContain("overview");
  expect(reads).not.toContain("snapshot");
});
