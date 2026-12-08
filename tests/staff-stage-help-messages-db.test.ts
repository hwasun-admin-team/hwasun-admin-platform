import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotHelperC, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of ["20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall", "20261208050000_staff_stage_help_messages"]) {
    await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, "utf8"));
  }
}, 90000);
afterAll(() => db.close());

const change = (actor: string, command: Record<string, unknown>) =>
  asActor<{id: string}>(actor, "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project, actor, randomUUID(), command]);
const request = (caseId: string) => change(owner, { op: "request", caseId, stepKey: sourceStep, recipientId: colleague, note: "합성 요청" });
const messages = (actor: string, helpId: string) => asActor<{id: string; body: string; fileId: string|null}[]>(actor,
  "select public.portal_staff_workflow_help_messages_v1($1,$2,$3) result", [project, actor, helpId]);
const post = (actor: string, helpId: string, body: string, file: string | null = null, key = randomUUID()) =>
  asActor<{id:string}>(actor, "select public.portal_staff_workflow_help_message_send_v1($1,$2,$3,$4,$5,$6) result",
    [project, actor, helpId, key, body, file]);
async function upload(caseId: string, helpId: string) {
  const id = randomUUID();
  const {path} = await asActor<{path:string}>(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'sample.txt','text/plain',3,$7) result",
    [project,colleague,caseId,helpId,id,sourceStep,"c".repeat(64)]);
  await asActor(colleague, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,colleague,{size:3,mimetype:"text/plain"}]);
  await asActor(colleague,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,colleague,caseId,id]);
  return id;
}

it("keeps one chronological conversation per request and allows only its active participants to write", async () => {
  const duty = await createDotCase(), {id} = await request(duty);
  expect(await messages(owner,id)).toEqual([]);
  const key = randomUUID(), first = await post(owner,id,"  첫 질문 ",null,key);
  expect(await post(owner,id,"첫 질문",null,key)).toEqual(first);
  await expect(post(owner,id,"바뀐 질문",null,key)).rejects.toMatchObject({code:"40001"});
  const other = await request(duty);
  await expect(post(owner,other.id,"첫 질문",null,key)).rejects.toMatchObject({code:"40001"});
  expect(await messages(colleague,other.id)).toEqual([]);
  await expect(post(manager,id,"운영자 발신")).rejects.toMatchObject({code:"42501"});
  await expect(post(dotHelperC,id,"다른 직원")).rejects.toMatchObject({code:"42501"});
  await expect(messages(dotHelperC,id)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague, "select public.portal_staff_workflow_help_messages_v1($1,$2,$3) result", [project,owner,id]))
    .rejects.toMatchObject({code:"42501"});
  await expect(asActor(owner, "select body as result from portal_private.staff_stage_help_messages", []))
    .rejects.toMatchObject({code:"42501"});
  await change(colleague,{op:"answer",id,note:"공식 답변"});
  const second = await post(colleague,id,"다시 안내");
  expect(await messages(owner,id)).toMatchObject([
    {id:first.id,body:"첫 질문",fileId:null,senderId:owner,helpId:id},
    {id:second.id,body:"다시 안내",fileId:null,senderId:colleague,helpId:id},
  ]);
  expect(await messages(manager,id)).toEqual(await messages(owner,id));
  await change(owner,{op:"resolve",id});
  expect(await post(owner,id,"첫 질문",null,key)).toEqual(first);
  await expect(post(colleague,id,"확인 이후")).rejects.toMatchObject({code:"40001"});
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='합성 종결' where project_id=$1 and id=$2",[project,duty]);
  await expect(post(owner,other.id,"종결 이후")).rejects.toMatchObject({code:"40001"});
});

it("exposes file memos only through the exact request and current source grant, including recall",async () => {
  const duty = await createDotCase(), {id} = await request(duty), other = await request(duty);
  const file = await upload(duty,id);
  const key = randomUUID(), memo = await post(colleague,id,"비공개 파일별 메모",file,key);
  expect(await messages(colleague,id)).toMatchObject([{id:memo.id,fileId:file}]);
  expect(await messages(owner,id)).toEqual([]);
  await expect(post(owner,id,"미전달 자료",file)).rejects.toMatchObject({code:"42501"});
  await expect(post(colleague,other.id,"잘못 연결",file)).rejects.toMatchObject({code:"42501"});
  await expect(post(colleague,id,"연결 안 된 파일",randomUUID())).rejects.toMatchObject({code:"42501"});
  await change(colleague,{op:"answer",id,note:"제출합니다"});
  expect(await messages(owner,id)).toMatchObject([{id:memo.id,fileId:file}]);
  await post(owner,id,"원본 확인",file);
  await post(owner,id,"일반 답글");
  await asActor(colleague,"select public.portal_staff_recall_submission_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{kind:"stage",targetId:id,fileId:file,expectedFiles:[],expectedRevision:1}]);
  for (const actor of [owner,colleague,manager]) {
    expect(await messages(actor,id)).toMatchObject([{body:"일반 답글",fileId:null}]);
  }
  await expect(post(colleague,id,"회수된 파일",file)).rejects.toMatchObject({code:"42501"});
  await expect(post(colleague,id,"같은 번호 재사용",null,key)).rejects.toMatchObject({code:"40001"});
});

it("follows access changes and the lifetime of an explicitly shared original without copying its memo",async () => {
  const duty = await createDotCase(), file = randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files
    (project_id,case_id,id,step_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,'material','source.txt','text/plain',3,$5,$6,'합성',clock_timestamp())`,
    [project,duty,file,sourceStep,"a".repeat(64),owner]);
  const acl = (visibility:string, recipients:string[], revision:number) => asActor(owner,
    "select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set',$5,$6,$7) result",
    [project,owner,duty,file,visibility,recipients,revision]);
  await acl("selected",[colleague],0);
  const {id} = await change(owner,{op:"request",caseId:duty,stepKey:sourceStep,recipientId:colleague,note:"원본 검토",sharedFileIds:[file]});
  await post(owner,id,"첨부된 원본 메모",file);
  expect(await messages(colleague,id)).toMatchObject([{fileId:file}]);
  await acl("private",[],1);
  expect(await messages(colleague,id)).toEqual([]);
  await expect(post(colleague,id,"접근 취소",file)).rejects.toMatchObject({code:"42501"});
  expect(await messages(owner,id)).toMatchObject([{fileId:file}]);
  await change(owner,{op:"resolve",id});
  expect(await messages(owner,id)).toEqual([]);
});
