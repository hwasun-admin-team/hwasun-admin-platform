import { test, expect } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { activeId, activeTitle, managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";
import { mockFeed } from "./staff-result-feed.fixture";

const change = {
  id:"98000000-0000-4000-8000-000000000033",planId:"98000000-0000-4000-8000-000000000034",
  title:"합성 긴 점 업무 · 퇴근 전 교실 점검과 창문 닫기", kind:"transfer", status:"pending",
  createdAt:"2026-12-24T04:35:00Z",decidedAt:null, senderId:ids.staff,senderName:staffName,
  reviewerName:managerName,candidateId:"98000000-0000-4000-8000-000000000035",candidateName:"새 동료",
  message:"",reason:"사유는 상세에서만", startOn:null,dueOn:null,canOpen:true,canReview:true,role:"reviewer",
};
const plan = {id:change.planId, caseId:activeId,dutyId:activeId,caseTitle:activeTitle,stepKey:seedStep.key,
  stepTitle:seedStep.title,dotKey:"check",dotTitle:change.title,occurrenceOn:null,startOn:null,dueOn:null,
  requesterId:ids.operator,requesterName:managerName,assigneeId:ids.staff,assigneeName:staffName,canManage:true,
  canWork:false,note:"합성 협조 요청",response:"",done:false,revision:1,metadata:emptyDutyMetadata,
  files:[],sharedFiles:[],adjustment:change};

test("320px · 실시간 담당자 변경 제안은 한 건이며 알림 확인과 변경안 검토를 구분한다",async({page})=>{
  await page.setViewportSize({width:320,height:800});
  await scenario(page,"operator",[seedCase(false)],{dotPlanRpc:route=>route.fulfill({json:{rows:[plan]}})});
  const feed=await mockFeed(page,ids.operator);
  let show=false;
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",route=>{
    const cmd=route.request().postDataJSON().p_command;
    if (cmd.op==="dismiss"){
      expect(cmd).toEqual({op:"dismiss",id:change.id,status:"pending"});
      show=false;
      return route.fulfill({json:{id:change.id}});
    }
    return route.fulfill({json:{rows:show?[change,change]:[]}});
  });
  await page.goto("/?view=notifications");
  await expect(page.locator(".stage-notification-empty")).toBeVisible();
  await expect.poll(()=>!!feed()).toBeTruthy();
  await page.getByRole("button",{name:"보낸 요청",exact:true}).click();
  show=true;
  feed()!();
  const popup=page.getByRole("region",{name:"새 업무 알림"});
  await expect(popup).toContainText("담당자 변경 검토");
  await expect(popup.getByRole("link")).toHaveAttribute("href","?view=common-staff-duties&dotAssignment="+change.planId);
  await popup.getByRole("button",{name:"이 알림 닫기"}).click();
  await expect(page.locator(".admin-notification")).toHaveAttribute("data-stage-sent-count","1");
  const card=page.locator("article[data-result=adjustment]");
  await expect(card).toHaveCount(1);
  await expect(card).not.toContainText(change.reason);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await card.getByRole("button",{name:/알림 확인/}).press("Enter");
  await expect(card).toHaveCount(0);
  await page.goto("/?view=common-staff-duties");
  const inbox=page.locator(".calendar-cooperation-inbox");
  await inbox.getByRole("button",{name:"보낸 요청",exact:true}).click();
  await expect(inbox.locator(".calendar-cooperation-count")).toContainText("처리 필요 1");
  await inbox.getByRole("button",{name:change.title,exact:true}).click();
  await expect(page.getByRole("dialog",{name:"점 업무 상세"})).toContainText(change.title);
});

