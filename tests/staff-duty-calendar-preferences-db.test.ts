import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

const roleIds = ["director", "administration-lead", "education-lead", "lifelong-educator", "new-staff"];
const task = {id: "mine", title: "원본 업무", roleId: "lifelong-educator", domainId: "work",
  origin: {kind: "manual", title: "", role: ""}, workType: "primary", scheduleVersion: 1,
  schedule: {kind: "none", dueDate: null}, checklist: [{id: "child", title: "원본 하위업무", workType: null, schedule: null}]};
const testPlan = {
  version: 6, year: 2027, roles: roleIds.map(id => ({id, title: id, subtitle: ""})),
  domains: [{id: "work", title: "운영", menuKey: "operations"}, {id: "reports", title: "보고", menuKey: "documents"}],
  tasks: [task, {...task, roleId: "director", id: "director-work"}, {...task, roleId: null, id: "common"}],
  progress: [], instructions: [], handoffs: [], tips: [],
};
const revision = randomUUID();

function read(actor: string, org = project, expectedActor = actor) {
  return asActor(actor, "select public.portal_staff_duty_defaults_get_v1($1,$2) result", [org,expectedActor]);
}
function set(actor: string, taskId: string, itemId: string | null, values: Record<string, unknown>, expected?: Record<string, unknown>) {
  return asActor(actor,"select public.portal_staff_duty_defaults_set_v1($1,$2,$3,$4,$5,$6) result",
    [project,actor,taskId,itemId,JSON.stringify(values),expected ? JSON.stringify(expected) : null]);
}
function readMemos(actor: string, org = project, expectedActor = actor) {
  return asActor(actor,"select public.portal_staff_duty_memo_read_v1($1,$2) result",[org,expectedActor]);
}
function setMemo(actor: string, day: string, text: string | null, previous: string | null) {
  return asActor(actor,"select public.portal_staff_duty_memo_set_v1($1,$2,$3,$4,$5) result",[project,actor,day,text,previous]);
}

beforeAll(async () => {
  await openStaffWorkflowDatabase();
  await db.exec(readFileSync("supabase/migrations/20261215105941_staff_calendar_sticky_notes.sql", "utf8"));
  await asActor(manager, "select public.portal_staff_duty_board_save_v1($1,$2,null,$3,$4) result",
    [project,manager,revision,JSON.stringify(testPlan)]);
}, 30000);
afterAll(() => db.close());

it("resolves verified board-role aliases and saves personal defaults without replacing the institutional board", async () => {
  expect(await read(owner)).toEqual({role: "education", boardRoleId: "lifelong-educator", overrides: []});
  expect(await read(manager)).toEqual({role: "operator", boardRoleId: "director", overrides: []});
  const alias = await db.query(`select portal_private.staff_duty_board_role(
    '{"roles":[{"id":"administration"},{"id":"education"},{"id":"educator"},{"id":"new-role"}]}'::jsonb, role
  ) result from unnest(array['deputy','education-lead','education','staff','admin']) v(role)`);
  expect(alias.rows).toEqual(["administration","education","educator","new-role",null].map(result => ({result})));

  expect(await set(owner,"mine","child",{title: "원본 하위업무", domainLabel: "운영", workType: "primary", recurring: false},{}))
    .toEqual({role: "education", boardRoleId: "lifelong-educator", overrides: []});
  const values = {title: "현장 점검", domainId: "reports", domainLabel: "실무 보고", workType: "secondary", recurring: true};
  const own = {actorId: owner, taskId: "mine", itemId: "child", own: true, ...values};
  const saved = await set(owner,"mine","child",values,{});
  expect(saved).toEqual({role: "education", boardRoleId: "lifelong-educator", overrides: [own]});
  expect(await read(owner)).toEqual(saved);
  expect(await read(colleague)).toMatchObject({overrides: []});
  expect(await read(manager)).toMatchObject({overrides: [{...own, own: false}]});
  expect(await set(owner,"mine","child",values,{})).toEqual(saved);
  await expect(set(owner,"mine","child",{title:"충돌하는 제목"},{})).rejects.toMatchObject({code: "40001"});
  await expect(set(owner,"director-work",null,{title:"권한 없음"})).rejects.toMatchObject({code: "42501"});
  await expect(set(owner,"mine","missing",{title:"없는 항목"})).rejects.toMatchObject({code: "42501"});
  await expect(set(owner,"mine",null,{domainId:"unknown"})).rejects.toMatchObject({code: "22023"});
  await expect(set(owner,"mine",null,{protected:"x"})).rejects.toMatchObject({code: "22023"});
  await expect(read(owner,randomUUID())).rejects.toMatchObject({code: "42501"});
  await expect(read(owner,project,manager)).rejects.toMatchObject({code: "42501"});
  expect(await set(owner,"common",null,{domainId:null},{})).toMatchObject({overrides: expect.arrayContaining([
    {actorId: owner, taskId: "common", itemId: null, own: true, domainId: null},own,
  ])});
  expect(await set(owner,"mine","child",{},values)).toMatchObject({overrides: [expect.objectContaining({taskId:"common"})]});
  const board = await asActor(owner,"select public.portal_staff_duty_board_get_v1($1,$2) result",[project,owner]);
  expect(board).toMatchObject({board: {revision, plan:testPlan}});
});

