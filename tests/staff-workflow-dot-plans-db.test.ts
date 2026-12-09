import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";

const read = async(actor:string, mode:string, caseId:string|null=null,id:string|null=null) =>
  (await asActor<{rows:WorkflowDotPlan[]}>(actor,"select public.portal_staff_workflow_dot_plans_v1($1,$2,$3,$4,$5,null) result",
    [project,actor,mode,caseId,id])).rows;
const detail = async(actor:string,id:string) => (await read(actor,"one",null,id))[0];
const change = (actor:string, plan:WorkflowDotPlan, op:string, args={}) =>
  changeDotPlan(actor,{op,id:plan.id,expectedRevision:plan.revision,...args});
beforeAll(() => setupDotPlanDatabase(),60000);
afterAll(() => db.close());

it("keeps each DOT date independent, projects empty/day/range, and isolates assignment, replies and transport retries",async()=>{
  const caseId=await createDotCase();
  const cmd=saveDotPlan(caseId,{assigneeId:colleague,note:"검토해 주세요"}), token=randomUUID();
  const {id}=await changeDotPlan(owner,cmd,token);
  expect(await changeDotPlan(owner,cmd,token)).toEqual({id});
  await expect(changeDotPlan(owner,{...cmd,note:"다른 요청"},token)).rejects.toMatchObject({code:"40001"});
  expect(await read(owner,"mine")).toContainEqual(expect.objectContaining({id,startOn:null,dueOn:null}));
  expect(await read(colleague,"case",caseId)).toMatchObject([{id,canManage:false,canWork:true}]);
  expect(await read(dotHelperC,"calendar")).toEqual([]);
  await expect(detail(dotHelperC,id)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(dotHelperC,"select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,owner,id]))
    .rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,colleague,caseId])).rejects.toMatchObject({code:"42501"});
  await change(colleague,await detail(colleague,id),"reschedule",{startOn:"2026-12-03",dueOn:"2026-12-03"});
  await change(owner,await detail(owner,id),"reschedule",{startOn:"2026-12-04",dueOn:"2026-12-08"});
  await change(colleague,await detail(colleague,id),"respond",{response:"완료 확인"});
  const plan=await detail(owner,id);
  expect(plan).toMatchObject({response:"완료 확인",startOn:"2026-12-04",dueOn:"2026-12-08"});
  await expect(changeDotPlan(colleague,{...cmd,expectedRevision:plan.revision,assigneeId:dotHelperC})).rejects.toMatchObject({code:"42501"});
  await changeDotPlan(owner,{...cmd,expectedRevision:plan.revision,assigneeId:dotHelperC,startOn:plan.startOn,dueOn:plan.dueOn});
  await expect(detail(colleague,id)).rejects.toMatchObject({code:"42501"});
  expect(await read(colleague,"mine")).toEqual([]);
  expect(await detail(dotHelperC,id)).toMatchObject({response:"",canWork:true,id});
  await change(owner,await detail(owner,id),"cancel");
  await expect(detail(dotHelperC,id)).rejects.toMatchObject({code:"42501"});
  expect(await detail(owner,id)).toMatchObject({assigneeId:null,startOn:"2026-12-04",dueOn:"2026-12-08"});
  expect((await db.query("select assignee_id,due_on::text,completed_at from portal_private.staff_duty_tasks where id=$1",[caseId])).rows[0])
    .toEqual({assignee_id:owner,due_on:"2026-12-28",completed_at:null});
});

