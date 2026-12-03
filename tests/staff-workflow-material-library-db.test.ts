import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

const step = workflowProcedures.general.steps[0].key;
type Attachment = { id:string; caseId:string; originalFileId?:string; originalCaseId?:string; canShareOriginal?:boolean };
type Catalog = { sections:string[]; items:{file:Attachment;section:string;dotTitle:string|null;sameDot:boolean;originalCaseTitle:string}[]; hasMore:boolean };

beforeAll(async () => {
  await openStaffWorkflowDatabase();
  for (const migration of ["20261202074312_staff_workflow_stage_help","20261203031500_staff_workflow_material_library"]) {
    await db.exec(readFileSync("supabase/migrations/"+migration+".sql","utf8"));
  }
},30000);
afterAll(() => db.close());

async function createCase(actor:string,title:string,dotTitle:string,section:string,visibility="private") {
  const dot = {key:randomUUID(),title:dotTitle,important:false,done:false};
  const steps = workflowProcedures.general.steps.map((s,i)=>i===0 ? {...s,subtasks:[dot]} : s);
  const command = {op:"create",task:{op:"create",title,assigneeId:actor,dueOn:null,visibility,structure:{section,workType:null,checklist:[]}},
    mode:"new",category:"general",sourceCaseId:null,year:2026,basisVersion:workflowProcedures.general.version,steps};
  const {id} = await asActor<{id:string}>(actor,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,actor,randomUUID(),command]);
  return {id,dot};
}
function reserve(actor:string,caseId:string,id:string,dot:string|null,name:string) {
  return asActor<{path:string}>(actor,"select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,$6,$7,'text/plain',3,$8) result",
    [project,actor,caseId,id,step,dot,name,"a".repeat(64)]);
}
async function put(actor:string,caseId:string,id:string,path:string) {
  await asActor(actor,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,actor,{size:3,mimetype:"text/plain"}]);
  return asActor<Attachment>(actor,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,actor,caseId,id]);
}
function link(actor:string,caseId:string,dot:string,source:string,file:string) {
  return asActor<Attachment>(actor,"select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,$5,$6,$7) result",[project,actor,caseId,step,dot,source,file]);
}
function unlink(actor:string,caseId:string,linkId:string) {
  return asActor<boolean>(actor,"select public.portal_staff_workflow_unlink_material_v1($1,$2,$3,$4) result",[project,actor,caseId,linkId]);
}
function catalog(actor:string,query="",section="",dotTitle="",offset=0,dotKey="") {
  return asActor<Catalog>(actor,"select public.portal_staff_workflow_material_library_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,actor,query,section,dotTitle,offset,dotKey]);
}
function files(actor:string,id:string) {
  return asActor<Attachment[]>(actor,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,actor,id]);
}
function send(actor:string,caseId:string,fileId:string,recipientId:string) {
  return asActor(actor,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project,actor,randomUUID(),{op:"send",caseId,stepKey:step,recipientId,note:"자료를 확인해 주세요",fileIds:[fileId]}]);
}
const objectCount = (actor:string,path:string) => asActor<number>(actor,"select count(*)::integer result from storage.objects where name=$1",[path]);

it("reuses an archived original from an open DOT without copying, remembers changes in classification, and corrects a reference",async () => {
  const source=await createCase(owner,"제출본 정리","영수증 수집","예산·회계");
  const target=await createCase(owner,"증빙 취합","거래 증빙 검토","직원 인사");
  const fileId=randomUUID();
  const {path}=await reserve(owner,source.id,fileId,source.dot.key,"업무 증빙.txt");
  expect((await catalog(owner,"업무 증빙")).items).toEqual([]);
  await put(owner,source.id,fileId,path);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종료' where id=$1",[source.id]);
  const alias = await link(owner,target.id,target.dot.key,source.id,fileId);
  expect(alias).toMatchObject({caseId:target.id,originalFileId:fileId,originalCaseId:source.id,canShareOriginal:true,dotKey:target.dot.key});
  expect(await link(owner,target.id,target.dot.key,source.id,fileId)).toEqual(alias);
  expect((await files(owner,target.id)).map(a=>a.id)).toEqual([alias.id]);
  expect(await objectCount(owner,path)).toBe(1);
  expect((await catalog(owner,"업무 증빙","직원 인사","거래 증빙 검토")).items).toMatchObject([
    {sameDot:true,section:"직원 인사",originalCaseTitle:"제출본 정리",file:{caseId:source.id,id:fileId}}]);
  expect((await catalog(owner,"업무 증빙","예산·회계","")).items).toHaveLength(1);
  expect((await catalog(owner,"업무 증빙","","바뀐 DOT 제목",0,target.dot.key)).items[0].sameDot).toBe(true);
  await expect(db.query("update portal_private.staff_workflow_steps set timeline='{}' where case_id=$1 and step_key=$2",[target.id,step]))
    .rejects.toThrow("staff_workflow_dot_has_evidence");
  await send(owner,target.id,fileId,colleague);
  expect(await unlink(owner,target.id,alias.id)).toBe(true);
  expect(await unlink(owner,target.id,alias.id)).toBe(true);
  expect(await files(owner,target.id)).toEqual([]);
  expect((await catalog(owner,"업무 증빙","직원 인사")).items).toEqual([]);
  expect((await catalog(owner,"업무 증빙","예산·회계")).items).toHaveLength(1);
  expect(await objectCount(colleague,path)).toBe(1); // Deliberately handed off before correction.
  expect((await catalog(colleague,"업무 증빙")).items).toEqual([]); // A handoff by itself is not source-case access.
});