it("stores a private memo per date with retry-safe stale-save detection, even from an administrator", async () => {
  const day = "2026-12-03";
  const memo = "검수 사진 확인\n오후 회신";
  expect(await setMemo(owner,day,memo,null)).toEqual({date:day,text:memo});
  expect(await readMemos(owner)).toEqual({stickers:[],memos:[{date:day,text:memo}]});
  expect(await readMemos(colleague)).toEqual({stickers:[],memos:[]});
  expect(await readMemos(manager)).toEqual({stickers:[],memos:[]});
  await expect(readMemos(manager,project,owner)).rejects.toMatchObject({code:"42501"});
  await expect(readMemos(owner,randomUUID())).rejects.toMatchObject({code:"42501"});
  expect(await setMemo(owner,day,memo,null)).toEqual({date:day,text:memo});
  await expect(setMemo(owner,day,"오래된 수정",null)).rejects.toMatchObject({code:"40001"});
  await expect(setMemo(owner,day,"\n \t",memo)).rejects.toMatchObject({code:"22023"});
  await expect(setMemo(owner,day,"가".repeat(1001),memo)).rejects.toMatchObject({code:"22023"});
  expect(await setMemo(colleague,day,"다른 직원 메모",null)).toEqual({date:day,text:"다른 직원 메모"});
  expect(await setMemo(owner,day,null,memo)).toEqual({date:day,text:null});
  expect(await readMemos(owner)).toEqual({stickers:[],memos:[]});
  expect(await readMemos(colleague)).toEqual({stickers:[],memos:[{date:day,text:"다른 직원 메모"}]});
});

it("classifies quick-created calendar work under a published board domain without accepting arbitrary labels", async () => {
  const send = (actor: string, command: object) => asActor<{id: string; revision: number}>(actor,
    "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
    [project,actor,randomUUID(),JSON.stringify(command)]);
  const {id} = await send(owner,{op:"create", title:"새 반복 업무", dueOn:null, visibility:"private", assigneeId:owner,
    structure:{section:"미지정",workType:null,checklist:[{title:"자료 확인",workType:null}]}});
  const edit = {op:"editDetails",id,childIndex:null,expectedRevision:1,section:"보고"};
  await expect(send(colleague,edit)).rejects.toMatchObject({code:"42501"});
  await expect(send(owner,{...edit,section:"없는 업무 영역"})).rejects.toThrow("staff_duty_section_unavailable");
  expect(await send(owner,edit)).toEqual({id,revision:2});
  expect(await send(owner,{...edit,childIndex:0,expectedRevision:2,section:"운영"})).toEqual({id,revision:3});
  expect(await send(owner,{...edit,expectedRevision:3,section:"미지정"})).toEqual({id,revision:4});
});

