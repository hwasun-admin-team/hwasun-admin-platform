import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  stepsFromWorkflowCase, workflowProcedures, type WorkflowDetails, type WorkflowProcedureTemplate, type WorkflowStepDefinition,
} from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(openStaffWorkflowDatabase, 30000);
afterAll(() => db.close());

const general = workflowProcedures.general;
const duty = {op: "create", title: "예시 업무", assigneeId: owner, dueOn: null, visibility: "team"};
const dot = {key: "list", title: "준비물 확인", important: true, done: false, evidenceHint: "확인서"};
const plan = {estimatedMinutes: 40, subtasks: [dot]};
type Command = Record<string, unknown>;
type Receipt = {id: string; revision: number};

function command(body: Command, actor: string = owner, request = randomUUID()) {
  return asActor<Receipt>(actor, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, actor, request, JSON.stringify(body)]);
}
function dutyCommand(body: Command) {
  return asActor<Receipt>(owner, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), JSON.stringify(body)]);
}
function detail(id: string, actor: string = owner) {
  return asActor<WorkflowDetails>(actor, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, actor, id]);
}
function create(steps: readonly WorkflowStepDefinition[] = general.steps, options: Command = {}) {
  return command({op: "create", task: duty, category: "general", year: 2026, mode: "new", sourceCaseId: null,
    basisVersion: general.version, steps, ...options});
}
function timeline(id: string, expectedRevision: number, action: string, stepKey: string, fields: Command = {}) {
  return {op: "editTimeline", id, expectedRevision, action, stepKey, ...fields};
}
function step(id: string, expectedRevision: number, stepKey: string, status: string) {
  return command({op: "step", id, expectedRevision, stepKey, status, note: "", followUpOn: null});
}
function publish(section: string, steps: WorkflowStepDefinition[]) {
  const procedure = {domainKey: randomUUID(), section, category: "general", expectedRevision: 0, steps};
  return asActor<WorkflowProcedureTemplate>(manager, "select public.portal_staff_workflow_procedure_save_v1($1,$2,$3) result",
    [project, manager, JSON.stringify(procedure)]);
}

it("starts new general plans and unattached calendar duties with the same three required stages", async () => {
  const expected = [
    {key: "prepare", title: "준비", requirement: "required"},
    {key: "run", title: "진행", requirement: "required"},
    {key: "evidence", title: "결과", requirement: "required"},
  ];
  expect(stepsFromWorkflowCase("general")).toEqual(expected);
  const fresh = await create();
  const existing = await dutyCommand(duty);
  const attach = {op: "attach", dutyId: existing.id, category: "general", year: 2026};
  await command(attach);
  for (const id of [fresh.id, existing.id]) {
    expect((await detail(id)).case.steps.map(({key, title, requirement}) => ({key, title, requirement}))).toEqual(expected);
  }

  await command(timeline(existing.id, 1, "update", "run", {title: "현장 점검", estimatedMinutes: null, subtasks: []}));
  await command(attach);
  const saved = (await detail(existing.id)).case;
  expect(saved.steps[1].title).toBe("현장 점검");
  expect(stepsFromWorkflowCase("general", saved)[1].title).toBe("현장 점검");
});

it("attaches only the chosen same-name duty and preserves its procedure on repeated confirmation", async () => {
  const selected = await dutyCommand(duty);
  const sameName = await dutyCommand(duty);
  const attach = {op:"attach", dutyId:selected.id, category:"general", year:2026};
  const request = randomUUID();
  await expect(command(attach, colleague)).rejects.toMatchObject({code:"42501"});
  const receipt = await command(attach, owner, request);
  expect(await command(attach, owner, request)).toEqual(receipt);
  expect(await command(attach)).toEqual(receipt);
  await expect(command({...attach, dutyId:sameName.id}, owner, request)).rejects.toMatchObject({code:"40001"});
  const cases = await db.query("select id,revision from portal_private.staff_workflow_cases where id in ($1,$2)",
    [selected.id, sameName.id]);
  expect(cases.rows).toEqual([{id:selected.id,revision:1}]);
  const saved = await detail(selected.id);
  expect(saved.case.steps.map(s => s.title)).toEqual(general.steps.map(s => s.title));
  expect(saved.history.filter(event => event.action === "create")).toHaveLength(1);
});

