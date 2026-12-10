import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { dutyCalendarOccurrences } from "../src/shared-duty-calendar-layout";
import type { SharedDuty, SharedDutyList } from "../src/shared-staff-duty-api";
import { workflowProcedures } from "../src/staff-workflow-model";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, sourceStep, setupDotPlanDatabase } from "./staff-workflow-dot-plans-db.fixture";

type Trash = { id: string; kind: string; title: string; deletedAt: string; expiresAt: string };
const legacyDate = "2026-12-02", legacyDue = "2026-12-04";
const legacyIndependentTitle = "합성 이전 독립 점 업무", legacyProtectedTitle = "합성 이전 협조 이력 점 업무";
let independentDot: Awaited<ReturnType<typeof duty>>;
let protectedDotId: string;
let resolvedHelpId: string;

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const migration of [
    "20261207092000_staff_duty_relation_history",
    "20261207111900_staff_duty_original_attachments", "20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets", "20261207130001_staff_stage_help_original_scope",
    "20261208012029_staff_evidence_access", "20261208012104_staff_submission_recall",
    "20261208040000_staff_workflow_reuse_dot", "20261208050000_staff_stage_help_messages",
    "20261208060000_staff_stage_help_alerts",
  ]) await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8"));

  const task = {op:"create",assigneeId:owner,dueOn:legacyDue,visibility:"private",
    calendar:{startOn:legacyDate,color:null,importance:"low",recurring:false}};
  independentDot = await duty({...task,title:legacyIndependentTitle});
  const procedure = workflowProcedures.general;
  const linked = await asActor<{id:string}>(owner,
    "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"create",task:{...task,title:legacyProtectedTitle},mode:"new",category:"general",
      year:2026,sourceCaseId:null,basisVersion:procedure.version,steps:procedure.steps}]);
  const {id} = await sendHelp(owner,{op:"request",caseId:linked.id,stepKey:procedure.steps[0].key,
    recipientId:colleague,note:"합성 검토 요청"});
  await sendHelp(colleague,{op:"answer",id,note:"합성 검토 결과"});
  await sendHelp(owner,{op:"resolve",id});
  protectedDotId = linked.id;
  resolvedHelpId = id;

  await db.exec(readFileSync("supabase/migrations/20261208061000_staff_duty_trash.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261210060000_staff_duty_trash_legacy_links.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261210103000_staff_duty_personal_trash.sql", "utf8"));
}, 45_000);
afterAll(async () => { await db?.close(); });

const rows = async (actor = owner) => (await asActor<{items:Trash[]}>(actor, "select public.portal_staff_duty_trash_v1($1,$2) result", [project,actor])).items;
const restore = (actor: string, id: string) => asActor<{id:string}>(actor,
  "select public.portal_staff_duty_restore_v1($1,$2,$3) result", [project,actor,id]);
const duty = (input: Record<string,unknown>, actor=owner, request=randomUUID()) => asActor<{id:string; revision:number}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project,actor,request,input]);
const checkDelete = (id:string, revision:number, actor=owner) => asActor<{hasCollaboration:boolean}>(actor,
  "select public.portal_staff_duty_delete_check_v1($1,$2,$3,$4) result", [project,actor,id,revision]);
const sendHelp = (actor:string, command:Record<string,unknown>) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result", [project,actor,randomUUID(),command]);
const flow = (actor:string, command:Record<string,unknown>) => asActor<{id:string}>(actor,
  "select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result", [project,actor,randomUUID(),command]);
