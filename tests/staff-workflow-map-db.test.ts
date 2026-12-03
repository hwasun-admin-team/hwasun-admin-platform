import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import type { WorkflowMapSnapshot, WorkflowMapLink } from "../src/staff-workflow-map";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

const procedure=workflowProcedures.general, step=procedure.steps[0].key, next=procedure.steps[1].key;
const dots=[{key:"invoice",title:"제출 확인",important:true,done:false},{key:"review",title:"추가 확인",important:false,done:true}];
type Json=Record<string,unknown>;
let oldParent:string,oldBand:string,oldRecurring:string,oldOccurrence:string,oldWhole:string,oldOffAnchor:string;
beforeAll(async () => {
  await openStaffWorkflowDatabase();
  await db.exec("create table portal_private.staff_purchase_executions(project_id uuid,case_id uuid,state text); grant select on portal_private.staff_purchase_executions to portal_foundation_executor;");
  for(const migration of ["20261202074312_staff_workflow_stage_help","20261202074455_staff_workflow_expenditure",
    "20261203031500_staff_workflow_material_library"]) {
    await db.exec(readFileSync("supabase/migrations/"+migration+".sql","utf8"));
  }
  oldParent=await createCase(owner,"기존 최종 업무");
  oldRecurring=await createCase(owner,"기존 반복 업무");
  await db.query("update portal_private.staff_duty_tasks set calendar=$1 where id=$2",
    [{startOn:"2026-12-01",importance:"low",color:null,recurring:true},oldRecurring]);
  oldOccurrence=(await add(owner,oldParent,oldRecurring)).id;
  oldBand=await createCase(owner,"기존 단일 띠");
  oldWhole=(await add(owner,oldParent,oldBand)).id;
  oldOffAnchor=(await flow(owner,{op:"link",caseId:oldParent,stepKey:step,dutyId:oldBand,childIndex:null,occurrenceOn:"2026-12-08"})).id;
  await db.exec(readFileSync("supabase/migrations/20261203051000_staff_workflow_map.sql","utf8"));
},30000);
afterAll(()=>db.close());
const map=(actor:string)=>asActor<WorkflowMapSnapshot>(actor,"select public.portal_staff_workflow_map_v1($1,$2) result",[project,actor]);
const flow=(actor:string,command:Json,req=randomUUID())=>asActor<{id:string}>(actor,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,actor,req,command]);
async function createCase(actor:string,title:string,visibility="private") {
  const cmd={op:"create",task:{op:"create",title,assigneeId:actor,visibility,dueOn:"2026-12-31"},
    category:"general",mode:"new",sourceCaseId:null,basisVersion:procedure.version,year:2026,
    steps:procedure.steps.map((s,i)=>i===0?{...s,subtasks:dots.map(d=>({...d,done:false}))}:s)};
  return (await asActor<{id:string}>(actor,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),cmd])).id;
}
async function original(caseId:string,kind="material",dotKey:string|null="invoice") {
  const id=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,step_key,dot_key,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,$4,$5,$6,'원본.txt','text/plain',3,$7,$8,'직원',now())`,[project,caseId,id,kind,step,dotKey,"a".repeat(64),owner]);
  return id;
}
const add=(actor:string,parent:string,child:string,fileIds?:string[],at=step)=>flow(actor,
  {op:"link",caseId:parent,stepKey:at,dutyId:child,childIndex:null,occurrenceOn:"2026-12-31",...(fileIds&&{fileIds})});
const move=(actor:string,link:WorkflowMapLink,to:string,toStep=step,req=randomUUID())=>asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_map_move_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result",
  [project,actor,req,link.id,link.caseId,link.stepKey,to,toStep,link.revision,link.sourceRevision]);
const classify=(actor:string,id:string,revision:number,choice:string|null)=>asActor<{revision:number;archiveClass:string|null}>(actor,
  "select public.portal_staff_workflow_map_classify_v1($1,$2,$3,$4,$5) result",[project,actor,id,revision,choice]);

it("projects only confirmed, visible relations, real calendar dates, and deduplicated accessible evidence",async()=>{
  const parent=await createCase(owner,"공유 취합","team"), daily=await createCase(owner,"일별 확인");
  const material=await original(daily);
  const final=await original(parent,"final",null);
  const {id}=await add(owner,parent,daily,[material]);
  await db.query("update portal_private.staff_duty_tasks set calendar=$1 where id=$2",[{startOn:"2026-12-08",importance:"high",color:null,recurring:true},daily]);
  for(const dot of dots) await asActor(owner,"select public.portal_staff_workflow_link_material_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,owner,parent,step,dot.key,daily,material]);
  await db.query("insert into portal_private.staff_purchase_executions values($1,$2,'submitted')",[project,parent]);
  const full=await map(owner), summary=full.cases.find(c=>c.id===parent)!;
  expect(summary).toMatchObject({materialCount:2,purchaseLinked:true,expenditure:true});
  expect(summary.stages[0]).toMatchObject({materialCount:2,dots:dots.map(d=>({key:d.key,materialCount:1}))});
  expect(full.links.find(e=>e.id===id)).toMatchObject({dutyId:daily,caseId:parent,hasWorkflow:true,materialCount:1,revision:1,
    startOn:"2026-12-08",dueOn:"2026-12-31",occurrenceOn:"2026-12-31",recurring:true,canMove:true});
  expect(JSON.stringify(full)).not.toContain(material);
  expect(JSON.stringify(full)).not.toContain(final);
  const reader=await map(colleague);
  expect(reader.cases.find(c=>c.id===parent)).toMatchObject({canEdit:false,materialCount:0});
  expect(reader.links.some(e=>e.id===id)).toBe(false);
  expect(reader.cases.some(c=>c.id===daily)).toBe(false);
  await expect(asActor(owner,"select public.portal_staff_workflow_map_v1($1,$2) result",[project,manager])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner,"select public.portal_staff_workflow_map_v1($1,$2) result",[randomUUID(),owner])).rejects.toMatchObject({code:"42501"});
});

it("rolls up only reachable, visible originals with distinct provenance, preserving the selected evidence of a specific recurring occurrence",async()=>{
  const goal=await createCase(owner,"최종 지출","team"), ledger=await createCase(owner,"월별 대장","team");
  const backup=await createCase(owner,"다른 경로","team"), daily=await createCase(owner,"일일 기록","team");
  const slip=await original(daily), restricted=await original(daily,"final",null);
  await add(owner,goal,ledger);
  await add(owner,goal,backup);
  await add(owner,ledger,daily,[slip]);
  await add(owner,backup,daily);
  const catalog=(actor:string,id:string,offset=0)=>asActor<{total:number;hasMore:boolean;items:{
    file:{id:string;caseId:string};direct:boolean;originalCaseTitle:string;origins:{caseId:string;kind:string}[]}[]}>(actor,
    "select public.portal_staff_workflow_map_evidence_v1($1,$2,$3,$4) result",[project,actor,id,offset]);
  const selected=await catalog(owner,goal), user=await catalog(colleague,goal);
  expect((await map(owner)).cases.find(c=>c.id===goal)).toMatchObject({materialCount:0,rollupMaterialCount:2});
  expect(selected).toMatchObject({total:2,hasMore:false});
  expect(selected.items.find(row=>row.file.id===slip)).toMatchObject({file:{caseId:daily},originalCaseTitle:"일일 기록",direct:false});
  expect(selected.items.find(row=>row.file.id===slip)!.origins.map(o=>[o.caseId,o.kind])).toEqual(expect.arrayContaining([[daily,"submitted"],[ledger,"linked"]]));
  expect((await catalog(owner,ledger)).items.find(row=>row.file.id===slip)?.direct).toBe(true);
  expect(user.total).toBe(1);
  expect(user.items.every(row=>row.file.id!==restricted)).toBe(true);
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id in ($1,$2)",[ledger,backup]);
  expect((await map(colleague)).cases.find(c=>c.id===goal)).toMatchObject({materialCount:0,rollupMaterialCount:0});
  expect((await catalog(colleague,goal)).items).toEqual([]);
  expect((await catalog(colleague,daily)).total).toBe(1); // A visible leaf reached only through hidden intermediaries is outside this goal.
  await expect(catalog(colleague,ledger)).rejects.toMatchObject({code:"42501"});

  const otherGoal=await createCase(owner,"특정 회차");
  await db.query("update portal_private.staff_duty_tasks set calendar=$1 where id=$2",
    [{startOn:"2026-12-02",importance:"normal",color:null,recurring:true},daily]);
  await flow(owner,{op:"link",caseId:otherGoal,stepKey:step,dutyId:daily,childIndex:null,occurrenceOn:"2026-12-09",fileIds:[slip]});
  const occurrence=await catalog(owner,otherGoal);
  expect(occurrence.total).toBe(1);
  expect(occurrence.items[0]).toMatchObject({file:{id:slip},direct:true,origins:[{caseId:otherGoal,kind:"linked"}]});
  expect((await map(owner)).cases.find(c=>c.id===otherGoal)).toMatchObject({materialCount:1,rollupMaterialCount:1});

  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    select $1,$2,gen_random_uuid(),'material',n||'.txt','text/plain',1,$3,$4,'담당자',now() from generate_series(1,31) n`,[project,daily,"a".repeat(64),owner]);
  const page1=await catalog(owner,goal),page2=await catalog(owner,goal,30);
  expect(page1).toMatchObject({total:33,hasMore:true}); expect(page1.items).toHaveLength(30);
  expect(page2).toMatchObject({total:33,hasMore:false}); expect(page2.items).toHaveLength(3);
  expect(new Set([...page1.items,...page2.items].map(row=>row.file.id)).size).toBe(33);
});

