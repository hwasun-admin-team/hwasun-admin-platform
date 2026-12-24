import { randomUUID } from "node:crypto";
import { seriesDotKey } from "../src/workflow-dot-series";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotWorkflowCommand, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

type Original = { sourceCaseId: string; fileId: string };
type Attachment = { id: string; originalCaseId?: string; originalFileId?: string; dotKey: string; visibilityMode: string };
const oldDot = { key: "inspect", title: "점검", important: false, done: false, recurrence: "repeat" };
const newDot = { key: "new-dot", title: "다음 점검", important: false, done: false };
function edit(id: string, files: Original[] = []) {
  return { op: "editTimeline", action: "update", id, stepKey: sourceStep, expectedRevision: 1,
    title: "검토", estimatedMinutes: null, subtasks: [oldDot, newDot], reuseMaterials: { dotKey: newDot.key, files } };
}
function reuse(command: unknown, request = randomUUID(), actor = owner) {
  return asActor<{id: string; revision: number}>(actor, "select public.portal_staff_workflow_reuse_dot_v1($1,$2,$3,$4) result",
    [project, actor, request, command]);
}
function attachments(actor: string, id: string) {
  return asActor<Attachment[]>(actor, "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", [project, actor, id]);
}
async function deposit(sourceCaseId: string, actor = owner): Promise<Original> {
  const fileId = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files
    (project_id,case_id,id,step_key,dot_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,'inspect','material','점검.txt','text/plain',1,$5,$6,'담당자',now())`,
    [project, sourceCaseId, fileId, sourceStep, "a".repeat(64), actor]);
  return {sourceCaseId, fileId};
}
async function addReader(id: string, reader: string) {
  await db.query("insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name) values($1,$2,$3,'참여자')",
    [project, id, reader]);
}

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const name of ["20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall", "20261208040000_staff_workflow_reuse_dot"]) {
    await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
  }
}, 90000);
afterAll(() => db.close());

it("accepts the series occurrence key with an independent new DOT and one selected original", async () => {
  const source = await createDotCase(), target = await createDotCase(), file = await deposit(source);
  const key = await seriesDotKey(source, sourceStep, oldDot.key);
  const command = edit(target, [file]);
  const copy = { ...newDot, key, title: "다음 달 " + newDot.title };
  await reuse({...command, subtasks:[oldDot, copy], reuseMaterials:{dotKey:key, files:[file]}});
  expect(await attachments(owner, target)).toMatchObject([{dotKey:key, originalCaseId:source, originalFileId:file.fileId}]);
});

it("links only the selected original, preserves file visibility and honors the original receipt after unlink", async () => {
  const source = await createDotCase(), target = await createDotCase(), selected = await deposit(source);
  await deposit(source);
  await addReader(source, colleague);
  await addReader(target, colleague);
  const command = edit(target,[selected]), request = randomUUID();
  const saved = await reuse(command, request);
  expect(saved).toEqual({id: target, revision: 2});
  expect(await reuse(command, request)).toEqual(saved);
  const attached = await attachments(owner,target);
  expect(attached).toMatchObject([{originalCaseId: source, originalFileId: selected.fileId, dotKey: newDot.key, visibilityMode: "private"}]);
  expect(await attachments(colleague,target)).toEqual([]);
  expect(await attachments(owner,source)).toHaveLength(2);
  await expect(reuse(edit(target,[]), request)).rejects.toThrow("staff_workflow_request_conflict");
  const {reuseMaterials, ...plainEdit} = command;
  await expect(asActor(owner, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project,owner,request,plainEdit]))
    .rejects.toThrow("staff_workflow_request_conflict");
  expect(await asActor(owner,"select public.portal_staff_workflow_unlink_material_v1($1,$2,$3,$4) result",
    [project,owner,target,attached[0].id])).toBe(true);
  expect(await reuse(command, request)).toEqual(saved);
  expect(await attachments(owner,target)).toEqual([]);
});

it("rolls back both the DOT and a valid first link when a second original is private to a different owner", async () => {
  const source = await createDotCase(), target = await createDotCase(), allowed = await deposit(source);
  const create = dotWorkflowCommand();
  create.task.assigneeId = colleague;
  const {id} = await asActor<{id:string}>(colleague, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),create]);
  await addReader(id,owner);
  const hidden = await deposit(id,colleague);
  expect(await attachments(owner,id)).toEqual([]);
  const request = randomUUID();
  await expect(reuse(edit(target,[allowed,hidden]),request)).rejects.toMatchObject({code:"42501"});
  expect(await attachments(owner,target)).toEqual([]);
  // The same revision and request can now commit. No partial event or DOT survived.
  expect(await reuse(edit(target,[allowed]),request)).toEqual({id:target,revision:2});
});

it("checks the actual new DOT, actor, revision, file identities and batch size even when saving without files", async () => {
  const target = await createDotCase(), source = await createDotCase(), file = await deposit(source);
  const command = edit(target);
  for (const selection of [null, {dotKey:oldDot.key,files:[]}, {dotKey:"absent",files:[]}, {dotKey:newDot.key,files:[file,file]},
    {dotKey:newDot.key,files:[{fileId:file.fileId}]}, {dotKey:newDot.key,files:[{...file, visibility:"project"}]},
    {dotKey:newDot.key,files:Array.from({length:51},() => ({sourceCaseId:source,fileId:randomUUID()}))}]) {
    await expect(reuse({...command,reuseMaterials:selection})).rejects.toMatchObject({code:"22023"});
  }
  await expect(reuse({...command,action:"add"})).rejects.toMatchObject({code:"22023"});
  await expect(reuse({...command,subtasks:[oldDot,{...newDot,done:true}]})).rejects.toThrow("staff_workflow_invalid_dot");
  await expect(reuse({...command,expectedRevision:2})).rejects.toThrow("staff_workflow_revision_conflict");
  await addReader(target,colleague);
  await expect(reuse(command,randomUUID(),colleague)).rejects.toMatchObject({code:"42501"});
  expect(await reuse(command)).toEqual({id:target,revision:2});
  expect(await attachments(owner,target)).toEqual([]);
});