const mine = async (id: string) => (await asActor<SharedDutyList>(owner,
  "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [project,owner])).tasks.find(task => task.id === id);
const edit = (id: string, input: Record<string,unknown>) => asActor<{id:string; revision:number}>(owner,
  "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result", [project,owner,randomUUID(),{op:"editTimeline",id,...input}]);

it("moves a pre-upgrade standalone DOT to trash and restores it with the same receipt within 72 hours", async () => {
  const task = independentDot;
  const remove = {op:"delete",id:task.id,expectedRevision:1,childIndex:null};
  const attempt = randomUUID();
  await expect(checkDelete(task.id,1)).resolves.toEqual({hasCollaboration:false});
  await expect(duty(remove,owner,attempt)).resolves.toEqual({id:task.id,revision:2});
  await expect(duty(remove,owner,attempt)).resolves.toEqual({id:task.id,revision:2});
  expect(await mine(task.id)).toBeUndefined();
  const entries = (await rows()).filter(item => item.title===legacyIndependentTitle);
  expect(entries).toHaveLength(1);
  const [bin] = entries;
  expect(bin.kind).toBe("dot");
  expect(new Date(bin.expiresAt).getTime()-new Date(bin.deletedAt).getTime()).toBe(72*60*60*1000);
  expect(await rows(colleague)).not.toContainEqual(bin);
  await expect(restore(colleague,bin.id)).rejects.toMatchObject({code:"42501"});
  expect(await rows(manager)).not.toContainEqual(bin);
  await expect(restore(manager,bin.id)).rejects.toMatchObject({code:"42501",message:"staff_trash_unavailable"});
  await expect(restore(owner,bin.id)).resolves.toEqual({id:bin.id});
  await expect(restore(owner,bin.id)).resolves.toEqual({id:bin.id});
  await expect(restore(manager,bin.id)).rejects.toMatchObject({code:"42501",message:"staff_trash_unavailable"});
  expect((await rows()).some(item => item.id===bin.id)).toBe(false);
  expect(await mine(task.id)).toMatchObject({id:task.id,revision:3,dueOn:legacyDue,calendar:{importance:"low"}});
  const revision = (await db.query<{revision:number}>("select revision from portal_private.staff_duty_tasks where id=$1",[task.id])).rows[0].revision;
  expect(revision).toBe(3);
  await duty({...remove,expectedRevision:revision});
  const second = (await rows()).find(item => item.title===legacyIndependentTitle)!;
  await db.query(`with original as (
      update portal_private.staff_duty_trash set deleted_at=statement_timestamp()-interval '72 hours'
        where id=$1 returning deleted_at
    ) update portal_private.staff_duty_tasks set deleted_at=(select deleted_at from original) where id=$2`, [second.id,task.id]);
  expect((await rows()).some(item => item.id===second.id)).toBe(false);
  await expect(restore(owner,second.id)).rejects.toMatchObject({code:"42501"});
  await db.exec("select portal_private.staff_duty_trash_purge()");
  expect((await db.query("select id from portal_private.staff_duty_trash where id=$1",[second.id])).rows).toEqual([]);
  expect((await db.query<{ deleted_at: Date | null }>("select deleted_at from portal_private.staff_duty_tasks where id=$1",[task.id])).rows[0].deleted_at).toBeTruthy();
});

it("places a manager-deleted task in that manager's trash and rechecks the management grant on restore", async () => {
  const title = "합성 관리자가 삭제한 직원 업무";
  const {id} = await duty({op:"create",title,assigneeId:owner,dueOn:null,visibility:"private"});
  await duty({op:"delete",id,childIndex:null,expectedRevision:1},manager);
  const bin = (await rows(manager)).find(row => row.title === title)!;
  expect(bin).toMatchObject({kind:"duty",title});
  expect(await rows(owner)).not.toContainEqual(bin);
  await expect(restore(owner,bin.id)).rejects.toMatchObject({code:"42501",message:"staff_trash_unavailable"});

  await db.query("delete from public.portal_memberships where (project_id,user_id)=($1,$2)",[project,manager]);
  await db.query("insert into public.portal_access_accounts values($1,$2,'합성 관리자','staff','active',false)",[project,manager]);
  await db.query("update public.portal_foundation_operators set can_approve=false where (project_id,user_id)=($1,$2)",[project,manager]);
  try {
    expect(await rows(manager)).not.toContainEqual(bin);
    await expect(restore(manager,bin.id)).rejects.toMatchObject({code:"42501",message:"staff_trash_unavailable"});
  } finally {
    await db.query("delete from public.portal_access_accounts where (project_id,user_id)=($1,$2)",[project,manager]);
    await db.query("insert into public.portal_memberships values($1,$2,'coordinator')",[project,manager]);
    await db.query("update public.portal_foundation_operators set can_approve=true where (project_id,user_id)=($1,$2)",[project,manager]);
  }

  await expect(restore(manager,bin.id)).resolves.toEqual({id:bin.id});
  expect(await mine(id)).toMatchObject({id,assigneeId:owner});
});

it("requires confirmation for a pre-upgrade DOT with resolved stage help and restores the same history", async () => {
  const id = protectedDotId;
  const before = (await mine(id))!;
  const revision = before.revision ?? 1;
  const month = {start:"2026-12-01",end:"2026-12-31"};
  const dates = (task: SharedDuty) => dutyCalendarOccurrences(task,undefined,month)
    .map(occurrence => occurrence.from);
  expect(dates(before)).toEqual([legacyDate,legacyDue]);
  const help = () => asActor<StageHelpRequest[]>(colleague,
    "select public.portal_staff_workflow_help_v1($1,$2,null,$3) result", [project,colleague,resolvedHelpId]);
  const originalHelp = await help();
  expect(originalHelp).toMatchObject([{id:resolvedHelpId,caseId:id,state:"resolved",note:"합성 검토 요청",response:"합성 검토 결과",files:[]}]);

  const remove = {op:"delete",id,childIndex:null,expectedRevision:revision};
  await expect(checkDelete(id,revision)).resolves.toEqual({hasCollaboration:true});
  await expect(checkDelete(id,revision,colleague)).rejects.toMatchObject({code:"42501"});
  await expect(checkDelete(id,revision+1)).rejects.toMatchObject({code:"40001",message:"staff_duty_revision_conflict"});
  await expect(duty(remove)).rejects.toMatchObject({code:"22023",message:"staff_duty_collaboration_confirmation_required"});
  await expect(duty({...remove,unlinkCollaboration:"true"})).rejects.toMatchObject({code:"22023",message:"staff_duty_invalid_command"});
  expect(await mine(id)).toEqual(before);
  expect((await rows()).some(item => item.title === legacyProtectedTitle)).toBe(false);

  const removeDate = {op:"setDatePresence",id,childIndex:null,date:legacyDate,visible:false,expectedRevision:revision};
  await expect(duty(removeDate,colleague)).rejects.toMatchObject({code:"42501"});
  const receipt = await duty(removeDate);
  expect(receipt).toEqual({id,revision:revision+1});
  const after = (await mine(id))!;
  expect(after).toEqual({...before,revision:receipt.revision,datePresence:[{childIndex:null,date:legacyDate,visible:false}]});
  expect(dates(after)).toEqual([legacyDue]);
  expect(await help()).toEqual(originalHelp);
  expect((await rows()).some(item => item.title === legacyProtectedTitle)).toBe(false);

  const confirmed = {...remove,expectedRevision:receipt.revision,unlinkCollaboration:true};
  await expect(duty(confirmed,colleague)).rejects.toMatchObject({code:"42501"});
  const request = randomUUID();
  const deleted = await duty(confirmed,owner,request);
  expect(await duty(confirmed,owner,request)).toEqual(deleted);
  expect(await mine(id)).toBeUndefined();
  await expect(help()).rejects.toMatchObject({code:"42501"});
  const [bin] = (await rows()).filter(item => item.title === legacyProtectedTitle);
  expect(bin).toMatchObject({kind:"dot"});
  await restore(owner,bin.id);
  expect(await help()).toEqual(originalHelp);
  expect(dates((await mine(id))!)).toEqual([legacyDue]);
});

it("hides a pending help request and handoff only while their parent is in the trash", async () => {
  const id = await createDotCase();
  const remove = {op:"delete",id,childIndex:null,expectedRevision:1};
  // A collaboration added after an earlier preflight is still checked in the write transaction.
  await expect(checkDelete(id,1)).resolves.toEqual({hasCollaboration:false});
  const {id:helpId} = await sendHelp(owner,{op:"request",caseId:id,stepKey:sourceStep,recipientId:colleague,note:"합성 답변 대기"});
  const helpCount = () => asActor<number>(colleague,"select public.portal_staff_workflow_help_count_v1($1,$2) result",[project,colleague]);
  const inbox = async () => (await asActor<{handoffs:{id:string}[]}>(colleague,
    "select public.portal_staff_workflow_flow_v1($1,$2,null) result",[project,colleague])).handoffs;
  const originalId = randomUUID(), path = [project,id,originalId].join("/");
  await db.query(`insert into portal_private.staff_workflow_files
    (project_id,case_id,id,step_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,'material','합성 인계 원본.txt','text/plain',1,$5,$6,'합성',clock_timestamp())`,
    [project,id,originalId,sourceStep,"a".repeat(64),owner]);
  await db.query("insert into storage.objects values('hwasun-staff-workflow',$1,$2,$3)",[path,owner,{size:1,mimetype:"text/plain"}]);
  await asActor(owner,"select public.portal_staff_evidence_access_v1($1,$2,'workflow',$3,$4,'set','selected',$5,0) result",
    [project,owner,id,originalId,[colleague]]);
  const fileCount = () => asActor<number>(colleague,
    "select count(*)::int result from storage.objects where bucket_id='hwasun-staff-workflow' and name=$1",[path]);
  const {id:handoffId} = await flow(owner,{op:"send",caseId:id,stepKey:sourceStep,recipientId:colleague,note:"합성 인계",fileIds:[originalId]});
  expect(await helpCount()).toBe(1);
  expect((await inbox()).map(item => item.id)).toContain(handoffId);
  expect(await fileCount()).toBe(1);
  await expect(duty(remove)).rejects.toMatchObject({code:"22023",message:"staff_duty_collaboration_confirmation_required"});

  const previousIds = new Set((await rows()).map(item => item.id));
  await duty({...remove,unlinkCollaboration:true});
  expect(await helpCount()).toBe(0);
  expect((await inbox()).map(item => item.id)).not.toContain(handoffId);
  expect(await fileCount()).toBe(0);
  await expect(sendHelp(colleague,{op:"answer",id:helpId,note:"대기 중 응답"})).rejects.toMatchObject({code:"42501"});
  await expect(flow(colleague,{op:"accept",handoffId,note:"대기 중 인계"})).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,
    "select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'이전 권한.txt','text/plain',1,$7) result",
    [project,colleague,id,helpId,randomUUID(),sourceStep,"a".repeat(64)])).rejects.toMatchObject({code:"42501"});

  const bin = (await rows()).find(item => !previousIds.has(item.id))!;
  await restore(owner,bin.id);
  expect(await helpCount()).toBe(1);
  expect((await inbox()).map(item => item.id)).toContain(handoffId);
  expect(await fileCount()).toBe(1);
  await expect(sendHelp(colleague,{op:"answer",id:helpId,note:"복원 후 응답"})).resolves.toEqual({id:helpId});
  await expect(flow(colleague,{op:"accept",handoffId,note:"복원 후 인계"})).resolves.toEqual({id:handoffId});
});

