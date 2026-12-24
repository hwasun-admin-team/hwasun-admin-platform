import { expect,test,type Locator,type Page } from "@playwright/test";
import { openTodaySection } from "./today-menu.fixture";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId,managerName,scenario,seedStep,staffName } from "./staff-workflow-fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { InboxReceipt } from "../../src/work-receipts";

import { dotAssignmentHref } from "../../src/workflow-dot-assignment-events";
import { stageHelpHref } from "../../src/staff-workflow-help-address";

async function setup(page:Page,width:number,surface:string,withCooperation=false){
  await page.setViewportSize({width,height:width===320?660:909});
  await page.clock.setFixedTime(new Date("2026-12-23T02:10:00Z"));
  const item:InboxReceipt={kind:"dot",id:"4b000000-0000-4000-8000-000000000007",title:"겨울 방학 준비",date:"2026-12-23",requesterName:managerName,recipientName:staffName,requesterId:ids.operator,recipientId:ids.staff,
    stageName:"준비",parentTitle:"겨울방학 중 교육 프로그램 운영 계획과 세부 일정 확인하기",startDate:null,dueDate:"2026-12-23",seenAt:"2026-12-23T01:00:00Z",decision:"planning",decidedAt:"2026-12-23T01:03:00Z",
    remindAt:null,turnAt:"2026-12-23T00:00:00Z",revision:1,canDefer:true,canRespond:true,canNudge:false,done:false,alert:null,alertAt:null,requestPreview:"모둠별 인원과 준비물 수량을 알려 주세요."};
  const shared:InboxReceipt={...item,kind:"shared",title:"방학중 교실 환경 관리",decision:"working"};
  const stage:InboxReceipt={...item,kind:"stage",date:null,title:"수업 자료 요청",decision:"priority"};
  const yesterday:InboxReceipt={...item,id:"4b000000-0000-4000-8000-000000000005",done:true,date:"2026-12-22",canRespond:false,completedAt:"2026-12-22T01:00:00Z"};
  const previous:InboxReceipt={...item,id:"4b000000-0000-4000-8000-000000000006",title:"지난달 요청",date:"2026-11-10",dueDate:"2026-11-10"};
  if(surface==="notifications")Object.assign(item,{recipientId:ids.operator,requesterId:ids.staff});
  if(surface==="notifications")for(const r of [shared,stage,yesterday,previous])Object.assign(r,{recipientId:ids.operator,requesterId:ids.staff});
  if(withCooperation){
    Object.assign(item,{date:null,title:"겨울방학 강의실별 좌석 수와 교구 대여 현황 확인",decision:"priority"});
    Object.assign(shared,{decision:null,decidedAt:null,remindAt:"2026-12-23T05:10:00Z",requestPreview:null});
  }
  const {commands}=await scenario(page,surface==="notifications"?"operator":"staff",[],withCooperation?{
    dotPlanRpc:async(route,rpc)=>{
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      await route.fulfill({json:{rows:[{
        id:item.id,caseId:activeId,dutyId:activeId,caseTitle:item.parentTitle,stepKey:seedStep.key,stepTitle:seedStep.title,
        dotKey:"room",dotTitle:item.title,occurrenceOn:item.date,startOn:item.dueDate,dueOn:item.dueDate,
        requesterId:item.requesterId,requesterName:item.requesterName,assigneeId:item.recipientId,assigneeName:item.recipientName,
        note:item.requestPreview,response:"",done:false,revision:1,canManage:false,canWork:true,
        metadata:emptyDutyMetadata,files:[],sharedFiles:[],
      }]}});
    },
  }:{});
  await page.route("**/rest/v1/rpc/portal_staff_work_receipts_v1",async route=>{
    const c=route.request().postDataJSON().p_command;
    if(c.op==="respond"){
      expect(c).toMatchObject({id:item.id,kind:"dot",date:item.date,recipientId:item.recipientId,
        expectedTurnAt:item.turnAt,expectedRevision:item.revision});
      Object.assign(item,{decision:c.decision,remindAt:c.revisitAt??null,revision:item.revision+1,decidedAt:"2026-12-23T02:10:00Z"});
      return route.fulfill({json:{rows:[item]}});
    }
    expect(["list","inbox"]).toContain(c.op);
    if(c.op==="list")return route.fulfill({json:{rows:[item,shared,stage]}});
    return route.fulfill({json:c.date?{rows:[previous],fromDate:"2026-10-12",toDate:"2026-11-10",nextDate:null}
      :{rows:[item,shared,stage,yesterday],fromDate:"2026-11-24",toDate:"2026-12-23",nextDate:"2026-11-10"}});
  });
  await page.goto(surface==="notifications"?"/?view=notifications":"/?view=common-staff-duties"+(surface==="today"?"&dutyWindow=today":""));
  if(surface==="today"&&!withCooperation){
    if(width===390)await openTodaySection(page,"내가 맡은 일");
    else await page.getByRole("button",{name:/다시 결정 2건.*내가 맡은 일/}).click();
  }
  if(surface==="calendar")await page.locator(".mw-fold[data-surface=calendar]>summary").click();
  return {item,shared,stage,commands};
}
for(const surface of ["calendar","today","notifications"])test(surface+" · 닫은 알림의 업무와 전날 완료, 과거 회차 구분",async({page},info)=>{
  const {item,shared,stage}=await setup(page,surface==="calendar"?1149:320,surface);
  const shelf=page.locator(".my-work-shelf[data-surface="+surface+"]");
  const rows=shelf.locator("[data-item]");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute("data-working","true");
  await expect(rows.first().getByRole("link")).toHaveAttribute("href","?view=common-staff-duties&resultDuty="+shared.id+"&resultDate="+shared.date);
  await expect(rows.filter({hasText:"일정 계획 중"}).getByRole("link")).toHaveAttribute("href",dotAssignmentHref(item.id));
  await expect(rows.filter({hasText:"우선순위"}).getByRole("link")).toHaveAttribute("href",stageHelpHref(stage.id));
  await expect(shelf).not.toContainText("2026-12-22");
  await page.screenshot({path:info.outputPath(surface+".png")});
  expect(await shelf.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await shelf.getByRole("button",{name:"처리한 일 1"}).click();
  await expect(rows).toHaveCount(1);await expect(rows).toContainText(["2026-12-22"]);
  await shelf.getByRole("button",{name:"할 일 3"}).click();
  await shelf.getByLabel("받은 업무 종류").selectOption("dot");
  await expect(rows).toHaveCount(1);
  await shelf.getByRole("button",{name:"이전 30일 추가"}).click();
  await expect(rows).toHaveCount(2);
  await shelf.getByRole("searchbox").fill("지난달");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("지난달 요청");
  await expect(shelf.getByRole("button",{name:"이전 30일 추가"})).toHaveCount(0);
});

test("오늘의 업무 안에서 재결정 시각을 바꾸고 진행으로 전환한다",async({page},info)=>{
  const {item}=await setup(page,320,"today");
  const shelf=page.locator(".my-work-shelf");
  const row=shelf.locator("li[data-item]").filter({hasText:item.title});
  await row.getByRole("button",{name:"응답 변경"}).press("Enter");
  await expect(row.locator(".wr-fan")).toBeVisible();
  await expect(page.locator("dialog.wr-dialog")).toHaveCount(0);
  await expect(shelf.locator(".mw-guide,.mw-period small")).toHaveCount(0);
  await row.getByRole("button",{name:"고민 중",exact:true}).press("Enter");
  await row.getByRole("button",{name:"우선순위 조율 중"}).press("Enter");
  const dialog=page.getByRole("dialog",{name:"다시 확인할 시간"});
  await dialog.getByRole("button",{name:"30분 뒤"}).click();
  await dialog.getByRole("button",{name:"응답 보내기"}).click();
  await expect(row.locator(".mw-revisit")).toContainText("11:40");
  expect(item.remindAt).toBe("2026-12-23T02:40:00.000Z");
  await row.locator(".wr-panel").getByRole("button",{name:"응답 변경"}).click();
  await row.getByRole("button",{name:"진행",exact:true}).press("Enter");
  await row.locator(".wr-fan").evaluate(e=>e.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("today-fan.png"),animations:"disabled"});
  expect(await row.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await row.getByRole("button",{name:"지금 할래요"}).press("Enter");
  await expect(row).toHaveAttribute("data-working","true");
  await expect(row.locator(".mw-revisit")).toHaveCount(0);
  expect(item.remindAt).toBeNull();
  expect(item.done).toBe(false);
});

test("고정한 오늘의 업무 창 안에서 재알림을 예약한다",async({page})=>{
  const {item}=await setup(page,390,"today");
  await page.evaluate(()=>{
    Object.defineProperty(window,"documentPictureInPicture",{configurable:true,value:{
      requestWindow:async()=>window.open("about:blank","_blank","popup,width=370,height=630"),
    }});
  });
  const popup=page.waitForEvent("popup");
  await page.getByRole("button",{name:"항상 위에 고정"}).click();
  const pip=await popup;
  const row=pip.locator(".my-work-shelf li[data-item]").filter({hasText:item.title});
  await row.getByRole("button",{name:"응답 변경"}).click();
  await row.getByRole("button",{name:"고민 중",exact:true}).click();
  await row.getByRole("button",{name:"우선순위 조율 중"}).click();
  const dialog=pip.getByRole("dialog",{name:"다시 확인할 시간"});
  await expect(dialog).toBeVisible();
  await expect(page.locator("dialog.wr-dialog")).toHaveCount(0);
  await dialog.getByRole("button",{name:"3시간 뒤"}).click();
  await dialog.getByRole("button",{name:"응답 보내기"}).click();
  await expect(row.locator(".mw-revisit")).toContainText("14:10");
  expect(item.remindAt).toBe("2026-12-23T05:10:00.000Z");
  await pip.close();
});

async function checkActions(actions:Locator){
  const controls=actions.locator(".today-finish,a,.mw-toggle");
  await expect(controls).toHaveCount(3);
  const boxes=await controls.evaluateAll(nodes=>nodes.map(node=>{
    const {left,top,right,bottom,height}=node.getBoundingClientRect();
    const text=document.createRange();
    text.selectNodeContents(node);
    return {left,top,right,bottom,height,overflow:node.scrollWidth-node.clientWidth,
      textHeight:text.getBoundingClientRect().height,fontSize:parseFloat(getComputedStyle(node).fontSize)};
  }));
  for(const [index,box] of boxes.entries()){
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.fontSize).toBeGreaterThanOrEqual(13);
    expect(box.textHeight).toBeLessThan(box.fontSize*2);
    expect(box.overflow).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height-boxes[0].height)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.top-boxes[0].top)).toBeLessThanOrEqual(2);
    for(const other of boxes.slice(0,index)){
      const gap=Math.max(box.left-other.right,other.left-box.right,box.top-other.bottom,other.top-box.bottom);
      expect(gap).toBeGreaterThanOrEqual(3);
    }
  }
}

