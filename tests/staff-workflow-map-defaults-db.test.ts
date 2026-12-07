import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { WorkflowMapSnapshot } from "../src/staff-workflow-map";
import { findMapWorkflowProcedure } from "../src/staff-workflow-procedures-api";
import { startFromWorkflowProcedure, type WorkflowDetails, type WorkflowProcedureTemplate } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const name of ["20261203060500_staff_duty_coassignees", "20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands", "20261204002505_staff_map_layout_projection",
    "20261204002542_staff_map_personal_presets", "20261204004444_staff_workflow_move_dot", "20261204025721_staff_workflow_map_defaults",
    "20261207030500_staff_workflow_dot_settings"]) {
    await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
  }
}, 30000);
afterAll(() => db.close());

const section = "예산·회계";
const middleTitle = "지출 대장 작성";
const dot = { key: "check", title: "대장 확인", done: false, important: true, evidenceHint: "대장 양식" };
const plan = { section, middleTitle, boardTaskId: null, expectedRevision: 0, category: "general",
  steps: [{ key: "register", title: "지출 정리", requirement: "required", estimatedMinutes: 20, subtasks: [dot] }] };
const duty = {op: "create", title: "이번 회차 정산", assigneeId: owner, dueOn: null, visibility: "private",
  structure: { section, workType: null, checklist: [] }};
type Receipt = {id: string; revision: number};

function publish(body: Record<string, unknown>, actor = manager) {
  return asActor<WorkflowProcedureTemplate>(actor, "select public.portal_staff_workflow_map_procedure_save_v1($1,$2,$3) result",
    [project, actor, JSON.stringify(body)]);
}
function command(body: Record<string, unknown>, request = randomUUID()) {
  return asActor<Receipt>(owner, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, owner, request, JSON.stringify(body)]);
}
function details(id: string) {
  return asActor<WorkflowDetails>(owner, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, owner, id]);
}
function list() {
  return asActor<{procedures: WorkflowProcedureTemplate[]}>(owner, "select public.portal_staff_workflow_procedure_list_v1($1,$2) result", [project, owner]);
}

it("publishes one middle default per category, checks manager access and resolves renamed board tasks by stable identity", async () => {
  await expect(publish(plan, colleague)).rejects.toMatchObject({code: "42501"});
  const custom = await publish(plan);
  expect(custom).toMatchObject({section, middleTitle, boardTaskId: null, revision: 1});
  expect(await publish(plan)).toEqual(custom);
  const other = await publish({...plan, section: "직원 인사"});
  const official = await publish({...plan, boardTaskId: "test-budget"});
  expect(new Set([custom.id, other.id, official.id]).size).toBe(3);
  const rows = (await list()).procedures;
  expect(findMapWorkflowProcedure(rows, {section, middleTitle})).toEqual(custom);
  expect(findMapWorkflowProcedure(rows, {section, middleTitle, boardTaskId: "unknown"})).toBeUndefined();
  expect(findMapWorkflowProcedure(rows, {section: "갱신 대분류", middleTitle: "변경한 이름", boardTaskId: "test-budget"})).toEqual(official);
  await expect(publish({...plan, boardTaskId: "test-budget", middleTitle: "변경한 이름"})).rejects.toMatchObject({code: "40001"});
  const updated = await publish({...plan, boardTaskId: "test-budget", middleTitle: "변경한 이름", expectedRevision: 1});
  expect(updated).toMatchObject({id: official.id, middleTitle: "변경한 이름", revision: 2});
});

it("saves a completely editable calendar instance with its source revision and independent unchecked DOTs", async () => {
  const base = {...plan, middleTitle: "월별 증빙"};
  const source = await publish(base);
  const draft = startFromWorkflowProcedure(source, "2026-12-04");
  draft.steps[0].subtasks![0].title = "이 회차의 대장";
  expect(source.steps[0].subtasks![0].title).toBe(dot.title);
  const steps = [{key: "only", title: "이번 회차만 진행하는 단계", requirement: "optional", subtasks: [{...dot, title: "금요일 점검"}]}];
  const body = {op: "create", task: duty, ...draft, steps};
  const req = randomUUID();
  const saved = await command(body, req);
  expect((await details(saved.id)).case).toMatchObject({basisVersion: "map-v1", templateId: source.id, templateRevision: 1,
    steps: [{...steps[0], status: "pending"}]});
  expect((await list()).procedures.find(row => row.id === source.id)?.steps).toEqual(source.steps);
  await expect(command({...body, steps: [{...steps[0], subtasks: [{...dot, done: true}]}]})).rejects.toMatchObject({code: "22023"});
  await expect(command({...body, steps: [steps[0], steps[0]]})).rejects.toMatchObject({code: "22023"});
  await publish({...base, expectedRevision: 1, steps: [{...plan.steps[0], title: "다음 판"}]});
  expect(await command(body, req)).toEqual(saved);
  await expect(command(body)).rejects.toMatchObject({code: "22023"});
  await expect(command({...body, steps: source.steps}, req)).rejects.toMatchObject({code: "40001"});
  const result = await db.query<{key:string}>("select portal_private.staff_workflow_case_domain_key($1,$2) as key", [project, saved.id]);
  expect(result.rows[0].key).toBe(source.domainKey);
});

