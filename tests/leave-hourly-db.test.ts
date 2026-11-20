import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseLeaveSnapshot } from "../src/leave-cloud-repository";

const project = "95000000-0000-4000-8000-000000000001";
const owner = "94000000-0000-4000-8000-000000000001", author = "94000000-0000-4000-8000-000000000002", vice = "94000000-0000-4000-8000-000000000003", director = "94000000-0000-4000-8000-000000000004", other = "94000000-0000-4000-8000-000000000005", unverified = "94000000-0000-4000-8000-000000000006";
const grantId = "96000000-0000-4000-8000-000000000001", legacyApproved = "97000000-0000-4000-8000-000000000001", legacyPending = "97000000-0000-4000-8000-000000000002";
let db: PGlite;
let unrelatedRequest:string;
const migration = (suffix:string) => { const matches=readdirSync("supabase/migrations").filter(name=>new RegExp(`^\\d{14}_${suffix}\\.sql$`).test(name));expect(matches).toHaveLength(1);return readFileSync(`supabase/migrations/${matches[0]}`,"utf8"); };
async function as(actor: string, sql: string, params: unknown[] = []) { await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${actor}',false);`);return db.query(sql,params); }
async function cmd(actor: string, command: unknown, id: string = randomUUID(), version = 2): Promise<any> { const r=await as(actor,`select public.portal_leave_command${version===2?"_v2":""}($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as value`,[project,actor,id,JSON.stringify(command)]);return (r.rows[0] as {value:unknown}).value; }
async function read(actor: string):Promise<any> {const r=await as(actor,"select public.portal_leave_read_v2($1::uuid,$2::uuid) as value",[project,actor]);const value=(r.rows[0] as {value:unknown}).value;parseLeaveSnapshot(value,{projectId:project,userId:actor});return value;}
const profile=(name:string)=>({type:"saveProfile",expectedRevision:0,profile:{displayName:name,affiliation:"합성 기관",jobTitle:"합성 직원",hiredOn:"2020-01-01"}});
const row=(date="2026-12-01",startTime="09:00",endTime="10:00")=>({date,startTime,endTime,units:(Number(endTime.slice(0,2))-Number(startTime.slice(0,2)))/2});
const request=(id:string,allocations=[row()])=>({type:"saveRequest",id,expectedRevision:0,form:{kind:"annual",reason:"합성 사유",contact:"합성 긴급 연락",startTime:"09:00",endTime:"17:00",appliedOn:"2026-11-01",grantId},allocations});
const transition=(id:string,expectedRevision:number,action:string,extra={})=>({type:"transition",id,expectedRevision,action,comment:"합성 처리 근거",...extra});
const submit=(id:string,revision=1)=>transition(id,revision,"submit",{viceApproverId:vice,directorApproverId:director});
const grant=(totalUnits=84,openingUsage:{month:string;units:number}[]=[],expectedRevision=0)=>({type:"grant",id:grantId,expectedRevision,userId:author,periodStart:"2026-01-01",periodEnd:"2026-12-31",totalUnits,openingUsage,note:"합성 출근율·과거 원장 확인",basis:{asOf:"2026-11-01",attendance80:true,confirmedFullMonths:10}});
beforeAll(async()=>{
 db=new PGlite();await db.exec(`create role anon;create role authenticated;create role service_role;create role hourly_migrate nologin nosuperuser createrole noinherit nobypassrls;
 grant create on database postgres to hourly_migrate;alter schema public owner to hourly_migrate;
 create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant usage on schema auth to hourly_migrate with grant option;grant references on auth.users to hourly_migrate;
 set role hourly_migrate;create schema portal_private;grant usage on schema public,portal_private to authenticated;
 create table public.portal_projects(id uuid primary key);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;
 create table public.portal_foundation_operators(project_id uuid,user_id uuid,can_approve boolean);alter table public.portal_foundation_operators enable row level security;
 alter default privileges in schema public,portal_private grant execute on functions to service_role;
 reset role;insert into auth.users values('${owner}'),('${author}'),('${vice}'),('${director}'),('${other}'),('${unverified}');set role hourly_migrate;insert into public.portal_projects values('${project}');insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${project}','${author}','developer'),('${project}','${vice}','reviewer'),('${project}','${director}','reviewer'),('${project}','${other}','developer'),('${project}','${unverified}','reviewer');insert into public.portal_foundation_operators values('${project}','${owner}',true);`);
 await db.exec(migration("leave_service"));
 await cmd(owner,{type:"initialize"},randomUUID(),1);
 for(const [id,name]of[[owner,"합성 인사담당"],[author,"합성 작성자"],[vice,"합성 부원장"],[director,"합성 교육원장"],[other,"합성 다른 직원"],[unverified,"합성 확인전"]]) {await cmd(id,profile(name),randomUUID(),1);if(id!==unverified)await cmd(owner,{type:"verifyProfile",userId:id,expectedRevision:1},randomUUID(),1);}
 await cmd(owner,grant(),randomUUID(),1);
 for(const [id,date,units]of[[legacyApproved,"2026-11-20",2],[legacyPending,"2026-11-23",1]] as const){const c=request(id);const old={...c,allocations:[{date,units}]};await cmd(author,old,randomUUID(),1);await cmd(author,transition(id,1,"submit"),randomUUID(),1);}
 await cmd(owner,transition(legacyApproved,2,"approve"),randomUUID(),1);
 await db.exec('reset role;set role hourly_migrate;');await db.exec(migration("leave_hourly_approvals"));await db.exec(migration("leave_sheet_range"));await db.exec(migration("leave_sheet_totals"));await db.exec(migration("leave_sheet_categories"));
},30000);
afterAll(async()=>{await db?.close();});
describe.sequential("hourly HR migration and nominated staged decisions",()=>{
 it("preserves legacy amounts and completed facts while returning only pending v1 forms for resubmission",async()=>{
  const state=await read(author),old=state.requests.find((r:any)=>r.id===legacyApproved),pending=state.requests.find((r:any)=>r.id===legacyPending);
  expect(old.units).toBe(2);expect(old.status).toBe("approved");expect(old.approval).toEqual({stage:"legacy",viceApproverId:null,directorApproverId:null,author:null,vice:null,director:null});expect(old.allocations).toEqual([{date:"2026-11-20",units:2}]);
  expect(pending.units).toBe(1);expect(pending.status).toBe("draft");expect(pending.revision).toBe(3);expect(pending.approval.stage).toBe("author");
  await db.exec('reset role;set role hourly_migrate;');const audit=await db.query("select actor_id,before_record->>'status' as before_status,after_record->>'status' as after_status from public.portal_leave_events where action='migrationReset'");expect(audit.rows).toEqual([{actor_id:null,before_status:"submitted",after_status:"draft"}]);
 });
 it("blocks stale public/private v1 writes and all direct client registry/table access",async()=>{
  await expect(cmd(owner,{type:"initialize"},randomUUID(),1)).rejects.toMatchObject({code:"22023"});await expect(as(owner,"select portal_private.leave_command($1,$2,$3,$4)",[project,owner,randomUUID(),'{"type":"initialize"}'])).rejects.toMatchObject({code:"42501"});
  await expect(as(author,"select public.portal_leave_read($1,$2)",[project,author])).rejects.toMatchObject({code:"22023"});await expect(as(author,"select portal_private.leave_read($1,$2)",[project,author])).rejects.toMatchObject({code:"42501"});
  await expect(as(author,"select * from public.portal_leave_approvers")).rejects.toMatchObject({code:"42501"});
 });
 it("changes only default emergency contact without revoking verified identity",async()=>{
  const input=profile("합성 작성자");const state=await cmd(author,{...input,expectedRevision:2,profile:{...input.profile,defaultContact:"합성 기본연락"}});const mine=state.profiles.find((p:any)=>p.userId===author);expect(mine.verified).toBe(true);expect(mine.defaultContact).toBe("합성 기본연락");expect(mine.revision).toBe(3);
 });
 it("requires HR-explicit verified stage roles and exposes names without other staff defaults",async()=>{
  await expect(cmd(author,{type:"setApprover",userId:vice,stage:"vice",enabled:true})).rejects.toMatchObject({code:"42501"});await expect(cmd(owner,{type:"setApprover",userId:unverified,stage:"vice",enabled:true})).rejects.toMatchObject({code:"22023"});
  await cmd(owner,{type:"setApprover",userId:vice,stage:"vice",enabled:true});await cmd(owner,{type:"setApprover",userId:director,stage:"director",enabled:true});
  unrelatedRequest=randomUUID();const foreign=request(unrelatedRequest);foreign.form.kind="other";foreign.form.grantId=null as any;await cmd(other,foreign);
  const own=await read(author);expect(own.canManage).toBe(false);expect(own.canReview).toBe(false);expect(own.approvers).toHaveLength(2);expect(own.profiles.map((p:any)=>p.userId)).toEqual([author]);expect(own.approvers.every((p:any)=>!('defaultContact'in p))).toBe(true);
 });
 it("validates exact whole-hour durations and repeated-date nonoverlap before saving",async()=>{
  for(const allocations of[[{...row(),units:1}],[row("2026-12-01","08:00","09:00")],[{...row(),startTime:"09:30"}],[row(),row()],Array.from({length:9},(_,i)=>row("2026-12-01",`${String(9+i).padStart(2,"0")}:00`,`${String(10+i).padStart(2,"0")}:00`))])await expect(cmd(author,request(randomUUID(),allocations))).rejects.toMatchObject({code:"22023"});
  const tooWide=request(randomUUID(),[row("2026-12-01"),row("2027-12-02")]);tooWide.form.kind="other";tooWide.form.grantId=null as any;await expect(cmd(author,tooWide)).rejects.toMatchObject({code:"22023"});
  const id=randomUUID(),state=await cmd(author,request(id,[row("2026-12-01"),row("2026-12-01","11:00","13:00")]));const saved=state.requests.find((r:any)=>r.id===id);expect(saved.units).toBe(1.5);expect(saved.allocations).toHaveLength(2);expect(saved.form.endTime).toBe("13:00");
 });
 it("preserves edited sheet categories and original ranges without changing v2 responses", async () => {
  const id = randomUUID(), base = request(id), operation = randomUUID();
  const sheetRange = { category: "half", start: "2026-11-30", end: "2026-12-02" };
  const command = { ...base, form: { ...base.form, sheetRange } };
  const saved = await cmd(author, command, operation);
  expect(saved.requests.find((r:any) => r.id === id).form.sheetRange).toBeUndefined();
  await cmd(author, command, operation);
  await expect(cmd(author, { ...command, form: { ...command.form, sheetRange: { ...sheetRange, category: "hourly" } } }, operation)).rejects.toMatchObject({ code: "40001" });
  for (const wrong of [{ ...sheetRange, category: "sick" }, { ...sheetRange, start: "2026-12-02" }, { ...sheetRange, start: "2025-01-01" }]) {
    await expect(cmd(author, { ...command, id: randomUUID(), form: { ...command.form, sheetRange: wrong } })).rejects.toMatchObject({ code: "22023" });
  }
  // Test the executor-only projection on an already scoped snapshot.
  await db.exec("reset role;set role portal_leave_executor;");
  const result = await db.query<{snapshot:any}>("select portal_private.leave_sheet_ranges($1, $2) as snapshot", [project, JSON.stringify(saved)]);
  const enriched = result.rows[0].snapshot;
  expect(parseLeaveSnapshot(enriched, { projectId: project, userId: author }).requests.find(r => r.id === id)?.form.sheetRange).toEqual(sheetRange);
 });
 it("requires three distinct nominations and enforces vice then director without manager shortcut",async()=>{
  const id=randomUUID();await cmd(author,request(id,[row("2026-12-02")]));await expect(cmd(author,transition(id,1,"submit"))).rejects.toMatchObject({code:"22023"});await expect(cmd(author,transition(id,1,"submit",{viceApproverId:author,directorApproverId:director}))).rejects.toMatchObject({code:"22023"});
  await cmd(author,submit(id));await expect(cmd(owner,transition(id,2,"approve"))).rejects.toMatchObject({code:"42501"});await expect(cmd(director,transition(id,2,"approve"))).rejects.toMatchObject({code:"42501"});
  const first=await cmd(vice,transition(id,2,"approve"));const viceRow=first.requests.find((r:any)=>r.id===id);expect(first.canManage).toBe(false);expect(first.canReview).toBe(true);expect(viceRow.status).toBe("submitted");expect(viceRow.approval.stage).toBe("director");expect(viceRow.approval.author.userId).toBe(author);expect(viceRow.approval.vice.userId).toBe(vice);expect(viceRow.approval.director).toBeNull();
  expect(first.requests.some((r:any)=>r.id===legacyApproved)).toBe(false);expect(first.requests.some((r:any)=>r.id===unrelatedRequest)).toBe(false);expect(first.profiles.map((p:any)=>p.userId).sort()).toEqual([vice,author].sort());
  await cmd(owner,{type:"setApprover",userId:director,stage:"director",enabled:false});await expect(cmd(director,transition(id,3,"approve"))).rejects.toMatchObject({code:"40001"});expect((await read(director)).requests.find((r:any)=>r.id===id)).toBeUndefined();
  await cmd(owner,{type:"setApprover",userId:director,stage:"director",enabled:true});const final=await cmd(director,transition(id,3,"approve"));const complete=final.requests.find((r:any)=>r.id===id);expect(complete.status).toBe("approved");expect(complete.units).toBe(0.5);expect(complete.approval.stage).toBe("complete");expect(complete.approval.director.userId).toBe(director);expect(complete.decidedBy).toBe(director);
 });
 it("rejects cross-request hour conflicts and conservatively blocks unknown legacy times",async()=>{
  const id=randomUUID();await cmd(author,request(id,[row("2026-12-02")]));await expect(cmd(author,submit(id))).rejects.toMatchObject({code:"22023"});
  const next=randomUUID();await cmd(author,request(next,[row("2026-12-02","10:00","11:00")]));await cmd(author,submit(next));
  const oldDate=randomUUID();await cmd(author,request(oldDate,[row("2026-11-20","14:00","15:00")]));await expect(cmd(author,submit(oldDate))).rejects.toMatchObject({code:"22023"});
 });
 it("retains one-hour quantities in grant corrections and does not turn vice approval into a reservation",async()=>{
  const changed=await cmd(owner,grant(83.5,[{month:"2026-10",units:0.5}],1));expect(changed.grants[0].totalUnits).toBe(83.5);expect(changed.grants[0].openingUsage).toEqual([{month:"2026-10",units:0.5}]);
  const id=randomUUID();await cmd(author,request(id,[row("2026-12-03","09:00","17:00")]));await cmd(author,submit(id));await cmd(vice,transition(id,2,"approve"));const state=await read(author);expect(state.requests.find((r:any)=>r.id===id).status).toBe("submitted");expect(state.requests.filter((r:any)=>r.status==="approved").reduce((sum:number,r:any)=>sum+r.units,0)).toBe(2.5);
 });
 it("counts commitments approved by a different director without disclosing those unrelated requests",async()=>{
  await cmd(owner,{type:"setApprover",userId:other,stage:"director",enabled:true});
  const large=randomUUID(),last=randomUUID();const full=Array.from({length:20},(_,i)=>row(`2026-12-${String(7+i).padStart(2,"0")}`,"09:00","17:00"));
  await cmd(author,request(large,full));await cmd(author,transition(large,1,"submit",{viceApproverId:vice,directorApproverId:other}));await cmd(vice,transition(large,2,"approve"));
  await cmd(author,request(last,[row("2026-12-29","09:00","11:00")]));await cmd(author,submit(last));await cmd(vice,transition(last,2,"approve"));
  await cmd(other,transition(large,3,"approve"));expect((await read(director)).requests.some((r:any)=>r.id===large)).toBe(false);
  await expect(cmd(director,transition(last,3,"approve"))).rejects.toMatchObject({code:"22023"});
 });
 it("clears a rejected cycle and preserves prior signatures in immutable history",async()=>{
  const id=randomUUID();await cmd(author,request(id,[row("2026-12-04")]));await cmd(author,submit(id));await cmd(vice,transition(id,2,"reject"));const state=await read(author),r=state.requests.find((r:any)=>r.id===id);expect(r.status).toBe("rejected");expect(r.approval).toEqual({stage:"author",viceApproverId:null,directorApproverId:null,author:null,vice:null,director:null});
  await db.exec('reset role;set role hourly_migrate;');const audit=await db.query("select before_record->'approval'->'author'->>'userId' as author from public.portal_leave_events where request_id=$1 and action='reject'",[id]);expect(audit.rows).toEqual([{author}]);
 });
 it("allows HR to revoke an approver whose identity profile became unverified",async()=>{
  const current=await read(director);const p=current.profiles.find((p:any)=>p.userId===director);await cmd(director,{type:"saveProfile",expectedRevision:p.revision,profile:{displayName:"합성 수정 대기 원장",affiliation:p.affiliation,jobTitle:p.jobTitle,hiredOn:p.hiredOn,defaultContact:p.defaultContact}});
  expect((await read(director)).profiles.find((p:any)=>p.userId===director).verified).toBe(false);
  await cmd(owner,{type:"setApprover",userId:director,stage:"director",enabled:false});expect((await read(director)).canReview).toBe(false);
 });
 it("cascades approver membership revocation and never enables anonymous execution",async()=>{
  await db.exec(`reset role;set role hourly_migrate;delete from public.portal_memberships where project_id='${project}' and user_id='${vice}';`);await expect(read(vice)).rejects.toMatchObject({code:"42501"});expect((await read(author)).approvers.some((ap:any)=>ap.userId===vice)).toBe(false);
  await db.exec('reset role;set role anon;');await expect(db.query('select public.portal_leave_read_v2($1,$2)',[project,author])).rejects.toMatchObject({code:"42501"});
 });
 it("stores a sick day plus annual hours together and reserves only the annual part", async () => {
  await db.exec("reset role;set role hourly_migrate;");
  await db.query("insert into public.portal_memberships values($1,$2,'reviewer')", [project,vice]);
  const state = await read(director), person = state.profiles.find((p:any) => p.userId === director);
  await cmd(owner, { type:"verifyProfile",userId:director,expectedRevision:person.revision });
  await cmd(owner, { type:"setApprover",userId:vice,stage:"vice",enabled:true });
  await cmd(owner, { type:"setApprover",userId:director,stage:"director",enabled:true });
  const ownGrant = randomUUID(), id = randomUUID();
  await cmd(owner, { ...grant(84, [{ month: "2026-10", units: 83.5 }]), id: ownGrant, userId: other });
  const sheetRange = { category: "annual", categories: ["annual", "sick"], start: "2026-12-18", end: "2026-12-21" };
  const base = request(id, [
    { ...row("2026-12-18", "09:00", "17:00"), category: "sick" } as any,
    { ...row("2026-12-21"), category: "annual" } as any,
  ]);
  const command = { ...base, form: { ...base.form, grantId: ownGrant, sheetRange } };
  await cmd(other, command);
  await expect(cmd(other, { ...command, id: randomUUID(), allocations: [
    { ...command.allocations[0], category: null }, command.allocations[1],
  ] })).rejects.toMatchObject({ code: "22023" });
  for (const invalid of [
    { ...sheetRange, categories: ["annual", "annual"] },
    { ...sheetRange, category: "sick" },
    { ...sheetRange, categories: ["annual", "family"] },
  ]) await expect(cmd(other, { ...command, id: randomUUID(), form: { ...command.form, sheetRange: invalid } })).rejects.toMatchObject({ code: "22023" });
  await cmd(other, submit(id));
  await cmd(vice, transition(id, 2, "approve"));
  const approved = await cmd(director, transition(id, 3, "approve"));
  expect(approved.requests.find((r:any) => r.id === id).units).toBe(4.5);
  await db.exec("reset role;set role portal_leave_executor;");
  const frozen = await db.query<{ sheet_projection:any }>("select sheet_projection from public.portal_leave_requests where project_id=$1 and id=$2", [project,id]);
  expect(frozen.rows[0].sheet_projection.remainingUnits).toBe(0);
  expect(frozen.rows[0].sheet_projection.months.find((m:any) => m.month === "2026-12").units).toBe(.5);
  const result = await as(other, "select public.portal_leave_read_v2($1,$2) as snapshot", [project,other]);
  const own = (result.rows[0] as { snapshot:any }).snapshot;
  await db.exec("reset role;set role portal_leave_executor;");
  const enriched = await db.query<{ snapshot:any }>("select portal_private.leave_sheet_ranges($1,$2) as snapshot", [project,JSON.stringify(own)]);
  const saved = parseLeaveSnapshot(enriched.rows[0].snapshot, { projectId:project,userId:other }).requests.find(r => r.id === id)!;
  expect(saved.form.sheetRange).toEqual(sheetRange);
  expect(saved.allocations.map(r => r.category)).toEqual(["sick","annual"]);
  await expect(cmd(owner, { ...grant(83.5, [{ month:"2026-10",units:83.5 }], 1), id:ownGrant,userId:other })).rejects.toMatchObject({ code:"22023" });
 });

});
