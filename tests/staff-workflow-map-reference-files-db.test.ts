import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { MapFileItem } from "../src/staff-workflow-files-api";
import { workflowProcedures, type WorkflowDetails, type WorkflowProcedureTemplate } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

const procedure = workflowProcedures.general;
const step = procedure.steps[0].key;
const section = "예산·회계";
const middle = "교재비 정산";
const group = { section, middleTitle: middle };
const steps = procedure.steps.map(s => s.key === step ? { ...s, subtasks: [
  { key: "invoice", title: "확인서 수합", done: false, important: false },
  { key: "cost", title: "견적 정리", done: false, important: false },
] } : s);
const duty = (assigneeId: string, title: string, visibility = "private") => ({
  op: "create", title, visibility, assigneeId, dueOn: null, structure: { section, workType: null, checklist: [] },
});
function create(actor: string, task: ReturnType<typeof duty> & { referenceFiles?: unknown[] }, request = randomUUID(), plan = true) {
  const command = plan ? { op:"create", task, category:"general", year:2026, mode:"new", sourceCaseId:null, basisVersion:procedure.version, steps } : task;
  return asActor<{id:string}>(actor, plan ? "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result"
    : "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project,actor,request,command]);
}
const catalog = (actor:string, context:object, offset=0) => asActor<{hasMore:boolean;items:MapFileItem[]}>(
  actor,"select public.portal_staff_workflow_map_files_v1($1,$2,$3,$4) result",[project,actor,context,offset]);
const mark = (actor:string, context:object, source:string, file:string, enabled:boolean) => asActor<boolean>(
  actor,"select public.portal_staff_workflow_map_mark_file_v1($1,$2,$3,$4,$5,$6) result",[project,actor,context,source,file,enabled]);
async function file(caseId:string, dot:string, filename:string) {
  const id=randomUUID();
  const {path}=await asActor<{path:string}>(owner,"select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,$6,$7,'text/plain',3,$8) result",
    [project,owner,caseId,id,step,dot,filename,"a".repeat(64)]);
  await asActor(owner,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,owner,{size:3,mimetype:"text/plain"}]);
  await asActor(owner,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,owner,caseId,id]);
  return {id,path};
}
beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const migration of ["20261203060500_staff_duty_coassignees","20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands","20261204025721_staff_workflow_map_defaults","20261204025747_staff_workflow_map_reference_files",
    "20261204030731_staff_workflow_map_source_procedure"]) {
    await db.exec(readFileSync("supabase/migrations/"+migration+".sql","utf8"));
  }
},30000);
afterAll(()=>db.close());

it("finds originals by the selected stage or DOT and the same classification, and retains source ownership of default forms",async()=>{
  const source=await create(owner,duty(owner,middle,"team"));
  const sibling=await create(owner,duty(owner,middle));
  const receipt=await file(source.id,"invoice","확인서 양식.txt");
  await file(source.id,"cost","견적 안내.txt");
  const irrelevant=await create(owner,duty(owner,"행사 안내"));
  await file(irrelevant.id,"invoice","다른 업무 양식.txt");
  const dot={caseId:sibling.id,stepKey:step,dotKey:"invoice"};
  expect((await catalog(owner,dot)).items).toMatchObject([{file:{id:receipt.id},caseTitle:middle,stepTitle:steps[0].title,
    dotTitle:"확인서 수합",isDefault:false,canSetDefault:true}]);
  expect((await catalog(owner,{caseId:sibling.id,stepKey:step})).items).toHaveLength(2);
  expect(await mark(owner,dot,source.id,receipt.id,true)).toBe(true);
  expect((await catalog(owner,group)).items[0]).toMatchObject({file:{id:receipt.id},isDefault:true});
  expect((await catalog(colleague,group)).items[0]).toMatchObject({file:{id:receipt.id},isDefault:true,canSetDefault:false});
  await expect(mark(colleague,group,source.id,receipt.id,false)).rejects.toMatchObject({code:"42501"});
  await expect(mark(owner,group,irrelevant.id,receipt.id,true)).rejects.toMatchObject({code:"42501"});
  await expect(catalog(colleague,dot)).rejects.toMatchObject({code:"42501"});
  expect(await mark(manager,group,source.id,receipt.id,false)).toBe(false);
  expect((await catalog(owner,group)).items.every(row=>!row.isDefault)).toBe(true);
  expect((await catalog(owner,{section:"직원 인사",middleTitle:middle})).items).toEqual([]);
});

it("writes selected original references atomically for plain and workflow registrations, outside submission counts and existing Storage rights",async()=>{
  const source=await create(owner,duty(owner,"참고 자료 원본","team"));
  const {id:fileId,path}=await file(source.id,"invoice","참고 양식.txt");
  const referenceFiles=[{sourceCaseId:source.id,fileId}];
  const draft={...duty(colleague,"이번 달 검토"),referenceFiles};
  const request=randomUUID();
  const plain=await create(colleague,draft,request,false);
  expect(await create(colleague,draft,request,false)).toEqual(plain);
  await expect(create(colleague,{...draft,referenceFiles:[]},request,false)).rejects.toMatchObject({code:"40001"});
  const workflow=await create(colleague,draft);
  for (const target of [plain,workflow]) {
    expect((await catalog(colleague,{caseId:target.id,referencesOnly:true})).items).toMatchObject([
      {file:{caseId:source.id,id:fileId},sourceTitle:"참고 자료 원본",caseTitle:"이번 달 검토"}]);
    await expect(catalog(owner,{caseId:target.id,referencesOnly:true})).rejects.toMatchObject({code:"42501"});
  }
  expect(await asActor(colleague,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,colleague,workflow.id])).toEqual([]);
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[source.id]);
  expect((await catalog(colleague,{caseId:workflow.id,referencesOnly:true})).items).toEqual([]);
  expect(await asActor(colleague,"select count(*)::integer result from storage.objects where name=$1",[path])).toBe(0);
  const failed = randomUUID();
  await expect(create(colleague,draft,failed)).rejects.toMatchObject({code:"22023",message:"staff_duty_reference_selection_changed"});
  expect((await db.query<{n:number}>("select count(*)::int n from portal_private.staff_duty_requests where request_id=$1",[failed])).rows[0].n).toBe(0);
  expect((await db.query<{n:number}>("select count(*)::int n from portal_private.staff_duty_tasks where title=$1",[draft.title])).rows[0].n).toBe(2);
  expect((await catalog(manager,{caseId:workflow.id,referencesOnly:true})).items).toHaveLength(1);
  await expect(asActor(colleague,"select count(*) result from portal_private.staff_duty_reference_files",[])).rejects.toMatchObject({code:"42501"});
});

