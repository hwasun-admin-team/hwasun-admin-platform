import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { StageHelpAlerts, StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import { asActor, colleague, db, manager, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, dotHelperC, dotWorkflowCommand, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages", "20261208060000_staff_stage_help_alerts",
    "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash", "20261210103100_staff_workflow_dot_progress",
    "20261214082327_staff_stage_help_completion_alerts", "20261215044013_staff_workflow_step_completes_dots",
  ]) {
    // The DOT progress patch compares exact multiline anchors against an LF-normalized function.
    const sql = readFileSync("supabase/migrations/" + migration + ".sql", "utf8");
    await db.exec(migration.endsWith("_dot_progress") ? sql.replaceAll("\r\n", "\n") : sql);
  }
}, 90_000);
afterAll(() => db.close());

type Card = StageHelpRequest & Required<Pick<StageHelpRequest, "unread" | "alertAt" | "completions">>;
const alerts = (actor: string) => asActor<StageHelpAlerts>(actor,
  "select public.portal_staff_workflow_help_alerts_v1($1,$2) result", [project, actor]);
const count = (actor: string) => asActor<number>(actor,
  "select public.portal_staff_workflow_help_count_v1($1,$2) result", [project, actor]);
const inbox = (actor: string) => asActor<Card[]>(actor,
  "select public.portal_staff_workflow_help_v1($1,$2,null,null) result", [project, actor]);
const ack = (actor: string, id: string, at: string, expectedActor = actor) => asActor<boolean>(actor,
  "select public.portal_staff_workflow_help_ack_v1($1,$2,$3,$4) result", [project, expectedActor, id, at]);
const help = (actor: string, command: object) => asActor<{ id: string }>(actor,
  "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), command]);
const workflow = (actor: string, command: object, token = randomUUID()) => asActor<{ id: string; revision: number }>(actor,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, actor, token, command]);

// Independent accounts keep the unread counts local to each scenario.
async function setupCase() {
  const owner = randomUUID(), recipient = randomUUID();
  await db.query("insert into auth.users values ($1),($2)", [owner, recipient]);
  await db.query(`insert into public.portal_access_accounts values
    ($1,$2,'합성 담당','staff','active',false),($1,$3,'합성 협조','staff','active',false)`, [project, owner, recipient]);
  const base = dotWorkflowCommand();
  const dots = ["점검", "집계"].map((title, i) => ({
    key: i ? "total" : "inspect", title, done: false, important: false, recurrence: "repeat",
  }));
  const { id } = await workflow(owner, {
    ...base, task: { ...base.task, assigneeId: owner, coAssigneeIds: [recipient, dotHelperC] },
    steps: base.steps.map(step => step.key === sourceStep ? { ...step, subtasks: dots } : step),
  });
  const request = (dotKey?: string, sender = owner, recipientId = recipient) => help(sender, {
    op: "request", caseId: id, stepKey: sourceStep, dotKey, recipientId, note: "합성 확인 요청",
  });
  const check = (expectedRevision: number, dotKey: string, done: boolean, actor = recipient, stepKey = sourceStep) =>
    workflow(actor, { op: "setDotDone", id, expectedRevision, stepKey, dotKey, done });
  return { id, owner, recipient, request, check, dots };
}

