import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, owner, project } from "./staff-workflow-db-fixture";
import { setupDotPlanDatabase } from "./staff-workflow-dot-plans-db.fixture";
import type { SharedDuty } from "../src/shared-staff-duty-api";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages", "20261208060000_staff_stage_help_alerts",
    "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash", "20261210103100_staff_workflow_dot_progress",
    "20261214082327_staff_stage_help_completion_alerts", "20261215044013_staff_workflow_step_completes_dots",
    "20261216030000_staff_duty_repeat_rule",
    "20261223004448_staff_duty_occurrence",
    "20261223010830_staff_check_days",
  ]) {
    // The DOT progress patch compares exact multiline anchors against an LF-normalized function.
    const sql = readFileSync("supabase/migrations/" + migration + ".sql", "utf8");
    if (migration.endsWith("_repeat_rule")) {
      await db.exec("grant portal_foundation_executor to current_user with inherit false, set false");
    }
    await db.exec(migration.endsWith("_dot_progress") ? sql.replaceAll("\r\n", "\n") : sql);
  }
}, 90_000);
afterAll(() => db.close());

const call = (cmd:object, actor=owner) => asActor<{id:string;revision:number}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),cmd]);
async function read(id:string) {
  const result=await asActor<{tasks:SharedDuty[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,$3) result",[project,owner,"mine"]);
  return result.tasks.find(task=>task.id===id)!;
}
const schedule={startOn:null,dueOn:"2026-12-16",recurring:true,repeat:"weekly"};
const rule={days:[1,2,4],until:"2027-01-11"};
const calendar={startOn:null,importance:"low",color:null,recurring:true,repeat:"weekly",repeatRule:rule};
const create={op:"create",assigneeId:owner,title:"합성 강의실 정리",dueOn:schedule.dueOn,visibility:"private",calendar};
it("leaves preexisting role membership non-inheriting and non-settable", async()=>{
  expect((await db.query("select inherit_option, set_option from pg_auth_members where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole")).rows)
    .toEqual([{inherit_option:false,set_option:false}]);
});
it("checks and reopens one standalone DOT day without closing siblings or the series", async()=>{
  const {id}=await call({...create,calendar:{...calendar,repeat:"daily",repeatRule:{until:"2026-12-18"}}});
  const check={op:"setOccurrenceDone",id,date:schedule.dueOn,done:true,expectedRevision:(await read(id)).revision};
  const request=randomUUID();
  const submit=(command:object)=>asActor<{id:string;revision:number}>(owner,
    "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,owner,request,command]);
  expect((await read(id)).completedOccurrences).toEqual({});
  await expect(call(check,colleague)).rejects.toThrow();
  await expect(call({...check,date:"2026-12-15"})).rejects.toThrow();
  await expect(call({...check,date:"2026-12-19"})).rejects.toThrow();
  const result=await submit(check);
  expect(await submit(check)).toEqual(result);
  await expect(submit({...check,done:false})).rejects.toThrow();
  await expect(call({...check,date:"2026-12-17"})).rejects.toThrow();
  await call({...check,date:"2026-12-18",expectedRevision:result.revision});
  const both=await read(id);
  expect(both.completedAt).toBeNull();
  expect(both.completedOccurrences).toEqual({"2026-12-16":expect.any(String),"2026-12-18":expect.any(String)});
  await call({...check,done:false,expectedRevision:both.revision});
  expect((await read(id)).completedOccurrences).toEqual({"2026-12-18":both.completedOccurrences!["2026-12-18"]});
  await call({op:"complete",id});
  const closed=await read(id);
  await expect(call({...check,expectedRevision:closed.revision})).rejects.toThrow();
  await call({op:"reopen",id,childIndex:null,expectedRevision:closed.revision,expectedCompletedAt:closed.completedAt});
  expect((await read(id)).completedOccurrences).toEqual(closed.completedOccurrences);
});
it("isolates daily checks by date, enforces prerequisites, protects history and rejects stale or foreign writes",async()=>{
  const checklist=["창문 닫기","소등"].map(title=>({title,workType:null,childKind:"dot"}));
  const {id}=await call({...create,structure:{section:"퇴근 점검",workType:null,checklist},
    calendar:{...calendar,repeat:"daily",repeatRule:{until:"2026-12-18"}}});
  const date=schedule.dueOn, tomorrow="2026-12-17";
  const base={op:"setOccurrenceDone",id,date,done:true};
  const set=async(changes:object={})=>call({...base,expectedRevision:(await read(id)).revision,...changes});
  const start=await read(id);
  expect(start.occurrenceChecks).toEqual({});
  await expect(set()).rejects.toThrow();
  for (const checkIndex of [null,-1,2,0.5,"0"]) await expect(set({checkIndex})).rejects.toThrow();
  const first={...base,checkIndex:0,expectedRevision:start.revision};
  await expect(call(first,colleague)).rejects.toThrow();
  await expect(call({...first,date:"2026-12-19"})).rejects.toThrow();
  const request=randomUUID();
  const submit=(cmd:object)=>asActor<{id:string;revision:number}>(owner,
    "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,owner,request,cmd]);
  const checked=await submit(first);
  expect(await submit(first)).toEqual(checked);
  await expect(submit({...first,checkIndex:1})).rejects.toThrow();
  await expect(call({...first,checkIndex:1})).rejects.toThrow();
  expect(await set({checkIndex:0})).toEqual(checked);
  await expect(set()).rejects.toThrow();
  await set({checkIndex:1});
  await set();
  await expect(set({date:tomorrow})).rejects.toThrow();
  await expect(set({checkIndex:1,done:false})).rejects.toThrow();
  await set({date:tomorrow,checkIndex:1});
  const both=await read(id);
  expect(both.completedAt).toBeNull();
  expect(both.completedSubtasks ?? []).toEqual([]);
  expect(both.completedOccurrences).toEqual({[date]:expect.any(String)});
  expect(both.occurrenceChecks).toEqual({[date]:{0:expect.any(String),1:expect.any(String)},[tomorrow]:{1:expect.any(String)}});
  await set({done:false});
  await set({done:false,checkIndex:0});
  const changed=await read(id);
  expect(changed.completedOccurrences).toEqual({});
  expect(changed.occurrenceChecks).toEqual({[date]:{1:both.occurrenceChecks![date][1]},[tomorrow]:both.occurrenceChecks![tomorrow]});
  for(const dueOn of [tomorrow,date]){
    await call({op:"setSchedule",id,childIndex:null,schedule:{...schedule,dueOn,repeat:"daily"},expectedRevision:(await read(id)).revision});
    expect((await read(id)).occurrenceChecks).toEqual(changed.occurrenceChecks);
  }
});
it("protects earlier one-off records and reindexes daily history on child deletion and recovery", async()=>{
  const checklist=["점검 1","점검 2","점검 3"].map(title=>({title,workType:null,childKind:"dot"}));
  const {id}=await call({...create,structure:{section:"점검",workType:null,checklist},
    calendar:{startOn:null,importance:"low",color:null,recurring:false}});
  const update=async(cmd:object)=>call({id,expectedRevision:(await read(id)).revision,...cmd});
  await update({op:"completeSubtask",childIndex:0});
  const old=(await read(id)).completedSubtasks;
  expect(old).toHaveLength(1);
  await update({op:"setCalendar",calendar});
  expect((await read(id)).occurrenceChecks).toEqual({});
  await expect(update({op:"completeSubtask",childIndex:1})).rejects.toThrow();
  await expect(call({op:"complete",id})).rejects.toThrow();
  const date=schedule.dueOn;
  await update({op:"setOccurrenceDone",date,done:true,checkIndex:1});
  await update({op:"setOccurrenceDone",date,done:true,checkIndex:2});
  await expect(update({op:"setOccurrenceDone",date,done:true})).rejects.toThrow();
  const first=await read(id);
  expect(first.completedSubtasks).toEqual(old);
  await update({op:"delete",childIndex:1});
  expect((await read(id)).occurrenceChecks).toEqual({[date]:{1:first.occurrenceChecks![date][2]}});
  const trash=(await db.query<{id:string}>("select id from portal_private.staff_duty_trash where target_id=$1 and entity_type='child'",[id])).rows[0];
  await asActor(owner,"select public.portal_staff_duty_restore_v1($1,$2,$3) result",[project,owner,trash.id]);
  expect((await read(id)).occurrenceChecks).toEqual(first.occurrenceChecks);
  expect((await read(id)).completedSubtasks).toEqual(old);
});
it("enforces selected weekdays, explicit day exceptions, and excludes bands and inherited schedules",async()=>{
  const {id}=await call(create);
  const set=async(date:string)=>call({op:"setOccurrenceDone",id,date,done:true,expectedRevision:(await read(id)).revision});
  await expect(set("2026-12-18")).rejects.toThrow();
  await call({op:"setDatePresence",id,childIndex:null,date:"2026-12-17",visible:false,expectedRevision:(await read(id)).revision});
  await expect(set("2026-12-17")).rejects.toThrow();
  await set(rule.until);
  for(const settings of [{calendar:{...calendar,importance:"high"}},{structure:{section:"교육",workType:null,checklist:[{title:"관리",workType:null}]}}]){
    const row=await call({...create,...settings});
    await expect(call({op:"setOccurrenceDone",id:row.id,date:schedule.dueOn,done:true,expectedRevision:(await read(row.id)).revision})).rejects.toThrow();
  }
});
for(const op of ["editDetails","setCalendar"]) it(op+" retains new rules on older forms and accepts an explicit reset",async()=>{
  const {id}=await call(create);
  const legacy={startOn:null,importance:"low",color:"#224466",recurring:true};
  async function edit(calendar:object) {
    await call({op,id,...(op==="editDetails"?{childIndex:null}:{}),calendar,expectedRevision:(await read(id)).revision});
    return (await read(id)).calendar;
  }
  expect(await edit({...legacy,repeat:"weekly"})).toMatchObject({repeatRule:rule});
  expect(await edit({...legacy,color:"#007788"})).toMatchObject({repeat:"weekly",repeatRule:rule});
  expect(await edit({...legacy,repeat:"weekly",repeatRule:{}})).toEqual({...legacy,repeat:"weekly"});
  expect(await edit({...legacy,repeatRule:{}})).toEqual(legacy);
});
it("saves one schedule, edits just its extra weekdays, preserves exceptions and protects it from peers",async()=>{
  const {id}=await call(create);
  let task=await read(id);
  expect(task.calendar).toMatchObject(calendar);
  const change={op:"setSchedule",id,childIndex:null,schedule:{...schedule,repeatRule:{days:[2],until:rule.until}},expectedRevision:task.revision};
  await expect(call(change,colleague)).rejects.toThrow();
  await call(change);
  await expect(call(change)).rejects.toThrow();
  task=await read(id);
  expect(task.calendar?.repeatRule).toEqual(change.schedule.repeatRule);
  await call({op:"setDatePresence",id,childIndex:null,date:"2026-12-22",visible:false,expectedRevision:task.revision});
  task=await read(id);
  expect(task.datePresence).toContainEqual({childIndex:null,date:"2026-12-22",visible:false});
  expect(task.calendar?.repeatRule).toEqual(change.schedule.repeatRule);
  await call({...change,schedule,expectedRevision:task.revision});
  expect((await read(id)).calendar?.repeatRule).toBeUndefined();
});
it("rejects malformed weekdays, nonweekly days, invalid and reversed bounds",async()=>{
  for (const repeatRule of [{days:[0]},{days:[1,1]},{days:["1"]},{days:[]},{until:"2026-02-29"},{until:"2026-12-15"},{unknown:2}]) {
    await expect(call({...create,calendar:{...calendar,repeatRule}})).rejects.toThrow();
  }
  await expect(call({...create,calendar:{...calendar,repeat:"monthly"}})).rejects.toThrow();
});
it("edits child cadence without changing its parent",async()=>{
  const {id}=await call({...create,structure:{section:"수업 준비",workType:null,checklist:[{title:"환기",workType:null}]}});
  const change={op:"setSchedule",id,childIndex:0,schedule:{...schedule,repeatRule:{days:[5]}},expectedRevision:(await read(id)).revision};
  await call(change);
  const task=await read(id);
  expect(task.calendar?.repeatRule).toEqual(rule);
  expect(task.structure?.checklist[0].schedule).toMatchObject(change.schedule);
});

it("applies the same extra weekdays, inclusive cutoff and date overrides to map nodes and dated stage checks",async()=>{
  const { changeDotPlan, dotWorkflowCommand, sourceStep } = await import("./staff-workflow-dot-plans-db.fixture");
  const workflow = dotWorkflowCommand();
  const { id } = await asActor<{id:string}>(owner,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...workflow,task:{...workflow.task,dueOn:schedule.dueOn,calendar}}]);
  const override = async (date:string,visible:boolean) => call({
    op:"setDatePresence",id,childIndex:null,date,visible,expectedRevision:(await read(id)).revision,
  });
  await override("2026-12-22",false);
  await override("2027-01-15",true);
  for (const [date,allowed] of [
    ["2026-12-17",true],  // extra Thursday
    ["2026-12-18",false], // unselected Friday
    ["2026-12-22",false], // hidden Tuesday
    ["2026-12-23",true],  // original Wednesday
    [rule.until,true],     // final Monday
    ["2027-01-12",false], // extra weekday past cutoff
    ["2027-01-13",false], // original weekday past cutoff
    ["2027-01-15",true],  // manual placement past cutoff
  ] as const) {
    const nodes = await db.query("select node_kind from portal_private.staff_map_resolve_node($1,$2,null,false,$3)",
      [project,owner,`duty:${id}/date:${date}`]);
    expect(nodes.rows,date).toEqual(allowed ? [{node_kind:"occurrence"}] : []);
    const check = changeDotPlan(owner,{op:"setStageDone",caseId:id,stepKey:sourceStep,
      occurrenceOn:date,expectedRevision:1,done:true,revisions:{}});
    if (allowed) await expect(check,date).resolves.toEqual({id});
    else await expect(check,date).rejects.toMatchObject({message:"staff_dot_plan_occurrence"});
  }
});
