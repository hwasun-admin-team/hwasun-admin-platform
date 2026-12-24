import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, sourceStep } from "./staff-workflow-dot-plans-db.fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";

beforeAll(async () => {
  await setupCooperationDatabase();
  // Empty holiday tables instead of enabling network import and cron in PGlite.
  await db.exec(`create table portal_private.calendar_holiday_years(year integer primary key, days jsonb);
    create table portal_private.calendar_holiday_corrections(project_id uuid,holiday_date date,action text,revision integer);`);
  for (const name of [
    "20261222030139_staff_calendar_read_efficiency", "20261222064108_staff_dot_requester_detail",
    "20261223004448_staff_duty_occurrence", "20261223010815_staff_cooperation_guards",
    "20261223010830_staff_check_days", "20261223010843_staff_stage_daily",
    "20261223011613_staff_cooperation_own_completion", "20261223034121_staff_today_personal_history",
    "20261223041736_staff_dot_adjustments", "20261223045555_staff_dot_handoff_consent",
    "20261223060322_staff_work_receipts", "20261223060346_staff_dot_reoffer",
    "20261223070400_staff_dot_questions", "20261223072100_staff_work_inbox",
    "20261223081000_staff_receipt_followups",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8"));
},120000);
afterAll(()=>db.close());

type Row = {
  kind:string; id:string; date:string|null; recipientId:string; seenAt:string|null; remindAt:string|null; alertAt:string|null;
  turnAt:string; decision:string|null; canNudge:boolean; revision:number; done:boolean;
  difficultyAt:string|null; lastMessageAt:string|null; canViewThread:boolean; canMessage:boolean;
  parentStartDate:string|null; dueAt:string|null; alert:string|null; decidedAt:string|null;
};
const rpc = async(actor:string,cmd:object,as=actor) =>
  (await asActor<{rows:Row[]}>(actor,"select public.portal_staff_work_receipts_v1($1,$2,$3) result",[project,as,cmd])).rows;
const receipts = async(actor:string,cmd:object={op:"list"},as=actor) => {
  const {op,id,date,recipientId}=cmd as Partial<Row>&{op:string};
  if(op==="list" || "expectedTurnAt" in cmd)return rpc(actor,cmd,as);
  const row=(await rpc(actor,{op:"list",date})).find(r=>r.id===id && r.recipientId===recipientId);
  return rpc(actor,{...cmd,expectedTurnAt:row?.turnAt??"2000-01-01T00:00:00Z"},as);
};
const get = async(actor:string,id:string,date?:string) => (await receipts(actor,{op:"list",date})).find(r=>r.id===id);
const respond = (id:string,expectedRevision:number,fields:object={}) =>
  ({op:"respond",kind:"dot",id,recipientId:colleague,expectedRevision,...fields});
const fixture=async(sender=owner)=>{
  const caseId=await createDotCase();
  const {id}=await changeDotPlan(sender,saveDotPlan(caseId,{assigneeId:colleague,note:"실습"}));
  return {id,caseId};
};
const denied={code:"42501"}, stale={code:"40001"}, invalid={code:"22023"};

it("같은 담당자에게 다시 배정해도 과거 배정 화면에서 응답하지 못한다",async()=>{
  const {id}=await fixture();
  const expectedTurnAt=(await get(colleague,id))!.turnAt;
  await db.query("update portal_private.staff_workflow_dot_plans set receipt_assigned_at=receipt_assigned_at+interval '1 second' where id=$1",[id]);
  await expect(rpc(colleague,respond(id,0))).rejects.toMatchObject(invalid);
  await expect(receipts(colleague,respond(id,0,{expectedTurnAt}))).rejects.toMatchObject(stale);
  expect(await get(colleague,id)).toMatchObject({seenAt:null,revision:0});
});

it("열람·확인·결정·수정·완료는 별도이며 발신자·제삼자는 수신자를 대신할 수 없다",async()=>{
  const {id}=await fixture();
  expect(await get(owner,id)).toMatchObject({seenAt:null,canRespond:false,revision:0});
  expect(await get(colleague,id)).toMatchObject({seenAt:null,canRespond:true,revision:0});
  expect(await get(dotHelperC,id)).toBeUndefined();
  for(const user of [owner,manager,dotHelperC])await expect(receipts(user,respond(id,0))).rejects.toMatchObject(denied);
  await expect(receipts(owner,respond(id,0),colleague)).rejects.toMatchObject(denied);
  await expect(receipts(colleague,respond(id,0,{date:"2026-10-12"}))).rejects.toMatchObject(denied);
  const seen=(await receipts(colleague,respond(id,0))).find(r=>r.id===id)!;
  expect(seen).toMatchObject({done:false,decision:null,revision:1});
  expect(Date.parse(seen.remindAt!)-Date.parse(seen.seenAt!)).toBe(3*3600000);
  expect(await get(owner,id)).toMatchObject({seenAt:seen.seenAt,alert:"changed"});
  await expect(receipts(colleague,respond(id,0))).rejects.toMatchObject(stale);
  await receipts(colleague,respond(id,1,{decision:"planning"}));
  expect(await get(owner,id)).toMatchObject({decision:"planning",seenAt:seen.seenAt,remindAt:null});
  await receipts(colleague,respond(id,2,{decision:"working"}));
  expect(await get(owner,id)).toMatchObject({decision:"working",seenAt:seen.seenAt,done:false});
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:1,done:true});
  expect(await get(owner,id)).toMatchObject({alert:null,done:true,canRespond:false,canNudge:false});
  await expect(receipts(colleague,respond(id,3))).rejects.toMatchObject(denied);
});

const adjust=(actor:string,cmd:object) => asActor<{id:string}>(actor,
  "select public.portal_staff_dot_adjustments_v1($1,$2,$3,$4) result",[project,actor,cmd,randomUUID()]);
const duty=(actor:string,cmd:object)=>asActor<{id:string;revision:number}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),cmd]);
const stage=(actor:string,cmd:object)=>asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),cmd]);
const days=async()=> (await db.query<{yesterday:string;today:string;tomorrow:string}>(`
  select (d-1)::text yesterday,d::text today,(d+1)::text tomorrow
  from (select (statement_timestamp() at time zone 'Asia/Seoul')::date d) t`)).rows[0];