it("counts a stage request once, tracks each checked DOT and protects new alerts from a stale acknowledgement", async () => {
  const { id, owner, recipient, request, check } = await setupCase();
  const { id: helpId } = await request();
  expect(await inbox(owner)).toMatchObject([{ id: helpId, unread: false, state: "requested", completions: [] }]);
  const received = (await inbox(recipient))[0];
  expect(received).toMatchObject({ id: helpId, unread: true, canOpenCase: true, canAnswer: true });
  expect(received.alertAt).toMatch(/\.\d{6}Z$/);
  expect(await alerts(recipient)).toMatchObject({ count: 1, receivedCount: 1, sentCount: 0,
    alerts: [{ id: helpId, kind: "request", occurredAt: received.alertAt }] });
  await expect(ack(manager, helpId, received.alertAt!)).rejects.toMatchObject({ code: "42501" });
  await expect(ack(colleague, helpId, received.alertAt!, recipient)).rejects.toMatchObject({ code: "42501" });
  expect(await ack(recipient, helpId, received.alertAt!)).toBe(true);
  expect(await alerts(recipient)).toMatchObject({ count: 0, receivedCount: 0, alerts: [] });
  expect(await count(recipient)).toBe(0);
  expect(await inbox(recipient)).toMatchObject([{ unread: false, state: "requested", canAnswer: true }]);

  const first = { op: "setDotDone", id, expectedRevision: 1, stepKey: sourceStep, dotKey: "inspect", done: true };
  const token = randomUUID();
  const saved = await workflow(recipient, first, token);
  const partial = (await inbox(owner))[0];
  expect(partial).toMatchObject({ unread: true, state: "requested", answeredAt: null,
    completions: [{ kind: "dot", title: "점검", completedAt: expect.any(String), occurrenceOn: null }] });
  expect(await workflow(recipient, first, token)).toEqual(saved);
  expect(await alerts(owner)).toMatchObject({ count: 1, receivedCount: 0, sentCount: 1,
    alerts: [{ id: helpId, kind: "completion", occurredAt: partial.alertAt }] });
  expect(await ack(owner, helpId, partial.alertAt!)).toBe(true);
  expect((await alerts(owner)).count).toBe(0);
  await check(2, "total", true);
  const all = (await inbox(owner))[0];
  expect(all.completions.map(item => item.title).sort()).toEqual(["점검", "집계"]);
  expect(all.alertAt).not.toBe(partial.alertAt);
  expect(await ack(owner, helpId, partial.alertAt!)).toBe(false);
  expect(await alerts(owner)).toMatchObject({ count: 1, sentCount: 1, alerts: [{ id: helpId, occurredAt: all.alertAt }] });
  expect(await count(owner)).toBe(1);

  await check(3, "total", false);
  expect(await inbox(owner)).toMatchObject([{ unread: false, completions: [{ title: "점검" }] }]);
  await check(4, "inspect", false);
  expect(await inbox(owner)).toMatchObject([{ unread: false, completions: [] }]);
  await check(5, "inspect", true);
  expect((await alerts(owner)).alerts).toMatchObject([{ id: helpId, kind: "completion" }]);
  expect((await inbox(owner))[0].alertAt).not.toBe(partial.alertAt);
  await check(6, "inspect", false);
  expect(await alerts(owner)).toMatchObject({ count: 0, sentCount: 0, alerts: [] });
  expect(await count(owner)).toBe(0);
});

it("matches the recipient and exact step and DOT, keeping a real answer when the check is undone", async () => {
  const { owner, recipient, request, check } = await setupCase();
  const { id } = await request("inspect");
  await check(1, "inspect", true, recipient, nextStep);
  await check(2, "total", true);
  await check(3, "inspect", true, owner);
  await check(4, "inspect", false, owner);
  await check(5, "inspect", true, dotHelperC);
  expect(await alerts(owner)).toMatchObject({ count: 0, alerts: [] });
  expect(await inbox(owner)).toMatchObject([{ id, completions: [] }]);
  await check(6, "inspect", false, dotHelperC);
  await check(7, "inspect", true);
  expect(await inbox(owner)).toMatchObject([{ id, completions: [{ kind: "dot", title: "점검" }] }]);
  expect(await inbox(dotHelperC)).toEqual([]);
  await expect(ack(dotHelperC, id, (await inbox(owner))[0].alertAt!)).rejects.toMatchObject({ code: "42501" });
  await help(recipient, { op: "answer", id, note: "합성 답변" });
  await check(8, "inspect", false);
  expect(await alerts(owner)).toMatchObject({ count: 1, sentCount: 1, alerts: [{ id, kind: "answer" }] });
  const reply = (await inbox(owner))[0];
  expect(reply).toMatchObject({ state: "answered", response: "합성 답변", unread: true, canResolve: true, completions: [] });
  expect(await ack(owner, id, reply.alertAt!)).toBe(true);
  expect(await inbox(owner)).toMatchObject([{ state: "answered", unread: false, canResolve: true }]);
});

