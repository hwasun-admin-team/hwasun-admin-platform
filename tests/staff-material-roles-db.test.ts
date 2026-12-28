import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { seoulToday } from "../src/directory-presentation";
import { dutyDateAdd } from "../src/staff-duty-progress";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { changeDotPlan, dotHelperC, dotWorkflowCommand, saveDotPlan, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupCooperationDatabase();
  // The receipt migrations reference the holiday tables. No network or cron in this fixture.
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
    "20261223081000_staff_receipt_followups", "20261224012149_staff_pending_materials",
    "20261224020000_staff_material_roles", "20261224030000_staff_material_review",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8").replaceAll("\r\n","\n"));
}, 120_000);
afterAll(() => db.close());

const today = seoulToday(), yesterday = dutyDateAdd(today,-1);
const once = "[자료 등록 필요]", daily = once + "[날짜별]", retain = "[요청자]";
type Gap = {
  caseId:string; stepKey:string; dotKey:string; hint:string; planId:string|null; occurrenceOn:string|null;
  canUpload:boolean; role:string; done:boolean;
};
async function pending(actor:string, caseId:string) {
  const {items} = await asActor<{items:Gap[]}>(actor,
    "select public.portal_staff_pending_materials_v1($1,$2) result",[project,actor]);
  return items.filter(row=>row.caseId===caseId).sort((a,b)=>String(a.occurrenceOn).localeCompare(String(b.occurrenceOn)));
}
async function create(mode:string) {
  const input = dotWorkflowCommand();
  const command = {
    ...input, task:{...input.task,dueOn:today,calendar:{importance:"high",startOn:yesterday,recurring:false,color:null}},
    steps:input.steps.map(s=>s.key!==sourceStep ? s : {
      ...s,subtasks:[{key:"inspect",title:"점검",important:false,done:false,recurrence:"repeat",evidenceHint:mode+" 점검표"}],
    }),
  };
  return (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),command])).id;
}
async function assign(mode=once) {
  const caseId = await create(mode);
  const {id} = await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:colleague,note:"점검 요청",startOn:today,dueOn:today}));
  return {caseId,id};
}
async function repeat(mode=daily, assigneeId:string|null=colleague) {
  const caseId = await create(mode);
  await changeDotPlan(owner,{op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
    startOn:yesterday,dueOn:today,assigneeId,note:assigneeId ? "매일 점검" : ""});
  const {rows} = await db.query<{id:string}>(`select id from portal_private.staff_workflow_dot_plans
    where project_id=$1 and case_id=$2 order by occurrence_on`,[project,caseId]);
  expect(rows).toHaveLength(2);
  return {caseId,prior:rows[0].id,current:rows[1].id};
}
async function close(caseId:string) {
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종료' where id=$1",[caseId]);
  await db.query("update portal_private.staff_duty_tasks set completed_at=now(),completed_by=assignee_id,completed_by_name=assignee_name where id=$1",[caseId]);
}
const prepare=(actor:string,caseId:string,planId:string|null,file:string)=>planId
  ? asActor<{path:string}>(actor,
    "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','점검표.txt','text/plain',3,$7) result",
    [project,actor,caseId,planId,file,sourceStep,"b".repeat(64)])
  : asActor<{path:string}>(actor,
    "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,'inspect','점검표.txt','text/plain',3,$6) result",
    [project,actor,caseId,file,sourceStep,"b".repeat(64)]);
const put=(actor:string,path:string)=>asActor(actor,
  "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
  [path,actor,{size:3,mimetype:"text/plain"}]);
const commit=(actor:string,caseId:string,file:string)=>asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,actor,caseId,file]);
async function submit(actor:string,caseId:string,planId:string|null) {
  const file = randomUUID();
  const {path} = await prepare(actor,caseId,planId,file);
  await put(actor,path);
  expect((await commit(actor,caseId,file)).id).toBe(file);
  return file;
}

it("자료 안내만 있는 협조는 완료해도 누구에게도 새 자료를 요구하지 않는다",async()=>{
  const {caseId,id} = await assign("참고용");
  await changeDotPlan(colleague,{op:"setDone",id,done:true,expectedRevision:1});
  for (const actor of [owner,colleague,dotHelperC]) expect(await pending(actor,caseId)).toEqual([]);
});

it("기본 협조 자료는 담당자가 등록하고 요청자는 추적한다. 파일 회수 시 재등록 대상이 된다",async()=>{
  const {caseId,id} = await assign();
  expect(await pending(colleague,caseId)).toMatchObject([{canUpload:true,planId:id,occurrenceOn:null,hint:"점검표"}]);
  expect(await pending(owner,caseId)).toMatchObject([{canUpload:false,role:"monitor"}]);
  for (const actor of [manager,dotHelperC]) expect(await pending(actor,caseId)).toEqual([]);
  const file = await submit(colleague,caseId,id);
  for (const actor of [owner,colleague]) expect(await pending(actor,caseId)).toEqual([]);
  const {rows} = await asActor<{rows:{revision:number}[]}>(colleague,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,colleague,id]);
  await asActor(colleague,"select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{kind:"dot",targetId:id,fileId:null,expectedRevision:rows[0].revision,expectedFiles:[file]}]);
  expect(await pending(colleague,caseId)).toMatchObject([{canUpload:true,planId:id}]);
  expect(await pending(owner,caseId)).toMatchObject([{canUpload:false,role:"monitor"}]);
});

