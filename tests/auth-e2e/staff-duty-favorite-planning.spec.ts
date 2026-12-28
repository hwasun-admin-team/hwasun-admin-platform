import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, earlierId, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("예정액 60,000원 → 105,000원 · 추가, 제외, 보류와 복원, 팀 색상과 비공개",async({page},info)=>{
  const today=seoulToday(), title="합성 월별 정기 이체와 교재 구입에 따른 증빙 자료 확인 업무";
  const subtasks=[10000,20000,30000].map((amount,i)=>({
    key:"pay-"+i,title:"정기 이체",done:true,important:false,
    expense:{amount,budgetSource:"교육청" as const,paymentMethod:"계좌이체" as const},
  }));
  const source={...seedCase(false),dueOn:today,title,steps:[{...seedStep,subtasks}]};
  const original=structuredClone(source);
  const common:Partial<SharedDuty>={assignedAt:today+"T08:00:00+09:00",assignedByMe:true,assignedByName:staffName,
    revision:1,visibility:"private",calendar:{...defaultSharedDutyCalendar,bandScope:"education",importance:"high"},
    metadata:{leadTeam:"교육팀",expenditure:true,budgetSource:"교육청",paymentMethod:"계좌이체",amount:60000,memo:""},
    structure:{section:"교육운영",workType:null,checklist:[]}};
  const state=await scenario(page,"staff",[source],{calendarOverrides:new Map([[activeId,common],[earlierId,common]])});
  const submitted:WorkflowCreate[]=[];
  await page.route("**/rpc/portal_staff_calendar_copy_v1",route=>{
    const request=route.request().postDataJSON();
    expect(request.p_source_id).toBe(activeId);
    submitted.push(request.p_command);
    const command=submitted[0];
    state.cases.set(earlierId,{...seedCase(false),id:earlierId,dutyId:earlierId,title:command.task.title,
      steps:command.steps.map(step=>({...step,status:"pending",note:"",followUpOn:null}))});
    return route.fulfill({json:{id:earlierId,revision:1}});
  });
  const rail=page.getByRole("complementary",{name:"자주 쓰는 업무",exact:true});
  const expand=rail.getByRole("button",{name:"자주 쓰는 업무",exact:true});
  if(await expand.getAttribute("aria-expanded")==="false") await expand.click();
  await rail.locator('[data-calendar-quick-task="task:'+activeId+'"]').press("Enter");
  await rail.getByRole("button",{name:/에 복사$/}).press("Enter");
  const review=page.getByRole("dialog",{name:"업무 등록 확인"});
  const button=(name:string)=>review.getByRole("button",{name,exact:true});
  const submit=button("등록");
  const budget=review.locator(".fr-budget");
  await expect(budget).toContainText("이전 60,000원 → 이번 60,000원");
  await expect(review.getByRole("combobox",{name:"주관",exact:true})).toHaveValue("education");
  const originalMode=review.getByRole("checkbox",{name:"원본 구성 그대로 복사"});
  await expect(originalMode).not.toBeChecked();
  const amount=(n:number)=>review.getByRole("group",{name:"1단계 점 업무 "+n+" 예정액",exact:true});
  const field=amount(2).getByLabel(/지출 예정 금액/);
  await field.fill("-50");
  await expect(submit).toBeDisabled();
  await field.fill("0");
  await expect(budget).toContainText("이번 40,000원");
  await field.fill("25000");
  await button("1단계 점 업무 추가").press("Enter");
  const titleBox=review.getByRole("textbox",{name:"1단계 점 업무 4 이름",exact:true});
  await expect(titleBox).toBeFocused();
  await expect(submit).toBeDisabled();
  await titleBox.fill("추가 이체");
  const row=review.locator(".fr-dot[data-added]");
  await row.getByText("예정액 설정",{exact:true}).click();
  const fourth=amount(4);
  await fourth.getByLabel("지출 여부").selectOption("expense");
  await fourth.getByLabel("예산 출처").selectOption("교육청");
  await fourth.getByLabel("결제 방식").selectOption("계좌이체");
  await fourth.getByLabel(/지출 예정 금액/).fill("40000");
  await row.getByLabel("1단계 점 업무 4 이번 날짜").fill(today);
  await expect(budget).toContainText("이번 105,000원");
  await button("1단계 점 업무 2 제외").press("Enter");
  await expect(budget).toContainText("이번 80,000원");
  await button("1단계 점 업무 2 다시 포함").press("Enter");
  await expect(budget).toContainText("이번 105,000원");
  await originalMode.press("Space");
  await expect(field).toHaveCount(0);
  await expect(budget).toContainText("이번 60,000원");
  await originalMode.press("Space");
  await expect(budget).toContainText("이번 105,000원");
  await expect(titleBox).toHaveValue("추가 이체");
  for(const width of [1149,390,360,320]) {
    await page.setViewportSize({width,height:840});
    await row.scrollIntoViewIfNeeded();
    for(const target of [review,review.locator(".fr-scroll"),row,review.locator(".fr-footer")])
      expect(await target.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    if(width===320) await page.screenshot({path:info.outputPath("planning-mobile.png")});
  }
  expect(submitted).toEqual([]);
  await submit.press("Enter");
  await expect.poll(()=>submitted.length).toBe(1);
  expect(submitted[0].task).toMatchObject({assigneeId:ids.staff,visibility:"private",metadata:{leadTeam:"교육팀",amount:60000},
    calendar:{bandScope:"education",color:"#fff8aa"}});
  const saved=submitted[0].steps[0].subtasks!;
  expect(saved.map(dot=>dot.expense?.amount)).toEqual([10000,25000,30000,40000]);
  expect(saved.every(dot=>!dot.done)).toBe(true);
  expect(submitted[0].copySelection?.dates).toMatchObject([{dotKey:saved[3].key,dueOn:today,assigneeId:null}]);
  expect(state.cases.get(activeId)).toEqual(original);
});
