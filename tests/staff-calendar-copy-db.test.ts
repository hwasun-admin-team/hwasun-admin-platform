import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { favoriteItems, newFavoritePlan } from "../src/calendar-favorite-options";
import { copyCommand, copyDateError, dotSlot, projectFavorite } from "../src/calendar-favorite-plan";
import { expenseDraftFor } from "../src/workflow-dot-expense-fields";
import { stageExpenseTotals } from "../src/staff-workflow-dot-expense";
import { copyOutline } from "../src/calendar-copy-outline";
import { chooseDot, chooseStage, reuseStages, selectedReuse } from "../src/calendar-reuse-plan";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";
import { favoriteChecklist, favoriteMetadata, personalCopy } from "../src/calendar-personal-copy";
import { calendarFavoriteGroups, calendarQuickCategories } from "../src/shared-duty-calendar-suggestions";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDetails, WorkflowStepDefinition } from "../src/staff-workflow-model";
import { seoulToday } from "../src/directory-presentation";
import { createStaffWorkflowFilesApi, workflowFileDigest } from "../src/staff-workflow-files-api";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotWorkflowCommand, setupDotPlanDatabase, sourceStep, nextStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  // Function-source replacements in the selection migration use repository LF anchors.
  for (const name of [
    "20261204004601_staff_workflow_stage_memos",
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261210103300_staff_duty_band_scope","20261214034413_staff_workflow_stage_references",
    "20261218012604_staff_workflow_dot_amount", "20261218012746_staff_workflow_dot_amount_check",
    "20261218030625_staff_duty_calendar_priority","20261221064648_staff_calendar_copy","20261221073712_staff_calendar_reuse",
    "20261222044455_staff_calendar_reuse_selection", "20261228020300_staff_copy_selection",
  ]) await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8").replace(/\r\n/g, "\n"));
}, 90000);
afterAll(() => db.close());