it("인계 후보에게는 전용 응답만 허용하고 수락 전까지 기존 담당자를 보존한다",async()=>{
  const {id}=await fixture();
  await receipts(colleague,respond(id,0,{decision:"hold"}));
  await adjust(owner,{op:"offer",id,expectedRevision:1,candidateId:dotHelperC});
  const offer=(await receipts(dotHelperC)).find(r=>r.kind==="offer");
  expect(offer).toMatchObject({kind:"offer",canRespond:true,seenAt:null,parentTitle:null,stageName:null,
    parentStartDate:null,parentDueDate:null,stageState:null});
  const key=offer!.id, req=respond(key,0,{kind:"offer",recipientId:dotHelperC});
  await expect(receipts(owner,req)).rejects.toMatchObject(denied);
  await expect(receipts(dotHelperC,{...req,decision:"working"})).rejects.toMatchObject(invalid);
  await receipts(dotHelperC,req);
  await receipts(dotHelperC,{...req,expectedRevision:1,delay:"tomorrow"});
  await expect(receipts(dotHelperC,{...req,expectedRevision:2,delay:"tomorrow"})).rejects.toMatchObject(invalid);
  for(const user of [owner,colleague]){
    expect(await get(user,key)).toMatchObject({seenAt:expect.any(String),alert:"changed",revision:2,parentDueDate:"2026-12-28"});
    expect(await get(user,id)).toMatchObject({recipientId:colleague,decision:"hold"});
  }
  await adjust(dotHelperC,{op:"respond",id,action:"accept",reason:"",expectedRevision:2,adjustmentId:key});
  expect(await get(colleague,key)).toBeUndefined();
  expect(await get(colleague,id)).toBeUndefined();
  expect(await get(owner,id)).toMatchObject({recipientId:dotHelperC,done:false,decision:null,seenAt:expect.any(String)});
  await expect(receipts(dotHelperC,req)).rejects.toMatchObject(denied);
});

it("거절 이후에는 예전 후보에게 알림을 주거나 같은 제안을 다시 열지 않는다",async()=>{
  const {id}=await fixture();
  await adjust(owner,{op:"offer",id,expectedRevision:1,candidateId:dotHelperC});
  const offer=(await receipts(dotHelperC)).find(r=>r.kind==="offer")!;
  await receipts(dotHelperC,respond(offer.id,0,{kind:"offer",recipientId:dotHelperC,delay:"tomorrow"}));
  await adjust(dotHelperC,{op:"respond",id,action:"refuse",reason:"수업",expectedRevision:2,adjustmentId:offer.id});
  expect(await get(dotHelperC,offer.id)).toBeUndefined();
  expect(await get(owner,id)).toMatchObject({recipientId:colleague});
});

it("어제와 오늘의 단계 점 업무는 확인·완료 기록을 섞지 않고 내일 회차는 미리 확인하지 않는다",async()=>{
  const {yesterday,today,tomorrow}=await days();
  const input=dotWorkflowCommand();
  const {id:caseId}=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...input,task:{...input.task,dueOn:tomorrow,calendar:{importance:"high",startOn:yesterday,recurring:false,color:null}}}]);
  const {id}=await changeDotPlan(owner,{op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
    startOn:yesterday,dueOn:tomorrow,assigneeId:colleague,note:"매일"});
  await expect(receipts(colleague,respond(id,0))).rejects.toMatchObject(denied);
  await expect(receipts(colleague,respond(id,0,{date:today}))).rejects.toMatchObject(denied);
  await receipts(colleague,respond(id,0,{date:yesterday,decision:"working"}));
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:1,done:true});
  expect(await get(owner,id,yesterday)).toMatchObject({done:true,decision:"working",seenAt:expect.any(String),alert:null});
  const current=(await receipts(colleague,{op:"list",date:today})).find(r=>r.date===today)!;
  expect(current).toMatchObject({done:false,seenAt:null,decision:null,revision:0,
    parentStartDate:yesterday,parentDueDate:tomorrow,stageState:null});
  await receipts(colleague,respond(current.id,0,{date:today,delay:"tomorrow"}));
  const after=(await get(owner,current.id,today))!;
  expect(Date.parse(after.remindAt!)-Date.parse(after.seenAt!)).toBe(86400000);
  const upcoming=(await receipts(colleague,{op:"list",date:tomorrow})).find(r=>r.date===tomorrow)!;
  await expect(receipts(colleague,respond(upcoming.id,0,{date:tomorrow}))).rejects.toMatchObject(denied);
});

it("개별 공동 담당과 참조자를 구분하고, 자료 요청은 제출과 동시에 응답 재알림을 종료한다",async()=>{
  const shared=await duty(owner,{op:"create",title:"공동 준비",assigneeId:owner,visibility:"team",
    coAssigneeIds:[colleague,dotHelperC],dueOn:"2027-01-29"});
  expect((await receipts(owner)).filter(r=>r.id===shared.id)).toHaveLength(2);
  expect(await get(manager,shared.id)).toBeUndefined();
  await receipts(colleague,respond(shared.id,0,{kind:"shared",decision:"priority"}));
  expect(await get(dotHelperC,shared.id)).toMatchObject({recipientId:dotHelperC,decision:null,seenAt:null});
  await expect(receipts(dotHelperC,respond(shared.id,1,{kind:"shared"}))).rejects.toMatchObject(denied);
  const caseId=await createDotCase();
  const {id}=await stage(owner,{op:"request",caseId,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"자료"});
  await receipts(colleague,respond(id,0,{kind:"stage"}));
  expect(await get(owner,id)).toMatchObject({seenAt:expect.any(String),done:false,
    parentDueDate:"2026-12-28",stageState:"requested"});
  await stage(colleague,{op:"answer",id,note:"회신"});
  expect(await get(colleague,id)).toMatchObject({alert:null,done:true,canRespond:false,remindAt:null,stageState:"answered"});
});

it("공동 담당자의 마지막 점 업무가 끝나면 그 사람의 알림만 종료한다",async()=>{
  const command=(actor:string,value:object)=>asActor<{id:string}>(actor,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),value]);
  const base=dotWorkflowCommand();
  const {id}=await command(owner,{...base,task:{...base.task,coAssigneeIds:[colleague,dotHelperC]}});
  await receipts(colleague,respond(id,0,{kind:"shared"}));
  let rev=1;
  for(const step of base.steps.slice(1)) await command(owner,{
    op:"step",id,stepKey:step.key,expectedRevision:rev++,status:"done",note:"",followUpOn:null});
  await command(colleague,{op:"setDotDone",id,stepKey:sourceStep,expectedRevision:rev,done:true,dotKey:"inspect"});
  expect(await get(colleague,id)).toMatchObject({done:true,canRespond:false,remindAt:null});
  expect(await get(dotHelperC,id)).toMatchObject({done:false,canRespond:true});
});