it("attaches the exact middle plan to existing duties and retains domain fallback for unrelated work", async () => {
  const section = "교육생 관리";
  const domain = {...plan, domainKey: "student-services", section, steps: [{key: "common", title: "공통 확인", requirement: "required"}]};
  const legacy = await asActor<WorkflowProcedureTemplate>(manager,"select public.portal_staff_workflow_procedure_save_v1($1,$2,$3) result",
    [project, manager, JSON.stringify({domainKey:domain.domainKey, section, steps:domain.steps, category:domain.category, expectedRevision:0})]);
  const exact = await publish({...plan, section});
  for (const [title, template] of [[middleTitle, exact], ["다른 업무", legacy]] as const) {
    const task = await asActor<Receipt>(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
      [project,owner,randomUUID(),JSON.stringify({...duty,title,structure:{...duty.structure,section}})]);
    const attached = await command({op: "attach",dutyId:task.id,category:"general",year:2026});
    expect((await details(attached.id)).case).toMatchObject({templateId:template.id,
      basisVersion:template.middleTitle ? "map-v1" : "board-v1",steps:[{key:template.steps[0].key}]});
  }
  const commandBody = {op:"create", task:duty,...startFromWorkflowProcedure(legacy,"2026-12-04"), steps:plan.steps};
  await expect(command(commandBody)).rejects.toMatchObject({code:"22023"});
  await expect(command({...commandBody,basisVersion:"map-v1"})).rejects.toMatchObject({code:"22023"});
});

it("retains DOT display settings through a legacy registration, a sibling edit and a cross-stage move", async () => {
  const common = { ...dot, color: "#3f67ab", recurrence: "repeat" as const };
  const steps = [
    { ...plan.steps[0], subtasks: [common] },
    { key: "result", title: "결과", requirement: "optional", subtasks: [] },
  ];
  const middleTitle = "합성 재고 확인";
  const saved = await publish({ ...plan, middleTitle, steps });
  const registration = startFromWorkflowProcedure(saved, "2026-12-07");
  const { id } = await command({ ...registration, task: { ...duty, title: middleTitle }, op: "create",
    steps: [plan.steps[0], steps[1]] });
  expect((await details(id)).case.steps[0].subtasks).toEqual([common]);
  const edit = { op: "editTimeline", action: "update", id, expectedRevision: 1, stepKey: steps[0].key,
    title: steps[0].title, estimatedMinutes: 20, subtasks: [dot] };
  await expect(command({ ...edit, subtasks: [{ ...dot, color: "red" }] })).rejects.toMatchObject({code:"22023"});
  await expect(command({ ...edit, subtasks: [{ ...dot, recurrence: "daily" }] })).rejects.toMatchObject({code:"22023"});
  await command(edit);
  await command({ op: "editTimeline", action: "moveDot", id, expectedRevision: 2, stepKey: steps[0].key,
    dotKey: dot.key, toStepKey: "result", position: 1 });
  expect((await details(id)).case.steps[1].subtasks).toEqual([common]);
  const snapshot = await asActor<WorkflowMapSnapshot>(owner, "select public.portal_staff_workflow_map_v2($1,$2) result", [project,owner]);
  expect(snapshot.cases.find(c => c.id === id)?.stages[1].dots[0]).toMatchObject({ key:dot.key, color:common.color, recurrence:"repeat" });
  await command({ ...edit, expectedRevision: 3, stepKey: "result", title: "결과", subtasks: [{ ...dot, recurrence:"once" }] });
  expect((await details(id)).case.steps[1].subtasks?.[0]).toMatchObject({ color:common.color, recurrence:"once" });
});
