import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { dotAssignmentHref } from "../../src/workflow-dot-assignment-events";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, scenario, seedStep, staffName } from "./staff-workflow-fixture";

const sender = { id: ids.operator, name: managerName };
const worker = { id: ids.staff, name: staffName };
const base = {
  id: "a1300000-0000-4000-8000-000000000001", caseId: activeId, dutyId: activeId,
  caseTitle: "정기 점검", stepKey: seedStep.key, stepTitle: "진행", dotKey: "inspect",
  dotTitle: "대여 장비 반납 확인", occurrenceOn: null, startOn: "2026-12-18", dueOn: "2026-12-21",
  requesterId: sender.id, requesterName: sender.name, assigneeId: worker.id, assigneeName: worker.name,
  note: "반납 목록을 확인해 주세요.", response: "", done: false, revision: 4,
  canManage: false, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
};

async function openDetail(page: Page, width: number, fields: Partial<typeof base> & { materialRule?:{byOwner:boolean;perDay:boolean}; requestedBy?: typeof sender | null; completedAt?: string }) {
  await page.setViewportSize({ width, height: 909 });
  const plan = { ...base, ...fields };
  await scenario(page, "staff", [], {
    dotPlanRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      const { p_mode, p_plan_id } = route.request().postDataJSON();
      if (p_mode === "one") expect(p_plan_id).toBe(plan.id);
      return route.fulfill({ json: { rows: p_mode === "one" ? [plan] : [] } });
    },
  });
  await page.goto("/" + dotAssignmentHref(plan.id));
  const dialog = page.getByRole("dialog", { name: "점 업무 상세", exact: true });
  const detail = dialog.locator(".workflow-dot-detail");
  await expect(detail).toContainText(plan.dotTitle);
  const people = detail.locator('[aria-label="협조 참여자"]');
  return {
    dialog, detail, people,
    requester: people.locator('.dot-person[data-role="requester"]'),
    assignee: people.locator('.dot-person[data-role="assignee"]'),
    request: detail.getByRole("region", { name: "요청 내용과 원본" }),
    result: detail.getByRole("region", { name: "제출 내용과 결과" }),
  };
}