it("요청자가 맡은 공통 자료는 기존 점 업무의 원본 업로드 경로를 쓴다",async()=>{
  const {caseId} = await assign(once+retain);
  expect(await pending(owner,caseId)).toMatchObject([{canUpload:true,planId:null,hint:"점검표"}]);
  expect((await pending(colleague,caseId)).some(row=>row.canUpload)).toBe(false);
  await submit(owner,caseId,null);
  expect(await pending(owner,caseId)).toEqual([]);
});

it.each(["accept","refuse"])("인계 승인 후 동료의 %s 응답에 따라 등록 의무와 파일 권한이 함께 바뀐다",async action=>{
  const {caseId,id} = await assign();
  const adjust=<T=unknown>(actor:string,cmd:object)=>asActor<T>(actor,
    "select public.portal_staff_dot_adjustments_v1($1,$2,$3,$4) result",[project,actor,cmd,randomUUID()]);
  await adjust(colleague,{op:"propose",id,kind:"transfer",reason:"일정 중복",candidateId:dotHelperC,
    startOn:null,dueOn:null,expectedRevision:1});
  const {rows} = await adjust<{rows:{id:string;planId:string}[]}>(owner,{op:"notices"});
  const adjustmentId = rows.find(r=>r.planId===id)!.id;
  await adjust(owner,{op:"decide",id,adjustmentId,action:"approve",message:"",expectedRevision:2});
  expect(await pending(dotHelperC,caseId)).toEqual([]);
  expect(await pending(colleague,caseId)).toMatchObject([{canUpload:true,planId:id}]);
  await expect(prepare(dotHelperC,caseId,id,randomUUID())).rejects.toThrow();
  const file = randomUUID();
  await put(colleague,(await prepare(colleague,caseId,id,file)).path);
  await adjust(dotHelperC,{op:"respond",id,adjustmentId,action,reason:action==="accept"?"":"출장",expectedRevision:3});
  const next = action==="accept" ? dotHelperC : colleague;
  const other = action==="accept" ? colleague : dotHelperC;
  expect(await pending(other,caseId)).toEqual([]);
  expect(await pending(next,caseId)).toMatchObject([{canUpload:true,planId:id}]);
  await expect(prepare(other,caseId,id,randomUUID())).rejects.toThrow();
  if(action==="accept"){
    await expect(commit(colleague,caseId,file)).rejects.toThrow();
    await submit(dotHelperC,caseId,id);
  } else expect((await commit(colleague,caseId,file)).id).toBe(file);
  expect(await pending(owner,caseId)).toEqual([]);
});

it("매일 반복해도 공통 자료는 한 번만 등록한다",async()=>{
  const {caseId} = await repeat(once);
  const [request] = await pending(colleague,caseId);
  expect(await pending(colleague,caseId)).toHaveLength(1);
  expect(request).toMatchObject({canUpload:true,occurrenceOn:null,planId:expect.any(String)});
  await submit(colleague,caseId,request.planId);
  for (const actor of [owner,colleague]) expect(await pending(actor,caseId)).toEqual([]);
});

it("어제 완료한 협조 자료를 오늘 올려도 오늘 회차가 사라지거나 완료가 취소되지 않는다",async()=>{
  const {caseId,prior,current} = await repeat();
  await changeDotPlan(colleague,{op:"setDone",id:prior,expectedRevision:1,done:true});
  expect(await pending(colleague,caseId)).toMatchObject([
    {canUpload:true,planId:prior,occurrenceOn:yesterday,done:true,hint:"점검표"},
    {canUpload:true,planId:current,occurrenceOn:today,done:false,hint:"점검표"},
  ]);
  await submit(colleague,caseId,prior);
  expect(await pending(colleague,caseId)).toMatchObject([{planId:current,occurrenceOn:today,done:false}]);
  expect(await pending(owner,caseId)).toMatchObject([{role:"monitor",canUpload:false,occurrenceOn:today}]);
  const {rows} = await db.query<{occurrence_done:boolean}>(`select occurrence_done from portal_private.staff_workflow_dot_plans
    where project_id=$1 and case_id=$2 order by occurrence_on`,[project,caseId]);
  expect(rows.map(row=>row.occurrence_done)).toEqual([true,false]);
  await submit(colleague,caseId,current);
  expect(await pending(owner,caseId)).toEqual([]);
});

it("오늘 배정만 취소하면 오늘 자료만 상위 담당자에게 돌아간다",async()=>{
  const {caseId,prior,current} = await repeat();
  await changeDotPlan(owner,{op:"cancel",id:current,expectedRevision:1});
  expect(await pending(colleague,caseId)).toMatchObject([{planId:prior,canUpload:true}]);
  expect(await pending(owner,caseId)).toMatchObject([
    {occurrenceOn:yesterday,canUpload:false},{planId:current,occurrenceOn:today,canUpload:true},
  ]);
  await expect(prepare(colleague,caseId,current,randomUUID())).rejects.toThrow();
  await submit(owner,caseId,current);
  expect(await pending(colleague,caseId)).toMatchObject([{planId:prior,canUpload:true}]);
});

