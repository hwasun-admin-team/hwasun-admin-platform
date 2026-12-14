import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { WorkflowFlowCommand, WorkflowHandoff } from "../../src/staff-workflow-flow";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const original = { ...seedCase(false), dueOn: seoulToday(), steps: [
  { ...seedStep, key:"prep", title:"합성 준비" }, seedStep,
] };
const sent: WorkflowHandoff = {
  id:"89000000-0000-4000-8000-000000000021", caseId:activeId, caseTitle:original.title,
  stepKey:seedStep.key, stepTitle:seedStep.title, senderId:ids.operator, senderName:managerName,
  recipientId:ids.staff, recipientName:staffName, note:"받은 메모는 자동 전달 금지", state:"sent", sentAt:recordedAt,
  respondedAt:null, responseNote:"", files:[{
    id:"89000000-0000-4000-8000-000000000024", name:"합성-점검.txt", kind:"material", stepKey:seedStep.key,
    caseId:activeId, mime:"text/plain", size:10, sha256:"d".repeat(64), uploadedAt:recordedAt, uploaderName:managerName,
    visibilityMode:"project", canManageAccess:true,
  }],
};
const restricted: WorkflowHandoff = {
  ...sent, id:"89000000-0000-4000-8000-000000000022", caseId:"89000000-0000-4000-8000-000000000023",
  caseTitle:"비공개 검수", stepTitle:"인계 범위", files:[],
};
const next = { id:"89000000-0000-4000-8000-000000000025", name:"합성 후속 담당자", team:"교육팀" };
const inbox = (page:Page) => page.getByRole("region", {name:"받은 업무 인계"});
const item = (page:Page, row:WorkflowHandoff) => inbox(page).locator('[data-inbox-handoff="' + row.id + '"]');

async function setup(page:Page, rows:WorkflowHandoff[]) {
  const writes:WorkflowFlowCommand[] = [];
  const data = await scenario(page, "staff", [original], { files:sent.files, flowRpc:async (route, rpc, actor) => {
    const args = route.request().postDataJSON();
    if (rpc.endsWith("command_v1")) {
      const command = args.p_command;
      writes.push(command);
      if (command.op === "send") {
        return route.fulfill({json:{id:"89000000-0000-4000-8000-000000000026"}});
      }
      const row = rows.find(entry => entry.id === command.handoffId && entry.recipientId === actor);
      expect(row?.state).toBe("sent");
      row!.state = command.op === "return" ? "returned" : "accepted";
      row!.respondedAt = recordedAt;
      row!.responseNote = command.note;
      return route.fulfill({json:{id:row!.id}});
    }
    return route.fulfill({json:{links:[], recipients:args.p_case_id ? [next] : [],
      handoffs:rows.filter(row => args.p_case_id ? row.caseId === args.p_case_id : row.recipientId === actor)}});
  }});
  return { ...data, writes };
}

