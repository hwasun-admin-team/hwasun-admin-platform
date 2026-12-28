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
 create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false,raw_user_meta_data jsonb);alter table auth.users enable row level security;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant usage on schema auth to ops_fixture_migrator with grant option;
 alter table auth.users owner to ops_fixture_migrator;grant references on auth.users to ops_fixture_migrator;grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to ops_fixture_migrator with grant option;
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
 const enrollment=readdirSync("supabase/migrations").filter(n=>/^\d{14}_foundation_member_enrollment.sql$/.test(n));expect(enrollment).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+enrollment[0],"utf8"));
 const docs=readdirSync("supabase/migrations").filter(n=>/^\d{14}_actual_document_library.sql$/.test(n));expect(docs).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+docs[0],"utf8"));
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
 const legacyRpcQuery="select p.oid,p.proname,p.proowner::regrole::text owner,p.proacl::text acl,p.proconfig config,p.prosrc body from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('portal_people_read','portal_people_command','portal_operations_read','portal_operations_command','portal_foundation_read','portal_foundation_command','portal_document_read','portal_document_command') order by p.proname";
 const legacyRpcBefore=(await db.query(legacyRpcQuery)).rows;
 const account=readdirSync("supabase/migrations").filter(n=>/^\d{14}_account_access.sql$/.test(n));
 const accountDraft=account.length===0&&process.env.ACCOUNT_ACCESS_DRAFT_TEST==="1"&&!process.env.CI&&!process.env.GITHUB_ACTIONS;
 expect(account.length===1||accountDraft,"Canonical account migration required unless explicit local ACCOUNT_ACCESS_DRAFT_TEST=1").toBe(true);
 await db.exec(readFileSync(accountDraft?"supabase/account_access.draft.sql":"supabase/migrations/"+account[0],"utf8"));
 expect((await db.query(legacyRpcQuery)).rows).toEqual(legacyRpcBefore);
 // Supabase postgres can USE auth without being allowed to delegate schema USAGE.
 // Reproduce the production boundary: executor has columns + RLS, no namespace.
 await db.exec("reset role;revoke grant option for usage on schema auth from ops_fixture_migrator cascade");
 expect((await db.query<{usage:boolean}>("select has_schema_privilege('portal_foundation_executor','auth','usage') usage")).rows[0].usage).toBe(false);
 const missingNamespace=await actor(owner,"select public.portal_account_entry($1::uuid)",[owner]).catch(error=>error);
 expect(missingNamespace).toMatchObject({code:"42501"});expect(missingNamespace.message).toContain("schema auth");
 await db.exec("set role ops_fixture_migrator");
 const authNamespaceBefore=(await db.query("select nspacl::text acl from pg_namespace where nspname='auth'")).rows;
 const lookup=readdirSync("supabase/migrations").filter(n=>/^\d{14}_account_auth_lookup.sql$/.test(n));
 const lookupDraft=lookup.length===0&&process.env.ACCOUNT_AUTH_LOOKUP_DRAFT_TEST==="1"&&!process.env.CI&&!process.env.GITHUB_ACTIONS;
 expect(lookup.length===1||lookupDraft,"Canonical account Auth lookup required unless explicit local ACCOUNT_AUTH_LOOKUP_DRAFT_TEST=1").toBe(true);
 await db.exec(readFileSync(lookupDraft?"supabase/account_auth_lookup.draft.sql":"supabase/migrations/"+lookup[0],"utf8"));
 expect((await db.query("select nspacl::text acl from pg_namespace where nspname='auth'")).rows).toEqual(authNamespaceBefore);
 expect((await db.query<{usage:boolean}>("select has_schema_privilege('portal_foundation_executor','auth','usage') usage")).rows[0].usage).toBe(false);
 expect((await db.query(roleQuery)).rows).toEqual(rolesBefore);expect((await db.query(membershipQuery)).rows).toEqual(membershipBefore);
 expect((await db.query(legacyRpcQuery)).rows).toEqual(legacyRpcBefore);
 await db.exec("reset role");
 await db.exec(`insert into auth.users(id,email,email_confirmed_at) values('${owner}','owner@fixture.invalid',now()),('${writer}','operator@fixture.invalid',now()),('${teacher}','teacher@fixture.invalid',now()),('${outsider}','staff@fixture.invalid',now());
 insert into public.portal_projects values('${project}','Synthetic one'),('${other}','Synthetic two');
 insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${project}','${writer}','developer'),('${other}','${owner}','coordinator');
 insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${project}','${writer}',false,'${owner}'),('${other}','${owner}',true,'${owner}');`);
 // Seed accounts that had already confirmed before deployment. Only a project
 // whose enabled code matches may see the historical application.
 await access({type:"configureInstitution",expectedRevision:0,code:"legacy-institute",label:"합성 이전 기관",enabled:true});
 const legacyMeta={onboarding_profile:{...signupProfile(),institutionCode:"legacy-institute"}};
 const historic=await seedSignupAuth({metadata:legacyMeta});
 const pendingMail=await seedSignupAuth({verified:false,metadata:legacyMeta});
 const missingProfile=await seedSignupAuth({metadata:{}});
 const previousRejection=await seedSignupAuth({metadata:legacyMeta});
 const priorRequest=await access({type:"requestLink",institutionCode:"legacy-institute",name:"합성 이전 신청",phone:"01000003727"},previousRejection,null);
 await access({type:"rejectLink",requestId:priorRequest.id!,expectedRevision:1,reason:"합성 이전 결재"});
 const suspendedUser=await seedSignupAuth({metadata:legacyMeta});
 await access({type:"saveAccount",userId:suspendedUser,expectedRevision:0,name:"합성 정지",kind:"staff",status:"suspended",instructorId:null,permissions:none()});
 await db.exec(`create role signup_fixture_auth_owner nologin nobypassrls;grant usage on schema auth to signup_fixture_auth_owner;alter table auth.users owner to signup_fixture_auth_owner;
  set role signup_fixture_auth_owner;
  grant trigger, references(id) on auth.users to ops_fixture_migrator;
  grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous,raw_user_meta_data) on auth.users to ops_fixture_migrator with grant option;
  reset role; set role ops_fixture_migrator`);
 const signupMigration=readdirSync("supabase/migrations").filter(n=>n.endsWith("_verified_signup_queue.sql"));
 expect(signupMigration).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+signupMigration[0],"utf8"));
 const rolePageMigration=readdirSync("supabase/migrations").filter(name=>name.endsWith("_role_page_access.sql"));
 expect(rolePageMigration).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+rolePageMigration[0],"utf8"));
 const birthDateMigration=readdirSync("supabase/migrations").filter(name=>name.endsWith("_private_instructor_birth_dates.sql"));
 expect(birthDateMigration).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+birthDateMigration[0],"utf8"));
 await db.exec("reset role");
 // Install the new API over a real V1 policy and assignment already saved by an administrator.
 const importedPermissions=none();
 importedPermissions.documents.read=true;
 await staff(importedPermissions);
 const oldRequest=randomUUID(), oldPolicy=saveRolePages("education",["education-calendar","documents-records"]);
 const v1 = (body:unknown,pid=project,id:string=randomUUID()) => actor(owner, "select public.portal_role_page_command($1,$2,$3,$4) r",
   [pid, owner, id, JSON.stringify(body)]);
 const oldReceipt=await v1(oldPolicy,project,oldRequest);
 await v1(assignPageRole(outsider, "education", 1));
 await v1(saveRolePages("operator", ["dashboard-director"]), other);
 await db.exec("set role ops_fixture_migrator");
 const personalPages = readdirSync("supabase/migrations").filter(name => name.endsWith("_personal_page_permissions.sql"));
 expect(personalPages).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/" + personalPages[0], "utf8"));
 await db.exec("reset role");
 const migratedPolicy = await pageRoleRead();
 expect(migratedPolicy.revision).toBe(2);
 expect(migratedPolicy.roles?.find(row => row.role === "education")?.allowedPages).toContain("education-calendar");
 expect((await v1(oldPolicy,project,oldRequest)).rows).toEqual(oldReceipt.rows);
 expect((await pageRoleRead(outsider)).allowedPages).not.toContain("documents-records");
 expect(migratedPolicy.assignments?.find(row => row.userId === outsider)).toMatchObject({role:"education", source:"assigned", extraPages:[]});
 const directorPolicy=migratedPolicy.roles?.find(row=>row.role==="operator");
 expect(directorPolicy?.defaultPages).not.toContain("documents-records");
 const originalDirector=migratedPolicy.assignments?.find(row=>row.userId===owner);
 expect(originalDirector?.canCustomize).toBe(true);
 expect(originalDirector?.extraPages).toContain("documents-records");
 expect(migratedPolicy.allowedPages).toContain("documents-records");
 const previouslyRestricted=await pageRoleRead(owner,other);
 expect(previouslyRestricted.roles?.find(row=>row.role==="operator")?.allowedPages).toEqual(["dashboard-director"]);
 expect(previouslyRestricted.allowedPages).not.toContain("documents-records");
 expect(previouslyRestricted.assignments?.find(row=>row.userId===owner)?.extraPages).toEqual([]);
 const kept=originalDirector!.extraPages.filter(page=>page!=="documents-records");
 expect(originalDirector?.extrasSource).toBe("legacy_v1");
 await pageRoleCommand({...savePersonPages(owner,kept,migratedPolicy.revision,originalDirector!.accountRevision),
   expectedOperatorVersion:originalDirector!.operatorVersion});
 const changed=await pageRoleRead();
 expect(changed.allowedPages).not.toContain("documents-records");
 expect(changed.assignments?.find(row=>row.userId===owner)?.extraPages).toEqual(kept);
 expect(changed.mandatoryPages).toContain("settings-access");
 await pageRoleCommand(saveRolePages("education",["education-calendar","documents-records"],changed.revision));
 expect((await pageRoleRead(outsider)).allowedPages).toContain("documents-records");
 // A V2 addition only ever promised the underlying category. Migration must not promote it into a V3 exception.
 const prior=await pageRoleRead(outsider);
 await pageRoleCommand(savePersonPages(outsider,["documents-library"],prior.revision));
 expect((await pageRoleRead(outsider)).allowedPages).toContain("documents-library");
 await access({type:"saveAccount",userId:outsider,expectedRevision:1,kind:"staff",status:"active",name:"Synthetic limited reader",permissions:none(),instructorId:null});
 const beforeExceptions=await pageRoleRead(outsider);
 expect(beforeExceptions.allowedPages).not.toContain("documents-library");
 await db.exec("set role ops_fixture_migrator");
 const exceptionMigration=readdirSync("supabase/migrations").filter(name=>name.endsWith("_individual_page_exceptions.sql"));
 expect(exceptionMigration).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+exceptionMigration[0],"utf8"));
 await db.exec("reset role");
 expect((await personalRead(outsider)).allowedPages).toEqual(beforeExceptions.allowedPages);
 expect((await personalRead(outsider)).personalPages).toEqual([]);
 const oldIndividual=savePersonPages(outsider,["settings-access"],beforeExceptions.revision,2);
 const oldKey=randomUUID();
 const oldIndividualReceipt=await personalCommand(oldIndividual,owner,project,oldKey);
 await db.exec("set role ops_fixture_migrator");
 const roleExceptions=readdirSync("supabase/migrations").filter(name=>name.endsWith("_role_page_exceptions.sql"));
 expect(roleExceptions).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+roleExceptions[0],"utf8"));
 await db.exec("reset role");
 expect(await personalCommand(oldIndividual,owner,project,oldKey)).toEqual(oldIndividualReceipt);
 const afterUpgrade=await roleExceptionRead(outsider);
 expect(afterUpgrade.roleExceptionPages).toEqual([]);
 expect(afterUpgrade.personalPages).toEqual(["settings-access"]);
 expect(afterUpgrade.allowedPages).toEqual((await personalRead(outsider)).allowedPages);
 await db.exec("set role ops_fixture_migrator");
 const roleBlocks=readdirSync("supabase/migrations").filter(name=>name.endsWith("_role_page_blocks.sql"));
 expect(roleBlocks).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+roleBlocks[0],"utf8"));
 await db.exec("reset role");
 const initialBlocks=await blockRead(outsider);
 expect(initialBlocks.blockedPages).toEqual([]);
 expect(initialBlocks.allowedPages).toEqual(afterUpgrade.allowedPages);
 expect(initialBlocks.personalPages).toEqual(afterUpgrade.personalPages);
 expect(await personalCommand(oldIndividual,owner,project,oldKey)).toEqual(oldIndividualReceipt);
 const migrated=(await signupAdmin()).requests;
 expect(migrated.filter(row=>row.userId===historic)).toEqual([expect.objectContaining({status:"pending",signupKind:"staff",source:"verified_signup"})]);
 expect(migrated.some(row=>row.userId===pendingMail || row.userId===missingProfile)).toBe(false);
 expect(migrated.filter(row=>row.userId===previousRejection)).toEqual([expect.objectContaining({id:priorRequest.id,status:"rejected",source:"manual"})]);
 expect(migrated.some(row=>row.userId===suspendedUser)).toBe(false);
 expect((await signupAdmin(owner,other)).requests).toHaveLength(0);
},30000);
beforeEach(async()=>{await db.exec("truncate public.portal_role_page_explicit_pages, public.portal_role_page_operator_extras, public.portal_role_page_extras, public.portal_role_page_settings, public.portal_role_page_assignments, public.portal_role_page_requests, public.portal_role_page_audit;delete from public.portal_access_audit;delete from public.portal_access_commands;delete from public.portal_access_link_requests;delete from public.portal_access_accounts;delete from public.portal_access_institutions;delete from public.portal_people_audit;delete from public.portal_people_imports;delete from public.portal_people_requests;delete from public.portal_people_assignments;delete from public.portal_people_records;delete from public.portal_people_fields;delete from public.portal_operations_audit;delete from public.portal_operations_requests;delete from public.portal_operations_records;");});
afterAll(async()=>{await db?.close();});

