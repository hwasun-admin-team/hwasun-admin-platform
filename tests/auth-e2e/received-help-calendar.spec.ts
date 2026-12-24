import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { StageHelpRequest } from "../../src/staff-workflow-stage-help-api";
import { managerName, scenario, seedStep, staffName } from "./staff-workflow-fixture";

const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");
const today = "2026-12-16";
const yesterday = "2026-12-15";
const before = "2026-12-15T14:59:59Z";
const midnight = "2026-12-15T15:00:00Z";

function request(n: number, title: string, changes: Partial<StageHelpRequest> = {}): StageHelpRequest {
  return {
    id: id(n), caseId: id(100 + n), caseTitle: title, stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: null, dotTitle: null, senderId: ids.operator, senderName: managerName,
    recipientId: ids.staff, recipientName: staffName, state: "requested", note: "합성 자료 요청 내용 " + n,
    response: "", requestedAt: midnight, answeredAt: null, resolvedAt: null, resolverName: null,
    canAnswer: true, canResolve: false, canOpenCase: false, files: [], ...changes,
  };
}

async function setup(page: Page, width: number, rows: StageHelpRequest[], assigned?: StageHelpRequest) {
  await page.setViewportSize({ width, height: 909 });
  await page.clock.setFixedTime(new Date(today + "T03:00:00Z"));
  const plans = assigned ? [{
    id: id(90), caseId: assigned.caseId, dutyId: assigned.caseId, caseTitle: assigned.caseTitle,
    stepKey: assigned.stepKey, stepTitle: assigned.stepTitle, dotKey: assigned.dotKey, dotTitle: assigned.dotTitle,
    occurrenceOn: null, startOn: width === 320 ? null : today, dueOn: width === 320 ? null : today, requesterId: ids.operator, requesterName: managerName,
    assigneeId: ids.staff, assigneeName: staffName, done: false, revision: 1, canManage: false, canWork: true,
    metadata: emptyDutyMetadata, note: "별도 배정", response: "", files: [], sharedFiles: [],
  }] : [];
  // No parent duty is visible. The recipient may access the request itself.
  return scenario(page, "staff", [], {
    dotPlanRpc: route => route.fulfill({ json: { rows: plans } }),
    helpRpc: (route, rpc) => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.staff });
      if (rpc.endsWith("_count_v1")) return route.fulfill({ json: 0 });
      if (rpc.endsWith("_help_v1")) {
        expect(body.p_case_id).toBeNull();
        return route.fulfill({ json: rows.filter(row => !body.p_help_id || body.p_help_id === row.id) });
      }
      return route.fulfill({ json: [] });
    },
  });
}