it("changes only the chosen DOT or occurrence and keeps its identity through a cross-stage key collision",async()=>{
  const caseId=await createDotCase(), input=saveDotPlan(caseId,{assigneeId:colleague,note:"확인"});
  const base=(await changeDotPlan(owner,input)).id;
  const once=(await changeDotPlan(owner,{...input,occurrenceOn:"2026-12-01"})).id;
  const again=(await changeDotPlan(owner,{...input,occurrenceOn:"2026-12-02"})).id;
  await change(colleague,await detail(colleague,once),"setDone",{done:true});
  expect((await detail(owner,once)).done).toBe(true);
  expect((await detail(owner,base)).done).toBe(false);
  expect((await detail(owner,again)).done).toBe(false);
  const stale=await detail(owner,base);
  await change(colleague,stale,"setDone",{done:true});
  await expect(change(owner,stale,"reschedule",{startOn:null,dueOn:null})).rejects.toMatchObject({code:"40001"});
  const workflow=async()=>asActor<{case:{revision:number;steps:{key:string;status:string;subtasks?:{key:string;done:boolean}[]}[];status:string};workCompletedAt:string|null}>(owner,
    "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,caseId]);
  const doc=await workflow();
  expect(doc.case.steps[0].subtasks?.[0].done).toBe(true);
  expect(doc.case.steps[1].subtasks?.[0].done).toBe(false);
  expect(doc.workCompletedAt).toBeNull();
  expect(doc.case.steps.every(s=>s.status!=="done")).toBe(true);
  expect(doc.case.status).toBe("open");
  await change(owner,await detail(owner,base),"setDone",{done:false});
  await asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),{
    op:"editTimeline",action:"moveDot",id:caseId,expectedRevision:(await workflow()).case.revision,stepKey:sourceStep,dotKey:"inspect",toStepKey:nextStep,position:1,
  }]);
  const moved=await detail(colleague,base);
  expect(moved).toMatchObject({id:base,stepKey:nextStep,done:false,canWork:true});
  expect(moved.dotKey).not.toBe("inspect");
  expect(await detail(owner,once)).toMatchObject({id:once,stepKey:nextStep,dotKey:moved.dotKey,done:true});
});

it("commits a new workflow and all selected DOT schedules together, replaying the complete intent only once",async()=>{
  const draft={stepKey:sourceStep,dotKey:"inspect",occurrenceOn:null,startOn:"2026-12-24",dueOn:"2026-12-27",assigneeId:colleague,note:"내용 확인"};
  const cmd={...dotWorkflowCommand(),dotPlans:[draft]};
  const register=(input:unknown,request=randomUUID())=>asActor<{id:string;revision:number}>(owner,
    "select public.portal_staff_workflow_create_with_dot_plans_v1($1,$2,$3,$4) result",[project,owner,request,input]);
  const count=async()=>Number((await db.query<{n:number}>("select count(*) n from portal_private.staff_workflow_cases")).rows[0].n);
  const before=await count(), token=randomUUID();
  await expect(register({...cmd,dotPlans:[draft,{...draft,stepKey:nextStep,dotKey:"missing"}]},token)).rejects.toMatchObject({code:"22023"});
  expect(await count()).toBe(before);
  const created=await register(cmd,token);
  expect((await read(colleague,"case",created.id))).toMatchObject([{stepKey:sourceStep,assigneeId:colleague,startOn:"2026-12-24",dueOn:"2026-12-27"}]);
  expect(await register(cmd,token)).toEqual(created);
  expect(await count()).toBe(before+1);
  await expect(register({...cmd,dotPlans:[{...draft,note:"교체"}]},token)).rejects.toMatchObject({code:"40001"});
});

it("saves DOT-only planned expenses and preserves them through legacy saves and cooperation changes",async()=>{
  const caseId=await createDotCase();
  const budget={expenditure:true,budgetSource:"교육청",paymentMethod:"계좌이체"};
  const baseInput=saveDotPlan(caseId,{assigneeId:colleague,note:"결제 방식 확인"});
  const {id}=await changeDotPlan(owner,{...baseInput,budget});
  const initial=await detail(owner,id);
  expect(initial).toMatchObject({budget,metadata:budget,startOn:null,dueOn:null});
  for (const invalid of [
    {...budget,budgetSource:null}, {...budget,paymentMethod:"현금"}, {...budget,amount:100},
    {...budget,expenditure:false}, {...budget,expenditure:null},
  ]) await expect(changeDotPlan(owner,{...baseInput,budget:invalid,expectedRevision:initial.revision})).rejects.toMatchObject({code:"22023"});
  await expect(changeDotPlan(colleague,{...baseInput,budget,expectedRevision:initial.revision})).rejects.toMatchObject({code:"42501"});

  await changeDotPlan(owner,{...baseInput,expectedRevision:initial.revision,assigneeId:dotHelperC});
  expect((await detail(dotHelperC,id))).toMatchObject({budget,metadata:budget});
  await change(owner,await detail(owner,id),"cancel");
  expect((await detail(owner,id))).toMatchObject({assigneeId:null,budget,metadata:budget});
  await expect(changeDotPlan(owner,{...baseInput,budget:null,expectedRevision:initial.revision})).rejects.toMatchObject({code:"40001"});

  const occurrence=saveDotPlan(caseId,{occurrenceOn:"2026-12-18"});
  const {id:instance}=await changeDotPlan(owner,occurrence);
  expect(await detail(owner,instance)).toMatchObject({budget:null,metadata:budget});
  const noExpense={expenditure:false,budgetSource:null,paymentMethod:null};
  await changeDotPlan(owner,{...occurrence,budget:noExpense,expectedRevision:(await detail(owner,instance)).revision});
  expect(await detail(owner,instance)).toMatchObject({budget:noExpense,metadata:noExpense});
  expect((await detail(owner,id)).budget).toEqual(budget);
  await changeDotPlan(owner,{...occurrence,budget:null,expectedRevision:(await detail(owner,instance)).revision});
  expect(await detail(owner,instance)).toMatchObject({budget:null,metadata:budget});
});