import type { AccessAdmin, AccessEntry, AccessCommand, AccessPermissions, AccessReceipt, TeacherPrograms } from "../src/account-access-types";
import { parseAccessAdmin, parseAccessEntry } from "../src/account-access-model";
import { buildAccessPresetPermissions } from "../src/account-access-presets";
import { parseOpsSnapshot } from "../src/operations-model";
import { parsePeopleSnapshot } from "../src/people-model";
const none=():AccessPermissions=>Object.fromEntries(["programs","learners","enrollments","instructors","inventory","documents"].map(c=>[c,{read:false,write:false,delete:false}])) as AccessPermissions;
async function access(value:AccessCommand,user=owner,pid:string|null=project,id:string=randomUUID(),expected=user):Promise<AccessReceipt>{return (await actor<{r:AccessReceipt}>(user,"select public.portal_account_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) r",[pid,expected,id,JSON.stringify(value)])).rows[0].r;}
async function entry(user=teacher):Promise<AccessEntry>{return(await actor<{r:AccessEntry}>(user,"select public.portal_account_entry($1::uuid) r",[user])).rows[0].r;}
async function admin(user=owner,pid=project):Promise<AccessAdmin>{return(await actor<{r:AccessAdmin}>(user,"select public.portal_account_admin($1::uuid,$2::uuid) r",[pid,user])).rows[0].r;}
async function programs(user=teacher):Promise<TeacherPrograms>{return(await actor<{r:TeacherPrograms}>(user,"select public.portal_teacher_programs($1::uuid,$2::uuid) r",[project,user])).rows[0].r;}
async function institution(){return access({type:"configureInstitution",expectedRevision:0,code:"synthetic-institute",label:"Synthetic institute",enabled:true});}
async function staff(permissions:AccessPermissions,user=outsider){return access({type:"saveAccount",userId:user,expectedRevision:0,name:"Synthetic staff",kind:"staff",status:"active",instructorId:null,permissions});}
async function teacherLink(name="Synthetic instructor",phone="010-0000-0000",user=teacher){return access({type:"requestLink",institutionCode:"synthetic-institute",name,phone},user,null);}
async function approve(id:string,instructorId:string,expectedAccountRevision=0){return access({type:"approveLink",requestId:id,expectedRevision:1,instructorId,expectedInstructorRevision:1,expectedAccountRevision});}

it("lets verified nonmembers request linking without exposing candidates or legacy privileges",async()=>{
 expect((await entry()).projects).toEqual([]);expect((await entry()).institutions).toEqual([]);
 const initial=await entry(owner);expect(initial.projects[0]).toMatchObject({id:project,mode:"operator",canManage:true,code:""});
 await institution();const id=await savePerson(person({name:"Synthetic instructor",phone:"010-0000-0000"}));
 const request=randomUUID(),body:AccessCommand={type:"requestLink",institutionCode:"synthetic-institute",name:"Synthetic instructor",phone:"01000000000"};
 const receipt=await access(body,teacher,null,request);expect(await access(body,teacher,null,request)).toEqual(receipt);
 const own=await entry();expect(own.projects).toEqual([]);expect(own.requests).toHaveLength(1);expect(Object.keys(own.requests[0])).not.toContain("candidateIds");expect(JSON.stringify(own)).not.toContain(id);
 expect((await admin()).requests[0]).toMatchObject({candidateIds:[id],email:"teacher@fixture.invalid"});
 await expect(admin(teacher)).rejects.toMatchObject({code:"42501"});await expect(read(teacher)).rejects.toMatchObject({code:"42501"});await expect(programs()).rejects.toMatchObject({code:"42501"});
 await expect(actor(teacher,"select * from public.portal_access_accounts")).rejects.toMatchObject({code:"42501"});
 await expect(actor(teacher,"select portal_private.ops_apply($1,$2,$3,$4)",[project,teacher,randomUUID(),JSON.stringify({})])).rejects.toMatchObject({code:"42501"});
 await expect(actor(teacher,"select portal_private.access_auth_lookup($1)",[teacher])).rejects.toMatchObject({code:"42501"});
 await expect(access({...body,name:"Changed"},teacher,null,request)).rejects.toMatchObject({code:"40001"});
 await access({type:"configureInstitution",expectedRevision:1,code:"changed-institution",label:"Synthetic institution",enabled:false});expect(await access(body,teacher,null,request)).toEqual(receipt);
});

it("requires a unique exact name and full phone plus fresh person/account revisions before linking",async()=>{
 await institution();const a=await savePerson(person({name:"Synthetic instructor",phone:"010-0000-0000"}));
 const request=await teacherLink();const b=await savePerson(person({name:"Synthetic instructor",phone:"01000000000"}));
 await expect(approve(request.id!,a)).rejects.toMatchObject({code:"23514"});
 await savePerson(person({name:"Different synthetic instructor",phone:"01000000000"}),"instructor",b,1,null);
 await expect(access({type:"approveLink",requestId:request.id!,expectedRevision:1,instructorId:a,expectedInstructorRevision:2,expectedAccountRevision:0})).rejects.toMatchObject({code:"40001"});
 await approve(request.id!,a);const own=(await entry()).projects[0];expect(own).toMatchObject({mode:"instructor",instructorId:a,accountRevision:1});
 expect((await db.query<{n:number}>("select count(*)::integer n from public.portal_memberships where user_id=$1",[teacher])).rows[0].n).toBe(0);
 await expect(actor(owner,"insert into public.portal_memberships values($1,$2,'reviewer')",[project,teacher])).rejects.toMatchObject({code:"42501"});
 await expect(db.query("insert into public.portal_memberships values($1,$2,'reviewer')",[project,teacher])).rejects.toMatchObject({code:"23514"});
 await expect(read(teacher)).rejects.toMatchObject({code:"42501"});
 await expect(actor(teacher,"select public.portal_operations_read($1,$2)",[project,teacher])).rejects.toMatchObject({code:"42501"});
});

it("returns only assigned programmes and minimum learner identity, then denies stale access after unlink",async()=>{
 await institution();const teacherId=await savePerson(person({name:"Synthetic instructor",phone:"010-0000-0000"}));const otherTeacher=await savePerson(person({name:"Other instructor",phone:"010-9999-9999"}));
 const p=await saveProgram(program({sourceId:"synthetic-prog"})),otherP=await saveProgram();
 await command({type:"assignInstructor",programId:p,instructorId:teacherId,expectedRevision:0,expectedProgramRevision:1,notes:""});
 await command({type:"assignInstructor",programId:otherP,instructorId:otherTeacher,expectedRevision:0,expectedProgramRevision:1,notes:""});
 const learner=await savePerson(person({name:"Synthetic learner",phone:"010-private",guardianPhone:"private guardian",notes:"private notes"}),"learner");
 await ops({type:"save",entity:"enrollment",id:randomUUID(),expectedRevision:0,data:{programId:p,learnerId:learner,assignedFrom:"",assignedTo:"",status:"active",notes:"private enrollment notes"}});
 await ops({type:"save",entity:"enrollment",id:randomUUID(),expectedRevision:0,data:{programId:p,learnerId:learner,assignedFrom:"",assignedTo:"",status:"waitlisted",notes:"duplicate historical waitlist"}});
 const request=await teacherLink();await approve(request.id!,teacherId);
 const result=await programs();expect(result.programs[0].learners).toHaveLength(1);expect(result.programs[0].learners[0].enrollmentStatus).toBe("active");expect(result.programs.map(p=>p.id)).toEqual([p]);expect(result.programs[0].learners[0]).toMatchObject({id:learner,name:"Synthetic learner"});expect(JSON.stringify(result)).not.toMatch(/private guardian|private notes|010-private|private enrollment/);
 await access({type:"unlinkAccount",userId:teacher,expectedRevision:1});await expect(programs()).rejects.toMatchObject({code:"42501"});expect((await entry()).projects).toEqual([]);
});

it("applies staff read/write/delete categories on old Ops/People APIs without a membership bypass",async()=>{
 await institution();const permissions=none();permissions.instructors={read:true,write:true,delete:false};await staff(permissions);
 const t=await savePerson(person({name:"Original synthetic"})),p=await saveProgram();await command({type:"assignInstructor",programId:p,instructorId:t,expectedRevision:0,expectedProgramRevision:1,notes:""});
 const own=await read(outsider);expect(own.people).toHaveLength(1);expect(own.assignments).toEqual([]);expect(parsePeopleSnapshot(own,project).people[0].id).toBe(t);
 const snapshot=(await actor<{r:OpsSnapshot}>(outsider,"select public.portal_operations_read($1,$2) r",[project,outsider])).rows[0].r;expect(parseOpsSnapshot(snapshot,project).programs).toEqual([]);
 await command({type:"savePerson",id:t,kind:"instructor",expectedRevision:1,expectedBaseRevision:null,data:person({name:"Renamed by partial staff"})},outsider);
 expect((await opsRead()).programs[0].data.instructorName).toBe("Renamed by partial staff");
 await expect(command({type:"savePerson",id:randomUUID(),kind:"learner",expectedRevision:0,expectedBaseRevision:0,data:person()},outsider)).rejects.toMatchObject({code:"42501"});
 await expect(actor(outsider,"select public.portal_operations_command($1,$2,$3,$4)",[project,outsider,randomUUID(),JSON.stringify({type:"save",entity:"program",id:p,expectedRevision:2,data:program()})])).rejects.toMatchObject({code:"42501"});
 const invalid=none();invalid.enrollments.read=true;await expect(access({type:"saveAccount",userId:outsider,expectedRevision:1,name:"Staff",kind:"staff",status:"active",instructorId:null,permissions:invalid})).rejects.toMatchObject({code:"22023"});
 await access({type:"saveAccount",userId:outsider,expectedRevision:1,name:"Staff",kind:"staff",status:"suspended",instructorId:null,permissions});await expect(read(outsider)).rejects.toMatchObject({code:"42501"});
});

it("withholds instructor birth dates from directory readers while preserving learner, editing and payment data", async () => {
 const instructorDate = "1971-02-13", learnerDate = "1985-05-15";
 const instructor = await savePerson(person({ birthDate: instructorDate }));
 const learner = await savePerson(person({ birthDate: learnerDate }), "learner");
 const permissions = none();
 permissions.instructors.read = true;
 permissions.learners.read = true;
 await staff(permissions);

 const snapshot = parsePeopleSnapshot(await read(outsider), project);
 expect(snapshot.people.find(row => row.id === instructor)?.data.birthDate).toBe("");
 expect(snapshot.people.find(row => row.id === learner)?.data.birthDate).toBe(learnerDate);
 expect(JSON.stringify(snapshot)).not.toContain(instructorDate);
 expect((await read(owner)).people.find(row => row.id === instructor)?.data.birthDate).toBe(instructorDate);

 permissions.instructors.write = true;
 await access({ type: "saveAccount", userId: outsider, expectedRevision: 1, name: "Synthetic editor", kind: "staff", status: "active", instructorId: null, permissions });
 expect((await read(outsider)).people.find(row => row.id === instructor)?.data.birthDate).toBe(instructorDate);
});

