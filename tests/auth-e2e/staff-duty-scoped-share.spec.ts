import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { DutyShareCommand } from "../../src/shared-duty-share";
import type { SharedDutyList } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, activeTitle, managerName, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("a manager shares just a selected stage and can reassign one DOT in another employee's private duty", async ({ page }) => {
  const today = seoulToday();
  const recipient = { id: ids.applicant, name: "합성 공유 대상 직원", team: "행정팀" as const };
  const dot = { key: "check-brief", title: "제출 자료 점검", important: false, done: false };
  const stage = { ...seedStep, subtasks: [dot] };
  const another = { ...seedStep, key: "other-stage", title: "별도 진행 단계" };
  const work = { ...seedCase(false), dueOn: today, revision: 6, steps: [stage, another] };
  const commands: DutyShareCommand[] = [];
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
    assignees: [{ id: ids.operator, name: managerName, team: null }, { id: ids.staff, name: staffName, team: "교육팀" }, recipient],
    tasks: [{ id: activeId, title: activeTitle, assigneeId: ids.staff, assigneeName: staffName,
      assignedByName: managerName, assignedAt: recordedAt, dueOn: today, visibility: "private", revision: 3,
      completedAt: null, completedByName: null, structure: null }],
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
    return route.fulfill({ json: { id: activeId } });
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
  const employees = share.getByRole("combobox", { name: "받는 직원", exact: true });
  await expect(employees.locator("option")).toHaveText(["직원 선택", recipient.name + " · " + recipient.team]);
  await employees.selectOption(recipient.id);
  const scope = share.getByRole("combobox", { name: "공유 범위", exact: true });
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
  await employees.selectOption(recipient.id);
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
