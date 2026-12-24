import { expect, test, type Locator, type Page } from "@playwright/test";
import { backToToday, openTodayHistory } from "./today-menu.fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../../src/staff-workflow-dot-plans-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const day = "2026-12-23", at = day + "T03:00:00Z";
const id = (n: number) => "98000000-0000-4000-8000-" + String(920 + n).padStart(12, "0");
const gridMarks = ".shared-duty-calendar-grid .duty-today-mark";
const todayMarks = ".today-columns .today-entry .duty-today-mark";
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", {name, exact: true});

async function openPair(calendar: Page) {
  const context = calendar.context();
  await calendar.setViewportSize({width: 1440, height: 960});
  await calendar.clock.setFixedTime(new Date(at));
  const band = {...seedCase(false), title: "합성 공동 강의실 준비", dueOn: day};
  const dot = {...band, id: id(1), dutyId: id(1), title: "합성 기자재 점검"};
  const plan: WorkflowDotPlan = {
    id: id(2), caseId: id(3), dutyId: id(3), caseTitle: "합성 체험학습", stepKey: seedStep.key,
    stepTitle: seedStep.title, dotKey: "check", dotTitle: "합성 교재 수량 회신",
    occurrenceOn: null, startOn: "2026-12-22", dueOn: day,
    requesterId: ids.operator, requesterName: managerName, assigneeId: ids.staff, assigneeName: staffName,
    note: "수량 대조", response: "수량 확인", done: false, ownCompletion: false, completedAt: null,
    canManage: false, canWork: true, revision: 1, metadata: emptyDutyMetadata, leadTeam: null,
    budgetBadge: "", color: "#485ba3", files: [], sharedFiles: [],
  };
  const overrides = new Map<string, Partial<SharedDuty>>([band, dot].map(task => [task.id, {
    calendar: {...defaultSharedDutyCalendar, importance: task === band ? "high" : "low"},
    visibility: task === band ? "team" : "private", revision: 1, assignedByMe: true, assignmentRole: "primary",
  }]));
  const writes: string[] = [];
  let savedAt = 0, readOffset = 0;
  const reads: string[] = [];
  // Ordinary tasks have no workflow. Both windows use the same in-memory RPC data.
  await calendar.route("**/rest/v1/rpc/portal_staff_workflow_list_v1", route => route.fulfill({json: {cases: []}}));
  const {commands} = await scenario(calendar, "staff", [band, dot], {
    browserContext: context, calendarOverrides: overrides,
    dotPlanRpc: async (route, rpc) => {
      const params = route.request().postDataJSON();
      if (rpc.endsWith("command_v1")) {
        const cmd = params.p_command;
        expect(cmd).toMatchObject({op: "setDone", id: plan.id, expectedRevision: plan.revision, done: !plan.done});
        plan.done = plan.ownCompletion = cmd.done;
        plan.completedAt = cmd.done ? at : null;
        plan.revision++;
        writes.push("setDone:" + cmd.done);
        readOffset = reads.length;
        savedAt = Date.now();
        return route.fulfill({json: {id: plan.id}});
      }
      const match = (!params.p_plan_id || params.p_plan_id === plan.id) && (!params.p_case_id || params.p_case_id === plan.caseId);
      return route.fulfill({json: {rows: match ? [plan] : []}});
    },
  });
  await context.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
    const {p_command: cmd, p_expected_actor_id} = route.request().postDataJSON();
    expect(p_expected_actor_id).toBe(ids.staff);
    const task = overrides.get(cmd.id)!;
    if (task.completedAt) expect(cmd).toMatchObject({
      op: "reopen", childIndex: null, expectedCompletedAt: at, expectedRevision: task.revision,
    });
    else expect(cmd.op).toBe("complete");
    const done = cmd.op === "complete";
    overrides.set(cmd.id, {...task, revision: task.revision! + 1, completedAt: done ? at : null,
      completedByName: done ? staffName : null});
    writes.push(cmd.op);
    readOffset = reads.length;
    savedAt = Date.now();
    return route.fulfill({json: {id: cmd.id, revision: task.revision! + 1}});
  });
  const opened = context.waitForEvent("page");
  await calendar.getByRole("link", {name: "오늘의 업무", exact: true}).click();
  const widget = await opened;
  await widget.setViewportSize({width: 390, height: 840});
  const summary = calendar.locator(".calendar-due-today");
  await expect(summary.locator("h4")).toHaveText("오늘 마감 3건");
  await expect(calendar.locator(gridMarks)).toHaveCount(3);
  await expect(widget.locator(todayMarks)).toHaveCount(3);
  const loads: string[] = [];
  for (const tab of [calendar, widget]) tab.on("load", () => loads.push(tab.url()));
  context.on("request", request => {
    const method = request.url().split("/rpc/portal_staff_")[1];
    if (method && !method.endsWith("command_v1")) reads.push(method);
  });

  async function check(target: Locator, title: string, remaining: number, done: boolean) {
    const index = writes.length;
    reads.length = 0;
    const started = Date.now();
    await target.click();
    if (!done && target.page() === widget) await backToToday(widget);
    const elapsed = async (page: Page, selector: string) => {
      await page.waitForFunction(({selector, remaining}) => document.querySelectorAll(selector).length === remaining,
        {selector, remaining}, {polling: 25, timeout: 8000});
      return Date.now();
    };
    const [gridAt, todayAt] = await Promise.all([elapsed(calendar, gridMarks), elapsed(widget, todayMarks)]);
    expect(writes).toHaveLength(index + 1);
    await expect(summary.locator("button")).toHaveCount(remaining);
    if (remaining) await expect(summary.locator("h4")).toHaveText("오늘 마감 " + remaining + "건");
    else await expect(summary).toHaveCount(0);
    await expect(summary.locator("button").filter({hasText: title})).toHaveCount(done ? 0 : 1);
    await expect(widget.locator(".today-columns .today-entry").filter({hasText: title})
      .locator(".duty-today-mark")).toHaveCount(done ? 0 : 1);
    const grid = calendar.locator(".shared-duty-calendar-grid");
    const row = title === band.title ? grid.locator(".shared-duty-calendar-segment").filter({hasText: title}) :
      grid.locator('[data-calendar-cell="' + day + '"] [data-calendar-header-dot="' + (title === dot.title ? dot.id : plan.id) + '"]');
    await expect(row.locator(".duty-today-mark")).toHaveCount(done ? 0 : 1);
    await expect(row.locator(".shared-calendar-done-mark")).toHaveCount(done ? 1 : 0);
    expect(loads).toEqual([]);
    expect(commands).toEqual([]);
    console.log("deadline-sync", JSON.stringify({op: writes[index], remaining, clickMs: Math.max(gridAt, todayAt) - started,
      calendarMs: gridAt - savedAt, todayMs: todayAt - savedAt, reads: reads.length,
      lists: reads.filter(name => name === "duty_list_v1").length,
      plans: reads.filter(name => name === "workflow_dot_plans_v1").length}));
    await expect(widget.locator(".today-due-count")).toHaveText(
      remaining ? ["오늘 마감 " + remaining + "건"] : []);
    // A tab coming back into focus can revalidate before the click is accepted.
    // Measure the save separately from that independent foreground refresh.
    const afterSave = reads.slice(readOffset);
    expect(afterSave.filter(name => name === "duty_list_v1")).toHaveLength(2);
    const planReads = afterSave.filter(name => name === "workflow_dot_plans_v1").length;
    if (title === plan.dotTitle) expect(planReads).toBeLessThanOrEqual(3);
    else expect(planReads).toBe(0);
  }
  async function undo(lane: "내 업무" | "공유 업무" | "협조", title: string, remaining: number) {
    const history = await openTodayHistory(widget, lane);
    await check(button(history, title + " 완료 취소"), title, remaining, false);
  }
  return {widget, band, dot, plan, check, undo, writes};
}

