import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { DutyDetailsHistoryEntry, SharedDuty } from "../src/shared-staff-duty-api";

import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(openStaffWorkflowDatabase, 30000);
afterAll(() => db.close());

function send(actor: string, command: Record<string, unknown>, request = randomUUID()) {
  return asActor<{id: string; revision: number}>(actor, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project, actor, request, JSON.stringify(command)]);
}
async function task(actor: string, id: string) {
  const snapshot = await asActor<{tasks: SharedDuty[]}>(actor, "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [project, actor]);
  return snapshot.tasks.find(candidate => candidate.id === id);
}
function history(actor: string, id: string) {
  return asActor<{entries: DutyDetailsHistoryEntry[]}>(actor,
    "select public.portal_staff_duty_details_history_v1($1,$2,$3) result", [project, actor, id]);
}
function create(checklist: {title: string; workType: string | null}[] = []) {
  return send(owner, {op: "create", title: "예시 업무", dueOn: null, visibility: "private", assigneeId: owner,
    structure: {section: "기타", workType: null, checklist}});
}

it("applies a parent correction and its team audience atomically, with a single replayable receipt", async () => {
  const {id} = await create();
  const edit = {op: "editDetails", id, childIndex: null, expectedRevision: 1, title: "수정한 업무", visibility: "team",
    dueOn: "2026-12-14", workType: "primary", section: "구매·검수"};
  const request = randomUUID();
  expect(await task(colleague, id)).toBeUndefined();
  const receipt = await send(manager, edit, request);
  expect(receipt).toEqual({id, revision: 2});
  expect(await send(manager, edit, request)).toEqual(receipt);
  expect(await task(colleague, id)).toMatchObject({title: edit.title, visibility: "team", dueOn: edit.dueOn,
    structure: {section: edit.section, workType: edit.workType}});
  const log = await db.query("select actor_id,changed,change_details from portal_private.staff_duty_requests where request_id=$1", [request]);
  expect(log.rows).toMatchObject([{actor_id: manager, changed: true, change_details: {revision: 2,
    before: {sharedTeam: null, title: "예시 업무"}, after: {sharedTeam: "교육팀", title: edit.title}}}]);
  await expect(send(manager, {...edit, title: "다른 수정"}, request)).rejects.toThrow("staff_duty_request_conflict");
  await expect(send(owner, edit)).rejects.toThrow("staff_duty_revision_conflict");
  const unchanged = await send(owner, {op: "editDetails", id, childIndex: null, expectedRevision: 2, workType: "primary"});
  expect(unchanged.revision).toBe(2);
  const audit = await history(owner, id);
  expect(audit.entries).toHaveLength(1);
  expect(audit.entries[0]).toMatchObject({actorName: "관리자", revision: 2, before: {sharedTeam: null, childIndex: null},
    after: {sharedTeam: "교육팀", childIndex: null}});
  expect(Date.parse(audit.entries[0].recordedAt)).toBeGreaterThan(0);
  await expect(history(colleague, id)).rejects.toMatchObject({code: "42501"});
  const correction = {op: "editDetails", id, childIndex: null, expectedRevision: 2, visibility: "private"};
  await expect(send(colleague, correction)).rejects.toThrow("staff_duty_task_unavailable");
  await expect(send(owner, {...correction, section: "등록되지 않은 분류"})).rejects.toThrow("staff_duty_section_unavailable");
  expect((await task(colleague, id))?.revision).toBe(2);
  await db.query(`insert into portal_private.staff_workflow_procedures(project_id,domain_key,section,category,revision,steps)
    values ($1,'fixture','교육 행사','event',1,'[{}]')`, [project]);
  await send(owner, {...correction, section: "교육 행사"});
  expect(await task(colleague, id)).toBeUndefined();
  expect((await history(manager, id)).entries.map(entry => entry.revision)).toEqual([3, 2]);
  expect(await task(owner, id)).toMatchObject({revision: 3, visibility: "private", structure: {section: "교육 행사"}});
});

it("keeps a completed checklist and parent intact while correcting descriptions and clearing an inherited category override", async () => {
  const {id} = await create([{title: "하위 하나", workType: "primary"}, {title: "하위 둘", workType: null}]);
  const child = {op: "editDetails", id, childIndex: 0, expectedRevision: 1};
  await send(owner, {...child, section: "행사·홍보", workType: "secondary"});
  await send(owner, {op: "completeSubtask", id, childIndex: 0, expectedRevision: 2});
  const firstCompleted = (await task(owner, id))!.completedSubtasks;
  await send(manager, {...child, expectedRevision: 3, section: null, title: "수정한 하위 업무"});
  const afterChild = (await task(owner, id))!;
  expect(afterChild.completedSubtasks).toEqual(firstCompleted);
  expect(afterChild.structure!.checklist).toEqual([{title: "수정한 하위 업무", workType: "secondary"}, {title: "하위 둘", workType: null}]);
  await expect(send(owner, {...child, expectedRevision: 4, visibility: "team"})).rejects.toThrow("staff_duty_invalid_command");
  await send(owner, {op: "completeSubtask", id, childIndex: 1, expectedRevision: 4});
  const closed = (await task(owner, id))!;
  expect(closed.completedAt).toBeTruthy();
  await db.query(`insert into portal_private.staff_workflow_cases(project_id,id,category,year,mode,basis_version,status,outcome,updated_at)
    values ($1,$2,'general',2026,'new','general-v1','closed','완료',$3)`, [project, id, closed.completedAt]);
  const workflow = () => db.query("select * from portal_private.staff_workflow_cases where project_id=$1 and id=$2", [project, id]);
  const closedWorkflow = (await workflow()).rows[0];
  const parent = {op: "editDetails", id, childIndex: null, expectedRevision: 5};
  await expect(send(owner, {...parent, dueOn: "2026-12-20", title: "무시할 수정"})).rejects.toThrow("staff_duty_already_completed");
  await expect(send(manager, {...parent, visibility: "team"})).rejects.toThrow("staff_duty_already_completed");
  await send(manager, {...parent, section: "공통 업무", workType: "primary", title: "정정된 업무"});
  const corrected = (await task(owner, id))!;
  expect((await workflow()).rows[0]).toEqual(closedWorkflow);
  expect(corrected).toMatchObject({id, revision: 6, title: "정정된 업무", completedAt: closed.completedAt, dueOn: null, visibility: "private",
    completedSubtasks: closed.completedSubtasks, structure: {section: "공통 업무", workType: "primary", checklist: closed.structure!.checklist}});
});

it("keeps a legacy unstructured task's inferred category and title limit when renaming it", async () => {
  const {id} = await send(owner, {op: "create", title: "행사 준비", dueOn: null, visibility: "private", assigneeId: owner});
  expect((await task(owner, id))?.structure).toBeUndefined();
  const edit = {op: "editDetails", id, childIndex: null, expectedRevision: 1};
  await expect(send(owner, {...edit, title: "일".repeat(201)})).rejects.toThrow("staff_duty_invalid_command");
  await send(owner, {...edit, title: "최종 확인"});
  expect(await task(owner, id)).toMatchObject({id, revision: 2, title: "최종 확인",
    structure: {section: "행사·홍보", workType: null, checklist: []}});
});

it("preserves the saved default color when older clients update the calendar", async () => {
  const {id} = await create();
  const calendar = {startOn: null, importance: "normal", recurring: false, color: "#876543"};
  const update = {op: "setCalendar", id, expectedRevision: 1};
  await send(owner, {...update, calendar: {...calendar, defaultColor: "#123abc"}});
  expect(await send(owner, {...update, expectedRevision: 2, calendar})).toEqual({id, revision: 2});
  await send(owner, {...update, expectedRevision: 2, calendar: {...calendar, color: null, recurring: true}});
  expect(await task(owner, id)).toMatchObject({revision: 3,
    calendar: {...calendar, color: null, recurring: true, defaultColor: "#123ABC"}});
});

it("schedules only the selected child and preserves dates, sibling completion, and assignment on reload", async () => {
  const calendar = {startOn: "2026-12-10", importance: "high", recurring: false, color: "#123ABC", defaultColor: "#456DEF"};
  const checklist = [{title: "일정 이동", workType: "primary"}, {title: "이미 완료", workType: null}, {title: "미정 예정", workType: "secondary"}];
  const {id} = await send(owner, {op: "create", title: "동명 업무", dueOn: "2026-12-12", visibility: "team", assigneeId: owner,
    structure: {section: "공통 업무", workType: null, checklist}, calendar});
  const {id: otherId} = await send(owner, {op: "create", title: "동명 업무", dueOn: "2026-12-12", visibility: "private", assigneeId: owner,
    structure: {section: "구매·검수", workType: null, checklist}});
  const other = await task(owner, otherId);
  await send(owner, {op: "completeSubtask", id, childIndex: 1, expectedRevision: 1});
  const before = (await task(owner, id))!;
  const schedule = {startOn: "2026-12-14", dueOn: "2026-12-14", recurring: true, repeat: "daily"};
  const command = {op: "setSchedule", id, childIndex: 0, expectedRevision: 2, schedule};
  const request = randomUUID();
  await expect(send(colleague, command)).rejects.toMatchObject({code: "42501"});
  const rpc = "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result";
  await expect(asActor(owner, rpc, [randomUUID(), owner, request, JSON.stringify(command)])).rejects.toMatchObject({code: "42501"});
  await expect(asActor(colleague, rpc, [project, owner, request, JSON.stringify(command)])).rejects.toMatchObject({code: "42501"});
  await expect(send(owner, {...command, childIndex: 1})).rejects.toThrow("staff_duty_subtask_completed");
  await expect(send(owner, {...command, childIndex: 3})).rejects.toThrow("staff_duty_invalid_structure");
  await expect(send(owner, {...command, schedule: {...schedule, startOn: "2026-12-15"}})).rejects.toThrow("staff_duty_invalid_schedule");
  await expect(send(owner, {...command, schedule: {...schedule, dueOn: "2026-02-29"}})).rejects.toThrow("staff_duty_invalid_schedule");
  await expect(send(owner, {...command, schedule: {...schedule, recurring: false}})).rejects.toThrow("staff_duty_invalid_schedule");
  await expect(send(owner, {...command, schedule: {...schedule, startOn: null, dueOn: null}})).rejects.toThrow("staff_duty_invalid_schedule");
  await expect(send(owner, {...command, schedule: {...schedule, repeat: "yearly"}})).rejects.toThrow("staff_duty_invalid_schedule");
  expect(await send(owner, command, request)).toEqual({id, revision: 3});
  expect(await send(owner, command, request)).toEqual({id, revision: 3});
  await expect(send(owner, {...command, childIndex: 2}, request)).rejects.toThrow("staff_duty_request_conflict");
  await expect(send(owner, {...command, childIndex: 2})).rejects.toThrow("staff_duty_revision_conflict");
  const after = (await task(owner, id))!;
  expect(after).toEqual({...before, revision: 3, structure: {...before.structure,
    checklist: [{...checklist[0], schedule}, checklist[1], checklist[2]]}});
  expect(await task(colleague, id)).toEqual(after);
  expect(await task(owner, otherId)).toEqual(other);
  expect(await send(owner, {...command, expectedRevision: 3})).toEqual({id, revision: 3});

  const undated = {startOn: null, dueOn: null, recurring: false};
  await send(manager, {...command, childIndex: 2, expectedRevision: 3, schedule: undated});
  await send(owner, {op: "renameSubtask", id, childIndex: 0, expectedRevision: 4, title: "옮긴 일정"});
  const edited = (await task(owner, id))!;
  expect(edited.structure?.checklist).toEqual([
    {...checklist[0], title: "옮긴 일정", schedule}, checklist[1], {...checklist[2], schedule: undated},
  ]);
  expect(edited.completedSubtasks).toEqual(before.completedSubtasks);
  await send(owner, {op: "completeSubtask", id, childIndex: 0, expectedRevision: 5});
  await send(owner, {op: "completeSubtask", id, childIndex: 2, expectedRevision: 6});
  await expect(send(manager, {...command, childIndex: null, expectedRevision: 7})).rejects.toThrow("staff_duty_already_completed");
});

it("moves a parent date range atomically without resetting its appearance or scheduled child", async () => {
  const calendar = {startOn: "2026-12-10", importance: "low", recurring: false, color: "#654321", defaultColor: "#ABCDEF"};
  const childSchedule = {startOn: null, dueOn: "2026-12-15", recurring: true, repeat: "monthly"};
  const checklist = [{title: "개별 일정", workType: null, schedule: childSchedule}];
  const {id} = await send(owner, {op: "create", title: "일정 포함 업무", dueOn: "2026-12-12", visibility: "private", assigneeId: owner,
    structure: {section: "기타", workType: null, checklist}, calendar});
  const move = {op: "setSchedule", id, childIndex: null, expectedRevision: 1};
  const schedule = {startOn: "2026-12-03", dueOn: "2026-12-05", recurring: true, repeat: "weekly"};
  expect(await send(manager, {...move, schedule})).toEqual({id, revision: 2});
  expect(await task(owner, id)).toMatchObject({revision: 2, dueOn: schedule.dueOn, calendar: {...calendar,
    startOn: schedule.startOn, recurring: schedule.recurring, repeat: schedule.repeat}, structure: {checklist}});
  const legacyAppearance = {startOn: schedule.startOn, importance: "high", color: "#789ABC", recurring: true};
  const appearanceEdit = {op: "setCalendar", id, expectedRevision: 2, calendar: legacyAppearance};
  const appearanceRequest = randomUUID();
  expect(await send(owner, appearanceEdit, appearanceRequest)).toEqual({id, revision: 3});
  expect(await task(owner, id)).toMatchObject({revision: 3, calendar: {...legacyAppearance, repeat: "weekly", defaultColor: "#ABCDEF"}});
  const clear = {...move, expectedRevision: 3, schedule: {startOn: schedule.startOn, dueOn: schedule.dueOn, recurring: false}};
  expect(await send(owner, clear)).toEqual({id, revision: 4});
  const cleared = (await task(owner, id))!;
  expect(cleared.structure?.checklist).toEqual(checklist);
  expect(cleared.calendar).toEqual({...legacyAppearance, recurring: false, defaultColor: "#ABCDEF"});
  expect(await send(owner, {...clear, expectedRevision: 4})).toEqual({id, revision: 4});
  expect(await send(owner, appearanceEdit, appearanceRequest)).toEqual({id, revision: 3});
  expect(await task(owner, id)).toEqual(cleared);
});

it("lets an older date editor clear the last repeat anchor without clearing the marker or appearance", async () => {
  const calendar = {startOn: null, importance: "normal", recurring: true, color: "#123456"};
  const {id} = await send(owner, {op: "create", title: "반복 업무", dueOn: "2026-12-10", visibility: "private", assigneeId: owner,
    calendar: {...calendar, repeat: "monthly"}});
  await send(owner, {op: "editDetails", id, childIndex: null, expectedRevision: 1, dueOn: null});
  expect(await task(owner, id)).toMatchObject({dueOn: null, revision: 2});
  expect((await task(owner, id))?.calendar).toEqual(calendar);
  await expect(send(owner, {op: "setCalendar", id, expectedRevision: 2, calendar: {...calendar, repeat: "monthly"}}))
    .rejects.toThrow("staff_duty_invalid_schedule");
  expect(await send(owner, {op: "setCalendar", id, expectedRevision: 2, calendar})).toEqual({id, revision: 2});
});
