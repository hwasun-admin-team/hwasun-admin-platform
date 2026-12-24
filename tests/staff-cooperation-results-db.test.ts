import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages", "20261208060000_staff_stage_help_alerts",
    "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash", "20261210103100_staff_workflow_dot_progress",
    "20261210103200_staff_duty_scoped_share", "20261214082327_staff_stage_help_completion_alerts",
    "20261215044013_staff_workflow_step_completes_dots", "20261215083130_staff_duty_stage_dot_selection",
    "20261217083325_staff_cooperation_results",
  ]) {
    const sql = readFileSync("supabase/migrations/" + migration + ".sql", "utf8");
    await db.exec(migration.endsWith("_dot_progress") ? sql.replaceAll("\r\n", "\n") : sql);
  }
}, 90_000);
afterAll(() => db.close());

type Row = {id:string;source:string;kind:string;occurredAt:string;unread:boolean;target:string};
const results = async (actor:string, read=true, expectedActor=actor) => (await asActor<{rows:Row[]}>(actor,
  "select public.portal_staff_results_v1($1,$2,$3) result",[project,expectedActor,read])).rows;
const card = async (actor:string,id:string,read=true) => (await results(actor,read)).find(row=>row.id===id);
const ack = (actor:string,row:Row) => asActor<boolean>(actor,
  "select public.portal_staff_result_ack_v1($1,$2,$3,$4,$5) result",[project,actor,row.source,row.id,row.occurredAt]);
const revision = async (actor:string,subject=actor) => asActor<number>(actor,
  "select coalesce(max(revision),0)::int result from public.portal_staff_result_revisions where project_id=$1 and actor_id=$2",
  [project,subject]);
const duty = (actor:string,command:object) => asActor<{id:string}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),command]);
const stage = (actor:string,command:object) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),command]);
const helpAlerts = async (actor:string) => (await asActor<{alerts:{id:string;kind:string;occurredAt:string}[]}>(actor,
  "select public.portal_staff_workflow_help_alerts_v1($1,$2) result",[project,actor])).alerts;
const share = (actor:string,command:object) => asActor<{id:string}>(actor,
  "select public.portal_staff_duty_share_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),command]);
const check = (id:string,expectedRevision:number,done=true,actor=colleague) =>
  changeDotPlan(actor,{op:"setDone",id,expectedRevision,done});

it("delivers exactly one private card per direct assignment, protects stale reads, and restores the previous reply on undo",async()=>{
  const caseId=await createDotCase();
  const {id}=await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:colleague,note:"합성 확인 요청"}));
  const before=await revision(owner);
  const request=randomUUID(), command={op:"respond",id,expectedRevision:1,response:"합성 결과"};
  await changeDotPlan(colleague,command,request);
  const notified=await revision(owner);
  expect(notified).toBeGreaterThan(before);
  await changeDotPlan(colleague,command,request);
  expect(await revision(owner)).toBe(notified);
  const first=(await card(owner,id))!;
  expect(first).toMatchObject({caseId,source:"dot",kind:"answer",unread:true,stepKey:sourceStep,target:"점검",
    note:"합성 확인 요청",response:"합성 결과",fileCount:0});
  expect(first.occurredAt).toMatch(/\.\d{6}Z$/);
  expect(await card(owner,id,false)).not.toHaveProperty("response");
  for(const actor of [colleague,manager,dotHelperC]){
    expect(await card(actor,id)).toBeUndefined();
    expect(await revision(actor,owner)).toBe(0);
    await expect(ack(actor,first)).rejects.toMatchObject({code:"42501"});
  }
  await expect(results(colleague,false,owner)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"select count(*) result from portal_private.staff_result_events",[])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"update public.portal_staff_result_revisions set revision=0 returning revision result",[])).rejects.toMatchObject({code:"42501"});

  await check(id,2);
  expect(await revision(owner)).toBeGreaterThan(notified);
  expect((await results(owner,false)).filter(row=>row.id===id)).toMatchObject([{kind:"completion"}]);
  expect(await ack(owner,first)).toBe(false);
  await check(id,3,false);
  expect(await card(owner,id)).toEqual(first);
  expect(await ack(owner,first)).toBe(true);
  expect(await card(owner,id,false)).toBeUndefined();
  await check(id,4);
  expect(await card(owner,id,false)).toMatchObject({kind:"completion"});
  await check(id,5,false,owner);
  expect(await card(owner,id)).toMatchObject({unread:false,kind:"answer"});
  await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:dotHelperC,note:"담당 변경",expectedRevision:6}));
  expect(await card(owner,id)).toBeUndefined();
});

