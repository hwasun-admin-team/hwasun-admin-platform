import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const name of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261214034413_staff_workflow_stage_references",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
}, 90000);
afterAll(() => db.close());

const rpc = "select public.portal_staff_workflow_stage_references_v1($1,$2,$3,$4,$5) result";
const provider = (actor: string, source: string, fileId: string) =>
  asActor<{provider: {id:string; name:string} | null}>(actor, rpc, [project, actor, source, null, {op:"provider", fileId}]);
const list = { op: "list" };
type Placement = { stepKey: string; sourceTitle: string; file: { id: string; caseId: string } };
function refs(actor: string, target: string, command: Record<string,unknown> = list, request: string | null = command.op === "list" ? null : randomUUID()) {
  return asActor<{items: Placement[]; canEdit: boolean}>(actor, rpc, [project, actor, target, request, command]);
}
const help = (actor: string, cmd: Record<string,unknown>) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), cmd]);
const read = (actor: string, path: string) => asActor<boolean>(actor,
  "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result", [path]);
async function sharedCase() {
  const cmd = dotWorkflowCommand();
  const {id} = await asActor<{id:string}>(owner, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), {...cmd, task:{...cmd.task, coAssigneeIds:[dotHelperC]}}]);
  return id;
}
async function original(sourceCaseId: string) {
  const {id} = await help(owner, {op:"request", caseId:sourceCaseId, stepKey:sourceStep, dotKey:"inspect", recipientId:colleague, note:"합성 요청"});
  const fileId = randomUUID();
  const {path} = await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'sample.txt','text/plain',3,$7) result",
    [project, colleague, sourceCaseId, id, fileId, sourceStep, "b".repeat(64)]);
  await asActor(colleague,
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path, colleague, {size:3, mimetype:"text/plain"}]);
  await asActor(colleague, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [project, colleague, sourceCaseId, fileId]);
  return {id, path, file:{sourceCaseId, fileId, stepKey:"evidence"}, answer:() => help(colleague,{op:"answer", id, note:"합성 제출"})};
}

it("limits the public entry point to authenticated users and keeps the placement table private", async () => {
  const signature = "public.portal_staff_workflow_stage_references_v1(uuid,uuid,uuid,uuid,jsonb)";
  for (const role of ["anon", "service_role", "authenticated"]) {
    const result = await db.query(
      "select has_function_privilege($1::name,$2,'execute') rpc, " +
        "has_table_privilege($1::name,'portal_private.staff_workflow_stage_references','select,insert,update,delete') raw",
      [role, signature]);
    expect(result.rows).toEqual([{rpc:role === "authenticated", raw:false}]);
  }
});

it("links a delivered answer to a stage with no DOT and never recreates an unlinked placement on replay", async () => {
  const source = await createDotCase(), target = await createDotCase();
  const {id, file, path, answer} = await original(source);
  const link = {op:"link", files:[file]}, token = randomUUID();
  for (const who of [owner, manager]) await expect(refs(who, target, link)).rejects.toMatchObject({code:"42501"});
  expect(await provider(owner, source, file.fileId)).toEqual({provider:null});
  await answer();
  await help(owner, {op:"resolve", id});
  expect(await provider(owner, source, file.fileId)).toEqual({provider:{id:colleague, name:"열람자"}});
  expect(await provider(manager, source, file.fileId)).toEqual({provider:null});
  const linked = await refs(owner, target, {op:"link", files:[file, file]}, token);
  expect(linked).toMatchObject({canEdit:true, items:[{
    stepKey:file.stepKey, sourceTitle:dotWorkflowCommand().task.title,
    file:{caseId:source, id:file.fileId, stepKey:sourceStep, name:"sample.txt"},
  }]});
  expect(await refs(owner, target, link, token)).toEqual(linked);
  expect(await refs(owner, target, link)).toEqual(linked);
  expect(await refs(owner, target)).toEqual(linked);
  await expect(refs(owner, target, {...link, op:"unlink"}, token)).rejects.toMatchObject({code:"40001"});
  const multi = await refs(owner, target, {op:"link", files:[file, {...file, stepKey:nextStep}]});
  expect(multi.items.map(i => i.stepKey)).toEqual([nextStep, file.stepKey]);
  const unlinkToken = randomUUID(), unlink = {...link, op:"unlink"};
  const removed = await refs(owner, target, unlink, unlinkToken);
  expect(removed.items.map(i => i.stepKey)).toEqual([nextStep]);
  expect(await refs(owner, target, link, token)).toEqual(removed);
  expect(await refs(owner, target, link)).toEqual(multi);
  expect(await refs(owner, target, unlink, unlinkToken)).toEqual(multi);
  expect(await read(owner, path)).toBe(true);
  const listed = await asActor<{id:string}[]>(owner, "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",
    [project, owner, source]);
  expect(listed.map(f => f.id)).toContain(file.fileId);
  expect((await refs(owner, source, link)).items[0].file.id).toBe(file.fileId);
});

