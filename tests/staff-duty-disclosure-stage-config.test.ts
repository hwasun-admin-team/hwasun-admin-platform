import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotHelperC, nextStep, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const config = (actor: string, duty: string, visible: boolean, revision: number,
  recipient = colleague, step = sourceStep, expected = actor) => asActor<{revision: number; visible: boolean}>(actor,
  "select public.portal_staff_duty_disclosure_configure_stage_v1($1,$2,$3,$4,$5,$6,$7) result",
  [project,expected,duty,step,recipient,visible,revision]);
const view = (actor: string, duty: string) => asActor<{ id: string }[]>(actor,
  "select public.portal_staff_duty_disclosure_stages_v1($1,$2,$3) result", [project,actor,duty]);

beforeAll(async () => {
  await setupDotPlanDatabase();
  await db.exec("alter table portal_private.staff_duty_tasks add column if not exists deleted_at timestamptz");
  for (const file of ["audience","config"])
    await db.exec(readFileSync("docs/collaboration/disclosure-stage-" + file + ".preview.sql", "utf8"));
}, 90_000);
afterAll(async () => { if (db) await db.close(); });

it("requires explicit configuration and returns only the selected stage to its selected staff account", async () => {
  const duty = await createDotCase();
  expect(await view(colleague,duty)).toEqual([]);
  expect(await config(owner,duty,true,0)).toEqual({revision:1,visible:true});
  expect((await view(colleague,duty)).map(s=>s.id)).toEqual([sourceStep]);
  expect(await view(dotHelperC,duty)).toEqual([]);
  const r=await db.query<{count:number}>("select count(*)::int count from portal_private.staff_duty_coassignees where duty_id=$1",[duty]);
  expect(r.rows[0].count).toBe(0);
});
it("allows a verified manager but rejects another staff member or mismatch with session", async () => {
  const duty = await createDotCase();
  await expect(config(dotHelperC,duty,true,0)).rejects.toMatchObject({code:"42501"});
  await expect(config(dotHelperC,duty,true,0,colleague,sourceStep,owner)).rejects.toMatchObject({code:"42501"});
  expect(await config(manager,duty,true,0)).toEqual({revision:1,visible:true});
});
it("keeps withdrawal independent and rejects a stale update that would restore access", async () => {
  const duty = await createDotCase();
  await config(owner,duty,true,0);
  await config(owner,duty,true,0,colleague,nextStep);
  expect(await config(owner,duty,false,1)).toEqual({revision:2,visible:false});
  await expect(config(owner,duty,true,1)).rejects.toMatchObject({code:"40001"});
  await expect(config(owner,duty,true,0)).rejects.toMatchObject({code:"40001"});
  expect((await view(colleague,duty)).map(s=>s.id)).toEqual([nextStep]);
});
it("rejects a foreign case, unrelated stage or unavailable account without writing", async () => {
  const duty = await createDotCase();
  await expect(config(owner,randomUUID(),true,0)).rejects.toMatchObject({code:"42501"});
  await expect(config(owner,duty,true,0,colleague,"other-stage")).rejects.toMatchObject({code:"42501"});
  await expect(config(owner,duty,true,0,randomUUID())).rejects.toMatchObject({code:"42501"});
  expect(await view(colleague,duty)).toEqual([]);
});
it("refuses updates for a trashed duty and does not give the role direct write or anonymous execute", async () => {
  const duty = await createDotCase();
  await config(owner,duty,true,0);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=now() where id=$1",[duty]);
  await expect(config(owner,duty,false,1)).rejects.toMatchObject({code:"42501"});
  expect(await view(colleague,duty)).toEqual([]);
  const r=await db.query<{allowed:boolean}>("select (has_table_privilege('authenticated','portal_private.staff_duty_disclosure_stage_audience','insert') or has_function_privilege('anon','public.portal_staff_duty_disclosure_configure_stage_v1(uuid,uuid,uuid,text,uuid,boolean,bigint)','execute')) allowed");
  expect(r.rows[0].allowed).toBe(false);
});
