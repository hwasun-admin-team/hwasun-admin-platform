import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import {
  changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, setupDotPlanDatabase, sourceStep,
} from "./staff-workflow-dot-plans-db.fixture";

const sql = (name: string) => readFileSync("supabase/migrations/" + name + ".sql", "utf8");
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
    "20261218030625_staff_duty_calendar_priority", "20261218055838_staff_today_dot_completion",
  ]) await db.exec(migration.endsWith("_occurrence_expense") ? sql(migration) : sql(migration).replaceAll("\r\n", "\n"));
  await db.exec("set track_functions='all'");
}, 90_000);
afterAll(() => db.close());

type Row = { id: string; assigneeName: string | null; note: string; response: string };
const rpc = "public.portal_staff_workflow_dot_plans_v1($1,$2,$3,$4,$5,$6)";
const list = async (actor: string, mode: string, id: string | null = null, after: string | null = null) =>
  (await asActor<{ rows: Row[] }>(actor, `select ${rpc} result`,
    [project, actor, mode, mode === "case" ? id : null, mode === "one" ? id : null, after])).rows;

async function measure() {
  const samples: number[] = [];
  let calls = 0;
  for (let i = 0; i < 8; i++) {
    const start = performance.now();
    const result = await asActor<{ calls: number; rows: number }>(owner, `
      with baseline as materialized (
        select coalesce(pg_stat_get_xact_function_calls('portal_private.staff_duty_people(uuid,uuid)'::regprocedure),0) as prior
      ), page as materialized (select ${rpc} payload,prior from baseline)
      select jsonb_build_object('rows',jsonb_array_length(payload->'rows'),
        'calls', pg_stat_get_xact_function_calls('portal_private.staff_duty_people(uuid,uuid)'::regprocedure)-prior) result
      from page`, [project, owner, "calendar", null, null, null]);
    if (i > 0) samples.push(performance.now() - start);
    expect(result.rows).toBe(97);
    calls = result.calls;
  }
  return { medianMs: Number(samples.sort((a,b) => a - b)[3].toFixed(2)), calls };
}

const privileges = async () => (await db.query(`
  select proowner,proacl::text,prosecdef,proconfig,
    has_schema_privilege('portal_foundation_executor','portal_private','create') can_create,
    (select jsonb_agg(jsonb_build_array(inherit_option,set_option,admin_option,grantor) order by grantor)
      from pg_auth_members where roleid='portal_foundation_executor'::regrole and member=current_user::regrole) membership
  from pg_proc where oid='portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure`)).rows;

