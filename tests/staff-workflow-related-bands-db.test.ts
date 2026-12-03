import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";
import type { WorkflowMapSnapshot, WorkflowMapEvidencePage } from "../src/staff-workflow-map";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const migration of ["20261203060500_staff_duty_coassignees", "20261203071000_staff_workflow_whiteboard", "20261203071001_staff_workflow_related_bands"]) {
    await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8"));
  }
}, 30000);
afterAll(() => db.close());

const map = (actor: string) => asActor<WorkflowMapSnapshot>(actor, "select public.portal_staff_workflow_map_v1($1,$2) result", [project,actor]);
const list = (actor: string, target: string) => asActor<StaffWorkflowFile[]>(actor,
  "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", [project,actor,target]);
const evidence = (actor: string, target: string) => asActor<WorkflowMapEvidencePage>(actor,
  "select public.portal_staff_workflow_map_evidence_v1($1,$2,$3,0) result", [project,actor,target]);

async function makeCase(actor: string, title: string, visibility = "private", coAssigneeIds: string[] = []) {
  const definition = workflowProcedures.general;
  const command = { op:"create", task:{ op:"create", title, assigneeId:actor, visibility, coAssigneeIds, dueOn:"2026-12-31" },
    mode:"new", category:"general", sourceCaseId:null, basisVersion:definition.version, year:2026, steps:definition.steps.map((step,index) => index === 0 ? { ...step,
      subtasks:[{key:"receipt",title:"증빙 수령",important:false,done:false}] } : step) };
  return (await asActor<{id:string}>(actor, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project,actor,randomUUID(),command])).id;
}
async function original(caseId: string, name: string, kind = "material") {
  const id = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,$4,$5,'text/plain',3,$6,$7,'담당',now())`, [project,caseId,id,kind,name,"a".repeat(64),owner]);
  return id;
}
function relate(actor: string, source: string, target: string, files: string[],
  opts: { revision?:number; id?:string; request?:string; remove?:boolean; sourceRevision?:number } = {}) {
  return asActor<{id:string}>(actor, "select public.portal_staff_workflow_map_related_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result", [
    project,actor,opts.request ?? randomUUID(),source,target,opts.sourceRevision ?? 1,1,files,opts.revision ?? 0,opts.remove ?? false,opts.id ?? null,
  ]);
}

it("uses selected originals from an archive in the destination, preserving the source's stricter final-file visibility",async () => {
  const source = await makeCase(owner,"보관 원장","team"), target = await makeCase(colleague,"새 지출","team");
  const used = await original(source,"지출대장.txt"), other = await original(source,"검수 참고.txt"), final = await original(source,"확정 결과.txt","final");
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='완료' where id=$1",[source]);
  const request = randomUUID();
  const link = await relate(manager,source,target,[used,final],{request});
  expect(await relate(manager,source,target,[final,used],{request})).toEqual(link);
  await expect(relate(manager,source,target,[other],{request})).rejects.toMatchObject({code:"40001"});
  const admin = await map(manager), staff = await map(colleague);
  expect(admin.links).toHaveLength(0);
  expect(admin.cases.find(row => row.id===target)).toMatchObject({dutyRevision:1,rollupMaterialCount:2});
  expect(admin.relatedBands).toEqual([{id:link.id,sourceCaseId:source,targetCaseId:target,revision:1,fileIds:[used,final].sort(),canEdit:true}]);
  expect(staff.relatedBands?.[0].fileIds).toEqual([used]);
  expect((await evidence(manager,target)).items.map(item=>item.file.id).sort()).toEqual([used,final].sort());
  const projected = await list(manager,target);
  expect(projected).toHaveLength(2);
  expect(projected[0]).toMatchObject({caseId:target,kind:"material",stepKey:null,dotKey:null,relatedBandId:link.id,originalCaseId:source,canShareOriginal:false});
  expect(projected[0].id).not.toBe(projected[0].originalFileId);
  expect((await list(colleague,target)).map(file=>file.originalFileId)).toEqual([used]);
  await expect(relate(colleague,source,target,[],{revision:1,id:link.id})).rejects.toMatchObject({code:"42501"});
  await expect(relate(manager,source,target,[projected[0].id],{revision:1,id:link.id})).rejects.toMatchObject({code:"22023"});
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[source]);
  expect((await map(colleague)).relatedBands).toEqual([]);
  expect((await list(colleague,target))).toEqual([]);
  expect((await evidence(colleague,target)).total).toBe(0);
});

it("serializes a neutral pair separately from ancestry and cannot modify a recreated relation with a stale revision",async () => {
  const source = await makeCase(owner,"완료 업무"), target = await makeCase(owner,"집행 업무");
  const file = await original(source,"선택 자료.txt");
  await expect(relate(owner,source,target,[file],{sourceRevision:99})).rejects.toMatchObject({code:"40001"});
  await expect(relate(owner,source,source,[])).rejects.toMatchObject({code:"22023"});
  const link = await relate(owner,source,target,[]);
  await expect(relate(owner,target,source,[])).rejects.toMatchObject({code:"40001"});
  await relate(owner,source,target,[file],{revision:1,id:link.id});
  await expect(relate(owner,source,target,[],{remove:true,revision:1,id:link.id})).rejects.toMatchObject({code:"40001"});
  const hierarchy = {op:"link",caseId:source,stepKey:workflowProcedures.general.steps[0].key,dutyId:target,
    childIndex:null,occurrenceOn:null,wholeCase:true,sourceRevision:1};
  await asActor(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),hierarchy]);
  await relate(owner,source,target,[],{remove:true,revision:2,id:link.id});
  expect(await list(owner,target)).toEqual([]);
  expect((await map(owner)).links.some(row => row.dutyId===target && row.caseId===source)).toBe(true);
  const replacement = await relate(owner,source,target,[]);
  expect(replacement.id).not.toBe(link.id);
  await expect(relate(owner,source,target,[file],{revision:1,id:link.id})).rejects.toMatchObject({code:"40001"});
});

it("removes only the chosen relation and keeps an independent DOT reference while rechecking the collaborator's source scope", async () => {
  const source = await makeCase(owner,"비공개 공동 원장","private",[colleague]);
  const target = await makeCase(owner,"비공개 공동 정산","private",[colleague]);
  const originalId = await original(source,"정산 내역.txt"), unrelatedId = await original(source,"별도 원본.txt");
  const step = workflowProcedures.general.steps[0].key;
  const dotRef = await asActor<StaffWorkflowFile>(owner, "select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,owner,target,step,"receipt",source,originalId]);
  const link = await relate(owner,source,target,[originalId]);
  const evidenceIds = async () => (await evidence(colleague,target)).items.map(item => item.file.id);
  const copies = (await list(colleague,target)).filter(file => file.originalFileId === originalId);
  expect(copies).toHaveLength(2);
  expect(await evidenceIds()).toEqual([originalId]);
  const sameLink = (await map(colleague)).relatedBands?.find(r => r.id===link.id);
  expect(sameLink).toMatchObject({canEdit:false,fileIds:[originalId]});
  await expect(relate(colleague,source,target,[],{remove:true,revision:1,id:link.id})).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,"select count(*) result from portal_private.staff_workflow_related_files",[])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"select public.portal_staff_workflow_map_related_v1($1,$2,$3,$4,$5,1,1,$6,0,false) result",
    [randomUUID(),owner,randomUUID(),source,target,[originalId]])).rejects.toMatchObject({code:"42501"});
  await relate(owner,source,target,[],{remove:true,revision:1,id:link.id});
  expect((await list(colleague,target)).map(file=>file.id)).toEqual([dotRef.id]);
  expect(await evidenceIds()).toEqual([originalId]);
  const parentCommand = {op:"link",caseId:target,stepKey:step,dutyId:source,childIndex:null,occurrenceOn:null,wholeCase:true};
  await asActor(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),parentCommand]);
  expect((await evidenceIds()).sort()).toEqual([originalId,unrelatedId].sort());
  await db.query("delete from portal_private.staff_duty_coassignees where project_id=$1 and duty_id=$2 and user_id=$3",[project,source,colleague]);
  expect(await evidenceIds()).toEqual([]);
  expect(await list(colleague,target)).toEqual([]);
});

it("recreates a peer only when both full bands are freshly registered together, without files or other endpoints", async () => {
  const source = await makeCase(owner,"학기 원장"), target = await makeCase(owner,"학기 지출");
  const hidden = await makeCase(manager,"비공개 결재");
  const oldFile = await original(source,"지난 학기.txt");
  const peer = await relate(owner,source,target,[oldFile]);
  await relate(manager,source,hidden,[]);
  const fresh = (nodes:string[], req=randomUUID()) => asActor<{created:{nodeId:string;dutyId:string}[]}>(owner,
    "select public.portal_staff_workflow_map_register_v1($1,$2,$3,$4,'month','2026-12-03','{}') result",[project,owner,req,nodes]);
  const selected = ["duty:"+source,"duty:"+target];
  const request = randomUUID();
  const result = await fresh(selected,request);
  expect(await fresh(selected,request)).toEqual(result);
  const sourceNew = result.created.find(row=>row.nodeId===selected[0])!.dutyId;
  const targetNew = result.created.find(row=>row.nodeId===selected[1])!.dutyId;
  const peers = (await map(manager)).relatedBands ?? [];
  expect(peers.filter(edge => [sourceNew,targetNew].includes(edge.sourceCaseId) || [sourceNew,targetNew].includes(edge.targetCaseId))).toEqual([
    { id:expect.any(String), sourceCaseId:sourceNew, targetCaseId:targetNew, revision:1, canEdit:true, fileIds:[] },
  ]);
  expect(peers.find(edge=>edge.id===peer.id)?.fileIds).toEqual([oldFile]);
  expect((await evidence(owner,targetNew)).total).toBe(0);
  expect(await list(owner,sourceNew)).toEqual([]);
  const partial = await fresh([selected[0]+"/stage:"+workflowProcedures.general.steps[0].key,selected[1]]);
  const partialIds = partial.created.map(row=>row.dutyId);
  expect((await map(manager)).relatedBands?.some(edge => partialIds.includes(edge.sourceCaseId) || partialIds.includes(edge.targetCaseId))).toBe(false);
  await expect(asActor(owner,"select portal_private.staff_map_register_peers($1,$2,$3) result",[project,owner,JSON.stringify(result.created)])).rejects.toMatchObject({code:"42501"});
});
