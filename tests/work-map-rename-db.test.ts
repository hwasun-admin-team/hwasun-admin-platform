import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createMapRenamer } from "../src/work-map-rename";
import { createSharedDutyApi, type SharedDutyCommand } from "../src/shared-staff-duty-api";
import { createStaffWorkflowApi } from "../src/staff-workflow-api";
import { projectWorkflowMap, type WorkflowMapSnapshot } from "../src/staff-workflow-map";
import { workflowProcedures } from "../src/staff-workflow-model";
import { asActor, colleague, db, manager, openWorkflowMapDatabase, owner, project } from "./staff-workflow-db-fixture";

const day = "2026-12-04";
const nextDay = "2026-12-05";
const scope = (userId: string) => ({ projectId: project, userId });

function clientFor(actor: string) {
  return { async rpc(fn: string, args: Record<string, unknown>) {
    const names = Object.keys(args);
    const fields = names.map((name, index) => name + " => $" + (index + 1));
    try {
      const data = await asActor(actor, "select public." + fn + "(" + fields.join(",") + ") result", Object.values(args));
      return { data, error: null };
    } catch (error) { return { data: null, error }; }
  } } as unknown as SupabaseClient;
}

function clients(actor: string) {
  const client = clientFor(actor);
  return { api: createStaffWorkflowApi(client, scope(actor), () => true),
    dutyApi: createSharedDutyApi(client, scope(actor), () => true) };
}

async function current(actor = owner) {
  const api = clients(actor);
  const tasks = (await api.dutyApi.list(actor === manager ? "institution" : "mine")).tasks;
  const snapshot = await asActor<WorkflowMapSnapshot>(actor, "select public.portal_staff_workflow_map_v1($1,$2) result", [project,actor]);
  const graph = projectWorkflowMap(snapshot, tasks, {start:day,end:nextDay});
  const renamer = createMapRenamer({ ...api, tasks, snapshot, scope:scope(actor), canManage: actor === manager });
  return { ...api, ...renamer, node: (id: string) => graph.nodes.find(item => item.id === id)! };
}

async function archiveFixtureCase(id: string) {
  await clients(owner).dutyApi.command({op:"complete",id},randomUUID());
  await db.query("update portal_private.staff_workflow_cases set status='closed',outcome='완료' where project_id=$1 and id=$2",[project,id]);
}

function createDuty(title: string, extra: Partial<Extract<SharedDutyCommand,{op:"create"}>> = {}) {
  return clients(owner).dutyApi.command({op:"create", title, dueOn:day, visibility:"team", assigneeId:owner, ...extra}, randomUUID());
}

beforeAll(async () => {
  await openWorkflowMapDatabase();
  await db.exec(await readFile("supabase/migrations/20261203060500_staff_duty_coassignees.sql","utf8"));
}, 45_000);
afterAll(async () => { await db.close(); });

