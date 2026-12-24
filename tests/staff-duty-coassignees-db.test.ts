import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

const finance = randomUUID(), otherTeam = randomUUID(), outsider = randomUUID(), otherProject = randomUUID();
const suspended = randomUUID();
const migration = "supabase/migrations/20261203060500_staff_duty_coassignees.sql";
type Payload = Record<string, unknown>;
type Summary = { id: string; coAssignees: {id: string; name: string}[]; assignmentRole: string; sharedByStageHelp?: boolean };
type Duties = {tasks: Summary[]; assignees: {id: string; name: string}[]};
const args = (actor: string, command: Payload, request: string) => [project, actor, request, command];
const task = (title: string, assigneeId=owner, additional: Payload={}) => ({op:"create", title, assigneeId, visibility:"private", dueOn:"2026-12-31", ...additional});
const create = (actor: string, command: Payload, request: string=randomUUID()) =>
  asActor<{id: string}>(actor,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",args(actor,command,request));
const workflow = (actor: string, command: Payload, request: string=randomUUID()) =>
  asActor<{id: string; revision: number}>(actor,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",args(actor,command,request));
const projectTask = (nested: Payload) => ({op:"create",task:nested,category:"general",mode:"new",sourceCaseId:null,
  year:2026,basisVersion:workflowProcedures.general.version,steps:workflowProcedures.general.steps});
const list = (actor: string) => asActor<Duties>(actor,"select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,actor]);
const details = (actor: string,id: string) => asActor<{case: Summary; canEdit:boolean; canManage:boolean}>(actor,
  "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,actor,id]);
let legacyId: string, legacyRequest=randomUUID();
beforeAll(async () => {
  await openWorkflowMapDatabase();
  legacyId=(await create(owner,task("이전 단독 업무"),legacyRequest)).id;
  await db.query("insert into auth.users values($1),($2),($3),($4)",[finance,otherTeam,outsider,suspended]);
  await db.query("insert into public.portal_projects values($1)",[otherProject]);
  await db.query(`insert into public.portal_access_accounts values($1,$2,'행정 담당','staff','active',false),
    ($1,$3,'행정 지원','staff','active',false),($4,$5,'타 기관','staff','active',false),($1,$6,'중지','staff','suspended',false)`,
    [project,finance,otherTeam,otherProject,outsider,suspended]);
  await db.exec(`create or replace function portal_private.role_page_role(uuid,uuid) returns text language sql as
    $$select case when exists(select from public.portal_memberships where project_id=$1 and user_id=$2) then 'operator'
      when $2 in ('${finance}','${otherTeam}') then 'admin' else 'education' end$$`);
  await db.exec(readFileSync(migration,"utf8"));
  await db.exec(readFileSync("supabase/migrations/20261211001100_staff_duty_stage_help_calendar.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215065125_staff_duty_creator_flag.sql", "utf8"));
},30000);
afterAll(()=>db.close());

it("distinguishes the creator from assigned staff and keeps a personal copy independent", async () => {
  const title = "교육 이수";
  const source = await create(manager, task(title, owner, { dueOn: "2026-12-11" }));
  const copy = await create(owner, task(title, owner, { dueOn: "2026-12-15",
    structure: { section: "교육운영", workType: null, checklist: [] },
    calendar: { startOn: null, importance: "high", color: null, recurring: false } }));
  const tasks = (await list(owner)).tasks;
  expect(tasks.find(t => t.id === source.id)).toMatchObject({ assignedByMe: false, dueOn: "2026-12-11" });
  expect(tasks.find(t => t.id === copy.id)).toMatchObject({ assignedByMe: true, dueOn: "2026-12-15", visibility: "private" });
  expect((await list(colleague)).tasks.some(t => t.id === copy.id)).toBe(false);
});

it("preserves prior single-assignee requests and restricts the picker to active institution/team members", async()=>{
  expect(await create(owner,task("이전 단독 업무",owner,{coAssigneeIds:[]}),legacyRequest)).toEqual({id:legacyId});
  expect((await list(owner)).tasks.find(t=>t.id===legacyId)).toMatchObject({coAssignees:[],assignmentRole:"primary"});
  expect((await list(owner)).assignees.map(a=>a.id).sort()).toEqual([owner,colleague].sort());
  expect((await list(manager)).assignees.map(a=>a.id).sort()).toEqual([owner,colleague,manager,finance,otherTeam].sort());
  for (const [actor,rejected] of [[owner,finance],[manager,outsider],[manager,suspended]]) {
    await expect(create(actor,task("거부됨",owner,{coAssigneeIds:[colleague,rejected]}))).rejects.toMatchObject({message:"staff_duty_coassignee_unavailable"});
  }
  for(const input of [null,{},["bad"],[null]]) {
    await expect(create(owner,task("형식 오류",owner,{coAssigneeIds:input}))).rejects.toMatchObject({message:"staff_duty_invalid_coassignees"});
  }
  expect((await db.query("select id from portal_private.staff_duty_tasks where title in ('거부됨','형식 오류')")).rows).toHaveLength(0);
  await expect(create(owner,task("대리 지정",colleague,{coAssigneeIds:[owner]}))).rejects.toMatchObject({code:"42501"});
});

it("creates a duty and its participants once, with one shared ID, scoped membership, and canonical idempotency",async()=>{
  const request=randomUUID();
  const t=task("직급 협업",owner,{coAssigneeIds:[colleague,finance,owner,finance]});
  const {id}=await create(manager,t,request);
  expect(await create(manager,{...t,coAssigneeIds:[finance,colleague]},request)).toEqual({id});
  await expect(create(manager,{...t,coAssigneeIds:[colleague]},request)).rejects.toMatchObject({code:"40001"});
  for(const a of [owner,colleague,finance]){
    const matches=(await list(a)).tasks.filter(t=>t.id===id);
    expect(matches).toHaveLength(1);
    expect(matches[0].assignmentRole).toBe(a===owner?"primary":"coassignee");
    expect(matches[0].coAssignees).toEqual(expect.arrayContaining([{id:colleague,name:"열람자"},{id:finance,name:"행정 담당"}]));
  }
  expect((await list(otherTeam)).tasks.find(t=>t.id===id)).toBeUndefined();
  expect((await list(colleague)).tasks.find(t=>t.id===legacyId)).toBeUndefined();
  await expect(create(colleague,{op:"complete",id})).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,"select count(*) result from portal_private.staff_duty_coassignees",[])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,"select public.portal_staff_duty_list_v1($1,$2,'mine') result",[project,finance])).rejects.toMatchObject({code:"42501"});
});

it("projects a stage help relationship only for a party on an independently visible duty", async () => {
  const linked = await workflow(owner, projectTask(task("자료 요청을 연결한 공동 업무", owner, { coAssigneeIds: [colleague] })));
  const hidden = await workflow(owner, projectTask(task("자료 요청만 있는 비공개 업무")));
  const stepKey = workflowProcedures.general.steps[0].key;
  for (const caseId of [linked.id, hidden.id]) {
    await asActor(owner, "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
      args(owner, { op: "request", caseId, stepKey, recipientId: colleague, note: "요청 본문 합성 자료" }, randomUUID()));
  }
  const ownerRows = (await list(owner)).tasks;
  const colleagueRows = (await list(colleague)).tasks;
  const managerRows = (await asActor<Duties>(manager, "select public.portal_staff_duty_list_v1($1,$2,'institution') result",
    [project, manager])).tasks;
  expect(ownerRows.find(row => row.id === linked.id)?.sharedByStageHelp).toBe(true);
  expect(colleagueRows.find(row => row.id === linked.id)?.sharedByStageHelp).toBe(true);
  expect(colleagueRows.find(row => row.id === hidden.id)).toBeUndefined();
  expect(managerRows.find(row => row.id === linked.id)?.sharedByStageHelp).toBe(false);
  expect(JSON.stringify(colleagueRows)).not.toContain("요청 본문 합성 자료");
});

it("limits private progress, map edges and original evidence to the exact collaborative case",async()=>{
  const request=randomUUID(), command=projectTask(task("공동 업무",owner,{coAssigneeIds:[colleague,owner,colleague]}));
  const {id}=await workflow(owner,command,request);
  expect(await workflow(owner,{...command,task:{...command.task,coAssigneeIds:[colleague]}},request)).toEqual({id,revision:1});
  const secret=(await workflow(owner,projectTask(task("별도 비공개 업무")))).id;
  const step=workflowProcedures.general.steps[0].key;
  await asActor(owner,"select public.portal_staff_workflow_flow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),
    {op:"link",caseId:id,stepKey:step,dutyId:secret,childIndex:null,occurrenceOn:"2026-12-31"}]);
  const ids=[randomUUID(),randomUUID(),randomUUID()];
  for (const [index,caseId,kind] of [[0,id,"material"],[1,id,"final"],[2,secret,"material"]] as const) {
    await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,kind,step_key,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
      values($1,$2,$3,$4,$5,'자료.txt','text/plain',3,$6,$7,'담당자',now())`,[project,caseId,ids[index],kind,step,"a".repeat(64),owner]);
  }
  await db.query(`insert into storage.objects(bucket_id,name,owner_id,metadata)
    select 'hwasun-staff-workflow',object_path,uploader::text,'{"size":3,"mimetype":"text/plain"}'::jsonb
    from portal_private.staff_workflow_files where project_id=$1 and id=any($2::uuid[])`,[project,ids]);
  const visibleObjects=()=>asActor<string[]>(colleague,
    "select coalesce(jsonb_agg(name order by name),'[]') result from storage.objects where bucket_id='hwasun-staff-workflow'",[]);
  expect(await visibleObjects()).toEqual([project+"/"+id+"/"+ids[0]]);
  const ordinary=await asActor<{id:string}[]>(colleague,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,colleague,id]);
  expect(ordinary.map(f=>f.id)).toEqual([ids[0]]);
  const library=await asActor<{items:{file:{id:string}}[]}>(colleague,"select public.portal_staff_workflow_material_library_v1($1,$2) result",[project,colleague]);
  expect(library.items.map(item=>item.file.id)).toEqual([ids[0]]);
  await expect(asActor(colleague,
    "select public.portal_staff_workflow_file_prepare_v1($1,$2,$3,$4,'material',$5,'자료.txt','text/plain',3,$6) result",
    [project,colleague,id,randomUUID(),step,"a".repeat(64)])).rejects.toMatchObject({code:"42501"});
  const info=await details(colleague,id);
  expect(info).toMatchObject({case:{id,coAssignees:[{id:colleague,name:"열람자"}],assignmentRole:"coassignee"},canEdit:false,canManage:false});
  await expect(details(colleague,secret)).rejects.toMatchObject({code:"42501"});
  await expect(workflow(colleague,{op:"setExpenditure",id,expectedRevision:1,expenditure:true})).rejects.toMatchObject({code:"42501"});
  const snapshot=await asActor<{cases:(Summary & {rollupMaterialCount:number})[]; links:unknown[]}>(colleague,
    "select public.portal_staff_workflow_map_v1($1,$2) result",[project,colleague]);
  expect(snapshot.cases.find(c=>c.id===id)).toMatchObject({assignmentRole:"coassignee",rollupMaterialCount:1});
  expect(snapshot.cases.find(c=>c.id===secret)).toBeUndefined();
  expect(JSON.stringify(snapshot.links)).not.toContain(secret);
  const files=await asActor<{items:{file:{id:string}}[]}>(colleague,"select public.portal_staff_workflow_map_evidence_v1($1,$2,$3,0) result",[project,colleague,id]);
  expect(files.items.map(f=>f.file.id)).toEqual([ids[0]]);
  await db.query("update public.portal_access_accounts set status='suspended' where user_id=$1",[colleague]);
  try {
    await expect(details(colleague,id)).rejects.toMatchObject({code:"42501"});
    expect(await visibleObjects()).toEqual([]);
  }
  finally {await db.query("update public.portal_access_accounts set status='active' where user_id=$1",[colleague]);}
});

it("retains one case for template creation and later workflow attachment, and rolls back nested creation on failure",async()=>{
  const published=await asActor<{id:string;revision:number;steps:unknown[]}>(manager,
    "select public.portal_staff_workflow_procedure_save_v1($1,$2,$3) result",[project,manager,{
      domainKey:randomUUID(),section:"등록 절차",category:"general",expectedRevision:0,
      steps:[{key:"start",title:"수령 확인",requirement:"required",hint:"확인서 준비"}],
    }]);
  const entry=task("배정 양식",owner,{coAssigneeIds:[colleague]});
  const cmd={...projectTask(entry),mode:"template",basisVersion:"board-v1",steps:published.steps,
    templateId:published.id,templateRevision:published.revision};
  const request=randomUUID(), started=await workflow(owner,cmd,request);
  expect(await workflow(owner,{...cmd,task:{...entry,coAssigneeIds:[colleague,owner]}},request)).toEqual(started);
  expect((await details(colleague,started.id)).case).toMatchObject({assignmentRole:"coassignee",templateId:published.id});
  const existing=await create(owner,task("나중에 절차 추가",owner,{coAssigneeIds:[colleague]}));
  const attached=await workflow(owner,{op:"attach",dutyId:existing.id,category:"general",year:2026});
  expect(attached.id).toBe(existing.id);
  expect((await details(colleague,existing.id)).case).toMatchObject({id:existing.id,assignmentRole:"coassignee"});
  const before=await db.query("select count(*) n from portal_private.staff_duty_coassignees");
  await db.exec(`create function public.fail_coassign_test() returns trigger language plpgsql as
    $$begin raise exception 'fixture_workflow_step_failure'; end;$$;
    create trigger fail_coassign_test before insert on portal_private.staff_workflow_steps for each row execute function public.fail_coassign_test();`);
  try {
    const failed=task("롤백 확인",owner,{coAssigneeIds:[colleague]});
    await expect(workflow(owner,projectTask(failed))).rejects.toThrow("fixture_workflow_step_failure");
    expect((await db.query("select id from portal_private.staff_duty_tasks where title='롤백 확인'")).rows).toHaveLength(0);
    expect((await db.query("select count(*) n from portal_private.staff_duty_coassignees")).rows).toEqual(before.rows);
  } finally {
    await db.exec("drop trigger fail_coassign_test on portal_private.staff_workflow_steps; drop function public.fail_coassign_test();");
  }
});

it("does not expand a private source when repeating or adapting the timeline to selected collaborators",async()=>{
  const privateCase=await workflow(owner,projectTask(task("단독 자료")));
  const sharedCase=await workflow(owner,projectTask(task("공동 자료",owner,{coAssigneeIds:[colleague]})));
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='확인 완료' where project_id=$1 and id in ($2,$3)",
    [project,privateCase.id,sharedCase.id]);
  for(const mode of ["repeat","adapt"]){
    const next={...projectTask(task("다음 회차",owner,{coAssigneeIds:[colleague]})),mode,sourceCaseId:privateCase.id};
    await expect(workflow(owner,next)).rejects.toThrow("staff_workflow_source_unavailable");
    const created=await workflow(owner,{...next,sourceCaseId:sharedCase.id});
    expect((await details(colleague,created.id)).case).toMatchObject({assignmentRole:"coassignee",sourceCaseId:sharedCase.id});
  }
});

it("lets an assigned collaborator check one existing DOT with a shared, revisioned and attributed timeline history",async()=>{
  const entry={...projectTask(task("공동 진행 업무",owner,{coAssigneeIds:[colleague],visibility:"team"})),
    steps:workflowProcedures.general.steps.map((s,index)=>index!==0?s:{...s,estimatedMinutes:35,subtasks:[
      {key:"inventory",title:"물품 확인",done:false,important:true,evidenceHint:"거래 명세서"},
      {key:"review",title:"검토",done:false,important:false},
    ]})};
  const stepKey=entry.steps[0].key, {id}=await workflow(owner,entry);
  const set=(expectedRevision:number,done:boolean)=>({op:"setDotDone",id,expectedRevision,stepKey,dotKey:"inventory",done});
  const request=randomUUID();
  expect(await workflow(colleague,set(1,true),request)).toEqual({id,revision:2});
  expect(await workflow(colleague,set(1,true),request)).toEqual({id,revision:2});
  await expect(workflow(colleague,set(1,false),request)).rejects.toThrow("staff_workflow_request_conflict");
  await expect(workflow(colleague,set(1,false))).rejects.toThrow("staff_workflow_revision_conflict");
  // A manager viewing the duty and an active member with implicit team access
  // both lack this narrow action unless explicitly assigned.
  const teammate=randomUUID();
  await db.query("insert into auth.users values($1)",[teammate]);
  await db.query("insert into public.portal_access_accounts values($1,$2,'같은 팀의 열람자','staff','active',false)",[project,teammate]);
  for(const a of [manager,teammate]){
    expect((await details(a,id)).case.assignmentRole).toBe("viewer");
    await expect(workflow(a,set(2,false))).rejects.toThrow("staff_workflow_assignee_required");
  }
  for(const extra of [{title:"이름 변경"},{done:1},{dotKey:null},{stepKey:"missing"},{dotKey:"missing"}]){
    await expect(workflow(colleague,{...set(2,false),...extra})).rejects.toMatchObject({code:"22023"});
  }
  for(const a of [owner,colleague]){
    const value=await asActor<{history:{actorName:string;completedDots?:string[]}[];case:{steps:unknown[]}}>(a,
      "select public.portal_staff_workflow_get_v1($1,$2,$3) result",[project,a,id]);
    expect(value.history.at(-1)).toMatchObject({actorName:"열람자",completedDots:["inventory"],note:"점 업무 완료 · 물품 확인"});
    expect(value.case.steps[0]).toMatchObject({estimatedMinutes:35,subtasks:[
      {key:"inventory",done:true,important:true,evidenceHint:"거래 명세서"},{key:"review",done:false},
    ]});
  }
  expect(await workflow(owner,set(2,false))).toEqual({id,revision:3});
  expect(await workflow(colleague,set(3,true))).toEqual({id,revision:4});
  for (const status of ["skipped","done"]){
    await db.query("update portal_private.staff_workflow_steps set status=$1 where (project_id,case_id,step_key)=($2,$3,$4)",[status,project,id,stepKey]);
    await expect(workflow(colleague,set(4,false))).rejects.toThrow("staff_workflow_invalid_step_status");
  }
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='마침' where (project_id,id)=($1,$2)",[project,id]);
  await expect(workflow(colleague,set(4,false))).rejects.toThrow("staff_workflow_case_closed");
  expect(await workflow(colleague,set(1,true),request)).toEqual({id,revision:2});
});
