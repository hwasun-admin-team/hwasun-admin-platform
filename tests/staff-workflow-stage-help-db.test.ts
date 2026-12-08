import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";
import type { StageHelpAlerts, StageHelpRequest } from "../src/staff-workflow-stage-help-api";

const dot = {key:"purchase-receipt",title:"영수증 제출",important:true,done:false};
const steps = workflowProcedures.general.steps.map((s,i)=>i===0 ? {...s,subtasks:[dot]} : s);
const step = steps[0].key;
const outsider = randomUUID(), otherProject = randomUUID();
let duty: string;

beforeAll(async () => {
  await openStaffWorkflowDatabase();
  await db.exec(readFileSync("supabase/migrations/20261202074312_staff_workflow_stage_help.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261204004319_staff_stage_help_material_history.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261208060000_staff_stage_help_alerts.sql","utf8"));
  const command = { op:"create", task:{op:"create",title:"증빙 취합",assigneeId:owner,dueOn:null,visibility:"private"},
    mode:"new",category:"general",year:2026,sourceCaseId:null,basisVersion:workflowProcedures.general.version,steps };
  duty = (await asActor<{id:string}>(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
    [project,owner,randomUUID(),command])).id;
  await db.query("insert into auth.users values ($1)",[outsider]);
  await db.query("insert into public.portal_projects values ($1)",[otherProject]);
  await db.query("insert into public.portal_access_accounts values ($1,$2,'타 기관 직원','staff','active',false)",[otherProject,outsider]);
}, 30000);
afterAll(() => db.close());

function send(actor: string, command: Record<string,unknown>, req = randomUUID()) {
  return asActor<{id:string}>(actor,"select public.portal_staff_workflow_help_command_v1($1,$2,$3,$4) result",[project,actor,req,command]);
}
function view(actor: string, caseId: string | null = null, id: string | null = null) {
  return asActor<StageHelpRequest[]>(actor,"select public.portal_staff_workflow_help_v1($1,$2,$3,$4) result",[project,actor,caseId,id]);
}
function count(actor: string) {
  return asActor<number>(actor,"select public.portal_staff_workflow_help_count_v1($1,$2) result",[project,actor]);
}
function alerts(actor: string, inProject = project, expectedActor = actor) {
  return asActor<StageHelpAlerts>(actor, "select public.portal_staff_workflow_help_alerts_v1($1,$2) result", [inProject, expectedActor]);
}
function request(note: string) {
  return {op:"request",caseId:duty,stepKey:step,recipientId:colleague,note};
}
function reserve(actor: string, help: string, file: string, key = step) {
  return asActor<{path:string}>(actor,"select public.portal_staff_workflow_help_file_prepare_v1($1,$2,$3,$4,$5,'material',$6,'거래 증빙.txt','text/plain',3,$7) result",
    [project,actor,duty,help,file,key,"1".repeat(64)]);
}
function commit(actor: string, file: string) {
  return asActor<{id:string}>(actor,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,actor,duty,file]);
}

