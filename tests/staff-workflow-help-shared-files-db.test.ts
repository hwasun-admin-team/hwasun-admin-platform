import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

const dotKey = "invoice";
const steps = workflowProcedures.general.steps.map((step, index) => index ? step : {
  ...step, subtasks: [dotKey, "invoice-2"].map(key => ({key, title:"영수증", important:false, done:false})),
});
const stepKey = steps[0].key;
const otherUser = randomUUID();

async function newCase() {
  const command = { op: "create", task: { op: "create", title: "단계 자료 범위 검사", assigneeId: owner, dueOn: null, visibility: "private" },
    mode: "new", category: "general", year: 2026, sourceCaseId: null, basisVersion: workflowProcedures.general.version, steps };
  return (await asActor<{id: string}>(owner, "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project, owner, randomUUID(), command])).id;
}

async function original(caseId: string, step: string | null, dot: string | null = null, kind = "material", committed = true) {
  const id = randomUUID(), path = [project, caseId, id].join("/");
  await db.query(`insert into portal_private.staff_workflow_files(project_id,case_id,id,step_key,dot_key,kind,filename,mime,size_bytes,sha256,uploader,uploader_name,committed_at)
    values ($1,$2,$3,$4,$5,$6,'확인용.txt','text/plain',1,$7,$8,'담당자',case when $9 then now() end)`,
    [project, caseId, id, step, dot, kind, "a".repeat(64), owner, committed]);
  await db.query("insert into storage.objects values('hwasun-staff-workflow',$1,$2,$3)", [path, owner, {size: 1, mimetype: "text/plain"}]);
  return id;
}

function send(actor: string, command: Record<string, unknown>, token = randomUUID()) {
  return asActor<{id: string}>(actor, "select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",
    [project, actor, token, command]);
}
function request(caseId: string) {
  return {op: "request", caseId, stepKey, recipientId: colleague, note: "영수증을 확인해 주세요."};
}
type SharedRow = {id: string; dotTitle?: string; dotKey?: string};
function detail(actor: string, helpId: string) {
  return asActor<{canOpenCase: boolean; sharedFiles: SharedRow[]; files: SharedRow[]; canAnswer: boolean}>(actor,
    "select public.portal_staff_workflow_help_v1($1,$2,null,$3)->0 result", [project, actor, helpId]);
}
function readable(actor: string, caseId: string) {
  return asActor<string[]>(actor, "select coalesce(jsonb_agg(split_part(name,'/',3)),'[]') result from storage.objects where name like $1",
    [project + "/" + caseId + "/%"]);
}

let legacyRequest: string;
beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const migration of ["20261203060500_staff_duty_coassignees", "20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands", "20261204002505_staff_map_layout_projection",
    "20261204002542_staff_map_personal_presets", "20261204004319_staff_stage_help_material_history", "20261204004444_staff_workflow_move_dot",
    "20261207025746_staff_stage_help_shared_files"]) {
    await db.exec(readFileSync("supabase/migrations/" + migration + ".sql", "utf8"));
  }
  legacyRequest=(await send(owner,{...request(await newCase()),dotKey})).id;
  await db.exec(readFileSync("supabase/migrations/20261207130000_staff_stage_help_targets.sql","utf8"));
  await db.query("insert into auth.users values ($1)", [otherUser]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'다른 직원','staff','active',false)", [project, otherUser]);
}, 30000);
afterAll(() => db.close());

it("validates the full selection before recording a grant and preserves the request fingerprint", async () => {
  const caseId = await newCase(), otherCase = await newCase();
  const stage = await original(caseId, stepKey), dot = await original(caseId, stepKey, dotKey);
  const otherStage = await original(caseId, steps[1].key), other = await original(otherCase, stepKey);
  const pending = await original(caseId, stepKey, null, "material", false), final = await original(caseId, null, null, "final");
  const cmd = request(caseId);
  for (const ids of [[stage, otherStage], [stage, other], [pending], [final], [stage, stage], [7], null, {}, [""]]) {
    await expect(send(owner, {...cmd, sharedFileIds: ids})).rejects.toMatchObject({code: "22023"});
  }
  await expect(send(owner, {...cmd, dotKey, sharedFileIds: [stage]})).rejects.toMatchObject({code: "22023"});
  await expect(send(colleague, {...cmd, recipientId: otherUser, sharedFileIds: [stage]})).rejects.toMatchObject({code: "42501"});
  const legacy = await send(owner, cmd);
  expect((await detail(colleague, legacy.id)).sharedFiles).toEqual([]);
  expect(await readable(colleague, caseId)).toEqual([]);
  const token = randomUUID(), selected = {...cmd, dotKey, sharedFileIds: [dot]};
  const result = await send(owner, selected, token);
  expect(await send(owner, selected, token)).toEqual(result);
  await expect(send(owner, {...selected, sharedFileIds: []}, token)).rejects.toMatchObject({code: "40001"});
  expect(await detail(colleague, result.id)).toMatchObject({sharedFiles: [{id: dot, dotKey, dotTitle: "영수증"}]});
});

