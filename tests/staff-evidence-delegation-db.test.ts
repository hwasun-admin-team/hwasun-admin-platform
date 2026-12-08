import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { loadPurchaseExecutionDatabase } from "./staff-purchase-execution-db.fixture";
import { changeDotPlan, createDotCase, dotHelperC, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

async function original(caseId: string) {
  const id = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,step_key,dot_key,kind,
      filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,'inspect','material','합성 원본.txt','text/plain',4,$5,$6,'담당자',now())`,
  [project,caseId,id,sourceStep,"a".repeat(64),owner]);
  await db.query("insert into storage.objects values('hwasun-staff-workflow',$1,$2,$3)",[
    [project,caseId,id].join("/"),owner,{size:4,mimetype:"text/plain"}]);
  return id;
}

function readable(user: string, caseId: string, fileId: string) {
  return asActor<boolean>(user,"select exists(select from storage.objects where name=$1) result",
    [[project,caseId,fileId].join("/")]);
}
function scope(caseId: string, fileId: string, recipients: string[], revision: number) {
  return asActor(owner,"select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set',$5,$6,$7) result",
    [project,owner,caseId,fileId,recipients.length ? "selected" : "private",recipients,revision]);
}
function requestHelp(sender: string, recipient: string, caseId: string, fileId: string) {
  return asActor<{id:string}>(sender,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [project,sender,randomUUID(),{op:"request",caseId,stepKey:sourceStep,recipientId:recipient,note:"자료 확인",sharedFileIds:[fileId]}]);
}
function handoff(recipient: string, caseId: string, fileId: string) {
  return asActor(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"send",caseId,stepKey:sourceStep,recipientId:recipient,note:"인계",fileIds:[fileId]}]);
}
beforeAll(async () => {
  await setupDotPlanDatabase(loadPurchaseExecutionDatabase);
  for(const name of ["20261207111900_staff_duty_original_attachments","20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets","20261207130001_staff_stage_help_original_scope","20261208012029_staff_evidence_access"]) {
    await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
  }
},45000);
afterAll(() => db.close());

it("binds references on a help request, DOT assignment and handoff to the exact recipient's live evidence ACL",async()=>{
  const caseId=await createDotCase(), fileId=await original(caseId);
  const assign=(recipient:string)=>changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:recipient,note:"자료 확인",sharedFileIds:[fileId]}));

  for(const user of [owner,manager]) expect(await readable(user,caseId,fileId)).toBe(true);
  expect(await readable(colleague,caseId,fileId)).toBe(false);
  await expect(requestHelp(owner,colleague,caseId,fileId)).rejects.toMatchObject({code:"42501"});
  await expect(assign(colleague)).rejects.toMatchObject({code:"42501"});
  await expect(handoff(colleague,caseId,fileId)).rejects.toMatchObject({code:"42501"});

  await scope(caseId,fileId,[colleague],0);
  await expect(requestHelp(owner,dotHelperC,caseId,fileId)).rejects.toMatchObject({code:"42501"});
  await expect(assign(dotHelperC)).rejects.toMatchObject({code:"42501"});
  await expect(handoff(dotHelperC,caseId,fileId)).rejects.toMatchObject({code:"42501"});
  await requestHelp(owner,colleague,caseId,fileId);
  await assign(colleague);
  await handoff(colleague,caseId,fileId);
  expect(await readable(colleague,caseId,fileId)).toBe(true);
  expect(await readable(dotHelperC,caseId,fileId)).toBe(false);
  await scope(caseId,fileId,[],1);
  expect(await readable(colleague,caseId,fileId)).toBe(false);
});

it("preserves a hidden original when a replacement duty assignee removes the corresponding DOT",async()=>{
  const caseId=await createDotCase(), fileId=await original(caseId);
  await db.query("update portal_private.staff_duty_tasks set assignee_id=$1 where (project_id,id)=($2,$3)",[colleague,project,caseId]);
  expect(await readable(colleague,caseId,fileId)).toBe(false);
  await expect(asActor(colleague,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{op:"editTimeline",id:caseId,action:"update",stepKey:sourceStep,expectedRevision:1,
      title:"준비",estimatedMinutes:null,subtasks:[]}])).rejects.toThrow("staff_workflow_dot_has_evidence");
  expect(await readable(manager,caseId,fileId)).toBe(true);
});

it("filters all four purchase evidence IDs independently for finance readers after an original's scope changes", async () => {
  const caseId = await createDotCase();
  const files = [];
  for (let i = 0; i < 4; i++) {
    const id = await original(caseId);
    await scope(caseId, id, [colleague], 0);
    files.push(id);
  }
  const [document, photo, receipt, statement] = files;
  const pack = await asActor<{id:string}>(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), {op:"send",caseId,stepKey:sourceStep,recipientId:colleague,note:"검토",fileIds:files}]);
  await db.query(`insert into portal_private.staff_purchase_executions(project_id,case_id,request_id,channel,
    preregistered_at,preregistration,preregistration_case_id,preregistration_file_id,inspected_at,photo_case_id,photo_file_id,
    handoff_id,receipt_file_id,statement_file_id) values($1,$2,$3,'online',now(),'before_delivery',$2,$4,now(),$2,$5,$6,$7,$8)`,
    [project, caseId, randomUUID(), document, photo, pack.id, receipt, statement]);
  const purchase = (user:string) => asActor(user,
    "select public.portal_staff_purchase_execution_v1($1,$2,$3)->'execution' result", [project,user,caseId]);
  expect(await purchase(colleague)).toMatchObject({preregistrationFileId:document,photoFileId:photo,receiptFileId:receipt,statementFileId:statement});
  for (const fileId of [document, receipt]) await scope(caseId, fileId, [], 1);
  expect(await purchase(colleague)).toMatchObject({preregistrationFileId:null,photoFileId:photo,receiptFileId:null,statementFileId:statement});
  for (const fileId of [photo, statement]) await scope(caseId, fileId, [], 1);
  expect(await purchase(colleague)).toMatchObject({preregistrationFileId:null,photoFileId:null,receiptFileId:null,statementFileId:null});
  expect(await purchase(owner)).toMatchObject({preregistrationFileId:document,photoFileId:photo,receiptFileId:receipt,statementFileId:statement});
});
