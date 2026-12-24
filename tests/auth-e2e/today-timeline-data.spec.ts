import { expect, test } from "@playwright/test";
import { openTodaySection } from "./today-menu.fixture";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../../src/staff-workflow-dot-plans-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedCase, seedStep } from "./staff-workflow-fixture";

const timeline = "/?view=common-staff-duties&dutyWindow=today";
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");
const duty = (n: number, title: string, dueOn: string) => ({
  ...seedCase(false), id: id(n), dutyId: id(n), title, dueOn,
});

test("키보드로 선택하고 저장이 끊기면 같은 요청으로만 완료를 다시 시도한다", async ({ page }) => {
  const item = duty(14, "합성 재시도", seoulToday());
  const { commands } = await scenario(page, "staff", [item], {
    calendarOverrides: new Map([[item.id, { visibility: "private" }]]),
  });
  const payloads: unknown[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
    payloads.push(route.request().postDataJSON());
    if (payloads.length === 1) return route.abort("failed");
    return route.fallback();
  });
  await page.goto(timeline);
  const finish = page.getByRole("button", { name: item.title + " 완료", exact: true });
  await expect(finish).toBeEnabled();
  await finish.press("Space");
  const retry = page.getByRole("button", { name: "같은 요청 다시 보내기" });
  await expect(retry).toBeVisible();
  await expect(finish).toBeDisabled();
  await expect(page.locator(".today-celebration")).toHaveCount(0);
  await retry.press("Enter");
  await openTodaySection(page, "완료 내역");
  await expect(page.getByRole("button", {name: "오늘 1건", exact: true})).toBeVisible();
  await expect(page.getByRole("list", {name: "완료한 업무"})).toContainText(item.title);
  expect(payloads).toHaveLength(2);
  expect(payloads[1]).toEqual(payloads[0]);
  expect(commands).toHaveLength(1);
});

test("오늘 일정은 시각 순으로 정렬하고 자동 반복의 최종 완료는 별도로 확인한다", async ({ page }) => {
  const today = seoulToday();
  const yesterday = seoulToday(new Date(Date.now() - 86_400_000));
  const repeat = duty(1, "합성 오전 자료 확인", yesterday);
  const later = duty(2, "합성 오후 수업", today);
  const untimed = duty(3, "합성 시간 미정", today);
  const calendarOverrides = new Map<string, Partial<SharedDuty>>([
    [repeat.id, { visibility: "private", calendar: { importance: "normal", color: null, startOn: yesterday,
      recurring: true, repeat: "daily", startTime: "09:10", endTime: "10:15" } }],
    [later.id, { visibility: "private", calendar: { importance: "high", color: null, startOn: today,
      recurring: false, startTime: "14:00", endTime: "15:30" } }],
    [untimed.id, { visibility: "private" }],
  ]);
  const { commands } = await scenario(page, "staff", [untimed, later, repeat], { calendarOverrides });
  await page.goto(timeline);
  const pending = page.getByRole("list", { name: "남은 업무", exact: true });
  await expect(pending.getByRole("listitem")).toHaveText([
    /09:10.*10:15.*합성 오전 자료 확인.*반복/, /14:00.*15:30.*합성 오후 수업.*중요/, /합성 시간 미정/,
  ]);
  const check = pending.getByRole("button", { name: repeat.title + " 완료" });
  await check.press("Space");
  await expect(pending.getByRole("alert")).toContainText("이후 반복 일정도 끝납니다");
  await pending.getByRole("button", { name: "취소" }).click();
  await expect(check).toHaveAttribute("aria-expanded","false");
  await expect(check).toBeFocused();
  expect(commands).toEqual([]);
  await check.click();
  await pending.getByRole("button", { name: "반복 종료 및 완료" }).click();
  await expect(check).toHaveCount(0);
  await expect(pending.getByRole("listitem")).toHaveCount(2);
  expect(commands).toEqual([{ op: "complete", id: repeat.id }]);
});