it("reuses renamed inspection stages without restoring removed nonmandatory steps", async () => {
  const inspection = workflowProcedures.inspection;
  const steps = inspection.steps.filter(step => step.key !== "exceptions").map(step =>
    step.key === "inspect" ? { ...step, title: "전자 교구 수량 확인" } : step);
  const { id } = await create(steps, { category: "inspection", basisVersion: inspection.version });
  const source = (await detail(id)).case;
  const copy = stepsFromWorkflowCase("inspection", source);
  expect(copy.map(step => step.title)).toEqual(steps.map(step => step.title));
  expect(stepsFromWorkflowCase("inspection", { ...source, steps: source.steps.slice(1) }).map(step => step.key))
    .toEqual(["inspect", "evidence", "prepare"]);
});

it("edits and removes unused stages as the assignee, preserving order, revision, audit and retired keys", async () => {
  const {id} = await create([...general.steps, {key: "middle", title: "임시 단계", requirement: "conditional"},
    {key: "last", title: "마지막 단계", requirement: "optional"}]);
  const add = timeline(id, 1, "add", "extra", {title: "현장 확인", ...plan});
  expect((await detail(id, colleague)).canEdit).toBe(false);
  await expect(command(add, colleague)).rejects.toMatchObject({code: "42501"});
  const key = randomUUID();
  expect(await command(add, owner, key)).toEqual({id, revision: 2});
  expect(await command(add, owner, key)).toEqual({id, revision: 2});
  await expect(command({...add, title: "다른 요청"}, owner, key)).rejects.toMatchObject({code: "40001"});
  await expect(command(timeline(id, 1, "update", "extra", {title: "충돌", ...plan}))).rejects.toMatchObject({code: "40001"});
  const edit = timeline(id, 2, "update", "extra", {title: "현장 확인 수정", estimatedMinutes: 10080, subtasks: [dot]});
  for (const invalid of [
    {estimatedMinutes: 10081}, {estimatedMinutes: 0}, {estimatedMinutes: 1.5}, {title: "일".repeat(201)},
    {subtasks: [dot, dot]}, {subtasks: [{...dot, important: "true"}]},
    {subtasks: [{...dot, evidenceHint: "가".repeat(201)}]}, {subtasks: [{...dot, evidenceHint: true}]},
    {subtasks: Array.from({length: 21}, (_, i) => ({...dot, key: "d" + i}))},
  ]) await expect(command({...edit, ...invalid})).rejects.toMatchObject({code: "22023"});
  expect(await command(edit, manager)).toEqual({id, revision: 3});
  const updated = await detail(id);
  expect(updated.case.steps.at(-1)).toMatchObject({key: "extra", title: "현장 확인 수정", estimatedMinutes: 10080, subtasks: [dot]});
  expect(updated.history.filter(event => event.action === "editTimeline").map(event => event.stepKey)).toEqual(["extra", "extra"]);
  await expect(command(timeline(id, 3, "remove", "prepare"))).rejects.toThrow("staff_workflow_timeline_protected");
  const removal = timeline(id, 3, "remove", "extra");
  const removalRequest = randomUUID();
  expect(await command(removal, owner, removalRequest)).toEqual({id, revision: 4});
  expect(await command(removal, owner, removalRequest)).toEqual({id, revision: 4});
  await expect(command({...add, expectedRevision: 4})).rejects.toThrow("staff_workflow_invalid_steps");
  await command(timeline(id, 4, "remove", "middle"));
  const remaining = await detail(id);
  expect(remaining.case.steps.map(row => row.key)).toEqual([...general.steps.map(row => row.key), "last"]);
  expect(remaining.history.filter(event => event.action === "editTimeline").map(event => event.stepKey))
    .toEqual(["extra", "extra", "extra", "middle"]);
});

it("preserves the required stage and its approved exception when a timeline edit is attempted", async () => {
  const {id} = await create();
  await command({op: "approveSkip", id, expectedRevision: 1, stepKey: "prepare", note: "기존 자료로 대체"}, manager);
  const approved = await detail(id);
  expect(approved.case.steps.find(s => s.key === "prepare")?.status).toBe("skipped");
  await expect(command(timeline(id, 2, "update", "prepare", {title: "변경된 단계", ...plan})))
    .rejects.toThrow("staff_workflow_approved_step_locked");
  expect(await detail(id)).toEqual(approved);
});