it("반복 체크리스트 공유 업무는 해당 날짜만 확인할 수 있다",async()=>{
  const {yesterday,today,tomorrow}=await days();
  const {id}=await duty(owner,{op:"create",title:"공동 점검",assigneeId:owner,visibility:"private",coAssigneeIds:[colleague],
    dueOn:yesterday,calendar:{startOn:null,importance:"low",color:null,recurring:true,repeat:"daily",repeatRule:{until:tomorrow}},
    structure:{section:"점검표",workType:null,checklist:[{title:"소등",workType:null,childKind:"dot"}]}});
  await receipts(colleague,respond(id,0,{kind:"shared",date:yesterday}));
  expect(await get(owner,id,yesterday)).toMatchObject({seenAt:expect.any(String)});
  expect(await get(owner,id,today)).toMatchObject({seenAt:null,done:false,
    dueDate:today,parentDueDate:tomorrow,parentStartDate:yesterday,stageState:null});
  await expect(receipts(colleague,respond(id,0,{kind:"shared",date:tomorrow}))).rejects.toMatchObject(denied);
});

const atTime=async(actor:string,id:string,time:string,date?:string)=> (await db.query<{payload:Row}>(
  `select payload from portal_private.staff_receipt_rows($1,$2,false,($3::timestamptz at time zone 'Asia/Seoul')::date,true,$3::timestamptz)
    where payload->>'id'=$4 and ($5::text is null or payload->>'date'=$5)`,[project,actor,time,id,date??null])).rows[0]?.payload;

it("지난 회차를 늦게 확인한 뒤 하루 뒤로 미룬 알림은 해당 회차에만 도착한다",async()=>{
  const {today}=await days();
  const past=new Date(Date.parse(today)-20*86400000).toISOString().slice(0,10);
  const shared=await duty(owner,{op:"create",title:"공동 점검",assigneeId:owner,visibility:"private",coAssigneeIds:[colleague],
    dueOn:past,calendar:{startOn:null,importance:"low",color:null,recurring:true,repeat:"daily",repeatRule:{until:today}},
    structure:{section:"점검표",workType:null,checklist:[{title:"소등",workType:null,childKind:"dot"}]}});
  const input=dotWorkflowCommand();
  const {id:caseId}=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...input,task:{...input.task,dueOn:today,calendar:{importance:"high",startOn:past,recurring:false,color:null}}}]);
  const daily=await changeDotPlan(owner,{op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
    startOn:past,dueOn:today,assigneeId:colleague,note:"매일"});
  for(const [kind,id] of [["dot",daily.id],["shared",shared.id]]){
    await receipts(colleague,respond(id,0,{kind,date:past,delay:"tomorrow"}));
    const item=(await get(colleague,id,past))!;
    expect(await atTime(owner,id,item.seenAt!,past)).toMatchObject({date:past,alert:"changed"});
    expect(await atTime(colleague,id,item.remindAt!,past)).toMatchObject({date:past,alert:"decision"});
    await receipts(colleague,respond(id,1,{kind,date:past,decision:"working"}));
    expect(await atTime(colleague,id,item.remindAt!,past)).toBeUndefined();
  }
});

it("서버 시각으로 3시간과 24시간을 계산하며 결정·완료하면 미결정 알림을 중단한다",async()=>{
  const {id}=await fixture();
  await receipts(colleague,respond(id,0));
  const seen=(await get(colleague,id))!;
  const time=(delta:number)=>new Date(Date.parse(seen.remindAt!)+delta).toISOString();
  expect(await atTime(colleague,id,time(-1))).not.toMatchObject({alert:"decision"});
  expect(await atTime(colleague,id,time(10))).toMatchObject({alert:"decision"});
  await receipts(colleague,respond(id,1,{decision:"priority",revisitAt:time(3600000)}));
  expect(await atTime(colleague,id,time(10))).not.toMatchObject({alert:"decision"});
  expect(await atTime(colleague,id,time(3600000))).toMatchObject({alert:"decision"});
  await receipts(colleague,respond(id,2,{delay:"tomorrow"}));
  const delayed=(await get(colleague,id))!;
  expect(delayed.decision).toBeNull();
  expect(await atTime(colleague,id,delayed.remindAt!)).toMatchObject({alert:"decision"});
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:1,done:true});
  expect(await atTime(colleague,id,delayed.remindAt!)).toMatchObject({alert:null,remindAt:null,done:true});
});

it("휴일 건너뛰기와 다음 근무일 9시 요청자 알림·10시 수신자 알림, 수동 재요청 중복 방지",async()=>{
  const {id}=await fixture();
  await db.query("update portal_private.staff_workflow_dot_plans set receipt_assigned_at='2026-12-24 10:00+09' where id=$1",[id]);
  await db.exec("insert into portal_private.calendar_holiday_years values (2026,'{\"2026-12-25\":[\"휴일\"]}')");
  expect(await atTime(owner,id,"2026-12-25 09:00+09")).toMatchObject({canNudge:false,alert:null});
  expect(await atTime(owner,id,"2026-12-28 09:00+09")).toMatchObject({canNudge:true,alert:"unseen"});
  expect(await atTime(colleague,id,"2026-12-28 09:00+09")).toMatchObject({canNudge:false,alert:null});
  expect(await atTime(colleague,id,"2026-12-28 10:00+09")).toMatchObject({alert:"unseen"});
  expect(await atTime(owner,id,"2026-12-28 10:00+09")).toMatchObject({canNudge:false});
  await db.query(`insert into portal_private.staff_work_receipts
    (project_id,kind,case_id,object_id,recipient_id,turn_at,occurrence_on,nudged_at)
    select project_id,'dot',case_id,id,assignee_id,receipt_assigned_at,'-infinity'::date,'2026-12-28 09:30+09'
    from portal_private.staff_workflow_dot_plans where id=$1`,[id]);
  expect(await atTime(colleague,id,"2026-12-28 10:00+09")).toMatchObject({alert:"nudge"});
  expect(await atTime(owner,id,"2026-12-28 10:00+09")).toMatchObject({canNudge:false,alert:null});
});

it("미결정 알림은 당일 마감보다 먼저 보이고 응답하면 과거 재요청을 대체한다",async()=>{
  const {id}=await fixture();
  await db.query("update portal_private.staff_workflow_dot_plans set receipt_assigned_at='2026-12-21 10:00+09' where id=$1",[id]);
  await db.query(`insert into portal_private.staff_work_receipts
    (project_id,kind,case_id,object_id,recipient_id,turn_at,occurrence_on,seen_at,remind_at)
    select project_id,'dot',case_id,id,assignee_id,receipt_assigned_at,'-infinity'::date,
      '2026-12-28 05:30+09','2026-12-28 08:30+09'
    from portal_private.staff_workflow_dot_plans where id=$1`,[id]);
  expect(await atTime(owner,id,"2026-12-28 09:00+09")).toMatchObject({alert:"overdue"});
  expect(await atTime(colleague,id,"2026-12-28 09:00+09")).toMatchObject({alert:"decision"});
  await db.query(`update portal_private.staff_work_receipts set nudged_at=now()-interval '1 minute',
    seen_at=null,remind_at=null where object_id=$1`,[id]);
  expect(await get(colleague,id)).toMatchObject({alert:"nudge"});
  await receipts(colleague,respond(id,1,{decision:"start"}));
  expect(await get(colleague,id)).not.toMatchObject({alert:"nudge"});
  expect(await get(owner,id)).toMatchObject({alert:"changed",decision:"start",canNudge:false});
});

