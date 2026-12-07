import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { defaultSharedDutyCalendar } from "../src/shared-staff-duty-api";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

type Json = Record<string, unknown>;
const stage = workflowProcedures.general.steps[0].key;
const task = (title: string, values: Json = {}) => ({op:"create", title, assigneeId: owner, dueOn: null, visibility: "private", ...values});
const workflow = (source: Json) => ({op: "create", task: source, category: "general", year: 2026, mode: "new",
  sourceCaseId: null, basisVersion: workflowProcedures.general.version, steps: workflowProcedures.general.steps});
const request = (cmd: Json, withWorkflow: boolean, actor = owner, token = randomUUID()) =>
  asActor<{id:string; revision?:number}>(actor, "select public.portal_staff_duty_create_link_v1($1,$2,$3,$4,$5) result",
    [project, actor, token, cmd, withWorkflow]);
const plain = (cmd: Json, actor = owner, token = randomUUID()) =>
  asActor<{id:string}>(actor, "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project,actor,token,cmd]);
const createCase = (cmd: Json) => asActor<{id:string;revision:number}>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project,owner,randomUUID(),workflow(cmd)]);
const link = (caseId: string, kind: "band" | "dot" = "band") => ({caseId, stepKey:stage, expectedRevision:1, kind});
async function storedEdges(caseId: string) {
  return (await db.query<{duty_id:string; step_key:string; whole_case:boolean; occurrence_on:string|null}>(`
    select duty_id,step_key,whole_case,occurrence_on::text from portal_private.staff_workflow_dot_links
    where project_id=$1 and case_id=$2 order by id`, [project,caseId])).rows;
}
beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const name of ["20261203060500_staff_duty_coassignees", "20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands", "20261204002505_staff_map_layout_projection",
    "20261204025721_staff_workflow_map_defaults","20261204025747_staff_workflow_map_reference_files",
    "20261204030731_staff_workflow_map_source_procedure", "20261204073800_staff_map_own_calendar_leaves",
    "20261204073832_staff_duty_child_kind", "20261207092100_staff_duty_create_link"]) {
    await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
  }
}, 45000);
afterAll(() => db.close());

it("creates a normal band or a case with its own timeline under the chosen stage and replays an interrupted registration once", async () => {
  const {id:target} = await createCase(task("준비 대상"));
  const registration = task("예약된 띠", {dueOn:"2026-12-21", calendar:{...defaultSharedDutyCalendar,importance:"high"},
    linkToStage:link(target)});
  const token = randomUUID();
  const saved = await request(registration,false,owner,token);
  expect(await request(registration,false,owner,token)).toEqual(saved);
  const child = await request(workflow(task("점검 절차",{linkToStage:link(target)})),true);
  expect(child.revision).toBe(1);
  expect(await storedEdges(target)).toEqual(expect.arrayContaining([
    {duty_id:saved.id,step_key:stage,whole_case:true,occurrence_on:null},
    {duty_id:child.id,step_key:stage,whole_case:true,occurrence_on:null},
  ]));
  expect((await db.query("select id from portal_private.staff_workflow_cases where id=$1",[saved.id])).rows).toEqual([]);
  for (const endpoint of ["portal_staff_workflow_map_v1","portal_staff_workflow_map_v2"]) {
    const map = await asActor<{links:Json[]}>(owner,`select public.${endpoint}($1,$2) result`,[project,owner]);
    expect(map.links).toContainEqual(expect.objectContaining({dutyId:saved.id, caseId:target, wholeCase:true, hasWorkflow:false}));
  }
  const flow = await asActor<{links:Json[]}>(owner,"select public.portal_staff_workflow_flow_v1($1,$2,$3,$4) result",[project,owner,target,null]);
  expect(flow.links).toContainEqual(expect.objectContaining({dutyId:saved.id, caseId:target, wholeCase:true}));
  await db.query("update portal_private.staff_workflow_cases set revision=revision+1 where id=$1",[target]);
  expect(await request(registration,false,owner,token)).toEqual(saved);
  await expect(request({...registration,linkToStage:{...link(target),stepKey:"run"}},false,owner,token))
    .rejects.toMatchObject({code:"40001"});
  expect(await storedEdges(target)).toHaveLength(2);
  const ordinaryToken = randomUUID();
  await plain(task("별도 등록"),owner,ordinaryToken);
  await expect(request(task("별도 등록",{linkToStage:{...link(target),expectedRevision:2}}),false,owner,ordinaryToken))
    .rejects.toMatchObject({code:"40001"});
});