async function expectDetail(page: Page, row: StageHelpRequest) {
  const dialog = page.getByRole("dialog", { name: "단계 자료 요청", exact: true });
  await expect(dialog).toContainText(row.note);
  await expect(page).toHaveURL(new RegExp("stageHelp=" + row.id));
  await expect(dialog.locator('a[href*="dutyCase="]')).toHaveCount(0);
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

for (const width of [1149, 320]) {
  test("독립 자료 요청은 요청일과 오늘, 확인한 날에 표시하고 배정과 별도로 연다 · " + width, async ({ page }, testInfo) => {
    const pending = request(1, "강의실 안전 점검", { requestedAt: before, material: "소화기 점검표",
      unread: true, alertAt: before, completions: [],
      dotKey: "check", dotTitle: "강의실 정리" });
    const waiting = request(2, "교구 반납", { state: "answered", response: "반납했습니다.", canAnswer: false,
      answeredAt: today + "T00:30:00Z", material: "장기대여품의반납현황과기자재수량을대조한기록부" });
    const closed = request(3, "출결 확인", { state: "resolved", requestedAt: "2026-12-14T02:00:00Z",
      answeredAt: before, resolvedAt: midnight, resolverName: managerName, response: "확인했습니다.", canAnswer: false });
    const sent = request(4, "내가 보낸 요청", { senderId: ids.staff, senderName: staffName, recipientId: ids.operator,
      recipientName: managerName, canAnswer: false });
    const old = { ...closed, id: id(5), caseTitle: "어제 끝난 요청", resolvedAt: before };
    const { commands } = await setup(page, width, [pending, waiting, closed, sent, old], pending);
    const grid = page.locator(".shared-duty-calendar-grid");
    const agenda = page.locator(".shared-duty-calendar-agenda");
    const cell = (date: string) => grid.locator('[data-calendar-cell="' + date + '"]');
    const help = (row: StageHelpRequest) => '[data-calendar-help="' + row.id + '"]';
    const entry = (row: StageHelpRequest) => agenda.locator('[data-agenda-help="' + row.id + '"]');
    const scope = page.getByRole("group", { name: "업무 범위", exact: true });
    for (const mode of ["월간", "주간"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      await expect(cell(today).locator("[data-calendar-help]")).toHaveCount(3);
      await expect(cell(today).locator(help(pending))).toHaveAccessibleDescription(/받은 협조.*답변 필요/);
      await expect(cell(yesterday).locator(help(pending))).toHaveCount(1);
      await expect(cell(yesterday).locator(help(old))).toHaveAttribute("data-completed", "true");
      await expect(cell("2026-12-14").locator(help(closed))).toHaveCount(1);
      await expect(cell(today).locator(help(closed) + " .shared-calendar-completion-check")).toHaveCount(1);
      const dotKey = id(90) + (width === 320 ? ":" + today : "");
      const dot = cell(today).locator('[data-calendar-header-dot="' + dotKey + '"]');
      await expect(dot).toHaveAccessibleName("업무 상세 보기 · 강의실 정리");
      await expect(dot.locator(".shared-calendar-dot-bulb")).toHaveCount(1);
      await expect(grid.locator(help(sent))).toHaveCount(0);
      await expect(agenda).toContainText("협조 진행 3건 · 협조 완료 1건");
      await expect(entry(pending)).toContainText("소화기 점검표");
      await expect(entry(pending)).toContainText("답변 필요");
      await expect(entry(pending)).toContainText("새 소식");
      await expect(entry(waiting)).toContainText("답변 보냄");
      await expect(entry(closed)).toContainText("확인 완료");
      await expect(entry(pending).locator(".shared-agenda-deadline, .shared-calendar-agenda-menu, .shared-agenda-edit")).toHaveCount(0);
      await expect(agenda).not.toContainText(old.caseTitle);
      await expect(agenda).not.toContainText(sent.caseTitle);
      await expect(page.locator(".shared-calendar-overdue-list").filter({ hasText: pending.caseTitle })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    await grid.screenshot({ path: testInfo.outputPath("received-help-grid-" + width + ".png") });
    await agenda.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("received-help-" + width + ".png") });
    for (const name of ["공유 업무", "전체 업무", "내 업무"]) {
      await scope.getByRole("button", { name, exact: true }).click();
      await expect(entry(pending)).toBeVisible();
      await expect(entry(sent)).toHaveCount(0);
    }
    const filter = agenda.getByRole("button", { name: "미완료만 보기" });
    await filter.click();
    await expect(entry(closed)).toHaveCount(0);
    await expect(entry(waiting)).toBeVisible();
    await expect(grid.locator(help(closed))).toHaveCount(0);
    await filter.click();
    await cell(today).locator(help(pending)).press("Enter");
    await expectDetail(page, pending);
    await entry(waiting).getByRole("button", { name: /협조 요청 상세 보기/ }).click();
    await expectDetail(page, waiting);
    const search = page.getByRole("region", { name: "캘린더 업무 검색" });
    await search.getByRole("searchbox").fill("소화기");
    await expect(search.locator("li")).toHaveCount(1);
    await search.getByRole("button", { name: /협조 요청 상세 보기/ }).click();
    await expectDetail(page, pending);
    expect(commands).toEqual([]);
  });
}

test("접힌 자료 요청도 전구 더보기에서 정확한 요청을 연다", async ({ page }) => {
  const rows = Array.from({ length: 6 }, (_, i) => request(i + 10, "교실 준비 자료 " + i));
  const { commands } = await setup(page, 1149, rows);
  const day = page.locator('[data-calendar-cell="' + today + '"]');
  await expect(day.locator("[data-calendar-help]")).toHaveCount(4);
  await day.locator("[data-calendar-overflow]").first().click();
  const hidden = page.locator("[data-calendar-overflow-item][data-overflow-hidden]").first();
  await expect(hidden).toContainText("받은 협조");
  const title = await hidden.locator("strong").innerText();
  await hidden.getByRole("button", { name: /협조 요청 상세 보기/ }).click();
  await expectDetail(page, rows.find(item => item.caseTitle === title)!);
  expect(commands).toEqual([]);
});
