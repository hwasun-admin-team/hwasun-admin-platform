import {test,expect,type Page} from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";
import { dotAssignmentHref } from "../../src/workflow-dot-assignment-events";
import type { Receipt } from "../../src/work-receipts";

const now="2026-12-23T03:00:00Z";
async function setup(page:Page, recipient:boolean, alert:Receipt["alert"]=null) {
  await page.setViewportSize({width:recipient ? 320 : 1149,height:909});
  await page.clock.setFixedTime(new Date(now));
  const plans = ["2026-12-22", "2026-12-23"].map((day, index) => ({
    id:"a1300000-0000-4000-8000-00000000000"+index,caseId:activeId,dutyId:activeId,caseTitle:"겨울학기 교육 준비",
    stepKey:seedStep.key, stepTitle:seedStep.title, dotKey:"inspect",dotTitle:"매일 점검", daily:true,
    occurrenceOn:day,startOn:day,dueOn:day,
    requesterId:recipient?ids.operator:ids.staff,requesterName:recipient?managerName:staffName,
    assigneeId:recipient?ids.staff:ids.operator,assigneeName:recipient?staffName:managerName,
    note:"비품 점검",response:"",revision:1,done:index===0,completedAt:index===0?"2026-12-22T09:00:00Z":null,
    canManage:!recipient,canWork:true,metadata:emptyDutyMetadata,files:[],sharedFiles:[],
  }));
  const rows:Receipt[]=plans.map((p,i)=>({
    kind:"dot",id:p.id,recipientId:p.assigneeId,requesterId:p.requesterId,date:p.occurrenceOn,
    requesterName:p.requesterName,recipientName:p.assigneeName,stageName:p.stepTitle,parentTitle:p.caseTitle,title:p.dotTitle,
    startDate:p.startOn,dueDate:p.dueOn,decision:i===0?"working":null,decidedAt:null,turnAt:"2026-12-21T02:00:00Z",
    seenAt:i===0?"2026-12-22T02:00:00Z":null,remindAt:null,revision:i===0?1:0,canDefer:true,
    canRespond:i===1&&recipient,canNudge:i===1&&!recipient,done:p.done,alert:i===1?alert:null,alertAt:i===1&&alert?now:null,
  }));
  const events:string[]=[];
  await scenario(page,"staff",[],{dotPlanRpc:async route=>{
    const id=route.request().postDataJSON().p_plan_id;
    return route.fulfill({json:{rows:plans.filter(p=>!id||p.id===id)}});
  }});
  await page.route("**/rest/v1/rpc/portal_staff_work_receipts_v1",async route=>{
    const {p_command:c,p_actor_id,p_project_id}=route.request().postDataJSON();
    expect([p_actor_id,p_project_id]).toEqual([ids.staff,ids.project]);
    if(c.op==="inbox")return route.fulfill({json:{rows:recipient?rows:[],fromDate:"2026-11-24",toDate:"2026-12-23",nextDate:null}});
    if(c.op!=="list"){
      const r=rows[1];
      expect(c).toMatchObject({id:r.id,kind:"dot",date:r.date,expectedRevision:r.revision,expectedTurnAt:r.turnAt,recipientId:r.recipientId});
      r.revision++;
      if(c.op==="respond"){
        expect(recipient).toBe(true);r.seenAt??=now;r.decision=c.decision??null;
        r.remindAt=c.revisitAt??(r.decision?null:c.delay==="tomorrow"?"2026-12-24T03:00:00Z":"2026-12-23T06:00:00Z");
        events.push(c.decision??c.delay??"seen");
      }else{expect(c.op).toBe("nudge");expect(recipient).toBe(false);r.canNudge=false;events.push("nudge");}
      r.alert=null;r.alertAt=null;
    }
    return route.fulfill({json:{rows}});
  });
  return {rows,events};
}
test("오늘 받은 점 업무 확인과 응답 변경은 어제 완료를 바꾸지 않는다",async({page})=>{
  const {rows,events}=await setup(page,true);
  await page.goto("/"+dotAssignmentHref(rows[1].id));
  const panel=page.locator(".workflow-dot-detail .wr-panel");
  const dialog=page.locator("dialog.wr-dialog");
  await panel.getByRole("button",{name:"봤어요",exact:true}).press("Enter");
  await dialog.getByText("3시간 뒤",{exact:true}).click();
  await expect(panel).toContainText("다시 알림");
  await panel.getByText("결정하기",{exact:true}).click();
  await dialog.getByRole("button",{name:"고민 중",exact:true}).press("Enter");
  await dialog.getByRole("button",{name:"일정 계획 중",exact:true}).press("Enter");
  await dialog.getByRole("button",{name:"응답 보내기"}).press("Enter");
  await panel.getByText("응답 변경",{exact:true}).click();
  await dialog.getByText("목록",{exact:true}).click();
  await dialog.getByRole("button",{name:"진행",exact:true}).click();
  await dialog.getByText("이미 진행 중",{exact:true}).click();
  await expect(panel).toContainText("이미 진행 중");
  await expect(panel).not.toContainText("다시 알림");
  // Opening an assignment consumes its deep link. After reload the sidebar
  // retains the status and the same assignment can be opened again.
  await page.reload();
  await expect(page.locator(".calendar-cooperation-inbox .work-receipt-mark")).toContainText("이미 진행 중");
  await page.goto("/"+dotAssignmentHref(rows[1].id));
  await expect(panel).toContainText("이미 진행 중");
  expect(events).toEqual(["seen","3h","planning","working"]);
  expect(rows[0]).toMatchObject({seenAt:"2026-12-22T02:00:00Z",done:true,revision:1});
  expect(rows[1].done).toBe(false);
});
test("보낸 사람은 상대방 대신 응답할 수 없고 확인만 요청한다",async({page})=>{
  const {rows,events}=await setup(page,false);
  await page.goto("/"+dotAssignmentHref(rows[1].id));
  const panel=page.locator(".workflow-dot-detail .wr-panel");
  await panel.getByText("확인만 요청",{exact:true}).click();
  await page.locator(".wr-dialog").getByText("확인 요청 보내기").click();
  await expect(panel.getByText("확인만 요청",{exact:true})).toHaveCount(0);
  await expect(panel.getByText("봤어요",{exact:true})).toHaveCount(0);
  expect(events).toEqual(["nudge"]);expect(rows[1].seenAt).toBeNull();
});
test("알림에서 봤어요 직후 알림이 사라져도 결정 시각을 예약한다",async({page})=>{
  const {rows,events}=await setup(page,true,"nudge");
  await page.goto("/?view=common-staff-duties");
  await page.getByRole("link",{name:/단계 자료 요청 알림/}).click();
  await page.locator(".work-alerts .wr-panel").getByRole("button",{name:"봤어요",exact:true}).press("Enter");
  await page.locator("dialog.wr-dialog").getByText("하루 뒤",{exact:true}).click();
  await expect(page.locator(".work-alerts .wr-panel")).toContainText("다시 알림");
  expect(events).toEqual(["seen","tomorrow"]);expect(rows[1].remindAt).toBe("2026-12-24T03:00:00Z");
});
test("업무 응답 알림은 재표시 시각 대신 발생 시각을 오른쪽 위에 표시한다",async({page})=>{
  const {rows}=await setup(page,true,"difficulty");
  const at="2026-12-22T15:07:00Z";
  Object.assign(rows[1],{alertAt:at,difficultyAt:at});
  await page.goto("/?view=common-staff-duties");
  const toast=page.getByRole("complementary",{name:"업무 응답 알림"});
  await expect(toast).toContainText("작성 중이던 요청을 다시 확인해 주세요");
  const time=toast.locator("time");
  await expect(time).toHaveAttribute("datetime",at);
  await expect(time.locator(".wa-clock-value")).toHaveText("00:07");
  await expect(time.locator(".wa-clock-date")).toHaveCount(0);
  for (const width of [320,638,1149]) {
    await page.setViewportSize({width,height:689});
    const caption=await toast.locator(".wa-caption").boundingBox();
    const tag=await toast.locator("strong").first().boundingBox();
    const box=await time.boundingBox();
    expect(Math.abs(box!.x+box!.width-caption!.x-caption!.width)).toBeLessThan(2);
    expect(Math.abs(box!.y-tag!.y)).toBeLessThan(2);
    expect(box!.x).toBeGreaterThanOrEqual(tag!.x+tag!.width);
    expect(await toast.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await toast.getByRole("button",{name:"닫기"}).click();
  await expect(toast).toHaveCount(0);
});
test("지난 알림은 한국 날짜도 표시한다",async({page})=>{
  const {rows}=await setup(page,true,"nudge");
  rows[1].alertAt="2026-12-22T14:58:00Z";
  await page.goto("/?view=common-staff-duties");
  const time=page.locator(".work-alert-toast time");
  await expect(time.locator(".wa-clock-label")).toHaveText("알림 시각 2026-12-22 23:58 (한국 시간)");
  await expect(time.locator(".wa-clock-date")).toHaveText("12.22");
  await expect(time.locator(".wa-clock-value")).toHaveText("23:58");
});
test("재결정 알림을 하루 미뤄도 기존 응답은 유지한다",async({page})=>{
  const {rows,events}=await setup(page,true,"decision");
  Object.assign(rows[1],{seenAt:now,decision:"planning",decidedAt:now,remindAt:now});
  await page.goto("/?view=common-staff-duties");
  await page.locator(".work-alert-toast").getByText("하루 뒤에 알림").click();
  await expect(page.locator(".work-alert-toast")).toHaveCount(0);
  expect(events).toEqual(["planning"]);
  expect(rows[1]).toMatchObject({decision:"planning",done:false,remindAt:"2026-12-24T03:00:00.000Z"});
});
test("미결정 알림에서 바로 답하면 예약을 해제하고 완료는 따로 둔다",async({page})=>{
  const {rows,events}=await setup(page,true,"decision");
  rows[1].seenAt="2026-12-23T00:00:00Z"; rows[1].remindAt=now;
  await page.goto("/?view=common-staff-duties");
  await page.locator(".work-alert-toast").getByText("지금 선택").click();
  await page.locator("dialog.wr-dialog").getByRole("button",{name:"지금 할래요",exact:true}).press("Enter");
  await expect(page.locator(".work-alert-toast")).toHaveCount(0);
  expect(events).toEqual(["start"]);
  expect(rows[1]).toMatchObject({remindAt:null,decision:"start",done:false});
});
test("공유 업무에서 공동 담당자의 결정은 목록에도 표시되고 다른 사람의 상태는 바꾸지 않는다",async({page})=>{
  await page.setViewportSize({width:1149,height:909});
  const peer={id:"91000000-0000-4000-8000-000000000010",name:"합성 교육팀 동료",team:"교육팀"};
  const assigned={...seedCase(false),assigneeId:peer.id,assigneeName:peer.name,title:"방학 자료 점검",
    assignmentRole:"coassignee" as const,coAssignees:[{id:ids.staff,name:staffName}],steps:[seedStep]};
  const duty={...assigned,visibility:"private",assignedAt:recordedAt,assignedByName:peer.name,
    structure:null,completedAt:null,completedByName:null};
  const row:Receipt={kind:"shared",id:duty.id,date:null,title:duty.title,stageName:null,parentTitle:null,
    requesterName:peer.name,requesterId:peer.id,recipientId:ids.staff,recipientName:staffName,
    startDate:null,dueDate:null,turnAt:recordedAt,seenAt:null,decision:null,decidedAt:null,remindAt:null,
    revision:0,canDefer:true,canRespond:true,canNudge:false,done:false,alert:null,alertAt:null};
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1",route=>route.fulfill({json:{
    canManage:false,actorName:staffName,actorTeam:peer.team,assignees:[peer],tasks:[duty]}}));
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1",route=>route.fulfill({json:{
    case:assigned,history:[],canManage:false,canEdit:false,workCompletedAt:null}}));
  await page.route("**/rest/v1/rpc/portal_staff_work_receipts_v1",route=>{
    const c=route.request().postDataJSON().p_command;
    if(c.op==="inbox")return route.fulfill({json:{rows:[row],fromDate:"2026-11-24",toDate:"2026-12-23",nextDate:null}});
    if(c.op!=="list"){
      expect(c).toMatchObject({op:"respond",kind:"shared",id:duty.id,date:null,
        expectedRevision:0,expectedTurnAt:recordedAt,recipientId:ids.staff,decision:"working"});
      Object.assign(row,{seenAt:now,decision:"working",revision:1,decidedAt:now});
    }
    return route.fulfill({json:{rows:[row]}});
  });
  const {commands}=await scenario(page,"staff",[assigned],{browserContext:page.context(),staffRole:"education-lead"});
  const card=page.locator(".calendar-shared-summary");
  await card.getByRole("button",{name:/받은 업무/}).click();
  const open=card.getByRole("button").filter({hasText:duty.title});
  await expect(open).toContainText("미확인");
  await open.click();
  const panel=page.locator(".shared-duty-calendar-drawer .wr-panel");
  await panel.getByText("바로 답하기").click();
  const choice=page.locator("dialog.wr-dialog");
  await choice.getByRole("button",{name:"진행",exact:true}).press("Enter");
  await choice.getByRole("button",{name:"이미 진행 중",exact:true}).press("Enter");
  await expect(panel).toContainText("이미 진행 중");
  await expect(open).toContainText("이미 진행 중");
  expect(commands).toEqual([]);
});