it("금요일 미확인 반복 회차는 월요일에도 그 날짜로 구분한다",async()=>{
  const friday="2026-12-18";
  const {id}=await duty(owner,{op:"create",title:"주말 확인",assigneeId:owner,visibility:"private",coAssigneeIds:[colleague],
    dueOn:friday,calendar:{startOn:null,importance:"low",color:null,recurring:true,repeat:"daily",repeatRule:{until:"2026-12-21"}},
    structure:{section:"점검표",workType:null,checklist:[{title:"소등",workType:null,childKind:"dot"}]}});
  await db.query(`update portal_private.staff_duty_coassignees set receipt_assigned_at='2026-12-18 10:00+09' where duty_id=$1`,[id]);
  expect(await atTime(colleague,id,"2026-12-21 09:50+09",friday)).toBeUndefined();
  expect(await atTime(colleague,id,"2026-12-21 10:00+09",friday)).toMatchObject({alert:"unseen",date:friday});
});

it("후보가 하루 뒤로 예약한 뒤에도 미응답이면 한 시간 뒤 기존 담당자와 요청자에게만 안내한다",async()=>{
  const {id}=await fixture();
  await adjust(owner,{op:"offer",id,expectedRevision:1,candidateId:dotHelperC});
  const key=(await receipts(dotHelperC)).find(r=>r.kind==="offer")!.id;
  await receipts(dotHelperC,respond(key,0,{kind:"offer",recipientId:dotHelperC,delay:"tomorrow"}));
  const reminder=(await get(dotHelperC,key))!.remindAt!;
  expect(await atTime(dotHelperC,key,reminder)).toMatchObject({alert:"offer"});
  const later=new Date(Date.parse(reminder)+3600000).toISOString();
  for(const who of [owner,colleague])expect(await atTime(who,key,later)).toMatchObject({alert:"offer",canRespond:false});
  expect(await atTime(manager,key,later)).toBeUndefined();
});

it("인증 계정도 비공개 기록을 직접 읽거나 가상 시각을 주입할 수 없다",async()=>{
  for(const sql of [
    "select * from portal_private.staff_work_receipts",
    "select * from portal_private.staff_dot_discussions",
    "select * from portal_private.staff_dot_question_messages",
    "select * from portal_private.staff_receipt_rows(null,null,true,current_date,true,now())",
    "select * from portal_private.staff_receipt_scope(null,null,true,current_date,true,current_date,now())",
    "select portal_private.staff_receipt_days_off(null,current_date)",
  ])await expect(asActor(owner,sql,[])).rejects.toMatchObject(denied);
});

type Message={id:string;body:string;authorId:string;authorName:string;sentAt:string;kind:"question"|"reply"};
const thread=async(actor:string,row:Row)=>(
  await asActor<{messages:Message[]}>(actor,"select public.portal_staff_work_receipts_v1($1,$2,$3) result",[project,actor,
    respond(row.id,row.revision,{op:"thread",kind:row.kind,recipientId:row.recipientId,date:row.date,expectedTurnAt:row.turnAt})])
).messages;
const message=(id:string,revision:number,body:string,fields:object={})=>
  respond(id,revision,{op:"message",messageId:randomUUID(),body,...fields});
const difficulty=(id:string,revision:number,fields:object={})=>respond(id,revision,{op:"beginDifficulty",...fields});

it("질문과 답변은 실제 요청자와 담당자에게만 전달하고 재전송해도 수행 내용·업무·응답을 중복 변경하지 않는다",async()=>{
  const {id}=await fixture(manager);
  const before=(await get(colleague,id))!;
  const plan=async()=> (await db.query("select * from portal_private.staff_workflow_dot_plans where id=$1",[id])).rows;
  const original=await plan();
  expect(before).toMatchObject({canViewThread:true,canMessage:true});
  expect(await thread(manager,before)).toEqual([]);
  expect(await get(owner,id)).toMatchObject({canViewThread:false,canMessage:false});
  for(const actor of [owner,dotHelperC]){
    await expect(thread(actor,before)).rejects.toMatchObject(denied);
    await expect(receipts(actor,message(id,0,"접근 불가"))).rejects.toMatchObject(denied);
  }
  const msg=message(id,0,"서명은 어디에서 받을까요?");
  const rows=await receipts(colleague,msg);
  expect(JSON.stringify(rows)).not.toContain("서명은");
  expect(await get(manager,id)).toMatchObject({decision:"question",alert:"question",lastMessageAt:expect.any(String),revision:1});
  expect(await get(owner,id)).toMatchObject({lastMessageAt:null});
  await receipts(colleague,msg);
  await expect(receipts(colleague,{...msg,body:"다른 질문"})).rejects.toMatchObject(stale);
  await receipts(manager,message(id,1,"1층 안내실입니다."));
  const latest=(await get(colleague,id))!;
  expect(latest).toMatchObject({decision:"question",alert:"reply",revision:1,done:false});
  const history=await thread(colleague,before);
  expect(history).toMatchObject([
    {kind:"question",body:"서명은 어디에서 받을까요?",authorId:colleague,sentAt:expect.any(String),authorName:expect.any(String)},
    {kind:"reply",body:"1층 안내실입니다.",authorId:manager,sentAt:latest.lastMessageAt},
  ]);
  expect(await thread(manager,before)).toEqual(history);
  expect(await plan()).toEqual(original);
  await receipts(colleague,respond(id,1,{decision:"working"}));
  expect(await get(colleague,id)).not.toMatchObject({alert:"reply"});
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:1,done:true});
  expect(await get(manager,id)).toMatchObject({canViewThread:true,canMessage:false,done:true,alert:null});
  await expect(receipts(manager,message(id,2,"추가 제출"))).rejects.toMatchObject(denied);
  expect(await thread(manager,before)).toEqual(history);
});

