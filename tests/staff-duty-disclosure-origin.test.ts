import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotWorkflowCommand, setupDotPlanDatabase } from "./staff-workflow-dot-plans-db.fixture";

const origin = (id: string) => db.query<{first_assignee_id: string; creator_id: string}>(
  "select first_assignee_id,creator_id from portal_private.staff_duty_disclosure_origin where project_id=$1 and case_id=$2",
  [project,id]);
let legacy: string;
beforeAll(async () => {
  await setupDotPlanDatabase();
  legacy=await createDotCase();
  await db.exec(readFileSync("docs/collaboration/disclosure-origin.preview.sql","utf8"));
}, 90_000);
afterAll(async()=>{if(db) await db.close()});

it("never treats an old row's current assignee as evidence of the first assignee",async()=>{
  expect((await origin(legacy)).rows).toEqual([]);
});
it("records the first assignee and creator in the authenticated creation transaction",async()=>{
  const duty=await createDotCase();
  expect((await origin(duty)).rows).toEqual([{first_assignee_id:owner,creator_id:owner}]);
});
it("distinguishes the manager who created a task from the staff member first assigned",async()=>{
  const command=dotWorkflowCommand();
  command.task.assigneeId=colleague;
  const created=await asActor<{id:string}>(manager,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,manager,randomUUID(),command]);
  expect((await origin(created.id)).rows).toEqual([{first_assignee_id:colleague,creator_id:manager}]);
});
it("does not change original identity after task reassignment",async()=>{
  const duty=await createDotCase();
  await db.query("update portal_private.staff_duty_tasks set assignee_id=$1 where project_id=$2 and id=$3",[colleague,project,duty]);
  expect((await origin(duty)).rows).toEqual([{first_assignee_id:owner,creator_id:owner}]);
});
it("does not make original staff identities directly readable or editable by logged-in staff",async()=>{
  await expect(asActor(owner,"select count(*) result from portal_private.staff_duty_disclosure_origin",[])).rejects.toMatchObject({code:"42501"});
  const r=await db.query<{allowed:boolean}>("select has_table_privilege('portal_foundation_executor','portal_private.staff_duty_disclosure_origin','update') allowed");
  expect(r.rows[0].allowed).toBe(false);
});