type Receipt = {id:string; revision:number};
type Material = {id:string; originalCaseId:string; originalFileId:string; dotKey:string; stepKey:string};
const copySql = "select public.portal_staff_calendar_copy_v1($1,$2,$3,$4,$5,$6) result";
const originSql = "select public.portal_staff_calendar_origin_v1($1,$2,$3) result";
function copy(source:string, command:unknown=dotWorkflowCommand(), request=randomUUID(), revision=1, actor=owner) {
  return asActor<Receipt>(actor,copySql,[project,actor,request,source,revision,command]);
}
function origin(id:string, actor=owner) {
  return asActor<{sourceId:string|null}>(actor,originSql,[project,actor,id]);
}
function files(id:string, actor=owner) {
  return asActor<Material[]>(actor,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,actor,id]);
}
async function placements(id:string) {
  const {items} = await asActor<{items:{stepKey:string;file:{id:string}}[]}>(owner,
    "select public.portal_staff_workflow_stage_references_v1($1,$2,$3,null,$4) result",[project,owner,id,{op:"list"}]);
  return items.map(item=>[item.stepKey,item.file.id]);
}
async function put(id:string, dot:string|null, kind="material", committed=true) {
  const file = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files
    (project_id,case_id,id,step_key,dot_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,$5,$6,'점검.txt','text/plain',1,$7,$8,'담당자',case when $9 then now() end)`,
    [project,id,file,sourceStep,dot,kind,"a".repeat(64),owner,committed]);
  return file;
}

it("saves a newly composed favorite and preserves its original when changing the checklist and adding another stage", async () => {
  const base=dotWorkflowCommand();
  const dueOn="2027-01-20";
  const fresh=newFavoritePlan(dueOn);
  const key=randomUUID();
  const dot={key,title:"합성 증빙 확인",important:false,done:false};
  const steps=fresh.steps.map((step,i)=>i ? step : {...step,subtasks:[dot]});
  const task={...base.task,dueOn, title:"합성 무단계 원본에서 등록", structure:{section:"교육운영",workType:null,
    checklist:favoriteItems(undefined,dueOn,[{index:0,title:"교구비 확인"}])}};
  const {id}=await asActor<Receipt>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{...fresh,steps,task,op:"create"}]);
  const get=(id:string)=>asActor<WorkflowDetails>(owner,
    "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,id]).then(r=>r.case);
  const before=await get(id);
  expect(before.steps[0].subtasks?.[0]).toMatchObject(dot);
  const {id:next}=await copy(id,{...fresh,task:{...task,title:"합성 사본",structure:{...task.structure,checklist:[]}},
    op:"create",steps:[...steps,{key:randomUUID(),requirement:"optional",title:"실적 보고"}]});
  expect((await get(next)).steps.at(-1)?.title).toBe("실적 보고");
  expect((await get(id)).steps).toEqual(before.steps);
  const {tasks}=await asActor<{tasks:SharedDuty[]}>(owner,"select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner]);
  expect(tasks.find(t=>t.id===id)?.structure?.checklist[0]).toMatchObject({title:"교구비 확인",workType:null});
  expect(tasks.find(t=>t.id===next)?.structure?.checklist).toHaveLength(0);
});

it("rebuilds a budget favorite from the stored workflow and reuses its stage and DOT files across two periods", async () => {
  const title = "예산 계획 및 운영 관리";
  const command = (body:object)=>asActor<Receipt>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),body]);
  const workflow = (id:string)=>asActor<WorkflowDetails>(owner,
    "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,id]).then(r=>r.case);
  const task = (id:string)=>asActor<{tasks:SharedDuty[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner]).then(r=>r.tasks.find(t=>t.id===id)!);
  const base=dotWorkflowCommand();
  const expense={budgetSource:"교육청",paymentMethod:"카드",subject:"교재 구입",amount:85000};
  const dot={key:"inspect",title:"교재비 증빙 검토",important:true,done:false,evidenceHint:"견적서와 카드 영수증",expense};
  const metadata={leadTeam:null,expenditure:true,budgetSource:"교육청",paymentMethod:"카드",amount:85000,memo:"예산 집행표 확인"};
  const {id:source}=await command({...base,task:{...base.task,title,metadata,
    structure:{section:"예산·회계",workType:"primary",checklist:[
      {title:"잔액 대조",workType:"secondary",childKind:"dot",schedule:{startOn:null,dueOn:"2026-12-27",recurring:false}},
    ]}},steps:base.steps.map((step,i)=>i ? step : {...step,title:"예산 확인",estimatedMinutes:35,subtasks:[dot]})});
  await command({op:"setDotDone",id:source,stepKey:sourceStep,dotKey:"inspect",expectedRevision:1,done:true});
  const stageFile=await put(source,null),dotFile=await put(source,"inspect");
  const before=await workflow(source);
  expect(before.steps[0].subtasks?.[0].done).toBe(true);
  let previous=source;
  for (const [due,check] of [["2027-01-28","2027-01-27"],["2027-02-28","2027-02-27"]]) {
    const original=await task(previous);
    const day=seoulToday(new Date(original.assignedAt));
    const groups=calendarQuickCategories([], [original], undefined, day, undefined, owner);
    const [favorite]=calendarFavoriteGroups(groups,day,item=>item.title===title).flatMap(group=>group.tasks);
    expect(favorite.parentId).toBe(previous);
    const {plan,revision}=copyOutline(await workflow(previous),[],due);
    const draft=personalCopy(favorite,original,owner,due);
    const payload={...plan,op:"create",task:{...draft,metadata:favoriteMetadata(original,owner),
      structure:{...draft.structure,checklist:favoriteChecklist(original,due)}}};
    const {id}=await copy(previous,payload,randomUUID(),revision);
    expect(await task(id)).toMatchObject({title,dueOn:due,metadata,completedAt:null,
      structure:{checklist:[{title:"잔액 대조",schedule:{dueOn:check,recurring:false}}]}});
    const restored=await workflow(id);
    expect(restored.steps.map(step=>step.title)).toEqual(before.steps.map(step=>step.title));
    expect(restored.steps[0]).toMatchObject({status:"pending",estimatedMinutes:35,subtasks:[dot]});
    expect(await files(id)).toMatchObject([{stepKey:sourceStep,dotKey:dot.key,originalCaseId:source,originalFileId:dotFile}]);
    expect(await placements(id)).toEqual([[sourceStep,stageFile]]);
    expect(await origin(id)).toEqual({sourceId:previous});
    previous=id;
  }
  expect(await workflow(source)).toEqual(before);
});

it("opens the resolved stage-wide help attachment on a four-stage budget copy with one completed DOT", async () => {
  const base=dotWorkflowCommand(), title="예산 계획 및 운영 관리", fileId=randomUUID();
  const task={...base.task,title};
  const steps=[base.steps[0],...base.steps.slice(1).map(({key,title,requirement})=>({key,title,requirement})),
    {key:"review",title:"예산 점검",requirement:"optional"}];
  const command=(body:object)=>asActor<Receipt>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),body]);
  const {id:source}=await command({...base,task,steps});
  const help=(actor:string,action:object)=>asActor<{id:string}>(actor,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),action]);
  const {id}=await help(owner,{op:"request",caseId:source,stepKey:sourceStep,recipientId:colleague,note:"예산표 확인"});
  const blob=new Blob(["예산표 합성 자료"],{type:"text/plain"});
  const hash=await workflowFileDigest(await blob.arrayBuffer());
  const {path}=await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'예산표.txt','text/plain',$7,$8) result",
    [project,colleague,source,id,fileId,sourceStep,blob.size,hash]);
  await asActor(colleague,
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,colleague,{size:blob.size,mimetype:blob.type}]);
  await asActor(colleague,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,source,fileId]);
  await help(colleague,{op:"answer",id,note:"예산표 제출"});
  await help(owner,{op:"resolve",id});
  await command({op:"setDotDone",id:source,stepKey:sourceStep,dotKey:"inspect",expectedRevision:1,done:true});
  const workflow=(caseId:string)=>asActor<WorkflowDetails>(owner,
    "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,caseId]).then(r=>r.case);
  const {plan,revision}=copyOutline(await workflow(source),[],"2027-01-28");
  const {id:target}=await copy(source,{op:"create",task:{...task,dueOn:"2027-01-28"},...plan},randomUUID(),revision);
  const fresh=await workflow(target);
  expect(fresh.steps).toHaveLength(4);
  expect(fresh.steps.flatMap(s=>s.subtasks??[])).toMatchObject([{key:"inspect",done:false}]);
  expect(await files(target)).toEqual([]);
  // All RPC results and storage access decisions come from the in-memory DB.
  // Only the object bytes are supplied by the fixture.
  const client={
    rpc:async(name:string,args:Record<string,unknown>)=>{
      const params=[args.p_project_id,args.p_expected_actor_id,args.p_case_id];
      if(name==="portal_staff_workflow_stage_references_v1") return {data:await asActor(owner,
        "select public.portal_staff_workflow_stage_references_v1($1,$2,$3,$4,$5) result",
        [...params,args.p_request_id,args.p_command])};
      if(name==="portal_staff_workflow_file_list_v1") return {data:await asActor(owner,
        "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",params)};
      throw new Error("Unexpected request");
    },
    storage:{from:(bucket:string)=>({download:async(key:string)=>{
      const visible=await asActor<boolean>(owner,
        "select exists(select from storage.objects where bucket_id=$1 and name=$2) result",[bucket,key]);
      return {data:visible && key===path ? blob : null};
    }})},
  };
  const api=createStaffWorkflowFilesApi(client as unknown as Parameters<typeof createStaffWorkflowFilesApi>[0],
    {projectId:project,userId:owner},()=>true);
  const reopened=await bare();
  const next=copyOutline(fresh,[],"2027-02-28");
  await reuse(target,reopened,next.plan,randomUUID(),next.revision);
  for (const caseId of [target,reopened]) {
    const {items}=await api.stageReferences(caseId);
    expect(items).toMatchObject([{stepKey:sourceStep,sourceTitle:title,file:{caseId:source,id:fileId,name:"예산표.txt"}}]);
    const file=items[0].file;
    expect(await (await api.download(file.caseId,file)).text()).toBe(await blob.text());
    expect((await db.query("select 1 from portal_private.staff_workflow_stage_help where case_id=$1",[caseId])).rows).toEqual([]);
  }
});

it("keeps private stage memos and duty-level originals on the authorized original without duplicating them", async () => {
  const source=await createDotCase(), file=randomUUID();
  await db.query(`insert into portal_private.staff_duty_originals(project_id,duty_id,id,uploader,filename,mime,size_bytes,sha256,committed_at)
    values ($1,$2,$3,$4,'예산.txt','text/plain',1,$5,now())`,[project,source,file,owner,"a".repeat(64)]);
  const originals=(actor:string,id:string)=>asActor(actor,
    "select public.portal_staff_duty_originals_v1($1,$2,$3,'list',$4) result",[project,actor,id,{}]);
  const memos=(actor:string,id:string)=>asActor<{memos:{text:string}[]}>(actor,
    "select public.portal_staff_workflow_stage_memos_v1($1,$2,$3,$4) result",[project,actor,id,sourceStep]).then(r=>r.memos);
  await asActor(owner,"select public.portal_staff_workflow_stage_memo_save_v1($1,$2,$3,$4,$5,$6,0,$7,false) result",
    [project,owner,source,sourceStep,randomUUID(),randomUUID(),"개인 메모"]);
  const {id}=await copy(source);
  expect(await origin(id)).toEqual({sourceId:source});
  expect(await originals(owner,source)).toMatchObject([{id:file,name:"예산.txt"}]);
  expect(await originals(owner,id)).toEqual([]);
  expect(await memos(owner,source)).toMatchObject([{text:"개인 메모"}]);
  expect(await memos(owner,id)).toEqual([]);
  expect(await memos(manager,source)).toEqual([]);
  await expect(originals(colleague,source)).rejects.toMatchObject({code:"42501"});
});

it("exposes only the authenticated RPCs and protects actor-scoped receipts", async () => {
  for (const role of ["anon","service_role","authenticated"]) {
    const result=await db.query(`select
      has_function_privilege($1::name,'public.portal_staff_calendar_copy_v1(uuid,uuid,uuid,uuid,integer,jsonb)','execute') as create_copy,
      has_function_privilege($1::name,'public.portal_staff_calendar_origin_v1(uuid,uuid,uuid)','execute') as origin,
      has_function_privilege($1::name,'public.portal_staff_calendar_reuse_v1(uuid,uuid,uuid,uuid,integer,uuid,integer,jsonb)','execute') as reuse,
      has_table_privilege($1::name,'portal_private.staff_calendar_copies','select,insert,update,delete') as raw`,[role]);
    expect(result.rows).toEqual([{create_copy:role==="authenticated",origin:role==="authenticated",reuse:role==="authenticated",raw:false}]);
  }
});

it("keeps readable materials at the correct step and DOT, including copies of copies, without duplicating submissions", async () => {
  const source=await createDotCase();
  const stageFile=await put(source,null), dotFile=await put(source,"inspect");
  await put(source,"inspect","material",false);
  await put(source,null,"final");
  const cmd=dotWorkflowCommand(), request=randomUUID();
  cmd.task.title="새 제목";
  Object.assign(cmd.task, {
    structure:{section:"예산·회계",workType:"primary",checklist:[
      {title:"세부 자료",workType:"secondary",childKind:"dot",schedule:{startOn:null,dueOn:"2026-12-27",recurring:false}},
    ]},
    calendar:{startOn:null,importance:"high",priority:"high",bandScope:"personal",color:null,recurring:false},
    metadata:{leadTeam:null,expenditure:true,budgetSource:"교육청",paymentMethod:"카드",amount:3000,memo:"확인"},
  });
  cmd.steps[0].title="수정한 제목";
  const editedStep=cmd.steps[0];
  if ("subtasks" in editedStep && editedStep.subtasks?.length) editedStep.subtasks[0].title="바꾼 점 업무";
  expect(JSON.stringify(cmd.steps[0])).toContain("바꾼 점 업무");
  const first=await copy(source,cmd,request);
  expect(first.revision).toBe(1);
  expect(first.id).not.toBe(source);
  expect(await copy(source,cmd,request)).toEqual(first);
  const second=await copy(first.id);
  expect(await origin(source)).toEqual({sourceId:null});
  expect(await origin(first.id)).toEqual({sourceId:source});
  expect(await origin(first.id,manager)).toEqual({sourceId:null});
  expect(await origin(second.id)).toEqual({sourceId:first.id});
  for (const id of [first.id,second.id]) {
    expect(await files(id)).toMatchObject([{stepKey:sourceStep,dotKey:"inspect",originalCaseId:source,originalFileId:dotFile}]);
    expect(await placements(id)).toEqual([[sourceStep,stageFile]]);
    for (const table of ["staff_workflow_files","staff_workflow_stage_help","staff_workflow_dot_plans"]) {
      expect((await db.query("select 1 from portal_private."+table+" where case_id=$1",[id])).rows).toEqual([]);
    }
  }
  const [link]=await files(first.id);
  await asActor(owner,"select public.portal_staff_workflow_unlink_material_v1($1,$2,$3,$4) result",[project,owner,first.id,link.id]);
  expect(await copy(source,cmd,request)).toEqual(first);
  expect(await files(first.id)).toEqual([]);
  expect(await files(second.id)).toHaveLength(1);
  await expect(copy(first.id,cmd,request)).rejects.toThrow("staff_workflow_request_conflict");
  await expect(copy(source,dotWorkflowCommand(),request)).rejects.toThrow("staff_workflow_request_conflict");
});

it("does not guess a target from a reused DOT key in a different step or promote an ordinary creation", async () => {
  const source=await createDotCase();
  await put(source,"inspect");
  const cmd=dotWorkflowCommand();
  cmd.steps = cmd.steps.filter(s=>s.key!==sourceStep).concat([{key:sourceStep,title:"자료 없는 단계",requirement:"required"}]);
  const {id}=await copy(source,cmd);
  expect(await files(id)).toEqual([]);
  const request=randomUUID();
  const plain=await asActor<Receipt>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,request,cmd]);
  await expect(copy(source,cmd,request)).rejects.toThrow("staff_workflow_request_conflict");
  expect(await origin(plain.id)).toEqual({sourceId:null});
});

it("refuses stale, unauthorized, non-personal and assignment-bearing commands before creation", async () => {
  const source=await createDotCase(),cmd=dotWorkflowCommand();
  const request=randomUUID();
  const other={...cmd,task:{...cmd.task,assigneeId:colleague}};
  await expect(copy(source,cmd,request,2)).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(copy(source,other,request,1,colleague)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,copySql,[project,owner,request,source,1,cmd])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,originSql,[project,owner,source])).rejects.toMatchObject({code:"42501"});
  for (const change of [{assigneeId:colleague},{visibility:"team"},{coAssigneeIds:[colleague]},{linkToStage:{}}]) {
    await expect(copy(source,{...cmd,task:{...cmd.task,...change}},request)).rejects.toMatchObject({code:"22023"});
  }
  await expect(copy(source,{...cmd,dotPlans:[]},request)).rejects.toMatchObject({code:"22023"});
  expect((await db.query("select 1 from portal_private.staff_workflow_events where request_id=$1",[request])).rows).toEqual([]);
  expect(await copy(source,cmd,request)).toMatchObject({revision:1});
});

it("maps explicit material selections of linked calendar DOTs to an independent copy, without duplicating the relationship", async () => {
  const source=await createDotCase(), linked=await createDotCase();
  const file=await put(linked,"inspect"), linkId=randomUUID();
  await put(linked,"inspect");
  await db.query(`insert into portal_private.staff_workflow_dot_links
    (project_id,id,case_id,step_key,duty_id,file_ids,linked_by,whole_case)
    values($1,$2,$3,$4,$5,array[$6::uuid],$7,false)`, [project,linkId,source,nextStep,linked,file,owner]);
  const cmd=dotWorkflowCommand();
  const dot={key:"linked_"+linkId,title:"복사한 일정",important:false,done:false};
  const {id}=await copy(source,{...cmd,steps:cmd.steps.map(s=>s.key===nextStep?{...s,subtasks:[dot]}:s)});
  expect(await files(id)).toMatchObject([{stepKey:nextStep,dotKey:dot.key,originalFileId:file,originalCaseId:linked}]);
  expect((await db.query("select 1 from portal_private.staff_workflow_dot_links where case_id=$1",[id])).rows).toEqual([]);
  const skipped=await copy(source);
  expect(await files(skipped.id)).toEqual([]);
});

it("drops private source files and hides origin after the co-assignee loses access", async () => {
  const source=await createDotCase();
  await put(source,"inspect");
  await put(source,null);
  await db.query("insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name) values($1,$2,$3,'참여자')",
    [project,source,colleague]);
  const cmd=dotWorkflowCommand();
  cmd.task.assigneeId=colleague;
  const {id}=await copy(source,cmd,randomUUID(),1,colleague);
  expect(await origin(id,colleague)).toEqual({sourceId:source});
  expect((await db.query("select 1 from portal_private.staff_workflow_material_links where case_id=$1",[id])).rows).toEqual([]);
  expect((await db.query("select 1 from portal_private.staff_workflow_stage_references where case_id=$1",[id])).rows).toEqual([]);
  await db.query("delete from portal_private.staff_duty_coassignees where duty_id=$1 and user_id=$2",[source,colleague]);
  expect(await origin(id,colleague)).toEqual({sourceId:null});
  await expect(copy(source,cmd,randomUUID(),1,colleague)).rejects.toMatchObject({code:"42501"});
});

it("waits for help submissions and respects a subsequent recall on both the copy and origin", async () => {
  const source=await createDotCase(), fileId=randomUUID();
  const help = (actor:string, action:unknown)=>asActor<{id:string}>(actor,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),action]);
  const {id}=await help(owner,{op:"request",caseId:source,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"합성 요청"});
  const {path}=await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'sample.txt','text/plain',3,$7) result",
    [project,colleague,source,id,fileId,sourceStep,"b".repeat(64)]);
  await asActor(colleague,
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,colleague,{size:3,mimetype:"text/plain"}]);
  await asActor(colleague,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,source,fileId]);
  const before=await copy(source);
  await help(colleague,{op:"answer",id,note:"합성 제출"});
  expect(await files(before.id)).toEqual([]);
  const after=await copy(source);
  expect(await files(after.id)).toMatchObject([{originalFileId:fileId,originalCaseId:source,dotKey:"inspect"}]);
  await asActor(colleague,"select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{kind:"stage",targetId:id,fileId:null,expectedFiles:[fileId],expectedRevision:1}]);
  expect(await files(after.id)).toEqual([]);
  expect(await files(source)).toEqual([]);
});

it("rolls back creation when the last stage placement fails and can retry the same receipt", async () => {
  const source=await createDotCase(), request=randomUUID();
  await put(source,"inspect");
  await put(source,null);
  await db.exec(`create function portal_private.simulate_failed_link() returns trigger language plpgsql as $$
    begin raise exception 'test failed link'; end;
  $$;
  create trigger simulate_failed_link before insert on portal_private.staff_workflow_stage_references
    for each row execute function portal_private.simulate_failed_link();`);
  try {
    await expect(copy(source,dotWorkflowCommand(),request)).rejects.toThrow("test failed link");
    for (const table of ["staff_duty_requests","staff_workflow_events","staff_calendar_copies"]) {
      expect((await db.query("select 1 from portal_private."+table+" where request_id=$1",[request])).rows).toEqual([]);
    }
  } finally {
    await db.exec("drop trigger simulate_failed_link on portal_private.staff_workflow_stage_references; drop function portal_private.simulate_failed_link()");
  }
  const saved=await copy(source,dotWorkflowCommand(),request);
  expect(await files(saved.id)).toHaveLength(1);
  expect(await placements(saved.id)).toHaveLength(1);
});

const reuseSql = "select public.portal_staff_calendar_reuse_v1($1,$2,$3,$4,$5,$6,$7,$8) result";
async function bare(actor=owner, fields:Record<string,unknown>={}) {
  const {id}=await asActor<Receipt>(actor,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project,actor,randomUUID(),{...dotWorkflowCommand().task,title:"새 회차",assigneeId:actor,...fields}]);
  return id;
}
function outline() {
  const {op,task,...plan}=dotWorkflowCommand();
  return plan;
}
function reuse(source:string, target:string, plan:unknown=outline(), request=randomUUID(), rev=1, targetRev=1, actor=owner) {
  return asActor<Receipt>(actor,reuseSql,[project,actor,request,source,rev,target,targetRev,plan]);
}

function singleStep(step:WorkflowStepDefinition | ReturnType<typeof outline>["steps"][number]=outline().steps[0]) {
  return {...outline(),steps:[step],selection:{
    omittedSteps:outline().steps.filter(s=>s.key!==step.key).map(s=>s.key),
    materials:[] as {stepKey:string;dotKey:string|null;sourceCaseId:string;fileId:string}[],
  }};
}

it("round-trips the UI selection for four of seven similarly named DOTs and reopens without added baseline steps", async()=>{
  const base=dotWorkflowCommand(),target=await bare();
  const dots=Array.from({length:7},(_,i)=>({key:"check_"+i,title:"서류 점검",important:false,done:false}));
  const command=(body:object)=>asActor<Receipt>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),body]);
  const workflow=async(id:string)=>(await asActor<WorkflowDetails>(owner,
    "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,id])).case;
  const {id:source}=await command({...base,steps:[{...base.steps[0],subtasks:dots},...base.steps.slice(1)]});
  await command({op:"setDotDone",id:source,stepKey:sourceStep,dotKey:dots[0].key,expectedRevision:1,done:true});
  const ids=await Promise.all(dots.map(dot=>put(source,dot.key)));
  const original=await workflow(source);
  const plan=copyOutline(original,[],"2027-01-12",true);
  const available=await asActor<StaffWorkflowFile[]>(owner,
    "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,owner,source]);
  const rows=reuseStages(plan,available,[],[]).map(row=>chooseStage(row,false));
  for (const i of [0,2,4,6]) rows[0]=chooseDot(rows[0],dots[i].key,true);
  const {valid,result}=selectedReuse(plan,rows,new Set());
  expect(valid).toBe(true);
  expect(result.plan.steps).toHaveLength(1);
  await reuse(source,target,result.plan,randomUUID(),result.revision);
  const saved=await workflow(target);
  expect(saved.steps).toHaveLength(1);
  expect(saved.steps[0].subtasks).toMatchObject([dots[0],dots[2],dots[4],dots[6]]);
  expect((await files(target)).map(file=>file.originalFileId).sort()).toEqual([ids[0],ids[2],ids[4],ids[6]].sort());
  expect(copyOutline(saved,[],"2027-02-01",true).plan.steps).toHaveLength(1);
  expect(copyOutline(saved,[],"2027-02-01").plan.steps).toHaveLength(3);
  expect((await workflow(source)).steps[0].subtasks?.[0].done).toBe(true);
});

it("reuses one chosen stage with an edited DOT and just the allowed original files, then completes the DOT", async()=>{
  const source=await createDotCase(), target=await bare(), request=randomUUID();
  const stage=await put(source,null), dot=await put(source,"inspect");
  await put(source,"inspect");
  await put(source,null);
  const keep={key:"inspect",title:"이체 확인",important:false,done:false,evidenceHint:"새 증빙 안내"};
  const plan=singleStep({...outline().steps[0],title:"이번 달 점검",subtasks:[keep]});
  plan.selection.materials.push(
    {stepKey:sourceStep,dotKey:null,sourceCaseId:source,fileId:stage},
    {stepKey:sourceStep,dotKey:"inspect",sourceCaseId:source,fileId:dot});
  const saved=await reuse(source,target,plan,request);
  expect(await reuse(source,target,plan,request)).toEqual(saved);
  await expect(reuse(source,target,{...plan,selection:{...plan.selection,materials:[]}},request))
    .rejects.toThrow("staff_workflow_request_conflict");
  const detail=(id:string)=>asActor<WorkflowDetails>(owner,
    "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,id]);
  expect((await detail(target)).case.steps).toMatchObject([{key:sourceStep,title:"이번 달 점검",subtasks:[keep]}]);
  expect(await files(target)).toMatchObject([{originalCaseId:source,originalFileId:dot,stepKey:sourceStep,dotKey:"inspect"}]);
  expect(await placements(target)).toEqual([[sourceStep,stage]]);
  const again=await bare();
  await reuse(target,again,plan);
  expect(await files(again)).toMatchObject([{originalCaseId:source,originalFileId:dot,stepKey:sourceStep,dotKey:"inspect"}]);
  expect(await placements(again)).toEqual([[sourceStep,stage]]);
  await asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),
    {op:"setDotDone",id:target,stepKey:sourceStep,expectedRevision:1,dotKey:"inspect",done:true}]);
  expect((await detail(target)).case.steps[0].subtasks?.[0].done).toBe(true);
  expect((await detail(source)).case.steps[0].subtasks?.[0].done).toBe(false);
  expect(await files(source)).toHaveLength(4);
});

it("does not relink any material when the allowlist is empty, even for a stage with no DOTs",async()=>{
  const source=await createDotCase(),target=await bare();
  await put(source,null);
  await put(source,"inspect");
  const plan=singleStep({key:sourceStep,requirement:"required",title:"자료 직접 추가"});
  expect(await reuse(source,target,plan)).toEqual({id:target,revision:1});
  expect(await files(target)).toEqual([]);
  expect(await placements(target)).toEqual([]);
});

it("rejects ambiguous stage omissions, fabricated stages/DOTs, stale file placements and extraneous fields atomically",async()=>{
  const source=await createDotCase(),target=await bare(),plan=singleStep(),request=randomUUID();
  const material={stepKey:sourceStep,dotKey:"inspect",sourceCaseId:source,fileId:await put(source,"inspect")};
  const step=plan.steps[0];
  for(const invalid of [
    {...plan,steps:[]}, {...plan,steps:[{...step,requirement:"optional"}]},
    {...plan,steps:[{...step,key:"other"}],selection:{...plan.selection,omittedSteps:["prepare","run","evidence"]}},
    {...plan,steps:[{...step,subtasks:[{key:"other",title:"다른 점 업무",important:false,done:false}]}]},
    ...[null,[],{},false,{...plan.selection,extra:true},{...plan.selection,materials:null},
      ...[[],["prepare","run","evidence"],["run","run","evidence"],["run","evidence","fake"]]
        .map(omittedSteps=>({...plan.selection,omittedSteps})),
      ...[[material,material],[{...material,fileId:randomUUID()}],[{...material,extra:true}],
        [{...material,dotKey:null}],[{...material,stepKey:nextStep}]]
        .map(materials=>({...plan.selection,materials})),
    ].map(selection=>({...plan,selection})),
  ]) await expect(reuse(source,target,invalid,request)).rejects.toMatchObject({code:"22023"});
  expect((await db.query("select 1 from portal_private.staff_workflow_cases where id=$1",[target])).rows).toHaveLength(0);
  expect(await reuse(source,target,plan,request)).toMatchObject({id:target,revision:1});
});

it("reuses a selected linked DOT apart from the source stage's other DOT and ordinary links",async()=>{
  const source=await createDotCase(),linked=await createDotCase(),target=await bare();
  const file=await put(linked,"inspect"),linkId=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_dot_links
    (project_id,id,case_id,step_key,duty_id,file_ids,linked_by,whole_case)
    values($1,$2,$3,$4,$5,array[$6::uuid],$7,false)`,[project,linkId,source,nextStep,linked,file,owner]);
  const dot={key:"linked_"+linkId,title:"선택한 업무",important:false,done:false};
  const plan=singleStep({...outline().steps[1],subtasks:[dot]});
  plan.selection.materials.push({stepKey:nextStep,dotKey:dot.key,sourceCaseId:linked,fileId:file});
  await reuse(source,target,plan);
  expect(await files(target)).toMatchObject([{stepKey:nextStep,dotKey:dot.key,originalFileId:file,originalCaseId:linked}]);
  expect((await db.query("select 1 from portal_private.staff_workflow_dot_links where case_id=$1",[target])).rows).toEqual([]);
});

