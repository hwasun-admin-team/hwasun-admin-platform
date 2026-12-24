import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import type { WorkflowDetails, WorkflowStageSubtask } from "../src/staff-workflow-model";
import { asActor, colleague, db, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, dotHelperC, dotWorkflowCommand, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const checks: WorkflowStageSubtask[] = [
  { key: "first", title: "합성 점검 1", important: false, done: false, recurrence: "repeat" },
  { key: "second", title: "합성 점검 2", important: false, done: false, recurrence: "repeat" },
];
type Receipt = { id: string; revision: number };
let historical: string;
let legacyComplete: string;
let legacyChoice: string;

function command(input: object, actor = owner, requestId = randomUUID()) {
  return asActor<Receipt>(actor, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, actor, requestId, input]);
}
async function createCase() {
  const plan = dotWorkflowCommand();
  return (await command({ ...plan, task: { ...plan.task, coAssigneeIds: [colleague] },
    steps: plan.steps.map(step => step.key === sourceStep ? { ...step, subtasks: checks } : step) })).id;
}
function detail(id: string) {
  return asActor<WorkflowDetails>(owner, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, owner, id]);
}
function status(id: string, expectedRevision: number, value: "waiting" | "done") {
  return command({ op: "step", id, expectedRevision, stepKey: sourceStep, status: value,
    note: "합성 확인", followUpOn: value === "waiting" ? "2026-12-18" : null });
}
function edit(id: string, expectedRevision: number, subtasks: WorkflowStageSubtask[]) {
  return command({ op: "editTimeline", id, expectedRevision, stepKey: sourceStep, action: "update",
    title: "준비", estimatedMinutes: null, subtasks });
}
function setDot(id: string, expectedRevision: number, dotKey: string, done: boolean, actor = owner) {
  return command({ op: "setDotDone", id, expectedRevision, stepKey: sourceStep, dotKey, done }, actor);
}
const allDone = checks.map(dot => ({ ...dot, done: true }));
const prepare = (data: WorkflowDetails) => data.case.steps.find(step => step.key === sourceStep)!;

beforeAll(async () => {
  await setupDotPlanDatabase();
  historical = await createCase();
  await status(historical, 1, "done");
  legacyComplete = await createCase();
  await status(legacyComplete, 1, "waiting");
  await edit(legacyComplete, 2, allDone);
  legacyChoice = await createCase();
  await edit(legacyChoice, 1, allDone);
  await status(legacyChoice, 2, "waiting");
  for (const migration of [
    "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash", "20261210103100_staff_workflow_dot_progress",
  ]) {
    const sql = await readFile("supabase/migrations/" + migration + ".sql", "utf8");
    // The progress migration normalizes function bodies to LF before matching its multiline SQL anchors.
    await db.exec(migration.endsWith("_dot_progress") ? sql.replaceAll("\r\n", "\n") : sql);
  }
}, 45_000);
afterAll(() => db?.close());

it("auto-completes a nonempty checklist through existing actor-scoped writes and restores the prior state on undo and edits", async () => {
  const id = await createCase();
  await status(id, 1, "waiting");
  await edit(id, 2, [allDone[0], checks[1]]);
  expect(prepare(await detail(id))).toMatchObject({ status: "waiting", followUpOn: "2026-12-18" });
  await expect(setDot(id, 2, "second", true, colleague)).rejects.toMatchObject({ code: "40001" });
  await expect(setDot(id, 3, "second", true, dotHelperC)).rejects.toMatchObject({ code: "42501" });
  await setDot(id, 3, "second", true, colleague);
  const completed = await detail(id);
  expect(prepare(completed)).toMatchObject({ status: "done", dotAutoCompleted: true, followUpOn: null });
  expect(completed).toMatchObject({ case: { status: "open", revision: 4 }, workCompletedAt: null });
  expect(completed.case.steps.find(step => step.key === nextStep)?.status).toBe("pending");

  await setDot(id, 4, "second", false, colleague);
  expect(prepare(await detail(id))).toMatchObject({ status: "waiting", followUpOn: "2026-12-18" });
  await setDot(id, 5, "second", true, colleague);
  await edit(id, 6, [...allDone, { ...checks[1], key: "later", title: "추가 점검" }]);
  expect(prepare(await detail(id)).status).toBe("waiting");
  await edit(id, 7, allDone);
  expect(prepare(await detail(id))).toMatchObject({ status: "done", dotAutoCompleted: true });
  await edit(id, 8, []);
  expect(prepare(await detail(id))).toMatchObject({ status: "waiting", followUpOn: "2026-12-18", subtasks: [] });
});

it("preserves manual historical completion and lets an explicit status supersede automatic completion", async () => {
  await edit(historical, 2, []);
  expect(prepare(await detail(historical))).toMatchObject({ status: "done", dotAutoCompleted: null });
  const id = await createCase();
  await edit(id, 1, allDone);
  await status(id, 2, "done");
  await edit(id, 3, checks);
  expect(prepare(await detail(id))).toMatchObject({ status: "done", dotAutoCompleted: null, subtasks: checks });
});

