import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { collectFinalEvidence } from "../src/staff-workflow-final-evidence";
import { workflowProcedures, type WorkflowDetails } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const migration of [
    "20261203060500_staff_duty_coassignees", "20261203071000_staff_workflow_whiteboard", "20261203071001_staff_workflow_related_bands",
    "20261204002542_staff_map_personal_presets", "20261204004444_staff_workflow_move_dot",
  ]) await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8"));
}, 45000);
afterAll(() => db.close());

const command = (cmd: Record<string, unknown>, actor = owner, request = randomUUID()) =>
  asActor<{ id: string; revision: number }>(actor, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, actor, request, cmd]);
const details = (id: string) => asActor<WorkflowDetails>(owner, "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, owner, id]);
const dot = (key: string, title = key) => ({ key, title, evidenceHint: "원본 확인", important: true, done: false });
const move = (id: string, expectedRevision: number, stepKey: string, dotKey: string, toStepKey: string, position: number) =>
  ({ op: "editTimeline", action: "moveDot", id, expectedRevision, stepKey, dotKey, toStepKey, position });
const create = async (target = [dot("existing")]) => (await command({
  op: "create", task: { op: "create", title: "증빙 확인", assigneeId: owner, dueOn: null, visibility: "team" },
  category: "general", mode: "new", year: 2026, sourceCaseId: null, basisVersion: workflowProcedures.general.version,
  steps: workflowProcedures.general.steps.map((s,i) => ({ ...s, subtasks: i === 0 ? [dot("a"),dot("b")] : i === 1 ? target : [] })),
})).id;

it("reorders and moves with one revision, protects exceptions, capacity, concurrent edits and read-only actors", async () => {
  const id = await create();
  const reorder = move(id,1,"prepare","b","prepare",1);
  await expect(command(reorder,colleague)).rejects.toMatchObject({code:"42501"});
  const receipt = randomUUID();
  await command(reorder,owner,receipt);
  expect(await command(reorder,owner,receipt)).toEqual({id,revision:2});
  await expect(command({...reorder,position:2},owner,receipt)).rejects.toMatchObject({code:"40001"});
  await expect(command(reorder)).rejects.toMatchObject({code:"40001"});
  expect((await details(id)).case.steps[0].subtasks?.map(i=>i.key)).toEqual(["b","a"]);
  await command(move(id,2,"prepare","a","evidence",1),manager);
  expect((await details(id)).case.steps[2].subtasks).toEqual([dot("a")]);
  await command({op:"approveSkip",id,expectedRevision:3,stepKey:"evidence",note:"예외 승인"},manager);
  await expect(command(move(id,4,"evidence","a","run",1))).rejects.toThrow("approved_step_locked");
  await expect(command(move(id,4,"prepare","b","evidence",1))).rejects.toThrow("approved_step_locked");
  const full=await create(Array.from({length:20},(_,i)=>dot("t"+i)));
  await expect(command(move(full,1,"prepare","a","run",1))).rejects.toThrow("invalid_steps");
});

it("preserves submitted, pending and reused files, help routing, work history, coordinates and another user's private preset on a key collision", async () => {
  const id=await create([dot("a","동일 키의 다른 작업")]);
  const initial=(await details(id)).case.steps[0];
  await command({op:"editTimeline",action:"update",id,expectedRevision:1,stepKey:initial.key,title:initial.title,estimatedMinutes:null,
    subtasks:initial.subtasks!.map(d=>({...d,done:d.key==="a"}))});
  const oldNode="duty:"+id+"/stage:prepare/dot:a";
  const presetId=randomUUID();
  await asActor(colleague,"select public.portal_staff_workflow_map_preset_save_v1($1,$2,$3,$4,0,$5) result",
    [project,colleague,randomUUID(),presetId,{title:"나의 작업",nodeIds:[oldNode]}]);
  await asActor(owner,"select public.portal_staff_workflow_whiteboard_save_v1($1,$2,$3,$4,0,$5) result",
    [project,owner,id,randomUUID(),{positions:[{nodeId:oldNode,x:13,y:19}]}]);
  const help=randomUUID(), original=randomUUID(), file=randomUUID(), pending=randomUUID(), reused=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_stage_help(project_id,id,case_id,step_key,case_title,step_title,dot_key,dot_title,
    sender_id,sender_name,recipient_id,recipient_name,note) values($1,$2,$3,'prepare','업무','준비','a','a',$4,'담당자',$5,'열람자','파일 확인')`,[project,help,id,owner,colleague]);
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,
    step_key,dot_key,help_request_id,committed_at) values
    ($1,$2,$3,'material','원본.txt','text/plain',1,$4,$5,'담당자',null,null,null,now()),
    ($1,$2,$6,'material','제출.txt','text/plain',1,$4,$7,'열람자','prepare','a',$8,now()),
    ($1,$2,$9,'material','대기.txt','text/plain',1,$4,$5,'담당자','prepare','a',null,null)`,[project,id,original,"a".repeat(64),owner,file,colleague,help,pending]);
  await db.query(`insert into portal_private.staff_workflow_material_links(project_id,case_id,step_key,dot_key,id,source_case_id,file_id,linked_by)
    values($1,$2,'prepare','a',$3,$2,$4,$5)`,[project,id,reused,original,colleague]);

  await command(move(id,2,"prepare","a","run",1),manager);
  const result=await details(id);
  const moved=result.case.steps[1].subtasks![0];
  expect(moved).toEqual({...dot("a"),key:expect.any(String),done:true});
  expect(moved.key).not.toBe("a");
  const newNode="duty:"+id+"/stage:run/dot:"+moved.key;
  for (const table of ["staff_workflow_files","staff_workflow_stage_help","staff_workflow_material_links"]) {
    const {rows}=await db.query("select distinct step_key,dot_key from portal_private."+table+" where case_id=$1 and dot_key is not null",[id]);
    expect(rows).toEqual([{step_key:"run",dot_key:moved.key}]);
  }
  const listed=await asActor<{id:string;dotKey?:string;uploaderName:string}[]>(owner,
    "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,owner,id]);
  expect(listed.find(row=>row.id===file)).toMatchObject({dotKey:moved.key,uploaderName:"열람자"});
  expect(listed.find(row=>row.id===reused)).toMatchObject({dotKey:moved.key});
  const originalTime=result.history.find(e=>e.completedDots?.includes("a"))!.recordedAt;
  expect(collectFinalEvidence(result,[],[]).stages[1].completed[0]).toMatchObject({title:"a",actor:"담당자",at:originalTime});
  expect((await db.query("select node_id,x::int,y::int from portal_private.staff_map_positions where root_id=$1",[id])).rows)
    .toEqual([{node_id:newNode,x:13,y:19}]);
  const presets=await asActor<{presets:{nodeIds:string[]}[]}>(colleague,"select public.portal_staff_workflow_map_presets_v1($1,$2) result",[project,colleague]);
  expect(presets.presets[0].nodeIds).toEqual([newNode]);
  const pendingFile=await asActor<{path:string}>(owner,"select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material','prepare','a','대기.txt','text/plain',1,$5) result",
    [project,owner,id,pending,"a".repeat(64)]);
  expect(pendingFile.path).toBe([project,id,pending].join("/"));
  await expect(asActor(owner,"select portal_private.staff_dot_route_evidence($1,$2,'run',$3,'prepare','bad','bad') result",[project,id,moved.key]))
    .rejects.toMatchObject({code:"42501"});
});