async function checkLayout(dialog: Locator, info: TestInfo, name: string) {
  await dialog.page().evaluate(() => document.fonts.ready.then(() => true));
  for (const element of [dialog, dialog.locator(".workflow-dot-detail"), dialog.locator('[aria-label="협조 참여자"]')]) {
    await expect(element).toBeVisible();
    expect(await element.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await dialog.screenshot({ path: info.outputPath("roles-" + name + ".png") });
}

for (const width of [1149, 320]) {
  test("대리 배정에서 요청자와 대표 담당자 및 내가 수행할 점 업무를 구분한다 · " + width, async ({ page }, info) => {
    const lead = "합성 대표 담당";
    const { dialog, detail, people, requester, assignee, request } = await openDetail(page, width, {
      requesterId: ids.applicant, requesterName: lead, requestedBy: sender,
    });
    await expect(requester).toContainText("요청자");
    await expect(requester).toContainText(sender.name);
    await expect(assignee).toContainText("협조 담당자");
    await expect(assignee).toContainText(worker.name);
    await expect(assignee).toHaveAttribute("data-self", "true");
    await expect(assignee.getByText("나", { exact: true })).toBeVisible();
    await expect(people.locator('.dot-person[data-self="true"]')).toHaveCount(1);
    await expect(detail).toContainText("대표 담당자");
    await expect(detail).toContainText(lead);
    await expect(request).toContainText(base.note);
    await expect(request).toContainText(sender.name);
    await expect(request).not.toContainText(lead);
    await expect(detail.getByRole("button", { name: "협조 배정 변경" })).toHaveCount(0);
    const complete = detail.getByRole("button", { name: "해당 업무 완료", exact: true });
    await expect(complete).toBeEnabled();
    await checkLayout(dialog, info, "delegated-" + width);
    const input = detail.getByLabel("수행 내용");
    await input.focus();
    await input.pressSequentially("draft");
    await expect(input).toBeFocused();
    await expect(complete).toBeDisabled();
    await expect(detail.getByRole("button", { name: "내용 제출", exact: true })).toBeEnabled();
  });
}

test("보낸 협조의 완료 내역에서 요청자와 실제 제출 내용을 확인한다", async ({ page }, info) => {
  const response = "장비 반납을 확인했습니다.";
  const { dialog, detail, requester, assignee, request, result } = await openDetail(page, 1149, {
    requesterId: worker.id, requesterName: worker.name, requestedBy: worker,
    assigneeId: sender.id, assigneeName: sender.name, canManage: true, done: true, response,
  });
  await expect(requester).toHaveAttribute("data-self", "true");
  await expect(requester).toContainText(worker.name);
  await expect(assignee).not.toHaveAttribute("data-self", "true");
  await expect(assignee).toContainText(sender.name);
  await expect(request).toContainText(base.note);
  await expect(result).toContainText(sender.name);
  await expect(result).toContainText(response);
  await expect(detail.getByRole("button", { name: "점 업무 완료 취소", exact: true })).toBeEnabled();
  await expect(detail.getByRole("button", { name: "협조 배정 취소", exact: true })).toBeDisabled();
  await expect(detail).toContainText("제출자가 수행 내용과 파일을 회수해야 합니다.");
  await expect(detail.getByRole("button", { name: /회수|내용 제출|파일 제출/ })).toHaveCount(0);
  await checkLayout(dialog, info, "sent");
});

test("완료된 내 협조에서 제출 방향, 완료 시각과 회수 범위를 확인한다", async ({ page }, info) => {
  const { dialog, detail, request, result } = await openDetail(page, 1149, {
    requestedBy: sender, done: true, canManage: true, response: "반납 대장과 수량을 대조했습니다.",
    completedAt: "2026-12-21T05:30:00Z", startOn: "2026-12-21",
  });
  await expect(detail.locator(".workflow-dot-assignment-hint strong")).toHaveText(base.dotTitle);
  await expect(detail.getByRole("button", { name: "협조 배정 취소", exact: true })).toHaveCount(0);
  await expect(detail).toContainText("캘린더 표시일");
  await expect(detail).not.toContainText("협조 마감");
  await expect(detail.locator("time")).toContainText("2:30");
  await expect(request.locator(".dot-route")).toContainText(sender.name);
  await expect(result.locator(".dot-route")).toContainText(sender.name);
  await expect(result.getByText("반납 대장과 수량을 대조했습니다.")).toBeVisible();
  await expect(detail.getByRole("textbox")).toHaveCount(0);
  await expect(detail.getByRole("button", {name:"완료 취소",exact:true})).toBeEnabled();
  await checkLayout(dialog, info, "received-done");
  await result.getByRole("button", {name:"제출 전체 회수"}).press("Enter");
  await expect(result.getByRole("button", {name:"회수 확인"})).toBeVisible();
  await result.getByRole("button", {name:"유지"}).press("Enter");
  await expect(detail.locator(".workflow-dot-assignment-hint strong")).toHaveText(base.dotTitle);
});

test("대표 담당자는 대리 요청을 자신이 보낸 것으로 표시하지 않는다", async ({page})=>{
  const { people, detail, request }=await openDetail(page,1149,{
    requestedBy: sender, requesterId:worker.id, requesterName:worker.name,
    assigneeId:ids.applicant, assigneeName:"합성 협조자", canManage:true,
  });
  await expect(people.locator(".dot-lead")).toContainText(worker.name+" (나)");
  await expect(request).toContainText(sender.name);
  await expect(detail).not.toContainText("보낸 협조");
  await expect(detail.getByRole("textbox")).toHaveCount(0);
});

test("동명이인과 긴 한글에서 관리 권한과 무관하게 사용자 ID로 내 역할을 표시한다", async ({ page }, info) => {
  const sameName = "합성교육지원담당".repeat(4);
  const { dialog, detail, requester, assignee, people } = await openDetail(page, 320, {
    requesterName: sameName, requestedBy: { ...sender, name: sameName }, assigneeName: sameName,
    canManage: true, done: true, response: "반납 목록을 전달했습니다.",
    dotTitle: "교육지원장비반납목록과인수인계확인서대조".repeat(3),
  });
  for (const person of [requester, assignee]) await expect(person).toContainText(sameName);
  await expect(people.locator('.dot-person[data-self="true"]')).toHaveCount(1);
  await expect(assignee).toHaveAttribute("data-self", "true");
  await expect(detail.getByRole("button", { name: "협조 배정 변경", exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "내용 제출", exact: true })).toHaveCount(0);
  await checkLayout(dialog, info, "same-name");
});

test("요청자 기록이 없는 과거 회차의 대표 담당자를 요청자로 추정하지 않는다", async ({ page }, info) => {
  const { dialog, detail, requester, assignee } = await openDetail(page, 1149, { requestedBy: null, done: true });
  await expect(requester).toContainText("기록 없음");
  await expect(requester).not.toContainText(base.requesterName);
  await expect(detail).toContainText("대표 담당자");
  await expect(detail).toContainText(base.requesterName);
  await expect(assignee).toHaveAttribute("data-self", "true");
  await checkLayout(dialog, info, "historical");
});

test("열람 전용 응답은 요청자 정보가 빠져도 내 역할이나 처리 버튼을 잘못 표시하지 않는다", async ({ page }, info) => {
  const { dialog, detail, people } = await openDetail(page, 320, {
    assigneeId: ids.applicant, assigneeName: "합성 동료", canWork: false, note: "",
  });
  await expect(people.locator('.dot-person[data-self="true"]')).toHaveCount(0);
  await expect(detail.getByRole("button", { name: /완료|제출|배정|일정 변경|회수/ })).toHaveCount(0);
  await expect(detail.getByRole("textbox")).toHaveCount(0);
  await checkLayout(dialog, info, "readonly");
});

test("요청자가 등록을 맡은 경우 협조 담당자에게 자료 등록을 요구하지 않는다",async({page})=>{
  const {detail}=await openDetail(page,320,{requestedBy:sender,materialRule:{byOwner:true,perDay:false}});
  await expect(detail).toContainText("자료 등록은 업무 담당자가 맡아요");
  await expect(detail.getByRole("button",{name:"자료 등록",exact:true})).toHaveCount(0);
  await expect(detail.getByRole("button",{name:"해당 업무 완료",exact:true})).toBeEnabled();
});