test("1149px · 새 담당자는 인계 경로와 상세를 보고, 이전 담당자는 열람권 없이도 검토 답변을 읽는다",async({page})=>{
  await page.setViewportSize({width:1149,height:900});
  const transferred={...change,status:"approved",role:"helper",senderName:"이전동료",senderId:change.candidateId,
    candidateId:ids.staff,canReview:false,decidedAt:"2026-12-24T05:20:00Z"};
  const past={...transferred,id:"98000000-0000-4000-8000-000000000039",role:"sender",canOpen:false,
    title:"인계한 과거 점 업무",message:"담당자 변경을 승인했습니다. 자료는 인수자가 준비합니다."};
  await scenario(page,"staff",[],{dotPlanRpc:route=>route.fulfill({json:{rows:[{...plan,canManage:false,canWork:true,adjustment:transferred}]}})});
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",route=>route.fulfill({json:{rows:[transferred,past]}}));
  await page.goto("/?view=common-staff-duties");
  const inbox=page.locator(".calendar-cooperation-inbox");
  await expect(inbox.locator("[data-inbox-dot]")).toContainText("이전 담당 이전동료");
  await expect(inbox.locator(".coop-change-notices li")).toHaveCount(1);
  await expect(inbox.locator(".coop-change-notices li")).toContainText(past.title);
  await expect(inbox.locator(".coop-change-notices li")).not.toContainText(managerName);
  await inbox.locator(".coop-change-notices li summary").click();
  await expect(inbox.locator(".coop-change-notices li")).toContainText(past.message);
  const scopedBell=page.locator("a.workflow-scope-notification");
  await expect(scopedBell).toContainText("요청 2");
  await expect(scopedBell).toHaveAccessibleName("받은 요청 알림 2건");
  await scopedBell.click();
  const cards=page.locator("article[data-result=adjustment]");
  await expect(cards).toHaveCount(2);
  const limited=cards.filter({hasText:past.title});
  await expect(limited.getByRole("link")).toHaveCount(0);
  await expect(limited).not.toContainText(managerName);
  await expect(limited).toContainText(past.message);
  await expect(limited).not.toContainText(change.reason);
  const received=cards.filter({hasText:change.title});
  await expect(received).toContainText("이전 담당 이전동료");
  await received.getByRole("link",{name:/점 업무 열기/}).press("Enter");
  await expect(page.getByRole("dialog",{name:"점 업무 상세"})).toContainText(change.title);
});

const offer = {...change, status:"offered", role:"helper", senderId:ids.staff, senderName:"현재동료", candidateId:ids.operator,
  canReview:false, canOpen:false, canRespond:true, revision:3, offeredAt:"2026-12-24T04:43:00Z", offeredByName:"승인 담당",
  startOn:"2026-12-24", dueOn:"2026-12-28", message:"승인 답변도 비공개"};
const offeredDialog = (page:import("@playwright/test").Page) => page.getByRole("dialog",{name:"인계 요청 확인"});

test("320px · 인계 후보는 해당 회차만 확인하고 내일로 알림을 한 번 미룬 뒤에도 수락하거나 거절할 수 있다",async({page},info)=>{
  await page.setViewportSize({width:1149,height:909});
  await scenario(page,"operator",[]);
  const receipt={kind:"offer",id:offer.id,date:"2026-12-24",recipientId:ids.operator,recipientName:managerName,
    requesterId:offer.senderId,requesterName:offer.senderName,title:offer.title,decision:null,revision:0,turnAt:offer.offeredAt,
    canRespond:true,canNudge:false,canDefer:true,done:false,alert:null,alertAt:null,
    seenAt:null as string|null,remindAt:null as string|null};
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",route=>{
    expect(route.request().postDataJSON().p_command.op).toBe("notices");
    return route.fulfill({json:{rows:[offer]}});
  });
  await page.route("**/rpc/portal_staff_work_receipts_v1",route=>{
    const {p_command:cmd}=route.request().postDataJSON();
    if(cmd.op==="inbox")return route.fulfill({json:{rows:[receipt],fromDate:"2026-11-25",toDate:"2026-12-24",nextDate:null}});
    if(cmd.op!=="list"){
      expect(cmd).toEqual({op:"respond",kind:"offer",recipientId:ids.operator,id:offer.id,date:receipt.date,
        expectedRevision:receipt.revision,expectedTurnAt:receipt.turnAt,...(receipt.revision===1&&{delay:"tomorrow"})});
      receipt.seenAt="2026-12-24T04:50:00Z";
      receipt.canDefer=!cmd.delay;
      receipt.remindAt=cmd.delay?"2026-12-25T04:50:00Z":"2026-12-24T07:50:00Z";
      receipt.revision++;
    }
    return route.fulfill({json:{rows:[receipt]}});
  });
  await page.goto("/?view=common-staff-duties");
  const card=page.locator(".coop-transfer-offer");
  await expect(card).toContainText("미확인");
  await card.click();
  await page.setViewportSize({width:320,height:760});
  const dialog=offeredDialog(page);
  await dialog.getByRole("button",{name:"봤어요"}).press("Enter");
  await expect(dialog).toContainText("수락 전");
  await dialog.getByRole("button",{name:"내일 다시 알림"}).click();
  await expect(dialog.getByRole("button",{name:"내일 다시 알림"})).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:"인계 수락"})).toBeEnabled();
  await expect(dialog.getByRole("button",{name:"거절",exact:true})).toBeEnabled();
  expect(receipt.revision).toBe(2);
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await dialog.screenshot({path:info.outputPath("offer-reminder-320.png")});
  await dialog.getByRole("button",{name:"닫기",exact:true}).click();
  await page.setViewportSize({width:1149,height:909});
  await expect(card).toContainText("확인 · 수락 대기");
});