it("전송하지 않은 어려움은 이전 결정을 유지하고 담당자에게만 3시간 뒤 다시 알린다",async()=>{
  const {id}=await fixture();
  await receipts(colleague,respond(id,0,{decision:"working"}));
  const baseline=await get(owner,id);
  await expect(receipts(owner,difficulty(id,1))).rejects.toMatchObject(denied);
  await receipts(colleague,difficulty(id,1));
  const when=(await get(colleague,id))!.difficultyAt!;
  const ms=Date.parse(when);
  expect(ms-Date.now()).toBeGreaterThan(3*3600000-10000);
  await receipts(colleague,difficulty(id,1));
  expect(await get(owner,id)).toEqual(baseline);
  expect(await get(colleague,id)).toMatchObject({difficultyAt:when,decision:"working",revision:1});
  expect(await atTime(colleague,id,new Date(ms-1).toISOString())).not.toMatchObject({alert:"difficulty"});
  expect(await atTime(colleague,id,when)).toMatchObject({alert:"difficulty",alertAt:when});
  expect(await atTime(owner,id,when)).not.toMatchObject({alert:"difficulty"});
  await receipts(colleague,message(id,1,"자료를 어디에서 확인하나요?"));
  expect(await atTime(colleague,id,when)).toMatchObject({difficultyAt:null,decision:"question",revision:2});
  await receipts(colleague,difficulty(id,2));
  await receipts(colleague,respond(id,2,{decision:"priority"}));
  expect(await get(colleague,id)).toMatchObject({difficultyAt:null,decision:"priority",revision:3});
  await receipts(colleague,difficulty(id,3));
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:1,done:true});
  expect(await get(colleague,id)).toMatchObject({difficultyAt:null,alert:null,done:true});
  expect((await db.query("select difficulty_at from portal_private.staff_dot_discussions where plan_id=$1",[id])).rows)
    .toEqual([{difficulty_at:null}]);
});

it("질문 없는 응답 위조·빈 질문·미래 날짜·오래된 수정본을 거부하며 요청자의 첫 메시지는 열람 처리하지 않는다",async()=>{
  const {id}=await fixture();
  for(const input of [respond(id,0,{decision:"question"}),message(id,0," \n\t"),message(id,0,"가".repeat(2001)),
    message(id,0,"문자",{messageId:"임의"}),message(id,0,"메시지",{authorId:owner}),difficulty(id,0,{body:"초안"})])
    await expect(receipts(colleague,input)).rejects.toMatchObject(invalid);
  await expect(receipts(owner,message(id,0,"임의 날짜",{date:"2099-01-01"}))).rejects.toMatchObject(denied);
  await receipts(owner,message(id,0,"추가 요청입니다."));
  expect(await get(colleague,id)).toMatchObject({alert:"reply",seenAt:null,decision:null,revision:0});
  await receipts(colleague,respond(id,0));
  await expect(receipts(colleague,difficulty(id,0))).rejects.toMatchObject(stale);
  await expect(receipts(colleague,message(id,0,"지난 응답"))).rejects.toMatchObject(stale);
  expect(await thread(owner,(await get(owner,id))!)).toHaveLength(1);
});

it.each([["schedule","extend"],["transfer","transfer"]])("정식 제안 %s 발송으로 미완료 알림을 지우며 수락 전에 담당자를 바꾸지 않는다",async(kind,decision)=>{
  const {id}=await fixture();
  await receipts(colleague,difficulty(id,0));
  await adjust(colleague,{op:"propose",id,kind,reason:"교육 일정 중복",expectedRevision:1,
    candidateId:kind==="transfer"?dotHelperC:null,startOn:kind==="schedule"?"2026-12-18":null,dueOn:kind==="schedule"?"2026-12-19":null});
  expect(await get(colleague,id)).toMatchObject({recipientId:colleague,difficultyAt:null,decision,revision:1,done:false});
  expect(await get(owner,id)).toMatchObject({decision,revision:1,seenAt:expect.any(String)});
});

it("인계 전의 질문과 답변은 후보자 및 새 담당자와 공유하지 않는다",async()=>{
  const {id}=await fixture();
  const initial=(await get(colleague,id))!;
  await receipts(colleague,message(id,0,"해당 업무 안내가 필요합니다."));
  const previous=new Set((await receipts(dotHelperC)).map(r=>r.id));
  await adjust(owner,{op:"offer",id,expectedRevision:1,candidateId:dotHelperC});
  const offer=(await receipts(dotHelperC)).find(r=>r.kind==="offer" && !previous.has(r.id))!;
  expect(offer).toMatchObject({canMessage:false,canViewThread:false});
  await expect(thread(dotHelperC,initial)).rejects.toMatchObject(denied);
  await adjust(dotHelperC,{op:"respond",id,action:"accept",reason:"",expectedRevision:2,adjustmentId:offer.id});
  const next=(await get(dotHelperC,id))!;
  expect(next).toMatchObject({lastMessageAt:null,recipientId:dotHelperC,decision:null});
  expect(await thread(dotHelperC,next)).toEqual([]);
  await expect(thread(colleague,initial)).rejects.toMatchObject(denied);
  await expect(thread(owner,initial)).rejects.toMatchObject(denied);
});

it("같은 일의 과거·현재·미래 회차마다 질문과 미완료 알림을 분리한다",async()=>{
  const {today,tomorrow}=await days();
  const past=new Date(Date.parse(today)-20*86400000).toISOString().slice(0,10);
  const input=dotWorkflowCommand();
  const {id:caseId}=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...input,task:{...input.task,dueOn:tomorrow,calendar:{importance:"high",startOn:past,recurring:false,color:null}}}]);
  const {id}=await changeDotPlan(owner,{op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
    startOn:past,dueOn:tomorrow,assigneeId:colleague,note:"회차별 대화"});
  const byDate=async(date:string)=>(await receipts(colleague,{op:"list",date})).find(r=>r.date===date && r.parentStartDate===past)!;
  const current=await byDate(today);
  const upcoming=await byDate(tomorrow);
  await expect(receipts(colleague,message(upcoming.id,0,"미래",{date:tomorrow}))).rejects.toMatchObject(denied);
  await receipts(colleague,difficulty(id,0,{date:past}));
  const pending=(await get(colleague,id,past))!;
  expect(await atTime(colleague,id,pending.difficultyAt!,past)).toMatchObject({alert:"difficulty",date:past});
  await receipts(colleague,message(id,0,"지난 확인",{date:past}));
  expect(await get(owner,id)).toMatchObject({alert:"question",date:past});
  expect(await thread(owner,pending)).toHaveLength(1);
  expect(await thread(colleague,current)).toEqual([]);
  expect(await get(colleague,current.id,today)).toMatchObject({date:today,decision:null,difficultyAt:null,lastMessageAt:null});
});

