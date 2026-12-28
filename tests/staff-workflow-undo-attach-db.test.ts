import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDotCase, dotWorkflowCommand } from "./staff-workflow-dot-plans-db.fixture";
import { setupAttachUndoDatabase } from "./staff-cooperation-db.fixture";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";

type Receipt = {id: string; revision: number; canUndoAttach?: boolean; detached?: boolean};
const workflow = (body: object, request = randomUUID()) => asActor<Receipt>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, owner, request, body]);
const duty = (fields: object = {}) => asActor<Receipt>(owner, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
  [project, owner, randomUUID(), {op:"create", title:"합성 단계 확인", assigneeId:owner, dueOn:"2026-12-24", visibility:"private", ...fields}]);
const attach = (id: string, request = randomUUID(), category = "general") =>
  workflow({op:"attach", dutyId:id, category, year:2026}, request);
const undo = (id: string, request: string, revision = 1, actor = owner, expectedActor = actor) =>
  asActor<Receipt>(actor, "select public.portal_staff_workflow_undo_attach_v1($1,$2,$3,$4,$5) result",
    [project, expectedActor, id, request, revision]);

type Snapshot = {duty: unknown; workflow: unknown; steps: unknown; events: unknown; undos: number};
const state = async (id:string) => (await db.query<Snapshot>(`select
    (select to_jsonb(t) from portal_private.staff_duty_tasks t where (project_id,id)=($1,$2)) duty,
    (select to_jsonb(c) from portal_private.staff_workflow_cases c where (project_id,id)=($1,$2)) workflow,
    (select jsonb_agg(s order by position) from portal_private.staff_workflow_steps s where (project_id,case_id)=($1,$2)) steps,
    (select jsonb_agg(e order by revision) from portal_private.staff_workflow_events e where (project_id,case_id)=($1,$2)) events,
    (select count(*)::int from portal_private.staff_workflow_attach_undos where (project_id,duty_id)=($1,$2)) undos`,
  [project,id])).rows[0];

async function empty() {
  const {id} = await duty(), request = randomUUID();
  expect(await attach(id,request)).toEqual({id,revision:1,canUndoAttach:true});
  return {id,request};
}

async function protectedCase(id:string, request:string) {
  const before = await state(id);
  await expect(undo(id,request)).rejects.toThrow("staff_workflow_undo_protected");
  expect(await state(id)).toEqual(before);
}

