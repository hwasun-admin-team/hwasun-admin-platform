import { expect, test, type Page } from "@playwright/test";
import { backToToday, openTodayHistory, openTodaySection } from "./today-menu.fixture";
import type { SharedDuty, SharedDutyCommand } from "../../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../../src/staff-workflow-dot-plans-api";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedStep, staffName } from "./staff-workflow-fixture";

const today = "2026-12-23", yesterday = "2026-12-22";
const latest = today + "T00:42:32Z", earlier = today + "T00:42:31Z";
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");

function duty(n: number, title: string, extra: Partial<SharedDuty> = {}): SharedDuty {
  return {
    id: id(n), title, revision: 7, assignedByMe: true, assignedByName: staffName,
    assignedAt: "2026-12-01T03:00:00Z", dueOn: today, structure: null,
    assignmentRole: "primary", assigneeId: ids.staff, assigneeName: staffName,
    completedAt: latest, completedByName: staffName, visibility: "private", ...extra,
  };
}
const joint: Partial<SharedDuty> = {
  assignmentRole: "coassignee", assigneeId: ids.operator, assigneeName: managerName,
  coAssignees: [{ id: ids.staff, name: staffName }], assignedByMe: false,
};

async function openToday(page: Page, tasks: SharedDuty[], plans: WorkflowDotPlan[] = []) {
  await page.clock.install({ time: new Date(today + "T12:00:00+09:00") });
  const writes: SharedDutyCommand[] = [];
  const dots: unknown[] = [];
  const { commands } = await scenario(page, "staff", [], {
    dotPlanRpc: async (route, rpc) => {
      const body = route.request().postDataJSON();
      if (rpc === "portal_staff_workflow_dot_plans_v1") {
        const rows = plans.filter(p => !body.p_plan_id || p.id === body.p_plan_id);
        return route.fulfill({ json: { rows } });
      }
      const cmd = body.p_command;
      dots.push(cmd);
      const plan = plans.find(p => p.id === cmd.id);
      if (!plan || cmd.expectedRevision !== plan.revision || cmd.op !== "setDone" || cmd.done !== false)
        return route.fulfill({ status: 409, json: { code: "40001" } });
      Object.assign(plan, { done: false, ownCompletion: false, completedAt: null, revision: plan.revision + 1 });
      const parent = tasks.find(t => t.id === plan.caseId);
      if (parent) parent.personalCompletedAt = null;
      return route.fulfill({ json: { id: plan.id } });
    },
  });
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", route => route.fulfill({
    json: { canManage: false, actorName: staffName, actorTeam: "교육팀", assignees: [], tasks },
  }));
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
    const { p_command: cmd, p_expected_actor_id } = route.request().postDataJSON();
    expect(p_expected_actor_id).toBe(ids.staff);
    writes.push(cmd);
    const task = tasks.find(row => row.id === cmd.id);
    if (!task || task.assigneeId !== ids.staff || task.revision !== cmd.expectedRevision)
      return route.fulfill({ status: 409, json: { code: "40001", message: "staff_duty_revision_conflict" } });
    if (cmd.op === "reopen") {
      if (cmd.childIndex === null) Object.assign(task, { completedAt: null, completedByName: null });
      else task.completedSubtasks = task.completedSubtasks?.filter(item => item.index !== cmd.childIndex);
    } else if (cmd.op === "setOccurrenceDone" && !cmd.done && task.completedOccurrences) {
      if (cmd.checkIndex !== undefined && task.occurrenceChecks?.[cmd.date]) {
        delete task.occurrenceChecks[cmd.date][cmd.checkIndex];
      } else delete task.completedOccurrences[cmd.date];
    } else throw Error("Unexpected duty write " + cmd.op);
    task.revision!++;
    return route.fulfill({ json: { id: task.id, revision: task.revision } });
  });
  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  return { writes, dots, commands };
}