it("exposes only authenticated RPCs and never exposes direct table privileges", async () => {
  for (const role of ["anon","authenticated","service_role"]) {
    const result = await db.query(`select
      has_table_privilege($1,'portal_private.staff_duty_board_defaults','SELECT,INSERT,UPDATE,DELETE') defaults_table,
      has_table_privilege($1,'portal_private.staff_duty_day_memos','SELECT,INSERT,UPDATE,DELETE') memo_table,
      has_function_privilege($1,'public.portal_staff_duty_defaults_get_v1(uuid,uuid)','EXECUTE') defaults_read,
      has_function_privilege($1,'public.portal_staff_duty_defaults_set_v1(uuid,uuid,text,text,jsonb,jsonb)','EXECUTE') defaults_write,
      has_function_privilege($1,'public.portal_staff_duty_memo_read_v1(uuid,uuid)','EXECUTE') memo_read,
      has_function_privilege($1,'public.portal_staff_duty_memo_set_v1(uuid,uuid,date,text,text)','EXECUTE') memo_write`, [role]);
    const authenticated = role === "authenticated";
    expect(result.rows).toEqual([{defaults_table:false,memo_table:false,defaults_read:authenticated,
      defaults_write:authenticated,memo_read:authenticated,memo_write:authenticated}]);
  }
});

it("keeps multiple stickers per day private, stable across edits and safe on retries", async () => {
  const id = randomUUID(), second = randomUUID();
  function save(key: string, text: string | null, revision: number, actor = owner, expected = actor) {
    return asActor<{createdAt: string; revision: number}>(actor,
      "select public.portal_staff_duty_sticker_set_v1($1,$2,$3,$4,$5,$6) result",
      [project,expected,key,text,"green",revision]);
  }
  const first = await save(id,"first",0);
  expect(await save(id,"first",0)).toEqual(first);
  await save(second,"second",0);
  expect(await readMemos(owner)).toMatchObject({stickers: expect.arrayContaining([first,expect.objectContaining({id:second})])});
  expect(await readMemos(manager)).toMatchObject({stickers:[]});
  await expect(save(id,"other",1,manager,owner)).rejects.toMatchObject({code:"42501"});
  await expect(save(id,"other",1,colleague)).rejects.toMatchObject({code:"40001"});
  expect(await save(id,"edited",1)).toMatchObject({createdAt:first.createdAt,revision:2});
  await expect(save(id,null,1)).rejects.toMatchObject({code:"40001"});
  await expect(save(id," ",2)).rejects.toMatchObject({code:"22023"});
  await save(id,null,2);
  expect(await readMemos(owner)).toMatchObject({stickers:[{id:second}]});
  await save(second,null,1);
  const content = {blocks:[["ul",["li",["b","준비"]]]],images:["data:image/jpeg;base64,YWJj"]};
  const write = (body: string, data: unknown, rev: number) => asActor(owner,
    "select public.portal_staff_duty_sticker_set_v1($1,$2,$3,$4,$5,$6,$7) result",
    [project,owner,id,body,"pink",rev,JSON.stringify(data)]);
  await write("준비", content, 0);
  expect(await readMemos(owner)).toMatchObject({stickers:[{content}]});
  await expect(write("준비", {...content,images:[]}, 0)).rejects.toMatchObject({code:"40001"});
  await expect(write("", {...content,images:["https://invalid.example"]}, 1)).rejects.toMatchObject({code:"22023"});
  await expect(write("", {...content,images:Array(5).fill(content.images[0])}, 1)).rejects.toMatchObject({code:"22023"});
  await write("", {...content,blocks:[]}, 1);
  expect(await readMemos(owner)).toMatchObject({stickers:[{text:"",content:{images:content.images}}]});
  await save(id,null,2);
});