it("attaches one private plan to a bare duty across years with no duplicate task, alert or lost material",async()=>{
  const source=await createDotCase(), target=await bare(), request=randomUUID();
  const stage=await put(source,null), dot=await put(source,"inspect");
  const count=()=>db.query("select count(*) n from portal_private.staff_duty_tasks").then(r=>r.rows);
  const before=await count();
  const plan={...outline(),year:2027};
  plan.steps[0].title="바꾼 단계";
  const edited=plan.steps[0];
  if ("subtasks" in edited && edited.subtasks?.length) edited.subtasks[0].title="바꾼 점 업무";
  const saved=await reuse(source,target,plan,request);
  expect(saved).toEqual({id:target,revision:1});
  expect(await reuse(source,target,plan,request)).toEqual(saved);
  expect(await count()).toEqual(before);
  expect(await files(target)).toMatchObject([{originalCaseId:source,originalFileId:dot,stepKey:sourceStep,dotKey:"inspect"}]);
  expect(await placements(target)).toEqual([[sourceStep,stage]]);
  expect(await origin(target)).toEqual({sourceId:source});
  expect(await origin(target,manager)).toEqual({sourceId:null});
  expect((await db.query(`select t.title as duty,c.year,s.title,s.status,s.timeline->'subtasks' as dots
    from portal_private.staff_duty_tasks t join portal_private.staff_workflow_cases c using(project_id,id)
    join portal_private.staff_workflow_steps s on (s.project_id,s.case_id)=(c.project_id,c.id)
    where t.id=$1 and s.step_key=$2`,[target,sourceStep])).rows)
    .toMatchObject([{duty:"새 회차",year:2027,title:"바꾼 단계",status:"pending",dots:[{title:"바꾼 점 업무",done:false}]}]);
  expect((await db.query("select * from portal_private.staff_workflow_events where case_id=$1",[target])).rows).toHaveLength(1);
  expect((await db.query("select * from portal_private.staff_workflow_stage_help where case_id=$1",[target])).rows).toHaveLength(0);
  await expect(reuse(source,target,{...plan,year:2026},request)).rejects.toThrow("staff_workflow_request_conflict");
  await expect(reuse(source,target)).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(copy(source,dotWorkflowCommand(),request)).rejects.toThrow("staff_workflow_request_conflict");
});