it("reveals only recipient stubs for inventory writers and referenced stubs for inventory readers",async()=>{
 await institution();const a=await savePerson(person({name:"Synthetic recipient",phone:"010-private",guardianName:"Guardian",guardianPhone:"Private",notes:"Private notes"}),"learner");await savePerson(person({name:"Other recipient"}),"learner");
 const permissions=none();permissions.inventory={read:true,write:true,delete:false};await staff(permissions);
 const result=(await actor<{r:OpsSnapshot}>(outsider,"select public.portal_operations_read($1,$2) r",[project,outsider])).rows[0].r;
 expect(result.learners).toHaveLength(2);expect(result.learners.find(p=>p.id===a)?.data).toMatchObject({name:"Synthetic recipient",phone:"",guardianName:"",guardianPhone:"",notes:""});expect(parseOpsSnapshot(result,project)).toBeDefined();expect((await read(outsider)).people).toEqual([]);
 permissions.inventory.write=false;await access({type:"saveAccount",userId:outsider,expectedRevision:1,name:"Staff",kind:"staff",status:"active",instructorId:null,permissions});
 const readonly=(await actor<{r:OpsSnapshot}>(outsider,"select public.portal_operations_read($1,$2) r",[project,outsider])).rows[0].r;expect(readonly.learners).toEqual([]);
});

it("denies unconfirmed, banned, deleted or anonymous identities and preserves executor boundaries",async()=>{
 await institution();
 for(const change of ["email_confirmed_at=null","banned_until=now()+interval '1 day'","deleted_at=now()","is_anonymous=true"]){
  const id=randomUUID();await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'synthetic@fixture.invalid',now())",[id]);await db.exec(`update auth.users set ${change} where id='${id}'`);
  await expect(entry(id)).rejects.toMatchObject({code:"42501"});await expect(access({type:"requestLink",institutionCode:"synthetic-institute",name:"Synthetic instructor",phone:"01000000000"},id,null)).rejects.toMatchObject({code:"42501"});
 }
 await expect(actor(teacher,"select public.portal_account_entry($1)",[owner])).rejects.toMatchObject({code:"42501"});
 const boundaries=(await db.query<{login:boolean;bypass:boolean;super:boolean;direct:boolean;anon:boolean;service:boolean;internal:boolean;rls:number}>(`select (select rolcanlogin from pg_roles where rolname='portal_foundation_executor') login,(select rolbypassrls from pg_roles where rolname='portal_foundation_executor') bypass,(select rolsuper from pg_roles where rolname='portal_foundation_executor') super,has_table_privilege('authenticated','public.portal_access_accounts','select') direct,has_function_privilege('anon','public.portal_account_entry(uuid)','execute') anon,has_function_privilege('service_role','public.portal_account_command(uuid,uuid,uuid,jsonb)','execute') service,has_function_privilege('authenticated','portal_private.ops_apply(uuid,uuid,uuid,jsonb)','execute') internal,(select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'portal_access_%' and c.relkind='r' and c.relrowsecurity) rls`)).rows[0];
 expect(boundaries).toEqual({login:false,bypass:false,super:false,direct:false,anon:false,service:false,internal:false,rls:5});
 await expect(access({type:"saveAccount",userId:writer,expectedRevision:0,name:"Cannot downgrade legacy",kind:"staff",status:"active",instructorId:null,permissions:none()})).rejects.toMatchObject({code:"42501"});
});

it("checks import category unions before dispatch and does not expose the omitted kind",async()=>{
 await institution();const permissions=none();permissions.instructors={read:true,write:true,delete:false};await staff(permissions);
 const input={type:"importPeople",payload:{system:"hamkke-baeum-platform",sourceRevision:1,extractedAt:"2026-11-12T00:00:00Z",people:[{sourceId:"synthetic-source-instructor",kind:"instructor",data:person({name:"Source synthetic"}),maskedPhone:""}],assignments:[],enrollments:[]}};
 expect(await command(input,outsider)).toMatchObject({imported:1,skipped:0});expect((await read(outsider)).imports).toEqual([]);
 await expect(command({...input,payload:{...input.payload,people:[{...input.payload.people[0],sourceId:"synthetic-source-learner",kind:"learner"}]}},outsider)).rejects.toMatchObject({code:"42501"});
 expect((await read()).people.filter(p=>p.kind==="learner")).toEqual([]);
 const changed=none();changed.instructors={read:true,write:false,delete:true};await access({type:"saveAccount",userId:outsider,expectedRevision:1,name:"Delete-only synthetic",kind:"staff",status:"active",instructorId:null,permissions:changed});
 await expect(command(input,outsider)).rejects.toMatchObject({code:"42501"});
});

it("limits protected document and storage reads to the current assigned programme and denies old document APIs",async()=>{
 await institution();const instructorId=await savePerson(person({name:"Synthetic instructor",phone:"01000000000"}));const p=await saveProgram(program({sourceId:"synthetic-course-source"}));const otherP=await saveProgram(program({sourceId:"other-course-source"}));
 await command({type:"assignInstructor",programId:p,instructorId,expectedRevision:0,expectedProgramRevision:1,notes:""});
 const request=await teacherLink();await approve(request.id!,instructorId);
 const fixture=async(programId:string)=>{
  const id=randomUUID(),version=randomUUID(),path=`${project}/${owner}/${id}/${version}`,metadata={bundleId:"programs",programId,title:"Synthetic teaching source",documentKind:"ledger",visibility:"teaching"};
  await db.exec("begin");
  try{
   await db.query("insert into public.portal_foundation_uploads(id,project_id,item_id,actor_id,expected_revision,filename,mime,size,sha256,metadata,path,status) values($1,$2,$3,$4,0,'synthetic.pdf','application/pdf',1,$5,$6,$7,'committed')",[version,project,id,owner,"a".repeat(64),JSON.stringify(metadata),path]);
   await db.query("insert into public.portal_foundation_items(project_id,id,filename,mime,size,revision,original_version_id,current_version_id,metadata,created_by) values($1,$2,'synthetic.pdf','application/pdf',1,1,$3,$3,$4,$5)",[project,id,version,JSON.stringify(metadata),owner]);
   await db.query("insert into public.portal_foundation_versions(project_id,item_id,id,version,filename,mime,size,sha256,path,metadata,created_by) values($1,$2,$3,1,'synthetic.pdf','application/pdf',1,$4,$5,$6,$7)",[project,id,version,"a".repeat(64),path,JSON.stringify(metadata),owner]);
   await db.query("insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-foundation',$1,$2,'{}')",[path,owner]);await db.exec("commit");
  }catch(error){await db.exec("rollback");throw error;}
  return{id,path};
 };
 const allowed=await fixture("synthetic-course-source"),hidden=await fixture(otherP);
 const documents=(await actor<{r:{items:{id:string}[]}}>(teacher,"select public.portal_foundation_read($1,$2,null) r",[project,teacher])).rows[0].r;
 expect(documents.items.map(i=>i.id)).toEqual([allowed.id]);expect(documents.items.some(i=>i.id===hidden.id)).toBe(false);
 const objects=(await actor<{name:string}>(teacher,"select name from storage.objects where bucket_id='hwasun-foundation'")).rows;expect(objects.map(x=>x.name)).toEqual([allowed.path]);
 await expect(actor(teacher,"select public.portal_document_read($1,$2,null)",[project,teacher])).rejects.toMatchObject({code:"42501"});
 for(const change of ["banned_until=now()+interval '1 day'","deleted_at=now()","is_anonymous=true"]){
  await db.exec(`update auth.users set ${change} where id='${teacher}'`);
  expect((await actor<{name:string}>(teacher,"select name from storage.objects where bucket_id='hwasun-foundation'")).rows).toEqual([]);
  await expect(actor(teacher,"select public.portal_foundation_read($1,$2,null)",[project,teacher])).rejects.toMatchObject({code:"42501"});
  await db.exec(`update auth.users set banned_until=null,deleted_at=null,is_anonymous=false where id='${teacher}'`);
 }
 await access({type:"unlinkAccount",userId:teacher,expectedRevision:1});
 expect((await actor<{name:string}>(teacher,"select name from storage.objects where bucket_id='hwasun-foundation'")).rows).toEqual([]);
});

it("requires a fresh approved request to reactivate a revoked instructor even after profile restoration",async()=>{
 await institution();const id=await savePerson(person({name:"Synthetic instructor",phone:"01000000000"}));const request=await teacherLink();await approve(request.id!,id);
 await db.query("update public.portal_access_accounts set status='revoked',revision=revision+1 where project_id=$1 and user_id=$2",[project,teacher]);
 const old=(await admin()).accounts.find(a=>a.userId===teacher)!;
 for(const status of ["active","suspended"] as const) await expect(access({type:"saveAccount",userId:teacher,expectedRevision:2,name:old.name,kind:"instructor",status,instructorId:id,permissions:old.permissions})).rejects.toMatchObject({code:"23514"});
 await expect(access({type:"saveAccount",userId:teacher,expectedRevision:2,name:old.name,kind:"staff",status:"active",instructorId:null,permissions:none()})).rejects.toMatchObject({code:"23514"});
 const next=await teacherLink();await approve(next.id!,id,2);expect((await entry()).projects[0]).toMatchObject({accountRevision:3,instructorId:id,mode:"instructor"});
});

type SignupTestProfile = {
  schemaVersion: 1;
  name: string;
  phone: string;
  kind: "instructor" | "staff" | "volunteer";
};
const signupProfile = (kind: SignupTestProfile["kind"] = "staff"): SignupTestProfile => ({
  schemaVersion: 1, name: "합성 가입 신청자", phone: "01012345678", kind,
});
async function seedSignupAuth(options: {
  id?: string; verified?: boolean; metadata?: Record<string, unknown>; banned?: boolean; deleted?: boolean; anonymous?: boolean;
} = {}) {
  const id = options.id ?? randomUUID();
  await db.query(`insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,banned_until,deleted_at,is_anonymous)
    values($1,$2,case when $3 then now() end,$4::jsonb,case when $5 then now()+interval '1 day' end,case when $6 then now() end,$7)`,
    [id,id+"@fixture.invalid",options.verified??true,JSON.stringify(options.metadata??{onboarding_profile:signupProfile()}),
      options.banned??false,options.deleted??false,options.anonymous??false]);
  return id;
}

type SignupRequestInfo = { signupKind: SignupTestProfile["kind"]; source: string };
type SignupAdmin = Omit<AccessAdmin,"requests"> & { requests: (AccessAdmin["requests"][number] & SignupRequestInfo)[] };
type SignupEntry = Omit<AccessEntry,"requests"> & { requests: (AccessEntry["requests"][number] & SignupRequestInfo)[] };
async function signupAdmin(user=owner,pid=project,expected=user) {
  const raw=(await actor<{r:SignupAdmin}>(user,"select public.portal_account_admin($1::uuid,$2::uuid,true) r",[pid,expected])).rows[0].r;
  expect(parseAccessAdmin(raw,pid,true)).toMatchObject({...raw,supportsVerifiedSignups:true});
  return raw;
}
async function signupEntry(user:string,expected=user) {
  const raw=(await actor<{r:SignupEntry}>(user,"select public.portal_account_entry($1::uuid,true) r",[expected])).rows[0].r;
  expect(parseAccessEntry(raw,expected,true)).toMatchObject({...raw,supportsVerifiedSignups:true});
  return raw;
}
const signupCommand=(body:unknown,user=owner,pid:string|null=project,requestId:string=randomUUID())=>access(body as AccessCommand,user,pid,requestId);
const decision=(rid:string,preset:string)=>({type:"approveSignup",requestId:rid,expectedRevision:1,preset,instructorId:null,expectedInstructorRevision:null,expectedAccountRevision:0});
async function configuredProject(pid:string,code:string) {
  await access({type:"configureInstitution",expectedRevision:0,code,label:"합성 "+code,enabled:true},owner,pid);
}