it("freezes the intent of legacy links and distinguishes an explicit whole recurring workflow from its first occurrence",async()=>{
  const oldMap=await map(owner);
  expect(oldMap.links.find(l=>l.id===oldOccurrence)).toMatchObject({wholeCase:false});
  expect(oldMap.links.find(l=>l.id===oldOffAnchor)).toMatchObject({wholeCase:false,occurrenceOn:"2026-12-08"});
  expect(oldMap.links.find(l=>l.id===oldWhole)).toMatchObject({wholeCase:true,occurrenceOn:"2026-12-31"});
  const explicit={op:"link",caseId:oldParent,stepKey:step,dutyId:oldBand,childIndex:null};
  expect((await flow(owner,{...explicit,occurrenceOn:null,wholeCase:true})).id).toEqual(oldWhole);
  const anchor=(await flow(owner,{...explicit,occurrenceOn:"2026-12-31",wholeCase:false})).id;
  expect(anchor).not.toEqual(oldWhole);
  expect((await flow(owner,{...explicit,occurrenceOn:"2026-12-31",wholeCase:false})).id).toEqual(anchor);
  const another=await createCase(owner,"다른 출처");
  const otherWhole=await flow(owner,{...explicit,caseId:another,occurrenceOn:null,wholeCase:true});
  const otherEdge=(await map(owner)).links.find(l=>l.id===otherWhole.id)!;
  await expect(move(owner,otherEdge,oldParent)).rejects.toThrow("staff_workflow_dot_already_linked");
  const goal=await createCase(owner,"회차 구분"),slip=await original(oldRecurring);
  await original(oldRecurring);
  const firstDay=await add(owner,goal,oldRecurring,[slip]); // Occurrence exactly equals its saved deadline.
  let current=await map(owner);
  expect(current.links.find(l=>l.id===firstDay.id)).toMatchObject({wholeCase:false,occurrenceOn:"2026-12-31"});
  expect(current.cases.find(c=>c.id===goal)).toMatchObject({materialCount:1,rollupMaterialCount:1});
  await db.query("update portal_private.staff_duty_tasks set calendar=$1 where id=$2",
    [{startOn:null,importance:"low",color:null,recurring:false},oldRecurring]);
  current=await map(owner);
  expect(current.links.find(l=>l.id===firstDay.id)).toMatchObject({wholeCase:false});
  expect(current.links.find(l=>l.id===oldOccurrence)).toMatchObject({wholeCase:false});
  expect(current.cases.find(c=>c.id===goal)).toMatchObject({materialCount:1,rollupMaterialCount:1});
  await db.query("update portal_private.staff_duty_tasks set calendar=$1 where id=$2",
    [{startOn:"2026-12-01",importance:"low",color:null,recurring:true},oldRecurring]);
  const cmd={op:"link",caseId:goal,stepKey:step,dutyId:oldRecurring,childIndex:null,occurrenceOn:null,wholeCase:true};
  await expect(flow(owner,{...cmd,occurrenceOn:"2026-12-31"})).rejects.toMatchObject({code:"22023"});
  const whole=await flow(owner,cmd);
  expect(whole.id).not.toBe(firstDay.id);
  current=await map(owner);
  expect(current.links.find(l=>l.id===whole.id)).toMatchObject({wholeCase:true,occurrenceOn:null});
  expect(current.cases.find(c=>c.id===goal)).toMatchObject({materialCount:1,rollupMaterialCount:2});
});

