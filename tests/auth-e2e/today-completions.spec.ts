import { expect, test } from "@playwright/test";
import { backToToday, openTodaySection } from "./today-menu.fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const url = "/?view=common-staff-duties&dutyWindow=today";
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");
const today = "2026-12-18";
// Consecutive seconds on opposite sides of midnight in Seoul, on the same UTC date.
const previous = "2026-12-17T14:59:59Z";
const midnight = "2026-12-17T15:00:00Z";

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-18T23:58:00+09:00") });
});

test("첫 화면과 공유 목록은 오늘 끝낸 업무만 완료로 남기고 공동 담당과 팀 열람을 구분한다", async ({ page }) => {
  const overrides = new Map<string, Partial<SharedDuty>>();
  function duty(n: number, title: string, role: "primary" | "coassignee" | "viewer", completedAt: string | null) {
    const mine = role === "primary";
    const assigneeName = mine ? managerName : staffName;
    overrides.set(id(n), {
      assignmentRole: role, visibility: role === "viewer" ? "team" : "private", assigneeName,
      coAssignees: role === "coassignee" ? [{ id: ids.operator, name: managerName }] : [],
      completedAt, completedByName: completedAt ? assigneeName : null,
    });
    return { ...seedCase(!!completedAt), id: id(n), dutyId: id(n), title, dueOn: today,
      assigneeId: mine ? ids.operator : ids.staff, assigneeName };
  }
  const mine = duty(801, "교육 계획 정리", "primary", midnight);
  const oldMine = duty(802, "이전 수업 점검", "primary", previous);
  const joint = duty(803, "공동 교구 준비", "coassignee", null);
  const closedJoint = duty(804, "반납 수량 확인", "coassignee", midnight);
  const oldJoint = duty(805, "지난 강의실 정리", "coassignee", previous);
  const team = duty(806, "팀 주간 공지", "viewer", null);
  const closedTeam = duty(807, "차량 점검 기록", "viewer", midnight);
  const oldTeam = duty(808, "지난 배차 확인", "viewer", previous);
  const { commands } = await scenario(page, "operator",
    [mine, oldMine, joint, closedJoint, oldJoint, team, closedTeam, oldTeam], { calendarOverrides: overrides });
  await page.goto(url);

  const stream = page.locator(".today-stream");
  await expect(stream.locator(".today-name")).toContainText([joint.title]);
  await expect(stream.locator(".today-entry").filter({hasText:joint.title}).locator(".today-finish")).toHaveCount(0);
  await openTodaySection(page, "완료 내역");
  const finished = page.locator(".today-finished .today-name");
  await expect(finished).toHaveCount(2);
  for (const row of [mine, closedJoint]) await expect(finished.filter({ hasText: row.title })).toHaveCount(1);
  for (const row of [oldMine, oldJoint, oldTeam]) await expect(page.locator(".today-timeline")).not.toContainText(row.title);
  await backToToday(page);

  await page.getByRole("button", { name: "공유 업무 보기", exact: true }).click();
  const panel = page.locator(".tt-panel");
  const link = (key: string) => panel.locator('a[href*="resultDuty=' + key + '"]');
  for (const row of [joint, closedJoint]) await expect(link(row.id)).toContainText("공동 담당");
  for (const row of [team, closedTeam]) await expect(link(row.id)).toContainText(/팀 공유|열람/);
  for (const row of [closedJoint, closedTeam]) await expect(link(row.id)).toContainText("오늘 완료");
  for (const row of [joint, team]) await expect(link(row.id)).not.toContainText("오늘 완료");
  for (const row of [mine, oldMine, oldJoint, oldTeam]) await expect(link(row.id)).toHaveCount(0);
  await panel.getByRole("button", { name: /^공동 담당/ }).click();
  await expect(panel.getByRole("link")).toHaveCount(2);
  await expect(link(joint.id)).toBeVisible();
  await expect(link(closedJoint.id)).toBeVisible();
  await page.clock.fastForward(125_000);
  await expect(page.locator("time[datetime]").first()).toHaveAttribute("datetime","2026-12-19");
  await expect(link(closedJoint.id)).toHaveCount(0);
  await expect(link(joint.id)).toBeVisible();
  await expect(panel.getByRole("link")).toHaveCount(1);
  expect(commands).toEqual([]);
});