it("queues a verified signup once at confirmation, rejects invalid Auth states and keeps the previous RPC shape",async()=>{
  await institution();
  const profile=signupProfile();
  const metadata={onboarding_profile:{...profile,name:" \t"+profile.name+"\n",phone:" "+profile.phone+" ",institutionCode:"synthetic-institute"},role:"director",permissions:{inventory:{write:true}}};
  const user=await seedSignupAuth({verified:false,metadata});
  expect((await signupAdmin()).requests.some(row=>row.userId===user)).toBe(false);
  await expect(signupEntry(user)).rejects.toMatchObject({code:"42501"});
  // Simulate GoTrue confirming the address without a client login or page visit.
  await db.query("update auth.users set email_confirmed_at=now() where id=$1",[user]);
  const request=(await signupAdmin()).requests.find(row=>row.userId===user);
  expect(request).toMatchObject({name:profile.name,phone:profile.phone,status:"pending",revision:1,signupKind:"staff",source:"verified_signup",candidateIds:[]});
  expect((await signupAdmin()).accounts.some(row=>row.userId===user)).toBe(false);
  const own=await signupEntry(user);
  expect(own.projects).toEqual([]);
  expect(own.requests.filter(row=>row.id===request!.id)).toHaveLength(1);
  expect(own.requests[0]).not.toHaveProperty("candidateIds");
  expect((await entry(user)).requests[0]).not.toHaveProperty("signupKind");
  expect((await admin()).requests.find(row=>row.id===request!.id)).not.toHaveProperty("source");
  await db.query("update auth.users set email_confirmed_at=email_confirmed_at,raw_user_meta_data=raw_user_meta_data where id=$1",[user]);
  await signupEntry(user); await signupEntry(user);
  expect((await signupAdmin()).requests.filter(row=>row.userId===user)).toHaveLength(1);
  await expect(signupAdmin(user)).rejects.toMatchObject({code:"42501"});
  await expect(signupAdmin(owner,project,user)).rejects.toMatchObject({code:"42501"});
  await expect(signupEntry(user,owner)).rejects.toMatchObject({code:"42501"});
  await expect(read(user)).rejects.toMatchObject({code:"42501"});
  const invalid:string[]=[];
  for(const state of [{banned:true},{deleted:true},{anonymous:true}]) invalid.push(await seedSignupAuth({metadata,...state}));
  invalid.push(await seedSignupAuth({metadata:{onboarding_profile:{...profile,institutionCode:"missing-institution"}}}),
    await seedSignupAuth({metadata:{onboarding_profile:{...profile,phone:"123"}}}),
    await seedSignupAuth({metadata:{onboarding_profile:{...profile,name:"합성\n내부 제어 문자"}}}));
  expect((await signupAdmin()).requests.some(row=>invalid.includes(row.userId))).toBe(false);
});

it("routes explicit and legacy signups only to an unambiguous enabled institution, never to the currently viewing administrator",async()=>{
  await configuredProject(project,"scope-one"); await configuredProject(other,"scope-two");
  const chosen=await seedSignupAuth({metadata:{onboarding_profile:{...signupProfile("volunteer"),institutionCode:"scope-two"}}});
  const ambiguous=await seedSignupAuth();
  const unknown=await seedSignupAuth({metadata:{onboarding_profile:{...signupProfile(),institutionCode:"not-a-project"}}});
  expect((await signupAdmin()).requests.some(row=>[chosen,ambiguous,unknown].includes(row.userId))).toBe(false);
  const otherQueue=await signupAdmin(owner,other);
  expect(otherQueue.requests.filter(row=>row.userId===chosen)).toHaveLength(1);
  expect(otherQueue.requests.some(row=>[ambiguous,unknown].includes(row.userId))).toBe(false);
  expect((await signupEntry(ambiguous)).requests).toHaveLength(0);
  expect((await signupEntry(unknown)).requests).toHaveLength(0);
  const request={type:"requestSignup",institutionCode:"scope-one",name:signupProfile().name,phone:signupProfile().phone,kind:"staff"};
  const rid=randomUUID();
  const submitted=await signupCommand(request,ambiguous,null,rid);
  expect(await signupCommand(request,ambiguous,null,rid)).toEqual(submitted);
  expect((await signupAdmin()).requests.filter(row=>row.userId===ambiguous)).toHaveLength(1);
  expect((await signupAdmin(owner,other)).requests.some(row=>row.userId===ambiguous)).toBe(false);
  await expect(signupCommand(decision(submitted.id!,"education"),owner,other)).rejects.toThrow();
  expect((await signupEntry(ambiguous)).projects).toHaveLength(0);
  await access({type:"configureInstitution",expectedRevision:1,code:"scope-two",label:"합성 비활성",enabled:false},owner,other);
  const uniqueFallback=await seedSignupAuth();
  const disabledHint=await seedSignupAuth({metadata:{onboarding_profile:{...signupProfile(),institutionCode:"scope-two"}}});
  expect((await signupEntry(uniqueFallback)).requests[0]).toMatchObject({projectId:project,source:"verified_signup"});
  expect((await signupEntry(disabledHint)).requests).toEqual([]);
});

it("approves staff and volunteer signups only with the matching preset and keeps inactive accounts and rejected cases out of the queue",async()=>{
  await institution();
  const signup=async(kind:SignupTestProfile["kind"])=>{
    const user=await seedSignupAuth({metadata:{onboarding_profile:{...signupProfile(kind),institutionCode:"synthetic-institute"}}});
    const row=(await signupAdmin()).requests.find(request=>request.userId===user)!;
    return {user,row};
  };
  const staffApplicant=await signup("staff"), otherStaff=await signup("staff"), volunteer=await signup("volunteer"), declined=await signup("staff");
  await expect(signupCommand(decision(staffApplicant.row.id,"volunteer"))).rejects.toThrow();
  await expect(signupCommand(decision(volunteer.row.id,"admin"))).rejects.toThrow();
  await expect(signupCommand(decision(staffApplicant.row.id,"education"),staffApplicant.user)).rejects.toMatchObject({code:"42501"});
  const approval=decision(staffApplicant.row.id,"education"), rid=randomUUID();
  const first=await signupCommand(approval,owner,project,rid);
  expect(await signupCommand(approval,owner,project,rid)).toEqual(first);
  await signupCommand(decision(otherStaff.row.id,"admin"));
  await signupCommand(decision(volunteer.row.id,"volunteer"));
  const accounts=(await signupAdmin()).accounts;
  for (const [applicant,preset] of [[staffApplicant,"education"],[otherStaff,"admin"]] as const) {
    expect(accounts.find(row=>row.userId===applicant.user)).toMatchObject({status:"active",kind:"staff",
      permissions:buildAccessPresetPermissions(preset,"staff")});
    expect((await signupEntry(applicant.user)).projects).toHaveLength(1);
  }
  const volunteerRights=none();volunteerRights.programs.read=true;
  expect(accounts.find(row=>row.userId===volunteer.user)).toMatchObject({kind:"staff",status:"active",permissions:volunteerRights});
  expect((await signupEntry(volunteer.user)).requests.find(row=>row.id===volunteer.row.id)).toMatchObject({status:"approved",signupKind:"volunteer"});
  await access({type:"unlinkAccount",userId:staffApplicant.user,expectedRevision:1});
  await signupCommand({type:"rejectSignup",requestId:declined.row.id,expectedRevision:1,reason:"합성 반려 사유"});
  for (const applicant of [staffApplicant,declined]) {
    await db.query("update auth.users set raw_user_meta_data=raw_user_meta_data where id=$1",[applicant.user]);
    const own=await signupEntry(applicant.user);
    expect(own.projects).toEqual([]);
    expect(own.requests.some(row=>row.status==="pending")).toBe(false);
    expect((await signupAdmin()).requests.filter(row=>row.userId===applicant.user)).toHaveLength(1);
    await expect(read(applicant.user)).rejects.toMatchObject({code:"42501"});
  }
  expect((await signupAdmin()).accounts.find(row=>row.userId===staffApplicant.user)?.status).toBe("revoked");
});

it("requires an exact unique instructor match and prevents using the older instructor command on a staff signup",async()=>{
  await institution();
  const profile=signupProfile("instructor");
  const first=await savePerson(person({name:profile.name,phone:profile.phone}));
  const staffUser=await seedSignupAuth({metadata:{onboarding_profile:{...profile,kind:"staff",institutionCode:"synthetic-institute"}}});
  const staffRow=(await signupAdmin()).requests.find(row=>row.userId===staffUser)!;
  await expect(approve(staffRow.id,first)).rejects.toThrow();
  const user=await seedSignupAuth({metadata:{onboarding_profile:{...profile,institutionCode:"synthetic-institute"}}});
  const row=(await signupAdmin()).requests.find(request=>request.userId===user)!;
  const approval={...decision(row.id,"instructor"),instructorId:first,expectedInstructorRevision:1};
  const duplicate=await savePerson(person({name:profile.name,phone:profile.phone}));
  await expect(signupCommand(approval)).rejects.toThrow();
  expect((await signupEntry(user)).projects).toEqual([]);
  await savePerson(person({name:"다른 합성 이름",phone:profile.phone}),"instructor",duplicate,1,null);
  await signupCommand(approval);
  expect((await signupEntry(user)).projects[0]).toMatchObject({mode:"instructor",instructorId:first});
});

it("retains the original staff membership or manual request when that identity subsequently presents signup metadata",async()=>{
  await institution();
  const existingManual=await seedSignupAuth({metadata:{}});
  const manual=await teacherLink("합성 수기 신청","01000004321",existingManual);
  const incoming=JSON.stringify({onboarding_profile:{...signupProfile("volunteer"),institutionCode:"synthetic-institute"}});
  // An existing active membership is authoritative even if the profile now says volunteer.
  await db.query("update auth.users set raw_user_meta_data=$1::jsonb where id in ($2,$3)",[incoming,existingManual,writer]);
  const manualRows=(await signupEntry(existingManual)).requests;
  expect(manualRows).toHaveLength(1);
  expect(manualRows[0]).toMatchObject({id:manual.id,name:"합성 수기 신청",signupKind:"instructor",source:"manual"});
  expect((await signupEntry(writer)).requests).toHaveLength(0);
  expect((await signupAdmin()).requests.some(row=>row.userId===writer)).toBe(false);
  await db.query("update auth.users set raw_user_meta_data=null where id=$1",[writer]);
});

import { catalog } from "../src/administration-catalog";
import { staffDutyView } from "../src/staff-duty-access";
import { accessRouteAllowed } from "../src/account-routing";
import type { RolePageAccessRole as PageRole, RolePageAccessSnapshot, RolePageAccessReceipt } from "../src/role-page-access-types";
import { parseRolePageCommand, parseRolePageReceipt, parseRolePageSnapshot } from "../src/role-page-access-model";

// Preliminary enrollment derives access from the assignment, student and course pages.
const assignableCatalog = catalog.filter(screen => screen.view !== "education-preliminary-enrollment");