it("restores the original stage key and position among still-present stages", async () => {
  const id=await createDotCase();
  await edit(id,{expectedRevision:1,action:"add",stepKey:"temporary-stage",title:"합성 임시 단계",estimatedMinutes:null,subtasks:[]});
  await edit(id,{expectedRevision:2,action:"move",stepKey:"temporary-stage",position:2});
  const expected=(await db.query("select step_key,position from portal_private.staff_workflow_steps where case_id=$1 order by position",[id])).rows;
  await edit(id,{expectedRevision:3,action:"remove",stepKey:"temporary-stage"});
  const bin=(await rows()).find(item => item.title==="합성 임시 단계")!;
  expect(bin.kind).toBe("stage");
  await restore(owner,bin.id);
  expect((await db.query("select step_key,position from portal_private.staff_workflow_steps where case_id=$1 order by position",[id])).rows).toEqual(expected);
});

it("keeps the child in the trash when the position-indexed checklist changed after deletion", async () => {
  const task = await duty({op:"create",title:"합성 하위 업무 부모",assigneeId:owner,dueOn:null,visibility:"private",
    structure:{section:"일상",workType:null,checklist:[{title:"첫 번째",workType:null},{title:"두 번째",workType:null}]}});
  const remove = {op:"delete",id:task.id,expectedRevision:1,childIndex:0};
  await expect(duty({...remove,unlinkCollaboration:true})).rejects.toMatchObject({code:"22023",message:"staff_duty_invalid_command"});
  await duty(remove);
  const bin=(await rows()).find(item => item.title==="첫 번째")!;
  await duty({op:"renameSubtask",id:task.id,expectedRevision:2,childIndex:0,title:"바뀐 두 번째"});
  await expect(restore(owner,bin.id)).rejects.toMatchObject({code:"40001",message:"staff_trash_conflict"});
  expect((await rows()).some(item => item.id===bin.id)).toBe(true);
  expect((await db.query("select structure->'checklist'->0->>'title' as title from portal_private.staff_duty_tasks where id=$1",[task.id])).rows)
    .toEqual([{title:"바뀐 두 번째"}]);
});