it("checks both tasks and original RLS on every read and retry, including after recall", async () => {
  const source = await sharedCase(), target = await sharedCase();
  const {id, file, path, answer} = await original(source);
  await answer();
  const link = {op:"link", files:[file]}, token = randomUUID();
  expect((await refs(owner, target, link, token)).items).toHaveLength(1);
  expect(await refs(dotHelperC, target)).toEqual({canEdit:false, items:[]});
  expect(await read(dotHelperC, path)).toBe(false);
  await expect(refs(dotHelperC, target, link)).rejects.toMatchObject({code:"42501"});
  await expect(refs(colleague, target)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(dotHelperC, rpc, [project, owner, target, null, list])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner, rpc, [randomUUID(), owner, target, null, list])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner, "select file_id result from portal_private.staff_workflow_stage_references", [])).rejects.toMatchObject({code:"42501"});
  expect((await refs(manager, target)).items).toHaveLength(1);
  await asActor(colleague, "select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project, colleague, randomUUID(), {kind:"stage", targetId:id, fileId:null, expectedFiles:[file.fileId], expectedRevision:1}]);
  for (const actor of [owner, manager]) {
    expect((await refs(actor, target)).items).toEqual([]);
    expect(await read(actor, path)).toBe(false);
    expect(await provider(actor, source, file.fileId)).toEqual({provider:null});
  }
  await expect(refs(owner, target, link, token)).rejects.toMatchObject({code:"42501"});
});

it("validates the whole command before writing and detaches only the placement when its stage is removed", async () => {
  const source = await createDotCase(), target = await createDotCase();
  const {file, path, answer} = await original(source);
  await answer();
  const link = {op:"link", files:[file]};
  for (const command of [{op:"delete"}, {op:"list", files:[]}, {op:"provider", fileId:file.fileId, actor:manager}]) {
    await expect(refs(owner, target, command, null)).rejects.toMatchObject({code:"22023"});
  }
  for (const files of [[], [null], [{...file, title:"forged"}], [{...file, fileId:"?"}], Array(101).fill(file)]) {
    await expect(refs(owner, target, {op:"link", files})).rejects.toMatchObject({code:"22023"});
  }
  await expect(refs(owner, target, link, null)).rejects.toMatchObject({code:"22023"});
  await expect(refs(owner, target, {op:"link", files:[file, {...file, stepKey:"missing"}]}))
    .rejects.toMatchObject({message:"staff_workflow_invalid_step"});
  await expect(refs(owner, target, {op:"link", files:[file, {...file, sourceCaseId:target}]})).rejects.toMatchObject({code:"42501"});
  expect((await refs(owner, target)).items).toEqual([]);
  const edit = (fields: object) => asActor(owner, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), {op:"editTimeline", id:target, stepKey:"extra", ...fields}]);
  await edit({action:"add", expectedRevision:1, title:"임시 단계", estimatedMinutes:null, subtasks:[]});
  const optional = {op:"link", files:[{...file, stepKey:"extra"}]}, token = randomUUID();
  expect((await refs(manager, target, optional, token)).items).toHaveLength(1);
  await edit({action:"remove", expectedRevision:2});
  await expect(refs(manager, target, optional, token)).rejects.toMatchObject({message:"staff_workflow_invalid_step"});
  expect((await refs(owner, target)).items).toEqual([]);
  expect(await read(owner, path)).toBe(true);
  await db.query("update portal_private.staff_workflow_cases set status='closed', outcome='완료' where id=$1", [target]);
  expect((await refs(owner, target)).canEdit).toBe(false);
  await expect(refs(owner, target, link)).rejects.toMatchObject({message:"staff_workflow_case_closed"});
});