it("sends one manual completion per matching stage or DOT request, keeping whole-duty checks stage-wide", async () => {
  const { id, owner, request, dots } = await setupCase();
  const stage = await request(undefined, manager, owner);
  const dot = await request("inspect", manager, owner);
  const status = (expectedRevision: number, value: string) => workflow(owner,
    { op: "step", id, expectedRevision, stepKey: sourceStep, status: value, note: "", followUpOn: null });
  const duty = (command: object) => asActor(owner,
    "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project, owner, randomUUID(), command]);
  const card = async (helpId: string) => (await inbox(manager)).find(row => row.id === helpId)!;
  await status(1, "done");
  expect((await card(stage.id)).completions).toMatchObject([{ kind: "step" }]);
  expect((await card(dot.id)).completions).toMatchObject([{ kind: "dot", title: "점검" }]);
  expect((await alerts(manager)).sentCount).toBe(2);
  await status(2, "active");
  expect((await alerts(manager)).count).toBe(0);
  await duty({ op: "complete", id });
  expect((await card(stage.id)).completions).toMatchObject([{ kind: "band" }]);
  expect((await card(dot.id)).completions).toEqual([]);
  const { tasks } = await asActor<{ tasks: SharedDuty[] }>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [project, owner]);
  const task = tasks.find(row => row.id === id)!;
  await duty({ op: "reopen", id, childIndex: null, expectedRevision: task.revision, expectedCompletedAt: task.completedAt });
  expect((await alerts(manager)).count).toBe(0);
  await workflow(owner, { op: "editTimeline", action: "update", id, expectedRevision: 3, stepKey: sourceStep,
    title: "준비", estimatedMinutes: null, subtasks: [{ ...dots[0], done: true }, dots[1]] });
  expect((await alerts(manager)).sentCount).toBe(2);
  expect((await card(dot.id)).completions).toMatchObject([{ kind: "dot", title: "점검" }]);
});

it("checks a stage atomically and reverses only its own checks without changing another stage or date", async () => {
  const { id, owner, recipient, check } = await setupCase();
  const plan = await changeDotPlan(owner, saveDotPlan(id));
  const dated = await changeDotPlan(owner, saveDotPlan(id, { occurrenceOn: "2026-12-19" }));
  const readPlan = async (key: string) => (await asActor<{ rows: { done: boolean; revision: number }[] }>(owner,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result", [project, owner, key])).rows[0];
  const read = async (key = sourceStep) => (await asActor<{ case: { steps: {
    key: string; status: string; subtasks?: { key: string; done: boolean }[];
  }[] } }>(owner, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, owner, id])).case.steps.find(s => s.key === key)!;
  await check(1, "total", true);
  const before = await read();
  const other = await read(nextStep);
  const command = { op: "step", id, expectedRevision: 2, stepKey: sourceStep, status: "done", note: "", followUpOn: null };
  await expect(workflow(recipient, command)).rejects.toMatchObject({ code: "42501" });
  await expect(workflow(owner, { ...command, expectedRevision: 1 })).rejects.toMatchObject({ code: "40001" });
  const token = randomUUID();
  expect(await workflow(owner, command, token)).toMatchObject({ id, revision: 3 });
  expect(await workflow(owner, command, token)).toMatchObject({ id, revision: 3 });
  expect(await read()).toMatchObject({ status: "done", subtasks: before.subtasks!.map(dot => ({ ...dot, done: true })) });
  expect(await readPlan(plan.id)).toMatchObject({ done: true, revision: 2 });
  expect(await readPlan(dated.id)).toMatchObject({ done: false, revision: 1 });
  expect(await read(nextStep)).toEqual(other);
  await workflow(owner, { ...command, expectedRevision: 3, status: "active" });
  expect(await read()).toMatchObject({ status: "active", subtasks: before.subtasks });
  expect(await readPlan(plan.id)).toMatchObject({ done: false, revision: 3 });
});

it("applies a dated stage once and preserves checks that were already made on that date", async () => {
  const { id, owner, recipient, request } = await setupCase();
  const date = "2026-12-18";
  const { id: original } = await changeDotPlan(owner, saveDotPlan(id, { occurrenceOn: date }));
  await changeDotPlan(owner, { op: "setDone", id: original, expectedRevision: 1, done: true });
  const { id: helpId } = await request("total", manager, owner);
  const command = { op: "setStageDone", caseId: id, stepKey: sourceStep, occurrenceOn: date, expectedRevision: 1,
    done: true, revisions: { [original]: 2 } };
  const token = randomUUID();
  await expect(changeDotPlan(owner, command)).rejects.toMatchObject({ message: "staff_dot_plan_occurrence" });
  await db.query("update portal_private.staff_duty_tasks set due_on=$1,calendar=$2 where project_id=$3 and id=$4", [
    date, { startOn: null, importance: "normal", color: null, recurring: true, repeat: "weekly" }, project, id,
  ]);
  await expect(changeDotPlan(owner, { ...command, occurrenceOn: "2026-12-19", revisions: {} }))
    .rejects.toMatchObject({ message: "staff_dot_plan_occurrence" });
  await expect(changeDotPlan(recipient, command)).rejects.toMatchObject({ code: "42501" });
  await expect(changeDotPlan(owner, { ...command, revisions: {} })).rejects.toMatchObject({ code: "40001" });
  expect(await changeDotPlan(owner, command, token)).toEqual({ id });
  expect(await changeDotPlan(owner, command, token)).toEqual({ id });
  const plans = async () => (await asActor<{ rows: {
    id: string; dotKey: string; done: boolean; occurrenceOn: string; revision: number;
  }[] }>(owner, "select public.portal_staff_workflow_dot_plans_v1($1,$2,'case',$3,null,null) result", [project, owner, id])).rows;
  const completed = await plans();
  expect(completed).toHaveLength(2);
  expect(completed.every(row => row.occurrenceOn === date && row.done)).toBe(true);
  expect(completed.find(p => p.id === original)).toMatchObject({ checkedWithStage: false });
  expect(completed.find(p => p.dotKey === "total")).toMatchObject({ checkedWithStage: true });
  const card = async () => (await inbox(manager)).find(row => row.id === helpId)!;
  expect((await card()).completions).toMatchObject([{ kind: "dot", title: "집계", occurrenceOn: date }]);
  await changeDotPlan(owner, { ...command, done: false, revisions: Object.fromEntries(completed.map(p => [p.id, p.revision])) });
  expect((await card()).completions).toEqual([]);
  expect(await plans()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: original, done: true, revision: 2 }),
    expect.objectContaining({ dotKey: "total", done: false }),
  ]));
  const [stored] = (await db.query("select status,timeline from portal_private.staff_workflow_steps where case_id=$1 and step_key=$2",
    [id, sourceStep])).rows;
  expect(stored).toMatchObject({ status: "pending", timeline: { subtasks: [{ done: false }, { done: false }] } });
});

