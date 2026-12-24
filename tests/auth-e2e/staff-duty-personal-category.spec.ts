import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { catalog, groups } from "../../src/administration-catalog";
import { seoulToday } from "../../src/directory-presentation";
import { dutyBoardPlan } from "../../src/staff-duty-board-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { dutyFixture } from "../staff-duty-fixture";
import { replyRolePageRead } from "../role-page-fixture";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { managerName, scenario, staffName } from "./staff-workflow-fixture";

const education = "교육운영", finance = "예산·회계";
const mine = {id:"assigned",title:"평생교육 프로그램 점검",roleId:"educator",domainId:"education"};
const often = {id:"often",title:"출석 자료 확인",roleId:null,domainId:"education"};
const sometimes = {id:"sometimes",title:"방학 일정 정리",roleId:null,domainId:"education"};
const once = {id:"once",title:"가정 통신문 작성",roleId:null,domainId:"education"};
const otherRole = {id:"lead",title:"팀장 전용 편성 검토",roleId:"education",domainId:"education"};
const restricted = {id:"finance",title:"예산 집행 내역 확인",roleId:null,domainId:"finance"};

async function registration(page:Page, actor:"staff"|"operator") {
  const admin=actor==="operator";
  const plan=dutyBoardPlan(dutyFixture(once,otherRole,sometimes,restricted,often,mine));
  const board={plan,revision:randomUUID(),updatedAt:new Date().toISOString()};
  const today=seoulToday();
  const tasks=[once,sometimes,sometimes,often,often,often,often].map((row,i)=>({
    id:randomUUID(),title:row.title,assigneeId:ids.staff,assigneeName:staffName,assignedByName:staffName,
    assignedByMe:!admin,assignedAt:new Date(Date.now()-(i+1)*86_400_000).toISOString(),
    dueOn:today,visibility:"private",completedAt:null,completedByName:null,revision:1,
    boardSource:{taskId:row.id,itemId:null},structure:{section:education,workType:null,checklist:[]},
  }));
  const commands:object[]=[];
  await scenario(page,actor,[]);
  await page.route("**/rest/v1/rpc/portal_staff_duty_board_get_v1",route=>route.fulfill({json:{board}}));
  await page.route("**/rest/v1/rpc/portal_staff_duty_defaults_get_v1",route=>route.fulfill({json:{
    role:admin ? "operator" : "education",boardRoleId:admin ? "director" : "educator",overrides:[],
  }}));
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1",route=>route.fulfill({json:{
    canManage:admin,actorName:admin ? managerName : staffName,actorTeam:admin ? null : "교육팀",
    assignees:[{id:ids.staff,name:staffName,team:"교육팀"},...(admin ? [{id:ids.operator,name:managerName,team:null}] : [])],
    tasks:!admin || route.request().postDataJSON().p_view==="institution" ? tasks : [],
  }}));
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1",route=>{
    commands.push(route.request().postDataJSON().p_command);
    return route.fulfill({json:{id:randomUUID(),revision:1}});
  });
  await page.reload();
  await page.getByRole("button",{name:"이 날짜에 업무 등록",exact:true}).click();
  const form=page.getByRole("dialog",{name:"새 업무",exact:true});
  const name=form.getByRole("textbox",{name:"업무 명",exact:true});
  const section=form.getByRole("combobox",{name:"대분류(선택)",exact:true});
  const middle=form.getByRole("combobox",{name:"중분류 선택하기",exact:true});
  const shortcuts=form.getByRole("group",{name:"내 분류 바로 선택",exact:true});
  return {form,name,section,middle,shortcuts,commands};
}