for(const width of [1149,320])test("오늘의 업무 · 협조와 내가 맡은 일의 응답 배치 "+width,async({page},info)=>{
  test.setTimeout(80_000);
  await page.emulateMedia({reducedMotion:"reduce"});
  const {item,shared,commands}=await setup(page,width,"today",true);
  const card=page.locator(".today-cooperation .today-item").filter({hasText:item.title});
  const actions=card.locator(".today-actions");
  const toggle=actions.locator(".mw-toggle");
  const finish=actions.getByRole("button",{name:item.title+" 협조 완료",exact:true});
  await expect(finish).toBeEnabled();
  await expect(finish).toHaveText("협조 완료");
  const detail=actions.getByRole("link",{name:item.title+" 요청 상세 (새 창)",exact:true});
  await expect(detail).toHaveAttribute("href",dotAssignmentHref(item.id));
  await expect(detail).toHaveAttribute("target","_blank");
  await expect(detail).toHaveText("요청 상세");
  await expect(toggle).toHaveAccessibleName(item.title+" 응답 변경");
  await expect(toggle).toHaveText("응답 변경");
  await expect(toggle).not.toContainText("우선순위 조율 중");
  await expect(card).toContainText("우선순위 조율 중");
  await expect(card).toContainText(item.requestPreview!);
  await checkActions(actions);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("cooperation-actions-"+width+".png"),animations:"disabled"});
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded","true");
  await expect(toggle).toHaveText("응답 접기");
  await expect(card.locator(".mw-editor .wr-fan")).toBeVisible();
  await checkActions(actions);
  expect(await page.locator(".today-stream").evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath("cooperation-response-"+width+".png"),animations:"disabled"});
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded","false");
  await expect(card.locator(".mw-editor")).toHaveCount(0);

  await openTodaySection(page,"내가 맡은 일");
  const row=page.locator(".my-work-shelf li[data-item]").filter({hasText:shared.title});
  const button=row.locator(".mw-toggle");
  await expect(button).toHaveAccessibleName(shared.title+" 응답하기");
  await expect(button).toHaveText("응답하기");
  if(width===1149){
    const link=(await row.getByRole("link").boundingBox())!;
    const box=(await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(link.x+link.width);
    expect(Math.abs(box.y+box.height/2-link.y-link.height/2)).toBeLessThanOrEqual(3);
  }
  await button.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded","true");
  const editor=row.locator(".mw-editor");
  await expect(editor.locator(".wr-fan")).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await row.screenshot({path:info.outputPath("shelf-picker-"+width+".png"),animations:"disabled"});
  await editor.locator(".wr-fan .wr-ring").first().press("Escape");
  await expect(editor.getByRole("button",{name:"결정하기"})).toBeVisible();
  await expect(editor.getByRole("button",{name:"다시 알림",exact:true})).toBeVisible();
  await expect(editor.locator(".wr-status")).toContainText("확인함");
  await expect(editor.locator(".wr-status")).toContainText("14:10");
  const panel=(await editor.locator(".wr-panel").boundingBox())!;
  expect(panel.width).toBeGreaterThan((await row.boundingBox())!.width*0.85);
  if(width===1149){
    const status=(await editor.locator(".wr-status").boundingBox())!;
    const choices=(await editor.locator(".wr-buttons").boundingBox())!;
    expect(Math.abs(status.y+status.height/2-choices.y-choices.height/2)).toBeLessThanOrEqual(3);
    expect(choices.x-status.x-status.width).toBeLessThanOrEqual(16);
  }
  expect(await page.locator(".tt-results").evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("shelf-response-"+width+".png"),animations:"disabled"});
  await button.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded","false");
  await expect(editor).toHaveCount(0);
  expect(commands).toEqual([]);
  expect(item.revision).toBe(1);
});
