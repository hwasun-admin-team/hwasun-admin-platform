import { expect, test, type Page, type Route } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { DutyShareCommand } from "../../src/shared-duty-share";
import type { SharedDutyList } from "../../src/shared-staff-duty-api";
import type { StageHelpCommand } from "../../src/staff-workflow-stage-help-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, activeTitle, managerName, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const additional = { id: ids.teacher, name: "합성 두 번째 직원", team: "행정팀" };
const existing = { id: ids.candidate, name: "합성 기존 공동 담당자", team: "교육팀" };
const provider = { id: ids.instructor, name: "합성 자료 제공 담당자", team: "교육팀" };

async function openShare(page: Page, options: {
  others?: SharedDutyList["assignees"];
  response?: string;
  includeHint?: boolean;
  extraDots?: typeof seedStep.subtasks;
  respond?: (route: Route, count: number) => Promise<void> | undefined;
} = {}) {
  const today = seoulToday();
  const recipient = { id: ids.applicant, name: "합성 공유 대상 직원", team: "행정팀" as const };
  const hintedDot = { key: "check-list", title: "참석자 확인", evidenceHint: "서명된 참석 명부", important: false, done: false };
  const dot = { key: "check-brief", title: "제출 자료 점검", important: false, done: false };
  const stage = { ...seedStep, subtasks: [...(options.includeHint ? [hintedDot] : []), dot, ...(options.extraDots ?? [])] };
  const another = { ...seedStep, key: "other-stage", title: "별도 진행 단계" };
  const work = { ...seedCase(false), dueOn: today, revision: 6, steps: [stage, another] };
  const commands: DutyShareCommand[] = [];
  const requests: StageHelpCommand[] = [];
  const requestIds: string[] = [];
  await scenario(page, "operator", [work], {
    flowRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_flow_v1");
      const { p_case_id } = route.request().postDataJSON();
      return route.fulfill({ json: { links: [], handoffs: [], recipients: p_case_id === activeId
        ? [{ id: ids.operator, name: managerName, team: null }, provider] : [] } });
    },
    helpRpc: async (route, rpc) => {
      if (rpc === "portal_staff_workflow_help_count_v1") return route.fulfill({ json: 0 });
      if (rpc === "portal_staff_workflow_help_v1") return route.fulfill({ json: [] });
      expect(rpc).toBe("portal_staff_workflow_help_command_v1");
      const body = route.request().postDataJSON();
      expect(body.p_request_id).toMatch(/^[0-9a-f-]{36}$/i);
      requests.push(body.p_command);
      return route.fulfill({ json: { id: "98000000-0000-4000-8000-000000000098" } });
    },
    dotPlanRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      const args = route.request().postDataJSON();
      if (args.p_mode !== "case") return route.fulfill({ json: { rows: [] } });
      expect(args.p_case_id).toBe(activeId);
      return route.fulfill({ json: { rows: [{
        id: "98000000-0000-4000-8000-000000000099", caseId: activeId, dutyId: activeId,
        caseTitle: activeTitle, stepKey: stage.key, stepTitle: stage.title, dotKey: dot.key, dotTitle: dot.title,
        occurrenceOn: null, startOn: null, dueOn: null, requesterId: ids.staff, requesterName: staffName,
        assigneeId: ids.staff, assigneeName: staffName, note: "", response: options.response ?? "", done: false, revision: 4,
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
    .getByRole("button", { name: "업무 공유·협조", exact: true });
  const share = page.getByRole("dialog", { name: "업무 공유·협조", exact: true });
  await expect(shareButton.locator(".workflow-action-caption")).toHaveText("공유·협조");
  await expect(shareButton.locator("svg")).toBeVisible();
  await shareButton.click();
  await expect(share).toBeVisible();
  const choice = (name: string) => share.getByRole("button", { name, exact: true });
  const sharing = choice("공유");
  const cooperation = choice("협조");
  const stages = choice("단계·점 업무");
  await expect(sharing).toHaveAttribute("aria-pressed", "true");
  await expect(cooperation).toHaveAttribute("aria-pressed", "false");
  await expect(choice("업무 전체")).toHaveAttribute("aria-pressed", "true");
  const employees = share.getByRole("group", { name: /^(받는 직원|협조 담당자)$/ });
  return { share, shareButton, employees, sharing, cooperation, stages, choice, recipient, stage, another, today, dot, hintedDot, commands, requests, requestIds };
}

test("a manager shares just a selected stage and can reassign one DOT in another employee's private duty", async ({ page }) => {
  const { share, shareButton, employees, stages, cooperation, choice, recipient, stage, another, today, dot, commands } = await openShare(page);
  await expect(employees.getByRole("checkbox")).toHaveCount(1);
  const person = employees.getByRole("checkbox", { name: new RegExp(recipient.name) });
  await person.check();
  await stages.click();
  await expect(share.locator(".duty-share-description")).toContainText("공유 업무 보관함");
  await expect(share.locator(".duty-share-description")).not.toContainText("인계함");
  await expect(person).not.toBeChecked();
  await person.check();
  await expect(share.getByRole("button", { name: "공유하기", exact: true })).toBeDisabled();
  await share.getByRole("checkbox", { name: new RegExp(stage.title) }).check();
  await expect(share.getByRole("checkbox", { name: another.title, exact: true })).not.toBeChecked();
  await share.getByLabel("전달 메모", { exact: true }).fill("선택한 단계만 검토해 주세요.");
  await share.getByRole("button", { name: "공유하기", exact: true }).click();
  await expect(share).toHaveCount(0);
  expect(commands).toEqual([{
    scope: "stages", dutyId: activeId, expectedRevision: 3, workflowRevision: 6, recipientId: recipient.id,
    stageKeys: [stage.key], stageDotKeys: { [stage.key]: [dot.key] },
    assignUnowned: false, occurrenceOn: today, note: "선택한 단계만 검토해 주세요.",
  }]);

  await shareButton.click();
  await cooperation.click();
  await expect(cooperation).toHaveAttribute("aria-pressed", "true");
  await expect(choice("한 건 맡기기")).toHaveAttribute("aria-pressed", "true");
  await employees.getByRole("radio", { name: new RegExp(recipient.name) }).check();
  await share.getByRole("combobox", { name: "진행 단계", exact: true }).selectOption(stage.key);
  await share.getByRole("combobox", { name: "맡길 점 업무", exact: true }).selectOption(dot.key);
  const submitOnly = share.getByRole("radio", { name: "자료만 제출", exact: true });
  const complete = share.getByRole("radio", { name: "직접 완료 처리", exact: true });
  await expect(submitOnly).not.toBeChecked();
  await expect(complete).not.toBeChecked();
  await expect(share.locator('button[type="submit"]')).toBeDisabled();
  await complete.check();
  await expect(share).toContainText("현재 담당자 " + staffName + "의 배정을 선택한 직원에게 옮깁니다.");
  await expect(share.getByRole("textbox", { name: "요청 자료" })).toHaveCount(0);
  await share.getByLabel("전달 메모", { exact: true }).fill("확인 후 직접 완료해 주세요.");
  await share.getByRole("button", { name: "점 업무 맡기기", exact: true }).click();
  await expect(share).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[1]).toEqual({
    scope: "dot", dutyId: activeId, expectedRevision: 3, workflowRevision: 6, recipientId: recipient.id,
    stepKey: stage.key, dotKey: dot.key, planRevision: 4, occurrenceOn: null, note: "확인 후 직접 완료해 주세요.",
  });
});

test("an existing response can be left in place or knowingly reset by a confirmed transfer", async ({page}) => {
  const { share, employees, cooperation, recipient, stage, dot, commands } = await openShare(page, { response:"기존 검토 내용" });
  await cooperation.click();
  await employees.getByRole("radio", { name: new RegExp(recipient.name) }).check();
  await share.getByRole("combobox", { name:"진행 단계", exact:true }).selectOption(stage.key);
  await share.getByRole("combobox", { name:"맡길 점 업무", exact:true }).selectOption(dot.key);
  const complete = share.getByRole("radio", { name:"직접 완료 처리" });
  await complete.check();
  const confirm = share.getByRole("checkbox", { name:/기존 답변/ });
  const send = share.getByRole("button", { name:"점 업무 맡기기", exact:true });
  await expect(send).toBeDisabled();
  await share.getByRole("radio", { name:"자료만 제출" }).check();
  await expect(confirm).toHaveCount(0);
  await expect(share.getByRole("button", {name:"자료 요청 보내기"})).toBeEnabled();
  await complete.check();
  await confirm.check();
  await send.click();
  await expect(share).toHaveCount(0);
  expect(commands).toEqual([expect.objectContaining({scope:"dot", note:expect.stringContaining("점 업무 완료")})]);
});

test("a DOT material request on mobile sends the edited item and note to one employee without reassigning the DOT", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { share, employees, cooperation, recipient, stage, hintedDot, dot, commands } = await openShare(page, {includeHint:true});
  const requests: Extract<StageHelpCommand, {op: "request"}>[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_workflow_help_command_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({
      p_project_id: ids.project, p_expected_actor_id: ids.operator, p_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    });
    requests.push(body.p_command);
    return route.fulfill({ json: { id: "98000000-0000-4000-8000-000000000093" } });
  });
  await cooperation.click();
  await share.getByRole("combobox", { name: "진행 단계", exact: true }).selectOption(stage.key);
  const target = share.getByRole("combobox", { name: "맡길 점 업무", exact: true });
  await target.selectOption(hintedDot.key);
  await share.getByRole("radio", { name: "자료만 제출", exact: true }).check();
  const material = share.getByRole("textbox", { name: "요청 자료", exact: true });
  const send = share.getByRole("button", { name: "자료 요청 보내기", exact: true });
  await expect(send).toBeDisabled();
  await expect(material).toHaveValue(hintedDot.evidenceHint);
  await target.selectOption(dot.key);
  await expect(material).toHaveValue(dot.title);
  await employees.getByRole("radio", { name: new RegExp(recipient.name) }).check();
  await expect(share).not.toContainText("배정을 선택한 직원에게 옮깁니다");
  await expect(share.getByRole("button", { name: "점 업무 맡기기", exact: true })).toHaveCount(0);
  const note = "검수표에 서명한 뒤 PDF로 보내 주세요.";
  await share.getByLabel("전달 메모", { exact: true }).fill(note);
  await material.fill("  ");
  await expect(send).toBeDisabled();
  await material.fill("서명된 최종 검수표");
  await expect(send).toBeEnabled();
  await material.press("Enter");
  await expect(send).toBeEnabled();
  expect(requests).toHaveLength(0);
  expect(await share.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await send.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect(share).toHaveCount(0);
  expect(commands).toEqual([]);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    op: "request", caseId: activeId, stepKey: stage.key, dotKey: dot.key, recipientId: recipient.id,
    expectedDot: { title: dot.title, position: 2 }, material: "서명된 최종 검수표", note: expect.stringContaining(note),
  });
  expect(requests[0].note).toContain("[자료만 제출]");
  expect(requests[0].note).toContain("점 업무 완료는 기존 담당자가 처리합니다");
});

test("whole sharing deduplicates staff and retries only the unconfirmed recipient with their original request ID", async ({page}) => {
  const { share, employees, recipient, commands, requestIds } = await openShare(page, {
    others: [additional, existing, additional],
    respond: (route, count) => count === 2 ? route.fulfill({json: {}}) : undefined,
  });
  await expect(share).toContainText("팀 공개 설정은 바뀌지 않습니다");
  await expect(share.getByRole("button", {name:"협조", exact:true})).toBeEnabled();
  await expect(employees.getByRole("checkbox")).toHaveCount(3);
  await expect(employees.getByRole("checkbox", {name: new RegExp(existing.name)})).toBeDisabled();
  await employees.getByRole("button", { name: "전체 선택" }).click();
  const send = share.getByRole("button", { name: "2명에게 공유하기" });
  const summary = share.locator(".duty-share-handoff");
  await expect(summary).toContainText("공동 담당 추가");
  await expect(summary).toContainText(recipient.name + " (행정팀)");
  await expect(summary).toContainText(additional.name + " (행정팀)");
  await expect(summary).not.toContainText(existing.name);
  await expect(share).toContainText("팀 비공개 유지");
  expect(commands).toHaveLength(0);
  await expect(send).toBeEnabled();
  await send.evaluate((node:HTMLButtonElement) => { node.click(); node.click(); });
  await expect(share.getByRole("alert")).toContainText("완료된 공유는 유지됩니다");
  await expect(share.locator("li").filter({hasText:recipient.name})).toContainText("서버 저장 완료");
  await expect(share.locator("li").filter({hasText:additional.name})).toContainText("결과 확인 필요");
  await expect(share).toContainText("수신자의 열람이나 응답은 별도로 확인");
  expect(commands.map(row => row.recipientId)).toEqual([recipient.id, additional.id]);
  expect(commands.every(row => row.scope === "whole" && row.note === "")).toBe(true);
  expect(requestIds[0]).not.toBe(requestIds[1]);
  await share.getByRole("button", {name: "1명 다시 시도"}).click();
  await expect(share).toHaveCount(0);
  expect(commands).toHaveLength(3);
  expect(commands[2]).toEqual(commands[1]);
  expect(requestIds[2]).toBe(requestIds[1]);
});

test("a lost receipt cannot create a second request by editing the draft at 320px", async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  const {share, employees, commands, requestIds} = await openShare(page, {
    respond: (route, count) => count === 1 ? route.fulfill({json:{}}) : undefined,
  });
  await employees.getByRole("checkbox").press("Space");
  await expect(share).toContainText("공동 담당 추가");
  expect(await share.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await share.getByRole("button", {name:"공유하기", exact:true}).press("Enter");
  await expect(share.getByRole("alert")).toContainText("같은 요청으로 다시 시도하세요");
  await expect(share.getByRole("button",{name:"선택 수정"})).toHaveCount(0);
  expect(await share.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await share.getByRole("button",{name:"1명 다시 시도"}).press("Enter");
  await expect(share).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[1]).toEqual(commands[0]);
  expect(requestIds[1]).toBe(requestIds[0]);
});

test("multiple stage handoffs never assign unowned work or transfer a dot between recipients", async ({page}) => {
  const { share, employees, sharing, stages, cooperation, choice, stage, dot, commands, recipient } = await openShare(page, { others:[additional] });
  await stages.click();
  await expect(stages).toHaveAttribute("aria-pressed", "true");
  await employees.getByRole("button", { name: "전체 선택" }).click();
  const selectedStage = share.getByRole("checkbox", { name: stage.title, exact: true });
  await selectedStage.check();
  const memo = share.getByLabel("전달 메모", { exact: true });
  await memo.fill("합성 단계 메모");
  const assign = share.getByRole("checkbox", {name:/협조 담당자 지정/});
  await expect(assign).toHaveCount(0);
  await cooperation.click();
  await expect(employees.getByRole("radio")).toHaveCount(2);
  await expect(employees.getByRole("radio", {checked:true})).toHaveCount(0);
  await expect(memo).toHaveValue("");
  const person = employees.getByRole("radio", {name:new RegExp(recipient.name)});
  await person.check();
  await share.getByRole("combobox", { name: "진행 단계", exact: true }).selectOption(stage.key);
  const dotSelect = share.getByRole("combobox", { name: "맡길 점 업무", exact: true });
  await dotSelect.selectOption(dot.key);
  await memo.fill("다른 협조 메모");
  await choice("여러 건 맡기기").click();
  await expect(person).not.toBeChecked();
  await expect(memo).toHaveValue("");
  await choice("한 건 맡기기").click();
  await expect(person).toBeChecked();
  await expect(dotSelect).toHaveValue(dot.key);
  await expect(memo).toHaveValue("다른 협조 메모");
  await sharing.click();
  await expect(stages).toHaveAttribute("aria-pressed", "true");
  await expect(employees.getByRole("checkbox", {checked:true})).toHaveCount(2);
  await expect(selectedStage).toBeChecked();
  await expect(memo).toHaveValue("합성 단계 메모");
  await expect(share.locator(".duty-share-handoff")).toContainText("선택 내용 열람");
  await expect(share.locator(".duty-share-handoff")).toContainText("원본 파일은 보내지 않습니다");
  await expect(assign).toHaveCount(0);
  await share.getByRole("button", { name:"2명에게 공유하기" }).click();
  await expect(share).toHaveCount(0);
  expect(commands.map(row => row.recipientId)).toEqual([recipient.id, additional.id]);
  for (const row of commands) expect(row).toMatchObject({
    scope:"stages", stageKeys:[stage.key], stageDotKeys:{[stage.key]:["check-brief"]}, assignUnowned:false, note:"합성 단계 메모",
  });
});

const extraDots = [
  { key: "priority", title: "우선순위 정하기", important: false, done: false },
  { key: "schedule", title: "담당자별로 겹치는 일정을 확인하고 조정할 점검 날짜를 검토하기", important: false, done: false },
  { key: "draft", title: "로드맵 초안 작성하기", important: false, done: false },
  { key: "finished", title: "부서별 요청 모으기", important: false, done: true },
];

test("a stage can share two of five DOTs with multiple staff and retry the exact subset", async ({page}) => {
  const { share, stages, stage, employees, commands, requestIds } = await openShare(page, {
    others: [additional], extraDots, respond: (route, count) => count === 2 ? route.fulfill({json:{}}) : undefined,
  });
  await stages.click();
  await employees.getByRole("button", { name: "전체 선택" }).click();
  const header = share.getByRole("checkbox", {name:stage.title, exact:true});
  await header.check();
  const group = share.getByRole("group", {name:stage.title + " 점 업무"});
  await expect(group.getByRole("checkbox", {checked:true})).toHaveCount(5);
  for (const title of ["제출 자료 점검", extraDots[1].title, extraDots[3].title]) {
    await group.getByRole("checkbox", {name:title}).uncheck();
  }
  await expect(header).toHaveJSProperty("indeterminate", true);
  await expect(share).toContainText("점 업무 2/5개");
  await expect(share.getByRole("checkbox", {name:/협조 담당자 지정/})).toHaveCount(0);
  await share.getByRole("button", { name: stage.title + " 점 업무 접기" }).click();
  await expect(group).toBeHidden();
  await share.getByRole("button", {name:"2명에게 공유하기"}).click();
  await share.getByRole("button", {name:"1명 다시 시도"}).click();
  await expect(share).toHaveCount(0);
  expect(commands).toHaveLength(3);
  for (const command of commands) expect(command).toMatchObject({
    stageKeys:[stage.key], stageDotKeys:{[stage.key]:["priority","draft"]}, assignUnowned:false,
  });
  expect(requestIds[1]).toBe(requestIds[2]);
});

test("keyboard partial sharing preserves a draft and includes an empty stage without assigning work", async ({page}) => {
  const { share, stages, stage, another, employees, commands } = await openShare(page, {extraDots});
  await page.setViewportSize({width:360,height:740});
  await stages.click();
  await employees.getByRole("checkbox").check();
  await share.getByRole("button", {name:stage.title + " 점 업무 펼치기"}).press("Enter");
  const group = share.getByRole("group", {name:stage.title + " 점 업무"});
  const chosen = group.getByRole("checkbox", {name:extraDots[1].title});
  await chosen.press("Space");
  await expect(chosen).toBeFocused();
  const assign = share.getByRole("checkbox", {name:/협조 담당자 지정/});
  await expect(assign).toHaveCount(0);
  await chosen.uncheck();
  await expect(share.getByRole("button", {name:"공유하기"})).toBeDisabled();
  await expect(assign).toHaveCount(0);
  await chosen.check();
  await share.getByRole("checkbox", {name:another.title, exact:true}).check();
  await expect(assign).toHaveCount(0);
  const memo = share.getByLabel("전달 메모");
  await memo.fill("일정만 점검해 주세요.");
  await memo.press("Escape");
  await share.getByRole("button", {name:"계속 작성"}).click();
  await expect(memo).toHaveValue("일정만 점검해 주세요.");
  await expect(chosen).toBeChecked();
  expect(await share.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(share.getByRole("button", {name:"선택한 업무 맡기기"})).toHaveCount(0);
  await share.getByRole("button", {name:"공유하기", exact:true}).click();
  await expect(share).toHaveCount(0);
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({
    stageDotKeys:{[stage.key]:["schedule"],[another.key]:[]}, assignUnowned:false, note:"일정만 점검해 주세요.",
  });
});

test("batch cooperation assigns only the selected unfinished, unassigned dots to one employee", async ({page}) => {
  const { share, cooperation, choice, stage, employees, commands, requests, recipient, today, dot } =
    await openShare(page, { others: [additional], extraDots });
  await cooperation.click();
  const batch = choice("여러 건 맡기기");
  await batch.click();
  await expect(share.locator(".duty-share-description")).toContainText("공유 업무 보관함");
  await expect(share.locator(".duty-share-description")).not.toContainText("인계함");
  await expect(batch).toHaveAttribute("aria-pressed", "true");
  await expect(employees.getByRole("radio")).toHaveCount(2);
  await expect(employees.getByRole("checkbox")).toHaveCount(0);
  await expect(employees.getByRole("button", {name: "전체 선택"})).toHaveCount(0);
  await employees.getByRole("radio", { name: new RegExp(additional.name) }).check();
  await employees.getByRole("radio", { name: new RegExp(recipient.name) }).check();
  await expect(employees.getByRole("radio", {checked: true})).toHaveCount(1);
  const header = share.getByRole("checkbox", { name: stage.title, exact: true });
  await header.check();
  const group = share.getByRole("group", {name: stage.title + " 점 업무"});
  for (const title of [dot.title, extraDots[3].title]) {
    const unavailable = group.getByRole("checkbox", { name: title });
    await expect(unavailable).toBeDisabled();
    await expect(unavailable).not.toBeChecked();
  }
  await expect(group.getByRole("checkbox", {checked:true})).toHaveCount(3);
  await group.getByRole("checkbox", { name: extraDots[1].title }).uncheck();
  await expect(header).toHaveJSProperty("indeterminate", true);
  await expect(share.getByRole("checkbox", {name:/협조 담당자 지정/})).toHaveCount(0);
  await share.getByLabel("전달 메모", {exact:true}).fill("두 건을 처리해 주세요.");
  await choice("선택한 업무 맡기기").click();
  await expect(share).toHaveCount(0);
  expect(commands).toEqual([{
    scope: "stages", dutyId: activeId, expectedRevision: 3, workflowRevision: 6, recipientId: recipient.id,
    stageKeys: [stage.key], stageDotKeys: { [stage.key]: ["priority", "draft"] },
    assignUnowned: true, occurrenceOn: today, note: "두 건을 처리해 주세요.",
  }]);
  expect(requests).toHaveLength(0);
});

test("material requests use the case directory and help command without sharing or assigning work", async ({page}) => {
  const { share, cooperation, choice, stage, employees, commands, requests } = await openShare(page, { extraDots });
  await cooperation.click();
  const help = choice("답변·자료 요청");
  await help.click();
  await expect(help).toHaveAttribute("aria-pressed", "true");
  await share.getByRole("combobox", {name: "요청 단계", exact: true}).selectOption(stage.key);
  const recipients = share.getByRole("group", {name: "요청받을 직원", exact: true});
  await recipients.getByRole("button", {name:"담당자 추가"}).click();
  await expect(recipients.getByRole("checkbox")).toHaveCount(1);
  await expect(employees).toHaveCount(0);
  await expect(choice("공유하기")).toHaveCount(0);
  await expect(choice("점 업무 맡기기")).toHaveCount(0);
  await recipients.getByRole("checkbox", {name: new RegExp(provider.name)}).check();
  const send = choice("요청 보내기");
  const target = extraDots[1];
  await page.setViewportSize({width:360,height:740});
  await share.locator(`input[name="help-dots"][value="${target.key}"]`).check();
  await expect(share.getByText("3번 점 업무 · " + target.title, {exact:true}).filter({visible:true})).toBeVisible();
  expect(await share.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(send).toBeDisabled();
  await share.getByLabel("요청할 자료", {exact:true}).fill("검토용 초안");
  await share.getByLabel("요청 내용", {exact:true}).fill("초안을 첨부해 주세요.");
  await send.click();
  await expect(share).toHaveCount(0);
  expect(requests).toEqual([{
    op: "request", caseId: activeId, stepKey: stage.key, recipientId: provider.id,
    dotKey: target.key, expectedDot: { title: target.title, position: 3 },
    material: "검토용 초안", note: "초안을 첨부해 주세요.",
  }]);
  expect(commands).toHaveLength(0);
});

test("switching help targets protects both the request and an inactive sharing draft", async ({page}) => {
  const { share, sharing, stages, cooperation, choice, stage, another, dot, commands, requests } = await openShare(page);
  await stages.click();
  const memo = share.getByLabel("전달 메모", {exact:true});
  await memo.fill("아직 보내지 않은 공유 메모");
  await cooperation.click();
  await choice("답변·자료 요청").click();
  const step = share.getByRole("combobox", {name:"요청 단계", exact:true});
  await step.selectOption(stage.key);
  await share.locator(`input[name="help-dots"][value="${dot.key}"]`).check();
  await share.getByRole("button", {name:"담당자 추가",exact:true}).click();
  await share.getByRole("checkbox", {name:new RegExp(provider.name)}).check();
  const note = share.getByRole("textbox", {name:"요청 내용", exact:true});
  await note.fill("확인한 결과를 알려 주세요.");
  await choice("여러 건 맡기기").click();
  const confirm = share.getByRole("alertdialog");
  await confirm.getByRole("button", {name:"계속 작성"}).click();
  await expect(note).toHaveValue("확인한 결과를 알려 주세요.");
  await step.selectOption(another.key);
  await confirm.getByRole("button", {name:"답변·자료 요청 보내기"}).click();
  await expect(confirm).toHaveCount(0);
  await expect(step).toHaveValue(another.key);
  await expect(note).toHaveValue("");
  await choice("취소").click();
  await confirm.getByRole("button", {name:"계속 작성"}).click();
  await sharing.click();
  await stages.click();
  await expect(memo).toHaveValue("아직 보내지 않은 공유 메모");
  expect(commands).toHaveLength(0);
  expect(requests).toMatchObject([{op:"request", stepKey:stage.key, dotKey:dot.key, note:"확인한 결과를 알려 주세요."}]);
});

test("a failed share can be edited without broadening the selection or losing its note", async ({page}) => {
  const { share, stages, stage, employees, commands } = await openShare(page, {
    extraDots, respond: (route,count) => count === 1 ? route.fulfill({status:400,json:{code:"22023",message:"staff_duty_share_note_too_long"}}) : undefined,
  });
  await stages.click();
  await employees.getByRole("checkbox").check();
  await share.getByRole("checkbox", {name:stage.title,exact:true}).check();
  const group = share.getByRole("group", {name:stage.title + " 점 업무"});
  const omitted = group.getByRole("checkbox", {name:"우선순위 정하기"});
  await omitted.uncheck();
  await expect(share.getByRole("checkbox", {name:/협조 담당자 지정/})).toHaveCount(0);
  await share.getByLabel("전달 메모").fill("확인 바랍니다.");
  await share.getByRole("button", {name:"공유하기"}).click();
  await expect(share).toContainText("2,000자");
  await share.getByRole("button", {name:"선택 수정"}).click();
  await expect(omitted).not.toBeChecked();
  await expect(share.getByLabel("전달 메모")).toHaveValue("확인 바랍니다.");
  await share.getByRole("button", {name:"공유하기"}).click();
  await expect(share).toHaveCount(0);
  expect(commands[1]).toEqual(commands[0]);
});

test("a long stage list cannot silently lose titles and can be narrowed before sending", async ({page}) => {
  const longDots = Array.from({length:10}, (_, i) => ({
    key:"long-" + i, title: i + " " + "가".repeat(198), done:false, important:false,
  }));
  const {share, stages, employees, stage, commands} = await openShare(page, {extraDots:longDots});
  await stages.click();
  await employees.getByRole("checkbox").check();
  await share.getByRole("checkbox", {name:stage.title, exact:true}).check();
  const send = share.getByRole("button", {name:"공유하기", exact:true});
  await expect(share.getByRole("alert")).toContainText("2,000자");
  await expect(send).toBeDisabled();
  await share.getByRole("checkbox", {name:longDots[0].title}).uncheck();
  await expect(send).toBeEnabled();
  await expect(share.getByRole("alert")).toHaveCount(0);
  expect(commands).toHaveLength(0);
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
  await expect(share.locator("li").filter({hasText:recipient.name})).toContainText("처리 실패");
  await share.getByRole("button",{name:"완료한 공유 유지하고 닫기"}).click();
  expect(commands.map(row => row.recipientId)).toEqual([recipient.id, additional.id]);
  await expect(share).toHaveCount(0);
});

test("공유 전 역할, 팀 공개 범위와 제출 조건을 확인한다",async({page})=>{
  const {share,choice,employees,recipient,cooperation,stage,requests,commands}=await openShare(page,{others:[existing]});
  await page.setViewportSize({width:320,height:750});
  await employees.getByRole("checkbox",{name:new RegExp(recipient.name)}).check();
  const preview=share.getByRole("region",{name:"전달 내용 확인"});
  await expect(preview).toContainText("공동 담당 추가");
  await expect(preview).toContainText(recipient.name);
  await expect(preview).toContainText("새 첨부 없음");
  await expect(preview).toContainText("팀 비공개 유지");
  await cooperation.click();
  await choice("답변·자료 요청").click();
  await share.getByLabel("요청 단계").selectOption(stage.key);
  await choice("담당자 추가").click();
  await share.getByRole("checkbox",{name:new RegExp(provider.name)}).check();
  await share.getByRole("checkbox",{name:"단계 전체"}).check();
  await share.getByLabel("요청할 자료").fill("이번 회차 출석 확인서");
  await share.getByLabel("제출 형식").fill("서명한 PDF");
  await share.getByLabel("제출 기한").fill("2099-12-30");
  await expect(share.locator(".help-delivery-count")).toContainText("서명한 PDF");
  await expect(share.locator(".help-delivery-count")).toContainText("교육팀");
  await expect(share.locator(".workflow-help-compose")).toBeVisible();
  expect(await share.locator(".workflow-help-compose").evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await choice("요청 보내기").press("Enter");
  await expect(share).toBeHidden();
  expect(requests).toMatchObject([{format:"서명한 PDF",dueOn:"2099-12-30",recipientId:provider.id,stepKey:stage.key}]);
  expect(commands).toHaveLength(0);
});
test("공유를 해제하기 전에 담당·공유 편집 화면으로 연결한다",async({page})=>{
  const {choice,share,commands}=await openShare(page,{others:[existing]});
  await choice("공동 담당·팀 공유 변경 또는 해제").press("Enter");
  await expect(share).toBeHidden();
  await expect(page.getByRole("checkbox",{name:new RegExp(existing.name)})).toBeChecked();
  expect(commands).toHaveLength(0);
});
