import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";

const project = "75000000-0000-4000-8000-000000000001", otherProject = "75000000-0000-4000-8000-000000000002";
const owner = "74000000-0000-4000-8000-000000000001", staff = "74000000-0000-4000-8000-000000000002", outsider = "74000000-0000-4000-8000-000000000003", secondManager = "74000000-0000-4000-8000-000000000004", monthEnd = "74000000-0000-4000-8000-000000000005", leap = "74000000-0000-4000-8000-000000000006";
let db: PGlite;
async function as(actor: string, sql: string, params: unknown[] = []) {
  await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${actor}',false);`);
  return db.query(sql, params);
}
async function cmd(actor: string, command: unknown, id = randomUUID(), p = project) {
  const r = await as(actor, "select public.portal_leave_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as value", [p, actor, id, JSON.stringify(command)]);
  return (r.rows[0] as { value: any }).value;
}
async function read(actor: string, p = project) {
  const r = await as(actor, "select public.portal_leave_read($1::uuid,$2::uuid) as value", [p, actor]);
  return (r.rows[0] as { value: any }).value;
}
const profile = (name: string, hiredOn = "2020-01-01") => ({ type: "saveProfile", expectedRevision: 0, profile: { displayName: name, affiliation: "합성 기관", jobTitle: "합성 직원", hiredOn } });
const grant = (id: string = randomUUID(), overrides = {}) => ({ type: "grant", id, expectedRevision: 0, userId: staff, periodStart: "2026-01-01", periodEnd: "2026-12-31", totalUnits: 84, openingUsage: [], note: "합성 출근율 및 기관 근거 확인", basis: { asOf: "2026-11-01", attendance80: true, confirmedFullMonths: 10 }, ...overrides });
const application = (id: string, grantId: string | null, dates = [{ date: "2026-12-01", units: 4 }], kind = "annual") => ({ type: "saveRequest", id, expectedRevision: 0, form: { kind, reason: "합성 사유", contact: "", startTime: "09:00", endTime: "13:00", appliedOn: "2026-11-01", grantId }, allocations: dates });
const transition = (id: string, expectedRevision: number, action: string, comment = "") => ({ type: "transition", id, expectedRevision, action, comment });
let grantId: string;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;create role leave_migrate nologin nosuperuser createrole noinherit nobypassrls;
   grant create on database postgres to leave_migrate;alter schema public owner to leave_migrate;
   create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   grant usage on schema auth to authenticated;grant usage on schema auth to leave_migrate with grant option;grant references on auth.users to leave_migrate;
   set role leave_migrate;create schema portal_private;grant usage on schema public,portal_private to authenticated;
   create table public.portal_projects(id uuid primary key);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;
   create table public.portal_foundation_operators(project_id uuid,user_id uuid,can_approve boolean);alter table public.portal_foundation_operators enable row level security;
   alter default privileges in schema public,portal_private grant execute on functions to service_role;
   reset role;insert into auth.users(id) values('${owner}'),('${staff}'),('${outsider}'),('${secondManager}'),('${monthEnd}'),('${leap}');set role leave_migrate;
   insert into public.portal_projects values('${project}'),('${otherProject}');insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${project}','${staff}','developer'),('${project}','${secondManager}','reviewer'),('${otherProject}','${outsider}','coordinator'),('${project}','${monthEnd}','developer'),('${project}','${leap}','reviewer');insert into public.portal_foundation_operators values('${project}','${owner}',true);
  `);
  const files = readdirSync("supabase/migrations").filter(x => /^\d{14}_leave_service\.sql$/.test(x));
  expect(files).toHaveLength(1);
  const sql = readFileSync(`supabase/migrations/${files[0]}`, "utf8");
  await db.exec(sql);
}, 30000);
afterAll(async () => { await db?.close(); });
describe.sequential("private HR workspace SQL", () => {
 it("requires explicit server bootstrap authority and leaves blank snapshots", async () => {
  const before = await read(staff);expect(before.initialized).toBe(false);expect(before.canInitialize).toBe(false);expect(before.profiles).toEqual([]);
  await expect(cmd(staff,{ type: "initialize" })).rejects.toMatchObject({ code: "42501" });
  const first = await cmd(owner,{ type: "initialize" });expect(first.canManage).toBe(true);expect(first.managerIds).toEqual([owner]);
  await expect(cmd(outsider,{ type: "initialize" })).rejects.toMatchObject({ code: "42501" });
 });
 it("isolates personal profiles and prevents direct client access or identity spoofing", async () => {
  await cmd(staff,profile("합성 신청자"));await cmd(owner,profile("합성 담당자"));
  expect((await read(staff)).profiles.map((x:any)=>x.userId)).toEqual([staff]);expect((await read(owner)).profiles).toHaveLength(2);
  await expect(as(staff,"select * from public.portal_leave_profiles")).rejects.toMatchObject({ code:"42501" });
  await expect(as(staff,"select public.portal_leave_read($1,$2)",[project,owner])).rejects.toMatchObject({ code:"42501" });
  await expect(read(outsider)).rejects.toMatchObject({ code:"42501" });
 });
 it("requires HR-verified profile and confirmed attendance grant; audits opening corrections", async () => {
  grantId=randomUUID();await expect(cmd(owner,grant(grantId))).rejects.toMatchObject({code:"22023"});
  await cmd(owner,{type:"verifyProfile",userId:staff,expectedRevision:1});
  await cmd(owner,grant(grantId,{openingUsage:[{month:"2026-09",units:39}]}));
  await cmd(owner,grant(grantId,{expectedRevision:1,totalUnits:80,openingUsage:[{month:"2026-09",units:39}]}));
  await cmd(owner,grant(grantId,{expectedRevision:2,totalUnits:80,openingUsage:[{month:"2026-09",units:38}]}));
  await expect(cmd(owner,grant(grantId,{expectedRevision:3,totalUnits:36,openingUsage:[{month:"2026-09",units:38}]}))).rejects.toMatchObject({code:"22023"});
  await expect(cmd(owner,grant())).rejects.toMatchObject({code:"22023"});
 });
 it("validates quarter-day allocations, times, duplicate dates and idempotency", async () => {
  const id=randomUUID(), op=randomUUID();const c=application(id,grantId,[{date:"2026-12-01",units:4},{date:"2026-12-02",units:2}]);
  const a=await cmd(staff,c,op);expect(a.requests.find((x:any)=>x.id===id).units).toBe(6);
  const again=await cmd(staff,c,op);expect(again.requests.filter((x:any)=>x.id===id)).toHaveLength(1);
  await expect(cmd(staff,{...c,allocations:[{date:"2026-12-01",units:1}]},op)).rejects.toMatchObject({code:"40001"});
  await expect(cmd(staff,application(randomUUID(),grantId,[{date:"2026-12-01",units:1.5}]))).rejects.toMatchObject({code:"22023"});
  await expect(cmd(staff,application(randomUUID(),grantId,[{date:"2026-12-01",units:1},{date:"2026-12-01",units:1}]))).rejects.toMatchObject({code:"22023"});
  const broken=application(randomUUID(),grantId);broken.form.endTime="";
  await expect(cmd(staff,broken)).rejects.toMatchObject({code:"22023"});
 });
 it("rechecks balance and overlap on approval; self manager cannot approve own request", async () => {
  const id=randomUUID();await cmd(staff,application(id,grantId,[{date:"2026-12-03",units:2}]));
  await cmd(staff,transition(id,1,"submit"));await expect(cmd(staff,transition(id,2,"approve"))).rejects.toMatchObject({code:"42501"});
  await cmd(owner,transition(id,2,"approve","합성 잔여·중복 검증 승인 근거"));
  await expect(cmd(owner,grant(grantId,{expectedRevision:3,totalUnits:39,openingUsage:[{month:"2026-09",units:38}]}))).rejects.toMatchObject({code:"22023"});
  const sameTime=randomUUID();await cmd(staff,application(sameTime,grantId,[{date:"2026-12-03",units:1}]));await expect(cmd(staff,transition(sameTime,1,"submit"))).rejects.toMatchObject({code:"22023"});
  const missingTime=randomUUID();const incomplete=application(missingTime,grantId,[{date:"2026-12-20",units:2}]);incomplete.form.startTime="";incomplete.form.endTime="";await cmd(staff,incomplete);await expect(cmd(staff,transition(missingTime,1,"submit"))).rejects.toMatchObject({code:"22023"});
  await expect(cmd(staff,transition(id,2,"requestCancel"))).rejects.toMatchObject({code:"40001"});
  await cmd(staff,transition(id,3,"requestCancel"));expect((await read(staff)).requests.find((x:any)=>x.id===id).cancellationFrom).toBe("approved");
  await cmd(owner,transition(id,4,"denyCancel","합성 취소 반려 근거"));expect((await read(staff)).requests.find((x:any)=>x.id===id).status).toBe("approved");
  const conflict=randomUUID();await cmd(staff,application(conflict,grantId,[{date:"2026-12-03",units:3}]));await expect(cmd(staff,transition(conflict,1,"submit"))).rejects.toMatchObject({code:"22023"});
  await cmd(owner,{type:"setManager",userId:staff,enabled:true});
  const own=randomUUID();await cmd(owner,{type:"verifyProfile",userId:owner,expectedRevision:1});await cmd(owner,application(own,null,[{date:"2026-12-04",units:4}],"other"));await cmd(owner,transition(own,1,"submit"));await expect(cmd(owner,transition(own,2,"approve"))).rejects.toMatchObject({code:"42501"});
 });
 it("keeps used cancellation charged until confirmation and has fresh scoped receipt replay", async () => {
  const id=randomUUID();await cmd(staff,application(id,grantId,[{date:"2026-10-01",units:1}]));await cmd(staff,transition(id,1,"submit"));await cmd(owner,transition(id,2,"approve","합성 과거 기록 승인 근거"));await cmd(owner,transition(id,3,"markUsed"));
  await cmd(staff,transition(id,4,"requestCancel"));let row=(await read(staff)).requests.find((x:any)=>x.id===id);expect(row.status).toBe("cancelRequested");expect(row.cancellationFrom).toBe("used");
  await cmd(owner,transition(id,5,"confirmCancel","합성 정정 근거"));row=(await read(staff)).requests.find((x:any)=>x.id===id);expect(row.status).toBe("cancelled");expect(row.cancellationFrom).toBeNull();
  await cmd(owner,{type:"setManager",userId:staff,enabled:false});
  expect((await read(staff)).profiles.every((x:any)=>x.userId===staff)).toBe(true);
 });
 it("caps first year by confirmed completed months and supports CAS monthly increase", async () => {
  await cmd(secondManager,profile("합성 첫해 직원","2026-05-10"));await cmd(owner,{type:"verifyProfile",userId:secondManager,expectedRevision:1});const id=randomUUID();
  const c=grant(id,{userId:secondManager,periodStart:"2026-05-10",periodEnd:"2027-05-09",totalUnits:20,basis:{asOf:"2026-10-10",attendance80:true,confirmedFullMonths:5}});
  await cmd(owner,c);await expect(cmd(owner,{...c,expectedRevision:1,totalUnits:24})).rejects.toMatchObject({code:"22023"});
  await cmd(owner,{...c,expectedRevision:1,totalUnits:24,basis:{asOf:"2026-11-10",attendance80:true,confirmedFullMonths:6}});
  await expect(cmd(owner,{...c,expectedRevision:1,totalUnits:24,basis:{asOf:"2026-11-10",attendance80:true,confirmedFullMonths:6}})).rejects.toMatchObject({code:"40001"});
 });
 it("rejects overspending on the second approval after both requests were submitted", async () => {
  const a=randomUUID(),b=randomUUID();const days=(start:number)=>Array.from({length:10},(_,i)=>({date:`2026-12-${String(start+i).padStart(2,"0")}`,units:4}));
  await cmd(staff,application(a,grantId,days(7)));await cmd(staff,transition(a,1,"submit"));
  await cmd(staff,application(b,grantId,days(17)));await cmd(staff,transition(b,1,"submit"));
  const approve = (id: string) => cmd(owner, transition(id,2,"approve","합성 잔여 확인 근거"));
  await approve(a);await expect(approve(b)).rejects.toMatchObject({code:"22023",message:"annual leave balance is insufficient"});
  await cmd(staff,transition(a,3,"requestCancel"));await cmd(owner,transition(a,4,"confirmCancel","합성 취소 승인"));await approve(b);
 });
 it("matches month-end and leap-day anniversary accrual without PostgreSQL age drift",async()=>{
  await cmd(monthEnd,profile("합성 월말 직원","2025-01-31"));await cmd(owner,{type:"verifyProfile",userId:monthEnd,expectedRevision:1});
  await cmd(owner,grant(randomUUID(),{userId:monthEnd,periodStart:"2025-01-31",periodEnd:"2026-01-30",totalUnits:4,basis:{asOf:"2025-02-28",attendance80:true,confirmedFullMonths:1}}));
  await cmd(leap,profile("합성 윤일 직원","2024-02-29"));await cmd(owner,{type:"verifyProfile",userId:leap,expectedRevision:1});
  await cmd(owner,grant(randomUUID(),{userId:leap,periodStart:"2025-02-28",periodEnd:"2026-02-27",totalUnits:60,basis:{asOf:"2025-02-28",attendance80:true,confirmedFullMonths:0}}));
 });
 it("uses confirmed prior attendance months for experienced attendance below 80 percent",async()=>{
  await cmd(owner,grant(randomUUID(),{userId:leap,periodStart:"2026-02-28",periodEnd:"2027-02-27",totalUnits:48,basis:{asOf:"2026-03-01",attendance80:false,confirmedFullMonths:12},note:"합성 직전 출근연도 월별 개근12개월 대조"}));
 });
 it("revokes access immediately when project membership is removed; no anonymous execute", async () => {
  await db.exec(`reset role;set role leave_migrate;delete from public.portal_memberships where project_id='${project}' and user_id='${secondManager}';`);
  await expect(read(secondManager)).rejects.toMatchObject({code:"42501"});
  await db.exec("reset role;set role anon;");await expect(db.query("select public.portal_leave_read($1,$2)",[project,staff])).rejects.toMatchObject({code:"42501"});
 });
});
