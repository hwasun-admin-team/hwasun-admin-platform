import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { dotWorkflowCommand, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const calendar = { startOn: null, importance: "low", color: null, recurring: false, bandScope: "personal" };
const draft = { op: "create", title: "모의 업무", assigneeId: owner, visibility: "private", dueOn: "2026-12-28", calendar };
const command = (cmd: object, actor = owner, request = randomUUID()) => asActor<{id:string}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project, actor, request, cmd]);
const read = async (id:string, actor = owner) => (await asActor<{tasks:SharedDuty[]}>(actor,
  "select public.portal_staff_duty_list_v1($1,$2,$3) result", [project, actor, actor === manager ? "institution" : "mine"]))
  .tasks.find(task => task.id === id);
const workflow = (task: object) => asActor<{id:string}>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project, owner, randomUUID(), {...dotWorkflowCommand(), task}]);
function migrate(name: string) {
  const sql = readFileSync("supabase/migrations/" + name + ".sql", "utf8");
  // DOT occurrence compares a multiline anchor to the fixture's unmodified DOT plan source.
  return db.exec(name.endsWith("_occurrence_expense") ? sql : sql.replaceAll("\r\n", "\n"));
}
const privileges = async () => (await db.query(`
  select p.proname,p.proowner,p.proacl::text,p.prosecdef,
    has_schema_privilege('portal_foundation_executor','portal_private','create') can_create,
    (select jsonb_agg(jsonb_build_array(inherit_option,set_option,admin_option,grantor) order by grantor)
     from pg_auth_members where roleid='portal_foundation_executor'::regrole and member=current_user::regrole) membership
  from pg_proc p where p.pronamespace='portal_private'::regnamespace
    and p.proname in ('staff_duty_calendar_valid','staff_duty_merge_calendar','staff_map_register') order by p.proname`)).rows;

let legacy: SharedDuty;
let previousPrivileges: Awaited<ReturnType<typeof privileges>>;
beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208050000_staff_stage_help_messages", "20261208060000_staff_stage_help_alerts",
    "20261208061000_staff_duty_trash", "20261210060000_staff_duty_trash_legacy_links",
    "20261210103000_staff_duty_personal_trash", "20261210103100_staff_workflow_dot_progress",
    "20261210103200_staff_duty_scoped_share", "20261210103300_staff_duty_band_scope",
    "20261211001000_staff_workflow_dot_occurrence_expense", "20261214082327_staff_stage_help_completion_alerts",
    "20261215044013_staff_workflow_step_completes_dots", "20261215065125_staff_duty_creator_flag",
    "20261215083130_staff_duty_stage_dot_selection", "20261216030000_staff_duty_repeat_rule",
    "20261217083325_staff_cooperation_results", "20261218012604_staff_workflow_dot_amount",
    "20261218012746_staff_workflow_dot_amount_check", "20261218014722_staff_duty_edit_assignees",
  ]) await migrate(migration);
  legacy = (await read((await command(draft)).id))!;
  previousPrivileges = await privileges();
  await migrate("20261218030625_staff_duty_calendar_priority");
}, 90_000);
afterAll(() => db.close());

it("does not rewrite legacy dots or change owner, execute, role or schema privileges", async () => {
  expect(legacy.calendar).toEqual(calendar);
  expect(await read(legacy.id)).toEqual(legacy);
  expect(previousPrivileges).toHaveLength(3);
  expect(await privileges()).toEqual(previousPrivileges);
  expect((await read((await command(draft)).id))?.calendar).toEqual(calendar);
});

it("uses the existing shape, independent of priority, for standalone and workflow registrations and stage links", async () => {
  const {id:caseId} = await workflow(draft);
  for (const kind of ["dot","band"]) {
    const settings = {...calendar, importance:kind === "dot" ? "low" : "high", priority:kind === "dot" ? "high" : "low"};
    const task = {...draft, calendar: settings};
    const created = await workflow(task);
    expect((await read(created.id))?.calendar).toEqual(settings);
    const linkToStage = {caseId,stepKey:sourceStep,expectedRevision:1,kind};
    const linked = await asActor<{id:string}>(owner,
      "select public.portal_staff_duty_create_link_v1($1,$2,$3,$4,$5) result",
      [project,owner,randomUUID(),{...task, linkToStage},false]);
    expect((await read(linked.id))?.calendar).toEqual(settings);
  }
});

for (const op of ["editDetails","setCalendar"]) it(op + " preserves priority through older forms and schedule edits", async () => {
  const rule = {days:[1,3],until:"2027-01-31"};
  const scheduled = {...calendar, recurring:true, repeat:"weekly", repeatRule:rule};
  const {id} = await command({...draft, calendar:{...scheduled, priority:"high"}});
  const edit = (settings:object,expectedRevision:number) => ({
    op, id, expectedRevision, ...(op === "editDetails" ? {childIndex:null} : {}), calendar:settings,
  });
  const request = randomUUID();
  const changed = edit({...scheduled,priority:"normal"},1);
  await expect(command(changed,colleague)).rejects.toMatchObject({code:"42501"});
  expect(await read(id,colleague)).toBeUndefined();
  const result = await command(changed,owner,request);
  expect(await command(changed,owner,request)).toEqual(result);
  await expect(command(changed)).rejects.toMatchObject({code:"40001"});
  expect((await read(id,manager))?.calendar).toEqual(changed.calendar);
  if (op === "editDetails") {
    const history = await asActor<{entries:object[]}>(owner,
      "select public.portal_staff_duty_details_history_v1($1,$2,$3) result", [project,owner,id]);
    expect(history.entries[0]).toMatchObject({before:{calendar:{priority:"high"}},after:{calendar:changed.calendar}});
  }
  const oldForm = {...scheduled,color:"#2468AC"};
  await command(edit(oldForm,2));
  expect((await read(id))?.calendar).toEqual({...oldForm,priority:"normal"});
  await command({op:"setSchedule",id,childIndex:null,expectedRevision:3,
    schedule:{startOn:null,dueOn:"2027-01-04",recurring:false}});
  expect((await read(id))?.calendar).toEqual({...calendar,color:oldForm.color,priority:"normal"});
});

it("rejects malformed priority values and unknown keys atomically on creation and edit", async () => {
  const {id} = await command({...draft,calendar:{...calendar,priority:"high"}});
  const before = await read(id);
  for (const extra of [{priority:null},{priority:1},{priority:true},{priority:""},{priority:"urgent"},
    {priority:["high"]},{priority:{value:"low"}},{priority:"low",unknown:1}]) {
    const settings = {...calendar,...extra};
    await expect(command({...draft,calendar:settings})).rejects.toMatchObject({code:"22023"});
    await expect(command({op:"editDetails",id,childIndex:null,expectedRevision:1,title:"바뀌면 안 됨",calendar:settings}))
      .rejects.toMatchObject({code:"22023"});
  }
  expect(await read(id)).toEqual(before);
});

it("copies explicit priority to a private whole-duty map registration without changing the original", async () => {
  const settings = {...calendar, importance:"high", priority:"low", bandScope:"education"};
  const source = await workflow({...draft,visibility:"team",calendar:settings});
  const result = await asActor<{created:{dutyId:string}[]}>(colleague,
    "select public.portal_staff_workflow_map_register_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,colleague,randomUUID(),["duty:" + source.id],"week","2026-12-28",{}]);
  const id = result.created[0].dutyId;
  expect(await read(id,colleague)).toMatchObject({visibility:"private",calendar:{importance:"high",priority:"low",bandScope:"education"}});
  expect(await read(id)).toBeUndefined();
  expect((await read(source.id))?.calendar).toEqual(settings);
});
