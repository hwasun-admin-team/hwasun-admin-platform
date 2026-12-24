import { randomUUID } from "node:crypto";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import {
  changeDotPlan, createDotCase, dotHelperC, dotWorkflowCommand, saveDotPlan, sourceStep,
} from "./staff-workflow-dot-plans-db.fixture";

type Reminder = {
  source: "dot" | "stage"; id: string; direction: "sent" | "received"; canRemind: boolean;
  remindedAt: string | null; unread: boolean; originalUnread: boolean; title: string; stepTitle: string; target: string; person: string;
};
const list = async (actor: string, expected = actor, scope = project) => (await asActor<{ rows: Reminder[] }>(actor,
  "select public.portal_staff_request_reminders_v1($1,$2) result", [scope, expected])).rows;
const get = async (actor: string, id: string) => (await list(actor)).find(row => row.id === id);
const remind = (actor: string, id: string, source = "dot", expected = actor) => asActor<boolean>(actor,
  "select public.portal_staff_request_remind_v1($1,$2,$3,$4) result", [project, expected, source, id]);
const ack = (actor: string, reminder: Reminder, at = reminder.remindedAt) => asActor<boolean>(actor,
  "select public.portal_staff_request_reminder_ack_v1($1,$2,$3,$4,$5) result", [project, actor, reminder.source, reminder.id, at]);
const revision = (actor: string) => asActor<number>(actor,
  "select coalesce(max(revision),0)::int result from public.portal_staff_result_revisions where project_id=$1 and actor_id=$2",
  [project, actor]);
const assign = async (caseId: string, actor = owner, occurrenceOn: string | null = null) =>
  (await changeDotPlan(actor, saveDotPlan(caseId, { occurrenceOn, assigneeId: colleague, note: "비공개 요청" }))).id;
const check = (id: string, expectedRevision: number, done: boolean, actor = colleague) =>
  changeDotPlan(actor, { op: "setDone", id, expectedRevision, done });
