import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { dutyBoardPlan } from "../src/staff-duty-board-api";
import { createInitialDutyPlan } from "../src/staff-duty-seed";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(openStaffWorkflowDatabase, 30000);
afterAll(() => db.close());

it("accepts the planner's canonical first-publication shape", async () => {
  const canonical = dutyBoardPlan(createInitialDutyPlan());
  const result = await db.query<{ valid: boolean }>(
    "select portal_private.staff_duty_board_valid($1::jsonb) valid", [JSON.stringify(canonical)]);
  expect(result.rows).toEqual([{valid:true}]);
});

function example() {
  return {
    version: 6, year: 2026, roles: Array.from({ length: 5 }, (_, n) => ({ id: "r" + n, title: "직책 " + n, subtitle: "" })),
    domains: [{ id: "work", title: "운영", menuKey: "operations" }],
    tasks: [{ id: "t1", title: "공유할 업무", roleId: "r1", domainId: "work",
      origin: { kind: "manual", title: "", role: "" }, workType: "primary", scheduleVersion: 2,
      schedule: { kind: "daily", startDate: "2026-12-01", endDate: null, weekdaysOnly: true },
      extraDates: ["2027-01-01"], checklist: [{ id: "row", title: "검토", workType: null, schedule: null }] }],
    progress: [], instructions: [], handoffs: [], tips: [],
  };
}
type BoardResponse = { board: null | { revision: string; plan: ReturnType<typeof example>; updatedAt: string } };
function load(actor: string, org = project, expectedActor = actor) {
  return asActor<BoardResponse>(actor, "select public.portal_staff_duty_board_get_v1($1,$2) result", [org,expectedActor]);
}
function save(actor: string, previous: string | null, next: string, plan: unknown) {
  return asActor<BoardResponse>(actor, "select public.portal_staff_duty_board_save_v1($1,$2,$3,$4,$5) result", [project,actor,previous,next,JSON.stringify(plan)]);
}

it("reads the same institution board from separate accounts and performs exact idempotent revision checks", async () => {
  const a = randomUUID(), b = randomUUID(), plan = example();
  expect(await load(manager)).toEqual({board:null});
  const saved = await save(manager,null,a,plan);
  expect(saved.board).toMatchObject({revision:a,plan});
  expect(saved.board?.updatedAt).toEqual(expect.any(String));
  expect(await load(owner)).toEqual(saved);
  expect(await load(colleague)).toEqual(saved);
  expect(await save(manager,null,a,plan)).toEqual(saved);
  const changed = { ...plan, year: 2027 };
  await expect(save(manager,null,a,changed)).rejects.toMatchObject({code:"40001"});
  await expect(save(manager,null,b,changed)).rejects.toMatchObject({code:"40001"});
  const newest = await save(manager,a,b,changed);
  expect(await save(manager,a,b,changed)).toEqual(newest);
  await expect(save(manager,null,a,plan)).rejects.toMatchObject({code:"40001"});
  await expect(save(manager,b,a,plan)).rejects.toMatchObject({code:"40001"});
  expect(await load(colleague)).toEqual(newest);
  expect((await db.query("select count(*)::int n from portal_private.staff_duty_board_revisions")).rows).toEqual([{n:2}]);
});

it("requires a verified staff session in the project and manager rights for writes", async () => {
  const previous = (await load(owner)).board?.revision ?? null;
  await expect(save(owner,previous,randomUUID(),example())).rejects.toMatchObject({code:"42501"});
  await expect(load(owner,project,manager)).rejects.toMatchObject({code:"42501"});
  await expect(load(owner,randomUUID())).rejects.toMatchObject({code:"42501"});
  await expect(load(randomUUID())).rejects.toMatchObject({code:"42501"});
  for (const role of ["anon","authenticated","service_role"]) {
    const rights = await db.query< { table_read: boolean; table_write: boolean; rpc_read: boolean; rpc_save: boolean } >(
      `select has_table_privilege($1, 'portal_private.staff_duty_boards','SELECT') table_read,
        has_table_privilege($1,'portal_private.staff_duty_boards','INSERT,UPDATE,DELETE') table_write,
        has_function_privilege($1,'public.portal_staff_duty_board_get_v1(uuid,uuid)','EXECUTE') rpc_read,
        has_function_privilege($1,'public.portal_staff_duty_board_save_v1(uuid,uuid,uuid,uuid,jsonb)','EXECUTE') rpc_save`,[role]);
    expect(rights.rows[0]).toEqual({table_read:false,table_write:false,rpc_read:role==="authenticated",rpc_save:role==="authenticated"});
  }
});

it("rejects private history, unknown references, invalid dates, duplicate IDs and unexpected nested payloads atomically", async () => {
  const saved = await load(manager), rev = saved.board?.revision ?? null;
  const p = example(), t = p.tasks[0], c = t.checklist[0];
  const invalid: unknown[] = [
    {...p,version:5}, {...p,year:2300}, {...p,roles:p.roles.slice(1)}, {...p,roles:p.roles.map(() => p.roles[0])},
    {...p,instructions:[{}]}, {...p,tips:[{}]}, {...p,handoffs:[{}]}, {...p,progress:[{}]}, {...p,extra:"hidden"},
    {...p,tasks:[{...t,roleId:"missing"}]}, {...p,tasks:[{...t,domainId:"missing"}]}, {...p,tasks:[t,t]},
    {...p,tasks:[{...t,checklist:[c,c]}]}, {...p,tasks:[{...t,origin:{...t.origin,extra:"hidden"}}]},
    {...p,tasks:[{...t,extraDates:["2026-02-30"]}]}, {...p,tasks:[{...t,schedule:{kind:"weekly",weekdays:[0],startDate:"2026-12-01",endDate:null}}]},
    {...p,tasks:[{...t,checklist:[{...c,schedule:{kind:"none",dueDate:null}}]}]},
    {...p,domains:[{...p.domains[0],menuKey:"auth"}]}, {...p,tasks:[{...t,title:"x".repeat(1001)}]},
  ];
  for (const bad of invalid) await expect(save(manager,rev,randomUUID(),bad)).rejects.toMatchObject({code:"22023"});
  expect(await load(manager)).toEqual(saved);
  const allowed = {...p, tasks:[{...t,roleId:null,domainId:null,checklist:[{...c,schedule:{kind:"dates",dates:["2026-12-03"]}}]}]};
  expect((await save(manager,rev,randomUUID(),allowed)).board?.plan).toEqual(allowed);
});
