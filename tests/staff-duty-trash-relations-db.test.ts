import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { WorkflowDetails } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

type Receipt = { id: string; revision: number };
type Trash = { id: string; kind: string; title: string };
type Link = { id: string; sourceCaseId: string; sourceStepKey: string; sourceDotKey: string };

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages", "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash",
  ]) await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, "utf8"));
}, 60_000);
afterAll(() => db?.close());

const workflow = (id: string, actor: string = owner) => asActor<WorkflowDetails>(actor,
  "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, actor, id]);
const writeWorkflow = (command: object, actor: string = owner) => asActor<Receipt>(actor,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), command]);
const trash = async (actor: string = owner) => (await asActor<{ items: Trash[] }>(actor,
  "select public.portal_staff_duty_trash_v1($1,$2) result", [project, actor])).items;
const restore = (id: string, actor: string = owner) => asActor<{ id: string }>(actor,
  "select public.portal_staff_duty_restore_v1($1,$2,$3) result", [project, actor, id]);
const references = async (target: string) => (await asActor<{ items: Link[] }>(owner,
  "select public.portal_staff_workflow_dot_references_v1($1,$2,$3) result", [project, owner, target])).items;
const assignment = (id: string, actor: string) => asActor<{ rows: { id: string; dotKey: string; stepKey: string; note: string }[] }>(actor,
  "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result", [project, actor, id]);

async function timeline(id: string, stepKey: string, action: string, fields: object = {}, actor: string = owner) {
  const { case: { revision } } = await workflow(id, actor);
  return writeWorkflow({ op: "editTimeline", id, stepKey, action, expectedRevision: revision, ...fields }, actor);
}

async function createTeamCase(actor: string) {
  const base = dotWorkflowCommand();
  return (await writeWorkflow({ ...base, task: { ...base.task, assigneeId: actor, visibility: "team" } }, actor)).id;
}

it("restores the same band rather than a case with the same name, and only exposes references to authorized accounts", async () => {
  const source = await createDotCase(), sameTitle = await createDotCase();
  expect((await workflow(sameTitle)).case.title).toBe((await workflow(source)).case.title);
  const link = await asActor<{ id: string }>(owner,
    "select public.portal_staff_workflow_dot_reference_save_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) result",
    [project, owner, randomUUID(), source, sourceStep, "inspect", 1, sameTitle, "evidence", 1, false, null]);
  const plan = await changeDotPlan(owner, saveDotPlan(source, { assigneeId: colleague, note: "별도 검토 자료" }));
  expect((await references(sameTitle)).map(item => item.id)).toEqual([link.id]);

  const { rows: [task] } = await db.query<{ revision: number }>(
    "select revision from portal_private.staff_duty_tasks where project_id=$1 and id=$2", [project, source]);
  const existing = (await trash()).map(item => item.id);
  await asActor(owner, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project, owner, randomUUID(),
    { op: "delete", id: source, childIndex: null, expectedRevision: task.revision, unlinkCollaboration: true }]);
  const item = (await trash()).find(value => !existing.includes(value.id))!;
  expect(item).toBeDefined();
  await expect(workflow(source)).rejects.toMatchObject({ code: "42501" });
  expect((await workflow(sameTitle)).case.id).toBe(sameTitle);
  expect(await references(sameTitle)).toEqual([]);
  await expect(assignment(plan.id, colleague)).rejects.toMatchObject({ code: "42501" });
  expect((await trash(colleague)).map(entry => entry.id)).not.toContain(item.id);
  expect((await trash(manager)).map(entry => entry.id)).not.toContain(item.id);
  await expect(restore(item.id, manager)).rejects.toMatchObject({ code: "42501" });
  await expect(restore(item.id, colleague)).rejects.toMatchObject({ code: "42501" });

  await restore(item.id);
  expect((await workflow(source)).case.id).toBe(source);
  expect(await references(sameTitle)).toMatchObject([{ id: link.id, sourceCaseId: source }]);
  expect((await assignment(plan.id, colleague)).rows).toMatchObject([{ id: plan.id, note: "별도 검토 자료" }]);
});

it("restores an individually deleted DOT and the assigned plan while preserving a later edit and a same-name sibling", async () => {
  const id = await createDotCase();
  const initial = (await workflow(id)).case.steps.find(step => step.key === sourceStep)!;
  const removed = initial.subtasks![0];
  const plan = await changeDotPlan(owner, saveDotPlan(id, { assigneeId: colleague, note: "원래 점의 요청" }));
  const existing = (await trash()).map(item => item.id);
  await timeline(id, sourceStep, "update", { title: initial.title, estimatedMinutes: null, subtasks: [] });
  const item = (await trash()).find(value => !existing.includes(value.id))!;
  expect(item).toMatchObject({ kind: "dot", title: removed.title });
  await expect(assignment(plan.id, colleague)).rejects.toMatchObject({ code: "42501" });
  const surviving = { ...removed, key: "later-same-title", important: true };
  await timeline(id, sourceStep, "update", { title: "새로 수정한 단계", estimatedMinutes: 50, subtasks: [surviving] });
  await restore(item.id);

  const step = (await workflow(id)).case.steps.find(entry => entry.key === sourceStep)!;
  expect(step.title).toBe("새로 수정한 단계");
  expect(step.estimatedMinutes).toBe(50);
  expect(step.subtasks).toEqual([
    expect.objectContaining({ key: removed.key, title: removed.title }),
    expect.objectContaining({ key: surviving.key, title: surviving.title, important: true }),
  ]);
  expect((await assignment(plan.id, colleague)).rows).toMatchObject([{ id: plan.id, dotKey: removed.key }]);
});

