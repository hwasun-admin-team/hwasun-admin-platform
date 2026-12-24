import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, scenario, staffName, openCalendarRecord } from "./staff-workflow-fixture";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";

for (const width of [320,1149]) test("점 업무의 날짜별 완료와 되돌리기 · " + width, async({page})=>{
  await page.setViewportSize({width,height:850});
  await scenario(page,"staff",[]);
  const date=seoulToday(), tomorrow=dutyDateAdd(date,1);
  const task:SharedDuty={
    id:activeId, title:"합성 반복 교구 확인", revision:1, dueOn:date, assigneeId:ids.staff,
    assigneeName:staffName,assignedByName:staffName,assignedByMe:true,assignedAt:date+"T00:00:00Z",
    completedByName:null,completedAt:null,completedOccurrences:{},visibility:"private",structure:null,
    calendar:{startOn:null,importance:"low",recurring:true,repeat:"daily",repeatRule:{until:tomorrow},color:null},
  };
  const writes:unknown[]=[];
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", async route=>{
    await route.fulfill({json:{canManage:false,actorName:staffName,actorTeam:"교육팀",assignees:[],tasks:[task]}});
  });
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route=>{
    const cmd=route.request().postDataJSON().p_command;
    expect(cmd).toMatchObject({op:"setOccurrenceDone",id:task.id,expectedRevision:task.revision,date});
    writes.push(cmd);
    task.revision!++;
    task.completedOccurrences=cmd.done ? {[date]:date+"T03:00:00Z"} : {};
    await route.fulfill({json:{id:task.id,revision:task.revision}});
  });
  await page.reload();
  const agenda=page.locator(".shared-duty-calendar-agenda");
  const action=agenda.locator(".duty-day-check button");
  await expect(action).toHaveText("이날 완료");
  await action.press("Enter");
  await expect(action).toHaveText("완료 취소");
  await page.reload();
  await expect(action).toHaveText("완료 취소");
  const drawer=await openCalendarRecord(page,task.title);
  await drawer.locator(".duty-day-check button").click();
  await expect(drawer.locator(".duty-day-check button")).toHaveText("이날 완료");
  expect(writes).toMatchObject([{date,done:true},{date,done:false}]);
  expect(await drawer.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});

