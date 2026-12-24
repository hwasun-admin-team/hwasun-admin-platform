import { expect, test } from "@playwright/test";
import { backToToday, openTodaySection } from "./today-menu.fixture";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { managerName, openCalendarRecord, scenario, seedCase, seedStep, staffName, type Case } from "./staff-workflow-fixture";

const today = "2026-12-16";
const yesterday = "2026-12-15";
const personalCompletedAt = today + "T00:30:00Z";
const id = (n: number) => "98000000-0000-4000-8000-00000000087" + n;
const joint: Partial<SharedDuty> = {
  visibility: "private", assigneeName: managerName, assignmentRole: "coassignee",
  coAssignees: [{ id: ids.staff, name: staffName }],
};

for (const width of [1149, 320]) {
  test("선택일은 내 담당 완료를 표시하고 받은 업무는 완료와 기한 경과를 제외한다 · " + width, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 909 });
    await page.clock.setFixedTime(new Date(today + "T03:00:00Z"));
    const row = (n: number, title: string, dueOn = today) => ({
      ...seedCase(false), id: id(n), dutyId: id(n), title, dueOn, assigneeId: ids.operator, assigneeName: managerName,
    });
    const band = row(1, "합성 급식 명단 확인");
    const dot = row(2, "합성 결제 확인");
    const full = row(3, "합성 교재 수령");
    const pending = { ...row(4, "합성 출석 확인"), assigneeId: ids.staff, assigneeName: staffName };
    const past = row(5, "지난 합성 견적 정리", yesterday);
    const late = row(6, "미처리 합성 견적 확인", yesterday);
    const overrides = new Map<string, Partial<SharedDuty>>([
      [band.id, { ...joint, personalCompletedAt, calendar: { ...defaultSharedDutyCalendar, importance: "high" } }],
      [dot.id, { ...joint, personalCompletedAt, calendar: { ...defaultSharedDutyCalendar, importance: "low" } }],
      [full.id, { ...joint, completedAt: today + "T01:00:00Z", completedByName: managerName }],
      [pending.id, { visibility: "private" }],
      [past.id, { ...joint, personalCompletedAt }],
      [late.id, joint],
    ]);
    const { commands } = await scenario(page, "staff", [band, dot, full, pending, past, late], { calendarOverrides: overrides });
    const grid = page.locator(".shared-duty-calendar-grid");
    const agenda = page.locator(".shared-duty-calendar-agenda");
    const bandRow = grid.locator(".shared-duty-calendar-segment").filter({ hasText: band.title });
    const dotRow = grid.locator('[data-calendar-header-dot="' + dot.id + '"]');
    const agendaRow = (key: string) => agenda.locator('[data-agenda-task="' + key + '"]');
    for (const mode of ["월간", "주간"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      await expect(bandRow).toHaveAttribute("data-personal-completed", "true");
      await expect(bandRow).not.toHaveAttribute("data-deadline", "true");
      await expect(bandRow).toHaveCSS("background-color", "rgb(237, 237, 237)");
      await expect(bandRow.locator(".shared-duty-calendar-preview-title")).toHaveCSS("text-decoration-line", "line-through");
      await expect(bandRow.locator("button")).toHaveAccessibleDescription(/내 담당 완료/);
      await expect(dotRow).toHaveAccessibleDescription(/내 담당 완료/);
      await expect(dotRow.locator(".shared-calendar-completion-check")).toBeVisible();
      await expect(agenda).toContainText("진행 1건 · 완료 1건 · 내 담당 완료 2건");
      await expect(agendaRow(band.id).locator(".shared-duty-completed")).toHaveText("내 담당 완료");
      await expect(agendaRow(full.id).locator(".shared-duty-completed")).toHaveText("완료");
      await expect(agenda.locator("[data-completed] .shared-agenda-deadline")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }

    const card = page.locator(".calendar-shared-summary");
    if (width < 720) await card.getByRole("button", { name: /^공유 업무/ }).click();
    const sharedItem = (title: string) => card.locator("li").filter({ hasText: title });
    await expect(sharedItem(band.title)).toContainText("공동 담당");
    await expect(sharedItem(band.title)).toContainText("내 담당 완료");
    await expect(sharedItem(full.title)).toHaveCount(0);
    const received = card.getByRole("button", { name: /받은 업무/ });
    await expect(received).toHaveAccessibleName("받은 업무 0");
    await received.click();
    await expect(card.locator(".calendar-shared-count")).toHaveText("0건");
    for (const task of [band, dot, full, past, late]) await expect(sharedItem(task.title)).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("personal-completion-" + width + ".png") });
    if (width === 1149) {
      const rail = page.locator(".shared-calendar-overdue-list");
      await expect(rail.getByRole("button", { name: late.title, exact: true })).toBeVisible();
      await expect(rail.getByRole("button", { name: past.title, exact: true })).toHaveCount(0);
    }
    const filter = agenda.getByRole("button", { name: "미완료만 보기" });
    await filter.click();
    await expect(agenda.locator(".shared-duty-calendar-task-trigger")).toHaveText([pending.title]);
    await expect(grid.locator("[data-personal-completed]")).toHaveCount(0);
    await expect(sharedItem(past.title)).toHaveCount(0);
    await expect(sharedItem(late.title)).toHaveCount(0);
    await filter.click();
    await expect(bandRow).toBeVisible();
    const menu = page.getByRole("group", { name: "업무 작업 선택", exact: true });
    for (const item of [band, pending]) {
      await agenda.getByRole("button", { name: "업무 메뉴 · " + item.title, exact: true }).click();
      await expect(menu.getByRole("button", { name: "완료", exact: true })).toBeEnabled({ enabled: item === pending });
      await menu.getByRole("button", { name: "업무 작업 선택 닫기" }).click();
    }
    overrides.set(band.id, { ...overrides.get(band.id), personalCompletedAt: null });
    await page.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect(agenda).toContainText("진행 2건 · 완료 1건 · 내 담당 완료 1건");
    await expect(bandRow).not.toHaveAttribute("data-completed", "true");
    await expect(agendaRow(band.id).locator(".shared-agenda-deadline")).toBeVisible();
    await expect(received).toHaveAccessibleName("받은 업무 1");
    await expect(sharedItem(band.title)).toBeVisible();
    expect(commands).toHaveLength(0);
  });
}