// Cached clients still receive the exact fields supported by their protocol.
type CachedRolePolicy = Omit<NonNullable<RolePageAccessSnapshot["roles"]>[number],"roleExceptionPages"|"blockedPages">;
type CachedPageSnapshot = Omit<RolePageAccessSnapshot,"contractVersion"|"personalPages"|"roleExceptionPages"|"blockedPages"|"roles"> & {
  contractVersion:"role-page-2"; roles?:CachedRolePolicy[];
};
type CachedPageReceipt = Omit<RolePageAccessReceipt,"contractVersion"> & {contractVersion:"role-page-2"; userId?:string};
async function pageRoleRead(user=owner, pid=project, expected=user) {
  const result=await actor<{r:CachedPageSnapshot}>(user,"select public.portal_role_page_read_v2($1::uuid,$2::uuid) r",[pid,expected]);
  const snap=result.rows[0].r;
  expect(snap).toMatchObject({contractVersion:"role-page-2",projectId:pid,actorId:expected});
  expect(snap).not.toHaveProperty("personalPages");
  return snap;
}
async function pageRoleCommand(body:unknown,user=owner,pid=project,id:string=randomUUID(),expected=user) {
  const result=await actor<{r:CachedPageReceipt}>(user,"select public.portal_role_page_command_v2($1::uuid,$2::uuid,$3::uuid,$4::jsonb) r",
    [pid,expected,id,JSON.stringify(body)]);
  const receipt=result.rows[0].r;
  expect(receipt).toMatchObject({contractVersion:"role-page-2",requestId:id,projectId:pid,actorId:expected});
  return receipt;
}
async function personalRead(user=owner, pid=project, expected=user) {
  const result=await actor<{r:Omit<CachedPageSnapshot,"contractVersion"> & {contractVersion:"role-page-3";personalPages:string[]}}>(user,
    "select public.portal_role_page_read_v3($1::uuid,$2::uuid) r",[pid,expected]);
  const snapshot=result.rows[0].r;
  expect(snapshot).toMatchObject({contractVersion:"role-page-3",projectId:pid,actorId:expected});
  expect(snapshot).not.toHaveProperty("roleExceptionPages");
  return snapshot;
}
async function personalCommand(body:unknown,user=owner,pid=project,id:string=randomUUID(),expected=user) {
  const result=await actor<{r:Omit<CachedPageReceipt,"contractVersion"> & {contractVersion:"role-page-3"}}>(user,
    "select public.portal_role_page_command_v3($1::uuid,$2::uuid,$3::uuid,$4::jsonb) r",[pid,expected,id,JSON.stringify(body)]);
  const receipt=result.rows[0].r;
  expect(receipt).toMatchObject({contractVersion:"role-page-3",requestId:id,projectId:pid,actorId:expected});
  return receipt;
}
async function roleExceptionRead(user=owner,pid=project,expected=user) {
  type PriorPolicy=Omit<NonNullable<RolePageAccessSnapshot["roles"]>[number],"blockedPages">;
  type PriorSnapshot=Omit<RolePageAccessSnapshot,"contractVersion"|"roles"|"blockedPages"> & {contractVersion:"role-page-4";roles?:PriorPolicy[]};
  const result=await actor<{r:PriorSnapshot}>(user,"select public.portal_role_page_read_v4($1::uuid,$2::uuid) r",[pid,expected]);
  const snapshot=result.rows[0].r;
  expect(snapshot).toMatchObject({contractVersion:"role-page-4",projectId:pid,actorId:expected});
  expect(snapshot).not.toHaveProperty("blockedPages");
  return snapshot;
}
async function roleExceptionCommand(body:unknown,user=owner,pid=project,id:string=randomUUID(),expected=user) {
  const result=await actor<{r:Omit<CachedPageReceipt,"contractVersion"> & {contractVersion:"role-page-4"}}>(user,"select public.portal_role_page_command_v4($1::uuid,$2::uuid,$3::uuid,$4::jsonb) r",
    [pid,expected,id,JSON.stringify(body)]);
  const receipt=result.rows[0].r;
  expect(receipt).toMatchObject({contractVersion:"role-page-4",requestId:id,projectId:pid,actorId:expected});
  return receipt;
}
async function blockRead(user=owner,pid=project,expected=user) {
  const result=await actor<{r:unknown}>(user,"select public.portal_role_page_read_v5($1,$2) r",[pid,expected]);
  return parseRolePageSnapshot(result.rows[0].r,{projectId:pid,userId:expected});
}
async function blockCommand(body:unknown,user=owner,pid=project,id:string=randomUUID(),expected=user) {
  const result=await actor<{r:unknown}>(user,"select public.portal_role_page_command_v5($1,$2,$3,$4::jsonb) r",
    [pid,expected,id,JSON.stringify(body)]);
  return parseRolePageReceipt(result.rows[0].r,{projectId:pid,userId:expected},id,parseRolePageCommand(body));
}
const saveRolePages = (role:PageRole,allowedPages:string[]|null,expectedRevision=0) => ({type:"saveRolePages",role,allowedPages,expectedRevision});
const assignPageRole = (userId:string,role:PageRole|null,expectedRevision=0,expectedAccountRevision=1) => ({type:"assignPageRole",userId,role,expectedRevision,expectedAccountRevision});

it("uses minimum role defaults and preserves category authority within the verified institution", async () => {
  await institution();
  const permissions=none();
  permissions.programs.read=true;
  await staff(permissions);
  const before=await entry(outsider);
  const manager=await pageRoleRead();
  expect(manager).toMatchObject({contractVersion:"role-page-2",projectId:project,actorId:owner,role:"operator",canManage:true,revision:0});
  expect(new Set(manager.mandatoryPages)).toEqual(new Set(["home","account","profile","help","settings-access"]));
  expect(new Set(manager.roles?.map(row=>row.role))).toEqual(new Set(["operator","deputy","education-lead","education","admin","staff","volunteer","instructor"]));
  const oldClient=(await actor<{r:{roles:Array<{role:string;allowedPages:string[]}>;assignments:Array<Record<string,unknown>>}}>(owner,
    "select public.portal_role_page_read($1,$2) r",[project,owner])).rows[0].r;
  expect(oldClient.roles.map(row=>row.role).sort()).toEqual(["admin","education","instructor","operator","staff","volunteer"]);
  expect(Object.keys(oldClient.roles[0]).sort()).toEqual(["allowedPages","role"]);
  expect(Object.keys(oldClient.assignments[0]).sort()).toEqual(["accountRevision","canAssign","role","source","userId"]);
  const account=await pageRoleRead(outsider);
  expect(account).toMatchObject({actorId:outsider,role:"staff",canManage:false,allowedPages:["dashboard-staff"]});
  expect(new Set(account.mandatoryPages)).toEqual(new Set(["home","account","profile","help"]));
  expect(account).not.toHaveProperty("roles");
  expect(account).not.toHaveProperty("assignments");
  for (const user of [writer,outsider]) await expect(pageRoleCommand(saveRolePages("staff",[]),user)).rejects.toMatchObject({code:"42501"});
  await expect(pageRoleRead(outsider,other)).rejects.toMatchObject({code:"42501"});
  await expect(pageRoleRead(owner,project,outsider)).rejects.toMatchObject({code:"42501"});
  await expect(pageRoleCommand(saveRolePages("staff",[]),outsider,project,randomUUID(),owner)).rejects.toMatchObject({code:"42501"});
  await expect(pageRoleRead(teacher)).rejects.toMatchObject({code:"42501"});

  const listed=["education-programs","operations-inventory","settings-access"];
  const body=saveRolePages("staff",listed), requestId=randomUUID();
  const first=await pageRoleCommand(body,owner,project,requestId);
  expect(first).toMatchObject({contractVersion:"role-page-2",requestId,projectId:project,actorId:owner,role:"staff",revision:1,type:"saveRolePages"});
  expect(await pageRoleCommand(body,owner,project,requestId)).toEqual(first);
  await expect(pageRoleCommand({...body,allowedPages:[]},owner,project,requestId)).rejects.toMatchObject({code:"40001"});
  expect(new Set((await pageRoleRead()).roles?.find(row=>row.role==="staff")?.allowedPages)).toEqual(new Set(listed));
  expect((await pageRoleRead(owner,other)).roles?.find(row=>row.role==="staff")).toMatchObject({role:"staff",allowedPages:null,defaultPages:["dashboard-staff"]});
  expect((await pageRoleRead(outsider)).allowedPages).toEqual(["education-programs"]);
  expect(await entry(outsider)).toEqual(before);
  await expect(actor(outsider,"select public.portal_account_admin($1,$2)",[project,outsider])).rejects.toMatchObject({code:"42501"});
  await expect(command({type:"savePerson",id:randomUUID(),kind:"instructor",expectedRevision:0,expectedBaseRevision:null,data:person()},outsider)).rejects.toMatchObject({code:"42501"});

  await pageRoleCommand(saveRolePages("staff",[],1));
  expect((await pageRoleRead(outsider)).allowedPages).toEqual([]);
  await pageRoleCommand(saveRolePages("staff",null,2));
  expect((await pageRoleRead(outsider))).toMatchObject({allowedPages:["dashboard-staff"],revision:3});
  expect(await entry(outsider)).toEqual(before);
});

it("rejects unknown or duplicate pages and stale institution or account revisions without partial edits", async () => {
  await institution();
  const beforePermissions=buildAccessPresetPermissions("education","staff");
  await staff(beforePermissions);
  expect((await pageRoleRead(outsider)).role).toBe("education");
  const first=await pageRoleCommand(assignPageRole(outsider,"admin"));
  expect(first).toMatchObject({userId:outsider,role:"admin",revision:1});
  expect((await pageRoleRead()).assignments?.find(row=>row.userId===outsider)).toMatchObject({role:"admin",source:"assigned",canAssign:true,accountRevision:1});
  expect((await pageRoleRead(outsider)).role).toBe("admin");
  expect((await entry(outsider)).projects[0].permissions).toEqual(beforePermissions);
  const unchanged=await pageRoleRead();
  for (const pages of [["home"],["education-programs","education-programs"],["unknown-fixture-page"]]) {
    await expect(pageRoleCommand(saveRolePages("admin",pages,1))).rejects.toMatchObject({code:"22023"});
  }
  await expect(pageRoleCommand(saveRolePages("admin",[],0))).rejects.toMatchObject({code:"40001"});
  await expect(pageRoleCommand(assignPageRole(outsider,"staff",1,2))).rejects.toMatchObject({code:"40001"});
  await expect(pageRoleCommand(assignPageRole(outsider,"volunteer",1))).rejects.toThrow();
  await expect(pageRoleCommand(assignPageRole(owner,"staff",1,0))).rejects.toThrow();
  await expect(pageRoleCommand(assignPageRole(outsider,"staff",0),owner,other)).rejects.toThrow();
  expect(await pageRoleRead()).toEqual(unchanged);

  await access({type:"saveAccount",userId:outsider,expectedRevision:1,name:"합성 행정 직원",kind:"staff",status:"active",instructorId:null,permissions:buildAccessPresetPermissions("admin","staff")});
  await expect(pageRoleCommand(assignPageRole(outsider,null,1,1))).rejects.toMatchObject({code:"40001"});
  await pageRoleCommand(assignPageRole(outsider,null,1,2));
  expect((await pageRoleRead()).assignments?.find(row=>row.userId===outsider)).toMatchObject({role:"admin",source:"default",accountRevision:2});
  expect((await pageRoleRead(owner,other)).revision).toBe(0);
});

const savePersonPages = (userId:string, extraPages:string[], expectedRevision:number, expectedAccountRevision=1) =>
  ({type:"savePersonPages", userId, extraPages, expectedRevision, expectedAccountRevision});

it("adds eligible pages to just one person's minimum and removes them again, including for an open V1 client", async () => {
  await institution();
  const permissions=none();
  permissions.programs.read=true;
  permissions.inventory.read=true;
  permissions.documents.read=true;
  const colleague=await seedSignupAuth({metadata:{}});
  await staff(permissions);
  await staff(permissions,colleague);
  const original=await entry(outsider);
  const originalPages=(await pageRoleRead(outsider)).allowedPages;
  expect(originalPages).toEqual(["dashboard-staff"]);
  const legacyPages=async()=> (await actor<{r:{contractVersion:string;allowedPages:string[]}}>(outsider,
    "select public.portal_role_page_read($1,$2) r",[project,outsider])).rows[0].r;
  expect(await legacyPages()).toMatchObject({contractVersion:"role-page-1",allowedPages:originalPages});
  const findAccount=async(id:string) => (await pageRoleRead()).assignments?.find(row=>row.userId===id);
  const account=await findAccount(outsider);
  expect(account).toMatchObject({canCustomize:true,canAssign:true,extraPages:[]});
  expect(account?.eligiblePages).toContain("operations-inventory");
  expect(account?.eligiblePages).not.toContain("settings-access");

  const extras=["documents-records","operations-inventory"];
  const change=savePersonPages(outsider,extras,0);
  const requestId=randomUUID(), receipt=await pageRoleCommand(change,owner,project,requestId);
  expect(receipt).toMatchObject({contractVersion:"role-page-2",type:"savePersonPages",userId:outsider,revision:1});
  expect(await pageRoleCommand(change,owner,project,requestId)).toEqual(receipt);
  expect((await findAccount(outsider))?.extraPages).toEqual(extras);
  expect((await findAccount(colleague))?.extraPages).toEqual([]);
  expect((await pageRoleRead(colleague)).allowedPages).toEqual(originalPages);
  expect((await pageRoleRead(outsider)).allowedPages).toEqual([...originalPages,...extras].sort());
  expect((await legacyPages()).allowedPages).toEqual((await pageRoleRead(outsider)).allowedPages);
  expect((await pageRoleRead(owner,other)).assignments?.some(row=>row.userId===outsider)).toBe(false);

  const remove=savePersonPages(outsider,[],1);
  await expect(pageRoleCommand(remove,outsider)).rejects.toMatchObject({code:"42501"});
  await expect(pageRoleCommand(remove,owner,project,requestId)).rejects.toMatchObject({code:"40001"});
  await expect(pageRoleCommand({...remove,expectedRevision:0})).rejects.toMatchObject({code:"40001"});
  await expect(pageRoleCommand({...remove,expectedAccountRevision:2})).rejects.toMatchObject({code:"40001"});
  for(const pages of [["settings-access"],["dashboard-staff"],["profile"],["people-instructors"]]){
    await expect(pageRoleCommand({...remove,extraPages:pages})).rejects.toThrow();
  }
  for(const pages of [["operations-inventory","operations-inventory"],["not-a-catalog-view"]]){
    await expect(pageRoleCommand({...remove,extraPages:pages})).rejects.toMatchObject({code:"22023"});
  }
  expect((await pageRoleRead()).revision).toBe(1);
  await pageRoleCommand(remove);
  expect((await pageRoleRead(outsider)).allowedPages).toEqual(originalPages);
  expect((await findAccount(outsider))?.extraPages).toEqual([]);
  expect((await legacyPages()).allowedPages).toEqual(originalPages);
  expect(await entry(outsider)).toEqual(original);
});

