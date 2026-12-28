import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { beforeAll,afterAll,it,expect } from "vitest";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { asActor,db,owner,project,colleague } from "./staff-workflow-db-fixture";
import { createDotCase, dotWorkflowCommand, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const sql=(name:string)=>readFileSync("supabase/migrations/"+name+".sql","utf8").replaceAll("\r\n","\n");
beforeAll(async()=>{
  await setupCooperationDatabase();
  await db.exec(`create table portal_private.calendar_holiday_years(year integer primary key, days jsonb);
    create table portal_private.calendar_holiday_corrections(project_id uuid,holiday_date date,action text,revision integer);`);
  for(const name of [
    "20261204004601_staff_workflow_stage_memos", "20261214034413_staff_workflow_stage_references",
    "20261221064648_staff_calendar_copy", "20261221073712_staff_calendar_reuse",
    "20261222030139_staff_calendar_read_efficiency","20261222044455_staff_calendar_reuse_selection",
    "20261222064108_staff_dot_requester_detail","20261223004448_staff_duty_occurrence",
    "20261223010815_staff_cooperation_guards","20261223010830_staff_check_days","20261223010843_staff_stage_daily",
    "20261223011613_staff_cooperation_own_completion","20261223034121_staff_today_personal_history",
    "20261223041736_staff_dot_adjustments","20261223045555_staff_dot_handoff_consent",
    "20261223060322_staff_work_receipts","20261223060346_staff_dot_reoffer",
    "20261223070400_staff_dot_questions","20261223072100_staff_work_inbox",
    "20261223081000_staff_receipt_followups","20261224012149_staff_pending_materials",
    "20261224020000_staff_material_roles","20261224030000_staff_material_review",
    "20261224040000_staff_material_deadlines",
  ]) await db.exec(sql(name));
  if(process.env.CHECK_SCHEMA) console.log("FUNCTIONS",JSON.stringify((await db.query(`select proname, md5(replace(prosrc, chr(13),'')) digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and proname in ('staff_duty_actor','staff_workflow_file_json','staff_material_library','staff_calendar_copy','staff_stage_help_command','staff_stage_help_list','staff_help_signals','staff_receipt_scope','staff_recall_submission','staff_help_file_allowed','staff_workflow_object_allowed','staff_stage_help_prepare') order by proname, digest`)).rows));
},180000);
afterAll(()=>db.close());

it("preserves existing duties through all four upgrades, legacy copy, scoped reply and private sort",async()=>{
  const id=await createDotCase();
  const original=()=>db.query("select * from portal_private.staff_duty_tasks where id=$1",[id]).then(r=>r.rows);
  const before=await original();
  const roles=async()=>(await db.query("select roleid,member,admin_option,set_option,inherit_option from pg_auth_members where roleid='portal_foundation_executor'::regrole")).rows;
  const membership=await roles();
  for(const name of ["20261228010309_staff_duty_day_orders","20261228020100_staff_material_versions",
      "20261228020300_staff_copy_selection","20261228020500_staff_request_review"]) await db.exec(sql(name));
  expect(await roles()).toEqual(membership);
  expect(await original()).toEqual(before);
  const command=dotWorkflowCommand();
  const token=randomUUID();
  const duplicate=()=>asActor<{id:string}>(owner,"select public.portal_staff_calendar_copy_v1($1,$2,$3,$4,$5,$6) result",[project,owner,token,id,1,command]);
  const saved=await duplicate();
  expect(saved.id).not.toBe(id);
  expect(await duplicate()).toEqual(saved);
  const ask={op:"request",caseId:saved.id,stepKey:sourceStep,recipientId:colleague,note:"합성 회의 준비",material:"자료",format:"PDF",dueOn:"2026-12-30",dotKey:"inspect",expectedDot:{title:"점검",position:1}};
  const help=(actor:string,body:object)=>asActor<{id:string}>(actor,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),body]);
  const task=await help(owner,ask);
  await help(colleague,{op:"answer",id:task.id,note:"합성 답변",expectedRevision:0});
  await help(owner,{op:"revise",id:task.id,note:"부족한 부분",expectedRevision:1});
  await help(colleague,{op:"answer",id:task.id,note:"합성 보완",expectedRevision:2});
  const order="select public.portal_staff_duty_day_order_v1($1,$2,$3,$4,$5) result";
  await asActor(owner,order,[project,owner,"2026-12-28",0,["5".repeat(64)]]);
  expect(await asActor(colleague,order,[project,colleague,"2026-12-28",null,null])).toMatchObject({keys:[]});
  expect(await original()).toEqual(before);
  const lib=await asActor(owner,"select public.portal_staff_workflow_material_library_v1($1,$2,$3) result",[project,owner,"ㅎㅇ"]);
  expect(lib).toMatchObject({items:[]});
},90000);