it.each(["개인","요청자 유지","협조 담당자"])("종료된 띠 업무의 날짜별 자료를 %s 권한으로 보완한다",async mode=>{
  const {caseId,prior,current} = await repeat(mode==="요청자 유지"?daily+retain:daily,mode==="개인"?null:colleague);
  const actor = mode==="협조 담당자"?colleague:owner;
  const other = actor===owner?colleague:owner;
  await close(caseId);
  expect(await pending(actor,caseId)).toMatchObject([
    {planId:prior,canUpload:true,done:true,hint:"점검표"},
    {planId:current,canUpload:true,done:true,hint:"점검표"},
  ]);
  await expect(prepare(other,caseId,prior,randomUUID())).rejects.toThrow();
  await expect(prepare(dotHelperC,caseId,current,randomUUID())).rejects.toThrow();
  await submit(actor,caseId,current);
  expect(await pending(actor,caseId)).toMatchObject([{planId:prior,done:true}]);
  await expect(prepare(actor,caseId,current,randomUUID())).rejects.toThrow();
  await submit(actor,caseId,prior);
  expect(await pending(actor,caseId)).toEqual([]);
  const {rows} = await db.query("select status,outcome from portal_private.staff_workflow_cases where id=$1",[caseId]);
  expect(rows).toEqual([{status:"closed",outcome:"종료"}]);
});

it("날짜 없는 공통 파일은 개인이 매일 올릴 자료를 대신하지 않는다",async()=>{
  const {caseId,prior,current} = await repeat(daily,null);
  await submit(owner,caseId,null);
  expect(await pending(owner,caseId)).toMatchObject([
    {planId:prior,occurrenceOn:yesterday,canUpload:true},
    {planId:current,occurrenceOn:today,canUpload:true},
  ]);
});

it("협조자가 별도로 올린 수행 결과는 요청자에게 남겨 둔 등록 의무를 해소하지 않는다",async()=>{
  const {caseId,id} = await assign(once+retain);
  await submit(colleague,caseId,id);
  expect(await pending(owner,caseId)).toMatchObject([{role:"owner",canUpload:true,planId:null}]);
  await submit(owner,caseId,null);
  expect(await pending(owner,caseId)).toEqual([]);
});

it("담당자에게 맡긴 자료는 요청자가 별도 파일을 올려도 담당자에게 남는다",async()=>{
  const {caseId,id} = await assign();
  await submit(owner,caseId,null);
  expect(await pending(colleague,caseId)).toMatchObject([{role:"delegate",canUpload:true,planId:id}]);
  expect(await pending(owner,caseId)).toMatchObject([{role:"monitor",canUpload:false}]);
});

it("요청자가 날짜별로 등록한 자료가 동료의 수행 결과나 동료가 열 수 있는 자료로 노출되지 않는다",async()=>{
  const {caseId,prior,current} = await repeat(daily+retain);
  const file = randomUUID();
  const {path} = await prepare(owner,caseId,prior,file);
  await put(owner,path);
  await commit(owner,caseId,file);
  expect(await pending(owner,caseId)).toMatchObject([{occurrenceOn:today,planId:current,canUpload:true}]);
  const visible=(actor:string)=>asActor<boolean>(actor,
    "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",[path]);
  expect(await visible(owner)).toBe(true);
  expect(await visible(colleague)).toBe(false);
  const {rows} = await asActor<{rows:{files:{id:string}[]}[]}>(colleague,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,colleague,prior]);
  expect(rows[0].files.map(f=>f.id)).not.toContain(file);
});

it("협조 담당자가 등록할 필요가 없을 때도 요청자가 맡은 범위를 알 수 있다",async()=>{
  const {caseId,current}=await repeat(daily+retain);
  const {rows}=await asActor<{rows:{materialRule:{byOwner:boolean;perDay:boolean}}[]}>(colleague,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,colleague,current]);
  expect(rows[0].materialRule).toEqual({byOwner:true,perDay:true});
  expect(await pending(colleague,caseId)).toEqual([]);
});


it("대리 배정한 관리자와 업무 담당자는 추적만 하고 실제 배정된 직원만 필수 자료를 등록한다",async()=>{
  const caseId=await create(once);
  const {id}=await changeDotPlan(manager,saveDotPlan(caseId,{assigneeId:colleague,note:"대리 요청",startOn:today,dueOn:today}));
  for(const actor of [owner,manager]){
    expect(await pending(actor,caseId)).toMatchObject([{role:"monitor",canUpload:false,planId:id}]);
  }
  expect(await pending(colleague,caseId)).toMatchObject([{role:"delegate",canUpload:true}]);
  expect(await pending(dotHelperC,caseId)).toEqual([]);
  await submit(colleague,caseId,id);
  for(const actor of [owner,manager,colleague]) expect(await pending(actor,caseId)).toEqual([]);
});
