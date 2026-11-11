import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { PeopleData, PeopleSnapshot, PeopleReceipt } from "../src/people-types";
import type { OpsSnapshot, OpsEntityMap, OpsReceipt } from "../src/operations-types";
let db:PGlite;
const project="71000000-0000-4000-8000-000000000001",other="71000000-0000-4000-8000-000000000002";
const owner="72000000-0000-4000-8000-000000000001",writer="72000000-0000-4000-8000-000000000002",teacher="72000000-0000-4000-8000-000000000003",outsider="72000000-0000-4000-8000-000000000004";
async function actor<T>(user:string,sql:string,args:unknown[]=[]){await db.exec("set role authenticated");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);try{return await db.query<T>(sql,args);}finally{await db.exec("reset role");}}
async function command(value:unknown,user=writer,id:string=randomUUID(),pid=project,expected=user):Promise<PeopleReceipt>{return(await actor<{result:PeopleReceipt}>(user,"select public.portal_people_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result",[pid,expected,id,JSON.stringify(value)])).rows[0].result;}
async function read(user=writer,pid=project,expected=user):Promise<PeopleSnapshot>{return(await actor<{result:PeopleSnapshot}>(user,"select public.portal_people_read($1::uuid,$2::uuid) result",[pid,expected])).rows[0].result;}
async function ops(value:unknown,id:string=randomUUID()):Promise<OpsReceipt>{return(await actor<{result:OpsReceipt}>(writer,"select public.portal_operations_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result",[project,writer,id,JSON.stringify(value)])).rows[0].result;}
async function opsRead():Promise<OpsSnapshot>{return(await actor<{result:OpsSnapshot}>(writer,"select public.portal_operations_read($1::uuid,$2::uuid) result",[project,writer])).rows[0].result;}
const person=(overrides:Partial<PeopleData>={}):PeopleData=>({name:"Synthetic person",phone:"",email:"",gender:"",birthDate:"",address:"",status:"active",guardianName:"",guardianPhone:"",guardianRelationship:"",specialty:"",qualifications:"",engagementType:"unspecified",startDate:"",endDate:"",notes:"",extraValues:{},...overrides});
const program=(overrides:Partial<OpsEntityMap["program"]>={}):OpsEntityMap["program"]=>({sourceId:null,title:"Synthetic program",category:"",academicYear:2026,semester:2,weekday:1,startTime:"10:00",endTime:"11:00",room:"",active:true,scheduleMode:"weekly",sessionDates:[],capacity:null,instructorName:"",notes:"",...overrides});
async function savePerson(data=person(),kind:"instructor"|"learner"="instructor",id:string=randomUUID(),expectedRevision=0,expectedBaseRevision:number|null=kind==="learner"?0:null){await command({type:"savePerson",id,kind,expectedRevision,expectedBaseRevision,data});return id;}
async function saveProgram(data=program(),id:string=randomUUID(),expectedRevision=0){await ops({type:"save",entity:"program",id,expectedRevision,data});return id;}
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;alter role authenticated set statement_timeout='8s';
 create role ops_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
 grant create on database postgres to ops_fixture_migrator;alter schema public owner to ops_fixture_migrator;
 create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant usage on schema auth to ops_fixture_migrator with grant option;
 grant references on auth.users to ops_fixture_migrator;
 create schema storage authorization ops_fixture_migrator;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
 alter table storage.buckets owner to ops_fixture_migrator;alter table storage.objects owner to ops_fixture_migrator;
 alter table storage.objects enable row level security;
 grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;
 set createrole_self_grant='';set role ops_fixture_migrator;
 create schema portal_private;grant usage on schema public,portal_private to authenticated;
 create table public.portal_projects(id uuid primary key,name text);
 create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
 alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;
 create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
 alter default privileges in schema public,portal_private grant execute on functions to service_role;`);
 const base=readdirSync("supabase/migrations").filter(n=>/^\d{14}_protected_foundation_library.sql$/.test(n));expect(base).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+base[0],"utf8"));
 const canonical=readdirSync("supabase/migrations").filter(n=>/^\d{14}_operations_ledger.sql$/.test(n));
 const draft=canonical.length===0&&process.env.OPS_LEDGER_DRAFT_TEST==="1"&&!process.env.CI&&!process.env.GITHUB_ACTIONS;
 expect(canonical.length===1||draft,"Canonical operations migration required unless explicit local OPS_LEDGER_DRAFT_TEST=1").toBe(true);
 await db.exec(readFileSync(draft?"supabase/operations_ledger.draft.sql":"supabase/migrations/"+canonical[0],"utf8"));
 const people=readdirSync("supabase/migrations").filter(n=>/^\d{14}_people_directory.sql$/.test(n));
 const peopleDraft=people.length===0&&process.env.PEOPLE_DIRECTORY_DRAFT_TEST==="1"&&!process.env.CI&&!process.env.GITHUB_ACTIONS;
 expect(people.length===1||peopleDraft,"Canonical people migration required unless explicit local PEOPLE_DIRECTORY_DRAFT_TEST=1").toBe(true);
 await db.exec(readFileSync(peopleDraft?"supabase/people_directory.draft.sql":"supabase/migrations/"+people[0],"utf8"));
 const timeout=readdirSync("supabase/migrations").filter(n=>/^\d{14}_people_api_timeout.sql$/.test(n));
 const timeoutDraft=timeout.length===0&&process.env.PEOPLE_API_TIMEOUT_DRAFT_TEST==="1"&&!process.env.CI&&!process.env.GITHUB_ACTIONS;
 expect(timeout.length===1||timeoutDraft,"Canonical people timeout migration required unless explicit local PEOPLE_API_TIMEOUT_DRAFT_TEST=1").toBe(true);
 const functionQuery=`select n.nspname schema,p.proname name,pg_get_function_identity_arguments(p.oid) args,p.proowner::regrole::text owner,p.proacl::text acl,p.proconfig config,p.prosrc body,p.prosecdef definer,p.provolatile volatility from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,7)='people_') or (n.nspname='public' and p.proname in ('portal_people_read','portal_people_command','portal_operations_read','portal_operations_command')) order by n.nspname,p.proname,args`;
 const roleQuery=`select rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls,rolconfig from pg_roles where rolname in ('anon','authenticated','service_role','portal_foundation_executor','ops_fixture_migrator') order by rolname`;
 const membershipQuery=`select roleid::regrole::text role,member::regrole::text member,grantor::regrole::text grantor,admin_option,inherit_option,set_option from pg_auth_members where roleid='portal_foundation_executor'::regrole order by member,grantor`;
 const functionsBefore=(await db.query<{schema:string;name:string;args:string;owner:string;acl:string;config:string[]}>(functionQuery)).rows;
 const rolesBefore=(await db.query(roleQuery)).rows,membershipBefore=(await db.query(membershipQuery)).rows;
 await db.exec(readFileSync(timeoutDraft?"supabase/people_api_timeout.draft.sql":"supabase/migrations/"+timeout[0],"utf8"));
 const functionsAfter=(await db.query<{schema:string;name:string;args:string;owner:string;acl:string;config:string[]}>(functionQuery)).rows;
 expect(functionsAfter.map(f=>f.schema==="public"&&f.name==="portal_people_command"?{...f,config:f.config.filter(v=>v!=="statement_timeout=55s")}:f)).toEqual(functionsBefore);
 expect(functionsAfter.find(f=>f.schema==="public"&&f.name==="portal_people_command")?.config).toContain("statement_timeout=55s");
 expect((await db.query(roleQuery)).rows).toEqual(rolesBefore);expect((await db.query(membershipQuery)).rows).toEqual(membershipBefore);
 await db.exec("reset role");
 await db.exec(`insert into auth.users(id) values('${owner}'),('${writer}'),('${teacher}'),('${outsider}');
 insert into public.portal_projects values('${project}','Synthetic one'),('${other}','Synthetic two');
 insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${project}','${writer}','developer'),('${project}','${teacher}','reviewer'),('${other}','${owner}','coordinator');
 insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${project}','${writer}',false,'${owner}'),('${other}','${owner}',true,'${owner}');`);
},30000);
beforeEach(async()=>{await db.exec("delete from public.portal_people_audit;delete from public.portal_people_imports;delete from public.portal_people_requests;delete from public.portal_people_assignments;delete from public.portal_people_records;delete from public.portal_people_fields;delete from public.portal_operations_audit;delete from public.portal_operations_requests;delete from public.portal_operations_records;");});
afterAll(async()=>{await db?.close();});

