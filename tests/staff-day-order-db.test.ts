import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asActor, colleague, db, manager, openStaffWorkflowDatabase, owner, project } from "./staff-workflow-db-fixture";

beforeAll(async () => {
  await openStaffWorkflowDatabase();
  await db.exec(readFileSync("supabase/migrations/20261228010309_staff_duty_day_orders.sql","utf8"));
},90000);
afterAll(()=>db.close());

const day="2026-12-28", other="2026-12-29";
const keys=["a","b","c"].map(n=>n.repeat(64));
function order(actor=owner, date=day, expected:number|null=null, list:string[]|null=null, who=actor) {
  return asActor<{date:string;keys:string[];revision:number}>(actor,
    "select public.portal_staff_duty_day_order_v1($1,$2,$3,$4,$5) result",[project,who,date,expected,list]);
}
it("isolates the day and actor, rejects stale views, preserves retry and reset revisions", async()=>{
  const initial=await order();
  expect(initial).toEqual({date:day,keys:[],revision:0});
  const second=await order();
  const saved=await order(owner,day,initial.revision,keys);
  expect(saved).toEqual({date:day,keys,revision:1});
  expect(await order(owner,day,0,keys)).toEqual(saved);
  await expect(order(owner,day,second.revision,[...keys].reverse())).rejects.toThrow("staff_day_order_conflict");
  expect(await order()).toEqual(saved);
  expect(await order(colleague)).toEqual(initial);
  expect(await order(manager)).toEqual(initial);
  expect(await order(owner,other)).toEqual({...initial,date:other});
  await expect(order(manager,day,1,[],owner)).rejects.toThrow("staff_duty_access_required");
  await expect(order(colleague,day,null,null,owner)).rejects.toThrow("staff_duty_access_required");
  await expect(order(owner,day,1,[keys[0],keys[0]])).rejects.toThrow("staff_day_order_invalid");
  await expect(order(owner,day,1,["이름은 저장하지 않음"])).rejects.toThrow("staff_day_order_invalid");
  await expect(asActor(owner,"select * from portal_private.staff_duty_day_orders",[])).rejects.toThrow(/permission denied/);
  expect(await order(owner,day,1,[])).toEqual({...initial,revision:2});
  await expect(order(owner,day,0,keys)).rejects.toThrow("staff_day_order_conflict");
  await db.query("update public.portal_access_accounts set status='inactive' where user_id=$1",[owner]);
  await expect(order()).rejects.toThrow("staff_duty_access_required");
  await expect(order(owner,day,2,keys)).rejects.toThrow("staff_duty_access_required");
});