test("오늘의 업무와 달력에서 띠·일반 점을 각각 완료하고 복구하면 두 창의 마감 수와 느낌표가 일치한다", async ({page}) => {
  const {widget, band, dot, check, undo, writes} = await openPair(page);
  await check(button(widget, dot.title + " 완료"), dot.title, 2, true);
  await page.bringToFront();
  await button(page.locator(".shared-duty-calendar-agenda"), "업무 메뉴 · " + band.title).click();
  await button(page.getByRole("group", {name: "업무 작업 선택", exact: true}), "완료").click();
  await check(button(page.getByRole("dialog", {name: "업무 완료"}), "완료 저장"), band.title, 1, true);
  await widget.bringToFront();
  await undo("공유 업무", band.title, 2);
  await undo("내 업무", dot.title, 3);
  expect(writes).toEqual(["complete", "complete", "reopen", "reopen"]);
});

test("달력에서 협조 전구 완료·취소가 열린 오늘의 업무에 반영되고 반대 방향도 동일하다", async ({page}) => {
  const {widget, plan, check, undo, writes} = await openPair(page);
  await page.bringToFront();
  await button(page.locator(".calendar-due-today"), "협조 점 업무 열기 · " + plan.dotTitle).click();
  const detail = page.getByRole("dialog", {name: "점 업무 상세", exact: true});
  await check(button(detail, "해당 업무 완료"), plan.dotTitle, 2, true);
  await check(button(detail, "완료 취소"), plan.dotTitle, 3, false);
  await button(detail, "닫기").click();
  await widget.bringToFront();
  await check(button(widget, plan.dotTitle + " 협조 완료"), plan.dotTitle, 2, true);
  await undo("협조", plan.dotTitle, 3);
  expect(writes).toEqual(["setDone:true", "setDone:false", "setDone:true", "setDone:false"]);
});

