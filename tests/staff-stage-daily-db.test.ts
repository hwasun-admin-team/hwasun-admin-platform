import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, dotHelperC, dotWorkflowCommand, saveDotPlan, sourceStep } from "./staff-workflow-dot-plans-db.fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { createWorkflowDotPlansApi, type WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import { cooperationBuckets, cooperationRows, cooperationCompletionLabel } from "../src/calendar-cooperation-model";
import { dutyDateAdd } from "../src/staff-duty-progress";
import { seoulToday } from "../src/directory-presentation";

beforeAll(async () => {
  await setupCooperationDatabase();
  for (const name of [
    "20261222030139_staff_calendar_read_efficiency", "20261222064108_staff_dot_requester_detail",
    "20261223004448_staff_duty_occurrence", "20261223010815_staff_cooperation_guards",
    "20261223010830_staff_check_days", "20261223010843_staff_stage_daily",
    "20261223011613_staff_cooperation_own_completion",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8"));
}, 80000);
afterAll(() => db.close());

const today=seoulToday(), yesterday=dutyDateAdd(today,-1), tomorrow=dutyDateAdd(today,1);
function band() {
  const input=dotWorkflowCommand();
  return {...input, task:{...input.task,dueOn:tomorrow,calendar:{importance:"high",startOn:yesterday,recurring:false,color:null}}};
}
const item={stepKey:sourceStep,dotKey:"inspect",occurrenceOn:null,startOn:yesterday,dueOn:tomorrow,
  assigneeId:colleague,note:"매일 확인",daily:true};
const create=(daily=false,request=randomUUID())=>asActor<{id:string}>(owner,
  daily ? "select public.portal_staff_workflow_create_with_dot_plans_v1($1,$2,$3,$4) result"
        : "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
  [project,owner,request,daily?{...band(),dotPlans:[item]}:band()]);
const list=async(id:string,actor=owner)=>(await asActor<{rows:WorkflowDotPlan[]}>(actor,
  "select public.portal_staff_workflow_dot_plans_v1($1,$2,'case',$3) result",[project,actor,id]))
  .rows.sort((a,b)=>String(a.occurrenceOn).localeCompare(String(b.occurrenceOn)));
const complete=(plan:WorkflowDotPlan,done=true,actor=colleague,request=randomUUID())=>
  changeDotPlan(actor,{op:"setDone",id:plan.id,expectedRevision:plan.revision,done},request);
const series=(caseId:string)=>({op:"saveDaily",caseId,stepKey:sourceStep,dotKey:"inspect",expectedRevision:0,
  startOn:yesterday,dueOn:today,assigneeId:null,note:""});
const aggregate=async(id:string)=>(await db.query<{done:boolean}>(`select (timeline->'subtasks'->0->>'done')::boolean done
  from portal_private.staff_workflow_steps where project_id=$1 and case_id=$2 and step_key=$3`,[project,id,sourceStep])).rows[0].done;

it("creates one row per Seoul date once and shares only the requested days",async()=>{
  const token=randomUUID();
  const {id}=await create(true,token);
  expect(await create(true,token)).toMatchObject({id});
  const rows=await list(id,colleague);
  expect(rows).toHaveLength(3);
  expect(rows.map(p=>p.occurrenceOn)).toEqual([yesterday,today,tomorrow]);
  for(const p of rows) expect(p).toMatchObject({daily:true,done:false,canWork:true,canManage:false,assigneeId:colleague,startOn:p.occurrenceOn,dueOn:p.occurrenceOn});
  expect(await list(id,dotHelperC)).toEqual([]);
  await expect(complete(rows[0],true,dotHelperC)).rejects.toMatchObject({code:"42501"});
  const req=randomUUID();
  await complete(rows[0],true,colleague,req);
  await complete(rows[0],true,colleague,req);
  await expect(complete(rows[0],false,owner)).rejects.toMatchObject({code:"40001"});
  await expect(complete(rows[2])).rejects.toMatchObject({code:"22023"});
  const [prior,current]=await list(id);
  expect(prior.completedAt).toBeTruthy();
  expect(current).toMatchObject({done:false,completedAt:null});
  await complete(current);
  await complete((await list(id))[1],false,owner);
  expect((await list(id,colleague)).map(p=>p.done)).toEqual([true,false,false]);
  expect((await list(id))[0].completedAt).toBe(prior.completedAt);
  expect(await aggregate(id)).toBe(false);
});

it("offers undo for the exact daily occurrence completed by the recipient",async()=>{
  const {id}=await create(true);
  const [previous,current]=await list(id);
  await complete(previous);
  await complete(current,true,owner);
  const mine=async()=>(await asActor<{rows:WorkflowDotPlan[]}>(colleague,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'mine',null) result",[project,colleague])).rows
    .filter(row=>row.caseId===id && row.ownCompletion);
  const available=await mine();
  expect(available.map(p=>p.id)).toEqual([previous.id]);
  await complete(available[0],false);
  expect(await mine()).toEqual([]);
  expect((await list(id)).map(p=>p.done)).toEqual([false,true,false]);
});

it("cancels a single pending assignment without deleting other days or the source",async()=>{
  const {id}=await create(true);
  const [previous,current]=await list(id);
  await complete(previous);
  for (const actor of [owner,colleague]) {
    const completed=(await list(id))[0];
    await expect(changeDotPlan(actor,{op:"cancel",id:completed.id,expectedRevision:completed.revision}))
      .rejects.toMatchObject({code:"22023",message:"staff_dot_plan_has_result"});
  }
  await changeDotPlan(owner,{op:"cancel",id:current.id,expectedRevision:current.revision});
  expect((await list(id)).map(p=>p.assigneeId)).toEqual([colleague,null,colleague]);
  expect((await list(id,colleague)).map(p=>p.occurrenceOn)).toEqual([yesterday,tomorrow]);
  await expect(complete(current)).rejects.toMatchObject({code:"42501"});
  await complete((await list(id))[1],true,owner);
  expect((await list(id)).map(p=>p.done)).toEqual([true,true,false]);
});

it("guards conversion, dates, duplicate retries and aggregate completion",async()=>{
  const {id}=await create();
  const cmd=series(id), token=randomUUID();
  await expect(changeDotPlan(colleague,cmd)).rejects.toMatchObject({code:"42501"});
  await expect(changeDotPlan(owner,{...cmd,startOn:dutyDateAdd(yesterday,-1)})).rejects.toMatchObject({code:"22023"});
  await expect(changeDotPlan(owner,{...cmd,dueOn:dutyDateAdd(tomorrow,1)})).rejects.toMatchObject({code:"22023"});
  const success=await changeDotPlan(owner,cmd,token);
  expect(await changeDotPlan(owner,cmd,token)).toEqual(success);
  await expect(changeDotPlan(owner,{...cmd,dueOn:tomorrow},token)).rejects.toMatchObject({code:"40001"});
  await expect(changeDotPlan(owner,cmd)).rejects.toThrow();
  await expect(changeDotPlan(owner,saveDotPlan(id))).rejects.toThrow();
  await expect(changeDotPlan(owner,saveDotPlan(id,{occurrenceOn:tomorrow}))).rejects.toThrow();
  const rows=await list(id);
  expect(rows).toHaveLength(2);
  await complete(rows[0],true,owner);
  expect(await aggregate(id)).toBe(false);
  await complete(rows[1],true,owner);
  expect(await aggregate(id)).toBe(true);
  await complete((await list(id))[0],false,owner);
  expect(await aggregate(id)).toBe(false);
  expect((await list(id)).map(p=>p.done)).toEqual([false,true]);
});
it("keeps previous assignments and converts only an untouched base schedule",async()=>{
  const {id}=await create();
  const {id:planId}=await changeDotPlan(owner,saveDotPlan(id,{startOn:today,dueOn:today,assigneeId:colleague,note:"기존 요청"}));
  await expect(changeDotPlan(owner,{...series(id),expectedRevision:1})).rejects.toThrow();
  expect((await list(id))[0].assigneeId).toBe(colleague);
  await changeDotPlan(owner,{op:"cancel",id:planId,expectedRevision:1});
  await changeDotPlan(owner,{...series(id),expectedRevision:2});
  expect(await list(id)).toHaveLength(2);
});

it("converts a one-off and permits reassignment of one pending day without changing other days",async()=>{
  const input=band();
  const steps=input.steps.map(s=>s.key===sourceStep ? {...s,subtasks:[{key:"inspect",title:"점검",important:false,done:false,recurrence:"once"}]} : s);
  const {id}=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...input,steps}]);
  await changeDotPlan(owner,series(id));
  const [prior,current]=await list(id);
  await changeDotPlan(owner,saveDotPlan(id,{occurrenceOn:today,startOn:today,dueOn:today,
    assigneeId:colleague,expectedRevision:current.revision,note:"오늘 확인"}));
  expect((await list(id,colleague)).map(p=>p.id)).toEqual([current.id]);
  const revise=(subtasks:unknown[])=>asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"editTimeline",action:"update",id,stepKey:sourceStep,expectedRevision:1,
      title:"준비",estimatedMinutes:null,subtasks}]);
  await expect(revise([])).rejects.toMatchObject({code:"22023"});
  await expect(revise([{key:"inspect",title:"점검",important:false,done:true,recurrence:"once"}]))
    .rejects.toMatchObject({code:"22023"});
  expect((await list(id))[0]).toEqual(prior);
  expect((await list(id))[1]).toMatchObject({id:current.id,assigneeId:colleague,done:false});
});