async function addFile(id:string, committed=true) {
  const file = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files
    (project_id,case_id,id,step_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,'prepare','material','합성.txt','text/plain',1,$4,$5,'담당자',case when $6 then now() end)`,
    [project,id,file,"a".repeat(64),owner,committed]);
  return file;
}

const oldRequest = randomUUID();
let oldId: string;
beforeAll(() => setupAttachUndoDatabase(async () => {
  oldId = (await duty()).id;
  await attach(oldId,oldRequest);
}), 90000);
afterAll(() => db.close());

it.each([null,false,true])("restores the exact original duty with expenditure %s, keeping the receipt and archived creation", async expenditure => {
  const {id} = await duty({metadata:{leadTeam:"교육팀",expenditure,budgetSource:null,paymentMethod:null,
    amount:expenditure ? 5000 : null,memo:"합성 원본 메모"}}), request = randomUUID();
  const original = await state(id);
  const opened = await attach(id,request);
  expect(opened.canUndoAttach).toBe(true);
  expect(await attach(id,request)).toEqual(opened);
  const attached = await state(id);
  const saved = await undo(id,request);
  expect(saved).toEqual({id,revision:1,detached:true});
  expect(await undo(id,request)).toEqual(saved);
  expect(await state(id)).toEqual({...original,undos:1});
  expect((await db.query(`select u.creation_event,u.original_case,u.original_steps,r.changed
    from portal_private.staff_workflow_attach_undos u join portal_private.staff_duty_requests r
    on (u.project_id,u.actor_id,u.attach_request_id)=(r.project_id,r.actor_id,r.request_id)
    where u.duty_id=$1`,[id])).rows).toEqual([{
    creation_event:(attached.events as unknown[])[0],original_case:attached.workflow,original_steps:attached.steps,changed:true,
  }]);
});

it("rejects stale attach, undo and step commands through multiple detach / reattach cycles", async () => {
  const {id,request} = await empty(), secondTab = randomUUID(), fresh = randomUUID();
  expect(await attach(id,secondTab)).toMatchObject({canUndoAttach:false});
  await expect(undo(id,secondTab)).rejects.toThrow("staff_workflow_request_conflict");
  await undo(id,request);
  for (const key of [request,secondTab]) await expect(attach(id,key)).rejects.toThrow("staff_workflow_request_conflict");
  expect(await attach(id,fresh)).toEqual({id,revision:2,canUndoAttach:true});
  const next = await state(id);
  await expect(attach(id,request)).rejects.toThrow("staff_workflow_request_conflict");
  await expect(undo(id,request)).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(undo(id,request,2)).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(workflow({op:"step",id,expectedRevision:1,stepKey:"run",status:"active",note:"",followUpOn:null}))
    .rejects.toThrow("staff_workflow_revision_conflict");
  expect(await state(id)).toEqual(next);
  await undo(id,fresh,2);
  await expect(undo(id,request)).rejects.toThrow("staff_workflow_revision_conflict");
  expect(await attach(id)).toEqual({id,revision:3,canUndoAttach:true});
});

it("requires the exact creation, current actor, active owner and current revision", async () => {
  const {id,request} = await empty(), other = await empty();
  const before = await state(id);
  for (const actor of [colleague, manager]) {
    await expect(undo(id,request,1,actor)).rejects.toThrow("staff_workflow_assignee_required");
    await expect(undo(id,request,1,actor,owner)).rejects.toThrow("staff_duty_access_required");
  }
  await expect(undo(id,other.request)).rejects.toThrow("staff_workflow_request_conflict");
  await expect(undo(id,request,0)).rejects.toThrow("staff_workflow_invalid_command");
  await expect(undo(id,request,2)).rejects.toThrow("staff_workflow_revision_conflict");
  expect(await state(id)).toEqual(before);
  await db.query("update portal_private.staff_duty_tasks set assignee_id=$1 where id=$2",[colleague,id]);
  await expect(undo(id,request)).rejects.toThrow("staff_workflow_assignee_required");
  await expect(undo(id,request,1,colleague)).rejects.toThrow("staff_workflow_request_conflict");
});

it("excludes older attachments, other categories and workflows created with a duty", async () => {
  expect((await attach(oldId,oldRequest)).canUndoAttach).toBe(false);
  await expect(undo(oldId,oldRequest)).rejects.toThrow("staff_workflow_request_conflict");
  const {id} = await duty(), request = randomUUID();
  expect((await attach(id,request,"event")).canUndoAttach).toBe(false);
  await expect(undo(id,request)).rejects.toThrow("staff_workflow_request_conflict");
  const created = await createDotCase();
  expect((await attach(created)).canUndoAttach).toBe(false);
});

it("keeps calendar reuse revisions monotonic after undo, without making a reused outline removable", async () => {
  const {id,request} = await empty(), source = await createDotCase(), reuseKey = randomUUID();
  await undo(id,request);
  const {op,task,...plan} = dotWorkflowCommand();
  const reuse = () => asActor<Receipt>(owner, "select public.portal_staff_calendar_reuse_v1($1,$2,$3,$4,$5,$6,$7,$8) result",
    [project,owner,reuseKey,source,1,id,1,plan]);
  expect(await reuse()).toEqual({id,revision:2});
  expect(await reuse()).toEqual({id,revision:2});
  await expect(undo(id,request)).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(undo(id,reuseKey,2)).rejects.toThrow("staff_workflow_request_conflict");
  expect((await state(id)).events).toMatchObject([{revision:2,request_id:reuseKey}]);
});

it("rejects a later action and never removes the edited case even with its new revision", async () => {
  const {id,request} = await empty();
  await workflow({op:"step",id,expectedRevision:1,stepKey:"run",status:"active",note:"진행 기록",followUpOn:null});
  const before = await state(id);
  expect((await attach(id,request)).canUndoAttach).toBe(false);
  for (const revision of [1,2]) await expect(undo(id,request,revision)).rejects.toThrow("staff_workflow_revision_conflict");
  expect(await state(id)).toEqual(before);
});

it.each([
  ["unversioned step note", "update portal_private.staff_workflow_steps set note='수정' where case_id=$1 and step_key='run'"],
  ["changed case", "update portal_private.staff_workflow_cases set attached_section='수정' where id=$1"],
  ["duty edit", "update portal_private.staff_duty_tasks set title='수정' where id=$1"],
  ["mismatched creation identity", "update portal_private.staff_workflow_events set request_id=gen_random_uuid() where case_id=$1"],
  ["additional revision", `insert into portal_private.staff_workflow_events
    (project_id,case_id,actor_id,actor_name,request_id,command_hash,action,revision,recorded_at)
    select project_id,case_id,actor_id,actor_name,gen_random_uuid(),command_hash,'step',2,now()
    from portal_private.staff_workflow_events where case_id=$1`],
])("protects %s even when the current workflow revision is unchanged", async (_,sql) => {
  const {id,request} = await empty();
  await db.query(sql,[id]);
  await protectedCase(id,request);
});

it.each(["prepared","committed","withdrawn"])("never removes a %s stage upload", async phase => {
  const {id,request} = await empty(), file = await addFile(id,phase!=="prepared");
  if (phase==="withdrawn") await db.query(`insert into portal_private.staff_submission_recalls
    (project_id,actor_id,request_id,kind,target_id,case_id,command_hash,withdrawn_file_ids)
    values ($1,$2,gen_random_uuid(),'stage',gen_random_uuid(),$3,'a',array[$4::uuid])`,[project,colleague,id,file]);
  await protectedCase(id,request);
  expect((await db.query("select id from portal_private.staff_workflow_files where id=$1",[file])).rows).toEqual([{id:file}]);
});

it("rolls back a step unlink on another actor's RLS-hidden private memo", async () => {
  const {id,request} = await empty();
  await db.query(`insert into portal_private.staff_stage_memos
    (project_id,id,case_id,step_key,author_id,author_name,body,revision,created_at,updated_at)
    values ($1,gen_random_uuid(),$2,'run',$3,'협조자','합성 비공개 메모',1,now(),now())`,[project,id,colleague]);
  await protectedCase(id,request);
  expect((await db.query("select step_key from portal_private.staff_stage_memos where case_id=$1",[id])).rows).toEqual([{step_key:"run"}]);
});

it.each([
  ["an open help request",`insert into portal_private.staff_workflow_stage_help
    (project_id,case_id,step_key,case_title,step_title,sender_id,sender_name,recipient_id,recipient_name,note)
    values ($1,$2,'run','합성','진행',$3,'보낸이',$4,'받는이','자료 요청')`],
  ["a pending handoff",`insert into portal_private.staff_workflow_handoffs
    (project_id,case_id,step_key,case_title,step_title,sender_id,sender_name,recipient_id,recipient_name,note)
    values ($1,$2,'run','합성','진행',$3,'보낸이',$4,'받는이','인계')`],
  ["a DOT plan",`insert into portal_private.staff_workflow_dot_plans(project_id,case_id,step_key,dot_key,assignee_id,note)
    values ($1,$2,'run','check',$4,$3::text)`],
])("blocks %s without a revision change", async (_,sql) => {
  const {id,request} = await empty();
  await db.query(sql,[project,id,owner,colleague]);
  await protectedCase(id,request);
});

it.each([
  ["an inbound DOT reference",`insert into portal_private.staff_workflow_dot_references
    (project_id,source_case_id,source_step_key,source_dot_key,target_case_id,target_step_key,created_by)
    values ($1,$3,'prepare','inspect',$2,'run',$4)`],
  ["a linked calendar recording",`insert into portal_private.staff_workflow_dot_links
    (project_id,case_id,step_key,duty_id,linked_by) values ($1,$3,'prepare',$2,$4)`],
  ["a related case",`insert into portal_private.staff_workflow_related_bands
    (project_id,source_case_id,target_case_id,created_by) values ($1,$2,$3,$4)`],
  ["a private calendar copy by another actor",`insert into portal_private.staff_calendar_copies
    (project_id,source_case_id,case_id,actor_id,request_id,command_hash,result) values ($1,$2,$3,$4,gen_random_uuid(),'a','{}')`],
])("does not cascade through %s", async (_,sql) => {
  const {id,request} = await empty(), other = await createDotCase();
  await db.query(sql,[project,id,other,colleague]);
  await protectedCase(id,request);
});

it("preserves a linked stage file and its source", async () => {
  const {id,request} = await empty(), other = await createDotCase(), file = await addFile(other);
  await db.query(`insert into portal_private.staff_workflow_stage_references
    (project_id,case_id,step_key,source_case_id,file_id,selected_by) values ($1,$2,'prepare',$3,$4,$5)`,[project,id,other,file,owner]);
  await protectedCase(id,request);
  expect((await db.query("select file_id from portal_private.staff_workflow_stage_references where case_id=$1",[id])).rows)
    .toEqual([{file_id:file}]);
});

it("only grants the guarded command, with no direct table or helper privileges", async () => {
  const {rows} = await db.query(`select role,
    has_function_privilege(role,'public.portal_staff_workflow_undo_attach_v1(uuid,uuid,uuid,uuid,integer)','execute') rpc,
    has_function_privilege(role,'portal_private.staff_workflow_undo_attach(uuid,uuid,uuid,uuid,integer)','execute') impl,
    has_function_privilege(role,'portal_private.staff_workflow_empty_attach_stamp(uuid,uuid)','execute') helper,
    has_table_privilege(role,'portal_private.staff_workflow_attach_undos','select,insert,delete,update') archive,
    has_table_privilege(role,'portal_private.staff_workflow_cases','delete') cases,
    has_table_privilege(role,'portal_private.staff_workflow_events','delete') events
    from unnest(array['authenticated','anon','service_role']) role`);
  expect(rows).toEqual(["authenticated","anon","service_role"].map(role => ({
    role,rpc:role==="authenticated",impl:role==="authenticated",helper:false,archive:false,cases:false,events:false,
  })));
});

it("does not offer undo for a published template even if all three step keys match", async () => {
  const section = "합성 절차";
  await asActor(manager,"select public.portal_staff_workflow_procedure_save_v1($1,$2,$3) result",
    [project,manager,{domainKey:"synthetic-template",section,category:"general",expectedRevision:0,
      steps:["prepare","run","evidence"].map(key => ({key,title:"합성 " + key,requirement:"required"}))}]);
  const {id} = await duty({structure:{section,workType:null,checklist:[]}}), request = randomUUID();
  expect((await attach(id,request)).canUndoAttach).toBe(false);
  await expect(undo(id,request)).rejects.toThrow("staff_workflow_request_conflict");
  expect((await state(id)).workflow).toMatchObject({mode:"template"});
});

it("retains prior original attachments, but refuses undo after a new duty file or assignment", async () => {
  const original = async (id:string) => db.query(`insert into portal_private.staff_duty_originals
    (project_id,duty_id,id,uploader,filename,mime,size_bytes,sha256,committed_at)
    values ($1,$2,gen_random_uuid(),$3,'합성.txt','text/plain',1,$4,now())`,[project,id,owner,"b".repeat(64)]);
  const {id} = await duty(), first = randomUUID(), second = randomUUID();
  await original(id);
  const before = await db.query("select * from portal_private.staff_duty_originals where duty_id=$1",[id]);
  await attach(id,first);
  await undo(id,first);
  expect((await db.query("select * from portal_private.staff_duty_originals where duty_id=$1",[id])).rows).toEqual(before.rows);
  await attach(id,second);
  await original(id);
  await expect(undo(id,second,2)).rejects.toThrow("staff_workflow_undo_protected");
  const fresh = await empty();
  await db.query(`insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name)
    values ($1,$2,$3,'협조자')`,[project,fresh.id,colleague]);
  await protectedCase(fresh.id,fresh.request);
});

it("restricts the non-login executor to archiving matching creations only", async () => {
  const {id} = await empty();
  await db.exec("set role portal_foundation_executor");
  try {
    const removed = await db.query("delete from portal_private.staff_workflow_events where case_id=$1",[id]);
    const cases = await db.query("delete from portal_private.staff_workflow_cases where id=$1",[id]);
    expect([removed.affectedRows,cases.affectedRows]).toEqual([0,0]);
    await expect(db.query("delete from portal_private.staff_workflow_attach_undos where duty_id=$1",[id]))
      .rejects.toMatchObject({code:"42501"});
  } finally {
    await db.exec("reset role");
  }
});