test("320px · 새 동료가 알림에서 승인된 제안만 보고 사유를 적어 거절한다",async({page},info)=>{
  await page.setViewportSize({width:320,height:700});
  await scenario(page,"operator",[]);
  const feed=await mockFeed(page,ids.operator);
  let show=false;
  const requests:string[]=[];
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",async route=>{
    const {p_command:cmd,p_request_id:id}=route.request().postDataJSON();
    if (cmd.op==="notices") return route.fulfill({json:{rows:show?[offer,change]:[]}});
    expect(cmd).toEqual({op:"respond",id:offer.planId,adjustmentId:offer.id,action:"refuse",expectedRevision:3,reason:"당일 출장입니다."});
    requests.push(id);
    if (requests.length===1) return route.fulfill({status:400,json:{code:"invalid",message:"retry"}});
    show=false;
    return route.fulfill({json:{id:offer.planId}});
  });
  await page.goto("/?view=notifications");
  await expect(page.locator(".stage-notification-empty")).toBeVisible();
  await expect.poll(()=>!!feed()).toBeTruthy();
  show=true;
  feed()!();
  const popup=page.getByRole("region",{name:"새 업무 알림"});
  const card=page.locator("article[data-result=adjustment]");
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("button",{name:/알림 확인/})).toHaveCount(0);
  await expect(card.getByRole("link")).toHaveCount(0);
  await expect(card).not.toContainText(offer.message);
  await popup.getByRole("button",{name:"인계 응답"}).click();
  const dialog=offeredDialog(page);
  for(const text of [offer.title,offer.startOn,offer.dueOn,offer.senderName,offer.reviewerName,offer.offeredByName])
    await expect(dialog).toContainText(text);
  await expect(dialog).not.toContainText(offer.reason);
  await expect(dialog).not.toContainText(offer.message);
  await dialog.getByRole("button",{name:"거절",exact:true}).click();
  const reason=dialog.getByRole("textbox",{name:/거절 사유/});
  const send=dialog.getByRole("button",{name:"거절 사유 보내기"});
  await expect(reason).toBeFocused();
  await expect(reason).toHaveAttribute("maxlength","500");
  await reason.fill("   ");
  await expect(send).toBeDisabled();
  await reason.fill("당일 출장입니다.");
  await reason.press("Escape");
  await expect(dialog).toHaveCount(0);
  await card.getByRole("button",{name:/인계 응답/}).press("Enter");
  await expect(reason).toHaveValue("당일 출장입니다.");
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await dialog.screenshot({path:info.outputPath("refuse-320.png")});
  await send.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(reason).toHaveValue("당일 출장입니다.");
  await send.click();
  await expect(dialog).toContainText("거절 사유를 전달했습니다.");
  await expect(card).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBeTruthy();
  expect(requests[0]).toBe(requests[1]);
});