type InboxRow=Row & {requestPreview:string|null; completedAt:string|null; canExtend:boolean; canHandoff:boolean; daily:boolean};
const inbox=(actor:string,date?:string)=>asActor<{
  rows:InboxRow[];fromDate:string;toDate:string;nextDate:string|null;
}>(actor,"select public.portal_staff_work_receipts_v1($1,$2,$3) result",[project,actor,{op:"inbox",date}]);
const shiftDay=(date:string,days:number)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);

it("받은 업무함은 본인 요청 내용만 요약하며, 완료·조정·제출 후 실제 가능한 동작을 구분한다",async()=>{
  const {id}=await fixture();
  const long="관련 자료를 확인해 주세요. ".repeat(20);
  const request=await stage(owner,{op:"request",caseId:await createDotCase(),stepKey:sourceStep,
    dotKey:"inspect",recipientId:colleague,note:long});
  const shared=await duty(owner,{op:"create",title:"분담 업무",assigneeId:owner,visibility:"private",
    coAssigneeIds:[colleague],dueOn:"2027-01-29",structure:{section:"마감",workType:null,
      checklist:[{title:"소등",childKind:"dot",workType:null}]},
    metadata:{leadTeam:null,expenditure:false,budgetSource:null,paymentMethod:null,amount:null,memo:"비공개 메모"}});
  const initial=(await inbox(colleague)).rows;
  expect(initial.every(r=>r.recipientId===colleague)).toBe(true);
  expect(initial.find(r=>r.id===id)).toMatchObject({requestPreview:"실습",canExtend:true,canHandoff:true,daily:false,seenAt:null});
  expect(initial.find(r=>r.id===request.id)).toMatchObject({requestPreview:long.slice(0,160),
    requestBody:long.trim(),canExtend:true,canHandoff:true});
  expect(initial.find(r=>r.id===shared.id)).toMatchObject({requestPreview:"마감 · 소등",requestBody:"소등",section:"마감",
    canExtend:true,canHandoff:true});
  expect(JSON.stringify(initial)).not.toContain("비공개 메모");
  for(const actor of [owner,manager,dotHelperC]){
    expect((await inbox(actor)).rows.some(r=>[id,request.id,shared.id].includes(r.id))).toBe(false);
  }
  expect(await get(colleague,id)).not.toHaveProperty("requestPreview");
  await changeDotPlan(colleague,{op:"respond",id,expectedRevision:1,response:"비공개 제출"});
  await stage(colleague,{op:"answer",id:request.id,note:"비공개 답변"});
  const next=(await inbox(colleague)).rows;
  expect(next.find(r=>r.id===id)).toMatchObject({canHandoff:false,canExtend:true,done:false});
  expect(next.find(r=>r.id===request.id)).toMatchObject({completedAt:expect.any(String),done:true});
  expect(JSON.stringify(next)).not.toContain("비공개");
  await adjust(colleague,{op:"propose",id,kind:"schedule",reason:"일정 변경",expectedRevision:2,
    candidateId:null,startOn:"2026-12-18",dueOn:"2026-12-19"});
  expect((await inbox(colleague)).rows.find(r=>r.id===id)).toMatchObject({canHandoff:false,canExtend:false});
});

it("인계 후보에게는 원본 업무의 미리보기·부모 정보·대화가 노출되지 않는다",async()=>{
  const {id}=await fixture();
  const before=new Set((await inbox(dotHelperC)).rows.map(r=>r.id));
  await adjust(owner,{op:"offer",id,expectedRevision:1,candidateId:dotHelperC});
  const after=(await inbox(dotHelperC)).rows.filter(r=>!before.has(r.id));
  expect(after).toMatchObject([{kind:"offer",requestPreview:null,requestBody:null,parentTitle:null,canViewThread:false,canHandoff:false,canExtend:false}]);
  expect((await inbox(colleague)).rows.find(r=>r.id===id)).toMatchObject({canHandoff:false,canExtend:false});
});

it("알림이 사라진 1년 치 일별 점 업무도 30일씩 찾고, 오래된 회차의 새 알림은 첫 화면에서 확인한다",async()=>{
  const {today,tomorrow}=await days();
  const past=shiftDay(today,-364);
  const input=dotWorkflowCommand();
  const {id:caseId}=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...input,task:{...input.task,dueOn:tomorrow,calendar:{importance:"high",startOn:past,recurring:false,color:null}}}]);
  const {id}=await changeDotPlan(owner,{op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
    startOn:past,dueOn:tomorrow,assigneeId:colleague,note:"매일 확인하는 업무"});
  const window=await inbox(colleague);
  expect(window).toMatchObject({fromDate:shiftDay(today,-29),toDate:today,nextDate:shiftDay(today,-30)});
  const current=window.rows.filter(r=>r.requestPreview==="매일 확인하는 업무");
  expect(current).toHaveLength(30);
  expect(current[0]).toMatchObject({date:today,canExtend:false,canHandoff:true,daily:true});
  const earlier=await inbox(colleague,window.nextDate!);
  expect(earlier.rows.every(r=>r.date && r.date>=earlier.fromDate && r.date<=earlier.toDate)).toBe(true);
  expect(earlier.rows.filter(r=>r.requestPreview==="매일 확인하는 업무")).toHaveLength(30);
  expect(window.rows.some(r=>r.id===id)).toBe(false);
  const oldest=await inbox(colleague,past);
  expect(oldest.rows.find(r=>r.id===id)).toMatchObject({date:past,done:false,canRespond:true});
  await receipts(owner,message(id,0,"알림",{date:past}));
  expect((await inbox(colleague)).rows.filter(r=>r.id===id)).toMatchObject([{date:past,alert:"reply"}]);
  await receipts(colleague,respond(id,0,{date:past,decision:"working"}));
  await changeDotPlan(colleague,{op:"setDone",id,expectedRevision:1,done:true});
  expect((await inbox(colleague,past)).rows.find(r=>r.id===id)).toMatchObject({
    done:true,completedAt:expect.any(String),canRespond:false,canHandoff:false,canExtend:false});
});

