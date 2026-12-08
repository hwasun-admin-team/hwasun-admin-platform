import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const name of ["20261207111900_staff_duty_original_attachments","20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets","20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access","20261208012104_staff_submission_recall"])
    await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8"));
}, 90000);
afterAll(() => db.close());

const help = (actor: string, command: Record<string,unknown>, token=randomUUID()) =>
  asActor<{id:string}>(actor,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project,actor,token,command]);
const stage = (actor:string,id:string) => asActor<{state:string;response:string;replyRevision:number;files:{id:string}[]}>(actor,
  "select public.portal_staff_workflow_help_v1($1,$2,null,$3)->0 result",[project,actor,id]);
const recall = (actor: string, cmd: Record<string,unknown>, token=randomUUID()) =>
  asActor<{id:string}>(actor,"select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",[project,actor,token,cmd]);
const read = (actor:string,path:string) => asActor(actor,
  "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",[path]);
const commit = (duty:string,id:string) => asActor(colleague,
  "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,duty,id]);
async function upload(duty:string, target:string, kind:"stage"|"dot", done=true) {
  const id=randomUUID();
  const sql = kind==="stage"
    ? "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'sample.txt','text/plain',3,$7) result"
    : "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','sample.txt','text/plain',3,$7) result";
  const {path}=await asActor<{path:string}>(colleague,sql,[project,colleague,duty,target,id,sourceStep,"b".repeat(64)]);
  await asActor(colleague,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,colleague,{size:3,mimetype:"text/plain"}]);
  if(done) await commit(duty,id);
  return {id,path};
}

it("retracts an acknowledged stage answer, rejects stale clients and allows a fresh submission",async()=>{
  const duty=await createDotCase();
  const {id}=await help(owner,{op:"request",caseId:duty,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"합성 요청"});
  const before=await upload(duty,id,"stage");
  const pending=await upload(duty,id,"stage",false);
  await help(colleague,{op:"answer",id,note:"이전 제출"});
  await help(owner,{op:"resolve",id});
  expect((await stage(owner,id)).files.map(f=>f.id)).toContain(before.id);
  const cmd={kind:"stage",targetId:id,fileId:null,expectedFiles:[before.id],expectedRevision:2};
  const token=randomUUID();
  for (const actor of [owner,manager,dotHelperC]) await expect(recall(actor,cmd)).rejects.toMatchObject({code:"42501"});
  await expect(recall(colleague,{...cmd,expectedFiles:[]})).rejects.toMatchObject({code:"40001"});
  expect(await recall(colleague,cmd,token)).toEqual({id});
  expect(await recall(colleague,cmd,token)).toEqual({id});
  await expect(recall(colleague,{...cmd,fileId:before.id,expectedFiles:[]},token)).rejects.toMatchObject({code:"40001"});
  const current=await stage(colleague,id);
  expect(current).toMatchObject({state:"requested",response:"",answeredAt:null,files:[],canAnswer:true,replyRevision:3,lastRecalledAt:expect.any(String)});
  for(const actor of [owner,manager,colleague]) {
    expect(await read(actor,before.path)).toBe(false);
    expect((await stage(actor,id)).files).toEqual([]);
  }
  await expect(commit(duty,pending.id)).rejects.toThrow();
  await expect(help(colleague,{op:"answer",id,note:"이전 탭",expectedRevision:0})).rejects.toMatchObject({code:"40001"});
  await expect(help(colleague,{op:"answer",id,note:"구 클라이언트"})).rejects.toMatchObject({code:"40001"});
  const replacement=await upload(duty,id,"stage");
  await help(colleague,{op:"answer",id,note:"새 자료",expectedRevision:3});
  expect(await stage(owner,id)).toMatchObject({state:"answered",response:"새 자료",files:[{id:replacement.id}]});
  expect(await read(owner,before.path)).toBe(false);
  expect(await read(owner,replacement.path)).toBe(true);
  await expect(asActor(owner,"select superseded_response as result from portal_private.staff_submission_recalls",[])).rejects.toMatchObject({code:"42501"});
});