it("repoints the same edge atomically with its originals, occurrence, and retry receipt; stale evidence editors cannot restore its old location",async()=>{
  const a=await createCase(owner,"첫 업무"),b=await createCase(owner,"두 번째 업무"),child=await createCase(owner,"실제 일");
  const fid=await original(child);
  const {id}=await add(owner,a,child,[fid]);
  const initial=(await map(owner)).links.find(e=>e.id===id)!;
  const stale={op:"link",caseId:a,stepKey:step,dutyId:child,childIndex:null,occurrenceOn:"2026-12-31",sourceRevision:initial.sourceRevision,linkId:id,expectedLinkRevision:1,fileIds:[]};
  await expect(move(colleague,initial,b)).rejects.toMatchObject({code:"42501"});
  await expect(move(owner,{...initial,sourceRevision:999},b)).rejects.toMatchObject({code:"40001"});
  const req=randomUUID();
  expect(await move(owner,initial,b,next,req)).toEqual({id});
  expect(await move(owner,initial,b,next,req)).toEqual({id});
  await expect(move(owner,initial,b,step,req)).rejects.toMatchObject({code:"40001"});
  await expect(flow(owner,stale)).rejects.toMatchObject({code:"40001"});
  await expect(flow(owner,{op:"unlink",caseId:a,linkId:id,expectedLinkRevision:1})).rejects.toMatchObject({code:"40001"});
  const moved=(await map(owner)).links.find(e=>e.id===id)!;
  expect(moved).toMatchObject({caseId:b,stepKey:next,revision:2,dutyId:child,materialCount:1,occurrenceOn:initial.occurrenceOn});
  await add(owner,child,a);
  await expect(move(owner,moved,a)).rejects.toThrow("staff_workflow_link_cycle");
  const other=await createCase(owner,"세 번째 업무");
  await add(owner,other,child);
  await expect(move(owner,moved,other)).rejects.toThrow("staff_workflow_dot_already_linked");
  expect((await map(owner)).links.find(e=>e.id===id)).toEqual(moved);
  await flow(owner,{...stale,caseId:b,stepKey:next,expectedLinkRevision:2});
  await expect(move(owner,moved,other)).rejects.toMatchObject({code:"40001"});
  await expect(flow(owner,{op:"unlink",caseId:b,linkId:id,expectedLinkRevision:2})).rejects.toMatchObject({code:"40001"});
  await flow(owner,{op:"unlink",caseId:b,linkId:id,expectedLinkRevision:3});
  expect((await map(owner)).links.some(e=>e.id===id)).toBe(false);
});

