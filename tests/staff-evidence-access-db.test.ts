import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, owner, project } from "./staff-workflow-db-fixture";
import { createDotCase, dotHelperC, setupDotPlanDatabase, sourceStep } from "./staff-workflow-dot-plans-db.fixture";

const digest = "a".repeat(64);
const outsideAdmin = randomUUID();
const otherProject = randomUUID();
type Source = "duty" | "workflow";
type Access = { visibility: string; recipientIds: string[]; revision: number; canManage: boolean };
let parent: string;
let dutyFile: string;
let workflowFile: string;
let lateDuty: string;
let lateWorkflow: string;

function acl(actor: string, source: Source, id: string, action = "get", visibility: string | null = null,
  recipients: string[] = [], revision: number | null = null) {
  return asActor<Access>(actor, "select public.portal_staff_evidence_access_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
    [project, actor, source, parent, id, action, visibility, recipients, revision]);
}
function storageCount(actor: string, source: Source, id: string) {
  const bucket = source === "duty" ? "hwasun-staff-duty" : "hwasun-staff-workflow";
  return asActor<number>(actor, "select count(*)::int result from storage.objects where bucket_id=$1 and name=$2",
    [bucket, [project,parent,id].join("/")]);
}

async function deposit(source: Source, actor: string, current = true) {
  const id = randomUUID(), bucket = source === "duty" ? "hwasun-staff-duty" : "hwasun-staff-workflow";
  if (source === "duty") {
    await db.query(`insert into portal_private.staff_duty_originals(project_id,duty_id,id,uploader,filename,mime,size_bytes,sha256,committed_at)
      values ($1,$2,$3,$4,'합성.txt','text/plain',1,$5,case when $6 then clock_timestamp() else '2000-01-01'::timestamptz end)`,
      [project,parent,id,actor,digest,current]);
  } else {
    await db.query(`insert into portal_private.staff_workflow_files
      (project_id,case_id,id,step_key,dot_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,prepared_at,committed_at)
      values ($1,$2,$3,$4,'inspect','material','합성.txt','text/plain',1,$5,$6,'합성',
        case when $7 then clock_timestamp() else '2000-01-01'::timestamptz end,clock_timestamp())`,
      [project,parent,id,sourceStep,digest,actor,current]);
  }
  await db.query("insert into storage.objects values($1,$2,$3,$4)", [bucket,[project,parent,id].join("/"),actor,{size:1,mimetype:"text/plain"}]);
  return id;
}

beforeAll(async () => {
  await setupDotPlanDatabase();
  for (const name of ["20261207111900_staff_duty_original_attachments","20261207112100_staff_workflow_dot_plan_files",
    "20261207130000_staff_stage_help_targets","20261207130001_staff_stage_help_original_scope"])
    await db.exec(readFileSync("supabase/migrations/" + name + ".sql","utf8"));
  await db.query("insert into auth.users values($1)",[outsideAdmin]);
  await db.query("insert into public.portal_projects values($1)",[otherProject]);
  await db.query("insert into public.portal_memberships values($1,$2,'coordinator')",[otherProject,outsideAdmin]);
  await db.query("insert into public.portal_foundation_operators values($1,$2,true)",[otherProject,outsideAdmin]);
  parent = await createDotCase();
  dutyFile = await deposit("duty",manager);
  workflowFile = await deposit("workflow",manager);
  lateDuty = await deposit("duty",dotHelperC,false);
  lateWorkflow = await deposit("workflow",dotHelperC,false);
  await db.exec(readFileSync("supabase/migrations/20261208012029_staff_evidence_access.sql","utf8"));
}, 45000);
afterAll(() => db.close());

it.each(["duty","workflow"] as const)("keeps old and newly reserved %s originals private to the recorded holder and project administrator",async source => {
  const id = source === "duty" ? dutyFile : workflowFile;
  const old = source === "duty" ? lateDuty : lateWorkflow;
  expect(await acl(owner,source,id)).toEqual({visibility:"private",recipientIds:[],revision:0,canManage:true});
  expect(await acl(manager,source,id)).toEqual(await acl(owner,source,id));
  await expect(acl(colleague,source,id)).rejects.toMatchObject({code:"42501"});
  expect(await storageCount(colleague,source,id)).toBe(0);
  expect(await storageCount(owner,source,id)).toBe(1);
  expect(await storageCount(manager,source,id)).toBe(1);

  // A change of responsible person after an old deposit doesn't transfer the original.
  await expect(acl(owner,source,old)).rejects.toMatchObject({code:"42501"});
  expect(await acl(dotHelperC,source,old)).toMatchObject({visibility:"private"});
  expect(await storageCount(owner,source,old)).toBe(0);
  expect(await acl(owner,source,await deposit(source,manager))).toMatchObject({visibility:"private",revision:0});
});