test("협조함의 받은 요청과 보낸 요청에서 이전 답변은 종결할 때까지 유지하고 완료일은 한국 날짜로 구분한다", async ({ page }) => {
  function dot(n: number, sent: boolean, completedAt: string) {
    return {
      id: id(n), caseId: id(n + 100), dutyId: id(n + 100), caseTitle: "출석 자료 확인", stepKey: seedStep.key,
      stepTitle: seedStep.title, dotKey: "check", dotTitle: "좌석 확인 " + n, occurrenceOn: null,
      startOn: today, dueOn: today, requesterId: sent ? ids.operator : ids.staff, requesterName: sent ? managerName : staffName,
      assigneeId: sent ? ids.staff : ids.operator, assigneeName: sent ? staffName : managerName,
      done: true, completedAt, revision: 2, canManage: sent, canWork: !sent, metadata: emptyDutyMetadata,
      note: "수량을 확인해 주세요.", response: "확인했습니다.", files: [], sharedFiles: [],
    };
  }
  function stage(n: number, sent: boolean, resolvedAt: string | null) {
    return {
      id: id(n), caseId: id(n + 100), caseTitle: "강의실 준비 " + n, stepKey: seedStep.key, stepTitle: seedStep.title,
      dotKey: null, dotTitle: null, senderId: sent ? ids.operator : ids.staff, senderName: sent ? managerName : staffName,
      recipientId: sent ? ids.staff : ids.operator, recipientName: sent ? staffName : managerName,
      state: resolvedAt ? "resolved" : "answered", note: "비품 목록 요청", response: "목록을 보냈습니다.",
      requestedAt: "2026-12-15T05:00:00Z", answeredAt: "2026-12-16T08:00:00Z",
      resolvedAt, resolverName: resolvedAt ? (sent ? managerName : staffName) : null,
      canAnswer: false, canResolve: sent && !resolvedAt, canOpenCase: sent, files: [],
    };
  }
  const plans = [dot(811, false, midnight), dot(812, false, previous), dot(813, true, midnight), dot(814, true, previous)];
  const requests = [stage(821, false, null), stage(822, false, midnight), stage(823, false, previous),
    stage(824, true, null), stage(825, true, midnight), stage(826, true, previous)];
  const { commands } = await scenario(page, "operator", [], {
    dotPlanRpc: (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      const { p_plan_id } = route.request().postDataJSON();
      return route.fulfill({ json: { rows: plans.filter(plan => !p_plan_id || plan.id === p_plan_id) } });
    },
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 0 : rpc.endsWith("_help_v1") ? requests : [] }),
  });
  await page.goto(url);
  await openTodaySection(page, "완료 내역");
  await expect(page.locator(".today-finished .today-name")).toHaveText([plans[0].dotTitle, requests[1].caseTitle, requests[4].caseTitle]);
  await expect(page.locator(".today-finished")).not.toContainText(requests[2].caseTitle);
  await backToToday(page);
  await expect(page.locator(".today-cooperation")).toContainText(requests[3].caseTitle);
  await page.locator(".today-help-waiting > summary").click();
  await expect(page.getByRole("list", { name:"답변을 보낸 협조" })).toContainText(requests[0].caseTitle);
  await page.getByRole("button", { name: "협조 요청 보기", exact: true }).click();
  const panel = page.locator(".tt-panel");
  const row = (key: number) => panel.getByRole("listitem").filter({ has: page.locator('a[href*="' + id(key) + '"]') });
  for (const [tab, finishedDot, previousDot, answered, resolved, previousStage] of [
    ["받은 요청", 811, 812, 821, 822, 823], ["보낸 요청", 813, 814, 824, 825, 826],
  ] as const) {
    await panel.getByRole("button", { name: tab, exact: true }).click();
    await expect(row(finishedDot)).toContainText("점 업무 협조");
    await expect(row(resolved)).toContainText("단계 자료 요청");
    await expect(row(finishedDot)).toContainText("오늘 완료");
    await expect(row(resolved)).toContainText("오늘 완료");
    await expect(row(answered)).toBeVisible();
    await expect(row(answered)).not.toContainText("오늘 완료");
    await expect(row(previousDot)).toHaveCount(0);
    await expect(row(previousStage)).toHaveCount(0);
    await expect(panel.getByRole("listitem")).toHaveCount(3);
  }
  await page.clock.fastForward(125_000);
  await expect(page.locator("time[datetime]").first()).toHaveAttribute("datetime","2026-12-19");
  await expect(row(824)).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await panel.getByRole("button", { name: "받은 요청" }).click();
  await expect(row(821)).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  expect(commands).toEqual([]);
});