const stage = (actor: string, command: object) => asActor<{ id: string }>(actor,
  "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), command]);
const request = (caseId: string, dotKey?: string) => stage(owner,
  { op: "request", caseId, stepKey: sourceStep, dotKey, recipientId: colleague, note: "합성 자료 요청" });
const initialAlert = async (id: string) => (await asActor<{ rows: { id: string; alertAt: string; unread: boolean }[] }>(colleague,
  "select jsonb_build_object('rows', public.portal_staff_workflow_help_v1($1,$2,null,null)) result",
  [project, colleague])).rows.find(row => row.id === id)!;
const denied = { code: "42501" };
const privileges = async () => (await db.query(`
  select proowner,proacl::text,prosecdef,
    has_schema_privilege('portal_foundation_executor','portal_private','create') can_create,
    (select jsonb_agg(jsonb_build_array(inherit_option,set_option,admin_option,grantor) order by grantor)
      from pg_auth_members where roleid='portal_foundation_executor'::regrole and member=current_user::regrole) membership
  from pg_proc where oid='portal_private.staff_help_signals(uuid,uuid,uuid)'::regprocedure`)).rows;

let beforePrivileges: Awaited<ReturnType<typeof privileges>>;
beforeAll(() => setupCooperationDatabase(async () => { beforePrivileges = await privileges(); }), 90_000);
afterAll(() => db.close());

it("restricts a private reminder to the two active participants and one current turn", async () => {
  expect(await privileges()).toEqual(beforePrivileges);
  const caseId = await createDotCase(), id = await assign(caseId);
  expect(await get(owner, id)).toMatchObject({ source: "dot", direction: "sent", canRemind: true, remindedAt: null, unread: false });
  for (const actor of [manager, colleague, dotHelperC]) {
    expect(await get(actor, id)).toBeUndefined();
    await expect(remind(actor, id)).rejects.toMatchObject(denied);
  }
  await expect(list(dotHelperC, owner)).rejects.toMatchObject(denied);
  await expect(list(owner, owner, randomUUID())).rejects.toMatchObject(denied);
  await expect(remind(colleague, id, "dot", owner)).rejects.toMatchObject(denied);
  await expect(remind(owner, id, "stage")).rejects.toMatchObject(denied);
  await expect(asActor(owner, "select count(*) result from portal_private.staff_request_reminders", [])).rejects.toMatchObject(denied);
  await expect(asActor(owner, "select count(*) result from portal_private.staff_pending_requests($1,$2)",
    [project, colleague])).rejects.toMatchObject(denied);
  const before = await revision(colleague), senderBefore = await revision(owner);
  expect(await remind(owner, id)).toBe(true);
  const after = await revision(colleague);
  expect(after).toBeGreaterThan(before);
  expect(await revision(owner)).toBeGreaterThan(senderBefore);
  expect(await remind(owner, id)).toBe(false);
  expect(await revision(colleague)).toBe(after);
  const row = (await get(colleague, id))!;
  expect(row).toMatchObject({ source: "dot", direction: "received", unread: true, originalUnread: false, canRemind: false, person: "담당자", target: "점검" });
  expect(row.remindedAt).toMatch(/\.\d{6}Z$/);
  expect(JSON.stringify(row)).not.toContain("비공개 요청");
  expect(await get(owner, id)).toMatchObject({ direction: "sent", canRemind: false, unread: false, remindedAt: row.remindedAt });
  for (const actor of [manager, owner, dotHelperC]) await expect(ack(actor, row)).rejects.toMatchObject(denied);
  expect(await ack(colleague, row, "2000-01-01T00:00:00.000000Z")).toBe(false);
  expect(await ack(colleague, row)).toBe(true);
  expect(await revision(colleague)).toBeGreaterThan(after);
  expect(await get(colleague, id)).toEqual({ ...row, unread: false });
  expect(await remind(owner, id)).toBe(false);
  await check(id, 1, true);
  expect(await get(owner, id)).toBeUndefined();
  expect(await get(colleague, id)).toBeUndefined();
  await expect(remind(owner, id)).rejects.toMatchObject(denied);
  await check(id, 2, false);
  expect(await get(colleague, id)).toBeUndefined();
  expect(await remind(owner, id)).toBe(true);
  expect(await ack(colleague, row)).toBe(false);
  expect(await get(colleague, id)).toMatchObject({ unread: true });
});

it("keeps stage reminders separate from both a direct DOT check and the original stage bell", async () => {
  const caseId = await createDotCase(), id = await assign(caseId), help = await request(caseId, "inspect");
  const original = await initialAlert(help.id);
  expect(original.unread).toBe(true);
  await remind(owner, id);
  expect(await remind(owner, help.id, "stage")).toBe(true);
  expect(await remind(owner, help.id, "stage")).toBe(false);
  await expect(remind(manager, help.id, "stage")).rejects.toMatchObject(denied);
  const incoming = (await get(colleague, help.id))!;
  expect(incoming).toMatchObject({ source: "stage", target: "점검", direction: "received", unread: true });
  expect(await ack(colleague, incoming)).toBe(true);
  expect(await initialAlert(help.id)).toEqual(original);
  await check(id, 1, true);
  expect(await get(colleague, id)).toBeUndefined();
  expect(await get(colleague, help.id)).toMatchObject({ unread: false, remindedAt: incoming.remindedAt });
  await stage(colleague, { op: "answer", id: help.id, note: "처리 결과" });
  expect(await get(owner, help.id)).toBeUndefined();
  expect(await get(colleague, help.id)).toBeUndefined();
  await expect(remind(owner, help.id, "stage")).rejects.toMatchObject(denied);
  await asActor(colleague, "select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project, colleague, randomUUID(), { kind: "stage", targetId: help.id, fileId: null, expectedRevision: 1, expectedFiles: [] }]);
  expect(await get(owner, help.id)).toMatchObject({ canRemind: true, remindedAt: null });
  expect(await remind(owner, help.id, "stage")).toBe(true);
  expect(await ack(colleague, incoming)).toBe(false);
  await stage(owner, { op: "resolve", id: help.id, expectedRevision: 2 });
  expect(await get(colleague, help.id)).toBeUndefined();
  await expect(remind(owner, help.id, "stage")).rejects.toMatchObject(denied);
});

it("deduplicates a stage reminder outside the twelve most recent alerts without exposing the recipient's read state", async () => {
  const oldest = await request(await createDotCase());
  for (let i = 0; i < 12; i++) await request(await createDotCase());
  const summary = () => asActor<{ receivedCount: number; alerts: { id: string }[] }>(colleague,
    "select public.portal_staff_workflow_help_alerts_v1($1,$2) result", [project, colleague]);
  const before = await summary();
  expect(before.receivedCount).toBeGreaterThan(12);
  expect(before.alerts).toHaveLength(12);
  expect(before.alerts.some(row => row.id === oldest.id)).toBe(false);
  expect(await remind(owner, oldest.id, "stage")).toBe(true);
  expect(await get(colleague, oldest.id)).toMatchObject({ unread: true, originalUnread: true });
  expect(await get(owner, oldest.id)).toMatchObject({ unread: false, originalUnread: false });
  expect(await summary()).toEqual(before);
  const original = await initialAlert(oldest.id);
  await asActor(colleague, "select public.portal_staff_workflow_help_ack_v1($1,$2,$3,$4) result",
    [project, colleague, oldest.id, original.alertAt]);
  expect((await summary()).receivedCount).toBe(before.receivedCount - 1);
  expect(await get(colleague, oldest.id)).toMatchObject({ unread: true, originalUnread: false });
});

it("keeps both kinds of reminder private on a team calendar, even for managers and joint assignees", async () => {
  const base = dotWorkflowCommand();
  const { id: caseId } = await asActor<{ id: string }>(owner,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), { ...base, task: { ...base.task, visibility: "team", coAssigneeIds: [dotHelperC] } }]);
  const dotId = await assign(caseId), stageId = (await request(caseId)).id;
  for (const [source, id] of [["dot", dotId], ["stage", stageId]]) {
    expect(await remind(owner, id, source)).toBe(true);
    const item = (await get(colleague, id))!;
    for (const actor of [dotHelperC, manager]) {
      expect(await get(actor, id)).toBeUndefined();
      await expect(remind(actor, id, source)).rejects.toMatchObject(denied);
      await expect(ack(actor, item)).rejects.toMatchObject(denied);
    }
  }
});