it("과거 반복 공동 업무는 해당 주기와 조회 기간에 맞춰 열리고 날짜와 권한을 임의 지정할 수 없다",async()=>{
  const {today,tomorrow}=await days();
  const old=shiftDay(today,-66);
  const {id}=await duty(owner,{op:"create",title:"주간 점검",assigneeId:owner,visibility:"private",coAssigneeIds:[colleague],
    dueOn:old,calendar:{startOn:null,importance:"low",color:null,recurring:true,repeat:"weekly",repeatRule:{until:today}},
    structure:{section:"점검표",workType:null,checklist:[{title:"소등",workType:null,childKind:"dot"}]}});
  const rows=(await inbox(colleague,shiftDay(old,18))).rows.filter(r=>r.id===id);
  expect(rows.map(r=>r.date)).toEqual([shiftDay(old,14),shiftDay(old,7),old]);
  await expect(inbox(colleague,tomorrow)).rejects.toMatchObject(invalid);
  await expect(inbox(colleague,"잘못된 날짜")).rejects.toMatchObject(invalid);
  await expect(rpc(owner,{op:"inbox",recipientId:colleague})).rejects.toMatchObject(invalid);
  await expect(rpc(owner,{op:"inbox"},colleague)).rejects.toMatchObject(denied);
  for(const sql of [
    "select portal_private.staff_receipt_inbox(null,null,true,current_date,now())",
    "select * from portal_private.staff_receipt_rows(null,null,true,current_date,true,now(),current_date)",
    "select * from portal_private.staff_receipt_scope(null,null,true,current_date,true,current_date,now(),current_date)",
    "select portal_private.staff_receipt_revisit(now(),now(),null)",
  ])await expect(asActor(owner,sql,[])).rejects.toMatchObject(denied);
});

it.each(["shared","stage"])("%s 질문과 변경 제안은 두 당사자에게만 전달되며 배정·일정·결과를 바꾸지 않는다",async(kind)=>{
  const shared=kind==="shared";
  const {id}=shared?await duty(owner,{op:"create",title:"공동 회의 준비",assigneeId:owner,visibility:"private",
    dueOn:"2027-01-29",coAssigneeIds:[colleague,dotHelperC]})
    :await stage(owner,{op:"request",caseId:await createDotCase(),stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"서류 요청"});
  const readSource=async()=>shared?
    (await db.query("select * from portal_private.staff_duty_tasks where id=$1",[id])).rows:
    (await db.query("select * from portal_private.staff_workflow_stage_help where id=$1",[id])).rows;
  const initial=await readSource();
  const mine=(await get(colleague,id))!;
  if(shared)expect((await inbox(colleague)).rows.find(r=>r.id===id)).toMatchObject({section:null,requestBody:null});
  expect(mine).toMatchObject({canViewThread:true,canMessage:true,seenAt:null});
  const receiver=async()=> (await receipts(owner)).find(r=>r.id===id && r.recipientId===colleague);
  await receipts(colleague,difficulty(id,0,{kind}));
  expect(await receiver()).toMatchObject({difficultyAt:null,seenAt:null,decision:null});
  expect(await get(colleague,id)).toMatchObject({difficultyAt:expect.any(String)});
  for(const decision of ["extend","transfer","question"])
    await expect(receipts(colleague,respond(id,0,{kind,decision}))).rejects.toMatchObject(invalid);
  const proposal=message(id,0,"교육 일정 중복으로 1월 30일까지 연장을 요청합니다.",{kind,topic:"extend"});
  await expect(receipts(owner,proposal)).rejects.toMatchObject(invalid);
  await expect(thread(dotHelperC,mine)).rejects.toMatchObject(denied);
  await expect(thread(manager,mine)).rejects.toMatchObject(denied);
  await receipts(colleague,proposal);
  await receipts(colleague,proposal);
  await expect(receipts(colleague,{...proposal,topic:"transfer"})).rejects.toMatchObject(stale);
  expect(await receiver()).toMatchObject({decision:"extend",alert:"question",revision:1,seenAt:expect.any(String)});
  expect(await get(colleague,id)).toMatchObject({difficultyAt:null,revision:1});
  await receipts(owner,message(id,1,"기한을 더 확인해 볼게요.",{kind}));
  expect(await get(colleague,id)).toMatchObject({alert:"reply",revision:1});
  await receipts(colleague,message(id,1,"휴가로 동료에게 인계를 제안합니다.",{kind,topic:"transfer"}));
  expect(await receiver()).toMatchObject({decision:"transfer",alert:"question",revision:2});
  await receipts(colleague,message(id,2,"원본은 어디에 있나요?",{kind}));
  expect(await receiver()).toMatchObject({decision:"question",alert:"question",revision:3});
  const history=await thread(owner,mine);
  expect(history).toMatchObject([{kind:"question",topic:"extend",authorId:colleague},
    {kind:"reply",authorId:owner},{kind:"question",topic:"transfer"},{kind:"question",topic:"question"}]);
  expect(await thread(colleague,mine)).toEqual(history);
  if(shared){
    const other=(await get(dotHelperC,id))!;
    expect(other).toMatchObject({decision:null,seenAt:null,lastMessageAt:null});
    expect(await thread(dotHelperC,other)).toEqual([]);
  }
  expect(await readSource()).toEqual(initial);
  expect(JSON.stringify((await inbox(colleague)).rows.find(r=>r.id===id))).not.toContain("원본은 어디");
});

it("단계 자료를 제출하면 다시 결정 알림과 질문 작성 중 알림은 중단하고 보낸 대화는 읽기만 허용한다",async()=>{
  const {id}=await stage(owner,{op:"request",caseId:await createDotCase(),stepKey:sourceStep,
    dotKey:"inspect",recipientId:colleague,note:"증빙 자료 확인"});
  const row=(await get(colleague,id))!;
  expect(Date.parse(row.dueAt!)).toBe(Date.parse("2026-12-28T23:59:00+09:00"));
  const kind="stage";
  await receipts(colleague,message(id,0,"자료를 어디에 제출하나요?",{kind}));
  await receipts(colleague,respond(id,1,{kind,decision:"priority"}));
  const planned=(await get(colleague,id))!;
  await receipts(colleague,difficulty(id,2,{kind}));
  await stage(colleague,{op:"answer",id,note:"제출합니다."});
  expect(await atTime(colleague,id,planned.remindAt!)).toMatchObject({done:true,canMessage:false,
    canViewThread:true,difficultyAt:null,remindAt:null,alert:null});
  expect(await thread(owner,row)).toHaveLength(1);
  await expect(receipts(owner,message(id,2,"응답",{kind}))).rejects.toMatchObject(denied);
  expect((await inbox(colleague)).rows.find(r=>r.id===id)).toMatchObject({canExtend:false,canHandoff:false});
});