for (const lane of ["내 업무", "공유 업무"] as const) {
  test(lane + " 완료 내역에서 최근순으로 확인하고 본인이 완료한 한 건만 복구한다", async ({ page }, info) => {
    const shared = lane === "공유 업무";
    await page.setViewportSize({ width: 320, height: 850 });
    const visibility = shared ? "team" : "private";
    const first = duty(211, "합성 지난주 프로그램 정산", { visibility, completedAt: "2026-12-16T01:00:00Z" });
    const second = duty(212, "합성 수업 준비", { visibility, completedAt: earlier });
    const last = duty(213, "합성 장애인 평생교육 프로그램 교육생별 교재 수령 여부 최종 확인", { visibility });
    const otherLane = duty(214, "합성 다른 분류 업무", { visibility: shared ? "private" : "team" });
    const viewer = duty(215, "합성 열람 전용", { visibility: "team", assignmentRole: "viewer",
      assigneeId: ids.operator, assigneeName: managerName, completedByName: managerName });
    const closed = duty(216, "합성 대표 담당자가 마친 업무", { ...joint, completedByName: managerName });
    const { commands, writes, dots } = await openToday(page, [first, second, last, otherLane, viewer, closed]);
    await openTodaySection(page, "완료 내역");
    const name = lane + " 완료 내역";
    const opener = page.getByRole("button", { name, exact: true });
    await expect(opener).toHaveAttribute("aria-pressed", "false");
    if (shared) await opener.press("Enter");
    else await opener.click();
    await expect(opener).toHaveAttribute("aria-pressed", "true");
    const history = page.getByRole("region", { name, exact: true });
    await expect(history).toContainText(/09:42:32[\s\S]*09:42:31[\s\S]*12\/16/);
    for (const row of [viewer, closed, otherLane]) await expect(history).not.toContainText(row.title);
    const undo = history.getByRole("button", { name: last.title + " 완료 취소", exact: true });
    await expect(undo).toBeEnabled();
    expect(await history.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await history.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(shared ? "shared-undo-mobile.png" : "personal-undo-mobile.png"), animations: "disabled" });
    expect(writes).toEqual([]);
    if (shared) await undo.press("Space");
    else await undo.click();
    await expect(undo).toHaveCount(0);
    await backToToday(page);
    const active = page.getByRole("list", { name: shared ? "공유 업무 목록" : "남은 업무", exact: true });
    await expect(active.getByRole("button", { name: last.title + (shared ? " 업무 완료" : " 완료"), exact: true })).toBeVisible();
    await expect(page.locator(".today-celebration")).toHaveCount(0);
    expect(writes).toEqual([{ op: "reopen", id: last.id, childIndex: null, expectedRevision: 7, expectedCompletedAt: latest }]);
    expect(commands).toEqual([]);
    expect(dots).toEqual([]);
    expect([first.completedAt, second.completedAt, otherLane.completedAt]).toEqual(["2026-12-16T01:00:00Z", earlier, latest]);
  });
}

test("내 업무에서 같은 이름의 다른 담당자가 완료한 체크는 건드리지 않는다", async ({ page }) => {
  const checklist = ["합성 출석부 확인", "합성 준비물 확인"].map(title => ({ title, workType: null }));
  const parent = duty(221, "합성 수업 개시", {
    completedAt: null, completedByName: null, ownCheckTimes: [earlier],
    structure: { section: "교육운영", workType: null, checklist },
    completedSubtasks: [
      { index: 0, completedByName: staffName, completedAt: latest },
      { index: 1, completedByName: staffName, completedAt: earlier },
    ],
  });
  const { writes } = await openToday(page, [parent]);
  const history = await openTodayHistory(page, "내 업무");
  await expect(history.getByRole("button", { name: checklist[0].title + " 완료 취소" })).toHaveCount(0);
  await history.getByRole("button", { name: checklist[1].title + " 완료 취소", exact: true }).click();
  await backToToday(page);
  await expect(page.getByRole("list", { name: "남은 업무", exact: true })).toContainText(checklist[1].title);
  expect(writes).toEqual([{ op: "reopen", id: parent.id, expectedRevision: 7, childIndex: 1, expectedCompletedAt: earlier }]);
  expect(parent.completedSubtasks?.map(item => item.index)).toEqual([0]);
});

test("반복 업무는 선택한 날짜의 완료만 취소한다", async ({ page }) => {
  const task = duty(231, "합성 출근 점검", {
    completedAt: null, completedByName: null, dueOn: yesterday,
    ownCheckTimes: [latest], completedOccurrences: { [yesterday]: latest, [today]: earlier },
    calendar: { startOn: null, importance: "low", recurring: true, repeat: "daily", color: null },
  });
  const { writes } = await openToday(page, [task]);
  const history = await openTodayHistory(page, "내 업무");
  await history.getByRole("button", { name: /완료 취소/ }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes).toEqual([{ op: "setOccurrenceDone", id: task.id, date: yesterday, done: false, expectedRevision: 7 }]);
  expect(task.completedOccurrences).toEqual({ [today]: earlier });
});