it("scopes a manager's delegated occurrence separately, and invalidates a disabled account",async()=>{
  const caseId=await createDotCase();
  const assign=(day:string)=>changeDotPlan(manager,saveDotPlan(caseId,{assigneeId:colleague,note:"합성 확인",occurrenceOn:day}));
  const {id}=await assign("2027-01-08"), other=await assign("2027-01-15");
  await check(id,1);
  expect(await card(owner,id)).toMatchObject({target:"점검 · 2027-01-08 회차",kind:"completion"});
  const row=(await card(manager,id))!;
  expect(row).toMatchObject({unread:true,source:"dot",kind:"completion"});
  expect(await ack(manager,row)).toBe(true);
  expect(await card(owner,id)).toMatchObject({unread:true});
  expect(await card(manager,other.id)).toBeUndefined();
  await db.query("update public.portal_foundation_operators set can_approve=false where user_id=$1",[manager]);
  try {
    expect(await revision(manager)).toBe(0);
    await expect(results(manager)).rejects.toMatchObject({code:"42501"});
  } finally {await db.query("update public.portal_foundation_operators set can_approve=true where user_id=$1",[manager]);}
  await check(id,2,false);
  expect(await card(owner,id)).toBeUndefined();
  expect(await card(manager,id)).toBeUndefined();
  await check(other.id,1,true,owner);
  expect(await card(owner,other.id)).toBeUndefined();
  expect(await card(manager,other.id)).toBeUndefined();
});


it("notifies the assigner and explicit collaborators, keeps receipts separate and retracts both on reopen",async()=>{
  const {id}=await duty(manager,{op:"create",title:"합성 공유",assigneeId:owner,coAssigneeIds:[colleague],
    visibility:"team",dueOn:"2027-01-29"});
  await duty(owner,{op:"complete",id});
  expect(await card(manager,id)).toMatchObject({source:"duty",kind:"completion",person:"담당자",unread:true});
  expect(await card(owner,id)).toBeUndefined();
  expect(await card(dotHelperC,id)).toBeUndefined();
  const row=(await card(colleague,id))!;
  expect(row).toMatchObject({source:"duty",caseId:id,unread:true});
  expect(await ack(colleague,row)).toBe(true);
  expect(await card(manager,id,false)).toMatchObject({unread:true});
  const task=(await asActor<{tasks:{id:string;revision:number;completedAt:string}[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner])).tasks.find(t=>t.id===id)!;
  await duty(owner,{op:"reopen",id,childIndex:null,expectedRevision:task.revision,expectedCompletedAt:task.completedAt});
  expect(await card(colleague,id)).toBeUndefined();
  expect(await card(manager,id)).toBeUndefined();

  const shared=await createDotCase();
  await share(manager,{dutyId:shared,recipientId:colleague,note:"합성 공유",scope:"whole",expectedRevision:1});
  await duty(owner,{op:"complete",id:shared});
  expect(await card(manager,shared)).toMatchObject({kind:"completion"});
  expect(await card(colleague,shared)).toMatchObject({kind:"completion"});
  expect(await card(dotHelperC,shared)).toBeUndefined();
});