it("enforces both cases at read/link time and does not let a teammate forward somebody else's original",async () => {
  const source=await createCase(owner,"기관 자료","결과 수집","교육생 관리","team");
  const target=await createCase(colleague,"검토 자료","완료 점검","직원 인사");
  const fileId=randomUUID();
  const {path}=await reserve(owner,source.id,fileId,source.dot.key,"자료 확인.txt");
  await put(owner,source.id,fileId,path);
  const alias=await link(colleague,target.id,target.dot.key,source.id,fileId);
  expect(alias.canShareOriginal).toBe(false);
  await expect(send(colleague,target.id,fileId,owner)).rejects.toThrow("staff_workflow_invalid_files");
  await expect(link(owner,target.id,target.dot.key,source.id,fileId)).rejects.toMatchObject({code:"42501"});
  await expect(unlink(owner,target.id,alias.id)).rejects.toMatchObject({code:"42501"});
  expect((await catalog(owner,"자료 확인","직원 인사")).items).toEqual([]);
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[source.id]);
  expect(await files(colleague,target.id)).toEqual([]);
  expect((await catalog(colleague,"자료 확인")).items).toEqual([]);
  expect(await objectCount(colleague,path)).toBe(0);
  await expect(link(colleague,target.id,target.dot.key,source.id,fileId)).rejects.toMatchObject({code:"42501"});
  expect((await files(manager,target.id)).map(f=>f.id)).toEqual([alias.id]);
  await db.query("update portal_private.staff_duty_tasks set shared_team='교육팀' where id=$1",[target.id]);
  expect((await catalog(owner,"자료 확인","직원 인사")).items).toHaveLength(1);
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[target.id]);
  await expect(files(owner,target.id)).rejects.toMatchObject({code:"42501"});
  expect((await catalog(owner,"자료 확인","직원 인사")).items).toEqual([]);
  expect((await catalog(owner,"자료 확인","교육생 관리")).items).toHaveLength(1);
  await expect(asActor(owner,"select public.portal_staff_workflow_material_library_v1($1,$2) result",[randomUUID(),owner]))
    .rejects.toMatchObject({code:"42501"});
  await expect(catalog(randomUUID())).rejects.toMatchObject({code:"42501"});
});

it("lets a manager upload to a DOT on an open case while preserving other uploads and help-request boundaries",async () => {
  const target=await createCase(owner,"행사 자료","자료 확인","행사");
  const id=randomUUID();
  await expect(reserve(manager,target.id,randomUUID(),null,"단계 자료.txt")).rejects.toMatchObject({code:"42501"});
  await expect(reserve(colleague,target.id,randomUUID(),target.dot.key,"직원 입력.txt")).rejects.toMatchObject({code:"42501"});
  const {path}=await reserve(manager,target.id,id,target.dot.key,"확인 목록.txt");
  expect(await put(manager,target.id,id,path)).toMatchObject({id,caseId:target.id});
  expect(await link(manager,target.id,target.dot.key,target.id,id)).toMatchObject({id,caseId:target.id});
  const help=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"request",caseId:target.id,stepKey:step,dotKey:target.dot.key,recipientId:colleague,note:"증빙 요청"}]);
  const delegated=randomUUID();
  const prepared=await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'응답 자료.txt','text/plain',3,$7) result",
    [project,colleague,target.id,help.id,delegated,step,"a".repeat(64)]);
  await put(colleague,target.id,delegated,prepared.path);
  expect(await objectCount(colleague,prepared.path)).toBe(1);
  expect((await catalog(colleague,"응답 자료")).items).toEqual([]);
  const own=await createCase(colleague,"개인 건","검토","기타");
  await expect(link(colleague,own.id,own.dot.key,target.id,delegated)).rejects.toMatchObject({code:"42501"});
});

it("returns deterministic pages of searchable files with section filters and direct-table access denied",async () => {
  const target=await createCase(owner,"쪽 나누기","자료 확인","검색 시험");
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    select $1,$2,gen_random_uuid(),'material','검색문서'||n||'.txt','text/plain',3,$3,$4,'담당자',now() from generate_series(1,32) n`,
    [project,target.id,"a".repeat(64),owner]);
  const finalFile=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,'final','검색문서-확정본.txt','text/plain',3,$4,$5,'담당자',now())`,[project,target.id,finalFile,"a".repeat(64),owner]);
  await expect(link(owner,target.id,target.dot.key,target.id,finalFile)).rejects.toMatchObject({code:"42501"});
  const first=await catalog(owner,"검색문서","검색 시험");
  const second=await catalog(owner,"검색문서","검색 시험","",30);
  expect(first.sections).toContain("검색 시험");
  expect(first.hasMore).toBe(true);
  expect(second.hasMore).toBe(false);
  expect(first.items).toHaveLength(30);
  expect(second.items).toHaveLength(2);
  expect(new Set([...first.items,...second.items].map(i=>i.file.id)).size).toBe(32);
  await expect(asActor(owner,"select count(*) result from portal_private.staff_workflow_material_links",[])).rejects.toMatchObject({code:"42501"});
});
