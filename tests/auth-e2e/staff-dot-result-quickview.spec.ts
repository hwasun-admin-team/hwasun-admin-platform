import { expect, test } from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { dotAssignmentChanged, dotAssignmentHref, dotAssignmentOpened } from "../../src/workflow-dot-assignment-events";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, recordedAt, scenario, seedStep, staffName } from "./staff-workflow-fixture";

const id = "a1000000-0000-4000-8000-000000000001";
const attachment = {
  id: "a1000000-0000-4000-8000-000000000002", caseId: activeId, stepKey: seedStep.key, dotKey: "sample",
  name: "요청자가제공한원본.txt", uploadedAt: recordedAt, uploaderName: staffName,
  kind: "material", size: 18, mime: "text/plain", sha256: "1".repeat(64),
};
const result = { ...attachment, id: "a1000000-0000-4000-8000-000000000003", uploaderName: managerName,
  name: "제출한결과자료".repeat(12) + ".txt", canRecallSubmission: true };
const plan = {
  id, caseId: activeId, dutyId: activeId, caseTitle: "합성 자료 확인", stepKey: seedStep.key,
  stepTitle: seedStep.title, dotKey: "sample", dotTitle: "검수 결과 확인", occurrenceOn: null, startOn: null, dueOn: null,
  requesterId: ids.staff, requesterName: staffName, assigneeId: ids.operator, assigneeName: managerName,
  note: "원본을 확인해 주세요.", response: "검수했습니다.", done: true, revision: 4, canManage: true, canWork: true,
  metadata: emptyDutyMetadata, files: [result], sharedFiles: [attachment],
};
const stage = {
  id: "a1000000-0000-4000-8000-000000000004", caseId: activeId, caseTitle: "합성 전달 완료",
  stepKey: seedStep.key, stepTitle: seedStep.title, senderId: ids.staff, senderName: staffName,
  recipientId: ids.operator, recipientName: managerName, state: "resolved", note: "자료 요청", response: "",
  requestedAt: recordedAt, answeredAt: null, resolvedAt: recordedAt, resolverName: staffName,
  canAnswer: false, canResolve: false, canOpenCase: false, files: [],
};

test("점 업무 알림은 한 번 열리고, 320px에서 원본과 제출 파일을 구분해 보여 준다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await scenario(page, "staff", [], {
    dotPlanRpc: route => route.fulfill({ json: { rows: [plan] } }),
  });
  await page.goto("/" + dotAssignmentHref(id));
  const drawer = page.getByRole("dialog", { name: "점 업무 상세" });
  await expect(drawer).toHaveCount(1);
  await expect(page).not.toHaveURL(/dotAssignment=/);
  const source = drawer.getByRole("region", { name: "요청 내용과 원본" });
  const submitted = drawer.getByRole("region", { name: "제출 내용과 결과" });
  await expect(source).toContainText(plan.note);
  await expect(source).not.toContainText(result.name);
  await expect(source.getByRole("button", { name: attachment.name + " 다운로드" })).toBeVisible();
  await expect(submitted.getByRole("button", { name: result.name + " 다운로드" })).toBeVisible();
  await expect(submitted).toContainText(plan.response);
  await expect(submitted.getByRole("button", { name: /회수/ })).toHaveCount(0);
  expect(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await page.evaluate(event => window.dispatchEvent(new Event(event)), dotAssignmentChanged);
  await expect(drawer).toHaveCount(0);
  await page.goto("/?view=common-staff-duties&dotAssignment=invalid");
  await expect(page.getByRole("region", { name: "업무 캘린더" })).toBeVisible();
  await expect(page).not.toHaveURL(/dotAssignment=/);
  await expect(drawer).toHaveCount(0);
});

test("동일한 요청을 다시 열어도 작성 중인 답변은 유지하고 다른 요청으로 바꿀 때 확인한다", async ({ page }) => {
  const received = { ...plan, done: false, requesterId: ids.operator, requesterName: managerName,
    assigneeId: ids.staff, assigneeName: staffName, canManage: false, files: [], sharedFiles: [] };
  await scenario(page, "staff", [], {
    dotPlanRpc: route => route.fulfill({ json: { rows: [received] } }),
  });
  await page.goto("/" + dotAssignmentHref(id));
  const drawer = page.getByRole("dialog", { name: "점 업무 상세" });
  const input = drawer.getByLabel("수행 내용");
  await input.fill("작성 중인 회신");
  const open = (target: string) => page.evaluate(([event, detail]) =>
    window.dispatchEvent(new CustomEvent(event, { detail })), [dotAssignmentOpened, target]);
  await open(id);
  await expect(drawer.getByRole("alertdialog")).toHaveCount(0);
  await open(stage.id);
  await drawer.getByRole("button", { name: "계속 작성" }).press("Enter");
  await expect(input).toHaveValue("작성 중인 회신");
});

test("보낸 요청에서 완료 건을 다시 찾아 제출한 파일과 답변 없는 종료를 구분한다", async ({ page }) => {
  const summary = { ...plan, response: "", files: [], sharedFiles: [] };
  await scenario(page, "staff", [], {
    dotPlanRpc: route => route.fulfill({ json: { rows: [route.request().postDataJSON().p_mode === "one"
      ? { ...plan, response: "" } : summary] } }),
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 0 : [stage] }),
  });
  const box = page.getByRole("group", { name: "협조함", exact: true });
  await box.getByRole("button", { name: "보낸 요청", exact: true }).click();
  await box.getByRole("button", { name: "보낸 요청 필터" }).press("Enter");
  await box.getByRole("button", { name: "완료 2건", exact: true }).press("Enter");
  await expect(box).not.toContainText(result.name);
  await box.getByRole("button", { name: plan.dotTitle }).press("Enter");
  const detail = page.getByRole("region", { name: "협조 요청 상세" });
  await expect(detail).toContainText("파일만 제출했습니다.");
  await expect(detail).toContainText(result.name);
  await expect(detail).toContainText(attachment.name);
  await box.getByRole("button", { name: new RegExp(stage.caseTitle) }).press("Enter");
  await expect(detail).toContainText("별도로 제출한 내용이나 파일이 없습니다.");
  await expect(detail).not.toContainText(result.name);
});