it("ends a DOT reminder on text or committed evidence, never on a pending upload", async () => {
  const caseId = await createDotCase(), id = await assign(caseId), file = randomUUID();
  const recall = (fileId: string | null, expectedRevision: number) => asActor(colleague,
    "select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result", [project, colleague, randomUUID(),
      { kind: "dot", targetId: id, fileId, expectedRevision, expectedFiles: [] }]);
  expect(await remind(owner, id)).toBe(true);
  const { path } = await asActor<{ path: string }>(colleague,
    "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','sample.txt','text/plain',3,$7) result",
    [project, colleague, caseId, id, file, sourceStep, "c".repeat(64)]);
  await asActor(colleague,
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path, colleague, { size: 3, mimetype: "text/plain" }]);
  expect(await get(colleague, id)).toMatchObject({ unread: true });
  await asActor(colleague, "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result", [project, colleague, caseId, file]);
  expect(await get(colleague, id)).toBeUndefined();
  expect(await get(owner, id)).toBeUndefined();
  await expect(remind(owner, id)).rejects.toMatchObject(denied);
  await recall(file, 1);
  expect(await get(colleague, id)).toBeUndefined();
  expect(await remind(owner, id)).toBe(true);
  await changeDotPlan(colleague, { op: "respond", id, expectedRevision: 2, response: "별도 회신" });
  expect(await get(colleague, id)).toBeUndefined();
  await expect(remind(owner, id)).rejects.toMatchObject(denied);
  await recall(null, 3);
  expect(await get(owner, id)).toMatchObject({ canRemind: true, remindedAt: null });
});

