import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

const readRpc = "select public.portal_staff_workflow_stage_memos_v1($1,$2,$3,$4) result";
const saveRpc = "select public.portal_staff_workflow_stage_memo_save_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result";
const step = workflowProcedures.general.steps[0].key;
const otherStep = workflowProcedures.general.steps[1].key;
type Receipt = { id: string; revision: number };
type Memo = Receipt & { text: string; authorName: string; shared: boolean; mine: boolean; updatedAt: string; createdAt: string };
const privateText = "비공개 메모 원문";
const sharedText = "동료에게 보이는 메모";
const outsider = randomUUID(), otherProject = randomUUID();
function call(actor: string, body: Record<string, unknown>) {
  return asActor<Receipt>(actor,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),body]);
}
function create(collaborative = true) {
  return call(owner,{op:"create",task:{op:"create",title:"교육팀 협업",assigneeId:owner,visibility:"private",dueOn:null,
    coAssigneeIds:collaborative ? [colleague] : []},mode:"new",category:"general",year:2026,sourceCaseId:null,
    basisVersion:workflowProcedures.general.version,steps:[...workflowProcedures.general.steps,{key:"extra",title:"임시 단계",requirement:"optional"}]});
}
function list(actor: string, id: string, key=step) {
  return asActor<{memos:Memo[]}>(actor,readRpc,[project,actor,id,key]).then(result=>result.memos);
}
function save(actor: string, duty: string, id: string, revision: number, text: string, shared: boolean, request=randomUUID(), key=step) {
  return asActor<Receipt>(actor,saveRpc,[project,actor,duty,key,request,id,revision,text,shared]);
}
function detail(id: string, actor=owner) {
  return asActor(actor,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,actor,id]);
}
beforeAll(async()=>{
  await openWorkflowMapDatabase();
  for(const name of ["20261203060500_staff_duty_coassignees","20261204004601_staff_workflow_stage_memos","20261215053924_staff_stage_memo_previews"]) {
    await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
  }
  await db.query("insert into auth.users values ($1)",[outsider]);
  await db.query("insert into public.portal_projects values ($1)",[otherProject]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'다른 기관 직원','staff','active',false)",[otherProject,outsider]);
},30000);
afterAll(()=>db.close());

it("keeps private memos invisible even to managers; explicit sharing and undo take effect for current case viewers",async()=>{
  const {id:duty}=await create();
  const id=randomUUID(), peerId=randomUUID();
  const before=await detail(duty), teamBefore=await detail(duty,colleague);
  expect(await save(owner,duty,id,0,privateText,false)).toEqual({id,revision:1});
  expect(await save(colleague,duty,peerId,0,"나의 준비물",false)).toEqual({id:peerId,revision:1});
  expect(await list(owner,duty)).toEqual([{id,text:privateText,authorName:"담당자",mine:true,shared:false,revision:1,
    createdAt:expect.any(String),updatedAt:expect.any(String)}]);
  expect(await list(manager,duty)).toEqual([]);
  expect(await list(colleague,duty)).toHaveLength(1);
  expect(await list(owner,duty,otherStep)).toEqual([]);
  await save(owner,duty,id,1,sharedText,true);
  expect(await list(colleague,duty)).toEqual([
    expect.objectContaining({id,authorName:"담당자",text:sharedText,shared:true,mine:false}),
    expect.objectContaining({id:peerId,mine:true,shared:false}),
  ]);
  expect(await list(manager,duty)).toEqual([expect.objectContaining({id,shared:true,mine:false})]);
  for(const actor of [colleague,manager]) await expect(save(actor,duty,id,2,"대신 수정",false)).rejects.toMatchObject({code:"42501"});
  await save(owner,duty,id,2,privateText,false);
  expect((await list(colleague,duty)).map(m=>m.id)).toEqual([peerId]);
  expect(await list(manager,duty)).toEqual([]);
  expect(await detail(duty)).toEqual(before);
  expect(await detail(duty,colleague)).toEqual(teamBefore);
  expect(JSON.stringify(await asActor(owner,"select public.portal_staff_workflow_map_v1($1,$2) result",[project,owner]))).not.toContain(privateText);
});

it("requires a current project and case entitlement on reads, writes and replays, and rejects forged identities and wrong stages",async()=>{
  const {id:duty}=await create(false);
  const id=randomUUID();
  await save(owner,duty,id,0,sharedText,true);
  const help = {op:"request",caseId:duty,stepKey:step,recipientId:colleague,note:"확인 부탁"};
  await asActor(owner,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),help]);
  await expect(list(colleague,duty)).rejects.toMatchObject({code:"42501"});
  await expect(save(colleague,duty,randomUUID(),0,"타 업무",false)).rejects.toMatchObject({code:"42501"});
  await expect(list(outsider,duty)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(outsider,readRpc,[otherProject,outsider,duty,step])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,readRpc,[project,owner,duty,step])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,saveRpc,[project,owner,duty,step,randomUUID(),id,1,"위조",true])).rejects.toMatchObject({code:"42501"});
  await expect(list(owner,duty,"missing")).rejects.toMatchObject({code:"22023"});
  await expect(save(owner,duty,id,1,"단계 바꾸기",true,randomUUID(),otherStep)).rejects.toMatchObject({code:"42501"});
  const {id:sharedDuty}=await create();
  const ticket=randomUUID(), peerMemo=randomUUID();
  await save(colleague,sharedDuty,peerMemo,0,"내 메모",false,ticket);
  await db.query("update public.portal_access_accounts set status='suspended' where project_id=$1 and user_id=$2",[project,colleague]);
  try {
    await expect(list(colleague,sharedDuty)).rejects.toMatchObject({code:"42501"});
    await expect(save(colleague,sharedDuty,peerMemo,0,"내 메모",false,ticket)).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,colleague]);
  }
});

