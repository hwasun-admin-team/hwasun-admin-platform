import { expect, test, type Page, type Route } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { DutyShareCommand } from "../../src/shared-duty-share";
import type { SharedDutyList } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, activeTitle, managerName, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const additional = { id: ids.teacher, name: "합성 두 번째 직원", team: "행정팀" };
const existing = { id: ids.candidate, name: "합성 기존 공동 담당자", team: "교육팀" };

async function openShare(page: Page, options: {
  others?: SharedDutyList["assignees"];
  respond?: (route: Route, count: number) => Promise<void> | undefined;
} = {}) {
  const today = seoulToday();
  const recipient = { id: ids.applicant, name: "합성 공유 대상 직원", team: "행정팀" as const };
  const dot = { key: "check-brief", title: "제출 자료 점검", important: false, done: false };
  const stage = { ...seedStep, subtasks: [dot] };
  const another = { ...seedStep, key: "other-stage", title: "별도 진행 단계" };
  const work = { ...seedCase(false), dueOn: today, revision: 6, steps: [stage, another] };
  const commands: DutyShareCommand[] = [];
  const requestIds: string[] = [];
  await scenario(page, "operator", [work], {
    dotPlanRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      const args = route.request().postDataJSON();
      if (args.p_mode !== "case") return route.fulfill({ json: { rows: [] } });
      expect(args.p_case_id).toBe(activeId);
      return route.fulfill({ json: { rows: [{
        id: "98000000-0000-4000-8000-000000000099", caseId: activeId, dutyId: activeId,
        caseTitle: activeTitle, stepKey: stage.key, stepTitle: stage.title, dotKey: dot.key, dotTitle: dot.title,
        occurrenceOn: null, startOn: null, dueOn: null, requesterId: ids.staff, requesterName: staffName,
        assigneeId: ids.staff, assigneeName: staffName, note: "", response: "", done: false, revision: 4,
        canManage: true, canWork: false, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
      }] } });
    },
  });
  const list: SharedDutyList = {
    canManage: true, actorName: managerName, actorTeam: null,
    assignees: [{ id: ids.operator, name: managerName, team: null }, { id: ids.staff, name: staffName, team: "교육팀" },
      recipient, ...(options.others ?? [])],
    tasks: [{ id: activeId, title: activeTitle, assigneeId: ids.staff, assigneeName: staffName,
      assignedByName: managerName, assignedAt: recordedAt, dueOn: today, visibility: "private", revision: 3,
      completedAt: null, completedByName: null, structure: null, coAssignees: options.others?.includes(existing) ? [existing] : [] }],
  };
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.operator, p_view: "institution" });
    return route.fulfill({ json: list });
  });
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.operator, p_case_id: activeId });
    return route.fulfill({ json: { case: work, history: [], canEdit: false, canManage: true, workCompletedAt: null } });
  });
  await page.route("**/rest/v1/rpc/portal_staff_duty_share_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.operator, p_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/i) });
    commands.push(body.p_command);
    requestIds.push(body.p_request_id);
    return options.respond?.(route, commands.length) ?? route.fulfill({ json: { id: activeId } });
  });
  await page.reload();

  const area = page.getByRole("group", { name: "업무 범위", exact: true });
  await area.getByRole("button", { name: "공유 업무", exact: true }).click();
  const drawer = await openCalendarRecord(page, activeTitle);
  const shareButton = drawer.getByRole("region", { name: "업무 기본 정보", exact: true })
    .getByRole("button", { name: "업무 공유", exact: true });
  const share = page.getByRole("dialog", { name: "업무 공유", exact: true });
  await expect(shareButton.locator(".workflow-action-caption")).toHaveText("공유");
  await expect(shareButton.locator("svg")).toBeVisible();
  await shareButton.click();
  await expect(share).toBeVisible();
  const scope = share.getByRole("combobox", { name: "공유 범위", exact: true });
  const employees = share.getByRole("group", { name: "받는 직원", exact: true });
  return { share, shareButton, employees, scope, recipient, stage, another, today, dot, commands, requestIds };
}

test("a manager shares just a selected stage and can reassign one DOT in another employee's private duty", async ({ page }) => {
  const { share, shareButton, employees, scope, recipient, stage, another, today, dot, commands } = await openShare(page);
  await expect(employees.getByRole("checkbox")).toHaveCount(1);
  await employees.getByRole("checkbox", { name: new RegExp(recipient.name) }).check();
  await scope.selectOption({ label: "선택한 진행 단계" });
  await expect(share.getByRole("button", { name: "공유하기", exact: true })).toBeDisabled();
  await share.getByRole("checkbox", { name: new RegExp(stage.title) }).check();
  await expect(share.getByRole("checkbox", { name: another.title, exact: true })).not.toBeChecked();
  await share.getByLabel("전달 메모", { exact: true }).fill("선택한 단계만 검토해 주세요.");
  await share.getByRole("button", { name: "공유하기", exact: true }).click();
  await expect(share).toHaveCount(0);
  expect(commands).toEqual([{
    scope: "stages", dutyId: activeId, expectedRevision: 3, workflowRevision: 6, recipientId: recipient.id,
    stageKeys: [stage.key], assignUnowned: false, occurrenceOn: today, note: "선택한 단계만 검토해 주세요.",
  }]);

  await shareButton.click();
  await scope.selectOption({ label: "점 업무 하나 맡기기" });
  await employees.getByRole("radio", { name: new RegExp(recipient.name) }).check();
  await share.getByRole("combobox", { name: "진행 단계", exact: true }).selectOption(stage.key);
  await share.getByRole("combobox", { name: "맡길 점 업무", exact: true }).selectOption(dot.key);
  await expect(share).toContainText("현재 담당자 " + staffName + "의 배정을 선택한 직원에게 옮깁니다.");
  await share.getByRole("button", { name: "점 업무 맡기기", exact: true }).click();
  await expect(share).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[1]).toEqual({
    scope: "dot", dutyId: activeId, expectedRevision: 3, workflowRevision: 6, recipientId: recipient.id,
    stepKey: stage.key, dotKey: dot.key, planRevision: 4, occurrenceOn: null, note: "",
  });
});

