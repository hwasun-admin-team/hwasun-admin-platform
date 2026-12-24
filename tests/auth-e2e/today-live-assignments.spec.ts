import { expect, test } from "@playwright/test";
import { openTodaySection } from "./today-menu.fixture";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";
import { mockFeed } from "./staff-result-feed.fixture";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import type { StageHelpRequest } from "../../src/staff-workflow-stage-help-api";

const today = "2026-12-18";
const at = today+"T08:43:00Z";
const id = (n:number) => "91000000-0000-4000-8000-" + String(n).padStart(12,"0");
const request:StageHelpRequest = {
  id:id(1), caseId:id(2), stepKey:seedStep.key, stepTitle:"결과", caseTitle:"합성 교직원 연수 이수 증빙 확인",
  dotKey:"certificate",dotTitle:"교육 확인증",material:"교육 확인증", state:"requested",
  senderId:ids.staff,senderName:staffName, recipientId:ids.operator,recipientName:managerName,
  canAnswer:true,canResolve:false,canOpenCase:false,note:"확인증을 보내 주세요.",response:"",
  requestedAt:at,answeredAt:null,resolvedAt:null,resolverName:null,files:[],
};
for (const missing of [false,true]) {
  test("도우미에서 마감 협조와 자료 요청을 구별하고 부분 조회를 알린다 · "+(missing?"조회 실패":"정상"),async({page})=>{
    await page.clock.setFixedTime(new Date(at));
    const dot={ id:id(4),caseId:id(5),dutyId:id(5),caseTitle:"합성 기관 회의 준비",stepKey:seedStep.key,
      stepTitle:"진행",dotKey:"chairs",dotTitle:"참석 좌석 수 확인",occurrenceOn:null,startOn:"2026-12-17",dueOn:today,
      requesterId:ids.staff,requesterName:staffName,assigneeId:ids.operator,assigneeName:managerName,
      canWork:true,canManage:false,revision:1,done:false,note:"좌석 확인",response:"",metadata:emptyDutyMetadata,files:[],sharedFiles:[] };
    // A single-day assignment is scheduled today, without an explicit deadline.
    const scheduled={...dot,id:id(6),dotKey:"print",dotTitle:"안내문 출력",startOn:today};
    const {commands}=await scenario(page,"operator",[],{
      dotPlanRpc:route=>route.fulfill({json:{rows:[dot,scheduled]}}),
      helpRpc:(route,rpc)=>rpc.endsWith("_help_v1")&&missing?route.fulfill({status:400,json:{code:"TEST"}})
        :route.fulfill({json:rpc.endsWith("_help_v1")?[request]:rpc.endsWith("_count_v1")?0:[]}),
    });
    await page.goto("/?view=common-staff-duties&dutyWindow=today");
    if(missing)await expect(page.locator(".today-warning").filter({hasText:"받은 자료 요청"})).toBeVisible();
    else await expect(page.locator(".today-counts")).toContainText("남은 업무 3건");
    await page.getByRole("button",{name:"업무 도우미",exact:true}).click();
    await page.getByRole("button",{name:"남은 업무",exact:true}).click();
    const answer=page.locator(".ta-reply");
    await expect(answer).toContainText(dot.dotTitle);
    if(missing){
      await expect(answer).toContainText("일부 기록을 확인하지 못해");
      await expect(answer).not.toContainText("남은 업무 0건");
    }else{
      await expect(answer).toContainText("남은 업무 3건");
      await expect(answer).toContainText(scheduled.dotTitle);
      await expect(answer.locator(".ta-agenda")).toHaveCount(3);
      await expect(answer.locator("a[href*='stageHelp=']")).toHaveAttribute("href","?view=common-staff-duties&stageHelp="+request.id);
      const input=page.getByRole("textbox",{name:"도우미에게 입력"});
      await input.fill("오늘 마감인 협조만 보여줘");
      await input.press("Enter");
      await expect(answer).toContainText("오늘 마감인 협조 1건");
      await expect(answer.locator(".ta-agenda")).toHaveCount(1);
      await expect(answer.locator(".ta-agenda")).toContainText(dot.dotTitle);
    }
    expect(commands).toHaveLength(0);
  });
}
for (const width of [320,1149]) {
  test("실시간 자료 요청·답변 대기·배정·공동 담당 갱신 및 회수 · "+width,async({page},info)=>{
    await page.setViewportSize({width,height:909});
    await page.clock.setFixedTime(new Date(at));
    const pending = {...request, id:id(3), caseTitle:"합성 대기 자료",state:"answered" as const, response:"준비 중입니다",answeredAt:at,canAnswer:false};
    const rows: StageHelpRequest[] = [pending];
    const tasks=new Map<string,Partial<SharedDuty>>();
    const dot = { id:id(4),caseId:id(5),dutyId:id(5),caseTitle:"합성 기관 회의 준비",stepKey:seedStep.key,
      stepTitle:"진행",dotKey:"chairs",dotTitle:"참석 좌석 수 확인",occurrenceOn:null,startOn:width===320?null:today,dueOn:width===320?null:today,
      requesterId:ids.staff,requesterName:staffName,assigneeId:ids.operator,assigneeName:managerName,
      canWork:true,canManage:false,revision:1,done:false,note:"좌석 확인",response:"",metadata:emptyDutyMetadata,files:[],sharedFiles:[] };
    let assigned=false,fail=false;
    const {cases,commands}=await scenario(page,"operator",[],{
      calendarOverrides:tasks,
      dotPlanRpc:route=>route.fulfill({json:{rows:assigned?[dot]:[]}}),
      helpRpc:(route,rpc)=>rpc.endsWith("_help_v1") && fail ? route.fulfill({status:400,json:{code:"TEST"}})
        : route.fulfill({json:rpc.endsWith("_help_v1") ? rows : rpc.endsWith("_count_v1") ? 0 : []}),
    });
    const feed=await mockFeed(page,ids.operator);
    await page.goto("/?view=common-staff-duties&dutyWindow=today");
    const timeline=page.locator(".today-timeline");
    await expect.poll(()=>!!feed()).toBeTruthy();
    const counts=timeline.locator(".today-counts");
    await expect(timeline.locator(".today-help-waiting")).toContainText(pending.caseTitle);
    await expect(counts).toContainText("남은 업무 0건");
    await expect(timeline.locator("[data-update]")).toHaveCount(0);
    const wake=feed()!;
    rows.push({...request});
    wake(ids.staff);
    await page.waitForTimeout(450);
    const card=timeline.locator('[data-help="'+request.id+'"]');
    await expect(card).toHaveCount(0);
    wake();
    await expect(card).toBeVisible({timeout:4800});
    await expect(card).toContainText(request.caseTitle);
    await expect(card).toHaveAttribute("data-update","새 자료 요청");
    await expect(card.getByRole("button",{name:/완료/})).toHaveCount(0);
    await expect(card).toContainText(request.note);
    await expect(card.getByRole("link")).toHaveAttribute("href","?view=common-staff-duties&stageHelp="+request.id);
    await expect(timeline.locator(".today-update-notice")).toContainText(request.caseTitle);
    await expect(counts).toContainText("남은 업무 1건");
    expect(await timeline.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:info.outputPath("request-"+width+".png")});
    rows[1]={...request,state:"answered",canAnswer:false,response:"확인 요청 중",answeredAt:at};
    assigned=true;
    const joint={...seedCase(false),id:id(6),dutyId:id(6),assigneeId:ids.staff,assigneeName:staffName,
      title:"공동 교구 점검",dueOn:today};
    cases.set(joint.id,joint);
    tasks.set(joint.id,{visibility:"private",assignmentRole:"coassignee",coAssignees:[{id:ids.operator,name:managerName}]});
    wake();
    const waiting=timeline.locator(".today-help-waiting");
    await expect(waiting.locator(":scope > summary")).toContainText("요청자 확인 대기");
    await expect(waiting.locator(":scope > summary")).toContainText("2건");
    await waiting.locator(":scope > summary").click();
    await expect(card).toContainText("확인할 차례");
    await card.getByText("요청과 내 답변 보기").click();
    await expect(card).toContainText("확인 요청 중");
    await expect(card.getByRole("button",{name:/종료|확인 완료/})).toHaveCount(0);
    await expect(timeline.locator('[data-update="새 점 업무 배정"]')).toContainText(dot.dotTitle);
    await expect(timeline.locator('[data-update="새 공동 담당"]')).toContainText(joint.title);
    await expect(counts).toContainText("남은 업무 1건");
    await page.screenshot({path:info.outputPath("assigned-"+width+".png")});
    await expect(timeline.locator(".today-update-notice")).toHaveCount(0,{timeout:6000});
    await expect(card).toHaveCount(1);
    await timeline.getByRole("button",{name:"협조 요청 보기",exact:true}).click();
    await expect(timeline.locator(".tt-inbox")).toContainText(request.caseTitle);
    assigned=false;cases.delete(joint.id);rows.splice(1,1);wake();
    await expect(timeline.locator(".tt-inbox")).not.toContainText(request.caseTitle);
    await timeline.getByRole("button",{name:"뒤로가기"}).click();
    await expect(card).toHaveCount(0);
    await expect(counts).toContainText("남은 업무 0건");
    fail=true;wake();
    await expect(timeline.getByRole("alert")).toContainText("받은 자료 요청");
    fail=false;
    await timeline.getByRole("button",{name:"다시 조회"}).click();
    await expect(timeline.locator(".today-help-waiting")).toContainText(pending.caseTitle);
    expect(commands).toEqual([]);
  });
}

