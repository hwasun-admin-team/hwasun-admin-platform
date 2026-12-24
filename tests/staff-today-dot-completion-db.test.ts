import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import {
  changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, setupDotPlanDatabase, sourceStep,
} from "./staff-workflow-dot-plans-db.fixture";

type Plan = { id: string; done: boolean; completedAt: string | null; revision: number; checkedWithStage: boolean; ownCompletion: boolean };
const plans = async (actor: string, mode: string, id: string | null = null) =>
  (await asActor<{ rows: Plan[] }>(actor, "select public.portal_staff_workflow_dot_plans_v1($1,$2,$3,null,$4,null) result",
    [project, actor, mode, id])).rows;
const read = async (id: string, actor = colleague) => (await plans(actor, "one", id))[0];
const mine = async (id: string, actor = colleague) => (await plans(actor, "mine")).find(row => row.id === id);
const workflow = (command: object) => asActor<{ id: string }>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, owner, randomUUID(), command]);
const assign = async (caseId: string, occurrenceOn: string | null = null, dotKey = "inspect") =>
  (await changeDotPlan(owner, saveDotPlan(caseId, { dotKey, occurrenceOn, assigneeId: colleague, note: "확인 요청" }))).id;
const check = (id: string, expectedRevision: number, done: boolean, actor = colleague) =>
  changeDotPlan(actor, { op: "setDone", id, expectedRevision, done });
const stored = async (id: string) => (await db.query(`
  select xmin::text as version, revision, to_jsonb(completed_at) as completed from portal_private.staff_workflow_dot_plans
  where project_id=$1 and id=$2`, [project, id])).rows[0];
const privileges = async () => (await db.query(`
  select proowner,proacl::text,prosecdef,
    has_schema_privilege('portal_foundation_executor','portal_private','create') can_create,
    (select jsonb_agg(jsonb_build_array(inherit_option,set_option,admin_option,grantor) order by grantor)
      from pg_auth_members where roleid='portal_foundation_executor'::regrole and member=current_user::regrole) membership
  from pg_proc where oid='portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure`)).rows;

let existing: string, unknown: string, existingTime: string;
let previousPrivileges: Awaited<ReturnType<typeof privileges>>;
let previousVersions: unknown;
const legacyVersions = async () => (await db.query(`
  select id, xmin::text as version, revision from portal_private.staff_workflow_dot_plans
    where project_id=$1 and id in ($2,$3) order by id`, [project, existing, unknown])).rows;

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages", "20261208060000_staff_stage_help_alerts",
    "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash", "20261210103100_staff_workflow_dot_progress",
    "20261210103200_staff_duty_scoped_share", "20261210103300_staff_duty_band_scope",
    "20261211001000_staff_workflow_dot_occurrence_expense", "20261214082327_staff_stage_help_completion_alerts",
    "20261215044013_staff_workflow_step_completes_dots", "20261215065125_staff_duty_creator_flag",
    "20261215083130_staff_duty_stage_dot_selection", "20261216030000_staff_duty_repeat_rule",
    "20261217083325_staff_cooperation_results", "20261218012604_staff_workflow_dot_amount",
    "20261218012746_staff_workflow_dot_amount_check", "20261218014722_staff_duty_edit_assignees",
    "20261218030625_staff_duty_calendar_priority",
  ]) {
    const sql = readFileSync("supabase/migrations/" + migration + ".sql", "utf8");
    await db.exec(migration.endsWith("_occurrence_expense") ? sql : sql.replaceAll("\r\n", "\n"));
  }

  const caseId = await createDotCase();
  existing = await assign(caseId);
  unknown = await assign(caseId, "2026-12-28");
  await check(existing, 1, true);
  await changeDotPlan(colleague, { op: "respond", id: existing, expectedRevision: 2, response: "나중에 보낸 회신" });
  await changeDotPlan(colleague, { op: "respond", id: unknown, expectedRevision: 1, response: "확인했습니다" });
  await check(unknown, 2, true, owner);
  existingTime = (await db.query<{ at: string }>(`
    select to_jsonb(occurred_at) as at from portal_private.staff_result_events
      where project_id=$1 and object_id=$2 and event_kind='completion'`, [project, existing])).rows[0].at;
  previousVersions = await legacyVersions();
  previousPrivileges = await privileges();
  const files = readdirSync("supabase/migrations");
  for (const suffix of ["_staff_today_dot_completion.sql", "_staff_cooperation_own_completion.sql"]) {
    const matches = files.filter(name => name.endsWith(suffix));
    expect(matches).toHaveLength(1);
    await db.exec(readFileSync("supabase/migrations/" + matches[0], "utf8"));
  }
}, 90_000);
afterAll(() => db.close());

it("does not rewrite old rows or permissions and recovers only matching completion events", async () => {
  expect(await privileges()).toEqual(previousPrivileges);
  expect(await legacyVersions()).toEqual(previousVersions);
  expect(await stored(existing)).toMatchObject({ completed: null });
  expect(await stored(unknown)).toMatchObject({ completed: null });
  for (const actor of [owner, colleague]) {
    expect(await read(existing, actor)).toMatchObject({ done: true, completedAt: existingTime });
    expect(await read(unknown, actor)).toMatchObject({ done: true, completedAt: null });
  }
  await check(existing, 3, false);
  expect(await read(existing)).toMatchObject({ done: false, completedAt: null });
});