it("keeps v20 Ops shape and enforces operator-only directory access",async()=>{
 const old=await opsRead();expect(Object.keys(old).sort()).toEqual(["contractVersion","enrollments","items","learners","movements","programs","projectId","purchases","role"].sort());
 await expect(read(teacher)).rejects.toMatchObject({code:"42501"});await expect(read(outsider)).rejects.toMatchObject({code:"42501"});await expect(read(writer,project,owner)).rejects.toMatchObject({code:"42501"});await expect(read(writer,other)).rejects.toMatchObject({code:"42501"});
 await expect(actor(writer,"select * from public.portal_people_records")).rejects.toMatchObject({code:"42501"});
 await expect(actor(writer,"select portal_private.people_empty()")).rejects.toMatchObject({code:"42501"});
 const acl=(await db.query<{bypass:boolean;anon:boolean;service:boolean;direct:boolean}>("select (select rolbypassrls from pg_roles where rolname='portal_foundation_executor') bypass,has_function_privilege('anon','public.portal_people_read(uuid,uuid)','execute') anon,has_function_privilege('service_role','public.portal_people_read(uuid,uuid)','execute') service,has_table_privilege('authenticated','public.portal_people_records','select') direct")).rows[0];expect(acl).toEqual({bypass:false,anon:false,service:false,direct:false});
});