it("keeps the submitted-material requirement on old-client updates and accepts an intentional clear", async () => {
  const {id} = await create();
  await command(timeline(id, 1, "update", "prepare", {title: "준비", ...plan}));
  const {evidenceHint, ...legacyDot} = dot;
  await command(timeline(id, 2, "update", "prepare", {title: "준비", estimatedMinutes: 40, subtasks: [{...legacyDot, done: true}]}));
  expect((await detail(id)).case.steps[0].subtasks?.[0]).toMatchObject({ evidenceHint, done: true });
  await command(timeline(id, 3, "update", "prepare", {title: "준비", estimatedMinutes: 40, subtasks: [{...dot, evidenceHint: ""}]}));
  expect((await detail(id)).case.steps[0].subtasks?.[0].evidenceHint).toBe("");
});

it("protects pending stages with a previous status event, completed child, or uncommitted file reservation", async () => {
  const optional = (key: string) => ({key, title: key, requirement: "optional" as const});
  const {id} = await create([...general.steps, optional("used"), optional("upload"), optional("checked")]);
  await step(id, 1, "used", "active");
  await step(id, 2, "used", "pending");
  await command(timeline(id, 3, "update", "checked", {title: "체크 항목", estimatedMinutes: null, subtasks: [{...dot, done: true}]}));
  const receipt = await asActor<{file: unknown}>(owner,
    "select public.portal_staff_workflow_file_prepare_v1($1,$2,$3,$4,'material','upload','example.pdf','application/pdf',4,$5) result",
    [project, owner, id, randomUUID(), "a".repeat(64)]);
  expect(receipt.file).toBeNull();
  for (const key of ["used", "upload", "checked"]) {
    await expect(command(timeline(id, 4, "remove", key))).rejects.toThrow("staff_workflow_timeline_protected");
  }
  const final = await detail(id);
  expect(final.case.revision).toBe(4);
  const checked = final.case.steps.find(row => row.key === "checked");
  expect(checked?.subtasks?.[0].done).toBe(true);
  expect(checked).not.toHaveProperty("estimatedMinutes");
});

it("publishes stage plans and copies them through template and attach without removing a sole optional stage", async () => {
  const section = "현장 준비";
  const template = await publish(section, [{key: "only", title: "반입 확인", requirement: "optional", hint: "도착 시간 확인", ...plan}]);
  expect(template.steps[0]).toMatchObject(plan);
  const start = await create(template.steps, {mode: "template", basisVersion: "board-v1", templateId: template.id, templateRevision: template.revision});
  expect((await detail(start.id)).case.steps[0]).toMatchObject({key: "only", ...plan, hint: "도착 시간 확인"});
  await expect(command(timeline(start.id, 1, "remove", "only"))).rejects.toThrow("staff_workflow_timeline_protected");
  const existing = await dutyCommand({...duty, structure: {section, workType: null, checklist: []}});
  const attached = await command({op: "attach", dutyId: existing.id, category: "general", year: 2026});
  expect((await detail(attached.id)).case.steps[0]).toMatchObject({key: "only", ...plan, hint: "도착 시간 확인"});
});

it("resets prior DOT completion when repeating or adapting a closed occurrence without modifying the original", async () => {
  const initial = general.steps.map((stage, i) => i === 0 ? {...stage, ...plan} : stage);
  const {id} = await create(initial);
  expect((await detail(id)).case.steps[0]).toMatchObject(plan);
  await command(timeline(id, 1, "update", "prepare", {title: initial[0].title, estimatedMinutes: 40, subtasks: [{...dot, done: true}]}));
  let revision = 2;
  for (const stage of initial) revision = (await step(id, revision, stage.key, "done")).revision;
  await dutyCommand({op: "complete", id});
  const closed = await command({op: "finish", id, expectedRevision: revision, outcome: "확인 완료"});
  const source = (await detail(id)).case;
  expect(source.status).toBe("closed");
  await expect(command(timeline(id, closed.revision, "update", "prepare", {title: "수정", ...plan}))).rejects.toThrow("staff_workflow_case_closed");
  const plannedSteps = stepsFromWorkflowCase("general", source);
  for (const mode of ["repeat", "adapt"]) {
    // Older clients send only the three original definition fields.
    const steps = mode === "adapt" ? plannedSteps.map(({key, title, requirement}) => ({key, title, requirement})) : plannedSteps;
    const upcoming = await create(steps, {sourceCaseId: id, mode});
    expect((await detail(upcoming.id)).case.steps[0]).toMatchObject({key: "prepare", status: "pending", ...plan});
  }
  expect((await detail(id)).case.steps[0].subtasks?.[0].done).toBe(true);
});

