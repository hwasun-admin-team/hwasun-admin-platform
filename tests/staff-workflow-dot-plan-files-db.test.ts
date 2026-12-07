import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, nextStep, saveDotPlan, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  await db.exec(readFileSync("supabase/migrations/20261207112100_staff_workflow_dot_plan_files.sql","utf8"));
}, 90000);
afterAll(() => db.close());

const metadata = {size:3,mimetype:"text/plain"};
const digest = "a".repeat(64);
const reserve = (actor:string, duty:string, plan:string, id:string, step=sourceStep, sha=digest) =>
  asActor<{path:string;file:{id:string}|null}>(actor,
    "select public.portal_staff_workflow_dot_plan_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'inspect','sample.txt','text/plain',3,$7) result",
    [project,actor,duty,plan,id,step,sha]);
const put = (actor:string,path:string) => asActor(actor,
  "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",[path,actor,metadata]);
const canRead = (actor:string,path:string) => asActor<boolean>(actor,
  "select exists(select from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1) result",[path]);
const commit = (actor:string,duty:string,id:string) => asActor<{id:string; dotKey:string}>(actor,
  "select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,actor,duty,id]);

it("reserves and commits a scoped original, revoking all previous recipient read/write paths on replacement", async () => {
  const duty=await createDotCase();
  const {id:plan}=await changeDotPlan(owner,saveDotPlan(duty,{assigneeId:colleague,note:"합성 자료 요청"}));
  const id=randomUUID(), beforeBytes=randomUUID(), beforeCommit=randomUUID();
  await expect(reserve(dotHelperC,duty,plan,id)).rejects.toMatchObject({code:"42501"});
  await expect(reserve(colleague,duty,plan,id,nextStep)).rejects.toMatchObject({code:"42501"});
  const {path}=await reserve(colleague,duty,plan,id);
  expect((await reserve(colleague,duty,plan,id)).path).toBe(path);
  await expect(reserve(colleague,duty,plan,id,sourceStep,"b".repeat(64))).rejects.toMatchObject({code:"22023"});
  await expect(commit(colleague,duty,id)).rejects.toMatchObject({code:"55000"});
  await put(colleague,path);
  expect(await commit(colleague,duty,id)).toMatchObject({id,dotKey:"inspect"});
  expect((await reserve(colleague,duty,plan,id)).file?.id).toBe(id);
  for (const actor of [owner,manager,colleague]) expect(await canRead(actor,path)).toBe(true);
  expect(await canRead(dotHelperC,path)).toBe(false);
  const pending=await reserve(colleague,duty,plan,beforeBytes);
  const pendingCommit=await reserve(colleague,duty,plan,beforeCommit);
  await put(colleague,pendingCommit.path);
  await changeDotPlan(owner,saveDotPlan(duty,{assigneeId:dotHelperC,note:"합성 재배정",expectedRevision:1}));
  await expect(put(colleague,pending.path)).rejects.toMatchObject({code:"42501"});
  await expect(commit(colleague,duty,beforeCommit)).rejects.toMatchObject({code:"42501"});
  await expect(reserve(colleague,duty,plan,id)).rejects.toMatchObject({code:"42501"});
  expect(await canRead(colleague,path)).toBe(false);
  expect(await canRead(dotHelperC,path)).toBe(false);
  expect(await canRead(owner,path)).toBe(true);
  // The new helper can receive that particular original only by explicit owner selection.
  await changeDotPlan(owner,saveDotPlan(duty,{assigneeId:dotHelperC,note:"합성 재배정",expectedRevision:2,sharedFileIds:[id]}));
  expect(await canRead(dotHelperC,path)).toBe(true);
  const original=await asActor<{rows:{sharedFiles:{id:string}[]}[]}>(dotHelperC,
    "select public.portal_staff_workflow_dot_plans_v1($1,$2,'one',null,$3,null) result",[project,dotHelperC,plan]);
  expect(original.rows[0].sharedFiles.map(f => f.id)).toEqual([id]);
  expect(await canRead(colleague,path)).toBe(false);
  await changeDotPlan(owner,{op:"cancel",id:plan,expectedRevision:3});
  expect(await canRead(dotHelperC,path)).toBe(false);
}, 30000);

it("keeps originals with their occurrence and blocks new or pending submissions after workflow closure", async () => {
  const duty=await createDotCase();
  const first=await changeDotPlan(owner,saveDotPlan(duty,{occurrenceOn:"2026-12-07",assigneeId:colleague,note:"합성 자료 요청"}));
  const second=await changeDotPlan(owner,saveDotPlan(duty,{occurrenceOn:"2026-12-14",assigneeId:colleague,note:"합성 자료 요청"}));
  const id=randomUUID(), pendingId=randomUUID();
  const {path}=await reserve(colleague,duty,first.id,id);
  await expect(reserve(colleague,duty,second.id,id)).rejects.toMatchObject({code:"42501"});
  await put(colleague,path);
  await commit(colleague,duty,id);
  const pending=await reserve(colleague,duty,second.id,pendingId);
  await put(colleague,pending.path);
  await db.query("update portal_private.staff_duty_tasks set completed_at=now(),completed_by=$1,completed_by_name='합성 담당' where project_id=$2 and id=$3",[owner,project,duty]);
  await expect(reserve(colleague,duty,second.id,randomUUID())).rejects.toMatchObject({code:"42501"});
  await expect(commit(colleague,duty,pendingId)).rejects.toMatchObject({code:"42501"});
  expect(await canRead(colleague,path)).toBe(true);
});