it.each(["duty","workflow"] as const)("uses one authorized compare-and-set for %s access, including retries and removal",async source => {
  const id = await deposit(source,owner);
  // Giving the colleague access to the task cannot disclose its private evidence.
  await db.query(`insert into portal_private.staff_duty_coassignees(project_id,duty_id,user_id,display_name)
    select $1,$2,id,'협업' from unnest($3::uuid[]) id on conflict do nothing`,[project,parent,[colleague,dotHelperC]]);
  expect(await storageCount(colleague,source,id)).toBe(0);
  const shared = await acl(owner,source,id,"set","selected",[colleague],0);
  expect(shared).toEqual({visibility:"selected",recipientIds:[colleague],revision:1,canManage:true});
  expect(await acl(owner,source,id,"set","selected",[colleague],0)).toEqual(shared);
  expect(await storageCount(colleague,source,id)).toBe(1);
  expect(await storageCount(dotHelperC,source,id)).toBe(0);
  for (const action of ["get","set","people"]) {
    await expect(acl(colleague,source,id,action,"project",[],1)).rejects.toMatchObject({code:"42501"});
  }
  await expect(acl(manager,source,id,"set","project",[],0)).rejects.toMatchObject({code:"40001"});
  expect(await acl(manager,source,id,"set","project",[],1)).toMatchObject({visibility:"project",revision:2});
  expect(await storageCount(dotHelperC,source,id)).toBe(1);
  await expect(acl(outsideAdmin,source,id)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(outsideAdmin,"select public.portal_staff_evidence_access_v1($1,$2,$3,$4,$5,'get') result",
    [otherProject,outsideAdmin,source,parent,id])).rejects.toMatchObject({code:"42501"});
  expect(await storageCount(outsideAdmin,source,id)).toBe(0);
  const roster = await asActor<{id: string}[]>(manager,"select public.portal_staff_evidence_access_v1($1,$2,$3,$4,$5,'people') result",
    [project,manager,source,parent,id]);
  expect(roster.map(person => person.id)).toContain(colleague);
  expect(roster.map(person => person.id)).not.toContain(outsideAdmin);
  await db.query("update public.portal_access_accounts set status='suspended' where project_id=$1 and user_id=$2",[project,dotHelperC]);
  expect(await storageCount(dotHelperC,source,id)).toBe(0);
  await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,dotHelperC]);
  expect(await acl(owner,source,id,"set","private",[],2)).toMatchObject({visibility:"private",revision:3});
  expect(await storageCount(colleague,source,id)).toBe(0);
  await expect(acl(owner,source,id,"set","selected",[colleague],0)).rejects.toMatchObject({code:"40001"});
  await expect(acl(owner,source,id,"set","selected",[randomUUID()],3)).rejects.toMatchObject({code:"22023"});
  await expect(acl(owner,source,id,"set","private",[colleague],3)).rejects.toMatchObject({code:"22023"});
  await expect(asActor(owner,"select public.portal_staff_evidence_access_v1($1,$2,$3,$4,$5,'get') result",
    [project,manager,source,parent,id])).rejects.toMatchObject({code:"42501"});
});

it("allows only the requester or a project administrator to resolve a private exchange",async () => {
  const call = (actor: string, cmd: object) => asActor<{id: string}>(actor,
    "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,actor,randomUUID(),cmd]);
  const request = await call(manager,{op:"request",caseId:parent,stepKey:sourceStep,recipientId:colleague,note:"합성 확인"});
  await expect(call(owner,{op:"resolve",id:request.id})).rejects.toMatchObject({code:"42501"});
  await expect(call(colleague,{op:"resolve",id:request.id})).rejects.toMatchObject({code:"42501"});
  expect(await call(manager,{op:"resolve",id:request.id})).toEqual(request);
});