test("searches received work, accepts it, forwards only that stage by explicit choice and opens it", async ({page}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({width:1149, height:909});
  const {writes, commands} = await setup(page, [{...sent}, {...restricted}]);
  const panel = inbox(page), card = item(page, sent);
  const search = panel.getByRole("searchbox", {name:"받은 인계 검색"});
  await search.fill("ㅈㄹ ㅎㅇ");
  await expect(item(page, restricted)).toHaveCount(0);
  await expect(card).toBeVisible();
  const forward = card.getByRole("button", {name:"다음 담당자에게 인계"});
  await expect(forward).toHaveCount(0);
  await card.getByRole("button", {name:"접수", exact:true}).click();
  await expect(card.locator(".workflow-inbox-state")).toHaveText("접수 완료");
  await expect(card.locator(".workflow-inbox-title")).toBeFocused();
  await forward.click();
  const dialog = page.getByRole("dialog", {name:"다음 담당자에게 인계"});
  await expect(dialog).toContainText(seedStep.title);
  await expect(dialog.getByRole("combobox", {name:"인계할 단계"})).toHaveCount(0);
  await expect(dialog.getByLabel("인계 메모")).toHaveValue("");
  await expect(dialog.getByRole("checkbox", {name:sent.files[0].name})).not.toBeChecked();
  await expect(dialog.getByRole("button", {name:"인계 보내기"})).toBeDisabled();
  await dialog.getByLabel("받는 담당자").selectOption(next.id);
  await dialog.getByLabel("인계 메모").fill("새로 입력한 메모");
  await dialog.getByRole("button", {name:"인계 보내기"}).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel).toContainText("다음 담당자에게 단계를 인계했습니다.");
  expect(writes).toEqual([{op:"accept", handoffId:sent.id, note:""},
    {op:"send", caseId:activeId, stepKey:seedStep.key, recipientId:next.id, note:"새로 입력한 메모", fileIds:[]}]);
  expect(commands).toEqual([]);
  await card.getByRole("button", {name:"원래 단계 열기"}).click();
  await expect(page).toHaveURL(/dutyStep=prior-custom/);
  await expect(page.locator('[data-workflow-step="prior-custom"]').first()).toBeVisible();
});

test("keeps a restricted transfer inside the inbox and submits a reason only on confirmation", async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  const {writes, commands} = await setup(page, [{...restricted}, {...sent}]);
  const panel = inbox(page), card = item(page, restricted);
  await card.getByRole("button", {name:restricted.caseTitle}).click();
  await expect(card).toContainText("인계받은 내용만 표시합니다");
  await expect(card.getByRole("button", {name:/원래 단계|다음 담당자/})).toHaveCount(0);
  await card.getByRole("button", {name:"보완 요청", exact:true}).click();
  const dialog = page.getByRole("dialog", {name:"인계 보완 요청"});
  await expect(dialog.getByRole("button", {name:"보완 요청 보내기"})).toBeDisabled();
  await dialog.getByLabel("보완 사유").fill("  자료 확인 부탁드립니다  ");
  expect(writes).toEqual([]);
  await dialog.getByRole("button", {name:"보완 요청 보내기"}).click();
  await expect(dialog).toHaveCount(0);
  await panel.getByLabel("인계 처리 상태").selectOption("returned");
  await expect(card.locator(".workflow-inbox-state")).toHaveText("보완 요청");
  await expect(item(page, sent)).toHaveCount(0);
  await panel.getByRole("searchbox", {name:"받은 인계 검색"}).fill("일치하지않음");
  await panel.getByRole("button", {name:"받은 인계 전체 보기"}).click();
  await expect(item(page, sent)).toBeVisible();
  expect(writes).toEqual([{op:"return", handoffId:restricted.id, note:"자료 확인 부탁드립니다"}]);
  expect(commands).toEqual([]);
});

test("explains how to receive a stage and rechecks accepted records before forwarding", async ({page}) => {
  const records:WorkflowHandoff[] = [];
  const {writes} = await setup(page, records);
  const panel = inbox(page);
  await panel.getByRole("button", {name:"받은 업무 인계"}).click();
  await expect(panel).toContainText("받은 인계가 없습니다.");
  await expect(panel.getByRole("button", {name:/인계 보내기|다음 담당자에게/})).toHaveCount(0);
  records.push({...sent, state:"accepted", respondedAt:recordedAt});
  await panel.getByRole("button", {name:"다시 조회"}).click();
  await item(page, sent).getByRole("button", {name:"다음 담당자에게 인계"}).click();
  const dialog = page.getByRole("dialog", {name:"다음 담당자에게 인계"});
  await dialog.getByLabel("받는 담당자").selectOption(next.id);
  records.length = 0;
  await dialog.getByRole("button", {name:"인계 보내기"}).click();
  await expect(dialog.getByRole("alert")).toContainText("인계 권한이 변경되었습니다.");
  expect(writes).toEqual([]);
});