it("pages through a whole season and shows only due requests with the actual completion time",async()=>{
  const input=band(), end=dutyDateAdd(today,100);
  const {id}=await asActor<{id:string}>(owner,
    "select public.portal_staff_workflow_create_with_dot_plans_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...input,task:{...input.task,dueOn:end},dotPlans:[{...item,dueOn:end}]}]);
  const api=createWorkflowDotPlansApi({} as never,{userId:colleague,projectId:project},()=>true,
    (_,{p_mode,p_case_id,p_plan_id,p_after})=>asActor<Record<string,unknown>>(colleague,
      "select public.portal_staff_workflow_dot_plans_v1($1,$2,$3,$4,$5,$6) result",
      [project,colleague,p_mode,p_case_id,p_plan_id,p_after]));
  const days=await api.byCase(id);
  expect(new Set(days.map(x=>x.occurrenceOn)).size).toBe(102);
  const step={op:"step",id,stepKey:sourceStep,status:"done",expectedRevision:1,note:"",followUpOn:null};
  await expect(asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),step])).rejects.toMatchObject({code:"22023"});
  const pending=cooperationBuckets(cooperationRows("received",colleague,days,[],[],today));
  expect(pending.attention).toHaveLength(2);
  const previous=days.find(day=>day.occurrenceOn===yesterday)!;
  await complete(previous);
  const inbox=async()=>cooperationBuckets(cooperationRows("received",colleague,await api.byCase(id),[],[],today));
  const next=await inbox();
  expect(next.attention.map(entry=>entry.row.id)).toEqual([days.find(day=>day.occurrenceOn===today)!.id]);
  expect(next.done.map(entry=>entry.row.id)).toEqual([previous.id]);
  expect(cooperationCompletionLabel(next.done[0].completedAt!,today)).toMatch(/^오늘 \d\d:\d\d$/);
  await complete(days.find(day=>day.occurrenceOn===today)!);
  const reload=await inbox();
  expect(reload.attention).toHaveLength(0);
  expect(reload.done).toHaveLength(2);
  expect(reload.done[1].row.id).toBe(previous.id);
},30000);