it("merges legacy learners, preserves institution IDs, and rolls back both revisions on conflict",async()=>{
 const id=randomUUID();await ops({type:"save",entity:"learner",id,expectedRevision:0,data:{institutionNumber:"",name:"Legacy synthetic",phone:"legacy",guardianName:"",guardianPhone:"",status:"active",notes:""}});
 const virtual=(await read()).people[0];expect(virtual).toMatchObject({id,kind:"learner",revision:0,baseRevision:1,source:null});expect(virtual.institutionNumber).toMatch(/^HSL-/);
 await expect(savePerson(person(),"instructor",id)).rejects.toMatchObject({code:"23514"});
 await savePerson(person({name:"Updated synthetic",email:"synthetic@example.invalid"}),"learner",id,0,1);
 const saved=(await read()).people[0];expect(saved).toMatchObject({revision:1,baseRevision:2,institutionNumber:virtual.institutionNumber,data:{name:"Updated synthetic",email:"synthetic@example.invalid"}});
 const base=(await opsRead()).learners[0];await ops({type:"save",entity:"learner",id,expectedRevision:2,data:{...base.data,name:"Newer Ops edit",notes:"authoritative"}});
 expect((await read()).people[0].data.name).toBe("Newer Ops edit");
 await expect(savePerson(person({name:"Stale"}),"learner",id,1,2)).rejects.toMatchObject({code:"40001"});
 expect((await read()).people[0]).toMatchObject({revision:1,baseRevision:3,data:{name:"Newer Ops edit",notes:"authoritative"}});
 expect((await db.query<{n:number}>("select count(*)::integer n from public.portal_people_audit where id=$1",[id])).rows[0].n).toBe(1);
 const instructor=await savePerson();await expect(ops({type:"save",entity:"learner",id:instructor,expectedRevision:0,data:{...base.data,institutionNumber:""}})).rejects.toMatchObject({code:"23514"});
});

it("keeps typed fields stable, editable and archived without dropping saved values",async()=>{
 const text=randomUUID(),flag=randomUUID(),choice=randomUUID();
 const field=(id:string,data:unknown,expectedRevision=0)=>command({type:"saveField",id,expectedRevision,data});
 await field(text,{kind:"instructor",label:"Initial label",type:"text",choices:[],active:true});
 await field(flag,{kind:"instructor",label:"Optional flag",type:"boolean",choices:[],active:true});
 await field(choice,{kind:"instructor",label:"Choice",type:"choice",choices:["A","B"],active:true});
 const id=await savePerson(person({extraValues:{[text]:"Kept",[flag]:false,[choice]:"A"}}));
 await field(text,{kind:"instructor",label:"Renamed label",type:"text",choices:[],active:false},1);
 await expect(field(text,{kind:"instructor",label:"Invalid type",type:"number",choices:[],active:false},2)).rejects.toMatchObject({code:"23514"});
 await expect(field(choice,{kind:"instructor",label:"Choice",type:"choice",choices:["B"],active:true},1)).rejects.toMatchObject({code:"23514"});
 await expect(field(flag,{kind:"learner",label:"Wrong kind",type:"boolean",choices:[],active:true},1)).rejects.toMatchObject({code:"23514"});
 const saved=(await read()).people.find(p=>p.id===id)!;expect(saved.data.extraValues).toEqual({[text]:"Kept",[flag]:false,[choice]:"A"});
 await savePerson({...saved.data,extraValues:{...saved.data.extraValues,[flag]:null}},"instructor",id,1,null);expect((await read()).people.find(p=>p.id===id)?.data.extraValues[flag]).toBe(null);
 await expect(savePerson(person({extraValues:{[randomUUID()]:"Unregistered"}}))).rejects.toMatchObject({code:"22023"});
});