for(const mode of ["direct","inbox","stale"]){
  const stale=mode==="stale";
  test(mode+" · 내가 보낸 자료 요청을 답변과 대조하고 "+(stale?"회수·수정 시 검토를 다시 요구한다":"검토한 건만 한 번 종결한다"),async({page},info)=>{
    await page.clock.setFixedTime(new Date(at));
    const reply:StageHelpRequest={...request,senderId:ids.operator,recipientId:ids.staff,senderName:managerName,recipientName:staffName,
      canAnswer:false,canResolve:true,state:"answered",answeredAt:at,response:"어제 제출했습니다.",replyRevision:3};
    const writes:unknown[]=[];
    await scenario(page,"operator",[],{helpRpc:(route,rpc)=>{
      const data=route.request().postDataJSON();
      if(rpc.endsWith("_help_command_v1")){
        writes.push(data.p_command);
        reply.state="resolved";reply.resolvedAt=at;reply.canResolve=false;reply.resolverName=managerName;
        return route.fulfill({json:{id:reply.id}});
      }
      if(rpc.endsWith("_help_v1")){
        if(stale&&data.p_help_id){reply.replyRevision=4;reply.response="제출 날짜 정정";}
        return route.fulfill({json:[reply]});
      }
      return route.fulfill({json:rpc.endsWith("_count_v1")?0:[]});
    }});
    await page.goto("/?view=common-staff-duties&dutyWindow=today");
    const lane=page.locator(".today-cooperation");
    const counts=page.locator(".today-counts");
    await expect(counts).toContainText("남은 업무 1건");
    await expect(lane).toContainText("내가 답변 확인");
    if(mode==="inbox"){
      await lane.getByRole("button",{name:"협조 요청 보기"}).click();
      await page.locator(".tt-panel").getByRole("button",{name:"보낸 요청"}).click();
    }
    const target=mode==="inbox"?page.locator(".tt-panel"):lane;
    const finish=target.getByRole("button",{name:"확인 완료",exact:true});
    await expect(finish).not.toBeVisible();
    await target.getByText(mode==="inbox"?"요청·답변 보기":"답변 검토하기",{exact:true}).click();
    await expect(target).toContainText(reply.note);
    await expect(target).toContainText(reply.response);
    expect(writes).toEqual([]);
    await page.screenshot({path:info.outputPath("review.png")});
    await finish.click();
    if(stale){
      await expect(page.getByRole("alert")).toContainText("최신 내용을 다시 확인");
      await expect(counts).toContainText("남은 업무 1건");
      await expect(page.locator(".today-celebration")).toHaveCount(0);
      expect(writes).toEqual([]);
    }else{
      await expect(page.locator(".today-celebration")).toContainText(reply.caseTitle);
      if(mode==="inbox")await target.getByRole("button",{name:"뒤로가기"}).click();
      await expect(lane).not.toContainText(reply.caseTitle);
      await expect(counts).toContainText("남은 업무 0건");
      await openTodaySection(page, "완료 내역");
      await expect(page.getByRole("button", { name: "오늘 1건", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("list", { name: "완료한 업무" })).toContainText(reply.caseTitle);
      expect(writes).toEqual([{op:"resolve",id:reply.id,expectedRevision:3}]);
    }
  });
}
