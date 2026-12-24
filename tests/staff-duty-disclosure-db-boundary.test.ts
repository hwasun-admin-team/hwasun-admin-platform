import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const rpc = (actor: string, duty: string, as = actor, tenant = project) => asActor<Record<string,string>[]>(actor,
  "select public.portal_staff_duty_disclosure_stages_v1($1,$2,$3) result", [tenant,as,duty]);
let duty: string;

beforeAll(async () => {
  await setupDotPlanDatabase();
  // Keep the production field definition if the fixture has not already loaded that migration.
  await db.exec("alter table portal_private.staff_duty_tasks add column if not exists deleted_at timestamptz");
  await db.exec(readFileSync("docs/collaboration/disclosure-stage-audience.preview.sql", "utf8"));
  duty = await createDotCase();
  await db.query("insert into portal_private.staff_duty_disclosure_stage_audience(project_id,case_id,step_key,recipient_id) values($1,$2,$3,$4)",
    [project,duty,sourceStep,colleague]);
}, 90_000);
afterAll(async () => { if (db) await db.close(); });

it("publishes only the allowed real stage fields, not notes or attached data", async () => {
  const view = await rpc(colleague,duty);
  expect(view).toHaveLength(1);
  expect(view[0]).toMatchObject({id:sourceStep});
  expect(Object.keys(view[0]).sort()).toEqual(["id","status","title"]);
  expect(view[0].title).not.toBe("");
});
it("does not give unlisted users or managers a participant grant", async () => {
  expect(await rpc(owner,duty)).toEqual([]);
  expect(await rpc(manager,duty)).toEqual([]);
  expect(await rpc(colleague,randomUUID())).toEqual([]);
});
it("rejects a different session identity and a different institution", async () => {
  await expect(rpc(owner,duty,colleague)).rejects.toMatchObject({code:"42501"});
  await expect(rpc(colleague,duty,colleague,randomUUID())).rejects.toMatchObject({code:"42501"});
});
it("does not grant direct table access or a public anonymous RPC", async () => {
  await expect(asActor(colleague,"select count(*) result from portal_private.staff_duty_disclosure_stage_audience",[]))
    .rejects.toMatchObject({code:"42501"});
  const r=await db.query<{allowed:boolean}>("select has_function_privilege('anon','public.portal_staff_duty_disclosure_stages_v1(uuid,uuid,uuid)','execute') allowed");
  expect(r.rows[0].allowed).toBe(false);
});
it("withdraws the view when participation is removed or the task goes to trash", async () => {
  await db.query("update portal_private.staff_duty_disclosure_stage_audience set revoked_at=now() where case_id=$1",[duty]);
  expect(await rpc(colleague,duty)).toEqual([]);
  await db.query("update portal_private.staff_duty_disclosure_stage_audience set revoked_at=null where case_id=$1",[duty]);
  await db.query("update portal_private.staff_duty_tasks set deleted_at=now() where id=$1",[duty]);
  expect(await rpc(colleague,duty)).toEqual([]);
});
