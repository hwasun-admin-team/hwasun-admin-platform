import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { dotWorkflowCommand, nextStep, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261224012149_staff_pending_materials",
  ]) await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8").replace(/\r\n/g, "\n"));
}, 90_000);
afterAll(() => db.close());

const required = "[자료 등록 필요] 검토표";
type Pending = { caseId:string; dotKey:string; stepKey:string; done:boolean; hint:string; dueOn:string|null };
async function pending(id:string, actor=owner, expected=actor, scope=project) {
  const rows = await asActor<{items:Pending[]}>(actor,
    "select public.portal_staff_pending_materials_v1($1,$2) result",[scope,expected]);
  return rows.items.filter(r=>r.caseId===id);
}
async function create(hint=required) {
  const base=dotWorkflowCommand();
  const command={...base, steps:base.steps.map((s,i)=>i ? s : {...s, subtasks:[
    {key:"inspect",title:"원본 확인",important:false,done:false,evidenceHint:hint},
    {key:"regular",title:"일반",important:false,done:false,evidenceHint:"안내만"},
    {key:"blank",title:"미지정",important:false,done:false},
  ]})};
  return (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),command])).id;
}
async function close(id:string) {
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종료' where id=$1",[id]);
  await db.query("update portal_private.staff_duty_tasks set completed_at=now(),completed_by=assignee_id,completed_by_name=assignee_name where id=$1",[id]);
}
const prepare=(id:string,file:string,actor=owner,dot:string|null="inspect",step=sourceStep)=>
  asActor<{path:string;file:{id:string}|null}>(actor,
    "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,$6,'자료.txt','text/plain',3,$7) result",
    [project,actor,id,file,step,dot,"b".repeat(64)]);
const store=(path:string,actor=owner)=>asActor(actor,
  "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
  [path,actor,{ size:3,mimetype:"text/plain" }]);
const commit=(id:string,file:string,actor=owner)=>asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,actor,id,file]);

it("lists only explicit requirements in my project, without granting manager or participant read-through",async()=>{
  const id=await create();
  expect(await pending(id)).toEqual([{caseId:id,caseTitle:"점 일정 테스트",stepKey:sourceStep,stepTitle:dotWorkflowCommand().steps[0].title,
    dotTitle:"원본 확인",dotKey:"inspect",hint:"검토표",dueOn:"2026-12-28",done:false}]);
  expect(await pending(id,colleague)).toEqual([]);
  expect(await pending(id,manager)).toEqual([]);
  await expect(pending(id,colleague,owner)).rejects.toMatchObject({code:"42501"});
  await expect(pending(id,owner,owner,randomUUID())).rejects.toMatchObject({code:"42501"});
  expect(await pending(await create("통상 자료 안내 [자료 등록 필요]"))).toEqual([]);
  const noHint=await create("[자료 등록 필요]");
  expect(await pending(noHint)).toMatchObject([{hint:""}]);
  await db.query("update portal_private.staff_workflow_steps set status='skipped' where case_id=$1 and step_key=$2",[noHint,sourceStep]);
  expect(await pending(noHint)).toEqual([]);
});

it("uses the nearest open DOT date, keeps one row across occurrences and counts completed work",async()=>{
  const id=await create();
  for (const day of ["2026-12-17","2026-12-19","2026-12-21"]) {
    await db.query(`insert into portal_private.staff_workflow_dot_plans
      (project_id,case_id,step_key,dot_key,start_on,due_on,occurrence_on,occurrence_done)
      values ($1,$2,$3,'inspect',$4,$4,$4,$5)`,[project,id,sourceStep,day,day==="2026-12-17"]);
  }
  expect(await pending(id)).toMatchObject([{dueOn:"2026-12-19",done:false}]);
  await db.query("update portal_private.staff_workflow_steps set status='done' where case_id=$1 and step_key=$2",[id,sourceStep]);
  expect(await pending(id)).toMatchObject([{done:true}]);
  const single=await create();
  await asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"setDotDone",id:single,stepKey:sourceStep,dotKey:"inspect",expectedRevision:1,done:true}]);
  expect(await pending(single)).toMatchObject([{done:true}]);
});

it("a reference, a different step or a pending upload cannot satisfy a direct original",async()=>{
  const id=await create(),source=await create(),original=randomUUID(),other=randomUUID();
  await store((await prepare(source,original)).path); await commit(source,original);
  await asActor(owner,"select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,owner,id,sourceStep,"inspect",source,original]);
  await store((await prepare(id,other,owner,"inspect",nextStep)).path); await commit(id,other);
  await prepare(id,randomUUID());
  expect(await pending(id)).toHaveLength(1);
  expect(await pending(source)).toHaveLength(0);
});

it("preserves closure and revision, checks storage ownership, denies other uploads and races on a closed case",async()=>{
  const id=await create();
  await close(id);
  expect(await pending(id)).toMatchObject([{done:true}]);
  await expect(prepare(id,randomUUID(),manager)).rejects.toThrow();
  await expect(prepare(id,randomUUID(),colleague)).rejects.toThrow();
  await expect(prepare(id,randomUUID(),owner,"regular")).rejects.toThrow();
  await expect(prepare(id,randomUUID(),owner,null)).rejects.toThrow();
  const file=randomUUID(),second=randomUUID();
  const {path}=await prepare(id,file);
  await expect(store(path,colleague)).rejects.toThrow();
  await expect(commit(id,file)).rejects.toMatchObject({code:"55000"});
  await store(path);
  await store((await prepare(id,second)).path);
  await expect(commit(id,file,colleague)).rejects.toThrow();
  expect(await pending(id)).toHaveLength(1);
  expect((await commit(id,file)).id).toBe(file);
  expect((await prepare(id,file)).file?.id).toBe(file);
  expect((await commit(id,file)).id).toBe(file);
  expect(await pending(id)).toEqual([]);
  await expect(commit(id,second)).rejects.toThrow();
  await expect(prepare(id,randomUUID())).rejects.toThrow();
  expect((await db.query("select status,revision,outcome from portal_private.staff_workflow_cases where id=$1",[id])).rows)
    .toEqual([{status:"closed",revision:1,outcome:"종료"}]);
});
