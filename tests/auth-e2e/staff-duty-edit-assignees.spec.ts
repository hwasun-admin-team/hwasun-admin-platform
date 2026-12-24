import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { activeId, activeTitle, managerName, openCalendarRecord, recordedAt, scenario, staffName } from "./staff-workflow-fixture";

const primary = {id:ids.staff,name:staffName,team:"교육팀"};
const manager = {id:ids.operator,name:managerName,team:null};
const colleague = {id:ids.applicant,name:"합성 공동 담당자",team:"교육팀"};
const other = {id:"98000000-0000-4000-8000-000000000097",name:"방학중교육프로그램담당자".repeat(4),team:"교육팀"};
const people = [primary,manager,colleague,other];

async function openDuty(page:Page, actor:"staff"|"operator", mode:"normal"|"retry"|"done"|"readonly"="normal") {
  const admin=actor==="operator", readOnly=mode==="readonly", done=mode==="done";
  const coworkers = readOnly ? [primary] : admin ? [manager,colleague] : [colleague];
  const lead = readOnly ? colleague : primary;
  const task = {id:activeId,title:activeTitle,assigneeId:lead.id,assigneeName:lead.name,assignedByName:managerName,
    assignedAt:recordedAt,visibility:"team",dueOn:seoulToday(),structure:null,completedAt:done ? recordedAt : null,
    completedByName:done ? staffName : null,coAssignees:coworkers,revision:4,
    metadata:{...emptyDutyMetadata,expenditure:true,amount:67000,memo:"예산과 일정은 유지"}};
  await scenario(page,actor,[]);
  const requests:{p_request_id:string;p_command:Record<string,unknown>}[]=[];
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1",route=>route.fulfill({json:{
    actorName:admin ? managerName : staffName,actorTeam:admin ? null : primary.team,canManage:admin,
    assignees:admin ? people : people.filter(person=>person.team===primary.team),tasks:[task]}}));
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1",route=>{
    const body=route.request().postDataJSON();
    requests.push(body);
    if (mode==="retry" && requests.length===1) return route.fulfill({status:503,json:{message:"unavailable"}});
    const cmd=body.p_command;
    Object.assign(task,{revision:5,title:cmd.title ?? task.title,assigneeId:cmd.assigneeId,
      assigneeName:people.find(person=>person.id===cmd.assigneeId)?.name,
      coAssignees:people.filter(person=>cmd.coAssigneeIds.includes(person.id))});
    return route.fulfill({json:{id:task.id,revision:5}});
  });
  await page.reload();
  const detail=await openCalendarRecord(page,activeTitle);
  const edit=detail.getByRole("button",{name:"기본 정보 변경",exact:true});
  const editor=page.getByRole("dialog",{name:"업무 수정",exact:true});
  if (readOnly) await expect(edit).toHaveCount(0);
  else await edit.click();
  return {editor,requests};
}

test("a primary edits coworkers at 320px, cancels just this setting, then retries an identical combined save", async ({page})=>{
  await page.setViewportSize({width:320,height:640});
  const {editor,requests}=await openDuty(page,"staff","retry");
  const name=editor.getByRole("textbox",{name:"업무 명",exact:true});
  await name.fill("합성 업무명 수정");
  await enterSetting(editor,"people");
  await expect(editor.getByRole("combobox",{name:"대표 담당자"})).toHaveCount(0);
  const before=editor.getByRole("checkbox",{name:/합성 공동 담당자/});
  const after=editor.getByRole("checkbox",{name:/방학중교육프로그램/});
  await expect(before).toBeChecked();
  await before.uncheck();
  await after.check();
  await after.press("Escape");
  await expect(name).toHaveValue("합성 업무명 수정");
  await enterSetting(editor,"people");
  await expect(before).toBeChecked();
  await expect(after).not.toBeChecked();
  await before.uncheck();
  await after.check();
  expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await applySetting(editor);
  const save=editor.getByRole("button",{name:"저장",exact:true});
  await save.click();
  const confirm=editor.getByRole("alertdialog",{name:"담당자 변경 확인"});
  await expect(confirm).toContainText(other.name);
  await expect(confirm.getByRole("button",{name:"계속 수정"})).toBeFocused();
  await confirm.getByRole("button",{name:"계속 수정"}).click();
  expect(requests).toHaveLength(0);
  await save.click();
  await confirm.getByRole("button",{name:"담당자 변경하고 저장"}).click();
  await editor.getByRole("button",{name:"같은 요청 다시 보내기"}).click();
  await expect(editor).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0].p_command).toEqual({op:"editDetails",id:activeId,childIndex:null,expectedRevision:4,
    title:"합성 업무명 수정",assigneeId:primary.id,coAssigneeIds:[other.id],expectedCoAssigneeIds:[colleague.id]});
});

test("a manager promotes a coworker, confirms the team scope and explicitly clears all other coworkers",async({page})=>{
  const {editor,requests}=await openDuty(page,"operator");
  await enterSetting(editor,"people");
  const lead=editor.getByRole("combobox",{name:"대표 담당자"});
  const share=editor.getByRole("combobox",{name:"공유 범위"});
  await expect(lead).toHaveValue(primary.id);
  await lead.selectOption(manager.id);
  await expect(share).toHaveValue("private");
  await lead.selectOption(colleague.id);
  await expect(editor.getByRole("checkbox",{name:/합성 공동 담당자/})).toHaveCount(0);
  await share.selectOption("team");
  await applySetting(editor);
  await editor.getByRole("button",{name:"저장",exact:true}).click();
  const confirm=editor.getByRole("alertdialog",{name:"담당자 변경 확인"});
  await expect(confirm).toContainText(staffName+" → "+colleague.name);
  await expect(confirm).toContainText("교육팀에");
  await confirm.getByRole("button",{name:"담당자 변경하고 저장"}).click();
  await expect.poll(()=>requests.length).toBe(1);
  expect(requests[0].p_command).toEqual({op:"editDetails",id:activeId,childIndex:null,expectedRevision:4,
    assigneeId:colleague.id,coAssigneeIds:[],expectedCoAssigneeIds:[manager.id,colleague.id].sort(),visibility:"team",expectedShareTeam:"교육팀"});
});

test("a coworker has no edit action",async({page})=>{
  const {requests}=await openDuty(page,"staff","readonly");
  expect(requests).toHaveLength(0);
});

test("completed duty participants remain read-only",async({page})=>{
  const {editor,requests}=await openDuty(page,"staff","done");
  await enterSetting(editor,"people");
  await expect(editor.getByText("담당자 · "+staffName+", "+colleague.name)).toBeVisible();
  await expect(editor.getByRole("checkbox")).toHaveCount(0);
  await expect(editor.getByRole("combobox",{name:"공유 범위"})).toBeDisabled();
  expect(requests).toHaveLength(0);
});