test("whole sharing deduplicates staff and retries only the unconfirmed recipient with their original request ID", async ({page}) => {
  const { share, employees, recipient, commands, requestIds } = await openShare(page, {
    others: [additional, existing, additional],
    respond: (route, count) => count === 2 ? route.fulfill({json: {}}) : undefined,
  });
  await expect(share).toContainText("팀 공개 설정은 바뀌지 않습니다");
  await expect(share).toContainText("답변이나 자료 제출");
  await expect(employees.getByRole("checkbox")).toHaveCount(3);
  await expect(employees.getByRole("checkbox", {name: new RegExp(existing.name)})).toBeDisabled();
  await employees.getByRole("button", { name: "전체 선택" }).click();
  const send = share.getByRole("button", { name: "2명에게 공유하기" });
  await expect(send).toBeEnabled();
  await send.evaluate((node:HTMLButtonElement) => { node.click(); node.click(); });
  await expect(share.getByRole("alert")).toContainText("완료된 공유는 유지됩니다");
  expect(commands.map(row => row.recipientId)).toEqual([recipient.id, additional.id]);
  expect(commands.every(row => row.scope === "whole" && row.note === "")).toBe(true);
  expect(requestIds[0]).not.toBe(requestIds[1]);
  await share.getByRole("button", {name: "1명 다시 시도"}).click();
  await expect(share).toHaveCount(0);
  expect(commands).toHaveLength(3);
  expect(commands[2]).toEqual(commands[1]);
  expect(requestIds[2]).toBe(requestIds[1]);
});

test("multiple stage handoffs never assign unowned work or transfer a dot between recipients", async ({page}) => {
  const { share, employees, scope, stage, commands, recipient } = await openShare(page, { others:[additional] });
  await scope.selectOption("stages");
  await employees.getByRole("button", { name: "전체 선택" }).click();
  const assign = share.getByRole("checkbox", {name:/미완료 점 업무도 맡기기/});
  await expect(assign).toBeDisabled();
  await scope.selectOption("dot");
  await expect(employees.getByRole("radio")).toHaveCount(2);
  await expect(employees.getByRole("radio", {checked:true})).toHaveCount(0);
  await employees.getByRole("radio", {name:new RegExp(recipient.name)}).check();
  await scope.selectOption("stages");
  await assign.check();
  await expect(employees.getByRole("radio")).toHaveCount(2);
  await assign.uncheck();
  await employees.getByRole("button", { name: "전체 선택" }).click();
  await share.getByRole("checkbox", { name: new RegExp(stage.title) }).check();
  await share.getByLabel("전달 메모", { exact:true }).fill("합성 단계 메모");
  await share.getByRole("button", { name:"2명에게 공유하기" }).click();
  await expect(share).toHaveCount(0);
  expect(commands.map(row => row.recipientId)).toEqual([recipient.id, additional.id]);
  for (const row of commands) expect(row).toMatchObject({
    scope:"stages", stageKeys:[stage.key], assignUnowned:false, note:"합성 단계 메모",
  });
});

test("staff search keeps the chosen recipients and exposes a changed permission without expanding access", async ({page}) => {
  const others = Array.from({length:5}, (_, i) => ({ id:"98000000-0000-4000-8000-00000000010" + i, name:"다른 직원 " + i, team:"교육팀" }));
  const { share, employees, commands, recipient } = await openShare(page, {
    others: [additional, ...others],
    respond: (route, count) => count === 1 ? route.fulfill({status:403, json:{code:"42501",message:"staff_duty_share_recipient"}}) : undefined,
  });
  await page.setViewportSize({width:390, height:844});
  const search = employees.getByRole("searchbox");
  await search.fill("행정팀");
  await search.press("Enter");
  await employees.getByRole("button", {name:"검색 결과 선택"}).click();
  await search.fill("다른 직원");
  await expect(employees.getByRole("status")).toContainText("2명 선택");
  expect(await share.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await share.getByRole("button", {name:"2명에게 공유하기"}).click();
  await expect(share).toContainText("현재 공유할 수 없는 직원");
  await share.getByRole("button",{name:"완료한 공유 유지하고 닫기"}).click();
  expect(commands.map(row => row.recipientId)).toEqual([recipient.id, additional.id]);
  await expect(share).toHaveCount(0);
});