it("respects the original delegating manager, reassignment and revoked access, including legacy requesters", async () => {
  const caseId = await createDotCase(), id = await assign(caseId, manager);
  await expect(remind(owner, id)).rejects.toMatchObject(denied);
  expect(await get(owner, id)).toBeUndefined();
  expect(await remind(manager, id)).toBe(true);
  expect(await get(colleague, id)).toMatchObject({ direction: "received", person: "관리자" });
  await db.query("update public.portal_foundation_operators set can_approve=false where user_id=$1", [manager]);
  try {
    expect(await get(colleague, id)).toBeUndefined();
    await expect(list(manager)).rejects.toMatchObject(denied);
    await expect(remind(owner, id)).rejects.toMatchObject(denied);
  } finally {
    await db.query("update public.portal_foundation_operators set can_approve=true where user_id=$1", [manager]);
  }
  await changeDotPlan(owner, saveDotPlan(caseId, { expectedRevision: 1, assigneeId: dotHelperC, note: "다른 담당자" }));
  expect(await get(colleague, id)).toBeUndefined();
  expect(await get(dotHelperC, id)).toBeUndefined();
  await expect(remind(manager, id)).rejects.toMatchObject(denied);
  expect(await remind(owner, id)).toBe(true);
  await changeDotPlan(owner, { op: "cancel", id, expectedRevision: 2 });
  expect(await get(dotHelperC, id)).toBeUndefined();
  await expect(remind(owner, id)).rejects.toMatchObject(denied);

  // The pre-result-alert schema has no record of the actor behind the original assignment.
  const legacy = await assign(await createDotCase());
  await db.query("update portal_private.staff_workflow_dot_plans set result_requested_by=null where id=$1", [legacy]);
  await expect(remind(manager, legacy)).rejects.toMatchObject(denied);
  expect(await remind(owner, legacy)).toBe(true);
  const incoming = (await get(colleague, legacy))!;
  expect(incoming).toMatchObject({ person: "담당자", unread: true });
  await db.query("update public.portal_access_accounts set status='disabled' where user_id=$1", [colleague]);
  try {
    expect(await get(owner, legacy)).toBeUndefined();
    await expect(remind(owner, legacy)).rejects.toMatchObject(denied);
    await expect(ack(colleague, incoming)).rejects.toMatchObject(denied);
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where user_id=$1", [colleague]);
  }
});

it("keeps dates separate, permits the pending stage after a DOT check and clears both kinds on parent closure", async () => {
  const caseId = await createDotCase();
  const first = await assign(caseId, owner, "2026-12-18"), next = await assign(caseId, owner, "2026-12-25");
  await remind(owner, first);
  await remind(owner, next);
  expect(await get(colleague, first)).toMatchObject({ target: "점검 · 2026-12-18 회차" });
  await check(first, 1, true, owner);
  expect(await get(colleague, first)).toBeUndefined();
  await expect(remind(owner, first)).rejects.toMatchObject(denied);
  expect(await get(colleague, next)).toMatchObject({ unread: true });
  const { id } = await request(caseId);
  expect(await remind(owner, id, "stage")).toBe(true);
  expect(await get(colleague, id)).toMatchObject({ source: "stage", target: "단계 전체", unread: true });
  await asActor(owner, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), { op: "complete", id: caseId }]);
  expect(await get(colleague, next)).toBeUndefined();
  expect(await get(colleague, id)).toBeUndefined();
  await expect(remind(owner, next)).rejects.toMatchObject(denied);
  await expect(remind(owner, id, "stage")).rejects.toMatchObject(denied);
  expect((await db.query("select source from portal_private.staff_request_reminders where case_id=$1", [caseId])).rows).toEqual([]);
});