it("links the stored day of a DOT or keeps an undated DOT stable; cannot promote it by forging a whole-case link", async () => {
  const {id:target} = await createCase(task("날짜 확인"));
  for (const [dueOn,startOn] of [["2026-12-08",null],[null,"2026-12-09"],[null,null]]) {
    const command = task("단일 업무",{dueOn,calendar:{...defaultSharedDutyCalendar,startOn,importance:"low"},linkToStage:link(target,"dot")});
    const {id} = await request(command,false);
    expect(await storedEdges(target)).toContainEqual({duty_id:id,step_key:stage,whole_case:false,occurrence_on:dueOn??startOn});
    await expect(asActor(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result", [project,owner,randomUUID(),
      {op:"link",caseId:target,stepKey:stage,dutyId:id,childIndex:null,occurrenceOn:null,wholeCase:true,sourceRevision:1}]))
      .rejects.toMatchObject({code:"22023"});
  }
});

it("preserves selected file references and rejects another account's private original in the same registration", async () => {
  const {id:target} = await createCase(task("참고 자료 대상"));
  const file = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,step_key,committed_at)
     values($1,$2,$3,'material','준비.txt','text/plain',1,$4,$5,'담당자',$6,now())`,[project,target,file,"a".repeat(64),owner,stage]);
  const references = [{sourceCaseId:target,fileId:file}];
  for (const withWorkflow of [false,true]) {
    const source = task("참고 파일과 함께 등록", {linkToStage:link(target),referenceFiles:references});
    const result = await request(withWorkflow ? workflow(source) : source, withWorkflow);
    expect((await db.query("select source_case_id,file_id from portal_private.staff_duty_reference_files where duty_id=$1",[result.id])).rows)
      .toEqual([{source_case_id:target,file_id:file}]);
  }
  const other = await asActor<{id:string}>(colleague,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),workflow(task("다른 담당자의 단계",{assigneeId:colleague}))]);
  const denied = task("접근 불가 참고 파일",{assigneeId:colleague,linkToStage:link(other.id),referenceFiles:references});
  await expect(request(denied,false,colleague)).rejects.toThrow("staff_duty_reference_selection_changed");
  expect((await db.query("select id from portal_private.staff_duty_tasks where title=$1",[denied.title])).rows).toEqual([]);
  expect(await storedEdges(other.id)).toEqual([]);
});

it("rolls back source creation, workflow steps, receipts and relation when the destination or newly saved shape is invalid", async () => {
  const {id:target} = await createCase(task("권한 검사",{visibility:"team"}));
  const invalid = task("저장되지 않을 업무",{dueOn:"2026-12-12",calendar:{...defaultSharedDutyCalendar,importance:"low"},linkToStage:link(target)});
  const token=randomUUID();
  for (const cmd of [invalid,{...invalid,linkToStage:{...link(target),expectedRevision:7}},
    {...invalid,linkToStage:{...link(target),stepKey:"missing"}}]) {
    await expect(request(workflow(cmd),true,owner,token)).rejects.toThrow("staff_duty_stage_link_changed");
  }
  await expect(request(task("팀 조회자",{assigneeId:colleague,linkToStage:link(target)}),false,colleague))
    .rejects.toThrow("staff_duty_stage_link_changed");
  await expect(request(task("비인가 배정",{assigneeId:colleague,linkToStage:link(target)}),false,owner))
    .rejects.toMatchObject({code:"42501"});
  expect((await db.query("select id from portal_private.staff_duty_tasks where title=$1", [invalid.title])).rows).toEqual([]);
  expect((await db.query("select request_id from portal_private.staff_duty_requests where request_id=$1",[token])).rows).toEqual([]);
  expect(await storedEdges(target)).toEqual([]);
  // Normal calendar classification treats an explicitly shared dated task as a band.
  const result = await request({...invalid,visibility:"team"},false,manager,token);
  expect(await storedEdges(target)).toEqual([{duty_id:result.id,step_key:stage,whole_case:true,occurrence_on:null}]);
});
