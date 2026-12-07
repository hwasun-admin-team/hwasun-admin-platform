import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario } from "./staff-workflow-fixture";

test("an employee with no general notifications page opens a personal stage request from their account badge", async ({ page }) => {
  const row = {
    id: "501e1260-093a-4978-b97a-0128c6999061", caseId: "737a57e7-0de0-4015-b7ae-5a19b28be58c",
    caseTitle: "합성 실물 구매", stepKey: "inspect", stepTitle: "실물 검수", dotKey: "photo", dotTitle: "검수 사진 확인",
    senderId: ids.operator, senderName: "합성 행정담당", recipientId: ids.staff, recipientName: "합성 교육담당",
    state: "requested", note: "보관함의 납품 사진을 보내 주세요.", response: "", requestedAt: "2026-12-02T00:00:00Z",
    answeredAt: null, resolvedAt: null, resolverName: null, files: [], canAnswer: true, canResolve: false, canOpenCase: false,
  };
  let inboxReads = 0;
  await scenario(page, "staff", [], { helpRpc: async (route, rpc) => {
    if (rpc.endsWith("_count_v1")) return route.fulfill({ json: 1 });
    const body = route.request().postDataJSON();
    if (!body.p_help_id && !body.p_case_id) inboxReads++;
    return route.fulfill({ json: [row] });
  } });
  const badge = page.getByRole("link", { name: "단계 자료 요청 알림 1건" });
  await expect(badge).toBeVisible();
  expect(inboxReads).toBe(0);
  await badge.click();
  const mailbox = page.getByRole("group",{name:"단계 자료 요청함",exact:true});
  await expect(mailbox).toHaveAttribute("open", "");
  await mailbox.getByRole("button", { name: /합성 실물 구매/ }).click();
  const request = page.getByRole("dialog", { name: "단계 자료 요청" });
  await expect(request).toContainText(row.note);
  await expect(request).toContainText(row.dotTitle);
  await expect(request.getByRole("link", { name: "업무 단계 열기" })).toHaveCount(0);
  await expect(page).toHaveURL(/stageHelp=501e1260/);
  await request.getByRole("button", { name: "닫기" }).click();
  await expect(request).toHaveCount(0);
  await expect(page).not.toHaveURL(/stageHelp=/);
});
