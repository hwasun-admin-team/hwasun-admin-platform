import { test, expect } from "@playwright/test";
import { stageHelpChanged } from "../../src/staff-workflow-help-address";
import type { StageHelpRequest } from "../../src/staff-workflow-stage-help-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, recordedAt, scenario, seedStep, staffName } from "./staff-workflow-fixture";

test("협조함은 대화·받은 자료를 표시하고 회수된 자료와 메모는 숨긴다", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const attachment = {
    id: "501e1260-093a-4978-b97a-0128c6999073", caseId: activeId, kind: "material" as const,
    stepKey: seedStep.key, dotKey: null, name: "synthetic.txt", mime: "text/plain", size: 5,
    sha256: "1".repeat(64), uploadedAt: recordedAt, uploaderName: managerName,
  };
  const row: StageHelpRequest = {
    id: "501e1260-093a-4978-b97a-0128c6999072", caseId: activeId, caseTitle: "합성 현장체험학습 운영 결과 자료 및 첨부 서류 일괄 취합",
    stepKey: seedStep.key, stepTitle: seedStep.title, senderId: ids.staff, senderName: staffName,
    recipientId: ids.operator, recipientName: managerName, note: "합성 자료를 보내 주세요.", response: "합성 답변입니다.",
    state: "answered", requestedAt: recordedAt, answeredAt: recordedAt, resolvedAt: null, resolverName: null,
    files: [attachment], canAnswer: false, canResolve: true, canPostMessage: true, canOpenCase: false, replyRevision: 1,
  };
  const chat = {
    id: "501e1260-093a-4978-b97a-0128c6999074", helpId: row.id, senderId: ids.operator, senderName: managerName,
    body: "합성 대화 원문", createdAt: recordedAt, fileId: null,
  };
  const memo = { ...chat, id: "501e1260-093a-4978-b97a-0128c6999075", fileId: attachment.id, body: "합성 파일 메모" };
  await scenario(page, "staff", [], {
    helpRpc: (route, rpc) => {
      if (rpc.endsWith("_count_v1")) return route.fulfill({ json: 0 });
      return route.fulfill({ json: [row] });
    },
  });
  await page.route("**/rest/v1/rpc/portal_staff_workflow_help_messages_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({
      p_project_id: ids.project, p_expected_actor_id: ids.staff, p_help_id: row.id,
    });
    return route.fulfill({ json: [chat, memo] });
  });
  const inbox = page.getByRole("group", { name: "협조함", exact: true });
  await inbox.getByRole("button", { name: "보낸 요청", exact: true }).press("Enter");
  const request = inbox.getByRole("button", { name: new RegExp(row.caseTitle) });
  await request.focus();
  await expect(request).toContainText("자료 받음 1");
  await expect(request).toContainText("답변 받음");
  await expect(request).toContainText("대화 1");
  await expect(request).toContainText("파일 메모 1");
  await expect(request).toHaveAccessibleDescription(/자료 받음 1.*대화 1.*파일 메모 1/);
  const help = page.getByRole("button", { name: "도움말 · 협조함" });
  const guide = page.getByRole("dialog", { name: "협조함과 공유 업무" });
  await help.click();
  await expect(guide).toContainText(row.caseTitle);
  await expect(guide.locator('section[data-current="cooperation"]').getByText("내 업무 예시", { exact: true })).toBeVisible();
  await expect(guide).toContainText("보낸 요청 · 자료 요청 · 요청일");
  await expect(guide).toContainText("확인 완료");
  for (const text of [chat.body, memo.body, row.response, row.note, attachment.name, managerName, staffName]) await expect(guide).not.toContainText(text);
  await page.keyboard.press("Escape");
  await expect(help).toBeFocused();
  for (const privateText of [chat.body, memo.body, row.response, attachment.name]) await expect(inbox).not.toContainText(privateText);
  expect(await request.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  // A delayed response can still contain the old file's message. The new
  // request snapshot no longer permits it.
  Object.assign(row, { state: "requested", canResolve: false, files: [], response: "", answeredAt: null,
    replyRevision: 2, lastRecalledAt: "2026-12-01T06:31:00Z" });
  await page.evaluate(event => window.dispatchEvent(new Event(event)), stageHelpChanged);
  await expect(request).toContainText("회수 이력");
  await expect(request).toContainText("대화 1");
  await expect(request).not.toContainText("자료 받음");
  await expect(request).not.toContainText("파일 메모");
  await help.click();
  await expect(guide).toContainText("답변이 오면");
  await expect(guide).not.toContainText("확인 완료");
  await page.keyboard.press("Escape");
  await expect(request).not.toContainText("답변 받음");
});
