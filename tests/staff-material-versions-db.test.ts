import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotHelperC, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const name of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261224012149_staff_pending_materials",
  ]) await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8").replace(/\r\n/g,"\n"));
  const grants=async()=> (await db.query(`select admin_option,inherit_option,set_option,
    has_schema_privilege('portal_foundation_executor','portal_private','create') private_create,
    has_schema_privilege('portal_foundation_executor','public','create') public_create
    from pg_auth_members where roleid='portal_foundation_executor'::regrole and member=current_user::regrole`)).rows;
  // Measure the same private file with the original and upgraded search implementations.
  const sample=await createDotCase(), key=randomUUID();
  await prepare(sample,key,hash,"통합견적서.txt");
  await asActor(owner,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,owner,sample,key]);
  async function findSample(actor:string) {
    const hits:boolean[]=[];
    for (const query of ["통합견적서.txt","ㅌㅎㄱㅈㅅ","통ㅎ견ㅈ서","통합 견적"]) {
      hits.push((await catalog(actor,query)).items.some(item=>item.file.id===key));
    }
    return hits;
  }
  expect(await findSample(owner)).toEqual([true,false,false,false]);
  expect(await findSample(colleague)).toEqual([false,false,false,false]);
  const before=await grants();
  await db.exec(readFileSync("supabase/migrations/20261228020100_staff_material_versions.sql","utf8").replace(/\r\n/g,"\n"));
  expect(await grants()).toEqual(before);
  expect(await findSample(owner)).toEqual([true,true,true,true]);
  expect(await findSample(colleague)).toEqual([false,false,false,false]);
},90_000);
afterAll(() => db.close());
type Material = { id:string; caseId:string; sha256:string; ancestry?: {parentFileId:string; parentCaseId:string;edition:number;reason:string} };
const hash="a".repeat(64);
async function prepare(id:string,file:string,digest:string,name:string) {
  const {path}=await asActor<{path:string}>(owner,
    "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,'inspect',$6,'text/plain',3,$7) result",
    [project,owner,id,file,sourceStep,name,digest]);
  await asActor(owner,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,owner,{size:3,mimetype:"text/plain"}]);
  return path;
}
const catalog=(actor:string,query:string)=>asActor<{items:{file:Material;locationCount:number}[]}>(actor,
  "select public.portal_staff_workflow_material_library_v1($1,$2,$3) result",[project,actor,query]);
const revise=(id:string,file:string,source:string,parent:string,actor=owner,digest=hash,reason="날짜 수정",check=false)=>
  asActor<Material>(actor,"select public.portal_staff_material_revision_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
    [project,actor,id,file,source,parent,digest,reason,check]);
const list=(id:string,actor=owner)=>asActor<Material[]>(actor,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,actor,id]);
const count=(actor:string,path:string)=>asActor<number>(actor,"select count(*)::integer result from storage.objects where name=$1",[path]);

it("confirms a changed copy and its parent atomically, keeps the source and scopes checkout after withdrawal", async()=>{
  const source=await createDotCase(), target=await createDotCase(), parent=randomUUID(), file=randomUUID();
  const path=await prepare(source,parent,hash,"회의록.txt");
  await asActor(owner,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,owner,source,parent]);
  const before=await list(source);
  const link=()=>asActor(owner,"select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,'inspect',$5,$6) result",
    [project,owner,target,sourceStep,source,parent]);
  expect(await link()).toEqual(await link());
  expect((await catalog(owner,"ㅎ의ㄹ")).items).toMatchObject([{locationCount:2,file:{id:parent}}]);
  expect(await revise(target,file,source,parent,owner,hash,"날짜 수정",true)).toEqual({ready:true});
  await prepare(target,file,"b".repeat(64),"회의록 수정본.txt");
  await expect(revise(target,file,source,parent,colleague)).rejects.toMatchObject({code:"42501"});
  await expect(revise(target,file,source,parent,owner,"c".repeat(64))).rejects.toMatchObject({code:"42501"});
  expect(await list(target)).toHaveLength(1);
  const saved=await revise(target,file,source,parent);
  expect(saved).toMatchObject({id:file,caseId:target,sha256:"b".repeat(64),visibilityMode:"private",
    ancestry:{parentFileId:parent,parentCaseId:source,edition:2,reason:"날짜 수정"}});
  expect(await revise(target,file,source,parent)).toEqual(saved);
  await expect(revise(target,file,source,parent,owner,hash,"다른 이유")).rejects.toMatchObject({code:"40001"});
  expect(await list(source)).toEqual(before);
  expect((await list(target)).filter(row=>row.id===file)).toEqual([expect.objectContaining(saved)]);
  expect((await catalog(owner,"회의록.txt")).items[0]).toMatchObject({file:{id:parent},hasNewer:true,canRevise:true});
  const next=randomUUID();
  await prepare(target,next,"c".repeat(64),"회의록 최종검토.txt");
  expect((await revise(target,next,target,file,owner,"b".repeat(64))).ancestry).toMatchObject({edition:3,parentFileId:file});
  expect((await catalog(owner,"ᄒᄋᄅ")).items).toHaveLength(3);
  expect((await catalog(owner,"회의ㄹ 점검")).items).toHaveLength(3);
  expect((await catalog(owner,"^(.*)")).items).toEqual([]);
  for (const other of [colleague,dotHelperC]) {
    expect((await catalog(other,"회의록")).items).toEqual([]);
    expect(await count(other,path)).toBe(0);
    await expect(asActor(other,"select count(*) result from portal_private.staff_material_versions",[])).rejects.toMatchObject({code:"42501"});
  }
  expect((await list(target,manager)).every(row=>!row.ancestry)).toBe(true);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=now() where id=$1",[source]);
  expect((await list(target)).find(row=>row.id===file)?.ancestry).toBeUndefined();
  await expect(revise(target,file,source,parent)).rejects.toMatchObject({code:"42501"});
  expect(await count(owner,path)).toBe(0);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=null where id=$1",[source]);
  expect((await list(target)).find(row=>row.id===file)?.ancestry?.parentFileId).toBe(parent);
},30_000);
