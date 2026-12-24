import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotHelperC, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";
const inbox=(actor:string,tenant=project,expected=actor)=>asActor<Record<string,string>[]>(actor,
  "select public.portal_staff_duty_disclosure_inbox_v1($1,$2) result",[tenant,expected]);
const configure=(duty:string,on=true,rev=0)=>asActor(owner,
  "select public.portal_staff_duty_disclosure_configure_stage_v1($1,$2,$3,$4,$5,$6,$7) result",
  [project,owner,duty,sourceStep,colleague,on,rev]);
const request=(duty:string,rev=1)=>asActor<{id:string}>(colleague,
  "select public.portal_staff_duty_disclosure_request_stage_v1($1,$2,$3,$4,$5) result",
  [project,colleague,duty,sourceStep,rev]);
beforeAll(async()=>{
  await setupDotPlanDatabase();
  await db.exec("alter table portal_private.staff_duty_tasks add column if not exists deleted_at timestamptz");
  for(const file of ["stage-audience","stage-config","origin","stage-request","inbox"])
    await db.exec(readFileSync("docs/collaboration/disclosure-"+file+".preview.sql","utf8"));
},90_000);
afterAll(async()=>{if(db) await db.close()});
it("returns only minimal pending metadata to its two participants",async()=>{
  const duty=await createDotCase();
  await configure(duty);
  const {id}=await request(duty);
  for(const [actor,direction] of [[owner,"received"],[colleague,"sent"]]){
    const row=(await inbox(actor)).find(x=>x.id===id);
    expect(row).toEqual({id,direction,status:"pending",createdAt:expect.any(String)});
  }
  for(const actor of [dotHelperC,manager]) expect(await inbox(actor)).toEqual([]);
});
it("does not resurrect an old request in the inbox after regrant",async()=>{
  const duty=await createDotCase();
  await configure(duty);
  const {id}=await request(duty);
  await configure(duty,false,1); await configure(duty,true,2);
  for(const actor of [owner,colleague]) expect((await inbox(actor)).some(x=>x.id===id)).toBe(false);
  const {id:newId}=await request(duty,3);
  expect((await inbox(owner)).some(x=>x.id===newId)).toBe(true);
});
it("fails closed for stale account, wrong institution, and spoofed session",async()=>{
  await expect(inbox(owner,randomUUID())).rejects.toMatchObject({code:"42501"});
  await expect(inbox(owner,project,colleague)).rejects.toMatchObject({code:"42501"});
  const duty=await createDotCase(); await configure(duty);
  const {id}=await request(duty);
  await db.query("update public.portal_access_accounts set status='inactive' where project_id=$1 and user_id=$2",[project,colleague]);
  try {
    expect((await inbox(owner)).some(x=>x.id===id)).toBe(false);
    await expect(inbox(colleague)).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,colleague]);
  }
});