it("requires the current assignee and an unshared, unlinked and still-unfinished target", async()=>{
  const source=await createDotCase(), target=await bare(), actorRequest=randomUUID();
  await expect(reuse(source,source)).rejects.toMatchObject({code:"22023"});
  await expect(reuse(source,await bare(colleague))).rejects.toMatchObject({code:"42501"});
  await expect(reuse(source,await bare(manager,{assigneeId:owner}))).rejects.toMatchObject({code:"42501"});
  await expect(reuse(source,await bare(owner,{coAssigneeIds:[colleague]}))).rejects.toMatchObject({code:"42501"});
  await expect(reuse(source,await bare(owner,{visibility:"team"}))).rejects.toMatchObject({code:"42501"});
  const finished=await bare();
  await asActor(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"complete",id:finished}]);
  await expect(reuse(source,finished)).rejects.toMatchObject({code:"42501"});
  await expect(reuse(source,await bare(manager),outline(),actorRequest,1,1,manager)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,reuseSql,[project,owner,actorRequest,source,1,target,1,outline()])).rejects.toMatchObject({code:"42501"});
  await db.query(`insert into portal_private.staff_workflow_dot_links
      (project_id,id,case_id,step_key,duty_id,linked_by,whole_case)
      values ($1,$2,$3,$4,$5,$6,false)`, [project,randomUUID(),source,sourceStep,target,owner]);
  await expect(reuse(source,target)).rejects.toMatchObject({code:"42501"});
  expect((await db.query("select 1 from portal_private.staff_workflow_cases where id=$1",[target])).rows).toHaveLength(0);
});