it("grants and revokes pages outside the person's usual role without granting data access or administrative actions", async () => {
  await institution();
  const colleague=await seedSignupAuth({metadata:{}});
  await staff(none());
  await staff(none(),colleague);
  const initial=await personalRead(outsider);
  expect(initial.personalPages).toEqual([]);
  const before=await entry(outsider);
  const pages=["documents-records","people-staff","settings-access"];
  for (const page of pages) expect(initial.allowedPages).not.toContain(page);
  const grant=savePersonPages(outsider,pages,initial.revision);
  const key=randomUUID();
  const receipt=await personalCommand(grant,owner,project,key);
  expect(receipt).toMatchObject({contractVersion:"role-page-3",type:"savePersonPages",revision:1,userId:outsider});
  expect(await personalCommand(grant,owner,project,key)).toEqual(receipt);

  const assigned=await personalRead(outsider);
  expect(assigned.personalPages).toEqual(pages);
  expect(assigned.allowedPages).toEqual([...initial.allowedPages,...pages].sort());
  expect(assigned).toMatchObject({canManage:false,role:"staff"});
  expect(assigned.mandatoryPages).not.toContain("settings-access");
  expect(assigned).not.toHaveProperty("assignments");
  expect((await personalRead()).assignments?.find(row=>row.userId===outsider)?.extraPages).toEqual(pages);
  expect((await personalRead(colleague)).personalPages).toEqual([]);
  expect((await personalRead(colleague)).allowedPages).toEqual(initial.allowedPages);
  expect((await personalRead(owner,other)).assignments?.some(row=>row.userId===outsider)).toBe(false);
  expect(await entry(outsider)).toEqual(before);
  await expect(admin(outsider)).rejects.toMatchObject({code:"42501"});
  await expect(command({type:"savePerson",id:randomUUID(),kind:"instructor",expectedRevision:0,expectedBaseRevision:null,data:person()},outsider)).rejects.toMatchObject({code:"42501"});
  await expect(personalCommand(savePersonPages(colleague,pages,1),outsider)).rejects.toMatchObject({code:"42501"});
  await expect(personalRead(outsider,other)).rejects.toMatchObject({code:"42501"});
  await expect(personalRead(outsider,project,owner)).rejects.toMatchObject({code:"42501"});
  await expect(personalCommand(grant,owner,other,key)).rejects.toMatchObject({code:"40001"});
  await expect(personalCommand({...grant,extraPages:[]},owner,project,key)).rejects.toMatchObject({code:"40001"});

  await personalCommand(savePersonPages(outsider,[],1));
  expect((await personalRead(outsider)).personalPages).toEqual([]);
  expect((await personalRead(outsider)).allowedPages).toEqual(initial.allowedPages);
  expect(await entry(outsider)).toEqual(before);
});

it("can grant one role-listed page when the person's underlying category still hides it", async () => {
  await institution();
  await staff(none());
  const learner=await savePerson(person({name:"Synthetic private learner"}),"learner");
  expect((await read(owner)).people.some(row=>row.id===learner)).toBe(true);
  await personalCommand(assignPageRole(outsider,"education"));
  const effective=await personalRead(outsider);
  expect(effective.allowedPages).not.toContain("education-students");
  await personalCommand(savePersonPages(outsider,["education-students"],effective.revision));
  const granted=await personalRead(outsider);
  expect(granted.allowedPages).toContain("education-students");
  expect(granted.personalPages).toEqual(["education-students"]);
  expect((await entry(outsider)).projects[0].permissions.learners.read).toBe(false);
  expect((await read(outsider)).people).toEqual([]);
  await personalCommand(savePersonPages(outsider,[],granted.revision));
  expect((await personalRead(outsider)).allowedPages).not.toContain("education-students");
});

it("keeps hidden V3 exceptions when an old client edits visible additions and does not let it grant new exceptions", async () => {
  await institution();
  const permissions=none();
  permissions.inventory.read=true;
  await staff(permissions);
  await personalCommand(savePersonPages(outsider,["operations-inventory","settings-access"],0));
  const older=await pageRoleRead(outsider);
  expect(older.allowedPages).toContain("operations-inventory");
  expect(older.allowedPages).not.toContain("settings-access");
  const olderTarget=(await pageRoleRead()).assignments?.find(row=>row.userId===outsider);
  expect(olderTarget?.extraPages).toEqual(["operations-inventory"]);
  await expect(pageRoleCommand(savePersonPages(outsider,["settings-access"],1))).rejects.toMatchObject({code:"23514"});
  await pageRoleCommand(savePersonPages(outsider,[],1));
  expect((await personalRead(outsider)).personalPages).toEqual(["settings-access"]);
  expect((await personalRead(outsider)).allowedPages).not.toContain("operations-inventory");
  expect((await pageRoleRead(outsider)).allowedPages).not.toContain("settings-access");
  await personalCommand(savePersonPages(outsider,[],2));
  expect((await personalRead(outsider)).allowedPages).not.toContain("settings-access");
});

it("scopes out-of-role grants for fixed instructor identities to their own active account and does not admit them to the staff data APIs", async () => {
  await institution();
  const instructor=await savePerson(person({name:"Synthetic fixed instructor",phone:"01011223344"}));
  const link=await teacherLink("Synthetic fixed instructor","01011223344");
  await approve(link.id!,instructor);
  const pages=["documents-records","people-staff"];
  const current=await personalRead(teacher);
  expect(current.role).toBe("instructor");
  await personalCommand(savePersonPages(teacher,pages,current.revision));
  const updated=await personalRead(teacher);
  expect(updated.personalPages).toEqual(pages);
  for (const page of pages) expect(updated.allowedPages).toContain(page);
  expect(updated).toMatchObject({role:"instructor",canManage:false});
  await expect(read(teacher)).rejects.toMatchObject({code:"42501"});
  await expect(admin(teacher)).rejects.toMatchObject({code:"42501"});
  await access({type:"unlinkAccount",userId:teacher,expectedRevision:1});
  await expect(personalRead(teacher)).rejects.toMatchObject({code:"42501"});
  await expect(personalCommand(savePersonPages(teacher,pages,1))).rejects.toThrow();
});

const rolePolicyWithExtras = (role:PageRole, allowedPages:string[]|null, roleExceptionPages:string[], expectedRevision:number) =>
  ({...saveRolePages(role,allowedPages,expectedRevision),roleExceptionPages});

it("opens an explicit role page for active holders in one institution without giving them the underlying data or management actions", async () => {
  await institution();
  const peer=await seedSignupAuth({metadata:{}}), different=await seedSignupAuth({metadata:{}});
  for (const id of [outsider,peer,different]) await staff(none(),id);
  await roleExceptionCommand(assignPageRole(different,"education"));
  const legacy=await seedSignupAuth({metadata:{}});
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'reviewer')",[project,legacy]);
  const before=await entry(outsider);
  const learner=await savePerson(person({name:"Synthetic private record"}),"learner");
  expect((await read(owner)).people.some(row=>row.id===learner)).toBe(true);
  const extras=["education-students","people-staff","settings-access"];
  const body=rolePolicyWithExtras("staff",["dashboard-staff",...extras],extras,1);
  const key=randomUUID(), receipt=await roleExceptionCommand(body,owner,project,key);
  expect(receipt).toMatchObject({contractVersion:"role-page-4",revision:2,role:"staff",type:"saveRolePages"});
  expect(await roleExceptionCommand(body,owner,project,key)).toEqual(receipt);
  await expect(roleExceptionCommand({...body,roleExceptionPages:[]},owner,project,key)).rejects.toMatchObject({code:"40001"});
  const editor=await roleExceptionRead();
  expect(editor.roles?.find(row=>row.role==="staff")?.roleExceptionPages).toEqual(extras);
  for (const id of [outsider,peer]) {
    const account=await roleExceptionRead(id);
    expect(account.roleExceptionPages).toEqual(extras);
    expect(account.allowedPages).toEqual(["dashboard-staff",...extras]);
    expect(account.personalPages).toEqual([]);
    expect(account).toMatchObject({role:"staff",canManage:false});
    expect(account).not.toHaveProperty("assignments");
    expect(account).not.toHaveProperty("roles");
    expect((await read(id)).people).toEqual([]);
    await expect(admin(id)).rejects.toMatchObject({code:"42501"});
    await expect(roleExceptionCommand(body,id)).rejects.toMatchObject({code:"42501"});
  }
  expect(await entry(outsider)).toEqual(before);
  expect((await roleExceptionRead(different)).allowedPages).not.toContain("settings-access");
  const collaborationOnly=await roleExceptionRead(legacy);
  expect(collaborationOnly).toMatchObject({role:"staff",roleExceptionPages:[]});
  expect(collaborationOnly.allowedPages).not.toContain("settings-access");
  expect((await roleExceptionRead(owner,other)).roles?.find(row=>row.role==="staff")?.roleExceptionPages).toEqual([]);
  await expect(roleExceptionRead(outsider,other)).rejects.toMatchObject({code:"42501"});
  await expect(roleExceptionRead(outsider,project,peer)).rejects.toMatchObject({code:"42501"});
  expect((await personalRead(outsider)).allowedPages).not.toContain("settings-access");
  expect((await pageRoleRead(outsider)).allowedPages).not.toContain("settings-access");

  await roleExceptionCommand(assignPageRole(peer,"education",2));
  expect((await roleExceptionRead(peer)).roleExceptionPages).toEqual([]);
  await roleExceptionCommand(assignPageRole(different,"staff",3));
  expect((await roleExceptionRead(different)).roleExceptionPages).toEqual(extras);
  await access({type:"saveAccount",userId:different,expectedRevision:1,kind:"staff",name:"Synthetic suspended",status:"suspended",permissions:none(),instructorId:null});
  await expect(roleExceptionRead(different)).rejects.toMatchObject({code:"42501"});
  await roleExceptionCommand(rolePolicyWithExtras("staff",null,[],4));
  const reset=await roleExceptionRead(outsider);
  expect(reset.allowedPages).toEqual(["dashboard-staff"]);
  expect(reset.roleExceptionPages).toEqual([]);
  expect(reset.personalPages).toEqual([]);
});

it("keeps role and individual grants independent through overlap, an old role editor, and separate withdrawals", async () => {
  await institution();
  const peer=await seedSignupAuth({metadata:{}});
  for (const id of [outsider,peer]) await staff(none(),id);
  await personalCommand(savePersonPages(outsider,["settings-access"],0));
  await roleExceptionCommand(rolePolicyWithExtras("staff",["settings-access"],["settings-access"],1));
  for (const id of [outsider,peer]) {
    expect((await roleExceptionRead(id)).roleExceptionPages).toEqual(["settings-access"]);
    expect((await roleExceptionRead(id)).personalPages).toEqual([]);
  }
  // Saving a different individual page while the first grant is inherited preserves both layers.
  const editKey=randomUUID();
  await roleExceptionCommand(savePersonPages(outsider,["people-staff"],2),owner,project,editKey);
  const audit=await db.query<{after_data:Record<string,unknown>}>(
    "select after_data from public.portal_role_page_audit where project_id=$1 and request_id=$2",[project,editKey]);
  expect(audit.rows).toEqual([{after_data:{userId:outsider,extraPages:["people-staff","settings-access"],explicitPages:["people-staff","settings-access"]}}]);
  const oldRole=saveRolePages("staff",["dashboard-staff"],3);
  const oldKey=randomUUID(), oldReceipt=await personalCommand(oldRole,owner,project,oldKey);
  expect(await personalCommand(oldRole,owner,project,oldKey)).toEqual(oldReceipt);
  expect((await roleExceptionRead(peer)).allowedPages).toContain("settings-access");
  expect((await roleExceptionRead()).roles?.find(row=>row.role==="staff")?.roleExceptionPages).toEqual(["settings-access"]);
  expect((await personalRead(peer)).allowedPages).not.toContain("settings-access");

  await roleExceptionCommand(rolePolicyWithExtras("staff",["dashboard-staff"],[],4));
  expect((await roleExceptionRead(outsider)).personalPages).toEqual(["people-staff","settings-access"]);
  expect((await roleExceptionRead(peer)).allowedPages).not.toContain("settings-access");
  await roleExceptionCommand(savePersonPages(outsider,["people-staff"],5));
  const final=await roleExceptionRead(outsider);
  expect(final.personalPages).toEqual(["people-staff"]);
  expect(final.allowedPages).not.toContain("settings-access");
});