it("delivers scoped notifications only to the designated account, preserves attributed responses and replays writes once", async () => {
  const token = randomUUID();
  const cmd = request("이 단계에서 필요한 자료입니다");
  const {id} = await send(owner,cmd,token);
  expect(await send(owner,cmd,token)).toEqual({id});
  await expect(send(owner,{...cmd,note:"다른 요청"},token)).rejects.toMatchObject({code:"40001"});
  expect((await view(colleague)).find(r=>r.id===id)).toMatchObject({caseId:duty,note:cmd.note,stepKey:step,recipientId:colleague,
    senderId:owner,state:"requested",canOpenCase:false,canAnswer:true,canResolve:false,files:[]});
  expect(await view(owner)).toEqual([]);
  expect(await count(owner)).toBe(0);
  expect(await count(colleague)).toBe(1);
  const received = await alerts(colleague);
  expect(received).toStrictEqual({
    count: 1,
    alerts: [{ id, title: "증빙 취합", stepTitle: steps[0].title, kind: "request", occurredAt: expect.any(String) }],
  });
  expect(await alerts(owner)).toStrictEqual({ count: 0, alerts: [] });
  expect(await alerts(manager)).toStrictEqual({ count: 0, alerts: [] });
  await expect(alerts(outsider)).rejects.toMatchObject({ code: "42501" });
  await expect(alerts(colleague, otherProject)).rejects.toMatchObject({ code: "42501" });
  await expect(alerts(owner, project, colleague)).rejects.toMatchObject({ code: "42501" });
  await expect(count(outsider)).rejects.toMatchObject({code:"42501"});
  expect((await view(manager,duty)).find(r=>r.id===id)).toMatchObject({canResolve:true,canOpenCase:true,canAnswer:false});
  await expect(view(colleague,duty)).rejects.toMatchObject({code:"42501"});
  await expect(view(outsider,null,id)).rejects.toMatchObject({code:"42501"});
  await expect(send(owner,{...cmd,recipientId:outsider})).rejects.toMatchObject({code:"22023"});
  await expect(send(owner,{...cmd,stepKey:"missing"})).rejects.toMatchObject({code:"22023"});
  await expect(send(manager,{op:"answer",id,note:"대신 응답"})).rejects.toMatchObject({code:"42501"});
  await expect(send(colleague,{op:"answer",id,note:""})).rejects.toMatchObject({code:"22023"});
  await expect(send(colleague,{op:"resolve",id})).rejects.toMatchObject({code:"42501"});
  const answer = {op:"answer",id,note:"자료 조사 결과"}, replyToken=randomUUID();
  await send(colleague,answer,replyToken);
  expect(await count(owner)).toBe(1);
  expect(await count(colleague)).toBe(0);
  const answered = await alerts(owner);
  expect(answered).toStrictEqual({
    count: 1,
    alerts: [{ id, title: "증빙 취합", stepTitle: steps[0].title, kind: "answer", occurredAt: expect.any(String) }],
  });
  expect(new Date(answered.alerts[0].occurredAt).getTime()).toBeGreaterThanOrEqual(new Date(received.alerts[0].occurredAt).getTime());
  expect(await alerts(colleague)).toStrictEqual({ count: 0, alerts: [] });
  expect((await view(owner)).find(r=>r.id===id)).toMatchObject({state:"answered",response:answer.note,canResolve:true,answeredAt:expect.any(String)});
  await send(owner,{op:"resolve",id});
  expect(await count(owner)).toBe(0);
  expect(await alerts(owner)).toStrictEqual({ count: 0, alerts: [] });
  expect(await send(colleague,answer,replyToken)).toEqual({id});
  expect((await view(colleague,null,id))[0]).toMatchObject({state:"resolved",resolverName:"담당자",resolvedAt:expect.any(String),canAnswer:false});
  await expect(send(colleague,answer)).rejects.toMatchObject({code:"40001"});
});

it("ranks prior exchanges for the addressed supplier and excludes other participants and future responses", async () => {
  const history = (actor: string, target: string) => asActor<Array<{ request: StageHelpRequest; reasons: string[] }>>(actor,
    "select public.portal_staff_workflow_help_history_v1($1,$2,$3) result",[project,actor,target]);
  const create = async (recipientId: string, material: string) => (await send(owner, {
    ...request("정산에 사용합니다"), dotKey: dot.key, recipientId, material,
  })).id;
  await expect(create(colleague, "a".repeat(161))).rejects.toMatchObject({code:"22023"});
  const prior = await create(colleague, "급식 서명부");
  await send(colleague,{op:"answer",id:prior,note:"원장 자료 대조 완료"});
  const secret = await create(manager, "기밀 서명부");
  await send(manager,{op:"answer",id:secret,note:"기밀 담당자 응답"});
  const pending = await create(colleague, "급식 서명부");
  const target = await create(colleague, "급식 서명부");
  await send(colleague,{op:"answer",id:pending,note:"현재 요청을 보낸 후 온 답변"});
  const suggestions = await history(colleague, target);
  expect(suggestions[0]).toMatchObject({request:{id:prior,material:"급식 서명부",response:"원장 자료 대조 완료",
    recipientId:colleague,senderId:owner,canOpenCase:false},reasons:["material","dot","case","stage","partner"]});
  expect(suggestions.map(row=>row.request.id)).not.toContain(pending);
  expect(JSON.stringify(suggestions)).not.toContain("기밀");
  for(const actor of [owner,manager,outsider]) await expect(history(actor,target)).rejects.toMatchObject({code:"42501"});
  await send(owner,{op:"resolve",id:target});
});

