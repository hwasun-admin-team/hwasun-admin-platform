import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261215042152_staff_workflow_dot_file_rename",
  ]) await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8"));
}, 90_000);
afterAll(() => db.close());

const digest = "b".repeat(64);
const filename = "합성 점검표.txt";
const renamed = "최종 점검표 (수정).txt";
type FileRow = { id: string; name: string; canRename?: boolean };
const list = (actor: string, caseId: string) => asActor<FileRow[]>(actor,
  "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", [project, actor, caseId]);
const rename = (actor: string, caseId: string, fileId: string, name = renamed,
  options: { expectedName?: string; step?: string; dot?: string; expectedActor?: string } = {}) => asActor<boolean>(actor,
  "select public.portal_staff_workflow_dot_file_rename_v1($1,$2,$3,$4,$5,$6,$7,$8) result",
  [project, options.expectedActor ?? actor, caseId, fileId, options.step ?? sourceStep, options.dot ?? "inspect",
    options.expectedName ?? filename, name]);

async function upload(caseId: string, options: { stageOnly?: boolean; responsePlan?: string; responseHelp?: string; pending?: boolean } = {}) {
  const actor = options.responsePlan || options.responseHelp ? colleague : owner;
  const id = randomUUID();
  let receipt: { path: string };
  if (options.responsePlan) {
    receipt = await asActor(actor,
      "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,$7,$8,'text/plain',3,$9) result",
      [project, actor, caseId, options.responsePlan, id, sourceStep, "inspect", filename, digest]);
  } else if (options.responseHelp) {
    receipt = await asActor(actor,
      "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,$7,'text/plain',3,$8) result",
      [project, actor, caseId, options.responseHelp, id, sourceStep, filename, digest]);
  } else {
    receipt = await asActor(actor,
      "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,$6,$7,'text/plain',3,$8) result",
      [project, actor, caseId, id, sourceStep, options.stageOnly ? null : "inspect", filename, digest]);
  }
  if (!options.pending) {
    await asActor(actor, `insert into storage.objects(bucket_id,name,owner_id,metadata)
      values('hwasun-staff-workflow',$1,$2,$3) returning name result`,
      [receipt.path, actor, { size: 3, mimetype: "text/plain" }]);
    await asActor(actor, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [project, actor, caseId, id]);
  }
  return { id, path: receipt.path };
}