it("accepts every optional catalog page for the fixed instructor role while protecting private accounts and records", async () => {
  await institution();
  const instructor=await savePerson(person({name:"Synthetic role holder",phone:"01011001100"}));
  const link=await teacherLink("Synthetic role holder","01011001100");
  await approve(link.id!,instructor);
  const initial=await roleExceptionRead(teacher);
  const optional=assignableCatalog.map(screen=>screen.view).filter(view=>!initial.mandatoryPages.includes(view)).sort();
  await roleExceptionCommand(rolePolicyWithExtras("instructor",optional,optional,initial.revision));
  const full=await roleExceptionRead(teacher);
  expect(full).toMatchObject({role:"instructor",roleExceptionPages:optional,personalPages:[],canManage:false});
  expect(full.allowedPages).toEqual(optional);
  await expect(admin(teacher)).rejects.toMatchObject({code:"42501"});
  await expect(read(teacher)).rejects.toMatchObject({code:"42501"});
  await roleExceptionCommand(rolePolicyWithExtras("instructor",[],[],full.revision));
  const empty=await roleExceptionRead(teacher);
  expect(empty.allowedPages).toEqual([]);
  expect(empty.mandatoryPages).toEqual(initial.mandatoryPages);
});

it("rejects invalid role exceptions atomically and preserves the approving operator's recovery route", async () => {
  for (const [allowed,extras] of [
    [null,["settings-access"]], [[],["settings-access"]], [["profile"],["profile"]],
    [["settings-access"],["settings-access","settings-access"]], [["not-a-catalog-view"],["not-a-catalog-view"]]
  ] as [string[]|null,string[]][]) {
    await expect(roleExceptionCommand(rolePolicyWithExtras("staff",allowed,extras,0))).rejects.toThrow();
  }
  expect((await roleExceptionRead()).revision).toBe(0);
  await roleExceptionCommand(rolePolicyWithExtras("operator",[],[],0));
  const authenticManager=await roleExceptionRead();
  expect(authenticManager).toMatchObject({canManage:true,role:"operator",revision:1});
  expect(authenticManager.mandatoryPages).toContain("settings-access");
});

const rolePolicyWithBlocks=(role:PageRole, allowed:string[]|null, exceptions:string[], blocked:string[], revision:number) =>
  ({...rolePolicyWithExtras(role,allowed,exceptions,revision),blockedPages:blocked});

it("applies a role block ahead of inherited and independent personal access, including on older clients", async () => {
  await institution();
  const permissions=none();
  permissions.inventory.read=true;
  const peer=await seedSignupAuth({metadata:{}});
  for (const id of [outsider,peer]) await staff(permissions,id);
  const blocked="operations-inventory", independent="settings-access";
  await blockCommand(savePersonPages(outsider,[blocked],0));
  await blockCommand(rolePolicyWithBlocks("staff",[blocked],[blocked],[],1));
  expect((await blockRead(peer)).roleExceptionPages).toEqual([blocked]);
  const scope=await entry(outsider);
  const deny=rolePolicyWithBlocks("staff",[],[],[blocked],2), key=randomUUID();
  const receipt=await blockCommand(deny,owner,project,key);
  expect(await blockCommand(deny,owner,project,key)).toEqual(receipt);
  await expect(blockCommand({...deny,blockedPages:[]},owner,project,key)).rejects.toMatchObject({code:"40001"});
  for (const id of [outsider,peer]) {
    const current=await blockRead(id);
    expect(current).toMatchObject({allowedPages:[],blockedPages:[blocked],roleExceptionPages:[],personalPages:[]});
    expect(current).not.toHaveProperty("assignments");
    const v1=(await actor<{r:{allowedPages:string[]}}>(id,"select public.portal_role_page_read($1,$2) r",[project,id])).rows[0].r;
    for (const snap of [v1,await pageRoleRead(id),await personalRead(id),await roleExceptionRead(id)]) {
      expect(snap.allowedPages).not.toContain(blocked);
      expect(snap).not.toHaveProperty("blockedPages");
    }
    await expect(admin(id)).rejects.toMatchObject({code:"42501"});
  }
  const manager=await blockRead();
  expect(manager.roles?.find(row=>row.role==="staff")?.blockedPages).toEqual([blocked]);
  expect(manager.assignments?.find(row=>row.userId===outsider)?.extraPages).not.toContain(blocked);
  expect((await blockRead(owner,other)).roles?.find(row=>row.role==="staff")?.blockedPages).toEqual([]);
  expect(await entry(outsider)).toEqual(scope);
  await expect(blockCommand(rolePolicyWithBlocks("staff",null,[],[],3),outsider)).rejects.toMatchObject({code:"42501"});
  const forbidden=savePersonPages(peer,[blocked],3);
  for (const save of [blockCommand,roleExceptionCommand,personalCommand,pageRoleCommand]) {
    await expect(save(forbidden)).rejects.toMatchObject({code:"23514"});
  }
  // Changes to visible choices must not erase the hidden individual grant.
  await blockCommand(savePersonPages(outsider,[independent],3));
  await roleExceptionCommand(savePersonPages(outsider,[independent],4));
  // Every earlier public version rejects an explicit attempt to reselect a blocked page.
  const old=saveRolePages("staff",[blocked],5);
  await expect(roleExceptionCommand({...old,roleExceptionPages:[blocked]})).rejects.toMatchObject({code:"23514"});
  for (const save of [personalCommand,pageRoleCommand]) await expect(save(old)).rejects.toMatchObject({code:"23514"});
  await expect(actor(owner,"select public.portal_role_page_command($1,$2,$3,$4::jsonb)",
    [project,owner,randomUUID(),JSON.stringify(old)])).rejects.toMatchObject({code:"23514"});
  await roleExceptionCommand(rolePolicyWithExtras("staff",null,[],5));
  expect((await roleExceptionRead(peer)).allowedPages).not.toContain(blocked);
  const beforeUnblock=await blockRead(outsider);
  expect(beforeUnblock.blockedPages).toEqual([blocked]);
  expect(beforeUnblock.personalPages).toEqual([independent]);
  await blockCommand(rolePolicyWithBlocks("staff",[],[],[],beforeUnblock.revision));
  expect((await blockRead(outsider)).personalPages).toEqual([blocked,independent]);
  expect((await blockRead(peer)).allowedPages).not.toContain(blocked);
});

it("can exclude one default page while retaining defaults and follows the holder's current role", async () => {
  await institution();
  await staff(none());
  const legacy=await seedSignupAuth({metadata:{}});
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'reviewer')",[project,legacy]);
  const original=await blockRead(outsider);
  expect(original.allowedPages).toContain("dashboard-staff");
  await blockCommand(rolePolicyWithBlocks("staff",null,[],["dashboard-staff"],0));
  const excluded=await blockRead(outsider);
  expect(excluded.blockedPages).toEqual(["dashboard-staff"]);
  expect(excluded.allowedPages).toEqual(original.allowedPages.filter(view=>view!=="dashboard-staff"));
  expect(excluded.mandatoryPages).toEqual(original.mandatoryPages);
  const legacyHolder=await blockRead(legacy);
  expect(legacyHolder.blockedPages).toEqual(["dashboard-staff"]);
  expect(legacyHolder.allowedPages).not.toContain("dashboard-staff");
  expect((await pageRoleRead(outsider)).allowedPages).not.toContain("dashboard-staff");
  await blockCommand(assignPageRole(outsider,"education",1));
  expect((await blockRead(outsider)).blockedPages).toEqual([]);
  expect((await blockRead(outsider)).allowedPages).toContain("dashboard-staff");
  await blockCommand(assignPageRole(outsider,"staff",2));
  expect((await blockRead(outsider)).allowedPages).not.toContain("dashboard-staff");
  await blockCommand(rolePolicyWithBlocks("staff",null,[],[],3));
  expect((await blockRead(outsider)).allowedPages).toEqual(original.allowedPages);
});

it("validates blocked selections atomically and protects mandatory recovery only for its actual administrator", async () => {
  await institution();
  await staff(none());
  await blockCommand(assignPageRole(outsider,"operator"));
  await blockCommand(savePersonPages(outsider,["settings-access"],1));
  for (const bad of [
    rolePolicyWithBlocks("operator",["settings-access"],[],["settings-access"],2),
    rolePolicyWithBlocks("operator",null,[],["not-a-catalog-view"],2),
    rolePolicyWithBlocks("operator",[],[],["settings-access","settings-access"],2),
    rolePolicyWithBlocks("operator",null,[],["profile"],2),
  ]) await expect(blockCommand(bad)).rejects.toThrow();
  expect((await blockRead()).revision).toBe(2);
  await blockCommand(rolePolicyWithBlocks("operator",[],[],["settings-access"],2));
  const actual=await blockRead(owner), nominal=await blockRead(outsider);
  expect(actual.canManage).toBe(true);
  expect(actual.mandatoryPages).toContain("settings-access");
  expect(actual.blockedPages).not.toContain("settings-access");
  expect(nominal.canManage).toBe(false);
  expect(nominal.blockedPages).toEqual(["settings-access"]);
  expect(nominal.personalPages).toEqual([]);
  expect(nominal.allowedPages).not.toContain("settings-access");
  await expect(admin(outsider)).rejects.toMatchObject({code:"42501"});
  await blockCommand(assignPageRole(outsider,"education",3));
  expect((await blockRead(outsider)).blockedPages).toEqual([]);
  expect((await blockRead(outsider)).personalPages).toContain("settings-access");
  await blockCommand(rolePolicyWithBlocks("operator",null,[],[],4));
  expect((await blockRead()).roles?.find(row=>row.role==="operator")?.blockedPages).toEqual([]);
});

it("rechecks eligibility when a person's business permissions change after a personal grant", async () => {
  await institution();
  const permissions=none();
  permissions.inventory.read=true;
  await staff(permissions);
  await pageRoleCommand(savePersonPages(outsider,["operations-inventory"],0));
  expect((await pageRoleRead(outsider)).allowedPages).toContain("operations-inventory");
  await access({type:"saveAccount",userId:outsider,expectedRevision:1,name:"Synthetic staff",kind:"staff",
    status:"active",instructorId:null,permissions:none()});
  expect((await pageRoleRead(outsider)).allowedPages).not.toContain("operations-inventory");
  await expect(pageRoleCommand(savePersonPages(outsider,["operations-inventory"],1,1))).rejects.toMatchObject({code:"40001"});
  await expect(pageRoleCommand(savePersonPages(outsider,["operations-inventory"],1,2))).rejects.toThrow();
  await pageRoleCommand(savePersonPages(outsider,[],1,2));
  expect((await pageRoleRead()).assignments?.find(row=>row.userId===outsider)?.extraPages).toEqual([]);
});