it("limits both reference metadata and direct Storage reads to named originals in the live scope", async () => {
  const caseId = await newCase();
  const stage = await original(caseId, stepKey), dot = await original(caseId, stepKey, dotKey);
  const excluded = await original(caseId, stepKey);
  const {id} = await send(owner, {...request(caseId), sharedFileIds: [stage, dot]});
  await original(caseId, stepKey); // Later submissions are not implicitly shared.
  const current = await detail(colleague, id);
  expect(current).toMatchObject({canOpenCase: false, canAnswer: true, files: []});
  expect(current.sharedFiles.map(f => f.id).sort()).toEqual([stage, dot].sort());
  expect((await readable(colleague, caseId)).sort()).toEqual([stage, dot].sort());
  expect(await readable(otherUser, caseId)).toEqual([]);
  await expect(detail(otherUser, id)).rejects.toMatchObject({code: "42501"});
  await expect(asActor(colleague, "select public.portal_staff_workflow_file_list_v1($1,$2,$3) result", [project,colleague,caseId]))
    .rejects.toMatchObject({code: "42501"});
  await expect(asActor(colleague, "select * from portal_private.staff_help_shared_originals", []))
    .rejects.toMatchObject({code: "42501"});
  // A legitimate move is represented here by the new placement of the original.
  await db.query("update portal_private.staff_workflow_files set step_key=$1 where (project_id,case_id,id)=($2,$3,$4)",
    [steps[1].key,project,caseId,dot]);
  expect((await detail(colleague, id)).sharedFiles.map(f => f.id)).toEqual([stage]);
  expect(await readable(colleague, caseId)).toEqual([stage]);
  const inbox = await asActor<Record<string,unknown>[]>(colleague, "select public.portal_staff_workflow_help_v1($1,$2) result", [project,colleague]);
  expect(inbox.find(r => r.id === id)).not.toHaveProperty("sharedFiles");
  await send(colleague, {op: "answer", id, note: "확인했습니다."});
  expect(await readable(colleague, caseId)).toEqual([stage]);
  await send(owner, {op: "resolve", id});
  expect((await detail(colleague, id)).sharedFiles).toEqual([]);
  expect(await readable(colleague, caseId)).toEqual([]);
  expect(await readable(owner, caseId)).toContain(excluded);
});

it("rechecks active membership and case status on both read paths", async () => {
  const caseId = await newCase(), file = await original(caseId, stepKey);
  const {id} = await send(owner, {...request(caseId), sharedFileIds: [file]});
  await db.query("update public.portal_access_accounts set status='suspended' where (project_id,user_id)=($1,$2)", [project,colleague]);
  await expect(detail(colleague, id)).rejects.toMatchObject({code: "42501"});
  expect(await readable(colleague, caseId)).toEqual([]);
  await db.query("update public.portal_access_accounts set status='active' where (project_id,user_id)=($1,$2)", [project,colleague]);
  expect(await readable(colleague, caseId)).toEqual([file]);
  await db.query("update portal_private.staff_workflow_cases set status='closed', outcome='완료' where (project_id,id)=($1,$2)", [project,caseId]);
  expect(await detail(colleague, id)).toMatchObject({sharedFiles: [], canAnswer: false});
  expect(await readable(colleague, caseId)).toEqual([]);
});

it("binds equally named DOTs by key, preserves the request-time position on moves and never shares siblings",async()=>{
  expect(await detail(colleague,legacyRequest)).toMatchObject({dotKey,dotTitle:"영수증",requestedDotPosition:null,requestedStepTitle:null});
  const caseId=await newCase(), target="invoice-2", other=await original(caseId,stepKey,dotKey);
  const allowed=await original(caseId,stepKey,target), whole=await original(caseId,stepKey);
  const choose={...request(caseId),dotKey:target,expectedDot:{title:"영수증",position:2},sharedFileIds:[allowed]};
  for(const wrong of [{title:"영수증",position:1},{title:"이전 이름",position:2}]) {
    await expect(send(owner,{...choose,expectedDot:wrong})).rejects.toThrow("staff_help_target_changed");
  }
  await expect(send(owner,{...choose,sharedFileIds:[other]})).rejects.toThrow("staff_help_invalid_files");
  await expect(send(owner,{...choose,sharedFileIds:[whole]})).rejects.toThrow("staff_help_invalid_files");
  await expect(send(owner,{...request(caseId),expectedDot:{title:"영수증",position:2}})).rejects.toThrow("staff_help_target_changed");
  const token=randomUUID(),{id}=await send(owner,choose,token);
  for(const actor of [owner,colleague]) {
    expect(await detail(actor,id)).toMatchObject({dotTitle:"영수증",dotKey:target,requestedDotPosition:2,
      requestedStepTitle:steps[0].title,sharedFiles:[{id:allowed,dotKey:target}]});
  }
  await expect(detail(otherUser,id)).rejects.toMatchObject({code:"42501"});
  expect(await readable(colleague,caseId)).toEqual([allowed]);
  await asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),{
    op:"editTimeline",action:"moveDot",id:caseId,stepKey,dotKey:target,toStepKey:steps[1].key,position:1,expectedRevision:1,
  }]);
  expect(await detail(colleague,id)).toMatchObject({stepKey:steps[1].key,stepTitle:steps[1].title,requestedStepTitle:steps[0].title,
    requestedDotPosition:2,sharedFiles:[{id:allowed,stepKey:steps[1].key}]});
  expect(await send(owner,choose,token)).toEqual({id});
  expect(await readable(colleague,caseId)).toEqual([allowed]);
});
