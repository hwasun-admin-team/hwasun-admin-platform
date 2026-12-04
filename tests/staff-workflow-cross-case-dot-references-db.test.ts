import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const name of ["20261203060500_staff_duty_coassignees","20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands","20261204002505_staff_map_layout_projection","20261204002542_staff_map_personal_presets",
    "20261204004444_staff_workflow_move_dot","20261204073833_staff_cross_case_dot_references"]) {
    await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
  }
},45000);
afterAll(()=>db.close());

const dot = (key:string,title:string,done=false)=>({key,title,important:false,done});
const original = dot("dot","서류 확인");
const duplicate = dot("dot","다른 원본");
const change = (actor:string,cmd:Record<string,unknown>)=>asActor<{id:string;revision:number}>(actor,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),cmd]);
const create = async (actor:string,title:string,visibility="team")=>(await change(actor,{
  op:"create",task:{op:"create",title,assigneeId:actor,visibility,dueOn:null},category:"general",mode:"new",year:2026,
  sourceCaseId:null,basisVersion:workflowProcedures.general.version,
  steps:workflowProcedures.general.steps.map((s,i)=>({...s,subtasks:i===0?[original]:i===1?[duplicate]:[]})),
})).id;
const reference = (actor:string,src:string,dst:string,overrides: Partial<{
  from:string;dot:string;to:string;sv:number;tv:number;remove:boolean;id:string;request:string;
}>={}) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_dot_reference_save_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) result",
  [project,actor,overrides.request??randomUUID(),src,overrides.from??"prepare",overrides.dot??"dot",overrides.sv??1,
    dst,overrides.to??"evidence",overrides.tv??1,overrides.remove??false,overrides.id??null]);
type Row={id:string;sourceCaseId:string;sourceStepKey:string;sourceDotKey:string;sourceDotTitle:string;done:boolean;canEdit:boolean};
const list = (actor:string,filter:string|null) => asActor<{items:Row[]}>(actor,
  "select public.portal_staff_workflow_dot_references_v1($1,$2,$3) result",[project,actor,filter]);
const edit = (id:string,expectedRevision:number,stepKey:string,subtasks:ReturnType<typeof dot>[])=>change(owner,{
  op:"editTimeline",action:"update",id,stepKey,expectedRevision,title:"이번 단계",estimatedMinutes:null,subtasks,
});

it("reads both ends, serializes add/remove and scopes replay to the actor's current institution and visibility",async()=>{
  const src=await create(owner,"원본 업무");
  const dst=await create(colleague,"다른 업무");
  await expect(reference(owner,src,dst)).rejects.toMatchObject({code:"42501"});
  await expect(reference(colleague,src,dst,{sv:2})).rejects.toMatchObject({code:"40001"});
  const request=randomUUID();
  const link=await reference(colleague,src,dst,{request});
  expect(await reference(colleague,src,dst,{request})).toEqual(link);
  expect(await reference(colleague,src,dst,{tv:2})).toEqual(link);
  await expect(reference(colleague,src,dst,{to:"prepare",request})).rejects.toMatchObject({code:"40001"});
  const visible=await list(owner,dst);
  expect(visible.items).toMatchObject([{...link,sourceCaseId:src,sourceStepKey:"prepare",sourceDotTitle:"서류 확인",done:false,canEdit:false}]);
  expect((await list(colleague,src)).items[0].canEdit).toBe(true);
  const map=await asActor<{dotReferences:Row[]}>(owner,"select public.portal_staff_workflow_map_v2($1,$2) result",[project,owner]);
  expect(map.dotReferences).toEqual(visible.items);
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[src]);
  expect((await list(colleague,dst)).items).toEqual([]);
  expect((await list(colleague,null)).items).toEqual([]);
  await expect(list(colleague,src)).rejects.toMatchObject({code:"42501"});
  await expect(reference(colleague,src,dst,{request})).rejects.toMatchObject({code:"42501"});
  await expect(reference(manager,src,dst,{tv:2,remove:true,id:randomUUID()})).rejects.toMatchObject({code:"40001"});
  const remove={request:randomUUID(),tv:2,remove:true,id:link.id};
  expect(await reference(manager,src,dst,remove)).toEqual(link);
  expect(await reference(manager,src,dst,remove)).toEqual(link);
  expect((await list(manager,dst)).items).toEqual([]);
  await expect(reference(manager,src,dst,{tv:2})).rejects.toMatchObject({code:"40001"});
  const second=await reference(manager,src,dst,{tv:3});
  expect(second.id).not.toBe(link.id);
  await expect(reference(manager,src,dst,{tv:4,remove:true,id:link.id})).rejects.toMatchObject({code:"40001"});
  await expect(asActor(manager,"select count(*) result from portal_private.staff_workflow_dot_references",[])).rejects.toMatchObject({code:"42501"});
});