it("withdraws an individual DOT original independently and guards the whole response against newer files",async()=>{
  const duty=await createDotCase();
  const {id}=await changeDotPlan(owner,saveDotPlan(duty,{assigneeId:colleague,note:"파일 협조"}));
  await changeDotPlan(colleague,{op:"respond",id,expectedRevision:1,response:"수행 자료"});
  const first=await upload(duty,id,"dot"), second=await upload(duty,id,"dot");
  const cmd={kind:"dot",targetId:id,fileId:first.id,expectedRevision:2,expectedFiles:[]};
  await expect(recall(manager,cmd)).rejects.toMatchObject({code:"42501"});
  await recall(colleague,cmd);
  expect(await read(owner,first.path)).toBe(false);
  expect(await read(owner,second.path)).toBe(true);
  const responses=()=>asActor<{rows:{response:string;files:{id:string}[]}[]}>(owner,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,owner,id]);
  expect((await responses()).rows[0]).toMatchObject({response:"수행 자료",files:[{id:second.id}]});
  const cmdAll={kind:"dot",targetId:id,fileId:null,expectedRevision:3,expectedFiles:[]};
  await expect(recall(colleague,cmdAll)).rejects.toMatchObject({code:"40001"});
  await recall(colleague,{...cmdAll,expectedFiles:[second.id]});
  expect((await responses()).rows[0]).toMatchObject({response:"",files:[]});
  await changeDotPlan(colleague,{op:"respond",id,expectedRevision:4,response:"정정 자료"});
  expect((await responses()).rows[0].response).toBe("정정 자료");
});

it("keeps the workflow closed after a late recall and never gives a replacement assignee control of an earlier submission",async()=>{
  const duty=await createDotCase();
  const {id:stageId}=await help(owner,{op:"request",caseId:duty,stepKey:sourceStep,recipientId:colleague,note:"종결 전 요청"});
  await help(colleague,{op:"answer",id:stageId,note:"회수할 답변"});
  const {id:dotId}=await changeDotPlan(owner,saveDotPlan(duty,{assigneeId:colleague,note:"처음 담당"}));
  const original=await upload(duty,dotId,"dot");
  await changeDotPlan(colleague,{op:"respond",id:dotId,expectedRevision:1,response:"처음 담당자의 답변"});
  await changeDotPlan(owner,saveDotPlan(duty,{assigneeId:dotHelperC,note:"후임",expectedRevision:2}));
  const history=await asActor<{rows:{response:string;files:{id:string}[]}[]}>(dotHelperC,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,dotHelperC,dotId]);
  expect(history.rows[0]).toMatchObject({response:"",files:[]});
  expect(await read(dotHelperC,original.path)).toBe(false);
  for(const actor of [colleague,dotHelperC]) await expect(recall(actor,{
    kind:"dot",targetId:dotId,fileId:original.id,expectedRevision:3,expectedFiles:[]
  })).rejects.toMatchObject({code:"42501"});
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='합성 종결' where project_id=$1 and id=$2",[project,duty]);
  await recall(colleague,{kind:"stage",targetId:stageId,fileId:null,expectedRevision:1,expectedFiles:[]});
  expect(await stage(colleague,stageId)).toMatchObject({state:"resolved",response:"",canAnswer:false,answeredAt:null,lastRecalledAt:expect.any(String)});
});

it("withdraws just one stage file while keeping the delivered answer, other originals, and its confirmation",async()=>{
  const duty=await createDotCase();
  const {id}=await help(owner,{op:"request",caseId:duty,stepKey:sourceStep,recipientId:colleague,note:"합성 자료 두 건"});
  const first=await upload(duty,id,"stage"), second=await upload(duty,id,"stage");
  await help(colleague,{op:"answer",id,note:"두 자료의 독립 답변"});
  await help(owner,{op:"resolve",id});
  await recall(colleague,{kind:"stage",targetId:id,fileId:first.id,expectedRevision:2,expectedFiles:[]});
  expect(await stage(owner,id)).toMatchObject({state:"resolved",answeredAt:expect.any(String),replyRevision:3,
    response:"두 자료의 독립 답변",files:[{id:second.id}]});
  expect(await read(owner,first.path)).toBe(false);
  expect(await read(owner,second.path)).toBe(true);
});