test("320px 반복 점 업무 · 어제 체크 보존, 오늘 체크와 취소, 새로고침, 다음 회차 분리",async({page})=>{
  await page.setViewportSize({width:320,height:850});
  await scenario(page,"staff",[]);
  const date=seoulToday(), yesterday=dutyDateAdd(date,-1), tomorrow=dutyDateAdd(date,1);
  const at=date+"T03:00:00Z";
  const task:SharedDuty={
    id:activeId,title:"합성 퇴근 점검",revision:1,dueOn:yesterday,assigneeId:ids.staff,
    assigneeName:staffName,assignedByName:staffName,assignedByMe:true,assignedAt:yesterday+"T00:00:00Z",
    completedByName:null,completedAt:null,visibility:"private",completedOccurrences:{[yesterday]:at},
    occurrenceChecks:{[yesterday]:{0:at,1:at}},
    structure:{section:"점검",workType:null,checklist:["교실에 남은 사람이 없는지 점검하고 창문 닫기","소등"]
      .map(title=>({title,workType:null,childKind:"dot"}))},
    calendar:{startOn:null,importance:"low",recurring:true,repeat:"daily",repeatRule:{until:tomorrow},color:null},
  };
  const writes:unknown[]=[];
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", async route=>{
    await route.fulfill({json:{canManage:false,actorName:staffName,actorTeam:"교육팀",assignees:[],tasks:[task]}});
  });
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route=>{
    const cmd=route.request().postDataJSON().p_command;
    expect(cmd).toMatchObject({op:"setOccurrenceDone",id:task.id,expectedRevision:task.revision,date});
    writes.push(cmd);
    task.revision!++;
    if (cmd.checkIndex!==undefined) {
      const items=task.occurrenceChecks![date]??={};
      if (cmd.done) items[cmd.checkIndex]=at;
      else delete items[cmd.checkIndex];
    } else if (cmd.done) task.completedOccurrences![date]=at;
    else delete task.completedOccurrences![date];
    await route.fulfill({json:{id:task.id,revision:task.revision}});
  });
  await page.reload();
  const agenda=page.locator(".shared-duty-calendar-agenda .duty-day-check");
  const checks=agenda.getByRole("checkbox");
  await expect(agenda).toContainText("0/2");
  await expect(agenda.locator("button")).toBeDisabled();
  await checks.first().press("Space");
  await expect(agenda).toContainText("1/2");
  await page.reload();
  await expect(checks.first()).toBeChecked();
  await checks.last().click();
  await expect(agenda).toContainText("2/2");
  await agenda.locator("button").click();
  await expect(agenda.locator("button")).toHaveText("완료 취소");
  await page.reload();
  const drawer=await openCalendarRecord(page,task.title);
  await drawer.locator(".duty-day-check button").click();
  await expect(drawer.locator(".duty-day-check button")).toHaveText("이날 완료");
  await drawer.locator(".duty-day-items input").first().click();
  await expect(drawer.locator(".duty-day-items")).toContainText("1/2");
  await expect(drawer.locator(".duty-day-check button")).toBeDisabled();
  expect(await drawer.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.reload();
  await page.locator('[data-shared-calendar-date="'+tomorrow+'"]').click();
  await expect(agenda).toContainText("0/2");
  expect(task.completedOccurrences).toEqual({[yesterday]:at});
  expect(task.occurrenceChecks).toEqual({[yesterday]:{0:at,1:at},[date]:{1:at}});
  expect(writes).toHaveLength(5);
  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  const todayRow=page.locator(".today-stream .today-entry").filter({hasText:task.title}).first();
  await expect(todayRow.locator(".duty-day-items")).toContainText("1/2");
  await expect(todayRow.locator(".today-finish")).toHaveCount(0);
  await todayRow.getByRole("checkbox").first().click();
  await expect(todayRow.locator(".duty-day-items")).toContainText("2/2");
  await todayRow.getByRole("button",{name:task.title+" 오늘 완료"}).click();
  await expect.poll(()=>task.completedOccurrences?.[date]).toBe(at);
  await page.reload();
  await expect(page.locator(".today-stream .duty-day-items")).toHaveCount(0);
  expect(task.completedAt).toBeNull();
  expect(task.occurrenceChecks?.[tomorrow]).toBeUndefined();
  expect(writes).toHaveLength(7);
});

test("기간형 무시각 기본값, 역전 날짜와 점 업무 매일 반복 선택", async({page})=>{
  await scenario(page,"staff",[]);
  await page.locator('[data-shared-calendar-date="'+seoulToday()+'"]').click();
  await page.getByRole("button",{name:"띠 일정 등록",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"새 업무",exact:true});
  await enterSetting(dialog,"schedule");
  await expect(dialog.getByLabel("시작 시간",{exact:true})).toHaveValue("");
  await expect(dialog.getByLabel("종료 시간",{exact:true})).toHaveValue("");
  await dialog.getByLabel("마감일",{exact:true}).fill("2027-02-28");
  await dialog.getByLabel("시작일",{exact:true}).fill("2027-03-01");
  await expect(dialog.getByText("시작일은 마감일과 같거나 그보다 앞서야 합니다.")).toBeVisible();
  await dialog.getByLabel("시작일",{exact:true}).fill("2026-12-23");
  await expect(dialog.getByText("2026-12-23 – 2027-02-28 · 마감일 포함",{exact:true})).toBeVisible();
  await expect(dialog.getByLabel("시작 시간",{exact:true})).toHaveValue("");
  await dialog.getByLabel("시작일",{exact:true}).fill("");
  await applySetting(dialog);
  await dialog.getByRole("button",{name:"점 업무",exact:true}).click();
  await enterSetting(dialog,"schedule");
  await dialog.getByRole("switch",{name:"반복 업무로 표시"}).check();
  await expect(dialog.getByRole("combobox",{name:"반복 주기",exact:true})).toHaveValue("daily");
  await dialog.getByLabel("반복 종료일 (선택)").fill("2027-03-03");
  await expect(dialog.locator(".duty-repeat-preview")).toContainText("03.03");
});
