import { expect, test } from "@playwright/test";
import { backToToday, openTodaySection } from "./today-menu.fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const url = "/?view=common-staff-duties&dutyWindow=today";
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");
const duty = (n: number, title: string) => ({
  ...seedCase(true), id: id(n), dutyId: id(n), title, dueOn: "2026-12-12",
});
const monday = "2026-12-13T15:00:00Z";

test.beforeEach(async ({page}) => {
  await page.clock.install({ time: new Date("2026-12-18T23:58:00+09:00") });
  await page.setViewportSize({ width: 320, height: 720 });
});

test("완료 기록을 요청할 때만 펼치고 실제 완료 시각으로 오늘과 이번 주를 정렬한다", async ({ page }) => {
  const parent = duty(901, "합성 교육과정별 신청서 검토 및 담당자별 출석 자료 정리");
  const prior = duty(902, "일요일 종료");
  const viewer = duty(903, "열람 전용 기록");
  const joint = { ...duty(904, "공동 교구 준비"), status: "open" as const, assigneeId: ids.operator };
  const child = "교실 배치 확인";
  const plan = {
    id: id(905), caseId: id(906), dutyId: id(906), caseTitle: "교육 준비", stepKey: seedStep.key,
    stepTitle: seedStep.title, dotKey: "check", dotTitle: "교재 수령", occurrenceOn: null, startOn: null, dueOn: null,
    requesterId: ids.operator, requesterName: managerName, assigneeId: ids.staff, assigneeName: staffName,
    done: true, completedAt: "2026-12-17T23:01:00Z", revision: 2, canManage: false, canWork: true,
    metadata: emptyDutyMetadata, note: "", response: "", files: [], sharedFiles: [],
  };
  function stage(n: number, sent: boolean, resolvedAt: string | null) {
    return {
      id: id(n), caseId: id(n + 20), caseTitle: "수업 확인 " + n, stepKey: seedStep.key, stepTitle: seedStep.title,
      dotKey: null, dotTitle: null, senderId: sent ? ids.staff : ids.operator, senderName: sent ? staffName : managerName,
      recipientId: sent ? ids.operator : ids.staff, recipientName: sent ? managerName : staffName,
      state: resolvedAt ? "resolved" : "answered", note: "비품 목록 요청", response: "목록을 보냈습니다.",
      requestedAt: "2026-12-14T02:00:00Z", answeredAt: "2026-12-15T05:00:00Z",
      resolvedAt, resolverName: resolvedAt ? (sent ? staffName : managerName) : null,
      canAnswer: false, canResolve: false, canOpenCase: sent, files: [],
    };
  }
  const received = stage(907, false, "2026-12-17T14:59:59Z");
  const reviewed = stage(908, true, "2026-12-18T02:00:00Z");
  const { commands } = await scenario(page, "staff", [parent, prior, viewer, joint], {
    calendarOverrides: new Map<string, Partial<SharedDuty>>([
      [parent.id, { completedAt: "2026-12-18T08:20:00Z", visibility: "private",
        structure: { section: "교육운영", workType: null, checklist: [{ title: child, workType: null }] },
        completedSubtasks: [{ index: 0, completedAt: monday, completedByName: staffName }] }],
      [prior.id, { completedAt: "2026-12-13T14:59:59Z" }],
      [viewer.id, { assigneeId: ids.operator, assignmentRole: "viewer", completedAt: "2026-12-18T07:00:00Z" }],
      [joint.id, { assignmentRole: "coassignee", coAssignees: [{ id: ids.staff, name: staffName }],
        personalCompletedAt: "2026-12-16T06:00:00Z" }],
    ]),
    dotPlanRpc: route => route.fulfill({ json: { rows: [plan] } }),
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 0 :
      rpc.endsWith("_help_v1") ? [received, reviewed, stage(909, false, null)] : [] }),
  });
  await page.goto(url);
  const history = page.locator(".today-finished");
  await expect(page.getByRole("button", {name: "메뉴 열기", exact:true})).toHaveAttribute("aria-expanded", "false");
  await expect(history).not.toBeVisible();
  await expect(history.getByRole("group")).toHaveCount(0);
  await openTodaySection(page, "완료 내역");
  await expect(history.getByRole("button", {name: "오늘 3건"})).toHaveAttribute("aria-pressed", "true");
  const names = history.locator(".today-name");
  await expect(names).toHaveText([parent.title, reviewed.caseTitle, plan.dotTitle]);
  await expect(history.locator("time")).toHaveText([/17:20$/, /11:00$/, /08:01$/]);
  const week = history.getByRole("button", { name: "이번 주 6건" });
  await week.press("Space");
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(names).toHaveText([parent.title, reviewed.caseTitle, plan.dotTitle, received.caseTitle, joint.title, child]);
  await expect(history.locator("time").last()).toHaveText(/12\/14.*00:00/);
  await expect(history.getByRole("link").filter({ hasText: child })).toHaveAttribute("href", /resultChild=0/);
  await expect(history.locator('a[href*="dotAssignment=' + plan.id + '"]')).toContainText(plan.dotTitle);
  await expect(history.locator('a[href*="stageHelp=' + received.id + '"]')).toContainText(received.caseTitle);
  await expect(history.locator('a[target="_blank"][rel~="noopener"]')).toHaveCount(6);
  expect(await history.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await history.getByRole("button", {name: "오늘 3건"}).click();
  await expect(names).toHaveCount(3);
  await backToToday(page);
  await expect(names).toHaveCount(0);
  expect(commands).toEqual([]);
});

test("오늘 완료가 없어도 이번 주는 조회할 수 있고 월요일 자정에 이전 주를 비운다", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-20T23:58:00+09:00"));
  const task = duty(910, "월요일에 마친 업무");
  const { commands } = await scenario(page, "staff", [task], {
    calendarOverrides: new Map([[task.id, { completedAt: monday }]]),
  });
  await page.goto(url);
  const history = page.locator(".today-finished");
  await openTodaySection(page, "완료 내역");
  await expect(history.getByRole("button", {name: "오늘 0건"})).toHaveAttribute("aria-pressed", "true");
  await expect(history).toContainText("오늘 완료한 업무가 없습니다.");
  await history.getByRole("button", { name: "이번 주 1건" }).click();
  await expect(history.locator(".today-name")).toHaveText(task.title);
  await page.clock.setFixedTime(new Date("2026-12-21T00:00:00+09:00"));
  await page.reload();
  await openTodaySection(page, "완료 내역");
  await history.getByRole("button", { name: "이번 주 0건" }).click();
  await expect(history).toContainText("이번 주에 완료한 업무가 없습니다.");
  expect(commands).toEqual([]);
});