it("retracts only the unchecked occurrence of a repeated DOT", async () => {
  const { id, owner, recipient, request } = await setupCase();
  const { id: helpId } = await request("inspect");
  const plan = (occurrenceOn: string) => changeDotPlan(owner, saveDotPlan(id, {
    occurrenceOn, assigneeId: recipient, note: "합성 회차 확인",
  }));
  const first = await plan("2026-12-18"), next = await plan("2026-12-19");
  const toggle = (planId: string, done: boolean) => changeDotPlan(recipient,
    { op: "setDone", id: planId, expectedRevision: done ? 1 : 2, done });
  await toggle(first.id, true);
  await toggle(next.id, true);
  expect((await inbox(owner))[0].completions.map(item => item.occurrenceOn).sort()).toEqual(["2026-12-18", "2026-12-19"]);
  expect((await alerts(owner)).alerts).toMatchObject([{ id: helpId, kind: "completion" }]);
  await toggle(first.id, false);
  expect(await inbox(owner)).toMatchObject([{ id: helpId, completions: [{ kind: "dot", occurrenceOn: "2026-12-19" }] }]);
  await toggle(next.id, false);
  expect((await alerts(owner)).count).toBe(0);
});

it("counts both directions beyond the popup limit and keeps read and completion records private", async () => {
  const { owner, request, check } = await setupCase();
  const sent = await request("inspect");
  await check(1, "inspect", true);
  for (let i = 0; i < 13; i++) await request(undefined, manager, owner);
  const summary = await alerts(owner);
  expect(summary).toMatchObject({ count: 14, receivedCount: 13, sentCount: 1 });
  expect(summary.alerts).toHaveLength(12);
  const cards = await inbox(owner);
  expect(cards.filter(row => row.unread)).toHaveLength(14);
  expect(await ack(owner, sent.id, cards.find(row => row.id === sent.id)!.alertAt!)).toBe(true);
  expect(await alerts(owner)).toMatchObject({ count: 13, receivedCount: 13, sentCount: 0 });
  await expect(asActor(owner, "select help_id as result from portal_private.staff_help_reads", []))
    .rejects.toMatchObject({ code: "42501" });
  await expect(asActor(owner, "select help_id as result from portal_private.staff_help_completions", []))
    .rejects.toMatchObject({ code: "42501" });
});