it("renames a stage and a submitted DOT by stable key without changing evidence, estimate, requirements or completion", async () => {
  const standard = workflowProcedures.general, step = standard.steps[0];
  const {api} = clients(owner);
  const {id} = await api.command({ op:"create", year:2026, mode:"new", category:"general",
    sourceCaseId:null, basisVersion:standard.version,
    steps: standard.steps.map(s => s.key === step.key ? {...s, estimatedMinutes:35, subtasks:[
      {key:"receipt", title:"세부 확인", done:false, important:true, evidenceHint:"행사 영수증"},
      {key:"other", title:"세부 확인", done:false, important:false}]} : s),
    task:{op:"create",title:"준비",assigneeId:owner,dueOn:day,visibility:"team"} }, randomUUID());
  await api.command({op:"setDotDone", id, stepKey:step.key, dotKey:"receipt", expectedRevision:1, done:true}, randomUUID());
  const root = "duty:" + id, stage = root + "/stage:" + step.key, dot = stage + "/dot:receipt";
  const file = randomUUID();
  const {path} = await asActor<{path:string}>(owner, "select public.portal_staff_workflow_dot_file_prepare_v1($1,$2,$3,$4,'material',$5,'receipt','원본.txt','text/plain',1,$6) result",
    [project,owner,id,file,step.key,"1".repeat(64)]);
  await asActor(owner,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-staff-workflow',$1,$2,$3) returning name result",
    [path,owner,{size:1,mimetype:"text/plain"}]);
  await asActor(owner,"select public.portal_staff_workflow_file_commit_v1($1,$2,$3,$4) result",[project,owner,id,file]);
  const eventsBeforeRename = (await api.get(id)).history.filter(event => event.action === "editTimeline").length;
  const view = await current(manager);
  await view.rename(view.node(dot), "영수증 확인 완료");
  await expect(view.rename(view.node(stage), "동시 수정")).rejects.toMatchObject({reason:"revision"});
  const latest = await current(owner);
  await latest.rename(latest.node(stage), "제출 준비");
  const details = await api.get(id);
  expect(details.case.steps[0]).toMatchObject({key:step.key,title:"제출 준비",estimatedMinutes:35,requirement:step.requirement,
    subtasks:[{key:"receipt",title:"영수증 확인 완료",done:true,important:true,evidenceHint:"행사 영수증"},
      {key:"other",title:"세부 확인",done:false,important:false}]});
  expect((await current()).node(dot)).toMatchObject({title:"영수증 확인 완료",materialCount:1});
  expect(details.history.filter(e=>e.action==="editTimeline")).toHaveLength(eventsBeforeRename + 2);
  const reader = await current(colleague);
  expect(reader.canRename(reader.node(stage))).toBe(false);
  await expect(reader.rename(reader.node(dot),"변경")).rejects.toMatchObject({code:"access"});

  await archiveFixtureCase(id);
  const closed = await current(manager);
  expect(closed.canRename(closed.node(stage))).toBe(false);
  expect(closed.canRename(closed.node(dot))).toBe(false);
  await closed.rename(closed.node(root),"준비 기록 정정");
  const corrected = await api.get(id);
  expect(corrected.case).toMatchObject({status:"closed",title:"준비 기록 정정"});
  expect(corrected.case.steps).toEqual(details.case.steps);
  const history = await closed.dutyApi.detailsHistory(id);
  expect(history[0]).toMatchObject({before:{title:"준비"},after:{title:"준비 기록 정정"}});

});

it("renames the source of dated recurring cards and checklist items without touching dates, siblings or other duties", async () => {
  const {id} = await createDuty("기록", {structure:{section:"공통 업무",workType:"primary",checklist:[
    {title:"확인",workType:"primary"},{title:"확인",workType:"secondary"}]},
    calendar:{startOn:day,importance:"low",color:"#348658",recurring:true,repeat:"daily"}});
  const view = await current();
  const root = "duty:" + id, first = root + "/child:0", second = root + "/child:1";
  const original = (await view.dutyApi.list("mine")).tasks.find(t => t.id === id)!;
  await view.rename(view.node(first + "/date:" + nextDay),"신청자 확인");
  const next = await current();
  expect(next.node(first).title).toBe("신청자 확인");
  expect(next.node(first + "/date:" + day).title).toBe("신청자 확인");
  expect(next.node(second).title).toBe("확인");
  await expect(view.rename(view.node(second),"오래된 입력")).rejects.toMatchObject({reason:"revision"});
  await next.rename(next.node(root),"급식 관리");
  const updated = (await view.dutyApi.list("mine")).tasks.find(t => t.id === id)!;
  expect(updated).toMatchObject({title:"급식 관리",calendar:original.calendar, dueOn:day, assigneeId:owner,
    structure:{section:"공통 업무",workType:"primary",checklist:[{title:"신청자 확인",workType:"primary"},{title:"확인",workType:"secondary"}]}});
  const {id:standalone} = await createDuty("반복 점 업무",{visibility:"private",calendar:{startOn:day,importance:"low",color:null,recurring:true,repeat:"daily"}});
  const single = await current();
  await single.rename(single.node("duty:"+standalone+"/date:"+nextDay),"일일 점검");
  expect((await current()).node("duty:"+standalone)).toMatchObject({title:"일일 점검",kind:"dot"});
});