it("offers quick undo only for the receiver's current direct check, never for the requester's check", async () => {
  const id = await assign(await createDotCase());
  await check(id, 1, true);
  expect(await mine(id)).toMatchObject({ ownCompletion: true, done: true, revision: 2 });
  expect(await mine(id, owner)).toMatchObject({ ownCompletion: false });
  await check(id, 2, false);
  expect(await mine(id)).toMatchObject({ ownCompletion: false, done: false, completedAt: null, revision: 3 });
  await check(id, 3, true, owner);
  expect(await mine(id)).toMatchObject({ ownCompletion: false, done: true, revision: 4 });
});

it("timestamps only actual checks, preserving retries, notifications, revisions and read scope", async () => {
  const base = dotWorkflowCommand();
  const { id: caseId } = await workflow({ ...base, task: { ...base.task, visibility: "team" } });
  const id = await assign(caseId);
  expect(await read(id)).toMatchObject({ completedAt: null, done: false, revision: 1 });
  const cmd = { op: "setDone", id, expectedRevision: 1, done: true }, token = randomUUID();
  await changeDotPlan(colleague, cmd, token);
  const { completedAt } = await read(id);
  expect(Date.parse(completedAt!)).toBeGreaterThan(0);
  expect(await stored(id)).toMatchObject({ completed: completedAt, revision: 2 });
  await changeDotPlan(colleague, cmd, token);
  await check(id, 2, true);
  await changeDotPlan(colleague, { op: "respond", id, expectedRevision: 2, response: "추가 답변" });
  for (const actor of [colleague, owner]) {
    for (const mode of ["calendar", "mine"]) {
      expect((await plans(actor, mode)).find(plan => plan.id === id)).toMatchObject({ done: true, completedAt, revision: 3 });
    }
  }
  expect(await read(id, manager)).toMatchObject({ completedAt });
  expect(await read(id, dotHelperC)).toMatchObject({ completedAt: null, done: true, note: "", response: "" });
  await expect(check(id, 3, false, dotHelperC)).rejects.toMatchObject({ code: "42501" });
  await expect(asActor(colleague, "select completed_at result from portal_private.staff_workflow_dot_plans", []))
    .rejects.toMatchObject({ code: "42501" });
  const alerts = () => db.query("select event_kind from portal_private.staff_result_events where object_id=$1 and event_kind='completion'", [id]);
  expect((await alerts()).rows).toHaveLength(1);
  await check(id, 3, false);
  expect((await alerts()).rows).toHaveLength(0);
  expect(await read(id)).toMatchObject({ done: false, completedAt: null, revision: 4 });
  await check(id, 4, true);
  expect(Date.parse((await read(id)).completedAt!)).toBeGreaterThan(Date.parse(completedAt!));
});

it("handles stage completion and reversal including a status-only update without touching occurrences", async () => {
  const caseId = await createDotCase();
  const id = await assign(caseId), dated = await assign(caseId, "2026-12-28");
  const cmd = { op: "step", id: caseId, stepKey: sourceStep, status: "done", expectedRevision: 1, note: "", followUpOn: null };
  await workflow(cmd);
  expect(await read(id)).toMatchObject({ done: true, completedAt: expect.any(String), revision: 2 });
  expect(await mine(id)).toMatchObject({ ownCompletion: false });
  await workflow({ ...cmd, status: "active", expectedRevision: 2 });
  expect(await read(id)).toMatchObject({ done: false, completedAt: null, revision: 3 });
  const status = (value: string) => db.query(`
    update portal_private.staff_workflow_steps set status=$1 where project_id=$2 and case_id=$3 and step_key=$4`,
    [value, project, caseId, sourceStep]);
  await status("done");
  expect(await read(id)).toMatchObject({ done: true, completedAt: expect.any(String) });
  await status("active");
  expect(await read(id)).toMatchObject({ done: false, completedAt: null });
  expect(await read(dated)).toMatchObject({ done: false, completedAt: null, revision: 1 });
});

it("keeps individual, dated stage and other-date timestamps independent through undo", async () => {
  const base = dotWorkflowCommand(), day = "2026-12-28";
  const { id: caseId } = await workflow({ ...base, task: { ...base.task, calendar: {
    startOn: null, importance: "normal", color: null, recurring: true, repeat: "weekly",
  } }, steps: base.steps.map(step => step.key !== sourceStep ? step : { ...step, subtasks:
    ["inspect", "total"].map(key => ({ key, title: key, done: false, important: false, recurrence: "repeat" })) }) });
  const id = await assign(caseId, day), total = await assign(caseId, day, "total"), other = await assign(caseId, "2027-01-04");
  await check(id, 1, true);
  const original = (await read(id)).completedAt;
  expect(original).toEqual(expect.any(String));
  expect(await mine(id)).toMatchObject({ ownCompletion: true });
  await check(id, 2, true);
  const stage = { op: "setStageDone", caseId, stepKey: sourceStep, occurrenceOn: day, expectedRevision: 1,
    done: true, revisions: { [id]: 3, [total]: 1 } };
  await changeDotPlan(owner, stage);
  expect(await read(total)).toMatchObject({ completedAt: expect.any(String), checkedWithStage: true, done: true });
  expect(await mine(total)).toMatchObject({ ownCompletion: false });
  await changeDotPlan(owner, { ...stage, done: false, revisions: { [id]: 3, [total]: 2 } });
  expect(await read(total)).toMatchObject({ completedAt: null, done: false });
  expect(await read(id)).toMatchObject({ completedAt: original, checkedWithStage: false, done: true, revision: 3 });
  await check(id, 3, false);
  expect(await read(id)).toMatchObject({ completedAt: null, done: false });
  expect(await read(other)).toMatchObject({ completedAt: null, done: false, revision: 1 });
});
