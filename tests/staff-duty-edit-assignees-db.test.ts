import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotHelperC, setupDotPlanDatabase } from "./staff-workflow-dot-plans-db.fixture";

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
    "20261214082327_staff_stage_help_completion_alerts", "20261215044013_staff_workflow_step_completes_dots",
    "20261215065125_staff_duty_creator_flag", "20261215083130_staff_duty_stage_dot_selection",
    "20261216030000_staff_duty_repeat_rule", "20261217083325_staff_cooperation_results",
    "20261218014722_staff_duty_edit_assignees",
  ]) await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8").replaceAll("\r\n","\n"));
}, 90_000);
afterAll(() => db.close());

const command = (actor:string, cmd:object, request=randomUUID()) => asActor<{id:string;revision:number}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,request,cmd]);
const create = async (extra:object={}) => (await command(owner,{op:"create",title:"담당자 변경",assigneeId:owner,
  visibility:"private",dueOn:"2027-01-21",...extra})).id;
const task = async (id:string, actor:string=manager) => (await asActor<{tasks:SharedDuty[]}>(actor,
  "select public.portal_staff_duty_list_v1($1,$2,$3) result",[project,actor,actor===manager ? "institution" : "mine"])).tasks.find(row=>row.id===id);
const edit = (id:string, coAssigneeIds:string[], expectedCoAssigneeIds:string[]=[], extra:object={}) =>
  ({op:"editDetails",id,expectedRevision:1,childIndex:null,assigneeId:owner,coAssigneeIds,expectedCoAssigneeIds,...extra});

it("edits coworkers and other fields in one revision, preserves untouched names and receipts, and clears the final coworker", async()=>{
  const metadata={...emptyDutyMetadata,expenditure:true,amount:78000,memo:"기관 자료"};
  const id=await create({metadata});
  const request=randomUUID(), update=edit(id,[colleague],[],{title:"업무와 담당 변경"});
  expect(await command(owner,update,request)).toEqual({id,revision:2});
  expect(await command(owner,update,request)).toEqual({id,revision:2});
  expect(await task(id,colleague)).toMatchObject({assignmentRole:"coassignee",title:"업무와 담당 변경",
    metadata,dueOn:"2027-01-21",assigneeId:owner,revision:2,coAssignees:[{id:colleague}]});
  await expect(command(owner,{...update,title:"중복"},request)).rejects.toThrow("staff_duty_request_conflict");
  await command(manager,edit(id,[colleague,dotHelperC],[colleague],{expectedRevision:2}));
  const attribution=await db.query("select result_shared_by from portal_private.staff_duty_coassignees where duty_id=$1 and user_id=$2",[id,colleague]);
  expect(attribution.rows).toEqual([{result_shared_by:owner}]);
  await command(owner,edit(id,[],[dotHelperC,colleague].sort(),{expectedRevision:3}));
  expect(await task(id,colleague)).toBeUndefined();
  expect(await task(id,owner)).toMatchObject({revision:4,metadata,coAssignees:[]});
});

it("promotes a coworker on a linked workflow and records the edit, without changing the original creator",async()=>{
  const id=await createDotCase();
  await command(owner,edit(id,[colleague]));
  await command(manager,edit(id,[owner],[colleague],{assigneeId:colleague,expectedRevision:2}));
  expect(await task(id,owner)).toMatchObject({assigneeId:colleague,assigneeName:"열람자",assignedByMe:true,
    assignmentRole:"coassignee",coAssignees:[{id:owner}],revision:3});
  const details=await asActor(colleague,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,colleague,id]);
  expect(details).toMatchObject({case:{assigneeId:colleague,coAssignees:[{id:owner}]}});
  const history=await asActor<{entries:object[]}>(colleague,"select public.portal_staff_duty_details_history_v1($1,$2,$3) result",[project,colleague,id]);
  expect(history.entries[0]).toMatchObject({before:{assigneeId:owner,coAssignees:[{id:colleague}]},after:{assigneeId:colleague,coAssignees:[{id:owner}]}});
  await expect(command(owner,edit(id,[],[owner],{expectedRevision:3,assigneeId:colleague}))).rejects.toThrow("staff_duty_task_unavailable");
});

it("requires explicit team sharing on transfer and revalidates the destination team",async()=>{
  const id=await create({visibility:"team"});
  const share=edit(id,[],[],{assigneeId:colleague,visibility:"team"});
  await expect(command(manager,{...share,expectedShareTeam:"행정팀"})).rejects.toThrow("staff_duty_team_unavailable");
  await command(manager,{...share,expectedShareTeam:"교육팀"});
  expect(await task(id)).toMatchObject({visibility:"team",assigneeId:colleague});
  await command(manager,edit(id,[],[],{assigneeId:manager,expectedRevision:2}));
  expect(await task(id)).toMatchObject({visibility:"private",assigneeId:manager});
});

it("does not overwrite concurrently shared people even when the duty revision is unchanged",async()=>{
  const id=await create();
  await asActor(manager,"select public.portal_staff_duty_share_v1($1,$2,$3,$4) result",
    [project,manager,randomUUID(),{dutyId:id,recipientId:colleague,note:"공유",scope:"whole",expectedRevision:1}]);
  await expect(command(owner,edit(id,[dotHelperC],[],{title:"동시 요청"}))).rejects.toThrow("staff_duty_revision_conflict");
  expect(await task(id)).toMatchObject({title:"담당자 변경",revision:1,coAssignees:[{id:colleague}]});
  await command(owner,{op:"editDetails",id,expectedRevision:1,childIndex:null,title:"다른 항목만"});
  expect(await task(id)).toMatchObject({title:"다른 항목만",coAssignees:[{id:colleague}]});
});

it("rejects unauthorized transfers, missing or invalid people, children, duplicates, completed tasks and stale revisions",async()=>{
  const id=await create();
  await expect(command(colleague,edit(id,[]))).rejects.toThrow("staff_duty_task_unavailable");
  await expect(command(owner,edit(id,[],[],{assigneeId:colleague}))).rejects.toThrow("staff_duty_task_unavailable");
  await expect(command(manager,edit(id,[],[],{assigneeId:randomUUID()}))).rejects.toThrow("staff_duty_assignee_unavailable");
  for (const ids of [[manager],[randomUUID()],[colleague,colleague],[owner]]) {
    await expect(command(owner,edit(id,ids,[],{title:"부적절한 변경"}))).rejects.toThrow("staff_duty_coassignee_unavailable");
  }
  await expect(command(owner,edit(id,[],[],{childIndex:0}))).rejects.toThrow("staff_duty_invalid_coassignees");
  await expect(command(owner,edit(id,[],[],{coAssigneeIds:null}))).rejects.toThrow("staff_duty_invalid_coassignees");
  await expect(command(owner,edit(id,[],[],{expectedRevision:4}))).rejects.toThrow("staff_duty_revision_conflict");
  expect(await task(id)).toMatchObject({title:"담당자 변경",revision:1,assigneeId:owner,coAssignees:[]});
  await command(owner,{op:"complete",id});
  await expect(command(manager,edit(id,[colleague],[],{expectedRevision:(await task(id))?.revision}))).rejects.toThrow("staff_duty_already_completed");
});