it("restores a child at the same index without moving a sibling's saved completion or dates", async () => {
  const title = "합성 일상 점 업무";
  const task = await duty({op:"create",title:"합성 하위 날짜 기준",assigneeId:owner,dueOn:"2026-12-17",visibility:"private",
    structure:{section:"일상",workType:null,checklist:[{title,workType:null},{title:"완료할 다음 점",workType:null}]}});
  await duty({op:"setDatePresence",id:task.id,expectedRevision:1,childIndex:0,date:"2026-12-15",visible:true});
  await duty({op:"setDatePresence",id:task.id,expectedRevision:2,childIndex:1,date:"2026-12-16",visible:true});
  await duty({op:"completeSubtask",id:task.id,expectedRevision:3,childIndex:1});
  await duty({op:"delete",id:task.id,expectedRevision:4,childIndex:0});
  const bin=(await rows()).find(item=>item.title===title)!;
  await restore(owner,bin.id);
  const row=(await db.query<{structure:{checklist:{title:string}[]}; date_presence:unknown[]; completed_subtasks:unknown[]; completed_at:null}>(
    "select structure,date_presence,completed_subtasks,completed_at from portal_private.staff_duty_tasks where id=$1",[task.id])).rows[0];
  expect(row.structure.checklist.map(item=>item.title)).toEqual([title,"완료할 다음 점"]);
  expect(row.date_presence).toEqual(expect.arrayContaining([
    {childIndex:0,date:"2026-12-15",visible:true},{childIndex:1,date:"2026-12-16",visible:true},
  ]));
  expect(row.completed_subtasks).toMatchObject([{index:1}]);
  expect(row.completed_at).toBeNull();
});