it("restores an optional stage and the exact DOT plan removed by cascade without replacing a later stage", async () => {
  const id = await createDotCase();
  const stage = "scope-archived", replacement = "scope-added-later", another = "scope-added-after", title = "선택 단계";
  const dot = { key: "shared-check", title: "모임 전 확인", important: false, done: false };
  await timeline(id, stage, "add", { title, estimatedMinutes: 25, subtasks: [dot] });
  const { id: plan } = await changeDotPlan(owner,
    saveDotPlan(id, { stepKey: stage, dotKey: dot.key, assigneeId: colleague, note: "원래 단계의 요청" }));
  const existing = (await trash()).map(item => item.id);
  await timeline(id, stage, "remove");
  const item = (await trash()).find(value => !existing.includes(value.id))!;
  expect(item).toMatchObject({ kind: "stage", title });
  await expect(assignment(plan, colleague)).rejects.toMatchObject({ code: "42501" });
  await timeline(id, replacement, "add", { title, estimatedMinutes: 45, subtasks: [] });
  await timeline(id, another, "add", { title: "그 다음 단계", estimatedMinutes: 55, subtasks: [] });
  await restore(item.id);

  const final = (await workflow(id)).case.steps;
  expect(final.slice(-3)).toMatchObject([
    { key: stage, title, estimatedMinutes: 25, subtasks: [{ key: dot.key }] },
    { key: replacement, title, estimatedMinutes: 45 },
    { key: another, title: "그 다음 단계", estimatedMinutes: 55 },
  ]);
  expect((await assignment(plan, colleague)).rows).toMatchObject([{ id: plan, stepKey: stage, dotKey: dot.key }]);
});

it("restores a cross-case DOT reference when two different owners restore an end each", async () => {
  const source = await createTeamCase(owner), target = await createTeamCase(colleague);
  const destination = "ref-destination";
  const { revision } = await timeline(target, destination, "add", { title: "새 참조 단계", estimatedMinutes: null, subtasks: [] }, colleague);
  const link = await asActor<{ id: string }>(colleague,
    "select public.portal_staff_workflow_dot_reference_save_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) result",
    [project, colleague, randomUUID(), source, sourceStep, "inspect", 1, target, destination, revision, false, null]);
  const existingSource = (await trash()).map(item => item.id);
  const existingTarget = (await trash(colleague)).map(item => item.id);
  await timeline(source, sourceStep, "update", { title: "기존 준비", estimatedMinutes: null, subtasks: [] });
  await timeline(target, destination, "remove", {}, colleague);
  const sourceTrash = (await trash()).find(item => !existingSource.includes(item.id))!;
  const targetTrash = (await trash(colleague)).find(item => !existingTarget.includes(item.id))!;

  await restore(sourceTrash.id);
  expect(await references(target)).toEqual([]);
  await db.query("update portal_private.staff_duty_trash set deleted_at=clock_timestamp()-interval '72 hours' where (project_id,id)=($1,$2)",
    [project, sourceTrash.id]);
  await db.exec("select portal_private.staff_duty_trash_purge()");
  expect((await db.query("select id from portal_private.staff_duty_trash where (project_id,id)=($1,$2)",
    [project, sourceTrash.id])).rows).toEqual([]);
  await restore(targetTrash.id, colleague);
  expect(await references(target)).toMatchObject([{ id: link.id, sourceCaseId: source, sourceDotKey: "inspect" }]);
});

it("keeps DOTs linked to originals protected and hides their files while the entire band is in the trash", async () => {
  const id = await createDotCase(), originalId = randomUUID(), path = [project, id, originalId].join("/");
  const initial = (await workflow(id)).case.steps.find(step => step.key === sourceStep)!;
  await db.query(`insert into portal_private.staff_workflow_files
    (project_id,case_id,id,step_key,dot_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,'inspect','material','합성 원본.txt','text/plain',3,$5,$6,'합성',clock_timestamp())`,
    [project, id, originalId, sourceStep, "a".repeat(64), owner]);
  await db.query("insert into storage.objects values('hwasun-staff-workflow',$1,$2,$3)",
    [path, owner, { size: 3, mimetype: "text/plain" }]);
  await asActor(owner, "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set','selected',$5,0) result",
    [project, owner, id, originalId, [colleague]]);
  const plan = await changeDotPlan(owner, saveDotPlan(id, { assigneeId: colleague, note: "검토 요청", sharedFileIds: [originalId] }));
  const fileCount = (actor: string) => asActor<number>(actor,
    "select count(*)::int result from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1", [path]);
  const existing = await trash();
  expect(await fileCount(colleague)).toBe(1);
  expect(await fileCount(dotHelperC)).toBe(0);
  await expect(timeline(id, sourceStep, "update", { title: initial.title, estimatedMinutes: null, subtasks: [] }))
    .rejects.toMatchObject({ code: "22023" });
  expect(await trash()).toEqual(existing);
  await asActor(owner, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), { op: "delete", id, childIndex: null, expectedRevision: 1, unlinkCollaboration: true }]);
  const existingIds = existing.map(item => item.id);
  const moved = (await trash()).find(item => !existingIds.includes(item.id))!;
  expect(await fileCount(colleague)).toBe(0);
  await expect(assignment(plan.id, colleague)).rejects.toMatchObject({ code: "42501" });
  await restore(moved.id);
  expect(await fileCount(colleague)).toBe(1);
  expect(await fileCount(dotHelperC)).toBe(0);
  expect((await assignment(plan.id, colleague)).rows).toMatchObject([{ id: plan.id, sharedFiles: [{ id: originalId }] }]);
});
