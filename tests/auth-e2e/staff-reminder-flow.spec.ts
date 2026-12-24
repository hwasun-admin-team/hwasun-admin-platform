import { expect, test, type Page } from "@playwright/test";
import { backToToday, openTodaySection } from "./today-menu.fixture";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import type { StaffReminder } from "../../src/staff-request-reminders";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const id = (key: number) => "98000000-0000-4000-8000-" + String(key).padStart(12, "0");
const today = "2026-12-18";
const earlier = "2026-12-17T14:59:59Z";
const midnight = "2026-12-17T15:00:00Z";
const todayUrl = "/?view=common-staff-duties&dutyWindow=today";

function stage(key: number, sent: boolean, answered = false) {
  return {
    id: id(key), caseId: id(key + 100), caseTitle: "합성 자료 요청 " + key, stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: null, dotTitle: null, senderId: sent ? ids.operator : ids.staff, senderName: sent ? managerName : staffName,
    recipientId: sent ? ids.staff : ids.operator, recipientName: sent ? staffName : managerName,
    state: answered ? "answered" : "requested", note: "교구 목록을 부탁합니다.", response: answered ? "회신합니다." : "",
    requestedAt: earlier, answeredAt: answered ? midnight : null, resolvedAt: null, resolverName: null,
    canAnswer: !sent && !answered, canResolve: sent && answered, canOpenCase: sent, files: [],
  };
}

function dot(key: number, sent: boolean, done = false) {
  return {
    id: id(key), caseId: id(key + 100), dutyId: id(key + 100), caseTitle: "합성 교육 준비", stepKey: seedStep.key,
    stepTitle: seedStep.title, dotKey: "check", dotTitle: "교실 준비 점검 " + key, occurrenceOn: null,
    startOn: today, dueOn: today, requesterId: sent ? ids.operator : ids.staff, requesterName: sent ? managerName : staffName,
    assigneeId: sent ? ids.staff : ids.operator, assigneeName: sent ? staffName : managerName,
    done, completedAt: done ? midnight : null, revision: 2, canManage: sent, canWork: !sent, metadata: emptyDutyMetadata,
    note: "교실을 확인해 주세요.", response: done ? "처리했습니다." : "", files: [], sharedFiles: [],
  };
}

async function setup(page: Page, width: number) {
  await page.setViewportSize({ width, height: 909 });
  await page.clock.setFixedTime(new Date(today + "T03:00:00Z"));
  const requests = [stage(1, true), stage(3, true, true), stage(5, false)];
  const plans = [dot(2, true), dot(4, true, true), dot(6, false)];
  const reminders: StaffReminder[] = [
    { source: "stage" as const, id: id(1), direction: "sent" as const, canRemind: true, remindedAt: null },
    { source: "dot" as const, id: id(2), direction: "sent" as const, canRemind: true, remindedAt: null },
    { source: "stage" as const, id: id(5), direction: "received" as const, canRemind: false, remindedAt: midnight },
    { source: "dot" as const, id: id(6), direction: "received" as const, canRemind: false, remindedAt: null },
  ].map(row => ({ ...row, title: "합성 업무", stepTitle: seedStep.title, target: "준비 확인", person: staffName, unread: false }));
  const sent: string[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_request_remind*_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.operator });
    if (route.request().url().endsWith("request_reminders_v1")) return route.fulfill({ json: { rows: reminders } });
    expect(route.request().url()).toMatch(/request_remind_v1$/);
    const item = reminders.find(row => row.id === body.p_id && row.source === body.p_source);
    expect(item).toMatchObject({ direction: "sent", canRemind: true, remindedAt: null });
    sent.push(body.p_source);
    item!.canRemind = false;
    item!.remindedAt = today + "T02:00:0" + sent.length + "Z";
    return route.fulfill({ json: true });
  });
  const overrides = new Map<string, Partial<SharedDuty>>();
  const duties = [midnight, earlier, null].map((personalCompletedAt, index) => {
    const dutyId = id(20 + index);
    overrides.set(dutyId, { personalCompletedAt, assignmentRole: "coassignee", visibility: "private",
      coAssignees: [{ id: ids.operator, name: managerName }] });
    return { ...seedCase(false), id: dutyId, dutyId, title: "공동 수량 확인 " + index, dueOn: today };
  });
  const { commands } = await scenario(page, "operator", duties, {
    browserContext: page.context(), calendarOverrides: overrides,
    dotPlanRpc: (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      const { p_plan_id } = route.request().postDataJSON();
      return route.fulfill({ json: { rows: plans.filter(plan => !p_plan_id || plan.id === p_plan_id) } });
    },
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 0 : rpc.endsWith("_help_v1") ? requests : [] }),
  });
  return { commands, sent, duties };
}

