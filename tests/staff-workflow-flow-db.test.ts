import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

type Json = Record<string, unknown>;
const steps = workflowProcedures.general.steps;
const stepKey = steps[0].key;

beforeAll(async () => {
  await openStaffWorkflowDatabase();
}, 30000);
afterAll(() => db.close());

function run(actor: string, command: Json, request = randomUUID()) {
  return asActor<{id:string}>(actor, "select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project, actor, request, JSON.stringify(command)]);
}
function duty(command: Json) {
  return asActor<{id:string;revision?:number}>(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),JSON.stringify(command)]);
}
function flow(actor: string, task: string | null, source: string | null = null) {
  return asActor<{ links: Json[]; handoffs: Json[]; recipients: Json[] }>(actor,
    "select public.portal_staff_workflow_flow_v1($1,$2,$3,$4) result", [project,actor,task,source]);
}
async function createCase(title: string) {
  const request = { op:"create", task:{op:"create", title, assigneeId:owner, dueOn:"2026-12-10",visibility:"private"},
    category:"general", year:2026, mode:"new",sourceCaseId:null,basisVersion:workflowProcedures.general.version,steps };
  return (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),JSON.stringify(request)])).id;
}
async function sampleFile(caseId: string) {
  const id = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,step_key,kind,filename,mime,size_bytes,sha256,
    uploader,uploader_name,committed_at) values($1,$2,$3,$4,'material','확인서.txt','text/plain',4,$5,$6,'담당자',now())`,
    [project,caseId,id,stepKey,"a".repeat(64),owner]);
  await db.query("insert into storage.objects(bucket_id,name) values('hwasun-staff-workflow',$1)",[[project,caseId,id].join("/")]);
  return id;
}
function storage(actor: string) {
  return asActor<string[]>(actor,"select coalesce(jsonb_agg(name order by name),'[]') result from storage.objects",[]);
}

it("links originals in both directions without duplicates, cycles, or implicit access to a private source", async () => {
  const parent = await createCase("월별 준비");
  const source = await createCase("일일 기록");
  const base = {op:"link",caseId:parent,stepKey,dutyId:source,childIndex:null,occurrenceOn:null};
  const result = await run(owner,base);
  expect(await run(owner,{...base,occurrenceOn:"2026-12-10"})).toEqual(result);
  expect((await flow(owner,parent)).links).toMatchObject([{id:result.id,caseId:parent,stepKey,
    dutyId:source,title:"일일 기록",sourceCaseId:source,occurrenceOn:"2026-12-10"}]);
  expect((await flow(owner,null,source)).links).toHaveLength(1);
  expect((await flow(colleague,null,source)).links).toEqual([]);
  await expect(flow(colleague,parent)).rejects.toMatchObject({code:"42501"});
  await expect(run(owner,{...base,caseId:source,dutyId:parent})).rejects.toThrow("staff_workflow_link_cycle");
  await expect(run(owner,{...base,childIndex:0})).rejects.toThrow("staff_workflow_invalid_dot");
  await duty({op:"complete",id:source});
  expect((await flow(owner,parent)).links[0].completedAt).toEqual(expect.any(String));
  const remove = {op:"unlink",caseId:parent,linkId:result.id};
  const request = randomUUID();
  expect(await run(owner,remove,request)).toEqual(await run(owner,remove,request));
  expect((await flow(owner,parent)).links).toEqual([]);
  expect((await run(owner,base)).id).not.toBe(result.id);
});

it("keeps linked checklist identity when an earlier sibling is removed and rejects stale child indexes", async () => {
  const parent = await createCase("절차");
  const task = await duty({op:"create",title:"현장 업무",assigneeId:owner,dueOn:null,visibility:"private",
    structure:{section:"일반",workType:null,checklist:["확인","확인","마무리"].map(title=>({title,workType:null}))}});
  const link = {op:"link",caseId:parent,stepKey,dutyId:task.id,occurrenceOn:null};
  const first = await run(owner,{...link,childIndex:1,sourceRevision:1});
  const second = await run(owner,{...link,childIndex:2,sourceRevision:1});
  const remove = {op:"delete",id:task.id,expectedRevision:1};
  await expect(duty({...remove,childIndex:1})).rejects.toThrow("staff_duty_flow_record_in_use");
  await expect(duty({...remove,childIndex:null})).rejects.toThrow("staff_duty_flow_record_in_use");
  await duty({...remove,childIndex:0});
  expect((await flow(owner,parent)).links).toMatchObject([
    {id:first.id,childIndex:0,title:"확인",sourceRevision:2},
    {id:second.id,childIndex:1,title:"마무리",sourceRevision:2},
  ]);
  await expect(run(owner,{...link,childIndex:1,sourceRevision:1})).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(duty({...remove,id:parent,childIndex:null})).rejects.toThrow("staff_duty_flow_record_in_use");
});

it("hands off only chosen originals across private work and permits only that recipient to respond", async () => {
  const parent = await createCase("기획 결과");
  const source = await createCase("자료 작성");
  const sourceFile = await sampleFile(source);
  const stageFile = await sampleFile(parent);
  const unrelated = await sampleFile(parent);
  const link = {op:"link",caseId:parent,stepKey,dutyId:source,childIndex:null,occurrenceOn:null,fileIds:[sourceFile]};
  await run(owner,link);
  expect((await flow(owner,parent)).links[0].files).toMatchObject([{caseId:source,id:sourceFile}]);
  expect(await storage(colleague)).toEqual([]);
  const send = {op:"send",caseId:parent,stepKey,recipientId:colleague,note:"검토 부탁드립니다",fileIds:[sourceFile,stageFile]};
  const request = randomUUID();
  const sent = await run(owner,send,request);
  expect(await run(owner,send,request)).toEqual(sent);
  await expect(run(owner,send)).rejects.toThrow("staff_workflow_handoff_pending");
  const received = (await flow(colleague,null)).handoffs.find(h => h.id===sent.id);
  expect(received).toMatchObject({state:"sent",caseTitle:"기획 결과",senderId:owner,recipientId:colleague});
  expect(received?.files).toHaveLength(2);
  expect(await storage(colleague)).toEqual([project+"/"+source+"/"+sourceFile, project+"/"+parent+"/"+stageFile].sort());
  expect(await storage(colleague)).not.toContain(project+"/"+parent+"/"+unrelated);
  await expect(flow(colleague,parent)).rejects.toMatchObject({code:"42501"});
  await expect(run(manager,{op:"accept",handoffId:sent.id,note:""})).rejects.toMatchObject({code:"42501"});
  await expect(run(colleague,{op:"return",handoffId:sent.id,note:""})).rejects.toThrow("staff_workflow_invalid_command");
  await run(colleague,{op:"return",handoffId:sent.id,note:"확인서 보완"});
  await expect(run(colleague,{op:"accept",handoffId:sent.id,note:""})).rejects.toThrow("staff_workflow_handoff_answered");
  const resent = await run(owner,{...send,fileIds:[stageFile],note:"정정본 확인"});
  // The sender can finish their own work; the designated recipient can still
  // respond without gaining general access to the private task.
  await duty({op:"complete",id:parent});
  await run(colleague,{op:"accept",handoffId:resent.id,note:"접수 완료"});
  expect((await flow(owner,parent)).handoffs.map(h=>h.state)).toEqual(["accepted","returned"]);
  await db.query("update public.portal_access_accounts set status='suspended' where project_id=$1 and user_id=$2",[project,colleague]);
  expect(await storage(colleague)).toEqual([]);
  await expect(flow(colleague,null)).rejects.toMatchObject({code:"42501"});
});