it("fires only on committed material, retracts individual files and the whole response without copying the original",async()=>{
  const caseId=await createDotCase();
  const {id}=await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:colleague,note:"자료 제출 요청"}));
  const file=randomUUID();
  const {path}=await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','sample.txt','text/plain',3,$7) result",
    [project,colleague,caseId,id,file,sourceStep,"c".repeat(64)]);
  await asActor(colleague,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,colleague,{size:3,mimetype:"text/plain"}]);
  expect(await card(owner,id)).toBeUndefined();
  await asActor(colleague,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,caseId,file]);
  expect(await card(owner,id)).toMatchObject({kind:"answer",fileCount:1,response:""});
  expect(JSON.stringify(await card(owner,id))).not.toContain("sample.txt");
  const recall=(fileId:string|null,expectedRevision:number)=>asActor(colleague,
    "select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{kind:"dot",targetId:id,fileId,expectedRevision,expectedFiles:[]}]);
  await recall(file,1);
  expect(await card(owner,id)).toBeUndefined();
  await changeDotPlan(colleague,{op:"respond",id,expectedRevision:2,response:"합성 답변"});
  expect(await card(owner,id)).toMatchObject({kind:"answer",response:"합성 답변",fileCount:0});
  await recall(null,3);
  expect(await card(owner,id)).toBeUndefined();
});

it("returns the handoff response to its sender only, for both acceptance and return",async()=>{
  const caseId=await createDotCase();
  const flow=(actor:string,cmd:object)=>asActor<{id:string}>(actor,
    "select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),cmd]);
  for (const op of ["accept","return"]){
    const {id}=await flow(owner,{op:"send",caseId,stepKey:sourceStep,recipientId:colleague,note:"합성 인계"});
    expect(await card(owner,id)).toBeUndefined();
    await flow(colleague,{op,handoffId:id,note:"합성 회신"});
    const row=(await card(owner,id))!;
    expect(row).toMatchObject({caseId,source:"handoff",stepKey:sourceStep,kind:"answer",target:op==="accept"?"인수":"반송",
      response:"합성 회신",note:"합성 인계"});
    expect(await card(manager,id)).toBeUndefined();
    expect(await card(colleague,id)).toBeUndefined();
    expect(await ack(owner,row)).toBe(true);
  }
});

it("refreshes stage alerts on reply, reading and a later check, avoiding duplicate direct-assignment completions",async()=>{
  const base=dotWorkflowCommand();
  const {id:caseId}=await asActor<{id:string}>(owner,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...base,task:{...base.task,coAssigneeIds:[colleague]}}]);
  const previous=await revision(colleague);
  const {id}=await stage(owner,{op:"request",caseId,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"합성 자료 요청"});
  expect(await revision(colleague)).toBeGreaterThan(previous);
  const original=await revision(owner);
  await stage(colleague,{op:"answer",id,note:"합성 회신"});
  expect(await revision(owner)).toBeGreaterThan(original);
  const reply=(await helpAlerts(owner)).find(item=>item.id===id)!;
  expect(reply).toMatchObject({kind:"answer"});
  const before=await revision(owner);
  await asActor(owner,"select public.portal_staff_workflow_help_ack_v1($1,$2,$3,$4) result",
    [project,owner,id,reply.occurredAt]);
  expect(await revision(owner)).toBeGreaterThan(before);
  const mark=(done:boolean,expectedRevision:number)=>asActor(colleague,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{op:"setDotDone",id:caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision,done}]);
  await mark(true,1);
  expect(await helpAlerts(owner)).toContainEqual(expect.objectContaining({id,kind:"completion"}));
  await mark(false,2);
  expect((await helpAlerts(owner)).find(item=>item.id===id)).toBeUndefined();
  const plan=await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:colleague,note:"점검 처리"}));
  await check(plan.id,1);
  expect(await card(owner,plan.id)).toMatchObject({kind:"completion"});
  expect((await helpAlerts(owner)).find(item=>item.id===id)).toBeUndefined();
});
