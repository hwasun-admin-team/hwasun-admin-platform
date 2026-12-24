import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, saveDotPlan } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupCooperationDatabase();
  for (const name of [
    "20261222030139_staff_calendar_read_efficiency", "20261222064108_staff_dot_requester_detail",
    "20261223004448_staff_duty_occurrence", "20261223010815_staff_cooperation_guards",
    "20261223010830_staff_check_days", "20261223010843_staff_stage_daily",
    "20261223011613_staff_cooperation_own_completion",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
  const migrations = readdirSync("supabase/migrations").filter(name => name.endsWith("_staff_today_personal_history.sql"));
  expect(migrations).toHaveLength(1);
  await db.exec(readFileSync("supabase/migrations/" + migrations[0], "utf8"));
}, 90_000);
afterAll(() => db.close());

const command = (cmd: object, actor = owner) => asActor<{ id: string; revision: number }>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), cmd]);
const read = async (id: string, actor = owner) => (await asActor<{ tasks: (SharedDuty & { ownCheckTimes: string[] })[] }>(
  actor, "select public.portal_staff_duty_list_v1($1,$2,$3) result", [project, actor, actor === manager ? "institution" : "mine"]
)).tasks.find(task => task.id === id)!;
const date = "2026-12-16";
const base = { op: "create", title: "교실 정리", assigneeId: owner, dueOn: date, visibility: "private" };
const structure = { section: "퇴근 점검", workType: null,
  checklist: ["창문", "조명"].map(title => ({ title, workType: null, childKind: "dot" })) };
const transfer = (id: string, expectedRevision: number) => command({ op: "editDetails", id, childIndex: null,
  expectedRevision, assigneeId: colleague, expectedCoAssigneeIds: [], coAssigneeIds: [] }, manager);

it("preserves original timestamp strings across time zones and excludes a previous assignee's checks", async () => {
  const { id } = await command({ ...base, structure, visibility: "team" });
  await db.exec("set time zone 'Asia/Seoul'");
  try {
    await command({ op: "completeSubtask", id, childIndex: 0, expectedRevision: 1 });
  } finally {
    await db.exec("set time zone 'UTC'");
  }
  const first = await read(id);
  const original = first.completedSubtasks![0].completedAt;
  expect(original).toMatch(/\+09:00$/);
  expect(first.ownCheckTimes).toEqual([original]);
  expect((await read(id, colleague)).ownCheckTimes).toEqual([]);
  expect((await read(id, manager)).ownCheckTimes).toEqual([]);
  await transfer(id, first.revision!);
  const moved = await read(id, colleague);
  expect(moved.completedSubtasks).toEqual(first.completedSubtasks);
  expect(moved.ownCheckTimes).toEqual([]);
  await command({ op: "completeSubtask", id, childIndex: 1, expectedRevision: moved.revision }, colleague);
  const second = await read(id, colleague);
  const finished = second.completedSubtasks!.find(item => item.index === 1)!.completedAt;
  expect(second.ownCheckTimes).toEqual([finished]);
  await command({ op: "reopen", id, childIndex: 1, expectedRevision: second.revision, expectedCompletedAt: finished }, colleague);
  expect((await read(id, colleague)).ownCheckTimes).toEqual([]);
});

it("reports only current daily checks and day completions backed by this actor's receipts", async () => {
  const calendar = { startOn: null, importance: "low", color: null, recurring: true, repeat: "daily" };
  const { id } = await command({ ...base, calendar, structure });
  const set = async (done: boolean, checkIndex?: number, actor = owner) => command({
    op: "setOccurrenceDone", id, date, done, checkIndex, expectedRevision: (await read(id, actor)).revision,
  }, actor);
  await set(true, 0);
  await set(true, 1);
  await set(true);
  const closed = await read(id);
  const checks = Object.values(closed.occurrenceChecks![date]);
  expect(closed.ownCheckTimes.slice().sort()).toEqual([...checks, closed.completedOccurrences![date]].sort());
  await set(false);
  expect((await read(id)).ownCheckTimes.slice().sort()).toEqual(checks.sort());
  await set(false, 0);
  const pending = await read(id);
  expect(pending.ownCheckTimes).toEqual([pending.occurrenceChecks![date][1]]);
  await transfer(id, pending.revision!);
  expect((await read(id, colleague)).ownCheckTimes).toEqual([]);
  await set(true, 0, colleague);
  const updated = await read(id, colleague);
  expect(updated.ownCheckTimes).toEqual([updated.occurrenceChecks![date][0]]);
});

it("offers the author's own directly checked DOT until it is reopened", async () => {
  const caseId = await createDotCase();
  const { id } = await changeDotPlan(owner, saveDotPlan(caseId, { startOn: date, dueOn: date }));
  const mine = async () => (await asActor<{ rows: WorkflowDotPlan[] }>(owner,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'mine',null) result", [project, owner]
  )).rows.find(row => row.id === id)!;
  const set = async (done: boolean) => changeDotPlan(owner, { op: "setDone", id, done, expectedRevision: (await mine()).revision });
  await set(true);
  expect(await mine()).toMatchObject({ assigneeId: null, ownCompletion: true, done: true });
  await set(false);
  expect(await mine()).toMatchObject({ ownCompletion: false, done: false });
});