it("shows a reused original in its destination category while checking its source again for default status and final-file access", async()=>{
  const source=await create(owner,duty(owner,"원본 분류","team"));
  const target=await create(colleague,duty(colleague,"링크 분류","team"));
  const {id:fileId}=await file(source.id,"invoice","서명 서식.txt");
  await asActor(colleague,"select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,colleague,target.id,step,"cost",source.id,fileId]);
  const groupB={section,middleTitle:"링크 분류"};
  const form={caseId:target.id,stepKey:step,dotKey:"cost"};
  expect((await catalog(owner,form)).items[0]).toMatchObject({caseTitle:"링크 분류",sourceTitle:"원본 분류",
    dotTitle:"견적 정리",file:{caseId:source.id,id:fileId}});
  expect(await mark(owner,form,source.id,fileId,true)).toBe(true);
  expect((await catalog(colleague,groupB)).items).toMatchObject([{isDefault:true,canSetDefault:false}]);
  const finalId=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,'final','확정서.pdf','application/pdf',1,$4,$5,'담당자',now())`,[project,source.id,finalId,"a".repeat(64),owner]);
  expect((await catalog(owner,{caseId:source.id})).items.some(row=>row.file.id===finalId)).toBe(true);
  expect((await catalog(colleague,{caseId:source.id})).items.some(row=>row.file.id===finalId)).toBe(false);
  await expect(create(colleague,{...duty(colleague,"권한 시험"),referenceFiles:[{sourceCaseId:source.id,fileId:finalId}]}))
    .rejects.toMatchObject({code:"22023",message:"staff_duty_reference_selection_changed"});
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[source.id]);
  expect((await catalog(colleague,form)).items).toEqual([]);
  expect((await catalog(colleague,groupB)).items).toEqual([]);
});

it("keeps a published source, its original file and editable future default connected after the source is renamed", async () => {
  const context = {section, middleTitle:"강의료 청구"};
  const source = await create(owner, duty(owner,context.middleTitle));
  const original = await file(source.id,"invoice","당초 청구 양식.txt");
  const detail = () => asActor<WorkflowDetails>(owner,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,source.id]);
  const publish = (body: object, actor = manager) => asActor<WorkflowProcedureTemplate>(actor,
    "select public.portal_staff_workflow_map_procedure_save_v1($1,$2,$3) result",[project,actor,body]);
  const base = {...context, boardTaskId:null, category:"general", expectedRevision:0, steps,
    sourceCaseId:source.id, sourceRevision:(await detail()).case.revision, expectedSourceProcedureId:null};
  const saved = await publish(base);
  expect(await publish(base)).toEqual(saved);
  await expect(publish(base,colleague)).rejects.toMatchObject({code:"42501"});
  expect((await detail()).case).toMatchObject({mapProcedureId:saved.id, mode:"new"});
  expect((await detail()).case.templateId).toBeUndefined();
  await mark(owner,{caseId:source.id},source.id,original.id,true);
  const title = "강의료 정산 수정본";
  await asActor(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),
    {op:"edit",id:source.id,expectedRevision:1,title,dueOn:null}]);
  expect((await detail()).case).toMatchObject({title,mapProcedureId:saved.id});
  expect((await catalog(owner,context)).items).toMatchObject([{file:{id:original.id},sourceTitle:title,isDefault:true}]);
  expect((await catalog(owner,{section,middleTitle:title})).items).toEqual([]);
  const next = await create(owner,{...duty(owner,"이번 달 청구"),referenceFiles:[{sourceCaseId:source.id,fileId:original.id}]});
  expect((await catalog(owner,{caseId:next.id,referencesOnly:true})).items).toMatchObject([{file:{id:original.id}}]);
  const updated = await publish({...base,expectedRevision:1,expectedSourceProcedureId:saved.id});
  expect(updated).toMatchObject({id:saved.id,revision:2});
  await expect(publish({...base,middleTitle:"다른 분류"})).rejects.toMatchObject({code:"40001"});
  const rebound = await publish({...base,middleTitle:"다른 분류",expectedSourceProcedureId:saved.id});
  expect(rebound.id).not.toBe(saved.id);
  expect((await detail()).case.mapProcedureId).toBe(rebound.id);
  await expect(publish({...base,expectedRevision:2,expectedSourceProcedureId:saved.id})).rejects.toMatchObject({code:"40001"});
  await expect(publish({...base,sourceCaseId:randomUUID()})).rejects.toMatchObject({code:"42501"});
});
