import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

type Presence = { childIndex: number | null; date: string; visible: boolean };
type Source = { taskId: string; itemId: string | null; childItemIds?: (string | null)[]; quickPlacement?: true };
type TestTask = {
  id: string; revision: number; dueOn: string | null; completedAt: string | null; datePresence?: Presence[];
  completedSubtasks: {index: number}[]; boardSource?: Source;
  structure?: {checklist: {title: string; workType: string | null}[]};
};

const commandRpc = "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result";
const checklist = [{title: "첫 작업", workType: null}, {title: "다음 작업", workType: "primary"}];
const section = "공통 업무";
const create = (args: Record<string, unknown> = {}) => ({
  op: "create", title: "테스트 업무", assigneeId: owner, visibility: "private", dueOn: "2026-12-31", ...args,
});
function send(actor: string, command: Record<string, unknown>, request = randomUUID()) {
  return asActor<{id: string; revision?: number}>(actor, commandRpc, [project, actor, request, JSON.stringify(command)]);
}
async function read(actor: string, id: string) {
  const snapshot = await asActor<{tasks: TestTask[]}>(actor,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [project, actor]);
  return snapshot.tasks.find(candidate => candidate.id === id);
}
const setPresence = (id: string, childIndex: number | null, date: string, visible: boolean, expectedRevision: number) =>
  ({op: "setDatePresence", id, childIndex, date, visible, expectedRevision});

beforeAll(async () => {
  await openStaffWorkflowDatabase();
  const plan = {
    version: 6, year: 2026,
    roles: ["director", "administration-lead", "education-lead", "lifelong-educator", "new-staff"].map(id =>
      ({id, title: id, subtitle: ""})),
    domains: [], progress: [], instructions: [], handoffs: [], tips: [],
    tasks: [{id: "parent", title: "기관 업무", roleId: "lifelong-educator", domainId: null,
      origin: {kind: "manual", title: "", role: ""}, workType: "primary", schedule: {kind: "none", dueDate: null},
      scheduleVersion: 1, checklist: checklist.map((child, index) => ({...child, id: "child" + index, schedule: null}))}],
  };
  await asActor(manager, "select public.portal_staff_duty_board_save_v1($1,$2,$3,$4,$5) result",
    [project, manager, null, randomUUID(), JSON.stringify(plan)]);
}, 30000);
afterAll(() => db.close());

it("changes one day idempotently without rewriting the repeat cadence or granting team edit access", async () => {
  const calendar = {startOn: "2026-12-01", recurring: true, repeat: "weekly", importance: "normal", color: null};
  const {id} = await send(owner, create({calendar, visibility: "team", structure: {section, workType: null, checklist}}));
  const day = setPresence(id, 0, "2026-12-08", false, 1);
  expect(await read(colleague, id)).toMatchObject({revision: 1});
  await expect(send(colleague, day)).rejects.toMatchObject({code: "42501"});
  await expect(send(owner, {...day, date: "2026-02-30"})).rejects.toThrow("staff_duty_invalid_command");
  const request = randomUUID();
  expect(await send(owner, day, request)).toEqual({id, revision: 2});
  expect(await send(owner, day, request)).toEqual({id, revision: 2});
  await expect(send(owner, {...day, visible: true}, request)).rejects.toThrow("staff_duty_request_conflict");
  await expect(send(owner, {...day, visible: true})).rejects.toThrow("staff_duty_revision_conflict");
  expect(await send(manager, {...day, expectedRevision: 2})).toEqual({id, revision: 2});
  await send(manager, setPresence(id, null, "2026-12-09", true, 2));
  const saved = await read(owner, id);
  expect(saved).toMatchObject({revision: 3, dueOn: "2026-12-31", calendar, datePresence: [
    {childIndex: 0, date: "2026-12-08", visible: false},
    {childIndex: null, date: "2026-12-09", visible: true},
  ]});
  expect(await read(colleague, id)).toEqual(saved);

  await send(owner, {op: "completeSubtask", id, childIndex: 0, expectedRevision: 3});
  await expect(send(manager, setPresence(id, 0, "2026-12-08", true, 4))).rejects.toThrow("staff_duty_subtask_completed");
  expect(await read(owner, id)).toMatchObject({completedSubtasks: [{index: 0}], datePresence: saved?.datePresence});
  await send(owner, {op: "completeSubtask", id, childIndex: 1, expectedRevision: 4});
  await expect(send(manager, setPresence(id, null, "2026-12-09", false, 5))).rejects.toThrow("staff_duty_already_completed");
});