it("previews count only visible memos, omit inaccessible cases and limit text before returning it", async () => {
  const {id} = await create(), hidden = await create(false), memo = randomUUID();
  const sql = "select public.portal_staff_stage_memo_previews_v1($1,$2,$3::uuid[]) result";
  const preview = (actor: string, expected = actor, ids = [id, hidden.id]) =>
    asActor<{previews: {caseId:string; stepKey:string; count:number; shared:boolean; excerpt:string}[]}>(actor, sql, [project,expected,ids])
      .then(result => result.previews);
  await save(owner,id,randomUUID(),0,privateText,false);
  await save(owner,id,memo,0,"가".repeat(150),true);
  await save(owner,hidden.id,randomUUID(),0,sharedText,true);
  await save(colleague,id,randomUUID(),0,"다른 단계\n  비공개",false,randomUUID(),otherStep);
  expect(await preview(colleague)).toEqual(expect.arrayContaining([
    expect.objectContaining({caseId:id,stepKey:step,count:1,shared:true,excerpt:"가".repeat(96)}),
    expect.objectContaining({caseId:id,stepKey:otherStep,count:1,shared:false,excerpt:"다른 단계 비공개"}),
  ]));
  expect(await preview(colleague)).toHaveLength(2);
  expect((await preview(owner)).find(row => row.caseId === id)?.count).toBe(2);
  await save(owner,id,memo,1,"이제 비공개",false);
  expect((await preview(colleague)).map(row => row.stepKey)).toEqual([otherStep]);
  expect(await preview(manager,manager,[id])).toEqual([]);
  await expect(preview(colleague,owner)).rejects.toMatchObject({code:"42501"});
  await expect(preview(outsider)).rejects.toMatchObject({code:"42501"});
  await expect(preview(owner,owner,Array(201).fill(id))).rejects.toMatchObject({code:"22023"});
});

it("replays exact acknowledgements after subsequent edits; stale revisions, invalid content, and changed retries cannot overwrite",async()=>{
  const {id:duty}=await create(), id=randomUUID(), request=randomUUID();
  expect(await save(owner,duty,id,0,privateText,false,request)).toEqual({id,revision:1});
  expect(await save(owner,duty,id,1,sharedText,true)).toEqual({id,revision:2});
  expect(await save(owner,duty,id,0,privateText,false,request)).toEqual({id,revision:1});
  await expect(save(owner,duty,id,0,privateText,true,request)).rejects.toMatchObject({code:"40001"});
  await expect(save(owner,duty,id,1,"늦게 저장",false)).rejects.toMatchObject({code:"40001"});
  await expect(save(owner,duty,id,0,"다시 생성",false)).rejects.toMatchObject({code:"40001"});
  for(const text of [" \n\t","가".repeat(2001)]) await expect(save(owner,duty,id,2,text,false)).rejects.toMatchObject({code:"22023"});
  expect((await list(owner,duty)).map(m=>m.text)).toEqual([sharedText]);
  for(const table of ["staff_stage_memos","staff_stage_memo_receipts"]) {
    await expect(asActor(owner,"select count(*) result from portal_private."+table,[])).rejects.toMatchObject({code:"42501"});
  }
});

it("preserves private records when an unused stage is removed, and permits personal revisions on closed work without reopening it",async()=>{
  const {id:duty}=await create(), detached=randomUUID(), id=randomUUID();
  await save(colleague,duty,detached,0,"메모가 있는 임시 단계",false,randomUUID(),"extra");
  await call(owner,{op:"editTimeline",id:duty,expectedRevision:1,action:"remove",stepKey:"extra"});
  await expect(list(colleague,duty,"extra")).rejects.toMatchObject({code:"22023"});
  expect((await db.query("select step_key,body from portal_private.staff_stage_memos where project_id=$1 and id=$2",[project,detached])).rows)
    .toEqual([{step_key:null,body:"메모가 있는 임시 단계"}]);
  await save(colleague,duty,id,0,"인계 메모",true);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종결' where (project_id,id)=($1,$2)",[project,duty]);
  const before=await detail(duty);
  expect(await save(colleague,duty,id,1,"개인 정리",false)).toEqual({id,revision:2});
  expect(await list(owner,duty)).toEqual([]);
  expect(await list(colleague,duty)).toEqual([expect.objectContaining({text:"개인 정리",mine:true})]);
  expect(await detail(duty)).toEqual(before);
});