it("미결정 재검토는 3시간을 기본으로 사용하며 같은 상태에서도 시각을 변경하고 착수한 뒤에는 중단한다",async()=>{
  const {id}=await fixture();
  await receipts(colleague,respond(id,0,{decision:"planning"}));
  const first=(await get(colleague,id))!;
  expect(Date.parse(first.remindAt!)-Date.parse(first.decidedAt!)).toBe(3*3600000);
  expect(await get(owner,id)).toMatchObject({remindAt:null});
  const ownerWake=async()=> (await db.query("select revision from public.portal_staff_result_revisions where project_id=$1 and actor_id=$2",[project,owner])).rows;
  const previousWake=await ownerWake();
  const ownerAlert=await get(owner,id);
  const later=new Date(Date.parse(first.remindAt!)+3600000).toISOString();
  await receipts(colleague,respond(id,1,{decision:"planning",revisitAt:later}));
  expect(await get(owner,id)).toMatchObject({decidedAt:ownerAlert!.decidedAt,alertAt:ownerAlert!.alertAt,remindAt:null});
  expect(await ownerWake()).toEqual(previousWake);
  expect(await atTime(colleague,id,first.remindAt!)).not.toMatchObject({alert:"decision"});
  expect(await atTime(colleague,id,later)).toMatchObject({alert:"decision",revision:2});
  await receipts(colleague,respond(id,2,{decision:"start"}));
  expect(await atTime(colleague,id,later)).toMatchObject({remindAt:null,decision:"start"});
  for(const fields of [
    {decision:"priority",revisitAt:"2000-10-01T02:00:00Z"},
    {decision:"planning",revisitAt:"2099-12-26T08:00"},
    {decision:"planning",revisitAt:"2099-02-31T08:00Z"},
    {decision:"working",revisitAt:later},{decision:"priority",revisitAt:null},
    {decision:"planning",revisitAt:later,delay:"tomorrow"},{revisitAt:later},
  ]) await expect(receipts(colleague,respond(id,3,fields))).rejects.toMatchObject(invalid);
  await expect(receipts(colleague,message(id,3,"우회",{topic:"transfer"}))).rejects.toMatchObject(invalid);
  expect(await get(colleague,id)).toMatchObject({revision:3,remindAt:null});
});

it("마감이 가까우면 기본 재검토를 당기고, 직접 설정해도 마감 임박 알림은 유지한다",async()=>{
  const now="2026-12-10T12:00:00+09:00";
  const auto=async(minutes:number|null)=>(await db.query<{delta:number}>(`
    select extract(epoch from portal_private.staff_receipt_revisit($1,$1::timestamptz+($2::int*interval '1 minute'),null)-$1::timestamptz)::int/60 delta
  `,[now,minutes])).rows[0].delta;
  expect(await auto(null)).toBe(180);
  expect(await auto(90)).toBe(60);
  expect(await auto(20)).toBe(10);
  expect(await auto(-10)).toBe(15);
  const {tomorrow}=await days();
  const {id}=await duty(owner,{op:"create",title:"마감 확인",assigneeId:owner,visibility:"private",coAssigneeIds:[colleague],
    dueOn:tomorrow,calendar:{startOn:null,startTime:"09:00",endTime:"17:00",importance:"low",recurring:false,color:null}});
  const final=tomorrow+"T17:00:00+09:00";
  expect(Date.parse((await get(colleague,id))!.dueAt!)).toBe(Date.parse(final));
  const later=tomorrow+"T18:00:00+09:00";
  await receipts(colleague,respond(id,0,{kind:"shared",decision:"priority",revisitAt:later}));
  const urgent=(await atTime(colleague,id,tomorrow+"T16:30:00+09:00"))!;
  expect(urgent.alert).toBe("overdue");
  expect(Date.parse(urgent.alertAt!)).toBe(Date.parse(final)-1800000);
  expect(await atTime(colleague,id,later)).toMatchObject({alert:"decision"});
  await receipts(owner,message(id,1,"마감 전에 확인해 주세요.",{kind:"shared"}));
  await db.query("update portal_private.staff_dot_discussions set last_message_at=$2 where plan_id=$1",[id,tomorrow+"T16:25:00+09:00"]);
  expect(await atTime(colleague,id,tomorrow+"T16:30:00+09:00")).toMatchObject({alert:"reply"});
  await db.query("update portal_private.staff_work_receipts set reviewed_at=$2 where object_id=$1",[id,tomorrow+"T16:31:00+09:00"]);
  expect(await atTime(colleague,id,tomorrow+"T16:32:00+09:00")).toMatchObject({alert:null});
  expect(await atTime(colleague,id,later)).toMatchObject({alert:"decision"});
});

it("오래된 반복 회차에 보낸 제안·답변은 중복 없이 표시되고, 날짜별 검토 알림은 독립적으로 작동한다",async()=>{
  const {today}=await days(),past=shiftDay(today,-36);
  const {id}=await duty(owner,{op:"create",title:"반복 자료 점검",assigneeId:owner,visibility:"private",coAssigneeIds:[colleague],
    dueOn:past,calendar:{startOn:null,importance:"low",color:null,recurring:true,repeat:"daily",repeatRule:{until:today}},
    structure:{section:"점검표",workType:null,checklist:[{title:"파일 확인",workType:null,childKind:"dot"}]}});
  const fields={kind:"shared",date:past};
  const prior=(await get(colleague,id,past))!;
  const current=(await get(colleague,id,today))!;
  await receipts(colleague,message(id,0,"해당 일자만 요청합니다.",{...fields,topic:"transfer"}));
  expect((await receipts(owner)).filter(r=>r.id===id&&r.date===past)).toMatchObject([{alert:"question"}]);
  await receipts(owner,message(id,1,"확인하고 회신하겠습니다.",fields));
  expect((await receipts(colleague)).filter(r=>r.id===id&&r.date===past)).toMatchObject([{alert:"reply"}]);
  expect(await thread(colleague,prior)).toHaveLength(2);
  expect(await thread(colleague,current)).toEqual([]);
  const revisitAt=new Date(Date.now()+3*86400000).toISOString();
  await receipts(colleague,respond(id,1,{...fields,decision:"priority",revisitAt}));
  expect(await atTime(colleague,id,revisitAt,past)).toMatchObject({alert:"decision",date:past});
  expect(await get(colleague,id,today)).toMatchObject({decision:null,revision:0,remindAt:null});
  const nextTime=new Date(Date.now()+4*86400000).toISOString();
  await receipts(colleague,respond(id,0,{kind:"shared",date:today,decision:"planning",revisitAt:nextTime}));
  const mark=async(done:boolean,checkIndex?:number)=>{
    const {revision}= (await db.query<{revision:number}>(
      "select revision from portal_private.staff_duty_tasks where id=$1",[id])).rows[0];
    await duty(owner,{op:"setOccurrenceDone",id,date:past,done,checkIndex,expectedRevision:revision});
  };
  await mark(true,0);
  await mark(true);
  expect(await get(colleague,id,past)).toMatchObject({done:true,canMessage:false,remindAt:null});
  await mark(false);
  expect(await get(colleague,id,past)).toMatchObject({done:false,canMessage:true,remindAt:null});
  expect(await atTime(colleague,id,revisitAt,past)).toBeUndefined();
  expect(await atTime(colleague,id,nextTime,today)).toMatchObject({alert:"decision",date:today});
});
