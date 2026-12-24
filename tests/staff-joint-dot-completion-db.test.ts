import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import {
  changeDotPlan, dotWorkflowCommand, nextStep, saveDotPlan, sourceStep,
} from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupCooperationDatabase();
  await db.exec(readFileSync("supabase/migrations/20261222030139_staff_calendar_read_efficiency.sql", "utf8"));
}, 90_000);
afterAll(()=>db.close());

type Result = {id:string; source:string; caseId:string; person:string; target:string; occurredAt:string; unread:boolean};
const results = async (actor:string, duty:string, read=false) => (await asActor<{ rows:Result[] }>(actor,
  "select public.portal_staff_results_v1($1,$2,$3) result",[project,actor,read])).rows.filter(r=>r.caseId===duty);
const ack = (actor:string,row:Result) => asActor(actor,
  "select public.portal_staff_result_ack_v1($1,$2,$3,$4,$5) result",[project,actor,row.source,row.id,row.occurredAt]);
const task = async (actor:string,id:string) => (await asActor<{tasks:{id:string;completedAt:string|null;personalCompletedAt?:string|null}[]}>(actor,
  "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,actor])).tasks.find(t=>t.id===id)!;
const command = (actor:string, value:object, request=randomUUID()) => asActor<{ id:string }>(actor,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,actor,request,value]);
const create = async () => {
  const base=dotWorkflowCommand();
  return (await command(owner,{...base,task:{...base.task,coAssigneeIds:[colleague]}})).id;
};
const set=(id:string,stepKey:string,expectedRevision:number,done=true)=>({
  op:"setDotDone",id,stepKey,expectedRevision,done,dotKey:"inspect",
});

it("reports the actual co-assignee checking an unplanned DOT, not a final duty close", async()=>{
  const id=await create(), token=randomUUID();
  const base=dotWorkflowCommand();
  let rev=1;
  for (const s of base.steps.slice(1)) await command(owner,{
    op:"step",id,stepKey:s.key,expectedRevision:rev++,status:"done",note:"",followUpOn:null,
  });
  const done=set(id,sourceStep,rev);
  await command(colleague,done,token);
  await command(colleague,done,token);
  const rows=await results(owner,id);
  expect(rows).toHaveLength(1);
  const [row]=rows;
  expect(row).toMatchObject({source:"jointDot",target:"점검",person:expect.any(String),unread:true});
  expect(await results(colleague,id)).toEqual([]);
  expect(await results(manager,id)).toEqual([]);
  await expect(ack(colleague,row)).rejects.toMatchObject({code:"42501"});
  const personal=await task(colleague,id);
  expect(personal.completedAt).toBeNull();
  expect(Date.parse(personal.personalCompletedAt!)).toBe(Date.parse(row.occurredAt));
  expect((await task(owner,id)).personalCompletedAt).toBeUndefined();
  expect(await ack(owner,row)).toBe(true);
  expect(await results(owner,id)).toEqual([]);
  expect((await task(colleague,id)).personalCompletedAt).toEqual(personal.personalCompletedAt);
  await command(colleague,set(id,sourceStep,rev+1,false));
  expect((await task(colleague,id)).personalCompletedAt).toBeNull();
  await command(colleague,set(id,sourceStep,rev+2));
  expect((await results(owner,id))[0].id).not.toEqual(row.id);
  await expect(ack(owner,row)).rejects.toMatchObject({code:"42501"});
});

it("keeps work with open stages pending and retracts the joint alert on undo",async()=>{
  const id=await create();
  await command(colleague,set(id,sourceStep,1));
  expect(await results(owner,id)).toHaveLength(1);
  expect((await task(colleague,id)).personalCompletedAt).toBeNull();
  await command(owner,set(id,sourceStep,2,false));
  expect(await results(owner,id)).toEqual([]);
  await expect(asActor(owner,"select count(*) result from portal_private.staff_joint_dot_results",[])).rejects.toMatchObject({code:"42501"});
});

it("keeps direct DOT deliveries single and only completes the assigned portion once all assigned DOTs are done",async()=>{
  const id=await create();
  const assign=async(stepKey:string)=>(await changeDotPlan(owner,saveDotPlan(id,{assigneeId:colleague,note:"점검",stepKey}))).id;
  const first=await assign(sourceStep), second=await assign(dotWorkflowCommand().steps[1].key);
  await changeDotPlan(colleague,{op:"setDone",id:first,expectedRevision:1,done:true});
  expect((await results(owner,id)).map(row=>row.source)).toEqual(["dot"]);
  expect((await task(colleague,id)).personalCompletedAt).toBeNull();
  await changeDotPlan(colleague,{op:"setDone",id:second,expectedRevision:1,done:true});
  expect(await results(owner,id)).toHaveLength(2);
  expect((await task(colleague,id)).personalCompletedAt).toBeTruthy();
  await changeDotPlan(colleague,{op:"setDone",id:second,expectedRevision:2,done:false});
  expect((await task(colleague,id)).personalCompletedAt).toBeNull();
});

for (const linked of [false,true]) {
  it("moves a joint receipt through a key collision, retaining its identity and read state, linked=" + linked,async()=>{
    const id=await create();
    const help=linked ? await asActor<{id:string}>(owner,
      "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
      [project,owner,randomUUID(),{op:"request",caseId:id,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"합성 요청"}]) : null;
    if(help) await asActor(owner,"select public.portal_staff_request_remind_v1($1,$2,'stage',$3) result",[project,owner,help.id]);
    await command(colleague,set(id,sourceStep,1));
    const [initial]=await results(owner,id);
    expect(initial).toMatchObject({source:"jointDot",unread:true,stepKey:sourceStep});
    if(linked) await ack(owner,initial);
    await command(owner,{op:"editTimeline",action:"moveDot",id,expectedRevision:2,stepKey:sourceStep,
      dotKey:"inspect",toStepKey:nextStep,position:1});
    expect(await results(owner,id,true)).toMatchObject([{
      id:initial.id,occurredAt:initial.occurredAt,person:initial.person,unread:!linked,stepKey:nextStep,
    }]);
    if(help) {
      const inbox=await asActor<{rows:{id:string;stepTitle:string;unread:boolean}[]}>(colleague,
        "select public.portal_staff_request_reminders_v1($1,$2) result",[project,colleague]);
      expect(inbox.rows.find(row=>row.id===help.id)).toMatchObject({stepTitle:dotWorkflowCommand().steps[1].title,unread:true});
    }
    const moved=(await db.query<{key:string}>(`
      select timeline->'subtasks'->0->>'key' as key from portal_private.staff_workflow_steps
      where (project_id,case_id,step_key)=($1,$2,$3)`,[project,id,nextStep])).rows[0].key;
    expect(moved).not.toBe("inspect");
    await command(colleague,{...set(id,nextStep,3,false),dotKey:moved});
    expect(await results(owner,id,true)).toEqual([]);
  });
}

it("refreshes a moved material request without giving its routing role notification access",async()=>{
  const id=await create();
  const {id:helpId}=await asActor<{id:string}>(owner,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"request",caseId:id,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"이동 요청"}]);
  const revision=(actor:string)=>asActor<number>(actor,
    "select revision::int result from public.portal_staff_result_revisions where project_id=$1 and actor_id=$2",[project,actor]);
  const sender=await revision(owner), receiver=await revision(colleague);
  await command(owner,{op:"editTimeline",action:"moveDot",id,expectedRevision:1,stepKey:sourceStep,
    dotKey:"inspect",toStepKey:nextStep,position:1});
  expect(await revision(owner)).toBeGreaterThan(sender);
  expect(await revision(colleague)).toBeGreaterThan(receiver);
  const [help]=await asActor<{id:string;stepKey:string}[]>(colleague,
    "select public.portal_staff_workflow_help_v1($1,$2,null,$3) result",[project,colleague,helpId]);
  expect(help).toMatchObject({id:helpId,stepKey:nextStep});
  expect((await db.query(`
    select has_function_privilege('portal_dot_route_executor','portal_private.staff_result_notify(uuid,uuid[])','execute') as notify,
      has_table_privilege('portal_dot_route_executor','public.portal_staff_result_revisions','update') as write
  `)).rows[0]).toEqual({notify:false,write:false});
});