it("links explicit IDs, propagates safe renames, preserves manual labels, and replays exact bodies",async()=>{
 const id=await savePerson(person({name:"Original synthetic"}));const p=await saveProgram(program({notes:"Keep programme detail"}));
 await command({type:"assignInstructor",programId:p,instructorId:id,expectedRevision:0,expectedProgramRevision:1,notes:""});
 const manual=await saveProgram();await command({type:"assignInstructor",programId:manual,instructorId:id,expectedRevision:0,expectedProgramRevision:1,notes:""});
 const row=(await opsRead()).programs.find(r=>r.id===manual)!;await saveProgram({...row.data,instructorName:"Manual old client label"},manual,2);
 const request=randomUUID(),body={type:"savePerson",id,kind:"instructor",expectedRevision:1,expectedBaseRevision:null,data:person({name:"Renamed synthetic"})};
 const receipt=await command(body,writer,request);expect(receipt).toMatchObject({revision:2,unresolved:1});expect(await command(body,writer,request)).toEqual(receipt);
 await expect(command({...body,data:person({name:"Different replay"})},writer,request)).rejects.toMatchObject({code:"40001"});
 const programs=(await opsRead()).programs;expect(programs.find(r=>r.id===p)?.data).toMatchObject({instructorName:"Renamed synthetic",notes:"Keep programme detail"});expect(programs.find(r=>r.id===manual)?.data.instructorName).toBe("Manual old client label");
 await expect(command({type:"assignInstructor",programId:p,instructorId:null,expectedRevision:0,expectedProgramRevision:3,notes:""})).rejects.toMatchObject({code:"40001"});
 expect((await db.query<{n:number}>("select count(*)::integer n from public.portal_people_audit where id=$1",[id])).rows[0].n).toBe(2);
});

it("imports bounded source identities once, never overwrites edited data, and reports unresolved links",async()=>{
 await ops({type:"importPrograms",programs:[program({sourceId:"synthetic-program",capacity:1}),program({sourceId:"synthetic-manual",instructorName:"Manual teacher"}),program({sourceId:"synthetic-inactive",active:false})]});
 const payload={system:"hamkke-baeum-platform",sourceRevision:7,extractedAt:"2026-11-11T10:00:00Z",people:[{sourceId:"legacy-teacher",kind:"instructor",data:person({name:"Same synthetic"}),maskedPhone:"***"},{sourceId:"legacy-learner-a",kind:"learner",data:person({name:"Same synthetic"}),maskedPhone:""},{sourceId:"legacy-learner-b",kind:"learner",data:person({name:"Same synthetic"}),maskedPhone:""}],assignments:[{sourceProgramId:"synthetic-program",sourceInstructorId:"legacy-teacher"},{sourceProgramId:"synthetic-manual",sourceInstructorId:"legacy-teacher"}],enrollments:[{sourceProgramId:"synthetic-program",sourceLearnerId:"legacy-learner-a"},{sourceProgramId:"synthetic-program",sourceLearnerId:"legacy-learner-b"},{sourceProgramId:"synthetic-inactive",sourceLearnerId:"legacy-learner-a"}]};
 const receipt=await command({type:"importPeople",payload});expect(receipt).toMatchObject({imported:3,skipped:0,unresolved:3});
 const snapshot=await read();expect(snapshot.people).toHaveLength(3);expect(new Set(snapshot.people.map(p=>p.id)).size).toBe(3);expect(snapshot.imports[0]).toMatchObject({instructors:1,learners:2,assignments:1,enrollments:1,unresolved:3});
 const teacherRow=snapshot.people.find(p=>p.kind==="instructor")!;expect(teacherRow.data.phone).toBe("");expect(teacherRow.source?.maskedPhone).toBe("***");
 await savePerson({...teacherRow.data,notes:"Operator edited"},"instructor",teacherRow.id,1,null);
 const again=await command({type:"importPeople",payload});expect(again).toMatchObject({imported:0,skipped:3,unresolved:3});expect((await read()).people.find(p=>p.id===teacherRow.id)?.data.notes).toBe("Operator edited");
 expect((await opsRead()).enrollments).toHaveLength(1);expect((await db.query<{n:number}>("select count(*)::integer n from auth.users")).rows[0].n).toBe(4);
 await expect(command({type:"importPeople",payload:{...payload,people:[{...payload.people[0],password:"forbidden"}]}})).rejects.toMatchObject({code:"22023"});
 await expect(command({type:"importPeople",payload:{...payload,people:[{...payload.people[0],data:person({phone:"010-****-0000"})}]}})).rejects.toMatchObject({code:"22023"});
 await expect(command({type:"importPeople",payload:{...payload,people:[payload.people[0],payload.people[0]]}})).rejects.toMatchObject({code:"22023"});
});