it("rejects stale revisions, bypassed requirements, duplicate keys, completed DOTs and command extras", async()=>{
  const source=await createDotCase(),target=await bare(),request=randomUUID(),plan=outline();
  await expect(reuse(source,target,plan,request,2)).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(reuse(source,target,plan,request,1,2)).rejects.toThrow("staff_workflow_revision_conflict");
  for (const invalid of [
    {...plan,steps:plan.steps.slice(1)},
    {...plan,steps:[...plan.steps,plan.steps[0]]},
    {...plan,steps:plan.steps.map((step,i)=>i?step:{...step,subtasks:[{key:"inspect",title:"X",done:true,important:false}]})},
    {...plan,dotPlans:[]},{...plan,mode:"adapt"},{...plan,basisVersion:"stale"},
    {...plan,sourceCaseId:source},{...plan,steps:plan.steps.map(step=>({...step,note:"old"}))}
  ]) await expect(reuse(source,target,invalid,request)).rejects.toMatchObject({code:"22023"});
  expect((await db.query("select 1 from portal_private.staff_workflow_cases where id=$1",[target])).rows).toHaveLength(0);
  expect(await reuse(source,target,plan,request)).toMatchObject({id:target,revision:1});
});

it("rolls back the whole attachment on file placement failure and keeps the original duty available for retry", async()=>{
  const source=await createDotCase(),target=await bare(),request=randomUUID();
  await put(source,"inspect");
  await put(source,null);
  await db.exec(`create function portal_private.fail_reuse() returns trigger language plpgsql as $$
    begin raise exception 'reuse failed'; end;
  $$;
  create trigger fail_reuse before insert on portal_private.staff_workflow_stage_references
    for each row execute function portal_private.fail_reuse();`);
  try {
    await expect(reuse(source,target,outline(),request)).rejects.toThrow("reuse failed");
    expect((await db.query("select id from portal_private.staff_duty_tasks where id=$1",[target])).rows).toEqual([{id:target}]);
    for (const table of ["staff_duty_requests","staff_workflow_events","staff_calendar_copies"]) {
      expect((await db.query("select 1 from portal_private."+table+" where request_id=$1",[request])).rows).toEqual([]);
    }
    expect((await db.query("select 1 from portal_private.staff_workflow_cases where id=$1",[target])).rows).toEqual([]);
  } finally {
    await db.exec("drop trigger fail_reuse on portal_private.staff_workflow_stage_references; drop function portal_private.fail_reuse()");
  }
  expect(await reuse(source,target,outline(),request)).toEqual({id:target,revision:1});
  expect(await files(target)).toHaveLength(1);
  expect(await placements(target)).toHaveLength(1);
});