it("renames the direct DOT material once, keeping its storage path, identity, links and metadata", async () => {
  const source = await createDotCase(), target = await createDotCase();
  const { id, path } = await upload(source);
  const [original] = await list(owner, source);
  expect(original).toMatchObject({ id, name: filename, stepKey: sourceStep, dotKey: "inspect", sha256: digest, canRename: true });
  expect(await list(manager, source)).toMatchObject([{ id, canRename: true }]);
  const alias = await asActor<FileRow>(owner,
    "select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project, owner, target, nextStep, "inspect", source, id]);
  const [linked] = await list(owner, target);
  expect(linked).toMatchObject({ id: alias.id, name: filename, originalFileId: id, originalCaseId: source });
  expect(linked.canRename).not.toBe(true);
  await expect(rename(owner, target, linked.id, renamed, { step: nextStep })).rejects.toMatchObject({ code: "42501" });
  expect(await rename(owner, source, id)).toBe(true);
  expect(await rename(owner, source, id)).toBe(true);
  expect(await list(owner, source)).toEqual([{ ...original, name: renamed }]);
  expect(await list(owner, target)).toEqual([{ ...linked, name: renamed }]);
  expect(await asActor(owner, `select name result from storage.objects
    where bucket_id='hwasun-staff-workflow' and name=$1`, [path])).toBe(path);
  const file = await db.query("select object_path, sha256, size_bytes, filename from portal_private.staff_workflow_files where id=$1", [id]);
  expect(file.rows).toEqual([{ object_path: path, sha256: digest, size_bytes: 3, filename: renamed }]);
  await expect(rename(manager, source, id, "다른 수정.txt")).rejects.toMatchObject({ code: "40001" });
  expect(await rename(manager, source, id, "관리자 검토.txt", { expectedName: renamed })).toBe(true);
  await expect(rename(owner, source, id)).rejects.toMatchObject({ code: "40001" });
  expect(await list(owner, target)).toMatchObject([{ id: linked.id, name: "관리자 검토.txt" }]);
});

it("checks actor, duty, step and DOT even when two steps share the same DOT key", async () => {
  const source = await createDotCase(), other = await createDotCase();
  const { id } = await upload(source);
  await expect(rename(owner, other, id)).rejects.toMatchObject({ code: "42501" });
  await expect(rename(owner, source, id, renamed, { step: nextStep })).rejects.toMatchObject({ code: "42501" });
  await expect(rename(owner, source, id, renamed, { dot: "unknown" })).rejects.toMatchObject({ code: "42501" });
  await expect(rename(colleague, source, id, renamed, { expectedActor: owner })).rejects.toMatchObject({ code: "42501" });
  await db.query(`insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name)
    values($1,$2,$3,'합성 협조자')`, [project, source, colleague]);
  expect(await list(colleague, source)).toEqual([]);
  await asActor(owner, "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set','selected',$5,0) result",
    [project, owner, source, id, [colleague]]);
  const [readOnly] = await list(colleague, source);
  expect(readOnly).toMatchObject({ id, name: filename });
  expect(readOnly.canRename).not.toBe(true);
  await expect(rename(colleague, source, id)).rejects.toMatchObject({ code: "42501" });
  expect(await list(owner, source)).toMatchObject([{ id, name: filename }]);
});

it("denies a new assignee management of another person's private original", async () => {
  const source = await createDotCase();
  const { id } = await upload(source);
  await db.query("update portal_private.staff_duty_tasks set assignee_id=$1 where project_id=$2 and id=$3", [colleague, project, source]);
  expect(await list(colleague, source)).toEqual([]);
  await expect(rename(colleague, source, id)).rejects.toMatchObject({ code: "42501" });
  await expect(rename(owner, source, id)).rejects.toMatchObject({ code: "42501" });
  expect(await list(manager, source)).toMatchObject([{ id, name: filename, canRename: true }]);
});

it("rejects empty names, paths and extension changes without altering the original", async () => {
  const source = await createDotCase();
  const { id } = await upload(source);
  for (const invalid of ["", "   ", ".txt", "새 이름", "종류 변경.pdf", "자료/이름.txt", "자료\\이름.txt", "새\n이름.txt", "가".repeat(197) + ".txt"]) {
    await expect(rename(owner, source, id, invalid), invalid).rejects.toMatchObject({ code: "22023" });
  }
  expect(await list(owner, source)).toMatchObject([{ id, name: filename }]);
});

it("keeps a closed case readable without allowing changes to its original", async () => {
  const source = await createDotCase();
  const { id } = await upload(source);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='확인 완료' where project_id=$1 and id=$2",
    [project, source]);
  for (const actor of [owner, manager]) {
    expect(await list(actor, source)).toMatchObject([{ id, name: filename, canRename: false }]);
    await expect(rename(actor, source, id)).rejects.toThrow("staff_workflow_case_closed");
  }
});

it("excludes stage-only material, pending uploads, DOT assignments and help response originals", async () => {
  const source = await createDotCase();
  const stage = await upload(source, { stageOnly: true });
  const pending = await upload(source, { pending: true });
  const plan = await changeDotPlan(owner, saveDotPlan(source, { assigneeId: colleague, note: "합성 요청" }));
  const response = await upload(source, { responsePlan: plan.id });
  const help = (actor: string, command: object) => asActor<{ id: string }>(actor,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), command]);
  const request = await help(owner, { op: "request", caseId: source, stepKey: sourceStep, dotKey: "inspect",
    recipientId: colleague, note: "합성 자료 요청" });
  const answer = await upload(source, { responseHelp: request.id });
  await help(colleague, { op: "answer", id: request.id, note: "합성 자료 제출" });
  for (const actor of [owner, manager]) {
    const files = await list(actor, source);
    expect(files.map(file => file.id)).not.toContain(pending.id);
    expect(files.some(file => file.canRename)).toBe(false);
    for (const file of [stage, pending, response, answer]) {
      await expect(rename(actor, source, file.id)).rejects.toMatchObject({ code: "42501" });
    }
  }
  expect(await list(manager, source)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: response.id, name: filename, isResponseOriginal: true }),
    expect.objectContaining({ id: answer.id, name: filename, isResponseOriginal: true }),
    expect.objectContaining({ id: stage.id, name: filename, dotKey: null }),
  ]));
});