test("받은 협조 점 업무는 제출 후 직접 완료하며 상위 업무와 보낸 요청은 바꾸지 않는다", async ({ page }) => {
  const today = seoulToday();
  const received: WorkflowDotPlan = {
    id: id(10), caseId: id(11), dutyId: id(11), caseTitle: "합성 교육 준비",
    stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: "report", dotTitle: "합성 출결 확인",
    occurrenceOn: null, startOn: today, dueOn: today, requesterId: ids.operator, requesterName: "합성 요청자",
    assigneeId: ids.staff, assigneeName: "합성 담당", note: "", response: "자료 제출 완료",
    done: false, revision: 3, canManage: false, canWork: true, color: null, metadata: emptyDutyMetadata,
    leadTeam: null, budgetBadge: "", files: [], sharedFiles: [],
  };
  const sent = { ...received, id: id(12), dotKey: "sent", dotTitle: "합성 보낸 요청",
    requesterId: ids.staff, assigneeId: ids.operator, canManage: true, canWork: false };
  const writes: unknown[] = [];
  const { commands } = await scenario(page, "staff", [], { dotPlanRpc: (route, rpc) => {
    const body = route.request().postDataJSON();
    if (rpc === "portal_staff_workflow_dot_plan_command_v1") {
      writes.push(body.p_command);
      received.done = true;
      received.completedAt = new Date().toISOString();
      received.revision++;
      return route.fulfill({ json: { id: received.id } });
    }
    return route.fulfill({ json: { rows: [received, sent].filter(plan => !body.p_plan_id || body.p_plan_id === plan.id) } });
  } });
  await page.goto(timeline);
  const pending = page.getByRole("list", { name: "처리할 협조", exact: true });
  await expect(pending.getByRole("listitem")).toHaveCount(1);
  await expect(pending).toContainText(received.caseTitle + " · " + received.stepTitle);
  await expect(pending).toContainText("협조");
  await expect(page.getByText(sent.dotTitle)).toHaveCount(0);
  expect(writes).toEqual([]);
  await expect(pending).toContainText("제출한 내용이 있습니다");
  await pending.getByRole("button", { name: received.dotTitle + " 협조 완료", exact: true }).click();
  await expect(page.locator(".today-celebration[data-last]")).toContainText(received.dotTitle);
  await expect(pending).toHaveCount(0);
  await expect(page.getByText("오늘의 업무를 모두 마쳤습니다.")).toBeVisible();
  await openTodaySection(page, "완료 내역");
  await expect(page.getByRole("button", {name: "오늘 1건", exact: true})).toBeVisible();
  await expect(page.getByRole("list", { name: "완료한 업무" })).toContainText(received.dotTitle);
  expect(writes).toEqual([{ op: "setDone", id: received.id, expectedRevision: 3, done: true }]);
  expect(commands).toEqual([]);
});

test("한국 자정이 지나면 이전 선택을 저장하지 않고 새 날짜의 내 업무를 표시한다", async ({ page }) => {
  const today = seoulToday();
  const yesterday = seoulToday(new Date(Date.now() - 86_400_000));
  const before = duty(20, "합성 전날 업무", yesterday);
  const after = duty(21, "합성 다음날 업무", today);
  const { commands } = await scenario(page, "staff", [before, after]);
  await page.clock.install({ time: new Date(yesterday + "T23:58:00+09:00") });
  await page.goto(timeline);
  const beforeFinish = page.getByRole("button", { name: before.title + " 업무 완료" });
  await beforeFinish.focus();
  await expect(beforeFinish).toBeFocused();
  await page.clock.fastForward(125_000);
  await expect(page.locator("time[datetime]").first()).toHaveAttribute("datetime", today);
  await expect(page.getByRole("button", { name: after.title + " 업무 완료" })).toBeEnabled();
  await expect(page.locator(".today-columns .today-list").getByText(before.title)).toHaveCount(0);
  await expect(page.locator(".today-late-preview")).toContainText(before.title);
  await expect(beforeFinish).toHaveCount(0);
  expect(commands).toEqual([]);
});