it("새 회차의 날짜·원본 참조를 함께 확정하며 선택 변경, 철회와 계정 위조를 전부 롤백한다", async () => {
  const source=await createDotCase(), command=dotWorkflowCommand();
  const fileId=await put(source,"inspect"), excluded=await put(source,"inspect"), common=await put(source,null);
  const request=randomUUID();
  const slot={stepKey:sourceStep,dotKey:"inspect",sourceCaseId:source,fileId};
  const date={stepKey:sourceStep,dotKey:"inspect",startOn:"2026-12-28",dueOn:"2026-12-28",occurrenceOn:null,assigneeId:null,note:""};
  const selection={materials:[slot],dates:[date],dutyRevision:1};
  const run=(patch:object={})=>copy(source,{...command,copySelection:{...selection,...patch}},request);
  for (const materials of [[slot,slot],[{...slot,fileId:common}],[{...slot,stepKey:nextStep}],[{...slot,fileId:randomUUID()}]]) {
    await expect(run({materials})).rejects.toThrow("staff_duty_reference_selection_changed");
  }
  for (const dates of [[date,date],[{...date,startOn:"2026-12-27"}],[{...date,assigneeId:colleague}],[{...date,done:true}]]) {
    await expect(run({dates})).rejects.toThrow("staff_dot_plan_invalid");
  }
  await expect(run({dutyRevision:2})).rejects.toThrow("staff_workflow_revision_conflict");
  expect((await db.query("select 1 from portal_private.staff_workflow_events where request_id=$1",[request])).rows).toEqual([]);
  const target=await run();
  expect(await run()).toEqual(target);
  await expect(run({materials:[]})).rejects.toThrow("staff_workflow_request_conflict");
  expect(await files(target.id)).toMatchObject([{originalCaseId:source,originalFileId:fileId}]);
  expect(await placements(target.id)).toEqual([]);
  expect((await db.query("select assignee_id, due_on::text from portal_private.staff_workflow_dot_plans where case_id=$1",[target.id])).rows)
    .toEqual([{assignee_id:null,due_on:"2026-12-28"}]);
  expect((await db.query("select id from portal_private.staff_workflow_files where case_id=$1",[source])).rows)
    .toEqual(expect.arrayContaining([fileId,excluded,common].map(id=>({id}))));
  await expect(files(target.id,colleague)).rejects.toMatchObject({code:"42501"});
});

