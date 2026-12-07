import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

beforeAll(async () => {
  await setupDotPlanDatabase();
  await db.exec(readFileSync("supabase/migrations/20261207112200_staff_calendar_linked_dot_colors.sql","utf8"));
}, 90000);
afterAll(()=>db.close());
it("includes only accessible parent colors and refreshes a linked calendar DOT when the parent color changes", async () => {
  const parent = await createDotCase(), child = await createDotCase();
  const id = randomUUID();
  await db.query("insert into portal_private.staff_workflow_dot_links(project_id,id,case_id,step_key,duty_id,linked_by) values($1,$2,$3,$4,$5,$6)",[project,id,parent,sourceStep,child,owner]);
  const visible = async (actor:string) => {
    const list = await asActor<{tasks:{id:string;linkedDotColors:{parentId:string;color:string|null}[]}[]}>(actor,
      "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,actor]);
    return list.tasks.find(t => t.id===child);
  };
  expect((await visible(owner))?.linkedDotColors).toMatchObject([{parentId:parent}]);
  await asActor(owner,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"setCalendar",id:parent,expectedRevision:1,calendar:{startOn:null,importance:"normal",color:"#112244",recurring:false}}]);
  expect((await visible(owner))?.linkedDotColors).toMatchObject([{parentId:parent,color:"#112244"}]);
  // Share only the DOT with a coworker. A reference to a private parent is not a grant.
  await db.query("update portal_private.staff_duty_tasks set assignee_id=$1 where project_id=$2 and id=$3",[colleague,project,child]);
  expect((await visible(colleague))?.linkedDotColors).toEqual([]);
});
