import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { defaultSharedDutyCalendar, type DutyDetailsHistoryEntry, type SharedDuty } from "../src/shared-staff-duty-api";
import { workflowProcedures, type WorkflowDetails } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

type Json = Record<string, unknown>;
const duty = (title:string, extra:Json={}) => ({op:"create",title,assigneeId:owner,dueOn:"2026-12-07",visibility:"team",...extra});
const command = (cmd:Json, actor=owner, token=randomUUID()) => asActor<{id:string;revision:number}>(
  actor,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,token,cmd]);
const workflow = (cmd:Json) => asActor<{id:string;revision:number}>(
  owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),cmd]);
async function current(id:string) {
  const {tasks}=await asActor<{tasks:SharedDuty[]}>(owner,"select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner]);
  return tasks.find(t=>t.id===id)!;
}
const reopen = (task:SharedDuty,index:number|null=null) => ({op:"reopen",id:task.id,childIndex:index,expectedRevision:task.revision!,
  expectedCompletedAt:index===null ? task.completedAt! : task.completedSubtasks!.find(child=>child.index===index)!.completedAt});
const history = (id:string,actor=owner) => asActor<{entries:DutyDetailsHistoryEntry[]}>(actor,
  "select public.portal_staff_duty_details_history_v1($1,$2,$3) result",[project,actor,id]);
let legacyId:string;
beforeAll(async()=>{
  await openWorkflowMapDatabase();
  for(const name of ["20261203060500_staff_duty_coassignees","20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands","20261204002505_staff_map_layout_projection"]) {
    await db.exec(readFileSync("supabase/migrations/"+name+".sql","utf8"));
  }
  legacyId=(await command(duty("이전 회차",{calendar:{...defaultSharedDutyCalendar,importance:"low",color:"#006699"}}))).id;
  await command({op:"complete",id:legacyId});
  await db.exec(readFileSync("supabase/migrations/20261207110000_staff_duty_reopen.sql","utf8"));
},45000);
afterAll(()=>db.close());

it("reopens an older completion in place and appends one audited change even if a retry arrives after another completion",async()=>{
  const prior=await current(legacyId);
  const cmd=reopen(prior);
  const token=randomUUID();
  const saved=await command(cmd,owner,token);
  expect(saved).toEqual({id:legacyId,revision:prior.revision!+1});
  expect(await command(cmd,owner,token)).toEqual(saved);
  expect(await current(legacyId)).toMatchObject({completedAt:null,completedByName:null,calendar:prior.calendar,
    revision:saved.revision,dueOn:prior.dueOn,assigneeId:prior.assigneeId});
  expect((await history(legacyId,manager)).entries).toMatchObject([{before:{completedAt:prior.completedAt},after:{completedAt:null}}]);
  await expect(history(legacyId,colleague)).rejects.toMatchObject({code:"42501"});
  await command({op:"complete",id:legacyId});
  const second=await current(legacyId);
  expect(second.completedAt).not.toBe(prior.completedAt);
  expect(await command(cmd,owner,token)).toEqual(saved);
  expect((await current(legacyId)).completedAt).toBe(second.completedAt);
  await expect(command({...cmd,expectedRevision:second.revision})).rejects.toThrow("staff_duty_completion_changed");
  await expect(command(reopen(second),owner,token)).rejects.toThrow("staff_duty_request_conflict");
  expect((await db.query("select request_id from portal_private.staff_duty_requests where task_id=$1 and operation='complete'",[legacyId])).rows)
    .toHaveLength(2);
});

it("reopens a selected child, its automatically completed parent and no sibling; whole-duty reopen preserves completed children",async()=>{
  const {id}=await command(duty("체크리스트",{structure:{section:"교육운영",workType:null,
    checklist:[{title:"준비물",workType:null},{title:"확인서",workType:null}]}}));
  const finishChild=async(index:number)=>command({op:"completeSubtask",id,childIndex:index,expectedRevision:(await current(id)).revision});
  await finishChild(0);
  let half=await current(id);
  expect(half.completedAt).toBeNull();
  await command(reopen(half,0));
  expect((await current(id)).completedSubtasks).toEqual([]);
  await finishChild(0);
  await finishChild(1);
  const full=await current(id);
  expect(full.completedAt).toBeTruthy();
  await command(reopen(full));
  expect((await current(id)).completedSubtasks).toEqual(full.completedSubtasks);
  await command({op:"complete",id});
  await command(reopen(await current(id),0));
  half=await current(id);
  expect(half.completedAt).toBeNull();
  expect(half.completedSubtasks).toEqual(full.completedSubtasks!.filter(c=>c.index===1));
  expect(half.structure).toEqual(full.structure);
  await expect(command({op:"complete",id})).rejects.toThrow("staff_duty_subtasks_required");
  await finishChild(0);
  expect((await current(id)).completedAt).toBeTruthy();
});

it("keeps the closed archive, timeline, evidence and handoff intact while both map versions show the calendar work as open",async()=>{
  const {version,steps}=workflowProcedures.general;
  const {id}=await workflow({op:"create",task:duty("마감된 증빙"),mode:"new",year:2026,sourceCaseId:null,category:"general",basisVersion:version,steps});
  const fileId=randomUUID();
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,step_key,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values($1,$2,$3,'material',$4,'원본.txt','text/plain',3,$5,$6,'담당자',now())`,[project,id,fileId,steps[0].key,"a".repeat(64),owner]);
  const send = {op:"send",caseId:id,stepKey:steps[0].key,recipientId:colleague,note:"검토 요청",fileIds:[fileId]};
  const handoff = await asActor<{id:string}>(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),send]);
  await asActor(colleague,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",
    [project,colleague,randomUUID(),{op:"accept",handoffId:handoff.id,note:"검토 완료"}]);
  const inbox = async()=>(await asActor<{handoffs:Json[]}>(colleague,"select public.portal_staff_workflow_flow_v1($1,$2,null,null) result",
    [project,colleague])).handoffs.find(row=>row.id===handoff.id);
  const receipt=await inbox();
  expect(receipt).toMatchObject({state:"accepted",files:[{id:fileId}]});
  let revision=1;
  for(const step of steps) revision=(await workflow({op:"step",id,stepKey:step.key,expectedRevision:revision,
    status:"done",note:"원본 확인",followUpOn:null})).revision;
  await command({op:"complete",id});
  await workflow({op:"finish",id,expectedRevision:revision,outcome:"자료 최종 보관"});
  const detail=()=>asActor<WorkflowDetails>(owner,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,owner,id]);
  const before=await detail();
  const map=async(endpoint:string)=>{
    const result=await asActor<{cases:{id:string;dutyRevision:number;status:string;completedAt:string|null;workCompletedAt:string|null}[]}>(
      owner,`select public.${endpoint}($1,$2) result`,[project,owner]);
    return result.cases.find(c=>c.id===id)!;
  };
  const closed=await map("portal_staff_workflow_map_v2");
  expect(closed.workCompletedAt).toBe(before.workCompletedAt);
  expect(closed.completedAt).toBeTruthy();
  await command(reopen(await current(id)));
  expect(await detail()).toMatchObject({case:before.case,history:before.history,workCompletedAt:null});
  for(const rpc of ["portal_staff_workflow_map_v1","portal_staff_workflow_map_v2"])
    expect(await map(rpc)).toEqual({...closed,workCompletedAt:null,dutyRevision:closed.dutyRevision+1});
  expect(await inbox()).toEqual(receipt);
  const files=await asActor<Json[]>(owner,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,owner,id]);
  expect(files).toContainEqual(expect.objectContaining({id:fileId}));
});

it("rejects other actors, stale revisions, fabricated completions and an overlapping active quick placement without changing either duty",async()=>{
  const {id}=await command(duty("빠른배치"));
  const boardSource={taskId:"original",itemId:"item",quickPlacement:true};
  await db.query("update portal_private.staff_duty_tasks set board_source=$1 where id=$2",[boardSource,id]);
  await command({op:"complete",id});
  const done=await current(id), cmd=reopen(done);
  for(const actor of [colleague,manager]) await expect(command(cmd,actor)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),cmd]))
    .rejects.toMatchObject({code:"42501"});
  await expect(command({...cmd,expectedRevision:cmd.expectedRevision+1})).rejects.toThrow("staff_duty_revision_conflict");
  await expect(command({...cmd,childIndex:0})).rejects.toThrow("staff_duty_completion_changed");
  await expect(command({...cmd,expectedCompletedAt:"2026-99-00T00:00:00Z"})).rejects.toThrow("staff_duty_invalid_command");
  const newer=await command(duty("현재 회차"));
  await db.query("update portal_private.staff_duty_tasks set board_source=$1 where id=$2",[boardSource,newer.id]);
  await expect(command(cmd)).rejects.toThrow("staff_duty_reopen_quick_conflict");
  expect((await current(id)).completedAt).toBe(done.completedAt);
  expect((await current(newer.id)).completedAt).toBeNull();
  expect((await history(id)).entries).toEqual([]);
  await command({op:"complete",id:newer.id});
  await command(cmd);
  expect(await current(id)).toMatchObject({completedAt:null,boardSource});
});