it("합성 이체 3건 60,000원에서 4건 105,000원으로 복사해도 완료·원본·파일은 변하지 않는다", async () => {
  const base=dotWorkflowCommand();
  const expense=(amount:number)=>({amount,budgetSource:"교육청" as const,paymentMethod:"계좌이체" as const});
  const subtasks=[10000,20000,30000].map((amount,i)=>({key:"transfer-"+i,title:"정기 이체",expense:expense(amount),done:false,important:false}));
  const run=(body:object)=>asActor<Receipt>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),body]);
  const get=(id:string)=>asActor<WorkflowDetails>(owner,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",
    [project,owner,id]).then(data=>data.case);
  const {id}=await run({...base,steps:base.steps.map((step,i)=>({...step,subtasks:i ? [] : subtasks}))});
  await run({op:"setDotDone",id,stepKey:sourceStep,dotKey:"transfer-0",expectedRevision:1,done:true});
  const fileId=await put(id,"transfer-1");
  const placement={sourceCaseId:id,fileId,stepKey:sourceStep,dotKey:"transfer-1"};
  const before=await get(id), outline=copyOutline(before,[],"2026-12-28");
  const added="copy-"+randomUUID(), key=dotSlot(sourceStep,"transfer-1");
  const draft={
    [dotSlot(sourceStep)]:{additions:[{key:added,title:"새 이체",done:false,important:false}]},
    [key]:{expense:expenseDraftFor(expense(25000))},
    [dotSlot(sourceStep,added)]:{expense:expenseDraftFor(expense(40000)),date:"2026-12-28"},
  };
  const placements=new Map([[key,[placement]]]);
  const skipped=projectFavorite(outline,{...draft,[key]:{...draft[key],excluded:true,required:true}},placements);
  expect(skipped).toMatchObject({included:3,excluded:new Set([key]),outstanding:0,outline:{selectedMaterials:[]}});
  expect(stageExpenseTotals(skipped.outline!.plan.steps[0].subtasks!).total).toBe(80000n);
  const projection=projectFavorite(outline,draft,placements);
  expect(projection).toMatchObject({included:4,error:"",outline:{selectedMaterials:[placement]}});
  const {plan,revision,selectedMaterials}=projection.outline!;
  expect(copyDateError(plan.dotPlans,null,"2026-12-28")).toBe("");
  expect(copyDateError(plan.dotPlans,null,"2026-12-30")).toBeTruthy();
  const command=copyCommand({...plan,op:"create",task:{op:"create",title:"이체 다음 회차",visibility:"private",dueOn:"2026-12-28",
    assigneeId:owner,calendar:{startOn:null,recurring:false,importance:"high",color:"#fff8aa",bandScope:"education"},
    metadata:{leadTeam:"교육팀",expenditure:true,budgetSource:"교육청",paymentMethod:"계좌이체",amount:105000,memo:""}}},1,selectedMaterials);
  const request=randomUUID();
  const target=await copy(id,command,request,revision);
  expect(await copy(id,command,request,revision)).toEqual(target);
  expect(target.id).not.toBe(id);
  const dots=(await get(target.id)).steps[0].subtasks!;
  expect(dots.map(dot=>dot.expense?.amount)).toEqual([10000,25000,30000,40000]);
  expect(new Set(dots.map(dot=>dot.key)).size).toBe(4);
  expect(dots.every(dot=>!dot.done)).toBe(true);
  expect(stageExpenseTotals(dots).total).toBe(105000n);
  expect(stageExpenseTotals(before.steps[0].subtasks!).total).toBe(60000n);
  expect(before.steps[0].subtasks![0].done).toBe(true);
  expect(await get(id)).toEqual(before);
  expect(await files(target.id)).toMatchObject([{originalCaseId:id,originalFileId:fileId,sha256:"a".repeat(64)}]);
  await expect(files(target.id,colleague)).rejects.toMatchObject({code:"42501"});
  await expect(getUnauthorized()).rejects.toMatchObject({code:"42501"});
  function getUnauthorized() {
    return asActor(colleague,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,colleague,target.id]);
  }
});

it("자료 선택과 날짜는 독립적이며 날짜를 정하지 않은 사본도 저장한다",async()=>{
  const source=await createDotCase(), cmd=dotWorkflowCommand();
  const id=await put(source,"inspect");
  const materials=[{stepKey:sourceStep,dotKey:"inspect",sourceCaseId:source,fileId:id}];
  for(const copySelection of [{materials},{dutyRevision:1},{materials,dutyRevision:1}]) {
    const target=await copy(source,{...cmd,copySelection});
    expect(await files(target.id)).toMatchObject([{originalCaseId:source,originalFileId:id}]);
  }
  const empty=await copy(source,{...cmd,copySelection:{materials:[]}});
  expect(await files(empty.id)).toEqual([]);
  await expect(copy(source,{...cmd,copySelection:{materials,recipients:[]}})).rejects.toThrow("staff_workflow_invalid_command");
});
