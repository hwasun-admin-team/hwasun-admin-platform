import { materialNeedsAlert, pendingRows } from "../src/pending-materials";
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
    "20261224040000_staff_material_deadlines",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8").replaceAll("\r\n","\n"));
}, 120_000);
afterAll(() => db.close());

const today = seoulToday(), yesterday = dutyDateAdd(today,-1);
const once = "[자료 등록 필요]", daily = once + "[날짜별]";
const reason = "누락된 두 번째 쪽의 서명을 포함해 주세요.";

async function create(mode:string,dueOn=today) {
  const input = dotWorkflowCommand();
  const command = {
    ...input, task:{...input.task,dueOn,calendar:{importance:"high",startOn:yesterday,recurring:false,color:null}},
    steps:input.steps.map(s=>s.key!==sourceStep ? s : {
      ...s,subtasks:[{key:"inspect",title:"점검",important:false,done:false,recurrence:"repeat",evidenceHint:mode+" 점검표"}],
    }),
  };
  return (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),command])).id;
}
async function assign(mode=once, requester=owner,dueOn=today) {
  const caseId = await create(mode,dueOn);
  const {id} = await changeDotPlan(requester,saveDotPlan(caseId,{assigneeId:colleague,note:"점검 요청",startOn:dueOn,dueOn}));
  return {caseId,id};
}
async function repeat(mode=daily) {
  const caseId = await create(mode);
  await changeDotPlan(owner,{op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
    startOn:yesterday,dueOn:today,assigneeId:colleague,note:"매일 점검"});
  const {rows} = await db.query<{id:string}>(`select id from portal_private.staff_workflow_dot_plans
    where project_id=$1 and case_id=$2 order by occurrence_on`,[project,caseId]);
  expect(rows).toHaveLength(2);
  return {caseId,prior:rows[0].id,current:rows[1].id};
}

