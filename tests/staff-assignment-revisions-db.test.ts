import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { changeDotPlan, createDotCase, dotHelperC, nextStep, saveDotPlan, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const otherTeam=randomUUID(), blocked=randomUUID(), suspended=randomUUID();
beforeAll(async()=>{
  await setupCooperationDatabase();
  for (const [userId,name] of [[otherTeam,"타 팀"],[blocked,"권한 없음"],[suspended,"비활성"]]) {
    await db.query("insert into auth.users values ($1)",[userId]);
    await db.query("insert into public.portal_access_accounts values ($1,$2,$3,'staff',$4,false)",
      [project,userId,name,userId===suspended?"suspended":"active"]);
  }
  // Extend only the synthetic directory with two teams and a blocked role.
  await db.exec(`
    create or replace function portal_private.role_page_role(uuid,uuid) returns text language sql as $$
      select case when exists(select from public.portal_memberships where project_id=$1 and user_id=$2) then 'operator'
        when $2='${otherTeam}' then 'admin' when $2='${blocked}' then 'education-lead' else 'education' end
    $$;`);
  await db.query("insert into public.portal_role_page_settings values ($1,$2)",[project,{"education-lead":["common-staff-duties"]}]);
},90_000);
afterAll(()=>db.close());

const duty=(actor:string,command:object,token=randomUUID())=>asActor<{id:string; revision:number}>(actor,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,actor,token,command]);
const create=(actor=owner,extra:object={})=>duty(actor,{op:"create",title:"합성 일정",assigneeId:owner,
  visibility:"private",dueOn:"2027-01-08",...extra});
const edit=(id:string,expectedRevision:number,patch:object)=>({op:"editDetails",id,childIndex:null,expectedRevision,...patch});
const share=(actor:string,dutyId:string,extra:object,token=randomUUID())=>asActor<{id:string}>(actor,
  "select public.portal_staff_duty_share_v1($1,$2,$3,$4) result",[project,actor,token,
    {dutyId,recipientId:colleague,scope:"whole",note:"일정 공유",expectedRevision:1,...extra}]);