it.each([
  ["optional", "skipped"], ["conditional", "not_applicable"],
])("rejects new references at a %s %s stage and permits unlinking its existing reference", async (requirement,status) => {
  const src = await create(owner,"원본 자료"), dst = await create(colleague,"자료 요청");
  const first = await reference(colleague,src,dst);
  await db.query("update portal_private.staff_workflow_steps set requirement=$1,status=$2 where (project_id,case_id,step_key)=($3,$4,'evidence')",
    [requirement,status,project,dst]);
  await expect(reference(colleague,src,dst,{from:"run",tv:2})).rejects.toThrow("staff_workflow_invalid_step");
  expect((await list(colleague,dst)).items).toMatchObject([{id:first.id,canEdit:true}]);
  expect(await reference(colleague,src,dst,{tv:2,remove:true,id:first.id})).toEqual(first);
  expect((await list(colleague,dst)).items).toEqual([]);
});

it("keeps a canonical moved DOT through a real key collision; completion and removal never copy or resurrect it",async()=>{
  const src=await create(owner,"출석"); const dst=await create(colleague,"새 정산");
  const link=await reference(colleague,src,dst);
  await change(owner,{op:"editTimeline",action:"moveDot",id:src,expectedRevision:1,stepKey:"prepare",dotKey:"dot",toStepKey:"run",position:1});
  const [moved]=(await list(colleague,dst)).items;
  expect(moved).toMatchObject({...link,sourceStepKey:"run",sourceDotTitle:original.title});
  expect(moved.sourceDotKey).not.toBe("dot");
  await edit(src,2,"run",[dot(moved.sourceDotKey,"검토 확정",true),duplicate]);
  expect((await list(colleague,dst)).items).toMatchObject([{...link,sourceDotTitle:"검토 확정",done:true}]);
  await edit(src,3,"run",[duplicate]);
  await edit(src,4,"run",[dot(moved.sourceDotKey,"새 DOT"),duplicate]);
  expect((await list(colleague,dst)).items).toEqual([]);
});

it("prunes removed stages and soft-deleted duties, including concurrent-looking requests with an old reference id",async()=>{
  const src=await create(owner,"구매"); const dst=await create(colleague,"지출");
  await change(colleague,{op:"editTimeline",action:"add",id:dst,expectedRevision:1,stepKey:"extra",title:"검토",estimatedMinutes:null,subtasks:[]});
  await reference(colleague,src,dst,{to:"extra",tv:2});
  await change(colleague,{op:"editTimeline",action:"remove",id:dst,expectedRevision:3,stepKey:"extra"});
  expect((await list(colleague,dst)).items).toEqual([]);
  await reference(colleague,src,dst,{tv:4});
  await db.query("update portal_private.staff_duty_tasks set deleted_at=now() where id=$1",[dst]);
  expect((await list(owner,src)).items).toEqual([]);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=null where id=$1",[dst]);
  expect((await list(colleague,dst)).items).toEqual([]);
});