it("projects legacy completed DOTs without a write and seals that stage only during an authorized finish", async () => {
  const stored = async () => (await db.query<{ status: string; follow_up_on: string | null }>(
    "select status,follow_up_on::text from portal_private.staff_workflow_steps where case_id=$1 and step_key=$2",
    [legacyComplete, sourceStep])).rows[0];
  const initialStage = await stored();
  expect(initialStage).toEqual({ status: "waiting", follow_up_on: "2026-12-18" });
  expect(prepare(await detail(legacyComplete))).toMatchObject({ status: "done", dotAutoCompleted: true, followUpOn: null });
  expect(await stored()).toEqual(initialStage);
  expect(prepare(await detail(legacyChoice))).toMatchObject({ status: "waiting", dotAutoCompleted: null });
  await edit(legacyChoice, 3, allDone.map(dot => ({ ...dot, title: dot.title + " 수정" })));
  expect(prepare(await detail(legacyChoice)).status).toBe("waiting");

  let revision = 3;
  for (const step of (await detail(legacyComplete)).case.steps.filter(step => step.key !== sourceStep)) {
    revision = (await command({ op: "step", id: legacyComplete, expectedRevision: revision, stepKey: step.key,
      status: "done", note: "", followUpOn: null })).revision;
  }
  const finish = { op: "finish", id: legacyComplete, expectedRevision: revision, outcome: "합성 최종 확인" };
  await expect(command(finish)).rejects.toMatchObject({ message: "staff_workflow_work_incomplete" });
  expect(await stored()).toEqual(initialStage);
  await asActor(owner, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), { op: "complete", id: legacyComplete }]);
  await expect(command(finish, colleague)).rejects.toMatchObject({ code: "42501" });
  expect(await stored()).toEqual(initialStage);
  const history = (await detail(legacyComplete)).history;
  const requestId = randomUUID();
  const receipt = await command(finish, owner, requestId);
  expect(await command(finish, owner, requestId)).toEqual(receipt);
  const archived = await detail(legacyComplete);
  expect(archived.case.status).toBe("closed");
  expect(prepare(archived)).toMatchObject({ status: "done", dotAutoCompleted: null, followUpOn: null });
  expect(await stored()).toEqual({ status: "done", follow_up_on: null });
  expect(archived.history.slice(0, -1)).toEqual(history);
  expect(archived.history.at(-1)?.action).toBe("finish");
});

it("reconciles the same stage when its sole completed DOT is deleted and restored from the trash", async () => {
  const id = await createCase();
  await edit(id, 1, [allDone[0]]);
  expect(prepare(await detail(id))).toMatchObject({ status: "done", dotAutoCompleted: true });
  await edit(id, 2, []);
  expect(prepare(await detail(id))).toMatchObject({ status: "pending", dotAutoCompleted: null });
  const trash = await asActor<{ items: { id: string; title: string }[] }>(owner,
    "select public.portal_staff_duty_trash_v1($1,$2) result", [project, owner]);
  const { id: entry } = trash.items.find(item => item.title === allDone[0].title)!;
  await asActor(owner, "select public.portal_staff_duty_restore_v1($1,$2,$3) result", [project, owner, entry]);
  expect(prepare(await detail(id))).toMatchObject({ status: "done", dotAutoCompleted: true, subtasks: [allDone[0]] });
});

it("scopes dated DOT completion to its occurrence and updates the stage only on the ordinary plan", async () => {
  const id = await createCase();
  const day = "2026-12-18";
  const another = "2026-12-19";
  const addPlan = async (dotKey: string, occurrenceOn: string | null) =>
    (await changeDotPlan(owner, saveDotPlan(id, { dotKey, occurrenceOn, assigneeId: dotHelperC, note: "합성 협조" }))).id;
  const first = await addPlan("first", day);
  const second = await addPlan("second", day);
  const later = await addPlan("first", another);
  const ordinary = await addPlan("second", null);
  const plan = async (planId: string) => (await asActor<{ rows: WorkflowDotPlan[] }>(dotHelperC,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result", [project, dotHelperC, planId])).rows[0];
  const finish = async (planId: string, done: boolean) => changeDotPlan(dotHelperC,
    { op: "setDone", id: planId, expectedRevision: (await plan(planId)).revision, done });
  await finish(first, true);
  await finish(second, true);
  expect(await plan(later)).toMatchObject({ occurrenceOn: another, done: false });
  expect(prepare(await detail(id)).status).toBe("pending");
  expect((await detail(id)).case.revision).toBe(1);

  await setDot(id, 1, "first", true);
  await finish(ordinary, true);
  expect(prepare(await detail(id))).toMatchObject({ status: "done", dotAutoCompleted: true });
  await finish(ordinary, false);
  expect(prepare(await detail(id)).status).toBe("pending");
  expect(await plan(second)).toMatchObject({ occurrenceOn: day, done: true });
});