const visible=async(actor:string,id:string)=>(await asActor<{tasks:{id:string}[]}>(actor,
  "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,actor])).tasks.some(t=>t.id===id);
const results=async(actor:string,id:string)=>(await asActor<{rows:{caseId:string;source:string}[]}>(actor,
  "select public.portal_staff_results_v1($1,$2,true) result",[project,actor])).rows.filter(row=>row.caseId===id);
const revisions=async()=>new Map((await db.query<{actor_id:string; revision:number}>(
  "select actor_id,revision::int from public.portal_staff_result_revisions where project_id=$1",[project])).rows
    .map(row=>[row.actor_id,row.revision]));
async function changed<T>(expected:string[],action:()=>Promise<T>) {
  const before=await revisions();
  const result=await action();
  const after=await revisions();
  expect([...after.keys()].filter(id=>before.get(id)!==after.get(id)).sort()).toEqual([...expected].sort());
  for(const id of expected) expect(after.get(id)).toBe((before.get(id)??0)+1);
  return result;
}

it("refreshes new DOTs, changes and withdrawals without fabricating result or reminder rows",async()=>{
  const caseId=await createDotCase();
  const token=randomUUID(), input=saveDotPlan(caseId,{assigneeId:colleague,note:"점 업무 배정"});
  const {id}=await changed([colleague],()=>changeDotPlan(owner,input,token));
  await changed([],()=>changeDotPlan(owner,input,token));
  await changed([colleague],()=>changeDotPlan(owner,{op:"reschedule",id,expectedRevision:1,
    startOn:"2027-01-01",dueOn:"2027-01-03"}));
  await changed([owner],()=>changeDotPlan(colleague,{op:"reschedule",id,expectedRevision:2,
    startOn:"2027-01-02",dueOn:"2027-01-04"}));
  await changed([colleague,dotHelperC],()=>changeDotPlan(owner,{...input,expectedRevision:3,assigneeId:dotHelperC}));
  await changed([dotHelperC],()=>changeDotPlan(owner,{op:"cancel",id,expectedRevision:4}));
  await changed([colleague],()=>changeDotPlan(owner,{...input,expectedRevision:5}));
  await changed([colleague],()=>changeDotPlan(owner,{op:"setDone",id,expectedRevision:6,done:true}));
  await changed([colleague],()=>changeDotPlan(owner,{op:"setDone",id,expectedRevision:7,done:false}));
  for (const table of ["staff_result_events","staff_request_reminders","staff_joint_dot_results"]) {
    expect((await db.query("select 1 from portal_private."+table)).rows).toEqual([]);
  }
});

it("sends no signals for an unassigned plan or a failed write, and includes the primary on a delegated assignment",async()=>{
  const caseId=await createDotCase();
  await changed([],()=>changeDotPlan(owner,saveDotPlan(caseId)));
  const input=saveDotPlan(caseId,{expectedRevision:1,assigneeId:colleague,note:"위임"});
  await changed([],()=>expect(changeDotPlan(dotHelperC,input)).rejects.toMatchObject({code:"42501"}));
  await changed([colleague,owner],()=>changeDotPlan(manager,input));
  await changed([colleague,manager],()=>changeDotPlan(owner,{...input,expectedRevision:2,note:"요청 내용 수정"}));
  await changed([],()=>changeDotPlan(owner,{...input,expectedRevision:3,note:"요청 내용 수정"}));
  await changed([colleague,manager],()=>changeDotPlan(owner,{...input,expectedRevision:4,assigneeId:null,note:""}));
});

it("refreshes real handoff recipients, whole shares and retained task holders on assignment changes",async()=>{
  const caseId=await createDotCase();
  const stages={scope:"stages",workflowRevision:1,stageKeys:[sourceStep],assignUnowned:false,occurrenceOn:null};
  const token=randomUUID();
  await changed([colleague],()=>share(owner,caseId,stages,token));
  await changed([],()=>share(owner,caseId,stages,token));
  await changed([colleague,owner],()=>share(manager,caseId,{}));
  await changed([],()=>share(manager,caseId,{}));
  expect(await visible(colleague,caseId)).toBe(true);
  await changed([colleague],()=>duty(owner,edit(caseId,1,{assigneeId:owner,coAssigneeIds:[],expectedCoAssigneeIds:[colleague]})));
  expect(await visible(colleague,caseId)).toBe(false);
  await changed([colleague,owner],()=>duty(manager,edit(caseId,2,{assigneeId:colleague,coAssigneeIds:[],expectedCoAssigneeIds:[]})));
  expect(await visible(colleague,caseId)).toBe(true);
  expect(await visible(owner,caseId)).toBe(false);
});

it("matches old and new team visibility and ignores unrelated, disabled and blocked accounts",async()=>{
  const viewers=[colleague,dotHelperC];
  const {id}=await changed([owner,...viewers],()=>create(manager,{visibility:"team"}));
  for(const actor of viewers) expect(await visible(actor,id)).toBe(true);
  expect(await visible(otherTeam,id)).toBe(false);
  await expect(visible(blocked,id)).rejects.toMatchObject({code:"42501"});
  await changed(viewers,()=>duty(owner,edit(id,1,{dueOn:"2027-01-11"})));
  await changed(viewers,()=>duty(owner,edit(id,2,{visibility:"private"})));
  for(const actor of viewers) expect(await visible(actor,id)).toBe(false);
  await changed([],()=>duty(owner,edit(id,3,{title:"비공개 일정"})));
  await changed(viewers,()=>duty(owner,edit(id,4,{visibility:"team"})));
  await changed([owner,...viewers,otherTeam],()=>duty(manager,edit(id,5,{assigneeId:otherTeam,
    expectedCoAssigneeIds:[],coAssigneeIds:[],visibility:"team",expectedShareTeam:"행정팀"})));
  for(const actor of viewers) expect(await visible(actor,id)).toBe(false);
  expect(await visible(otherTeam,id)).toBe(true);
});

it("keeps the original team scope when a cross-team share is added, withdrawn and replayed", async () => {
  const readTask = async (actor: string, id: string) => (await asActor<{
    tasks: {id: string; assignmentRole: string; visibility: string; coAssignees: {id: string}[]}[];
  }>(actor, "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [project,actor])).tasks.find(row => row.id === id);
  for (const visibility of ["private", "team"]) {
    const {id} = await create(owner, {visibility});
    const request = randomUUID();
    const add = () => share(manager, id, {recipientId: otherTeam}, request);
    expect(await readTask(otherTeam, id)).toBeUndefined();
    await add();
    await add();
    expect(await readTask(otherTeam, id)).toMatchObject({assignmentRole: "coassignee", visibility});
    expect(await readTask(owner, id)).toMatchObject({coAssignees: [{id: otherTeam}], visibility});
    expect(await visible(colleague, id)).toBe(visibility === "team");
    await duty(owner, edit(id, 1, {assigneeId: owner, coAssigneeIds: [], expectedCoAssigneeIds: [otherTeam]}));
    await changed([], add);
    expect(await readTask(otherTeam, id)).toBeUndefined();
    expect(await readTask(owner, id)).toMatchObject({coAssignees: [], visibility});
    expect(await visible(colleague, id)).toBe(visibility === "team");
    await expect(share(manager, id, {recipientId: otherTeam})).rejects.toMatchObject({code: "40001"});
  }
});

it("blocks the former coworker's direct workflow link after withdrawal, even after an old receipt is replayed", async () => {
  const id = await createDotCase();
  const request = randomUUID();
  const add = () => share(manager, id, {recipientId: otherTeam}, request);
  const open = (actor: string) => asActor(actor,
    "select public.portal_staff_workflow_get_v1($1,$2,$3) result", [project, actor, id]);
  await expect(open(otherTeam)).rejects.toMatchObject({code: "42501"});
  await add();
  await expect(open(otherTeam)).resolves.toMatchObject({case: {id}, canEdit: false});
  await expect(open(dotHelperC)).rejects.toMatchObject({code: "42501"});
  await duty(owner, edit(id, 1, {assigneeId: owner, coAssigneeIds: [], expectedCoAssigneeIds: [otherTeam]}));
  await add();
  await expect(open(otherTeam)).rejects.toMatchObject({code: "42501"});
  await expect(open(owner)).resolves.toMatchObject({case: {id}, canEdit: true});
});

it("checks both the duty and the original file permission on a known storage path after withdrawal", async () => {
  const id = await createDotCase();
  const file = {id: randomUUID(), name: "합성 원본.txt", mime: "text/plain", size: 5, sha256: "b".repeat(64)};
  const originals = <T,>(actor: string, op: string, meta: object = {}) => asActor<T>(actor,
    "select public.portal_staff_duty_originals_v1($1,$2,$3,$4,$5) result", [project, actor, id, op, meta]);
  const {path} = await originals<{path: string}>(owner, "prepare", file);
  await asActor(owner, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-duty',$1,$2,$3) returning true result",
    [path, owner, {size: file.size, mimetype: file.mime}]);
  await originals(owner, "commit", {id: file.id});
  const canRead = (actor: string) => asActor<boolean>(actor,
    "select exists(select from storage.objects where bucket_id='hwasun-staff-duty' and name=$1) result", [path]);
  const request = randomUUID();
  const add = () => share(manager, id, {recipientId: otherTeam}, request);
  expect(await canRead(otherTeam)).toBe(false);
  await add();
  expect(await canRead(otherTeam)).toBe(false);
  expect(await originals(otherTeam, "list")).toEqual([]);
  await asActor(owner, "select public.portal_staff_evidence_access_v1($1,$2,'duty',$3,$4,'set','selected',$5,0) result",
    [project, owner, id, file.id, [otherTeam]]);
  expect(await canRead(otherTeam)).toBe(true);
  expect(await originals(otherTeam, "list")).toMatchObject([file]);
  expect(await canRead(dotHelperC)).toBe(false);
  await duty(owner, edit(id, 1, {assigneeId: owner, coAssigneeIds: [], expectedCoAssigneeIds: [otherTeam]}));
  expect(await canRead(otherTeam)).toBe(false);
  await add();
  expect(await canRead(otherTeam)).toBe(false);
  await expect(originals(otherTeam, "list")).rejects.toMatchObject({code: "42501"});
  expect(await canRead(owner)).toBe(true);
  expect(await originals(owner, "list")).toMatchObject([file]);
});

it("refreshes a private coworker's calendar on schedule edits, trash, restore and no-op replay",async()=>{
  const {id}=await changed([colleague],()=>create(owner,{coAssigneeIds:[colleague],title:"합성 기한"}));
  await changed([colleague],()=>duty(owner,{op:"setDatePresence",id,expectedRevision:1,childIndex:null,
    date:"2027-01-13",visible:true}));
  await changed([colleague],()=>duty(owner,{op:"delete",id,expectedRevision:2,childIndex:null,unlinkCollaboration:true}));
  expect(await visible(colleague,id)).toBe(false);
  const bin=(await asActor<{items:{id:string; title:string}[]}>(owner,
    "select public.portal_staff_duty_trash_v1($1,$2) result",[project,owner])).items.find(row=>row.title==="합성 기한")!;
  const restore=()=>asActor(owner,"select public.portal_staff_duty_restore_v1($1,$2,$3) result",[project,owner,bin.id]);
  await changed([colleague],restore);
  await changed([],restore);
  expect(await visible(colleague,id)).toBe(true);
  await expect(asActor(owner,"update public.portal_staff_result_revisions set revision=1 returning revision result",[]))
    .rejects.toMatchObject({code:"42501"});
});

it("refreshes team viewers exactly once on close and reopen without disclosing a private completion card",async()=>{
  const {id}=await create(owner,{visibility:"team",coAssigneeIds:[colleague]});
  await changed([colleague,dotHelperC],()=>duty(owner,{op:"complete",id}));
  expect(await results(colleague,id)).toMatchObject([{source:"duty"}]);
  expect(await results(dotHelperC,id)).toEqual([]);
  expect(await results(otherTeam,id)).toEqual([]);
  const item=(await asActor<{tasks:{id:string;completedAt:string;revision:number}[]}>(owner,
    "select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,owner])).tasks.find(row=>row.id===id)!;
  await changed([colleague,dotHelperC],()=>duty(owner,{op:"reopen",id,childIndex:null,
    expectedRevision:item.revision,expectedCompletedAt:item.completedAt}));
  expect(await results(colleague,id)).toEqual([]);
  expect(await results(dotHelperC,id)).toEqual([]);
});

it("refreshes a private DOT holder's availability without giving access to the parent or its completion",async()=>{
  const id=await createDotCase();
  await changeDotPlan(owner,saveDotPlan(id,{assigneeId:colleague,note:"합성 요청"}));
  await changed([colleague],()=>duty(owner,edit(id,1,{dueOn:"2027-01-18"})));
  await changed([colleague],()=>duty(owner,{op:"complete",id}));
  expect(await visible(colleague,id)).toBe(false);
  expect(await results(colleague,id)).toEqual([]);
  await expect(asActor(colleague,"select public.portal_staff_workflow_get_v1($1,$2,$3) result",
    [project,colleague,id])).rejects.toMatchObject({code:"42501"});
});

it("coalesces multi-stage sharing with new assignments and transitions between primary and joint roles",async()=>{
  const id=await createDotCase();
  await changed([colleague],()=>share(owner,id,{scope:"stages",workflowRevision:1,stageKeys:[sourceStep],
    assignUnowned:true,occurrenceOn:null}));
  const {id:participant}=await create(owner,{coAssigneeIds:[colleague]});
  await changed([colleague,owner],()=>duty(manager,edit(participant,1,{assigneeId:colleague,
    coAssigneeIds:[owner],expectedCoAssigneeIds:[colleague]})));
});

it("supports a linked DOT move and owner check without a second reminder signal or extra routing privileges",async()=>{
  const caseId=await createDotCase();
  const {id}=await changeDotPlan(owner,saveDotPlan(caseId,{assigneeId:colleague,note:"배정"}));
  await asActor(owner,"select public.portal_staff_request_remind_v1($1,$2,'dot',$3) result",[project,owner,id]);
  await asActor(owner,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"request",caseId,stepKey:sourceStep,dotKey:"inspect",recipientId:colleague,note:"자료"}]);
  await changed([owner,colleague],()=>asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),{op:"editTimeline",action:"moveDot",id:caseId,expectedRevision:1,
      stepKey:sourceStep,dotKey:"inspect",toStepKey:nextStep,position:1}]));
  await changed([owner,colleague],()=>changeDotPlan(owner,{op:"setDone",id,expectedRevision:2,done:true}));
  expect(await results(owner,caseId)).toEqual([]);
  expect(await results(colleague,caseId)).toEqual([]);
  expect((await db.query(`
    select has_function_privilege('portal_dot_route_executor','portal_private.staff_assignment_revision()','execute') as wake,
      has_table_privilege('portal_dot_route_executor','public.portal_staff_result_revisions','update') as write
  `)).rows[0]).toEqual({wake:false,write:false});
});