async function checkWidth(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

for (const width of [1149, 320]) {
  test("캘린더 협조함에서 미처리 단계·점만 한 번씩 재요청하고 새로고침 뒤에도 우선 표시한다 · " + width, async ({ page }, testInfo) => {
    const { commands, sent } = await setup(page, width);
    const inbox = page.locator(".calendar-cooperation-inbox");
    const items = inbox.locator(".calendar-cooperation-items > li");
    const open = (key: number) => inbox.locator('[data-inbox-stage-help="' + id(key) + '"] button, [data-inbox-dot="' + id(key) + '"] button').click();
    const detail = page.getByRole("region", { name: "협조 요청 상세" });
    const close = detail.getByRole("button", { name: "상세 닫기" });
    const remind = detail.getByRole("button", { name: "재요청", exact: true });
    await expect(items.first()).toContainText("재요청 · 우선 처리");
    await expect(items.first()).toHaveAttribute("data-inbox-stage-help", id(5));
    await inbox.getByRole("button", { name: "보낸 요청", exact: true }).click();
    await inbox.getByRole("button", { name: "보낸 요청 필터" }).click();
    await inbox.getByRole("button", { name: /^전체 4건/ }).click();
    for (const key of [3, 4]) {
      await open(key);
      await expect(detail).toBeVisible();
      await expect(remind).toHaveCount(0);
      await close.click();
    }
    for (const key of [1, 2]) {
      await open(key);
      await remind.click();
      await expect(detail).toContainText(staffName);
      await checkWidth(page);
      if (key === 1) await page.screenshot({ path: testInfo.outputPath("calendar-remind-" + width + ".png") });
      await detail.getByRole("button", { name: "취소", exact: true }).click();
      expect(sent).toHaveLength(key - 1);
      await remind.click();
      await detail.getByRole("button", { name: "재요청 보내기", exact: true }).click();
      await expect(detail).toContainText("재요청 보냄");
      await expect(remind).toHaveCount(0);
      await close.click();
      await expect(items.first()).toHaveAttribute(key === 1 ? "data-inbox-stage-help" : "data-inbox-dot", id(key));
    }
    await page.reload();
    await inbox.getByRole("button", { name: "보낸 요청", exact: true }).click();
    await expect(items.locator("[data-reminded]")).toHaveCount(2);
    await expect(items.first()).toHaveAttribute("data-inbox-dot", id(2));
    await expect(items.nth(1)).toHaveAttribute("data-inbox-stage-help", id(1));
    for (const key of [1, 2]) {
      await open(key);
      await expect(detail).toContainText("재요청 보냄");
      await expect(remind).toHaveCount(0);
      await close.click();
    }
    expect(sent).toEqual(["stage", "dot"]);
    expect(commands).toEqual([]);
  });

  test("오늘의 업무에서 오늘 내 담당 완료만 남기고 받은·보낸 재요청을 우선 표시한다 · " + width, async ({ page }, testInfo) => {
    const { commands, sent, duties: [joint, past, pending] } = await setup(page, width);
    await page.goto(todayUrl);
    const stream = page.locator(".today-stream");
    await expect(stream.locator(".today-shared .duty-due-badge")).toHaveText("오늘 마감");
    await expect(stream).not.toContainText(past.title);
    await expect(stream).toContainText(pending.title);
    await openTodaySection(page, "완료 내역");
    const finished = page.locator(".today-finished");
    await expect(finished).toContainText(joint.title);
    await expect(finished).toContainText("내 담당 완료");
    await expect(finished.locator(".duty-due-badge")).toHaveCount(0);
    await expect(finished).not.toContainText(past.title);
    await checkWidth(page);
    await finished.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("today-completion-" + width + ".png") });
    await backToToday(page);
    await page.getByRole("button", { name: "공유 업무 보기", exact: true }).click();
    const panel = page.locator(".tt-panel");
    const link = (key: string) => panel.locator('a[href*="resultDuty=' + key + '"]');
    await expect(link(joint.id)).toContainText("내 담당 완료");
    await expect(link(past.id)).toHaveCount(0);
    await expect(link(pending.id)).not.toContainText("내 담당 완료");
    await checkWidth(page);
    await panel.getByRole("button", { name: "뒤로가기" }).click();
    const inbox = page.getByRole("button", { name: /^협조 요청 보기/ });
    await expect(inbox).toContainText("재요청 1건");
    await inbox.click();
    const items = panel.locator(".tt-inbox > li");
    await expect(items.first()).toContainText("우선 처리 · 재요청");
    await expect(items.first()).toContainText("합성 자료 요청 5");
    await expect(items.nth(1)).toContainText("교실 준비 점검 6");
    await panel.getByRole("button", { name: "보낸 요청", exact: true }).click();
    const row = (key: number) => items.filter({ has: page.locator('a[href*="' + id(key) + '"]') });
    await expect(items).toHaveCount(4);
    await expect(panel.getByRole("button", { name: "재요청", exact: true })).toHaveCount(2);
    for (const key of [3, 4]) await expect(row(key).getByRole("button", { name: "재요청", exact: true })).toHaveCount(0);
    for (const key of [1, 2]) {
      const remind = row(key).getByRole("button", { name: "재요청", exact: true });
      await remind.click();
      await checkWidth(page);
      await row(key).getByRole("button", { name: "취소", exact: true }).click();
      expect(sent).toHaveLength(key - 1);
      await remind.click();
      await row(key).getByRole("button", { name: "재요청 보내기", exact: true }).click();
      await expect(items.first()).toContainText("재요청 보냄");
      await expect(items.first().locator('a[href*="' + id(key) + '"]')).toHaveCount(1);
    }
    await checkWidth(page);
    await panel.getByRole("button", { name: "보낸 요청", exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("today-reminded-" + width + ".png") });
    await page.reload();
    await page.getByRole("button", { name: /^협조 요청 보기/ }).click();
    await panel.getByRole("button", { name: "보낸 요청", exact: true }).click();
    await expect(items.locator(".coop-reminder-mark")).toHaveCount(2);
    await expect(items.nth(1)).toContainText("재요청 보냄");
    await expect(panel.getByRole("button", { name: "재요청", exact: true })).toHaveCount(0);
    expect(sent).toEqual(["stage", "dot"]);
    expect(commands).toEqual([]);
  });
}
