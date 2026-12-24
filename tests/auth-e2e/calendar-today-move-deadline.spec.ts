import { expect, test, type Page } from "@playwright/test";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { openCalendarRecord, scenario, seedCase } from "./staff-workflow-fixture";

const today = "2026-12-15", tomorrow = "2026-12-16", startOn = "2026-12-14";

test("공유 띠 마감일을 바꾸면 두 창의 당일 표시와 건수가 다른 업무를 건드리지 않고 함께 바뀐다", async ({page, context}) => {
  await page.setViewportSize({width: 1440, height: 960});
  await page.clock.install({time: new Date(today + "T12:00:00+09:00")});
  const moved = {...seedCase(false), title: "합성 급식 정산서 검토", dueOn: today};
  const id = "98000000-0000-4000-8000-000000001007";
  const kept = {...moved, id, dutyId: id, title: "합성 강의실 예약 확인"};
  const overrides = new Map<string, Partial<SharedDuty>>();
  for (const task of [moved, kept]) overrides.set(task.id, {
    visibility: "team", revision: 1,
    calendar: {...defaultSharedDutyCalendar, startOn, importance: "high", bandScope: "education"},
  });
  const {commands} = await scenario(page, "staff", [moved, kept], {browserContext: context, calendarOverrides: overrides});
  const dates: string[] = [];
  let savedAt = 0;
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
    const body = route.request().postDataJSON();
    const dueOn = [tomorrow, today][dates.length];
    expect(dueOn).toBeTruthy();
    expect(body).toMatchObject({p_project_id: ids.project, p_expected_actor_id: ids.staff, p_command: {
      op: "setSchedule", id: moved.id, childIndex: null, expectedRevision: dates.length + 1,
      schedule: {startOn, dueOn, recurring: false},
    }});
    dates.push(dueOn);
    moved.dueOn = dueOn;
    overrides.set(moved.id, {...overrides.get(moved.id), revision: dates.length + 1});
    savedAt = Date.now();
    await route.fulfill({json: {id: moved.id, revision: dates.length + 1}});
  });
  const popup = context.waitForEvent("page");
  await page.getByRole("link", {name: "오늘의 업무", exact: true}).click();
  const widget = await popup;
  const rows = widget.locator(".today-columns .today-entry");
  const badge = (title: string) => rows.filter({hasText: title}).locator(".duty-due-badge");
  const band = (title: string) => page.locator(".shared-duty-calendar-grid .shared-duty-calendar-preview").filter({hasText: title});
  const summary = page.locator(".calendar-due-today");
  async function calendarCheck(due: boolean) {
    await expect(summary.locator("h4")).toHaveText("오늘 마감 " + (due ? 2 : 1) + "건");
    await expect(summary.locator("button").filter({hasText: moved.title})).toHaveCount(due ? 1 : 0);
    await expect(summary.locator("button").filter({hasText: kept.title})).toHaveCount(1);
    await expect(band(moved.title)).toHaveAccessibleDescription(due ? /오늘 마감/ : /D-1/);
    await expect(band(moved.title).locator(".duty-today-mark")).toHaveCount(due ? 1 : 0);
    await expect(band(kept.title).locator(".duty-today-mark")).toHaveCount(1);
  }
  async function todayCheck(due: boolean) {
    await expect(badge(moved.title)).toHaveText(due ? "오늘 마감" : "D-1");
    await expect(badge(moved.title).locator(".duty-today-mark")).toHaveCount(due ? 1 : 0);
    await expect(badge(kept.title)).toHaveText("오늘 마감");
    await expect(widget.locator(".today-due-count")).toHaveText("오늘 마감 " + (due ? 2 : 1) + "건");
  }
  await Promise.all([calendarCheck(true), todayCheck(true)]);
  await page.bringToFront();
  const drawer = await openCalendarRecord(page, moved.title);
  const edit = drawer.getByRole("button", {name: "일정 설정", exact: true});
  const save = drawer.getByRole("button", {name: "일정 저장", exact: true});
  const loads: string[] = [];
  const reads = new Map<string, number>();
  function monitor(view: Page, label: string) {
    view.on("load", () => loads.push(label));
    view.on("request", req => {
      const rpc = new URL(req.url()).pathname.split("/rest/v1/rpc/portal_staff_")[1];
      if (!rpc || req.method() !== "POST") return;
      const key = label + "/" + rpc;
      reads.set(key, (reads.get(key) ?? 0) + 1);
    });
  }
  monitor(page, "calendar");
  monitor(widget, "today");
  for (const dueOn of [tomorrow, today]) {
    await edit.click();
    const end = drawer.getByLabel("마감일", {exact: true});
    await expect(end).toHaveValue(moved.dueOn);
    await end.fill(dueOn);
    await expect(drawer.getByLabel("시작일", {exact: true})).toHaveValue(startOn);
    reads.clear();
    savedAt = 0;
    await save.click();
    const [calendarMs, todayMs] = await Promise.all([
      calendarCheck(dueOn === today).then(() => Date.now() - savedAt),
      todayCheck(dueOn === today).then(() => Date.now() - savedAt),
    ]);
    await expect(edit).toBeEnabled();
    // Observe trailing debounced signals as well as the first visible update.
    await page.waitForTimeout(500);
    expect(savedAt).toBeGreaterThan(0);
    console.log("deadline-sync", JSON.stringify({dueOn, calendarMs, todayMs, rpc: Object.fromEntries(reads)}));
    expect(reads.get("calendar/duty_command_v1")).toBe(1);
    for (const side of ["calendar", "today"]) {
      expect(reads.get(side + "/duty_list_v1")).toBe(1);
      expect(reads.has(side + "/workflow_dot_plans_v1")).toBe(false);
      expect(reads.has(side + "/workflow_help_v1")).toBe(false);
    }
  }
  expect(loads).toEqual([]);
  expect(dates).toEqual([tomorrow, today]);
  expect(commands).toEqual([]);
});