it("resolves each page's assignees once and exposes the actual sender only in authorized cooperation details", async () => {
  const privateId = await createDotCase();
  const base = dotWorkflowCommand();
  const { id: sharedId } = await asActor<{id: string}>(owner,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), { ...base, task: { ...base.task, visibility: "team" } }]);
  const { id: single } = await changeDotPlan(owner, saveDotPlan(sharedId, { assigneeId: colleague, note: "내부 메모" }));
  await db.query(`insert into portal_private.staff_workflow_dot_plans
    (project_id,case_id,step_key,dot_key,occurrence_on,assignee_id,note,response)
    select $1,$2,$3,'inspect',date '2026-12-01' + i,
      case i % 4 when 0 then null when 1 then $4::uuid else $5::uuid end,
      '확인 요청',case when i % 4=1 then '금액 검토' else '' end
    from generate_series(1,96) i`, [project, privateId, sourceStep, manager, colleague]);
  const snapshot = async () => {
    const all = await list(owner, "calendar");
    expect(all).toHaveLength(97);
    expect(new Set(all.map(r => r.assigneeName))).toEqual(new Set([null, "열람자", "관리자"]));
    const privatePlan = all.find(row => row.id !== single)!;
    await expect(list(dotHelperC, "one", privatePlan.id)).rejects.toMatchObject({ code: "42501" });
    const viewer = await list(dotHelperC, "calendar");
    expect(viewer).toMatchObject([{ id: single, note: "", response: "" }]);
    const cursor = await list(owner, "calendar", null, all[55].id);
    expect(cursor).toEqual(all.slice(56));
    expect(await list(owner, "calendar", null, all[96].id)).toEqual([]);
    return { all, viewer, cursor, one: await list(colleague, "one", single),
      mine: await list(colleague, "mine"), managed: await list(manager, "case", privateId) };
  };
  const projections = async () => {
    const output = [];
    for (const actor of [owner, manager, colleague, dotHelperC]) {
      output.push(await asActor(actor,"select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,actor]));
      for (const detail of [true, false])
        output.push(await asActor(actor,"select public.portal_staff_results_v1($1,$2,$3) result",[project,actor,detail]));
    }
    return output;
  };
  const original = await snapshot();
  const tasksAndInbox = await projections();
  const grants = await privileges();
  const before = await measure();
  await db.exec(sql("20261222030139_staff_calendar_read_efficiency"));
  expect(await privileges()).toEqual(grants);
  expect(await snapshot()).toEqual(original);
  expect(await projections()).toEqual(tasksAndInbox);
  const after = await measure();
  console.info("calendar page with 97 dot plans", { before, after });
  // Timing is informative. Assert a deterministic work budget even on a busy host.
  expect(after.calls).toBeLessThanOrEqual(4);
  expect(after.calls).toBeLessThan(before.calls);
  await db.exec(sql("20261222064108_staff_dot_requester_detail"));
  expect(await privileges()).toEqual(grants);
  expect(await snapshot()).toEqual({ ...original, one: [
    { ...original.one[0], requestedBy: { id: owner, name: "담당자" } },
  ] });
  expect(await projections()).toEqual(tasksAndInbox);
  expect((await measure()).calls).toBe(after.calls);
  const unassigned = original.all.find(row => !row.assigneeName)!;
  expect((await list(owner, "one", unassigned.id))[0]).not.toHaveProperty("requestedBy");

  // A manager can request assistance on behalf of the parent duty lead.
  const { id: delegated } = await changeDotPlan(manager, saveDotPlan(sharedId, {
    occurrenceOn: "2026-12-17", assigneeId: colleague, note: "담당자 대신 확인 요청",
  }));
  const parties = [owner, manager, colleague];
  for (const actor of parties) {
    const [detail] = await list(actor, "one", delegated);
    expect(detail).toMatchObject({
      requesterId: owner, requesterName: "담당자", assigneeId: colleague,
      requestedBy: { id: manager, name: "관리자" }, note: "담당자 대신 확인 요청",
    });
  }
  const [viewer] = await list(dotHelperC, "one", delegated);
  expect(viewer).toMatchObject({ note: "", response: "", files: [], sharedFiles: [] });
  expect(viewer).not.toHaveProperty("requestedBy");
  await changeDotPlan(colleague, { op: "setDone", id: delegated, expectedRevision: 1, done: true });
  expect(await list(colleague, "one", delegated)).toMatchObject([
    { done: true, requestedBy: { id: manager, name: "관리자" } },
  ]);
  // The same row remains visible, but the sender is no longer in the directory.
  await db.query("insert into public.portal_operator_records values($1,$2,'이전 관리자','revoked')", [project,manager]);
  const [hidden] = await list(colleague, "one", delegated);
  expect(hidden).toMatchObject({ requesterId: owner, requestedBy: null });
  expect(JSON.stringify(hidden)).not.toContain(manager);
  // Legacy rows have no recorded issuer. Do not guess from the current lead.
  await db.query("update portal_private.staff_workflow_dot_plans set result_requested_by=null where id=$1", [single]);
  expect(await list(colleague, "one", single)).toMatchObject([{ requesterId: owner, requestedBy: null }]);
  await db.query("update public.portal_access_accounts set status='suspended' where user_id=$1", [colleague]);
  expect(await list(owner, "one", single)).toMatchObject([{ assigneeName: null }]);
  await expect(list(colleague, "one", single)).rejects.toMatchObject({ code: "42501" });
}, 60_000);