it("preserves a sibling's date override and immutable source when its index changes", async () => {
  const boardSource = {taskId: "parent", itemId: null, childItemIds: ["child0", "child1"]};
  const {id} = await send(owner, create({boardSource, structure: {section, workType: null, checklist}}));
  await send(owner, setPresence(id, 0, "2026-12-06", false, 1));
  await send(owner, setPresence(id, 1, "2026-12-07", true, 2));
  await send(owner, setPresence(id, null, "2026-12-07", true, 3));
  await send(owner, {op: "delete", id, childIndex: 0, expectedRevision: 4});
  await send(owner, {op: "addSubtask", id, title: "새 작업", workType: null, expectedRevision: 5});
  expect(await read(owner, id)).toMatchObject({
    structure: {checklist: [checklist[1], {title: "새 작업", workType: null}]},
    boardSource: {...boardSource, childItemIds: ["child1", null]}, datePresence: [
      {childIndex: 0, date: "2026-12-07", visible: true},
      {childIndex: null, date: "2026-12-07", visible: true},
    ],
  });
  const legacySetting = {startOn: null, color: "#876543", recurring: false, importance: "normal"};
  await send(owner, {op: "setCalendar", id, calendar: legacySetting, expectedRevision: 6});
  expect(await read(owner, id)).toMatchObject({boardSource: {...boardSource, childItemIds: ["child1", null]}});
});

it("reuses an active quick placement by source, supports different dates, and keeps explicit new rounds independent", async () => {
  const boardSource = {taskId: "parent", itemId: "child0", quickPlacement: true};
  const first = create({boardSource, dueOn: "2026-12-11"});
  const otherDate = create({boardSource, dueOn: "2026-12-14"});
  const request = randomUUID();
  const {id} = await send(owner, first, request);
  expect(await send(owner, first, request)).toEqual({id});
  expect(await send(owner, first)).toEqual({id});
  expect((await read(owner, id))?.revision).toBe(1);
  expect(await send(owner, otherDate)).toEqual({id});
  await send(owner, setPresence(id, null, "2026-12-11", false, 2));
  expect(await read(owner, id)).toMatchObject({
    dueOn: first.dueOn, boardSource, revision: 3,
    datePresence: expect.arrayContaining([
      {childIndex: null, date: "2026-12-11", visible: false},
      {childIndex: null, date: "2026-12-14", visible: true},
    ]),
  });
  expect(await read(colleague, id)).toBeUndefined();
  const round = await send(owner, create({boardSource: {taskId: "parent", itemId: "child0"}}));
  expect(round.id).not.toBe(id);
  await send(owner, {op: "complete", id});
  const afterCompleted = await send(owner, first);
  expect(afterCompleted.id).not.toBe(id);
  expect((await read(owner, id))?.completedAt).toBeTruthy();
});

it("rejects unknown and mismatched board source IDs while legacy tasks stay writable", async () => {
  for (const boardSource of [
    {taskId: "missing", itemId: null},
    {taskId: "parent", itemId: "missing"},
    {taskId: "parent", itemId: 1},
    {taskId: "parent", itemId: null, childItemIds: ["child0", "child0"]},
    {taskId: "parent", itemId: null, childItemIds: ["child0"]},
    {taskId: "parent", itemId: "child0", childItemIds: [null, null]},
    {taskId: "parent", itemId: null, quickPlacement: false},
  ]) await expect(send(owner, create({boardSource, structure: {section, workType: null, checklist}})))
    .rejects.toThrow("staff_duty_board_source_unavailable");
  await expect(send(owner, create({dueOn: null, boardSource: {taskId: "parent", itemId: null, quickPlacement: true}})))
    .rejects.toThrow("staff_duty_invalid_schedule");
  const {id} = await send(owner, create());
  expect(await read(owner, id)).not.toHaveProperty("boardSource");
  expect(await read(owner, id)).not.toHaveProperty("datePresence");
  const rights = await db.query<{can_update: boolean; can_call: boolean}>(`
    select has_column_privilege('authenticated','portal_private.staff_duty_tasks','date_presence','UPDATE') can_update,
      has_function_privilege('anon','public.portal_staff_duty_command_v1(uuid,uuid,uuid,jsonb)','EXECUTE') can_call`);
  expect(rights.rows).toEqual([{can_update: false, can_call: false}]);
});
