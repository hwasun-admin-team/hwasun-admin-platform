import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotHelperC, nextStep, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const setting=(duty:string,on=true,rev=0)=>asActor(owner,
  "select public.portal_staff_duty_disclosure_configure_stage_v1($1,$2,$3,$4,$5,$6,$7) result",
  [project,owner,duty,sourceStep,colleague,on,rev]);
const request=(duty:string, actor=colleague, version=1, step=sourceStep, expected=actor)=>asActor<{id:string;status:string}>(actor,
  "select public.portal_staff_duty_disclosure_request_stage_v1($1,$2,$3,$4,$5) result",
  [project,expected,duty,step,version]);

let legacy:string;
beforeAll(async()=>{
  await setupDotPlanDatabase();
  await db.exec("alter table portal_private.staff_duty_tasks add column if not exists deleted_at timestamptz");
  legacy=await createDotCase();
  for(const file of ["stage-audience","stage-config","origin","stage-request"])
    await db.exec(readFileSync("docs/collaboration/disclosure-"+file+".preview.sql","utf8"));
},90_000);
afterAll(async()=>{if(db) await db.close()});
it("stores one pending request even when the client resends it",async()=>{
  const duty=await createDotCase();
  await setting(duty);
  const result=await request(duty);
  expect(result).toEqual({id:expect.any(String),status:"pending"});
  expect(await request(duty)).toEqual(result);
  const q=await db.query("select representative_id from portal_private.staff_duty_disclosure_requests where case_id=$1",[duty]);
  expect(q.rows).toEqual([{representative_id:owner}]);
});
it("rejects unlisted staff, spoofed identity, and a stage not shared",async()=>{
  const duty=await createDotCase();
  await setting(duty);
  for(const promise of [
    ()=>request(duty,dotHelperC),()=>request(duty,manager),()=>request(duty,colleague,1,nextStep),
    ()=>request(duty,dotHelperC,1,sourceStep,colleague)
  ]) await expect(promise()).rejects.toMatchObject({code:"42501"});
});
it("does not assume a representative on a legacy task with missing history",async()=>{
  await setting(legacy);
  await expect(request(legacy)).rejects.toMatchObject({code:"42501"});
});
it("does not reuse an old request across revoke and re-enable",async()=>{
  const duty=await createDotCase();
  await setting(duty);
  const initial=await request(duty);
  await setting(duty,false,1);
  await expect(request(duty)).rejects.toMatchObject({code:"42501"});
  await setting(duty,true,2);
  await expect(request(duty)).rejects.toMatchObject({code:"42501"});
  expect((await request(duty,colleague,3)).id).not.toBe(initial.id);
});
it("cannot expose request rows by directly querying the private table", async()=>{
  await expect(asActor(colleague,"select count(*) result from portal_private.staff_duty_disclosure_requests",[]))
    .rejects.toMatchObject({code:"42501"});
});
it("fails closed for an inactive original assignee instead of rerouting the request", async()=>{
  const duty=await createDotCase();
  await setting(duty);
  await db.query("update public.portal_access_accounts set status='inactive' where project_id=$1 and user_id=$2",[project,owner]);
  try {
    await expect(request(duty)).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,owner]);
  }
});
it("does not store a request for a trashed duty", async()=>{
  const duty=await createDotCase();
  await setting(duty);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=now() where project_id=$1 and id=$2",[project,duty]);
  await expect(request(duty)).rejects.toMatchObject({code:"42501"});
});
