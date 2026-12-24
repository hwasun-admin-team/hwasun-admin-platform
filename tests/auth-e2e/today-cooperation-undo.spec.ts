import { expect, test, type Page } from "@playwright/test";
import { backToToday, openTodayHistory, openTodaySection } from "./today-menu.fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { WorkflowDotPlan } from "../../src/staff-workflow-dot-plans-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedStep } from "./staff-workflow-fixture";

const timeline = "/?view=common-staff-duties&dutyWindow=today";
const today = "2026-12-23";
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");

function received(n: number, title: string, completedAt: string): WorkflowDotPlan {
  return {
    id: id(n), caseId: id(n + 100), dutyId: id(n + 100), caseTitle: "합성 체험학습 준비",
    stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: "check" + n, dotTitle: title,
    occurrenceOn: null, startOn: today, dueOn: today, requesterId: ids.operator, requesterName: "합성 요청자",
    assigneeId: ids.staff, assigneeName: "합성 담당", note: "", response: "자료 제출 완료",
    done: true, ownCompletion: true, completedAt, revision: n + 2, canManage: false, canWork: true,
    color: null, metadata: emptyDutyMetadata, leadTeam: null, budgetBadge: "", files: [], sharedFiles: [],
  };
}

async function openToday(page: Page, plans: WorkflowDotPlan[], hold?: Promise<void>) {
  await page.clock.install({ time: new Date(today + "T12:00:00+09:00") });
  const writes: unknown[] = [];
  const { commands } = await scenario(page, "staff", [], { dotPlanRpc: async (route, rpc) => {
    const body = route.request().postDataJSON();
    if (rpc === "portal_staff_workflow_dot_plan_command_v1") {
      const cmd = body.p_command;
      writes.push(cmd);
      await hold;
      const item = plans.find(plan => plan.id === cmd.id);
      if (!item || item.revision !== cmd.expectedRevision || cmd.op !== "setDone" || cmd.done !== false) {
        return route.fulfill({ status: 409, json: { message: "충돌" } });
      }
      item.done = false;
      item.ownCompletion = false;
      item.completedAt = null;
      item.revision++;
      return route.fulfill({ json: { id: item.id } });
    }
    const rows = plans.filter(plan => !body.p_plan_id || plan.id === body.p_plan_id)
      .sort((a, b) => a.id.localeCompare(b.id));
    return route.fulfill({ json: { rows } });
  } });
  await page.goto(timeline);
  return { writes, commands };
}

test("협조 완료 내역에서 최근 순으로 확인하고 내 요청 한 건만 되돌린다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 830 });
  const older = received(11, "합성 동행 인원 확인", "2026-12-22T23:05:31Z");
  const newer = received(12, "합성 버스 예약 확인", "2026-12-23T00:41:27Z");
  const sent = { ...received(13, "합성 보낸 업무", "2026-12-23T00:50:00Z"),
    requesterId: ids.staff, assigneeId: ids.operator, canManage: true, canWork: false };
  const stage = { ...received(14, "합성 단계 완료", "2026-12-23T00:30:00Z"), checkedWithStage: true };
  const locked = { ...received(15, "합성 권한 없음", "2026-12-23T00:28:00Z"), canWork: false };
  const own = { ...received(16, "합성 내 점 업무", "2026-12-23T00:33:00Z"), requesterId: ids.staff, assigneeId: null, assigneeName: null };
  const byOther = { ...received(17, "합성 요청자가 완료", "2026-12-23T00:39:00Z"), ownCompletion: false };
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const { writes, commands } = await openToday(page, [older, stage, newer, sent, locked, own, byOther], hold);
  const history = await openTodayHistory(page, "협조");
  const undo = (plan: WorkflowDotPlan) => history.getByRole("button", { name: plan.dotTitle + " 완료 취소", exact: true });
  await expect(undo(newer)).toBeEnabled();
  await expect(undo(older)).toBeEnabled();
  await expect(history).toContainText(/09:41:27[\s\S]*08:05:31/);
  await expect(history).not.toContainText(sent.dotTitle);
  await expect(history).not.toContainText(own.dotTitle);
  for (const restricted of [stage, locked, byOther]) {
    if (await undo(restricted).count()) await expect(undo(restricted)).toBeDisabled();
  }
  expect(await history.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("cooperation-undo-mobile.png"), animations: "disabled" });
  expect(writes).toEqual([]);
  try {
    await undo(newer).dblclick();
    await expect.poll(() => writes.length).toBe(1);
  } finally { release(); }
  await expect(history).toBeVisible();
  await expect(undo(newer)).toHaveCount(0);
  await expect(undo(older)).toBeEnabled();
  await backToToday(page);
  const pending = page.getByRole("list", { name: "처리할 협조", exact: true });
  await expect(pending.getByRole("button", { name: newer.dotTitle + " 협조 완료", exact: true })).toBeVisible();
  await expect(pending).toContainText("제출한 내용이 있습니다");
  await expect(page.getByRole("heading", { name: /협조 업무\s*1/ })).toBeVisible();
  await expect(page.locator(".today-celebration")).toHaveCount(0);
  expect(writes).toEqual([{ op: "setDone", id: newer.id, expectedRevision: 14, done: false }]);
  expect(commands).toEqual([]);
});

test("지난주 협조도 찾을 수 있고 다른 사람이 먼저 변경하면 취소를 강행하지 않는다", async ({ page }) => {
  const plan = received(31, "합성 지난주 증빙 확인", "2026-12-16T00:41:27Z");
  plan.occurrenceOn = "2026-12-15";
  const { writes, commands } = await openToday(page, [plan]);
  const history = await openTodayHistory(page, "협조");
  const undo = history.getByRole("button", { name: plan.dotTitle + " 완료 취소", exact: true });
  await expect(undo).toBeEnabled();
  await expect(history).toContainText("12/16");
  await expect(undo).toHaveAccessibleDescription(/2026-12-15 회차/);
  plan.revision++;
  plan.ownCompletion = false;
  await undo.click();
  await expect(undo).toHaveCount(0);
  await expect(history).toContainText(plan.dotTitle);
  await expect(history).not.toContainText("완료를 취소했습니다.");
  expect(writes).toEqual([{ op: "setDone", id: plan.id, expectedRevision: 33, done: false }]);
  expect(plan.done).toBe(true);
  expect(commands).toEqual([]);
});

test("메뉴의 오늘 완료 내역에서도 받은 협조를 원래 할 일로 돌리고 완료 수를 갱신한다", async ({ page }) => {
  const plan = received(21, "합성 예약 내역 대조", "2026-12-23T00:41:27Z");
  const { writes, commands } = await openToday(page, [plan]);
  await openTodaySection(page, "완료 내역");
  await expect(page.getByRole("button", { name: "오늘 1건", exact: true })).toBeVisible();
  const all = page.getByRole("list", { name: "완료한 업무", exact: true });
  await all.getByRole("button", { name: plan.dotTitle + " 완료 취소", exact: true }).press("Space");
  await expect(page.getByRole("button", { name: "오늘 0건", exact: true })).toBeVisible();
  await backToToday(page);
  await expect(page.getByRole("list", { name: "처리할 협조", exact: true })).toContainText(plan.dotTitle);
  await expect(page.getByRole("progressbar", { name: "오늘 완료한 업무" })).toHaveAttribute("value", "0");
  expect(writes).toEqual([{ op: "setDone", id: plan.id, expectedRevision: 23, done: false }]);
  expect(commands).toEqual([]);
});
