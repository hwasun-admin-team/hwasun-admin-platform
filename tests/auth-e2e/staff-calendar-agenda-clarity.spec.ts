import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { expandCalendarStage, openCalendarRecord, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

for (const width of [1149, 320]) {
  test("선택일의 띠·점 업무와 진행 단계 표시 " + width, async ({page}, info) => {
    await page.setViewportSize({ width, height: 909 });
    const today = seoulToday();
    const band = seedCase(false);
    band.title = "방학 중 교육 운영 계획 검토";
    band.dueOn = dutyDateAdd(today, 2);
    band.steps = [
      { ...seedStep, title: "준비", key: "prepare", status: "done" },
      { ...seedStep, title: "운영 일정과 참여자별 지원 사항 검토", status: "active", subtasks: [
        { key: "review", title: "의견 취합 및 일정 확정", done: true, important: false },
        { key: "check", title: "참여자가 이용할 수 있는 교육 시설과 이동 동선 재확인", done: false, important: true },
      ] },
      { ...seedStep, title: "결과", key: "result" },
    ];
    const dot = { ...seedCase(false), id: "98000000-0000-4000-8000-000000000083",
      dutyId: "98000000-0000-4000-8000-000000000083", title: "학사 일정표 확인", dueOn: today };
    await page.route("**/rest/v1/rpc/portal_staff_duty_memo_read_v1", route =>
      route.fulfill({json: { stickers: [], memos: [] }}));
    await page.route("**/rest/v1/rpc/portal_staff_duty_defaults_get_v1", route =>
      route.fulfill({json: { role: "education", boardRoleId: "educator", overrides: [] }}));
    await page.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1", route => route.fulfill({json: { board: null }}));
    await scenario(page, "staff", [band, dot], {
      browserContext: page.context(),
      calendarOverrides: new Map<string, Partial<SharedDuty>>([
        [band.dutyId, {assignedByMe: true, calendar: { startOn: today, importance: "high", color: null, recurring: false }}],
        [dot.dutyId, {assignedByMe: true, visibility: "private", calendar: { startOn: today, importance: "low", color: null, recurring: false }}],
      ]),
    });
    const agenda = page.locator(".shared-duty-calendar-agenda");
    await expect(agenda).toContainText("진행 2건 · 완료 0건");
    await expect(agenda.locator(".calendar-day-totals [data-cal-tone=done]")).toHaveText("완료 0건");
    await expect(agenda.locator(".shared-agenda-shape[data-kind=bar]")).toHaveText("띠 업무");
    await expect(agenda.locator(".shared-agenda-shape[data-kind=dot]")).toHaveText("점 업무");
    await expect(agenda.locator(".shared-agenda-deadline[data-cal-tone=action]")).toHaveText("오늘 마감");
    await expect(agenda.getByRole("button", { name: "업무 상세 보기 · " + dot.title })).toBeVisible();
    const toolbar = page.locator(".shared-duty-calendar-toolbar");
    await toolbar.scrollIntoViewIfNeeded();
    await page.screenshot({path: info.outputPath("calendar.png")});
    await agenda.screenshot({path: info.outputPath("agenda.png")});
    const drawer = await openCalendarRecord(page, band.title);
    const stage = await expandCalendarStage(drawer, seedStep.key);
    const status = stage.getByRole("button", {name: /단계 상태/});
    await expect(status).toHaveAttribute("data-cal-tone", "info");
    await status.press("Enter");
    await expect(stage.getByRole("button", {name: "진행 상태 변경"})).toBeVisible();
    await status.press("Escape");
    await expect(status).toBeFocused();
    await page.screenshot({path: info.outputPath("band.png")});
    for (const target of [toolbar, agenda, drawer, stage]) {
      expect(await target.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    await drawer.press("Escape");
    await expect(drawer).toBeHidden();
    const dotDrawer = await openCalendarRecord(page, dot.title);
    await expect(dotDrawer.getByRole("button", { name: "업무 상태 · 진행 중" })).toBeVisible();
    await expect(dotDrawer.locator(".duty-detail-dates [data-cal-tone=action]")).toHaveText("오늘 마감");
    await page.screenshot({path: info.outputPath("dot.png")});
    expect(await dotDrawer.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  });
}