async function stage(caseId:string,planId:string,name="점검표.txt") {
  const file = randomUUID();
  const {path} = await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect',$7,'text/plain',3,$8) result",
    [project,colleague,caseId,planId,file,sourceStep,name,file.replaceAll("-","").repeat(2)]);
  await asActor(colleague,
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,colleague,{size:3,mimetype:"text/plain"}]);
  return file;
}
const commit=(caseId:string,file:string)=>asActor<{id:string}>(colleague,
  "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,caseId,file]);
async function submit(caseId:string,planId:string,name?:string) {
  const file = await stage(caseId,planId,name);
  expect((await commit(caseId,file)).id).toBe(file);
  return file;
}

type Gap = {caseId:string; planId:string; occurrenceOn:string|null; done:boolean; canUpload:boolean; role:string};
type Review = Gap & {
  status:"review"|"approved"|"correction"; reason:string; fileId:string; fileName:string;
  submittedAt:string; reviewedAt:string|null; reviewerName:string; canReview:boolean;
  deadlineOn?:string|null; followUp?:string; escalated?:boolean; remindAt?:string|null;
};
async function list(actor:string,caseId:string) {
  const {items,reviews} = await asActor<{items:Gap[]; reviews:Review[]}>(actor,
    "select public.portal_staff_pending_materials_v1($1,$2) result",[project,actor]);
  return {items:items.filter(r=>r.caseId===caseId),reviews:reviews.filter(r=>r.caseId===caseId)};
}
const decide = (actor:string,id:string,file:string,action:string,why="",expected=actor)=>
  asActor<{ok:boolean}>(actor,"select public.portal_staff_material_review_v1($1,$2,$3,$4,$5,$6) result",
    [project,expected,id,file,action,why]);

it("종료 뒤에도 검토 화면은 같은 원본만 열고 보완 사유는 관계자 외에 공개하지 않는다",async()=>{
  const {caseId,id}=await assign();
  const file=await submit(caseId,id);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종료' where id=$1",[caseId]);
  await decide(owner,id,file,"return",reason);
  for(const actor of [owner,colleague]){
    const result=await asActor<{rows:{files:{id:string}[]}[]}>(actor,
      "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,actor,id]);
    expect(result.rows[0].files.map(f=>f.id)).toContain(file);
    const canRead=await asActor<boolean>(actor,
      "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",
      [[project,caseId,file].join("/")]);
    expect(canRead).toBe(true);
    const parsed=pendingRows(await list(actor,caseId),today);
    expect(parsed[0]).toMatchObject({status:"correction",fileId:file,reason,done:true});
    expect(materialNeedsAlert(parsed[0],today)).toBe(actor===colleague);
  }
  for(const actor of [dotHelperC,manager]){
    expect((await list(actor,caseId)).reviews).toEqual([]);
    await expect(asActor(actor,"select reason result from portal_private.staff_material_reviews where file_id=$1",[file])).rejects.toThrow();
  }
});

it("저장 확정 전에는 자료 검토가 생기지 않고 확정 후 요청자만 검토할 수 있다",async()=>{
  const {caseId,id} = await assign();
  const file = await stage(caseId,id);
  expect(await list(owner,caseId)).toMatchObject({items:[{planId:id,role:"monitor"}],reviews:[]});
  await expect(decide(owner,id,file,"approve")).rejects.toThrow();
  await commit(caseId,file);
  const status = {planId:id,fileId:file,fileName:"점검표.txt",done:false,status:"review",canUpload:false,
    submittedAt:expect.any(String),reviewedAt:null};
  expect(await list(owner,caseId)).toMatchObject({items:[],reviews:[{...status,role:"monitor",canReview:true}]});
  expect(await list(colleague,caseId)).toMatchObject({items:[],reviews:[{...status,role:"delegate",canReview:false}]});
  for(const actor of [manager,dotHelperC]) expect(await list(actor,caseId)).toEqual({items:[],reviews:[]});
});

it("담당자 본인과 제3자, 무관한 관리자, 요청자 사칭, 잘못된 파일·업무 조합을 거부한다",async()=>{
  const {caseId,id} = await assign();
  const other = await assign();
  const file = await submit(caseId,id);
  const another = await submit(other.caseId,other.id);
  for(const actor of [manager,dotHelperC,colleague]){
    await expect(decide(actor,id,file,"approve")).rejects.toThrow();
    await expect(decide(actor,id,file,"return",reason)).rejects.toThrow();
  }
  await expect(decide(colleague,id,file,"approve","",owner)).rejects.toThrow();
  await expect(decide(owner,id,another,"return",reason)).rejects.toThrow();
  await expect(decide(owner,other.id,file,"approve")).rejects.toThrow();
  expect((await list(owner,caseId)).reviews).toMatchObject([{status:"review",fileId:file}]);
});

it("보완 사유는 필수이며 빈칸, 500자 초과, 정의되지 않은 결정을 저장하지 않는다",async()=>{
  const {caseId,id} = await assign();
  const file = await submit(caseId,id);
  for(const why of ["","   ","\t\n","가".repeat(501)]) await expect(decide(owner,id,file,"return",why)).rejects.toThrow();
  await expect(decide(owner,id,file,"other",reason)).rejects.toThrow();
  expect((await list(owner,caseId)).reviews).toMatchObject([{status:"review",reviewedAt:null}]);
  expect(await decide(owner,id,file,"return","가".repeat(500))).toMatchObject({ok:true});
  expect((await list(colleague,caseId)).reviews).toMatchObject([{status:"correction",reason:"가".repeat(500)}]);
});

it("두 차례 보완 후 확정해도 이전 제출본이 남고 업무는 자동 완료되지 않는다",async()=>{
  const {caseId,id} = await assign();
  const files = [await submit(caseId,id)];
  for(const why of [reason,"최종 서명 날짜도 확인해 주세요."]){
    const current = files[files.length-1];
    expect(await decide(owner,id,current,"return",why)).toMatchObject({ok:true});
    const request = {status:"correction",fileId:current,reason:why,canReview:false,reviewedAt:expect.any(String)};
    expect(await list(colleague,caseId)).toMatchObject({items:[],reviews:[{...request,canUpload:true}]});
    expect(await list(owner,caseId)).toMatchObject({items:[],reviews:[{...request,canUpload:false}]});
    await expect(decide(owner,id,current,"approve")).rejects.toThrow();
    const revised = await submit(caseId,id,"보완"+files.length+".txt");
    files.push(revised);
    const sent = {status:"review",fileId:revised,reason:why,canUpload:false};
    expect((await list(owner,caseId)).reviews).toMatchObject([{...sent,canReview:true}]);
    expect((await list(colleague,caseId)).reviews).toMatchObject([{...sent,canReview:false}]);
    await expect(decide(owner,id,current,"return",reason)).rejects.toThrow();
  }
  expect(await decide(owner,id,files[2],"approve")).toMatchObject({ok:true});
  for(const actor of [owner,colleague]){
    expect(await list(actor,caseId)).toMatchObject({items:[],reviews:[{
      status:"approved",fileId:files[2],canReview:false,canUpload:false,done:false,reviewedAt:expect.any(String),
    }]});
  }
  const {rows} = await db.query<{id:string}>(`select id from portal_private.staff_workflow_files where
    project_id=$1 and case_id=$2 and dot_plan_id=$3 and committed_at is not null`,[project,caseId,id]);
  expect(rows.map(r=>r.id).sort()).toEqual(files.sort());
});

it("두 화면에서 같은 자료에 다른 결정을 내려도 첫 검토만 유효하다",async()=>{
  const {caseId,id} = await assign(once,manager);
  const file = await submit(caseId,id);
  // Take both snapshots before either decision. PGlite serializes the two actor transactions.
  const [lead] = (await list(owner,caseId)).reviews;
  const [proxy] = (await list(manager,caseId)).reviews;
  for(const row of [lead,proxy]) expect(row).toMatchObject({canReview:true,fileId:file});
  expect(await decide(manager,id,proxy.fileId,"approve")).toMatchObject({ok:true});
  await expect(decide(owner,id,lead.fileId,"return",reason)).rejects.toThrow();
  await expect(decide(manager,id,proxy.fileId,"approve")).rejects.toThrow();
  expect((await list(colleague,caseId)).reviews).toMatchObject([{status:"approved",fileId:file}]);
});

it("대리 배정한 관리자의 권한을 회수하면 열어 두었던 자료의 보완 요구도 막는다",async()=>{
  const {caseId,id} = await assign(once,manager);
  const file = await submit(caseId,id);
  expect((await list(manager,caseId)).reviews).toMatchObject([{canReview:true,fileId:file}]);
  const setAccess=(value:boolean)=>db.query(`update public.portal_foundation_operators
    set can_approve=$1 where project_id=$2 and user_id=$3`,[value,project,manager]);
  try {
    await setAccess(false);
    await expect(decide(manager,id,file,"return",reason)).rejects.toThrow();
    expect(await decide(owner,id,file,"approve")).toMatchObject({ok:true});
  } finally { await setAccess(true); }
});

it("어제 완료한 점 업무만 보완하고 오늘 제출한 자료와 완료 여부를 유지한다",async()=>{
  const {caseId,prior,current} = await repeat();
  await changeDotPlan(colleague,{op:"setDone",id:prior,done:true,expectedRevision:1});
  const first = await submit(caseId,prior);
  const second = await submit(caseId,current);
  await expect(decide(owner,prior,second,"approve")).rejects.toThrow();
  await decide(owner,current,second,"approve");
  await decide(owner,prior,first,"return",reason);
  const {items,reviews}=await list(colleague,caseId);
  expect(items).toEqual([]);
  expect(reviews).toHaveLength(2);
  expect(reviews.find(r=>r.planId===prior)).toMatchObject({
    status:"correction",reason,canUpload:true,occurrenceOn:yesterday,done:true,
  });
  expect(reviews.find(r=>r.planId===current)).toMatchObject({
    status:"approved",fileId:second,canUpload:false,occurrenceOn:today,done:false,
  });
  const revised=await submit(caseId,prior,"어제 보완.txt");
  const waiting=(await list(owner,caseId)).reviews;
  expect(waiting.find(r=>r.planId===prior)).toMatchObject({status:"review",fileId:revised,occurrenceOn:yesterday,done:true});
  expect(waiting.find(r=>r.planId===current)).toMatchObject({status:"approved",fileId:second,occurrenceOn:today,done:false});
  await decide(owner,prior,revised,"approve");
  const {rows}=await db.query<{occurrence_done:boolean}>(`select occurrence_done from portal_private.staff_workflow_dot_plans
    where project_id=$1 and case_id=$2 order by occurrence_on`,[project,caseId]);
  expect(rows.map(row=>row.occurrence_done)).toEqual([true,false]);
});

it("업무당 한 번인 자료는 두 날짜 중 다른 회차에 제출해도 검토·보완이 한 건만 생긴다",async()=>{
  const {caseId,prior,current} = await repeat(once);
  const [gap] = (await list(colleague,caseId)).items;
  expect(gap).toMatchObject({planId:prior,occurrenceOn:null});
  const first = await submit(caseId,current);
  expect(await list(owner,caseId)).toMatchObject({items:[],reviews:[{
    planId:prior,occurrenceOn:null,status:"review",fileId:first,canReview:true,
  }]});
  await decide(owner,prior,first,"return",reason);
  expect((await list(colleague,caseId)).reviews).toMatchObject([{planId:prior,occurrenceOn:null,canUpload:true}]);
  const revised = await submit(caseId,prior,"공통 보완.txt");
  await decide(owner,prior,revised,"approve");
  expect(await list(colleague,caseId)).toMatchObject({items:[],reviews:[{status:"approved",fileId:revised}]});
});

it("종료된 띠 업무에서 보완을 요청한 회차에만 다시 첨부할 수 있고 종료 기록이 유지된다",async()=>{
  const {caseId,prior,current} = await repeat();
  const first = await submit(caseId,prior);
  const second = await submit(caseId,current);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종료' where id=$1",[caseId]);
  await db.query("update portal_private.staff_duty_tasks set completed_at=now(),completed_by=assignee_id,completed_by_name=assignee_name where id=$1",[caseId]);
  const record=async()=>(await db.query(`select c.status,c.outcome,t.completed_at,t.completed_by
    from portal_private.staff_duty_tasks t join portal_private.staff_workflow_cases c using(project_id,id)
    where t.project_id=$1 and t.id=$2`,[project,caseId])).rows;
  const before = await record();
  expect(before).toMatchObject([{status:"closed",outcome:"종료",completed_by:owner}]);
  await expect(stage(caseId,prior)).rejects.toThrow();
  await decide(owner,current,second,"approve");
  await decide(owner,prior,first,"return",reason);
  await expect(stage(caseId,current)).rejects.toThrow();
  const revised=await submit(caseId,prior,"종료 후 보완.txt");
  await expect(stage(caseId,prior)).rejects.toThrow();
  await decide(owner,prior,revised,"approve");
  expect(await record()).toEqual(before);
  const {reviews}=await list(owner,caseId);
  expect(reviews).toHaveLength(2);
  expect(reviews.every(r=>r.done && r.status==="approved")).toBe(true);
});

it("제출자가 회수한 자료는 검토할 수 없고 다시 제출하면 새 파일만 검토한다",async()=>{
  const {caseId,id} = await assign();
  const file = await submit(caseId,id);
  const {rows} = await asActor<{rows:{revision:number}[]}>(colleague,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,colleague,id]);
  await asActor(colleague,"select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{kind:"dot",targetId:id,fileId:null,expectedRevision:rows[0].revision,expectedFiles:[file]}]);
  expect(await list(colleague,caseId)).toMatchObject({items:[{canUpload:true,planId:id}],reviews:[]});
  expect(await list(owner,caseId)).toMatchObject({items:[{canUpload:false,planId:id}],reviews:[]});
  await expect(decide(owner,id,file,"return",reason)).rejects.toThrow();
  const replacement = await submit(caseId,id,"다시 제출.txt");
  expect(await list(owner,caseId)).toMatchObject({items:[],reviews:[{status:"review",fileId:replacement}]});
});

it.each(["참고용",once+"[요청자]"])("안내가 %s인 점 업무에서는 협조자의 임의 첨부를 검토 대상으로 잡지 않는다",async mode=>{
  const {caseId,id}=await assign(mode);
  const file=await submit(caseId,id);
  for(const actor of [owner,colleague]) expect((await list(actor,caseId)).reviews).toEqual([]);
  await expect(decide(owner,id,file,"return",reason)).rejects.toThrow();
});

// Check the real server-side selection and review endpoints, using their own
// submitted/decision timestamps so the expected dates remain valid after midnight.
const seoulDay = (iso:string)=>new Date(Date.parse(iso)+9*3600_000).toISOString().slice(0,10);
const weekdays = (from:string)=>Array.from({length:60},(_,i)=>dutyDateAdd(from,i+1))
  .filter(day=>![0,6].includes(new Date(day).getUTCDay()));
const returnDates = async ()=>(await asActor<{returnDates:string[]}>(owner,
  "select public.portal_staff_pending_materials_v1($1,$2) result",[project,owner])).returnDates;
const decideWithDate = (actor:string,plan:string,file:string,date:string|null,
  action="return",why=reason,identity=actor)=>asActor<{ok:boolean}>(actor,
    "select public.portal_staff_material_review_v2($1,$2,$3,$4,$5,$6,$7) result",
    [project,identity,plan,file,action,why,date]);

it("이미 마감된 업무도 파일 제출 다음 근무일에 검토하고 보완 요청 다음 두 번째 근무일까지 재등록한다",async()=>{
  const {caseId,id}=await assign(once,owner,yesterday);
  const file=await submit(caseId,id);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종료' where id=$1",[caseId]);
  const [review]=(await list(owner,caseId)).reviews;
  expect(review).toMatchObject({status:"review",deadlineOn:weekdays(seoulDay(review.submittedAt))[0],done:true});
  // A client without the optional picker must receive the same safe default.
  await decide(owner,id,file,"return",reason);
  const [first]=(await list(colleague,caseId)).reviews;
  expect(first).toMatchObject({status:"correction",deadlineOn:weekdays(seoulDay(first.reviewedAt!))[1],
    followUp:"initial",escalated:false,done:true});
  const replacement=await submit(caseId,id,"보완.txt");
  const [recheck]=(await list(owner,caseId)).reviews;
  expect(recheck).toMatchObject({status:"review",deadlineOn:weekdays(seoulDay(recheck.submittedAt))[0],
    canReview:true,escalated:false,done:true,fileId:replacement});
  await decideWithDate(owner,id,replacement,null);
  const [second]=(await list(colleague,caseId)).reviews;
  expect(second.deadlineOn).toBe(weekdays(seoulDay(second.reviewedAt!))[1]);
  const task=await db.query<{due:string; status:string}>(`select t.due_on::text due,c.status
    from portal_private.staff_duty_tasks t join portal_private.staff_workflow_cases c using(project_id,id)
    where t.project_id=$1 and t.id=$2`,[project,caseId]);
  expect(task.rows).toEqual([{due:yesterday,status:"closed"}]);
});

it("휴무일을 반영한 선택지만 제시하고 권한·기한 검증 실패 시 원래 검토를 유지한다",async()=>{
  const {caseId,id}=await assign();
  const file=await submit(caseId,id);
  const base=seoulToday();
  const business=weekdays(base);
  const holiday=business[2], custom=business[4];
  const weekend=Array.from({length:7},(_,i)=>dutyDateAdd(base,i+1)).find(day=>new Date(day).getUTCDay()===0)!;
  await db.query("insert into portal_private.calendar_holiday_corrections values($1,$2,'set',1)",[project,holiday]);
  try {
    expect(await returnDates()).toEqual(business.filter(day=>day!==holiday));
    for(const date of [yesterday,base,holiday,weekend,weekdays(dutyDateAdd(base,61))[0]])
      await expect(decideWithDate(owner,id,file,date)).rejects.toThrow();
    await expect(decideWithDate(owner,id,file,custom,"approve","")).rejects.toThrow();
    await expect(decideWithDate(owner,id,file,custom,"return","  ")).rejects.toThrow();
    await expect(decideWithDate(colleague,id,file,custom,"return",reason,owner)).rejects.toThrow();
    for(const other of [manager,colleague,dotHelperC])
      await expect(decideWithDate(other,id,file,custom)).rejects.toThrow();
    expect((await list(owner,caseId)).reviews).toMatchObject([{status:"review",fileId:file,canReview:true}]);
    expect(await decideWithDate(owner,id,file,custom)).toMatchObject({ok:true});
    await expect(decideWithDate(owner,id,file,business[1])).rejects.toThrow();
    for(const actor of [owner,colleague])
      expect((await list(actor,caseId)).reviews).toMatchObject([{status:"correction",deadlineOn:custom,reason}]);
  } finally {
    await db.query("delete from portal_private.calendar_holiday_corrections where project_id=$1 and holiday_date=$2",[project,holiday]);
  }
});

it("어제와 오늘의 재등록 기한을 독립적으로 관리하고 어제 자료의 재검토가 끝나면 해당 알림만 종료한다",async()=>{
  const {caseId,prior,current}=await repeat();
  const oldFile=await submit(caseId,prior);
  const newFile=await submit(caseId,current);
  const dates=await returnDates();
  await decideWithDate(owner,prior,oldFile,dates[3]);
  await decideWithDate(owner,current,newFile,dates[6]);
  const revised=await submit(caseId,prior,"이전 회차 보완.txt");
  await expect(decideWithDate(owner,prior,oldFile,dates[5])).rejects.toThrow();
  const before=(await list(owner,caseId)).reviews.find(row=>row.planId===prior)!;
  expect(before).toMatchObject({status:"review",fileId:revised,deadlineOn:weekdays(seoulDay(before.submittedAt))[0]});
  await decideWithDate(owner,prior,revised,null,"approve","");
  for(const actor of [owner,colleague]){
    const result=await list(actor,caseId);
    const accepted=result.reviews.find(row=>row.planId===prior)!;
    expect(accepted.status).toBe("approved");
    expect(accepted.deadlineOn??null).toBeNull();
    expect(accepted.remindAt??null).toBeNull();
    expect(accepted.escalated).toBeFalsy();
    expect(result.reviews.find(row=>row.planId===current)).toMatchObject({
      status:"correction",fileId:newFile,deadlineOn:dates[6],canUpload:actor===colleague});
    expect(pendingRows(result,today).filter(row=>materialNeedsAlert(row,today)).map(row=>row.planId))
      .toEqual(actor===colleague?[current]:[]);
  }
});

type Timing = {followUp?:string; escalated?:boolean; remindAt?:string|null};
async function timing(state:Review["status"],worker:boolean,when:string,p=project) {
  const {rows}=await db.query<{value:Timing}>(
    "select portal_private.staff_material_timing($1,$2,'2037-12-31'::date,$3,$4::timestamptz) as value",
    [p,state,worker,when+"+09"]);
  return rows[0].value;
}
const instant=(value:Timing)=>value.remindAt ? Date.parse(value.remindAt) : null;

it.each(["review","correction"] as const)("%s 기한일에는 처리자만 09시와 15시에 한 번씩 알림을 받으며 17시에 팝업이 중단된다",async state=>{
  const worker=state==="correction";
  const due=(clock:string)=>"2037-12-31 "+clock;
  for(const [clock,stage,alertTime] of [
    ["08:59:59","initial",null],["09:00","due","09:00"],["14:59:59","due","09:00"],
    ["15:00","soon","15:00"],["16:59:59","soon","15:00"],["17:00","overdue",null],
    ["23:59:59","overdue",null],
  ] as const) {
    const active=await timing(state,worker,due(clock));
    expect(active.followUp).toBe(stage);
    expect(instant(active)).toBe(alertTime ? Date.parse(due(alertTime)+"+09:00") : null);
    const waiting=await timing(state,!worker,due(clock));
    expect(instant(waiting)).toBeNull();
    expect(waiting.escalated).toBeFalsy();
  }
  expect(await timing("approved",worker,due("15:00"))).toEqual({});
});

it("연말 휴일·기관 휴무·휴일 해제를 반영해 지연 1·3·5근무일에 독촉하고 보완 요청자는 첫날 한 번만 통지한다",async()=>{
  // Thursday 2037-12-31 is the deadline. Friday is closed, Saturday and Sunday
  // are weekends, Monday is locally closed, Tuesday is reopened by correction.
  const p=randomUUID();
  await db.query("insert into portal_private.calendar_holiday_years values(2038,$1::jsonb)",
    [JSON.stringify({"2038-01-01":"신정","2038-01-05":"휴일"})]);
  try {
    await db.query(`insert into portal_private.calendar_holiday_corrections values
      ($1,'2038-01-04','set',1),($1,'2038-01-05','set',1),($1,'2038-01-05','exclude',2)`,[p]);
    for(const state of ["review","correction"] as const){
      const worker=state==="correction";
      const check=(dayAndTime:string,person:boolean)=>timing(state,person,"2038-01-"+dayAndTime,p);
      for(const when of ["01 10:00","02 14:00","03 16:00","04 09:00","05 08:59:59"]){
        expect(instant(await check(when,worker))).toBeNull();
        const waiting=await check(when,!worker);
        expect(instant(waiting)).toBeNull();
        expect(waiting.escalated).toBeFalsy();
      }
      for(const day of ["05","06","07","08","09","10","11"]){
        const morning=Date.parse("2038-01-"+day+"T09:00:00+09:00");
        const actor=await check(day+" 09:00",worker);
        expect(actor.followUp).toBe("late");
        expect(instant(actor)).toBe(["05","07","11"].includes(day)?morning:null);
        expect(instant(await check(day+" 16:59",worker))).toBe(instant(actor));
        expect(instant(await check(day+" 17:00",worker))).toBeNull();
        const waiting=await check(day+" 11:00",!worker);
        expect(!!waiting.escalated).toBe(state==="correction");
        expect(instant(waiting)).toBe(state==="correction"&&day==="05"?morning:null);
      }
    }
  } finally {
    await db.query("delete from portal_private.calendar_holiday_corrections where project_id=$1",[p]);
    await db.query("delete from portal_private.calendar_holiday_years where year=2038");
  }
});

it("약속한 재등록 날이 휴무로 바뀌면 다음 근무일로 넘기고 완료·원래 마감 기록을 보존한다",async()=>{
  const {caseId,id}=await assign(once,owner,yesterday);
  const file=await submit(caseId,id);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종료' where id=$1",[caseId]);
  await db.query("update portal_private.staff_duty_tasks set completed_at=now(),completed_by=assignee_id,completed_by_name=assignee_name where id=$1",[caseId]);
  const snapshot=async()=>(await db.query(`select t.completed_at,t.completed_by,t.due_on,c.status
      from portal_private.staff_duty_tasks t join portal_private.staff_workflow_cases c using(project_id,id)
      where t.project_id=$1 and t.id=$2`,[project,caseId])).rows;
  const before=await snapshot();
  const friday=(await returnDates()).slice(4).find(day=>new Date(day).getUTCDay()===5)!;
  await decideWithDate(owner,id,file,friday);
  const [requested]=(await list(colleague,caseId)).reviews;
  expect(requested).toMatchObject({deadlineOn:friday,status:"correction",done:true});
  await db.query("insert into portal_private.calendar_holiday_corrections values($1,$2,'set',1)",[project,friday]);
  try {
    for(const actor of [colleague,owner]){
      const [updated]=(await list(actor,caseId)).reviews;
      expect(updated).toMatchObject({deadlineOn:dutyDateAdd(friday,3),status:"correction",done:true,
        fileId:file,reviewedAt:requested.reviewedAt,reason,canUpload:actor===colleague});
    }
    expect(await snapshot()).toEqual(before);
  } finally {
    await db.query("delete from portal_private.calendar_holiday_corrections where project_id=$1 and holiday_date=$2",[project,friday]);
  }
});
