import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const id = (n: number) => "98000000-0000-4000-8000-00000000084" + n;

for (const width of [1149, 320]) {
  test("월간·주간에 완료된 공유 띠와 점을 보존하고 협조 완료 취소 시 원래 표시를 복구한다 · " + width, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 909 });
    const today = seoulToday();
    const row = (n: number, title: string, done: boolean) =>
      ({ ...seedCase(done), id: id(n), dutyId: id(n), title, dueOn: today });
    const band = row(1, "공유 강의실 설비 점검", true);
    const dot = row(2, "개별 자료 정리", true);
    const pending = row(3, "남은 장비 확인", false);
    const request = {
      id: id(4), caseId: pending.id, dutyId: pending.id, caseTitle: pending.title, stepKey: seedStep.key,
      stepTitle: seedStep.title, dotKey: "supplies", dotTitle: "합성 교구 수량 회신", occurrenceOn: null,
      startOn: today, dueOn: today, requesterId: ids.operator, requesterName: "합성 요청자", assigneeId: ids.staff,
      assigneeName: staffName, note: "수량을 확인해 주세요.", response: "수량 확인", done: true, revision: 2,
      canManage: false, canWork: true, metadata: emptyDutyMetadata, color: null, files: [], sharedFiles: [],
    };
    const writes: boolean[] = [];
    const { commands } = await scenario(page, "staff", [band, dot, pending], {
      calendarOverrides: new Map<string, Partial<SharedDuty>>([
        [band.id, { visibility: "team", calendar: { ...defaultSharedDutyCalendar, importance: "high" } }],
        [dot.id, { visibility: "private", calendar: { ...defaultSharedDutyCalendar, importance: "low" } }],
        [pending.id, { visibility: "private" }],
      ]),
      dotPlanRpc: async (route, rpc) => {
        const params = route.request().postDataJSON();
        if (rpc.endsWith("command_v1")) {
          expect(params.p_command).toMatchObject({ op: "setDone", id: request.id });
          writes.push(params.p_command.done);
          request.done = params.p_command.done;
          request.revision++;
          return route.fulfill({ json: { id: request.id } });
        }
        const matches = (!params.p_plan_id || params.p_plan_id === request.id) &&
          (!params.p_case_id || params.p_case_id === request.caseId);
        return route.fulfill({ json: { rows: matches ? [request] : [] } });
      },
    });
    const grid = page.locator(".shared-duty-calendar-grid");
    const agenda = page.locator(".shared-duty-calendar-agenda");
    const bandRow = grid.locator(".shared-duty-calendar-segment").filter({ hasText: band.title });
    const dotRow = grid.locator('[data-calendar-header-dot="' + dot.id + '"]');
    const bulb = grid.locator('[data-calendar-header-dot="' + request.id + '"]');
    const completed = ".shared-calendar-done-mark";
    for (const mode of ["월간", "주간"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      await expect(bandRow).toHaveAttribute("data-completed", "true");
      await expect(bandRow).not.toHaveAttribute("data-deadline", "true");
      await expect(bandRow).toHaveCSS("background-color", "rgb(237, 237, 237)");
      await expect(bandRow.locator(completed)).toBeVisible();
      await expect(bandRow.locator(".shared-duty-calendar-preview-title")).toHaveCSS("text-decoration-line", "line-through");
      await expect(dotRow.locator("svg.shared-duty-calendar-dot.shared-calendar-done-mark .shared-calendar-completion-check")).toBeVisible();
      await expect(bulb.locator("svg.shared-calendar-dot-bulb.shared-calendar-done-mark .shared-calendar-completion-check")).toBeVisible();
      await expect(bulb.locator(".shared-duty-calendar-dot")).toHaveCount(0);
      await expect(bandRow.locator("button")).toHaveAccessibleDescription(/완료/);
      await expect(dotRow.locator(completed)).toBeVisible();
      await expect(dotRow).toHaveAccessibleDescription(/완료/);
      await expect(bulb.locator(completed)).toBeVisible();
      await expect(bulb).toHaveAccessibleDescription(/협조 완료/);
      await expect(agenda).toContainText("진행 1건 · 완료 2건");
      await expect(agenda).toContainText("협조 완료 1건");
      await expect(agenda.locator('[data-completed] .shared-agenda-deadline')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath("completed-" + mode + "-" + width + ".png") });
    }
    const filter = agenda.getByRole("button", { name: "미완료만 보기" });
    await filter.click();
    await expect(agenda.locator(".shared-duty-calendar-task-trigger")).toHaveText([pending.title]);
    await expect(grid.locator(completed)).toHaveCount(0);
    await filter.click();
    await bandRow.locator("button").click();
    const detail = page.getByRole("dialog", { name: band.title, exact: true });
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: "닫기", exact: true }).click();
    await bulb.press("Enter");
    const cooperation = page.getByRole("dialog", { name: "점 업무 상세", exact: true });
    const direct = cooperation.locator(".workflow-dot-detail[data-received] .dot-finish");
    await direct.getByRole("button", { name: "완료 취소", exact: true }).click();
    await expect(direct.getByRole("button", { name: "해당 업무 완료", exact: true })).toBeEnabled();
    await cooperation.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(bulb.locator(".shared-calendar-dot-bulb")).toBeVisible();
    await expect(bulb.locator(completed)).toHaveCount(0);
    await expect(bulb.locator(".shared-calendar-completion-check")).toHaveCount(0);
    await expect(agenda).toContainText("협조 진행 1건");
    await expect(dotRow.locator(completed)).toBeVisible();
    expect(writes).toEqual([false]);
    expect(commands).toHaveLength(0);
  });
}