it("keeps a DOT available while its deleted stage waits to be restored", async () => {
  const id=await createDotCase();
  const stepKey="joint-temporary-stage", title="합성 두 건 휴지통 점";
  await edit(id,{expectedRevision:1,action:"add",stepKey,title:"합성 두 건 휴지통 단계",estimatedMinutes:null,
    subtasks:[{key:"child-dot",title,important:false,done:false}]});
  await edit(id,{expectedRevision:2,action:"update",stepKey,title:"합성 두 건 휴지통 단계",estimatedMinutes:null,subtasks:[]});
  await edit(id,{expectedRevision:3,action:"remove",stepKey});
  const both=await rows();
  const binDot=both.find(item=>item.title===title)!;
  const binStep=both.find(item=>item.title==="합성 두 건 휴지통 단계")!;
  await expect(restore(owner,binDot.id)).rejects.toMatchObject({code:"40001",message:"staff_duty_trash_parent_missing"});
  expect((await rows()).some(item=>item.id===binDot.id)).toBe(true);
  await restore(owner,binStep.id);
  await restore(owner,binDot.id);
  expect((await db.query("select timeline->'subtasks'->0->>'key' as key from portal_private.staff_workflow_steps where case_id=$1 and step_key=$2",
    [id,stepKey])).rows).toEqual([{key:"child-dot"}]);
});

it("moves a completed legacy linked duty to trash and restores its exact link without deleting evidence", async()=>{
 const parent=await createDotCase();
 const task=await duty({op:"create",title:"합성 예전 점 업무",assigneeId:owner,dueOn:"2026-12-10",visibility:"private"});
 const link=await asActor<{id:string}>(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),{op:"link",caseId:parent,stepKey:sourceStep,dutyId:task.id,childIndex:null,occurrenceOn:null}]);
 await duty({op:"complete",id:task.id});
 const {rows:[completed]}=await db.query<{revision:number}>("select revision from portal_private.staff_duty_tasks where id=$1",[task.id]);
 await duty({op:"delete",id:task.id,expectedRevision:completed.revision,childIndex:null,unlinkCollaboration:true});
 const bin=(await rows()).find(item=>item.title==="합성 예전 점 업무")!;
 expect(bin).toBeDefined();
 await expect(flow(owner,{op:"unlink",caseId:parent,linkId:link.id})).rejects.toMatchObject({code:"22023",message:"staff_workflow_link_missing"});
 expect((await db.query("select id from portal_private.staff_workflow_dot_links where id=$1",[link.id])).rows).toHaveLength(1);
 await restore(owner,bin.id);
 expect((await db.query("select id from portal_private.staff_workflow_dot_links where id=$1",[link.id])).rows).toHaveLength(1);
 expect((await db.query("select deleted_at from portal_private.staff_duty_tasks where id=$1",[task.id])).rows).toEqual([{deleted_at:null}]);
});