it("starts a new operator with the minimum role pages and discards personal overrides when their appointment ends", async () => {
  const appointee=await seedSignupAuth({metadata:{}});
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'reviewer')",[project,appointee]);
  const appoint=()=>db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values($1,$2,false,$3)",[project,appointee,owner]);
  await appoint();
  const lookup=async()=> (await pageRoleRead()).assignments!.find(row=>row.userId===appointee)!;
  const appointment=await lookup();
  expect(appointment).toMatchObject({role:"operator",canAssign:false,canCustomize:true,accountRevision:0,extraPages:[]});
  expect(appointment.eligiblePages).toContain("documents-records");
  expect((await pageRoleRead(appointee)).allowedPages).not.toContain("documents-records");
  const grant={...savePersonPages(appointee,["documents-records"],0,0),expectedOperatorVersion:appointment.operatorVersion};
  await pageRoleCommand(grant);
  expect((await pageRoleRead(appointee)).allowedPages).toContain("documents-records");
  await db.query("delete from public.portal_foundation_operators where project_id=$1 and user_id=$2",[project,appointee]);
  expect((await pageRoleRead(appointee)).allowedPages).not.toContain("documents-records");
  await appoint();
  const next=await lookup();
  expect(next.extraPages).toEqual([]);
  expect(next.operatorVersion).not.toBe(appointment.operatorVersion);
  const revision=(await pageRoleRead()).revision;
  await expect(pageRoleCommand({...grant,expectedRevision:revision})).rejects.toMatchObject({code:"40001"});
  expect((await pageRoleRead(appointee)).allowedPages).not.toContain("documents-records");
});

it("keeps leadership page roles independent of authority to approve, write or grant pages", async () => {
  await institution();
  const permissions=none();
  permissions.programs.read=true;
  permissions.documents.read=true;
  await staff(permissions);
  const accessBefore=await entry(outsider);
  const leaders=["operator","deputy","education-lead"] as const;
  for (const [revision,role] of leaders.entries()) {
    await pageRoleCommand(assignPageRole(outsider,role,revision));
    const current=await pageRoleRead(outsider);
    expect(current).toMatchObject({role,canManage:false,legacyWorkspace:false});
    expect(current.mandatoryPages).not.toContain("settings-access");
    expect(current.allowedPages).not.toContain("settings-access");
    expect(current.allowedPages).not.toContain("documents-records");
    expect((await pageRoleRead()).assignments?.find(row=>row.userId===outsider)?.eligiblePages).toContain("documents-records");
    expect(current).not.toHaveProperty("assignments");
    await expect(admin(outsider)).rejects.toMatchObject({code:"42501"});
    await expect(pageRoleCommand(saveRolePages(role,[],revision+1),outsider)).rejects.toMatchObject({code:"42501"});
  }
  expect(await entry(outsider)).toEqual(accessBefore);
  expect((await entry(outsider)).projects[0].permissions.programs.write).toBe(false);
});

it("fixes approved volunteer and instructor roles and keeps page policies separate from approval, suspension and underlying data", async () => {
  await institution();
  const metadata={onboarding_profile:{...signupProfile("volunteer"),institutionCode:"synthetic-institute"}};
  const volunteer=await seedSignupAuth({metadata});
  await expect(pageRoleRead(volunteer)).rejects.toMatchObject({code:"42501"});
  const request=(await signupAdmin()).requests.find(row=>row.userId===volunteer)!;
  await signupCommand(decision(request.id,"volunteer"));
  expect((await pageRoleRead(volunteer)).role).toBe("volunteer");
  const instructor=await savePerson(person({name:"가상 강사",phone:"01012349876"}));
  const link=await teacherLink("가상 강사","01012349876");
  await approve(link.id!,instructor);
  expect((await pageRoleRead(teacher)).role).toBe("instructor");
  const manager=await pageRoleRead();
  for (const user of [volunteer,teacher]) {
    expect(manager.assignments?.find(row=>row.userId===user)).toMatchObject({canAssign:false,canCustomize:true,extraPages:[]});
    await expect(pageRoleCommand(assignPageRole(user,"admin",0))).rejects.toThrow();
    await expect(pageRoleCommand(saveRolePages("operator",[]),user)).rejects.toMatchObject({code:"42501"});
  }
  const volunteerPermissions=(await entry(volunteer)).projects[0].permissions;
  await staff(volunteerPermissions);
  expect((await pageRoleRead(outsider)).role).toBe("staff");
  await pageRoleCommand(saveRolePages("volunteer",["operations-inventory","settings-access"]));
  expect((await pageRoleRead(volunteer)).allowedPages).toEqual([]);
  const roleBefore=(await pageRoleRead(teacher)).role;
  await pageRoleCommand(savePersonPages(volunteer,["education-programs"],1));
  expect((await pageRoleRead(volunteer)).allowedPages).toEqual(["education-programs"]);
  await pageRoleCommand(saveRolePages("instructor",[],2));
  await pageRoleCommand(savePersonPages(teacher,["education-programs"],3));
  expect((await pageRoleRead(teacher))).toMatchObject({role:roleBefore,allowedPages:["education-programs"]});
  expect((await entry(volunteer)).projects[0].permissions.inventory).toEqual({read:false,write:false,delete:false});
  await expect(actor(volunteer,"select public.portal_account_admin($1,$2)",[project,volunteer])).rejects.toMatchObject({code:"42501"});
  await access({type:"saveAccount",userId:volunteer,expectedRevision:1,name:"가상 자원봉사",kind:"staff",status:"suspended",instructorId:null,permissions:volunteerPermissions});
  await expect(pageRoleRead(volunteer)).rejects.toMatchObject({code:"42501"});
  expect((await pageRoleRead()).assignments?.find(row=>row.userId===volunteer)).toBeUndefined();
  await expect(pageRoleCommand(savePersonPages(volunteer,[],4,2))).rejects.toThrow();
});

it("limits a legacy membership to its existing project and uses an approved staff preset only while no current exact preset applies", async () => {
  await institution();
  const legacy=await seedSignupAuth({metadata:{}});
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'reviewer')",[project,legacy]);
  expect((await pageRoleRead(legacy))).toMatchObject({role:"staff",canManage:false});
  expect((await pageRoleRead()).assignments?.find(row=>row.userId===legacy)).toMatchObject({canAssign:false,canCustomize:false,accountRevision:0});
  await expect(pageRoleRead(legacy,other)).rejects.toMatchObject({code:"42501"});
  await expect(pageRoleCommand(assignPageRole(legacy,"education",0,1))).rejects.toThrow();
  await expect(actor(legacy,"select public.portal_account_admin($1,$2)",[project,legacy])).rejects.toMatchObject({code:"42501"});
  await db.query("delete from public.portal_memberships where project_id=$1 and user_id=$2",[project,legacy]);
  await expect(pageRoleRead(legacy)).rejects.toMatchObject({code:"42501"});

  const applicant=await seedSignupAuth({metadata:{onboarding_profile:{...signupProfile(),institutionCode:"synthetic-institute"}}});
  const row=(await signupAdmin()).requests.find(candidate=>candidate.userId===applicant)!;
  await signupCommand(decision(row.id,"education"));
  const changeAccount=(revision:number,permissions:AccessPermissions)=>access({type:"saveAccount",userId:applicant,expectedRevision:revision,
    name:"합성 업무 담당자",kind:"staff",status:"active",instructorId:null,permissions});
  await changeAccount(1,none());
  expect((await pageRoleRead(applicant)).role).toBe("education");
  await changeAccount(2,buildAccessPresetPermissions("admin","staff"));
  expect((await pageRoleRead(applicant)).role).toBe("admin");
  await pageRoleCommand(assignPageRole(applicant,"staff",0,3));
  expect((await pageRoleRead(applicant)).role).toBe("staff");
  await pageRoleCommand(assignPageRole(applicant,null,1,3));
  expect((await pageRoleRead(applicant)).role).toBe("admin");
  await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[applicant]);
  await expect(pageRoleRead(applicant)).rejects.toMatchObject({code:"42501"});
});

it("keeps the SQL validation list in sync with catalog views and protects policy tables and private helpers", async () => {
  const allViews=[...new Set(assignableCatalog.map(page=>page.view))].sort();
  const databaseViews=(await db.query<{view:string}>("select unnest(portal_private.role_page_catalog()) view order by 1")).rows.map(row=>row.view);
  expect(databaseViews).toEqual(allViews);
  expect(databaseViews).not.toContain(staffDutyView);
  expect(databaseViews).not.toContain("education-preliminary-enrollment");
  await expect(pageRoleCommand(saveRolePages("operator",["education-preliminary-enrollment"]))).rejects.toMatchObject({code:"22023"});
  await expect(pageRoleCommand(saveRolePages("operator",[staffDutyView]))).rejects.toMatchObject({code:"22023"});
  await pageRoleCommand(saveRolePages("operator",allViews));
  const stored=(await pageRoleRead()).roles?.find(row=>row.role==="operator");
  expect(stored?.allowedPages).toEqual(allViews);
  const tables=await db.query<{table_name:string;rls:boolean;exposed:boolean}>(`
    select c.relname table_name,c.relrowsecurity rls,
      exists(select 1 from unnest(array['anon','authenticated','service_role']) role
        where has_table_privilege(role,c.oid,'select,insert,update,delete')) exposed
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and c.relname ~ '^portal_role_page_' order by 1`);
  expect(tables.rows.map(table=>table.table_name)).toEqual(["portal_role_page_assignments","portal_role_page_audit","portal_role_page_explicit_pages","portal_role_page_extras","portal_role_page_operator_extras","portal_role_page_requests","portal_role_page_settings"]);
  for (const table of tables.rows) expect(table).toMatchObject({rls:true,exposed:false});
  const functions=await db.query<{name:string;authenticated:boolean;guest:boolean;service:boolean;public:boolean;owner:string}>(`
    select p.proname name,has_function_privilege('authenticated',p.oid,'execute') authenticated,
      has_function_privilege('anon',p.oid,'execute') guest,has_function_privilege('service_role',p.oid,'execute') service,
      exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl where acl.grantee=0) public,
      p.proowner::regrole::text owner
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'portal_role_page_%' or n.nspname='portal_private' and p.proname like 'role_page_%'`);
  expect(functions.rows.length).toBeGreaterThan(4);
  for (const fn of functions.rows) {
    expect(fn).toMatchObject({owner:"portal_foundation_executor",guest:false,service:false,public:false});
    const publicEntry=/^portal_role_page_(?:read|command)(?:_v[2-5])?$/.test(fn.name);
    const checkedEntry=["role_page_read_v5","role_page_command_v5"].includes(fn.name);
    expect(fn.authenticated,fn.name).toBe(publicEntry || checkedEntry);
  }
});

it("intersects explicit settings with existing account category routes across the complete catalog and records only committed revisions", async () => {
  await institution();
  const allViews=assignableCatalog.map(screen=>screen.view);
  await staff(buildAccessPresetPermissions("education","staff"));
  const instructorId=await savePerson(person({name:"합성 강사",phone:"01000000077"}));
  const request=await teacherLink("합성 강사","01000000077");
  await approve(request.id!,instructorId);
  for (const [index,[user,role]] of ([[outsider,"education"],[teacher,"instructor"]] as const).entries()) {
    await pageRoleCommand(saveRolePages(role,allViews,index));
    const policy=await pageRoleRead(user);
    const accessProject=(await entry(user)).projects.find(row=>row.id===project)!;
    // The server's role_page_cap is stricter than client routing for academic schedules.
    expect(policy.allowedPages).not.toContain("academic-schedule");
    const expected=assignableCatalog.filter(screen=>screen.view !== "academic-schedule" &&
      (policy.mandatoryPages.includes(screen.view) || accessRouteAllowed(accessProject,screen.page))).map(screen=>screen.view).sort();
    expect(policy.allowedPages).toEqual(expected);
  }
  const rowCount=async(table:"audit"|"requests")=>(await db.query<{n:number}>(`select count(*)::integer n from public.portal_role_page_${table} where project_id=$1`,[project])).rows[0].n;
  const audit=(await db.query<{request_id:string;actor_id:string;revision:number;action:string;before_data:{allowedPages:string[]|null};after_data:{allowedPages:string[]}}>(
    "select request_id,actor_id,revision,action,before_data,after_data from public.portal_role_page_audit where project_id=$1 order by revision",[project])).rows;
  expect(audit.map(row=>[row.actor_id,row.revision,row.action,row.before_data.allowedPages])).toEqual([[owner,1,"saveRolePages",null],[owner,2,"saveRolePages",null]]);
  expect(audit.every(row=>row.after_data.allowedPages.length===allViews.length)).toBe(true);
  await db.query("update public.portal_role_page_settings set revision=2147483647 where project_id=$1",[project]);
  await expect(pageRoleCommand(saveRolePages("instructor",null,2147483647))).rejects.toMatchObject({code:"54000"});
  expect(await rowCount("audit")).toBe(2);
  expect(await rowCount("requests")).toBe(2);
  expect((await pageRoleRead()).revision).toBe(2147483647);
});