it("does not publish an original or its task title when a file grant or source task membership changes", async () => {
  const source = await sharedCase(), target = await sharedCase(), fileId = randomUUID();
  const {path} = await asActor<{path:string}>(owner,
    "select public.portal_staff_workflow_file_prepare_v1($1,$2,$3,$4,'material',$5,'sample.txt','text/plain',3,$6) result",
    [project, owner, source, fileId, sourceStep, "c".repeat(64)]);
  const link = {op:"link", files:[{sourceCaseId:source, fileId, stepKey:nextStep}]};
  await expect(refs(owner, target, link)).rejects.toMatchObject({code:"42501"});
  await asActor(owner,
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path, owner, {size:3, mimetype:"text/plain"}]);
  await asActor(owner, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [project, owner, source, fileId]);
  expect((await refs(owner, target, link)).items).toHaveLength(1);
  expect(await refs(dotHelperC, target)).toEqual({canEdit:false, items:[]});
  expect(await read(dotHelperC, path)).toBe(false);
  const access = (visibility: string, revision: number) => asActor(owner,
    "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set',$5,$6,$7) result",
    [project, owner, source, fileId, visibility, visibility === "selected" ? [dotHelperC] : [], revision]);
  await access("selected", 0);
  expect((await refs(dotHelperC, target)).items[0].file.id).toBe(fileId);
  expect(await read(dotHelperC, path)).toBe(true);
  expect(await provider(dotHelperC, source, fileId)).toEqual({provider:null});
  await asActor(owner, "select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), {op:"send", caseId:source, stepKey:sourceStep, recipientId:dotHelperC, note:"인계", fileIds:[fileId]}]);
  expect(await provider(dotHelperC, source, fileId)).toEqual({provider:{id:owner, name:"담당자"}});
  expect(await provider(owner, source, fileId)).toEqual({provider:null});
  await access("private", 1);
  expect(await provider(dotHelperC, source, fileId)).toEqual({provider:null});
  expect(await refs(dotHelperC, target)).toEqual({canEdit:false, items:[]});
  expect(await read(dotHelperC, path)).toBe(false);
  await access("selected", 2);
  await db.query("delete from portal_private.staff_duty_coassignees where project_id=$1 and duty_id=$2 and user_id=$3",
    [project, source, dotHelperC]);
  expect(await refs(dotHelperC, target)).toEqual({canEdit:false, items:[]});
  await expect(provider(dotHelperC, source, fileId)).rejects.toMatchObject({code:"42501"});
  expect((await refs(owner, target)).items).toHaveLength(1);
});

it("confirms a DOT provider from the exact assignment, refuses suspended or replacement staff and never trusts a forwarded reply", async () => {
  const source = await sharedCase(), target = await createDotCase(), fileId = randomUUID();
  const cmd = saveDotPlan(source, {assigneeId:colleague, note:"합성 검토"});
  const {id} = await changeDotPlan(owner, cmd);
  const {path} = await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','sample.txt','text/plain',3,$7) result",
    [project, colleague, source, id, fileId, sourceStep, "d".repeat(64)]);
  await asActor(colleague,
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path, colleague, {size:3, mimetype:"text/plain"}]);
  expect(await provider(owner, source, fileId)).toEqual({provider:null});
  await asActor(colleague, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [project, colleague, source, fileId]);
  expect(await provider(owner, source, fileId)).toEqual({provider:{id:colleague, name:"열람자"}});
  expect(await provider(manager, source, fileId)).toEqual({provider:null});
  expect(await provider(owner, target, fileId)).toEqual({provider:null});
  await expect(provider(owner, source, "bad")).rejects.toMatchObject({code:"22023"});
  const link = {op:"link", files:[{sourceCaseId:source, fileId, stepKey:nextStep}]};
  expect((await refs(owner, target, link)).items[0].file.id).toBe(fileId);
  await db.query("update public.portal_access_accounts set status='suspended' where project_id=$1 and user_id=$2", [project, colleague]);
  try {
    expect(await provider(owner, source, fileId)).toEqual({provider:null});
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2", [project, colleague]);
  }
  await changeDotPlan(owner, {...cmd, expectedRevision:1, assigneeId:dotHelperC});
  expect(await provider(owner, source, fileId)).toEqual({provider:null});
  expect(await provider(dotHelperC, source, fileId)).toEqual({provider:null});
  expect(await read(dotHelperC, path)).toBe(false);
  expect((await refs(owner, target)).items[0].file.id).toBe(fileId);

  const forwarded = await original(source);
  await forwarded.answer();
  await asActor(owner, "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set','selected',$5,0) result",
    [project, owner, source, forwarded.file.fileId, [dotHelperC]]);
  await asActor(owner, "select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), {op:"send", caseId:source, stepKey:sourceStep, recipientId:dotHelperC,
      note:"협조 원본 인계", fileIds:[forwarded.file.fileId]}]);
  expect(await read(dotHelperC, forwarded.path)).toBe(true);
  expect(await provider(dotHelperC, source, forwarded.file.fileId)).toEqual({provider:null});
});