test("직원이 접근할 수 있는 분류만 표시하고 직접 배정과 사용 횟수 순으로 세 개까지 추천한다",async({page})=>{
  await page.setViewportSize({width:320,height:720});
  const {form,name,section,middle,shortcuts,commands}=await registration(page,"staff");
  const authored="1월 프로그램 준비 현황 정리";
  await name.fill(authored);
  await enterSetting(form,"classification");
  const buttons=shortcuts.getByRole("button");
  await expect(buttons).toHaveCount(3);
  for (const [index,row] of [mine,often,sometimes].entries()) {
    await expect(buttons.nth(index)).toHaveAccessibleName(education+" › "+row.title);
  }
  await expect(section.getByRole("option",{name:finance,exact:true})).toHaveCount(0);
  await section.selectOption({label:education});
  await expect(middle.locator('option[value="'+mine.id+'"]')).toHaveCount(1);
  await expect(middle.locator('option[value="'+once.id+'"]')).toHaveCount(1);
  await expect(middle.getByRole("option",{name:new RegExp(otherRole.title)})).toHaveCount(0);
  await expect(form.getByText(restricted.title,{exact:false})).toHaveCount(0);
  await shortcuts.getByRole("button",{name:education+" › "+mine.title,exact:true}).press("Enter");
  await expect(section).toHaveValue(education);
  await expect(middle).toHaveValue(mine.id);
  expect(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await applySetting(form);
  await expect(name).toHaveValue(authored);
  expect(commands).toHaveLength(0);
  await form.getByRole("button",{name:"저장",exact:true}).click();
  await expect.poll(()=>commands.length).toBe(1);
  expect(commands[0]).toMatchObject({op:"create",title:authored,boardSource:{taskId:mine.id,itemId:null},structure:{section:education}});
});

test("관리자는 다른 직책의 분류도 선택하되 메뉴 권한 갱신 시 초안을 유지하고 차단된 분류를 숨긴다",async({page})=>{
  const {form,name,section,middle,commands}=await registration(page,"operator");
  await name.fill("관리자 작성 중인 초안");
  await enterSetting(form,"classification");
  await expect(section.getByRole("option",{name:finance,exact:true})).toHaveCount(1);
  await section.selectOption({label:finance});
  await expect(middle.getByRole("option",{name:new RegExp(restricted.title)})).toHaveCount(1);
  await section.selectOption({label:education});
  await expect(middle.getByRole("option",{name:new RegExp(otherRole.title)})).toHaveCount(1);
  await middle.selectOption(otherRole.id);
  await expect(middle).toHaveValue(otherRole.id);
  await revokeFinance(page);
  await expect(section.getByRole("option",{name:finance,exact:true})).toHaveCount(0);
  await expect(middle).toHaveValue(otherRole.id);
  await applySetting(form);
  await expect(name).toHaveValue("관리자 작성 중인 초안");
  expect(commands).toHaveLength(0);
});

async function revokeFinance(page:Page){
  const financeScreens=groups.find(group=>group.key==="finance")!.screenIds;
  const blockedPages=catalog.filter(screen=>financeScreens.includes(screen.id)).map(screen=>screen.view);
  const policy="**/rest/v1/rpc/portal_role_page_read_v5";
  await page.route(policy,route=>replyRolePageRead(route,{actorId:ids.operator,projectId:ids.project,role:"operator",
    canManage:true,revision:2,blockedPages}));
  const updated=page.waitForResponse(policy);
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await updated;
}

test("사용 중인 분류의 권한이 사라지면 저장을 멈추고 입력한 제목은 분류 해제 후에도 유지한다",async({page})=>{
  const {form,name,section,middle,commands}=await registration(page,"operator");
  const title="권한 갱신 전에 작성한 업무";
  await name.fill(title);
  await enterSetting(form,"classification");
  await section.selectOption({label:finance});
  await middle.selectOption(restricted.id);
  await applySetting(form);
  const save=form.getByRole("button",{name:"저장",exact:true});
  await expect(save).toBeEnabled();
  await revokeFinance(page);
  await expect(save).toBeDisabled();
  await expect(form.getByRole("alert")).toContainText("분류 권한이 바뀌었습니다");
  await expect(name).toHaveValue(title);
  await enterSetting(form,"classification");
  await expect(section.getByRole("option",{name:finance,exact:true})).toHaveCount(0);
  await expect(middle).toHaveCount(0);
  await form.getByRole("button",{name:"분류 해제",exact:true}).click();
  await applySetting(form);
  await expect(name).toHaveValue(title);
  await save.click();
  await expect.poll(()=>commands.length).toBe(1);
  expect(commands[0]).toMatchObject({op:"create",title});
  expect(commands[0]).not.toHaveProperty("boardSource");
  expect(JSON.stringify(commands[0])).not.toContain(finance);
});

test("높음으로 바꿔도 점 업무와 중분류가 유지되고 저장 시 중요도가 따로 기록된다",async({page})=>{
  await page.setViewportSize({width:320,height:720});
  const {form,name,shortcuts,commands}=await registration(page,"staff");
  await name.fill("기한이 있는 중요한 점 업무");
  const dot=form.getByRole("button",{name:"점 업무",exact:true});
  await dot.click();
  await enterSetting(form,"classification");
  await shortcuts.getByRole("button").first().click();
  const display=form.locator(".duty-registration-display");
  await display.locator("summary").click();
  await expect(display.getByRole("radio",{name:"보통"})).toBeChecked();
  await display.getByRole("radio",{name:"높음"}).press("Space");
  await expect(display.getByRole("radio",{name:"높음"})).toBeChecked();
  await expect(display.locator("summary")).toContainText("★ 중요");
  await page.screenshot({path:test.info().outputPath("select-priority.png")});
  await applySetting(form);
  await expect(dot).toHaveAttribute("aria-pressed","true");
  await form.getByRole("button",{name:"띠 업무",exact:true}).click();
  await dot.click();
  await form.getByRole("button",{name:"저장",exact:true}).click();
  await expect.poll(()=>commands.length).toBe(1);
  expect(commands[0]).toMatchObject({op:"create",calendar:{importance:"low",priority:"high"},boardSource:{taskId:mine.id,itemId:null}});
});