test("1149px · 협조함에 한 건만 집계하고 인계 수락 후 업무가 생긴다",async({page},info)=>{
  await page.setViewportSize({width:1149,height:909});
  const request={...offer,candidateId:ids.staff,senderId:change.candidateId};
  let received=false;
  const accepted={...request,status:"approved",canOpen:true,canRespond:false,decidedAt:"2026-12-24T05:15:00Z"};
  await scenario(page,"staff",[],{dotPlanRpc:route=>route.fulfill({json:{rows:received
    ? [{...plan,canManage:false,canWork:true,adjustment:accepted}] : []}})});
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",route=>{
    const cmd=route.request().postDataJSON().p_command;
    if (cmd.op==="notices") return route.fulfill({json:{rows:received?[accepted]:[request,request]}});
    expect(cmd).toEqual({op:"respond",id:offer.planId,adjustmentId:offer.id,action:"accept",expectedRevision:3,reason:""});
    expect(received).toBe(false);
    received=true;
    return route.fulfill({json:{id:offer.planId}});
  });
  await page.goto("/?view=common-staff-duties");
  const inbox=page.locator(".calendar-cooperation-inbox");
  await expect(inbox.locator(".calendar-cooperation-count")).toContainText("처리 필요 1");
  await expect(inbox.locator("[data-inbox-dot]")).toHaveCount(0);
  await expect(inbox).not.toContainText("처리할 항목이 없습니다.");
  await inbox.getByRole("button",{name:"받은 요청 필터"}).click();
  await expect(inbox.getByRole("button",{name:/처리할 1건/})).toBeVisible();
  await inbox.getByRole("button",{name:/인계 응답/}).click();
  const dialog=offeredDialog(page);
  await expect(dialog).toContainText("응답 전까지는 현재 담당자가 계속 맡습니다.");
  await dialog.screenshot({path:info.outputPath("offer-1149.png")});
  await dialog.getByRole("button",{name:"인계 수락"}).click();
  await expect(dialog).toContainText("인계를 수락했습니다.");
  await dialog.getByRole("button",{name:"닫기",exact:true}).click();
  await expect(inbox.locator("[data-inbox-dot]")).toContainText("이전 담당 현재동료");
  await expect(inbox.getByRole("button",{name:/인계 응답/})).toHaveCount(0);
  await expect(inbox.locator(".calendar-cooperation-count")).toContainText("처리 필요 1");
});

test("제출된 자료가 있으면 수락만 막고, 철회된 뒤에는 거절도 차단한다",async({page})=>{
  await scenario(page,"operator",[]);
  const feed=await mockFeed(page,ids.operator);
  let cancelled=false;
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",route=>{
    expect(route.request().postDataJSON().p_command.op).toBe("notices");
    return route.fulfill({json:{rows:[cancelled ? {...offer,status:"withdrawn",decidedAt:"2026-12-24T05:15:00Z",canRespond:false}
      : {...offer,transferBlocked:true}]}});
  });
  await page.goto("/?view=notifications");
  await page.getByRole("button",{name:/인계 응답/}).click();
  const dialog=offeredDialog(page);
  await expect(dialog).toContainText("제출을 회수한 뒤");
  await expect(dialog.getByRole("button",{name:"인계 수락"})).toHaveCount(0);
  await dialog.getByRole("button",{name:"거절",exact:true}).click();
  await dialog.getByRole("textbox").fill("현재 부재중");
  await expect.poll(()=>!!feed()).toBeTruthy();
  cancelled=true;
  feed()!();
  await expect(dialog).toContainText("인계 상태가 바뀌었습니다.");
  await expect(dialog.getByRole("button",{name:"거절 사유 보내기"})).toHaveCount(0);
  await dialog.getByRole("button",{name:"닫기",exact:true}).click();
  await expect(page.locator("article[data-result=adjustment]")).toContainText("인계 요청 철회");
});

test("조회만 가능한 직원에게는 인계 수락과 거절을 표시하지 않는다",async({page})=>{
  await scenario(page,"operator",[]);
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",route=>route.fulfill({json:{rows:[{...offer,canRespond:false}]}}));
  await page.goto("/?view=notifications");
  await page.getByRole("button",{name:/인계 요청 보기/}).click();
  const dialog=offeredDialog(page);
  await expect(dialog).toContainText("조회 권한만");
  await expect(dialog.getByRole("button",{name:/수락|거절/})).toHaveCount(0);
});

test("요청자와 기존 담당자는 거절 사유와 담당 유지 상태를 본다",async({page})=>{
  await scenario(page,"operator",[]);
  const refused={...offer,status:"refused",candidateId:change.candidateId,canRespond:false,
    canOpen:true,decidedAt:"2026-12-24T05:15:00Z",declineReason:"다른 일정과 겹칩니다."};
  await page.route("**/rpc/portal_staff_dot_adjustments_v1",route=>route.fulfill({json:{rows:[
    {...refused,role:"reviewer",initiatedByReviewer:true},
    {...refused,id:"98000000-0000-4000-8000-000000000039",role:"sender",senderId:ids.operator}
  ]}}));
  await page.goto("/?view=notifications");
  for(const side of ["받은 요청","보낸 요청"]) {
    await page.getByRole("button",{name:side,exact:true}).click();
    const card=page.locator("article[data-result=adjustment]");
    await expect(card).toContainText("인계 거절");
    await expect(card).toContainText("담당 유지");
    await expect(card).toContainText(refused.declineReason);
    await expect(card).not.toContainText(offer.reason);
    await expect(card).not.toContainText(offer.message);
  }
});