it("rechecks the originating task for moving selected materials and guarded edits after its sharing scope changes",async()=>{
  const target=await createCase(owner,"대상 업무"), another=await createCase(owner,"다른 대상");
  const source=await createCase(colleague,"공유 원본","team");
  const fid=await original(source);
  const {id}=await add(manager,target,source,[fid]);
  const edge=(await map(owner)).links.find(e=>e.id===id)!;
  expect(edge.canMove).toBe(false);
  await expect(move(owner,edge,another)).rejects.toMatchObject({code:"42501"});
  await expect(flow(owner,{op:"link",caseId:target,stepKey:step,dutyId:source,childIndex:null,occurrenceOn:edge.occurrenceOn,
    linkId:id,expectedLinkRevision:edge.revision,fileIds:[]})).rejects.toMatchObject({code:"42501"});
  await db.query("update portal_private.staff_duty_tasks set shared_team=null where id=$1",[source]);
  expect((await map(owner)).links.some(e=>e.id===id)).toBe(false);
  await expect(flow(owner,{op:"unlink",caseId:target,linkId:id,expectedLinkRevision:edge.revision})).rejects.toMatchObject({code:"40001"});
  expect((await map(manager)).links.find(e=>e.id===id)?.materialCount).toBe(1);
});

it("keeps completed classifications optional, scoped and separate from financial intent and actual time of closure",async()=>{
  const id=await createCase(owner,"종결 기록","team");
  await expect(classify(owner,id,1,"general")).rejects.toMatchObject({code:"22023"});
  const frozen="2026-11-30T05:03:47.000+00:00";
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='완료',updated_at=$1,expenditure=false where id=$2",[frozen,id]);
  await expect(classify(colleague,id,1,"evidence")).rejects.toMatchObject({code:"42501"});
  expect((await map(owner)).cases.find(c=>c.id===id)?.archiveClass).toBeNull();
  expect(await classify(owner,id,1,"evidence")).toEqual({id,revision:2,archiveClass:"evidence"});
  expect(await classify(owner,id,1,"evidence")).toMatchObject({revision:2});
  await expect(classify(owner,id,1,"general")).rejects.toMatchObject({code:"40001"});
  await expect(classify(owner,id,2,"other")).rejects.toMatchObject({code:"22023"});
  await classify(manager,id,2,"pending");
  await classify(owner,id,3,"general");
  const selected=(await map(owner)).cases.find(c=>c.id===id)!;
  expect(selected).toMatchObject({archiveClass:"general",expenditure:false,revision:4,status:"closed",canEdit:true});
  expect(Date.parse(selected.completedAt!)).toBe(Date.parse(frozen));
  const list=await asActor<{cases:{id:string;archiveClass:string}[]}>(owner,"select public.portal_staff_workflow_list_v1($1,$2) result",[project,owner]);
  expect(list.cases.find(c=>c.id===id)?.archiveClass).toBe("general");
  expect(await classify(owner,id,4,null)).toMatchObject({archiveClass:null,revision:5});
});