it("reflects ordinary timeline completions, rejects dates or writes outside the current target, and revokes disabled actors",async()=>{
  const caseId=await createDotCase(), input=saveDotPlan(caseId,{assigneeId:dotHelperC,note:"확인"});
  const planId=(await changeDotPlan(owner,input)).id;
  const initial=await detail(owner,planId);
  for (const dates of [{startOn:"2026-12-19",dueOn:"2026-12-01"},{startOn:null,dueOn:"2026-12-03"},{startOn:"2026-02-30",dueOn:"2026-03-01"}]) {
    await expect(change(owner,initial,"reschedule",dates)).rejects.toMatchObject({code:"22023"});
  }
  await expect(asActor(dotHelperC,"select count(*) result from portal_private.staff_workflow_dot_plans",[])).rejects.toMatchObject({code:"42501"});
  await asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),{
    op:"setDotDone",id:caseId,expectedRevision:1,stepKey:sourceStep,dotKey:"inspect",done:true,
  }]);
  expect(await detail(dotHelperC,planId)).toMatchObject({done:true,revision:2});
  await change(dotHelperC,await detail(dotHelperC,planId),"setDone",{done:false});
  expect((await db.query("select actor_id from portal_private.staff_workflow_events where case_id=$1 and timeline_change->>'dotKey'='inspect' order by revision",[caseId])).rows)
    .toEqual([{actor_id:owner},{actor_id:dotHelperC}]);
  await asActor(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),{op:"complete",id:caseId}]);
  expect(await detail(dotHelperC,planId)).toMatchObject({canWork:false,canManage:false});
  await expect(change(dotHelperC,await detail(dotHelperC,planId),"setDone",{done:true})).rejects.toMatchObject({code:"22023"});
  await db.query("update public.portal_access_accounts set status='disabled' where user_id=$1",[dotHelperC]);
  try {
    await expect(detail(dotHelperC,planId)).rejects.toMatchObject({code:"42501"});
    await expect(change(dotHelperC,initial,"reschedule",{startOn:null,dueOn:null})).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where user_id=$1",[dotHelperC]);
  }
});

it("pages only authorized rows and keeps private correspondence, payment amounts and memo off a shared calendar",async()=>{
  const command=dotWorkflowCommand();
  const {id:caseId}=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...command,task:{...command.task,visibility:"team",metadata:{
      leadTeam:"교육팀",expenditure:true,budgetSource:"지자체",paymentMethod:"계좌이체",amount:3000,memo:"내부 결재 메모",
    }}}]);
  const {id}=await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:colleague,note:"별도 요청"}));
  await change(colleague,await detail(colleague,id),"respond",{response:"비공개 답변"});
  const observer=await detail(dotHelperC,id);
  expect(observer).toMatchObject({note:"",response:"",canManage:false,canWork:false,files:[],sharedFiles:[],
    metadata:{leadTeam:"교육팀",budgetSource:"지자체",paymentMethod:"계좌이체"}});
  expect(observer.metadata).not.toHaveProperty("amount");
  expect(observer.metadata).not.toHaveProperty("memo");
  await expect(change(dotHelperC,observer,"setDone",{done:true})).rejects.toMatchObject({code:"42501"});
  await db.query(`insert into portal_private.staff_workflow_dot_plans(project_id,case_id,step_key,dot_key,occurrence_on)
    select $1,$2,$3,'inspect',date '2026-01-01'+n from generate_series(0,99) n`,[project,caseId,sourceStep]);
  const page=async(after:string|null)=>(await asActor<{rows:WorkflowDotPlan[]}>(dotHelperC,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'case',$3,null,$4) result",[project,dotHelperC,caseId,after])).rows;
  const first=await page(null), second=await page(first.at(-1)!.id);
  expect(first).toHaveLength(100);
  expect(second).toHaveLength(1);
  expect(new Set([...first,...second].map(row=>row.id)).size).toBe(101);
});