test("공동 담당자가 타임라인의 점을 완료·취소하면 새로고침 없이 내 달력과 열린 오늘의 업무가 함께 갱신된다", async ({ page, context }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  await page.clock.setFixedTime(new Date(today + "T03:00:00Z"));
  const dot = { key: "transfer", title: "합성 이체 내역 대조", done: false, important: false };
  const task: Case = {
    ...seedCase(false), title: "합성 급식비 정산", dueOn: today,
    assigneeId: ids.operator, assigneeName: managerName, assignmentRole: "coassignee", coAssignees: joint.coAssignees,
    steps: [{ ...seedStep, status: "active", subtasks: [dot] }],
  };
  const overrides = new Map<string, Partial<SharedDuty>>([[task.id, { ...joint, personalCompletedAt: null }]]);
  const { commands } = await scenario(page, "staff", [task], { browserContext: context, calendarOverrides: overrides });
  const writes: boolean[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({ p_case_id: task.id, p_expected_actor_id: ids.staff });
    return route.fulfill({ json: { case: task, canManage: false, canEdit: false, history: [], workCompletedAt: null } });
  });
  await page.route("**/rest/v1/rpc/portal_staff_workflow_command_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.staff,
      p_command: { op: "setDotDone", id: task.id, expectedRevision: task.revision,
        stepKey: seedStep.key, dotKey: dot.key, done: !dot.done } });
    dot.done = body.p_command.done;
    writes.push(dot.done);
    task.revision++;
    task.steps[0].status = dot.done ? "done" : "active";
    task.steps[0].dotAutoCompleted = dot.done;
    overrides.set(task.id, { ...joint, personalCompletedAt: dot.done ? personalCompletedAt : null });
    return route.fulfill({ json: { id: task.id, revision: task.revision } });
  });
  const popup = context.waitForEvent("page");
  await page.getByRole("link", { name: "오늘의 업무", exact: true }).click();
  const widget = await popup;
  await widget.setViewportSize({ width: 320, height: 760 });
  const pending = widget.locator(".today-together .today-name");
  await expect(pending).toHaveText(task.title);
  await page.bringToFront();

  const calendar = page.locator(".shared-duty-calendar-agenda");
  const band = page.locator(".shared-duty-calendar-segment").filter({ hasText: task.title });
  const key = "hwasun:calendar-changed:" + ids.project + ":" + ids.staff;
  const stored = () => page.evaluate(key => localStorage.getItem(key), key);
  const initial = await stored();
  await expect(calendar).toContainText("진행 1건 · 완료 0건");
  const drawer = await openCalendarRecord(page, task.title);
  const stage = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
  const complete = stage.getByRole("button", { name: "점 업무 완료 · " + dot.title, exact: true });
  const undo = stage.getByRole("button", { name: "점 업무 완료 취소 · " + dot.title, exact: true });
  await complete.click();
  await expect(undo).toBeEnabled();
  await expect(calendar).toContainText("진행 0건 · 완료 0건 · 내 담당 완료 1건");
  await expect(band).toHaveAttribute("data-personal-completed", "true");
  await expect.poll(stored).not.toBe(initial);
  const saved = await stored();
  expect(saved).toMatch(/^[a-f0-9-]{36}$/i);
  await expect(pending).toHaveCount(0);
  await openTodaySection(widget, "완료 내역");
  await expect(widget.locator(".today-finished")).toContainText("내 담당 완료");
  await page.bringToFront();
  await undo.click();
  await expect(complete).toBeEnabled();
  await expect(calendar).toContainText("진행 1건 · 완료 0건");
  await expect(band).not.toHaveAttribute("data-completed", "true");
  await expect.poll(stored).not.toBe(saved);
  await expect(widget.locator(".today-finished .today-name")).toHaveCount(0);
  await expect(widget.getByRole("button", {name: "오늘 0건", exact: true})).toBeVisible();
  await backToToday(widget);
  await expect(pending).toHaveText(task.title);
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(calendar.locator(".shared-agenda-deadline")).toBeVisible();
  expect(writes).toEqual([true, false]);
  expect(commands).toHaveLength(0);
});
