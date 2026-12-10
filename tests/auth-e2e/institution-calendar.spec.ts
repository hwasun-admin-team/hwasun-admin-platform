import {test,expect} from "@playwright/test";
import {scenario,seedCase,activeId,earlierId,earlierTitle,openCalendarRecord} from "./staff-workflow-fixture";
import {accessFixtureIds as ids} from "../account-access-route-fixture";
import {seoulToday} from "../../src/directory-presentation";

test("three calendar scopes combine shared duties, confirmed dates, minimal service dates and clearly labeled current academic drafts",async({page},testInfo)=>{
 const today=seoulToday();
 await page.addInitScript(({today})=>localStorage.setItem("hwasun-academic-schedule-v1",JSON.stringify({schema:1,revision:1,notes:{},teachingDays:{},events:[{id:"synthetic-draft",text:"합성 현재 학사일정",start:today,end:today,color:"#fff3a5",category:"event",academic:true}]})),{today});
 await scenario(page,"operator",[seedCase(false)],{calendarOverrides:new Map([[activeId,{dueOn:today,calendar:{importance:"high",startOn:today,recurring:false,color:null}}]])});
 let saved:any=null;
 await page.route("**/rest/v1/rpc/portal_institution_calendar_*",async route=>{
  const body=route.request().postDataJSON();
  if(route.request().url().endsWith("save_v1")){saved=body;return route.fulfill({json:{id:body.p_id,revision:body.p_expected_revision+1}});}
  return route.fulfill({json:{projectId:ids.project,actorId:ids.operator,canManage:true,events:[
   {id:"synthetic-confirmed",title:"합성 운영위원회",kind:"committee",start:today,end:today,revision:1,source:"academic"},
   {id:"synthetic-service",title:"합성 직원 · 연차",kind:"leave",start:today,end:today,revision:1,source:"service"}
  ]}});
 });
 const range=page.getByRole("group",{name:"업무 범위",exact:true});
 await expect(range.getByRole("button")).toHaveText(["내 업무","공유 업무","전체 업무"]);
 await range.getByRole("button",{name:"전체 업무",exact:true}).click();
 await page.setViewportSize({width:1308,height:893});
 const events=page.locator('.institution-calendar-day-events');
 await expect(events.getByRole("button",{name:"학사 · 합성 운영위원회",exact:true})).toBeVisible();
 await expect(events.getByRole("button",{name:"복무 · 합성 직원 · 연차",exact:true})).toBeVisible();
 await expect(events.getByRole("button",{name:"학사 · 합성 현재 학사일정",exact:true})).toBeVisible();
 const cell=page.locator('[data-calendar-cell="'+today+'"]');
 const dateBox=await cell.locator('.shared-duty-calendar-day').boundingBox();
 const eventBox=await events.getByRole('button',{name:'학사 · 합성 현재 학사일정',exact:true}).boundingBox();
 expect(dateBox!.width).toBeGreaterThanOrEqual(20);
 expect(eventBox!.y).toBeGreaterThanOrEqual(dateBox!.y+dateBox!.height);
 await expect(cell.locator('.institution-calendar-day-events')).not.toContainText('초안');
 const typography=await events.getByRole('button',{name:'학사 · 합성 현재 학사일정',exact:true}).evaluate(button=>{
  const kind=button.querySelector('.institution-calendar-kind')!,title=button.querySelector('.institution-calendar-title')!;
  const a=getComputedStyle(kind),b=getComputedStyle(title),range=document.createRange();range.selectNodeContents(title);
  return {kindSize:a.fontSize,titleSize:b.fontSize,kindFont:a.fontFamily,titleFont:b.fontFamily,nowrap:a.whiteSpace,
   kindRight:kind.getBoundingClientRect().right,lineStarts:Array.from(range.getClientRects(),r=>r.x)};
 });
 expect(typography.kindSize).toBe(typography.titleSize);expect(typography.kindFont).toBe(typography.titleFont);
 expect(typography.nowrap).toBe('nowrap');
 for(const start of typography.lineStarts){expect(start).toBeGreaterThan(typography.kindRight);expect(Math.abs(start-typography.lineStarts[0])).toBeLessThan(1);}

 await page.getByLabel("현재 학사 초안 함께 보기").uncheck();
 await expect(events.getByRole("button",{name:"학사 · 합성 현재 학사일정",exact:true})).toHaveCount(0);
 await page.getByLabel("복무·출장",{exact:true}).uncheck();
 await expect(events.getByRole("button",{name:"복무 · 합성 직원 · 연차",exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"기관 확정 일정 등록",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"기관 확정 일정 등록",exact:true});
 await dialog.getByLabel("일정명",{exact:true}).fill("합성 수업 시작일");
 await dialog.getByRole("combobox",{name:"구분",exact:true}).selectOption("classStart");
 await dialog.getByRole("button",{name:"확정 일정 저장",exact:true}).click();
 await expect(dialog).toHaveCount(0);
 expect(saved.p_event).toEqual({title:"합성 수업 시작일",kind:"classStart",start:today,end:today});
 expect(saved.p_event).not.toHaveProperty("source");
 await range.getByRole("button",{name:"공유 업무",exact:true}).click();
 await expect(page.locator('.institution-calendar-controls')).toHaveCount(0);
 await range.getByRole("button",{name:"전체 업무",exact:true}).click();
 await events.getByRole("button",{name:"학사 · 합성 운영위원회",exact:true}).scrollIntoViewIfNeeded();
 await page.screenshot({path:testInfo.outputPath("institution-calendar-desktop.png")});
 await page.setViewportSize({width:390,height:844});
 await expect(events.getByRole("button",{name:"학사 · 합성 운영위원회",exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
 await events.getByRole("button",{name:"학사 · 합성 운영위원회",exact:true}).scrollIntoViewIfNeeded();
 await page.screenshot({path:testInfo.outputPath("institution-calendar-mobile.png")});
});

test("completed parent duty can request recoverable deletion without reopening its completion",async({page})=>{
 const today=seoulToday();
 await scenario(page,"staff",[seedCase(true)],{calendarOverrides:new Map([[earlierId,{dueOn:today,calendar:{importance:"low",startOn:today,recurring:false,color:null}}]])});
 let command:any;
 await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1",async route=>{command=route.request().postDataJSON().p_command;await route.fulfill({json:{id:earlierId,revision:2}});});
 const drawer=await openCalendarRecord(page,earlierTitle);
 await drawer.getByRole("button",{name:"삭제",exact:true}).click();
 await drawer.getByRole("button",{name:"O 삭제",exact:true}).click();
 await expect.poll(()=>command?.op).toBe("delete");
 expect(command).toMatchObject({id:earlierId,childIndex:null});
});
