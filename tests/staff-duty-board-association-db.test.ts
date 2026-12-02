import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

const link = (actor: string, id: string, key: string | null, item: string | null, revision: number, org = project) =>
  asActor<number>(actor, "select public.portal_staff_duty_board_association_set_v1($1,$2,$3,$4,$5,$6) result",
    [org,actor,id,key,item,revision]);
const command = (body: Record<string, unknown>) => asActor<{ id: string }>(owner,
  "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result", [project,owner,randomUUID(),JSON.stringify(body)]);
const duties = (actor: string) => asActor<{ tasks: { id: string; title: string; completedAt: string; revision: number;
  boardAssociationRevision?: number; boardSource?: unknown }[] }>(actor,
  "select public.portal_staff_duty_list_v1($1,$2,'mine') result", [project,actor]);
const create = (extra: Record<string, unknown> = {}) => command({
  op:"create",title:"실무자가 정한 제목",assigneeId:owner,visibility:"private",dueOn:"2026-12-15", ...extra,
});

beforeAll(async () => {
  await openStaffWorkflowDatabase();
  const base = { id:"assigned",title:"담당 분장",roleId:"lifelong-educator",domainId:null,
    origin:{kind:"manual",title:"",role:""},workType:"primary",schedule:{kind:"none",dueDate:null},scheduleVersion:1,
    checklist:[{id:"part",title:"공식 하위",workType:null,schedule:null}] };
  const plan = { version:6,year:2026,roles:["director","administration-lead","education-lead","lifelong-educator","new-staff"]
    .map(id => ({id,title:id,subtitle:""})),domains:[],progress:[],instructions:[],handoffs:[],tips:[],
    tasks:[base,{...base,id:"other",roleId:"director"},{...base,id:"common",roleId:null}] };
  await asActor(manager,"select public.portal_staff_duty_board_save_v1($1,$2,null,$3,$4) result",
    [project,manager,randomUUID(),JSON.stringify(plan)]);
},30000);
afterAll(() => db.close());

it("links and corrects a completed private execution by reference, with immutable history, access scope and retry safety", async () => {
  const {id} = await create();
  await command({op:"complete",id});
  const original = (await duties(owner)).tasks.find(row => row.id === id)!;
  expect(original.completedAt).toBeTruthy();
  await expect(link(colleague,id,"assigned","part",0)).rejects.toMatchObject({code:"42501"});
  await expect(link(owner,id,"other",null,0)).rejects.toMatchObject({code:"42501"});
  await expect(link(owner,id,"assigned","missing",0)).rejects.toMatchObject({code:"42501"});
  await expect(link(owner,id,"assigned",null,0,randomUUID())).rejects.toMatchObject({code:"42501"});
  expect(await link(owner,id,"assigned","part",0)).toBe(1);
  expect(await link(owner,id,"assigned","part",0)).toBe(1);
  expect((await duties(owner)).tasks).toContainEqual({...original,boardAssociationRevision:1,
    boardSource:{taskId:"assigned",itemId:"part",retrospective:{title:"담당 분장 › 공식 하위",domainId:null}}});
  expect((await duties(colleague)).tasks.find(row => row.id === id)).toBeUndefined();
  await expect(link(owner,id,"common",null,0)).rejects.toMatchObject({code:"40001"});
  expect(await link(manager,id,"other",null,1)).toBe(2);
  expect(await link(owner,id,null,null,2)).toBe(3);
  expect(await link(owner,id,null,null,2)).toBe(3);
  const after = (await duties(owner)).tasks.find(row => row.id === id);
  expect(after).toEqual({...original,boardAssociationRevision:3,boardSource:null});
  const history = await db.query("select revision,source->>'taskId' key from portal_private.staff_duty_board_associations where duty_id=$1 order by revision",[id]);
  expect(history.rows).toEqual([{revision:1,key:"assigned"},{revision:2,key:"other"},{revision:3,key:null}]);
});

it("retains original registration provenance and prevents direct API-role table access", async () => {
  const {id} = await create({boardSource:{taskId:"assigned",itemId:null}});
  await expect(link(owner,id,"common",null,0)).rejects.toMatchObject({code:"22023"});
  const standalone = await create();
  expect(await link(owner,standalone.id,"common",null,0)).toBe(1);
  const result = await db.query("select has_table_privilege('authenticated','portal_private.staff_duty_board_associations','SELECT,INSERT') direct, has_function_privilege('anon','public.portal_staff_duty_board_association_set_v1(uuid,uuid,uuid,text,text,integer)','EXECUTE') anonymous");
  expect(result.rows).toEqual([{direct:false,anonymous:false}]);
});