function checkedDot(parent: SharedDuty): WorkflowDotPlan {
  const mine = parent.assigneeId === ids.staff;
  return {
    id: id(242), caseId: parent.id, dutyId: parent.id, caseTitle: parent.title, stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: "bus", dotTitle: "합성 탑승 인원 확인", occurrenceOn: null, startOn: today, dueOn: today,
    requesterId: parent.assigneeId, requesterName: parent.assigneeName, assigneeId: mine ? null : ids.staff, assigneeName: mine ? null : staffName,
    done: true, ownCompletion: true, completedAt: latest, revision: 5, canManage: mine, canWork: true,
    note: "", response: "확인했습니다.", color: null, metadata: emptyDutyMetadata, leadTeam: null, budgetBadge: "", files: [], sharedFiles: [],
  };
}

test("반복 업무의 개별 체크는 회차와 항목을 모두 지정해 취소한다", async ({ page }) => {
  const task = duty(238, "합성 출근 점검", {
    completedAt: null, completedByName: null, dueOn: yesterday,
    structure: { section: "교육운영", workType: null, checklist: [{ title: "합성 교실 점검", workType: null }] },
    calendar: { startOn: null, importance: "low", recurring: true, repeat: "daily", color: null },
    ownCheckTimes: [latest, earlier], completedOccurrences: {},
    occurrenceChecks: { [yesterday]: { 0: earlier }, [today]: { 0: latest } },
  });
  const { writes } = await openToday(page, [task]);
  const history = await openTodayHistory(page, "내 업무");
  const row = history.getByRole("listitem").filter({ hasText: yesterday });
  await row.getByRole("button", { name: "합성 교실 점검 완료 취소" }).click();
  await expect(row).toHaveCount(0);
  expect(writes).toEqual([{ op: "setOccurrenceDone", id: task.id, date: yesterday, checkIndex: 0, done: false, expectedRevision: 7 }]);
  expect(task.occurrenceChecks?.[today]).toEqual({0: latest});
});

test("공동 담당자는 본인이 처리한 점 업무만 되돌리고 대표 업무는 열지 않는다", async ({ page }) => {
  const parent = duty(241, "합성 체험학습", { ...joint, completedAt: null, completedByName: null, personalCompletedAt: latest });
  const plan = checkedDot(parent);
  const { writes, dots, commands } = await openToday(page, [parent], [plan]);
  const history = await openTodayHistory(page, "공유 업무");
  await expect(history.getByRole("button", { name: parent.title + " 완료 취소", exact: true })).toHaveCount(0);
  await history.getByRole("button", { name: plan.dotTitle + " 완료 취소", exact: true }).click();
  await backToToday(page);
  await expect(page.getByRole("list", { name: "처리할 협조", exact: true })).toContainText(plan.dotTitle);
  expect(dots).toEqual([{ op: "setDone", id: plan.id, expectedRevision: 5, done: false }]);
  expect(writes).toEqual([]);
  expect(commands).toEqual([]);
});

test("개인 점 업무는 본인이 직접 체크한 항목만 취소한다", async ({ page }) => {
  const parent = duty(251, "합성 개인 일정", { completedAt: null, completedByName: null });
  const plan = checkedDot(parent);
  const stage = { ...plan, id: id(252), dotKey: "batch", dotTitle: "합성 단계 일괄 완료", checkedWithStage: true, ownCompletion: false };
  const { writes, dots } = await openToday(page, [parent], [plan, stage]);
  const history = await openTodayHistory(page, "내 업무");
  await expect(history.getByRole("button", { name: stage.dotTitle + " 완료 취소", exact: true })).toHaveCount(0);
  await history.getByRole("button", { name: plan.dotTitle + " 완료 취소", exact: true }).click();
  await backToToday(page);
  await expect(page.getByRole("list", { name: "남은 업무", exact: true })).toContainText(plan.dotTitle);
  expect(dots).toEqual([{ op: "setDone", id: plan.id, expectedRevision: 5, done: false }]);
  expect(writes).toEqual([]);
});

test("공유 업무를 다른 창에서 먼저 수정한 경우 화면에 보였던 완료 건만 요청한다", async ({ page }) => {
  const task = duty(261, "합성 회의록 배포", { visibility: "team" });
  const { writes } = await openToday(page, [task]);
  const history = await openTodayHistory(page, "공유 업무");
  const button = history.getByRole("button", { name: task.title + " 완료 취소", exact: true });
  await expect(button).toBeEnabled();
  task.revision = 8;
  await button.click();
  await expect(page.locator(".today-warning")).toBeVisible();
  expect(writes).toEqual([{ op: "reopen", id: task.id, childIndex: null, expectedRevision: 7, expectedCompletedAt: latest }]);
  expect(task.completedAt).toEqual(latest);
  await expect(history).not.toContainText("완료 취소됨");
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ op: "reopen", id: task.id, expectedRevision: 8 });
});
