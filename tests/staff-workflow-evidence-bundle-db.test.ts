import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

const procedure = workflowProcedures.general;
const first = procedure.steps[0].key;
const second = procedure.steps[1].key;
type Json = Record<string, unknown>;

const send = (actor: string, command: Json, request = randomUUID()) =>
  asActor<{id:string}>(actor,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project,actor,request,JSON.stringify(command)]);
async function createCase(title: string) {
  const result = await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[
    project,owner,randomUUID(),JSON.stringify({op:"create",task:{op:"create",title,assigneeId:owner,
      dueOn:"2026-12-20",visibility:"private"},category:"general",year:2026,mode:"new",sourceCaseId:null,
      basisVersion:procedure.version,steps:procedure.steps}),
  ]);
  return result.id;
}
async function file(caseId: string, stepKey: string | null, kind = "material") {
  const id = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files
    (project_id,case_id,id,step_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,$5,'문서.txt','text/plain',1,$6,$7,'합성 직원',now())`,
    [project,caseId,id,stepKey,kind,"a".repeat(64),owner]);
  await db.query("insert into storage.objects(bucket_id,name) values('hwasun-staff-workflow',$1)",[[project,caseId,id].join("/")]);
  return id;
}
const inbox = () => asActor<{handoffs: {id:string;files:{id:string}[];fileScope:string;replacesId:string|null;state:string}[]}>(
  colleague,"select public.portal_staff_workflow_flow_v1($1,$2,null) result",[project,colleague]);

beforeAll(openStaffWorkflowDatabase,30000);
afterAll(() => db.close());

it("sends selected originals from multiple stages in one delivery and links corrections to each returned package", async () => {
  const duty = await createCase("담당 업무");
  const dot = await createCase("독립 실행");
  const a = await file(duty,first), b = await file(duty,second), linked = await file(dot,first);
  const privateResult = await file(duty,null,"final"), unrelated = await file(dot,second);
  const base = {op:"send",caseId:duty,stepKey:first,recipientId:colleague,note:"집행 자료 전달"};
  await send(owner,{op:"link",caseId:duty,stepKey:second,dutyId:dot,childIndex:null,occurrenceOn:null,fileIds:[linked]});

  await expect(send(owner,{...base,fileIds:[a,b]})).rejects.toThrow("staff_workflow_invalid_files");
  await expect(send(owner,{...base,fileScope:"case",fileIds:[]})).rejects.toThrow("staff_workflow_invalid_files");
  await expect(send(owner,{...base,fileScope:"case",fileIds:[a,privateResult]})).rejects.toThrow("staff_workflow_invalid_files");
  await expect(send(owner,{...base,fileScope:"case",fileIds:[unrelated]})).rejects.toThrow("staff_workflow_invalid_files");
  const req = randomUUID(), pack = {...base,fileScope:"case",fileIds:[a,b,linked]};
  const initial = await send(owner,pack,req);
  expect(await send(owner,pack,req)).toEqual(initial);
  const received = (await inbox()).handoffs[0];
  expect(received).toMatchObject({id:initial.id,fileScope:"case",replacesId:null,state:"sent"});
  expect(received.files.map(f=>f.id).sort()).toEqual([a,b,linked].sort());

  await send(colleague,{op:"return",handoffId:initial.id,note:"실제 납품 확인본 보완"});
  await expect(send(manager,{...pack,replacesId:initial.id})).rejects.toThrow("staff_workflow_handoff_unavailable");
  const amended = await send(owner,{...pack,replacesId:initial.id,fileIds:[a,linked]});
  await send(colleague,{op:"accept",handoffId:amended.id,note:"확인"});
  await expect(send(owner,{...pack,replacesId:initial.id})).rejects.toThrow("staff_workflow_handoff_answered");
  const history = (await inbox()).handoffs;
  expect(history).toHaveLength(2);
  expect(history.find(row=>row.id===amended.id)).toMatchObject({replacesId:initial.id,fileScope:"case",state:"accepted"});
  expect(history.find(row=>row.id===initial.id)).toMatchObject({files:received.files,state:"returned"});

  const visible = await asActor<string[]>(colleague,
    "select coalesce(jsonb_agg(name),'[]') result from storage.objects",[]);
  expect(visible.sort()).toEqual([[project,duty,a],[project,duty,b],[project,dot,linked]].map(row=>row.join("/")).sort());
});