it("moves real stages in both directions at full capacity and keeps all linked work, history, and permission checks", async () => {
  const stages = [...general.steps, ...Array.from({length: 27}, (_, i) =>
    ({key: "stage" + i, title: "단계 " + i, requirement: "optional" as const}))];
  const {id} = await create(stages);
  await command(timeline(id, 1, "update", "prepare", {title: "조사", ...plan}));
  await step(id, 2, "prepare", "done");
  const request = timeline(id, 3, "move", "prepare", {position: 30});
  await expect(command(request, colleague)).rejects.toMatchObject({code: "42501"});
  const key = randomUUID();
  expect(await command(request, owner, key)).toEqual({id, revision: 4});
  expect(await command(request, owner, key)).toEqual({id, revision: 4});
  await expect(command({...request, position: 2}, owner, key)).rejects.toMatchObject({code: "40001"});
  await expect(command(request)).rejects.toMatchObject({code: "40001"});
  const moved = await detail(id, colleague);
  expect(moved.case.steps.map(s => s.key)).toEqual([...stages.slice(1).map(s => s.key), "prepare"]);
  expect(moved.case.steps.at(-1)).toMatchObject({key: "prepare", title: "조사", status: "done", ...plan});
  expect(moved.history.find(e => e.note.includes("1 → 30"))).toMatchObject({stepKey: "prepare", actorName: "담당자"});
  await expect(command(timeline(id, 4, "move", "prepare", {position: 31}))).rejects.toMatchObject({code: "22023"});
  await command(timeline(id, 4, "move", "prepare", {position: 1}), manager);
  expect((await detail(id)).case.steps.map(s => s.key)).toEqual(stages.map(s => s.key));
});

it("edits requirement with a title, preserves it for legacy editors, and retains approved exceptions", async () => {
  const {id} = await create();
  const add = timeline(id, 1, "add", "review", {title: "검토", ...plan, requirement: "required"});
  await command(add);
  await command(timeline(id, 2, "update", "review", {title: "준비", ...plan}));
  expect((await detail(id)).case.steps.at(-1)?.requirement).toBe("required");
  await command(timeline(id, 3, "update", "review", {title: "신청", ...plan, requirement: "optional"}));
  const changed = (await detail(id, colleague)).case.steps.at(-1);
  expect(changed).toMatchObject({title: "신청", requirement: "optional", ...plan});
  await expect(command(timeline(id, 4, "update", "review", {title: "신청", ...plan, requirement: null}))).rejects.toMatchObject({code: "22023"});
  await expect(command(timeline(id, 4, "move", "review", {position: 5}))).rejects.toMatchObject({code: "22023"});
  await command({op: "approveSkip", id, expectedRevision: 4, stepKey: "prepare", note: "관리자 승인"}, manager);
  await expect(command(timeline(id, 5, "update", "prepare", {title: "정정", ...plan, requirement: "optional"})))
    .rejects.toThrow("staff_workflow_approved_step_locked");
});

it("reuses the saved requirement of a baseline stage without changing the defaults for brand-new plans", async () => {
  const {id} = await create();
  const changed = {title: "회차별 선택", requirement: "optional" as const, estimatedMinutes: null, subtasks: []};
  let {revision} = await command(timeline(id, 1, "update", "run", changed));
  for (const key of ["prepare", "evidence"]) revision = (await step(id, revision, key, "done")).revision;
  await dutyCommand({op: "complete", id});
  await command({op: "finish", id, expectedRevision: revision, outcome: "완료"});
  const copied = stepsFromWorkflowCase("general", (await detail(id)).case);
  expect(copied.find(s => s.key === "run")?.requirement).toBe("optional");
  for (const mode of ["repeat", "adapt"]) {
    const next = await create(copied, {mode, sourceCaseId: id});
    expect((await detail(next.id)).case.steps.find(s => s.key === "run")?.requirement).toBe("optional");
  }
  await expect(create(copied)).rejects.toThrow("staff_workflow_baseline_required");
  await expect(create(copied.map(s => s.key === "prepare" ? {...s, requirement: "optional" as const} : s), {mode: "adapt", sourceCaseId: id}))
    .rejects.toThrow("staff_workflow_baseline_required");
});