it("lets the designated recipient supply a real original in precisely one stage without access to other materials or stages", async () => {
  await expect(send(owner,{...request("원본 요청"),dotKey:"없는-키"})).rejects.toMatchObject({code:"22023"});
  const {id} = await send(owner,{...request("원본을 보내 주세요"),dotKey:dot.key});
  expect((await view(colleague,null,id))[0]).toMatchObject({dotTitle:dot.title,dotKey:dot.key});
  const command = {op:"editTimeline",action:"update",id:duty,expectedRevision:1,stepKey:step,title:steps[0].title,estimatedMinutes:null,subtasks:[]};
  await expect(asActor(owner,"select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",[project,owner,randomUUID(),command])).rejects.toThrow("staff_help_pending_dot");
  const file=randomUUID(), other=randomUUID();
  await expect(reserve(manager,id,file)).rejects.toMatchObject({code:"42501"});
  await expect(reserve(colleague,id,file,steps[1].key)).rejects.toMatchObject({code:"42501"});
  const {path} = await reserve(colleague,id,file);
  expect(path).toBe([project,duty,file].join("/"));
  await expect(commit(colleague,file)).rejects.toMatchObject({code:"55000"});
  const storage = "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result";
  const metadata={size:3,mimetype:"text/plain"};
  await expect(asActor(colleague,storage,[[project,duty,other].join("/"),colleague,metadata])).rejects.toMatchObject({code:"42501"});
  await asActor(colleague,storage,[path,colleague,metadata]);
  expect(await commit(colleague,file)).toMatchObject({id:file,uploaderName:"열람자",stepKey:step,dotKey:dot.key});
  expect((await view(colleague,null,id))[0].files).toMatchObject([{id:file,name:"거래 증빙.txt"}]);
  expect((await asActor<{id:string}[]>(owner,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,owner,duty])).map(f=>f.id)).toContain(file);
  await expect(asActor(colleague,"select public.portal_staff_workflow_file_list_v1($1,$2,$3) result",[project,colleague,duty])).rejects.toMatchObject({code:"42501"});
  await send(colleague,{op:"answer",id,note:""});
  const next = await send(owner, {...request("다음 원본"),dotKey:dot.key});
  const history = await asActor<Array<{request:StageHelpRequest}>>(colleague,
    "select public.portal_staff_workflow_help_history_v1($1,$2,$3) result",[project,colleague,next.id]);
  expect(history.find(entry=>entry.request.id===id)?.request.files).toMatchObject([{id:file,name:"거래 증빙.txt",caseId:duty}]);
  await send(owner,{op:"resolve",id:next.id});
  await expect(reserve(colleague,id,randomUUID())).rejects.toMatchObject({code:"40001"});
  await send(manager,{op:"resolve",id});
  expect((await reserve(colleague,id,file)).path).toBe(path);
  const prior=await send(owner,request("종결 직전 요청"));
  expect(await count(colleague)).toBe(1);
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='종결' where (project_id,id)=($1,$2)",[project,duty]);
  expect(await count(colleague)).toBe(0);
  expect((await view(colleague,null,prior.id))[0]).toMatchObject({state:"requested",canAnswer:false});
  await db.query("update public.portal_access_accounts set status='suspended' where project_id=$1 and user_id=$2",[project,colleague]);
  expect(await asActor<string[]>(colleague,"select coalesce(jsonb_agg(name),'[]') result from storage.objects where name=$1",[path])).toEqual([]);
  await expect(view(colleague,null,id)).rejects.toMatchObject({code:"42501"});
  await expect(commit(colleague,file)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(colleague,"select public.portal_staff_workflow_help_history_v1($1,$2,$3) result",
    [project,colleague,next.id])).rejects.toMatchObject({code:"42501"});
});