test("저장 충돌 시 양쪽의 원본과 마감 표시가 유지되고 마지막 완료·취소는 0건 경계를 넘나든다", async ({page}) => {
  const {widget, band, dot, plan, check, undo, writes} = await openPair(page);
  const signal = "hwasun:calendar-changed:" + ids.project + ":" + ids.staff;
  const revision = () => page.evaluate(key => localStorage.getItem(key), signal);
  const before = await revision();
  const summary = page.locator(".calendar-due-today");
  const counts = widget.locator(".today-due-count");
  const finish = button(widget, dot.title + " 완료");
  // Force an explicit write rejection before the shared fixture can change any rows.
  await widget.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
    expect(route.request().postDataJSON().p_command).toMatchObject({op: "complete", id: dot.id});
    return route.fulfill({status: 409, json: {code: "40001", message: "staff_duty_revision_conflict"}});
  }, {times: 1});
  await finish.click();
  await expect(widget.locator(".today-warning").first()).toBeVisible();
  await expect(finish).toBeEnabled();
  await expect(widget.locator(".today-celebration")).toHaveCount(0);
  await expect(widget.locator(todayMarks)).toHaveCount(3);
  await expect(counts).toHaveText("오늘 마감 3건");
  await expect(page.locator(gridMarks)).toHaveCount(3);
  await expect(summary.locator("h4")).toHaveText("오늘 마감 3건");
  await expect(summary).toContainText(dot.title);
  await expect(page.locator('[data-calendar-header-dot="' + dot.id + '"] .shared-calendar-done-mark')).toHaveCount(0);
  expect(await revision()).toBe(before);
  expect(writes).toEqual([]);

  await check(finish, dot.title, 2, true);
  await check(button(widget, band.title + " 업무 완료"), band.title, 1, true);
  await check(button(widget, plan.dotTitle + " 협조 완료"), plan.dotTitle, 0, true);
  await expect(counts).toHaveCount(0);
  await undo("협조", plan.dotTitle, 1);
  expect(writes).toEqual(["complete", "complete", "setDone:true", "setDone:false"]);
});

test("저장소 쓰기가 차단돼도 열린 점 업무 상세와 두 창이 함께 갱신된다", async ({page}) => {
  const {widget, plan, check, undo} = await openPair(page);
  await button(page.locator(".calendar-due-today"), "협조 점 업무 열기 · " + plan.dotTitle).click();
  const detail = page.getByRole("dialog", {name: "점 업무 상세", exact: true});
  await expect(button(detail, "해당 업무 완료")).toBeEnabled();
  await widget.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("hwasun:calendar-changed:")) throw new DOMException("blocked", "SecurityError");
      return set.call(this, key, value);
    };
  });
  await check(button(widget, plan.dotTitle + " 협조 완료"), plan.dotTitle, 2, true);
  await expect(button(detail, "완료 취소")).toBeEnabled();
  await undo("협조", plan.dotTitle, 3);
  await expect(button(detail, "해당 업무 완료")).toBeEnabled();
});

test("다른 창의 조회가 느려도 계속 처리할 수 있고 대기 중인 변경은 한 번만 다시 읽는다", async ({page}) => {
  const {widget, band, dot, writes} = await openPair(page);
  const counts = widget.locator(".today-due-count");
  let release!: () => void, reads = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", async route => {
    if (++reads === 1) await gate;
    await route.fallback();
  });
  try {
    await button(widget, dot.title + " 완료").click();
    await expect(counts).toHaveText("오늘 마감 2건");
    await expect.poll(() => reads).toBe(1);
    await button(widget, band.title + " 업무 완료").click();
    await expect(counts).toHaveText("오늘 마감 1건");
    const history = await openTodayHistory(widget, "공유 업무");
    await button(history, band.title + " 완료 취소").click();
    await backToToday(widget);
    await expect(counts).toHaveText("오늘 마감 2건");
    expect(reads).toBe(1);
  } finally { release(); }
  await expect.poll(() => reads).toBe(2);
  const summary = page.locator(".calendar-due-today");
  await expect(summary.locator("h4")).toHaveText("오늘 마감 2건");
  await expect(summary).toContainText(band.title);
  await expect(summary).not.toContainText(dot.title);
  await expect(page.locator(gridMarks)).toHaveCount(2);
  expect(writes).toEqual(["complete","complete","reopen"]);
});
