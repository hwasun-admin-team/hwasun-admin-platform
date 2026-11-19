import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

let db:PGlite;
const project="81000000-0000-4000-8000-000000000001",other="81000000-0000-4000-8000-000000000002";
const owner="82000000-0000-4000-8000-000000000001",staff="82000000-0000-4000-8000-000000000002",writer="82000000-0000-4000-8000-000000000003",outsider="82000000-0000-4000-8000-000000000004";
const none=()=>Object.fromEntries(["programs","learners","enrollments","instructors","inventory","documents"].map(c=>[c,{read:false,write:false,delete:false}]));
function migration(name:string){const paths=readdirSync("supabase/migrations").filter(n=>new RegExp("^\\d{14}_"+name+"\\.sql$").test(n));expect(paths).toHaveLength(1);return readFileSync("supabase/migrations/"+paths[0],"utf8");}
async function actor<T=unknown>(user:string,sql:string,args:unknown[]=[]){await db.exec("set role authenticated");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);try{return await db.query<T>(sql,args);}finally{await db.exec("reset role");}}
async function command(body:unknown,user=owner,id:string=randomUUID(),pid=project,expected=user){return(await actor<{r:any}>(user,"select public.portal_operator_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) r",[pid,expected,id,JSON.stringify(body)])).rows[0].r;}
async function read(user=owner,pid=project){return(await actor<{r:any}>(user,"select public.portal_operator_admin($1::uuid,$2::uuid) r",[pid,user])).rows[0].r;}
const appoint=(userId=staff,expectedAccountRevision=1,expectedOperatorRevision=0)=>({type:"appointOperator",userId,expectedAccountRevision,expectedOperatorRevision,reason:"Synthetic institution appointment"});
const revoke=(userId=staff,expectedRevision=1)=>({type:"revokeOperator",userId,expectedRevision,reason:"Synthetic operator revocation"});

beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create role operator_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
 grant create on database postgres to operator_fixture_migrator;alter schema public owner to operator_fixture_migrator;
 create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false);alter table auth.users enable row level security;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant usage on schema auth to operator_fixture_migrator with grant option;
 alter table auth.users owner to operator_fixture_migrator;grant references on auth.users to operator_fixture_migrator;grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to operator_fixture_migrator with grant option;
 create schema storage authorization operator_fixture_migrator;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
 alter table storage.buckets owner to operator_fixture_migrator;alter table storage.objects owner to operator_fixture_migrator;alter table storage.objects enable row level security;
 grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;
 set createrole_self_grant='';set role operator_fixture_migrator;
 alter default privileges in schema public grant execute on functions to service_role;`);
 for(const name of ["collaboration_portal","protected_foundation_library","foundation_member_enrollment","actual_document_library","operations_ledger","people_directory","people_api_timeout","account_access","account_auth_lookup","people_lifecycle","leave_service","leave_hourly_approvals","hr_leave_travel"]){await db.exec(migration(name));}
 await db.exec("reset role;revoke grant option for usage on schema auth from operator_fixture_migrator cascade;revoke usage on schema auth from portal_foundation_executor,portal_leave_executor;set role operator_fixture_migrator;");
 await db.exec(migration("operator_appointments"));
 await db.exec("reset role;");
 // Reproduce the deployed cold-call defect before applying the compatibility
 // migration. No leave call has warmed a cached auth.uid() plan at this point.
 await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'synthetic-cold-owner@example.invalid',now())",[owner]);
 await db.query("insert into public.portal_projects(id,name) values($1,'Synthetic cold-call institution')",[project]);
 await db.query("insert into public.portal_memberships values($1,$2,'coordinator')",[project,owner]);
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
 await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values($1,$2,true,$2)",[project,owner]);
 await db.query("insert into public.portal_leave_managers(project_id,user_id,enabled,granted_by) values($1,$2,true,$2)",[project,owner]);
 for(const role of ["portal_foundation_executor","portal_leave_executor"])expect((await db.query<{usage:boolean}>("select has_schema_privilege($1,'auth','usage') usage",[role])).rows[0].usage).toBe(false);
 await expect(actor(owner,"select public.portal_leave_read_v2($1,$2)",[project,owner])).rejects.toMatchObject({code:"42501",message:expect.stringContaining("schema auth")});
 const leaveCommand=()=>actor(owner,"select public.portal_leave_command_v2($1,$2,$3,$4)",[project,owner,randomUUID(),JSON.stringify({type:"setManager",userId:owner,enabled:true})]);
 await expect(leaveCommand()).rejects.toMatchObject({code:"42501",message:expect.stringContaining("schema auth")});
 await db.exec("set role operator_fixture_migrator;");
 await db.exec(migration("operator_leave_actor_compatibility"));
 await db.exec("reset role;");
 expect((await actor<{r:any}>(owner,"select public.portal_leave_read_v2($1,$2) r",[project,owner])).rows[0].r).toMatchObject({canManage:true});
 await expect(leaveCommand()).resolves.toBeDefined();
 await db.exec("set role operator_fixture_migrator;");
 await db.exec(migration("staff_directory"));
 await db.exec(migration("leave_directory_applicant"));
 await db.exec(migration("leave_sheet_range"));
 await db.exec(migration("leave_sheet_totals"));
 await db.exec(migration("staff_account_link"));
 await db.exec(migration("leave_directory_contact"));
 await db.exec("reset role;");
},60000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{
 await db.exec("truncate public.portal_projects cascade;truncate auth.users cascade;");
 for(const [id,email] of [[owner,"synthetic-owner@example.invalid"],[staff,"synthetic-staff@example.invalid"],[writer,"synthetic-writer@example.invalid"],[outsider,"synthetic-outsider@example.invalid"]])await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",[id,email]);
 await db.query("insert into public.portal_projects(id,name) values($1,'Synthetic institution'),($2,'Other synthetic institution')",[project,other]);
 await db.query("insert into public.portal_memberships values($1,$2,'coordinator'),($1,$3,'developer')",[project,owner,writer]);
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
 await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values($1,$2,true,$2),($1,$3,false,$2)",[project,owner,writer]);
 await db.query("insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by) values($1,'synthetic','Synthetic institution',true,1,$2)",[project,owner]);
 await db.query("insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values($1,$2,'Synthetic staff','staff','active',null,$3,1,$4)",[project,staff,JSON.stringify(none()),owner]);
});

it("lists verified scoped administrators and eligible staff without widening table privileges",async()=>{
 const r=await read();expect(r).toMatchObject({contractVersion:"operator-admin-1",projectId:project,operators:[{userId:owner,revision:0}]});
 expect(r.candidates).toEqual(expect.arrayContaining([expect.objectContaining({userId:staff,revision:1,operatorRevision:0,source:"managed"}),expect.objectContaining({userId:writer,revision:0,operatorRevision:0,source:"legacy"})]));
 for(const user of [staff,writer,outsider])await expect(read(user)).rejects.toMatchObject({code:"42501"});
 await expect(read(owner,other)).rejects.toMatchObject({code:"42501"});
 await expect(command(appoint(),owner,randomUUID(),project,staff)).rejects.toMatchObject({code:"42501"});
 for(const table of ["records","commands","audit"]){const r=await db.query<{bad:boolean,rls:boolean}>(`select has_table_privilege('authenticated','public.portal_operator_${table}','select,insert,update,delete') or has_table_privilege('anon','public.portal_operator_${table}','select,insert,update,delete') bad,(select relrowsecurity from pg_class where oid='public.portal_operator_${table}'::regclass) rls`);expect(r.rows[0]).toEqual({bad:false,rls:true});}
 const acl=await db.query<{name:string,owner:string,anon:boolean,service:boolean,authenticated:boolean,public:boolean}>("select p.proname name,p.proowner::regrole::text owner,has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('service_role',p.oid,'execute') service,has_function_privilege('authenticated',p.oid,'execute') authenticated,exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) public from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proname like 'operator_%' or n.nspname='public' and p.proname in ('portal_operator_admin','portal_operator_command')");
 expect(acl.rows.length).toBeGreaterThan(8);for(const row of acl.rows){expect(row.owner).toBe('portal_foundation_executor');expect(row.anon||row.service||row.public).toBe(false);expect(row.authenticated).toBe(['operator_admin_read','operator_command','portal_operator_admin','portal_operator_command'].includes(row.name));}
 await expect(actor(owner,"delete from public.portal_memberships where project_id=$1 and user_id=$2",[project,owner])).rejects.toMatchObject({code:"42501"});
 expect((await db.query<{usage:boolean}>("select has_schema_privilege('portal_foundation_executor','auth','usage') usage")).rows[0].usage).toBe(false);
});

it("keeps cold leave actor lookup private without Auth namespace privileges",async()=>{
 for(const role of ["portal_foundation_executor","portal_leave_executor"])expect((await db.query<{usage:boolean}>("select has_schema_privilege($1,'auth','usage') usage",[role])).rows[0].usage).toBe(false);
 for(const role of ["anon","authenticated","service_role"])expect((await db.query<{allowed:boolean}>("select has_function_privilege($1,'portal_private.leave_actor()','execute') allowed",[role])).rows[0].allowed).toBe(false);
 const lookups=(await db.query<{n:number}>("select count(*)::integer n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proowner='portal_leave_executor'::regrole and p.proname like 'leave_%' and p.proname<>'leave_actor' and p.prosqlbody is null and p.prosrc ~* 'auth[[:space:]]*[.][[:space:]]*uid[[:space:]]*[(][[:space:]]*[)]'")).rows[0].n;
 expect(lookups).toBe(0);
 expect((await actor<{r:any}>(owner,"select public.portal_leave_read_v2($1,$2) r",[project,owner])).rows[0].r).toMatchObject({contractVersion:"leave-2",canInitialize:true});
 await expect(actor(owner,"select portal_private.leave_actor()")).rejects.toMatchObject({code:"42501"});
});

it("atomically appoints real full authority and preserves original owner's empty-workspace rights",async()=>{
 const id=randomUUID(),body=appoint();const receipt=await command(body,owner,id);expect(receipt).toMatchObject({contractVersion:"operator-admin-1",projectId:project,requestId:id,userId:staff,type:"appointOperator",status:"active",revision:1});expect(await command(body,owner,id)).toEqual(receipt);
 expect((await read(staff)).operators).toHaveLength(2);expect((await read()).candidates.some((candidate:{userId:string})=>candidate.userId===staff)).toBe(false);
 const flags=(await db.query("select m.user_id,m.role,f.can_approve,h.hr,h.admin,l.enabled from public.portal_memberships m join public.portal_foundation_operators f using(project_id,user_id) join public.portal_hr_roles h using(project_id,user_id) join public.portal_leave_managers l using(project_id,user_id) where m.project_id=$1 order by m.user_id",[project])).rows;
 expect(flags).toHaveLength(2);for(const row of flags)expect(row).toMatchObject({role:"coordinator",can_approve:true,hr:true,admin:true,enabled:true});
 expect((await db.query<{n:number}>("select count(*)::integer n from public.portal_access_accounts where project_id=$1 and user_id=$2",[project,staff])).rows[0].n).toBe(0);
 expect((await actor<{r:any}>(staff,"select public.portal_account_entry($1) r",[staff])).rows[0].r.projects[0]).toMatchObject({mode:"operator",canManage:true});
 expect((await actor<{r:any}>(staff,"select public.portal_hr_read($1,$2) r",[project,staff])).rows[0].r).toMatchObject({hr:true,admin:true,coordinator:true});
 expect((await actor<{r:any}>(staff,"select public.portal_leave_read_v2($1,$2) r",[project,staff])).rows[0].r).toMatchObject({canManage:true});
 await expect(command({...body,reason:"Different payload"},owner,id)).rejects.toMatchObject({code:"40001"});
});

it("rejects stale, suspended, nonstaff and unverified appointments without partial changes",async()=>{
 await expect(command(appoint(staff,0))).rejects.toMatchObject({code:"40001"});
 await expect(command(appoint(staff,1,1))).rejects.toMatchObject({code:"40001"});
 await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[staff]);await expect(command(appoint())).rejects.toMatchObject({code:"23514"});
 await db.query("update auth.users set banned_until=null,is_anonymous=true where id=$1",[staff]);await expect(command(appoint())).rejects.toMatchObject({code:"23514"});
 await db.query("update auth.users set is_anonymous=false where id=$1",[staff]);await db.query("update public.portal_access_accounts set status='suspended' where user_id=$1",[staff]);await expect(command(appoint())).rejects.toMatchObject({code:"23514"});
 await db.query("update public.portal_access_accounts set kind='instructor',status='revoked' where user_id=$1",[staff]);await expect(command(appoint())).rejects.toMatchObject({code:"23514"});
 expect((await db.query<{n:number}>("select count(*)::integer n from public.portal_operator_audit")).rows[0].n).toBe(0);
});

it("protects the last verified full operator including the older foundation path",async()=>{
 await expect(command(revoke(owner,0))).rejects.toMatchObject({code:"23514"});
 await db.query("update public.portal_foundation_operators set can_approve=true where user_id=$1",[writer]);
 await expect(actor(owner,"select public.portal_foundation_command($1,$2,$3,$4)",[project,owner,randomUUID(),JSON.stringify({type:"grantOperator",userId:owner,canApprove:false})])).rejects.toMatchObject({code:"23514"});
 await expect(db.query("update public.portal_memberships set role='developer' where project_id=$1 and user_id=$2",[project,owner])).rejects.toMatchObject({code:"23514"});
 await command(appoint());await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[staff]);await expect(command(revoke(owner,0))).rejects.toMatchObject({code:"23514"});
});

it("prevents a nonlast full operator being split by an old per-module authority command",async()=>{
 await command(appoint());
 await expect(actor(owner,"select public.portal_foundation_command($1,$2,$3,$4)",[project,owner,randomUUID(),JSON.stringify({type:"grantOperator",userId:staff,canApprove:false})])).rejects.toMatchObject({code:"23514"});
 expect((await read()).operators).toHaveLength(2);
 await expect(db.query("update public.portal_memberships set role='developer' where project_id=$1 and user_id=$2",[project,staff])).rejects.toMatchObject({code:"23514"});
});

it("revokes to empty staff with monotonic revision and rejects stale pre-promotion writes",async()=>{
 await command(appoint());await command(revoke());
 expect((await read()).operators).toHaveLength(1);expect((await read()).candidates.find((candidate:{userId:string})=>candidate.userId===staff)).toMatchObject({userId:staff,revision:2,operatorRevision:2,source:"managed"});
 const account=(await db.query<{permissions:unknown}>("select permissions from public.portal_access_accounts where user_id=$1",[staff])).rows[0];expect(account.permissions).toEqual(none());
 await expect(actor(owner,"select public.portal_account_command($1,$2,$3,$4)",[project,owner,randomUUID(),JSON.stringify({type:"saveAccount",userId:staff,expectedRevision:1,name:"Synthetic stale draft",kind:"staff",status:"active",instructorId:null,permissions:none()})])).rejects.toMatchObject({code:"40001"});
 await expect(read(staff)).rejects.toMatchObject({code:"42501"});await expect(actor(staff,"select public.portal_hr_read($1,$2)",[project,staff])).rejects.toMatchObject({code:"42501"});
 expect((await actor<{r:any}>(staff,"select public.portal_account_entry($1) r",[staff])).rows[0].r.projects[0]).toMatchObject({mode:"staff",permissions:none()});
 await command(appoint(staff,2,2));await command(revoke(staff,3));expect((await read()).candidates.find((candidate:{userId:string})=>candidate.userId===staff)).toMatchObject({revision:3,operatorRevision:4});
});

it("appoints existing legacy members through the same audited institution-wide transition",async()=>{
 await command(appoint(writer,0));expect((await read(writer)).operators).toHaveLength(2);
 await command(revoke(writer));
 expect((await read()).candidates.find((candidate:{userId:string})=>candidate.userId===writer)).toMatchObject({source:"managed",revision:1,operatorRevision:2});
 expect((await actor<{allowed:boolean}>(writer,"select portal_private.has_role($1,array['coordinator','developer','reviewer']) allowed",[project])).rows[0].allowed).toBe(false);
});

it("blocks old gain paths and logical-role drift while an account is temporarily banned",async()=>{
 await db.query("insert into public.portal_memberships values($1,$2,'coordinator')",[project,outsider]);
 await expect(actor(owner,"select public.portal_foundation_command($1,$2,$3,$4)",[project,owner,randomUUID(),JSON.stringify({type:"grantOperator",userId:outsider,canApprove:true})])).rejects.toMatchObject({code:"23514"});
 await db.query("update public.portal_foundation_operators set can_approve=true where user_id=$1",[writer]);
 await expect(db.query("update public.portal_memberships set role='coordinator' where project_id=$1 and user_id=$2",[project,writer])).rejects.toMatchObject({code:"23514"});
 await command(appoint());await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[staff]);
 await expect(db.query("update public.portal_foundation_operators set can_approve=false where project_id=$1 and user_id=$2",[project,staff])).rejects.toMatchObject({code:"23514"});
 await expect(db.query("update public.portal_hr_roles set hr=false where project_id=$1 and user_id=$2",[project,staff])).rejects.toMatchObject({code:"23514"});
});

it("reserves revocation versions and uses historical account revisions for original operators",async()=>{
 await db.query("update public.portal_access_accounts set revision=1000000 where user_id=$1",[staff]);await expect(command(appoint(staff,1000000))).rejects.toMatchObject({code:"54000"});
 await db.query("update public.portal_access_accounts set revision=1 where user_id=$1",[staff]);await command(appoint());
 await db.query("insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) values($1,'account',$2,9,'{}',$2,$3)",[project,owner,randomUUID()]);
 await command(revoke(owner,0));
 const restored=(await db.query<{revision:number}>("select revision from public.portal_access_accounts where project_id=$1 and user_id=$2",[project,owner])).rows[0];expect(restored.revision).toBe(10);
});

it("closes pending linking requests with protected transition audit",async()=>{
 const request=randomUUID();await db.query("insert into public.portal_access_link_requests(id,project_id,user_id,name,phone,status,revision) values($1,$2,$3,'Synthetic pending person','00000000000','pending',1)",[request,project,staff]);
 await command(appoint());
 expect((await db.query("select status,revision from public.portal_access_link_requests where id=$1",[request])).rows[0]).toMatchObject({status:"cancelled",revision:2});
 expect((await db.query<{data:any}>("select data from public.portal_operator_audit where project_id=$1 and user_id=$2",[project,staff])).rows[0].data.cancelledLinkRequests).toEqual([{id:request,revision:1}]);
});

it("preserves historical profiles and inactive signers, while active named duties require reassignment",async()=>{
 await command(appoint());await db.query("insert into public.portal_hr_profiles(project_id,user_id,data) values($1,$2,$3)",[project,staff,JSON.stringify({name:"SYNTHETIC_HISTORICAL_PROFILE"})]);
 await db.query("insert into public.portal_leave_approvers(project_id,user_id,stage,enabled,granted_by) values($1,$2,'vice',true,$3)",[project,staff,owner]);
 await expect(command(revoke())).rejects.toMatchObject({code:"23514"});
 await db.query("update public.portal_leave_approvers set enabled=false where user_id=$1",[staff]);await command(revoke());
 expect((await db.query<{n:number}>("select count(*)::integer n from public.portal_hr_profiles where user_id=$1",[staff])).rows[0].n).toBe(1);
 expect((await db.query<{n:number}>("select count(*)::integer n from public.portal_leave_approvers where user_id=$1 and not enabled",[staff])).rows[0].n).toBe(1);
 await expect(db.query("insert into public.portal_hr_profiles(project_id,user_id,data) values($1,$2,'{}')",[project,outsider])).rejects.toMatchObject({code:"23514"});
});

it("blocks module-role drift and acknowledges an exact self-revocation replay",async()=>{
 await command(appoint());
 await expect(db.query("update public.portal_hr_roles set hr=false where user_id=$1",[staff])).rejects.toMatchObject({code:"23514"});
 await expect(db.query("update public.portal_leave_managers set enabled=false where user_id=$1",[staff])).rejects.toMatchObject({code:"23514"});
 const id=randomUUID(),body=revoke(owner,0),receipt=await command(body,owner,id);expect(receipt.status).toBe("revoked");
 await expect(read(owner)).rejects.toMatchObject({code:"42501"});expect(await command(body,owner,id)).toEqual(receipt);
 await expect(command(appoint(owner,1,1),owner)).rejects.toMatchObject({code:"42501"});
 expect((await read(staff)).operators).toHaveLength(1);
});

it("projects only a unique confirmed staff email and refreshes the same roster record when saving", async () => {
  const email = "synthetic-writer@example.invalid";
  const person = { displayName: "Synthetic applicant", affiliation: "Synthetic department", jobTitle: "Synthetic position", hiredOn: "2024-01-02" };
  const directory = async (number: string, mail: string, pid = project) => {
    const data = { employeeNumber: number, name: person.displayName, department: person.affiliation,
      position: person.jobTitle, hireDate: person.hiredOn, email: mail, phone: "", notes: "", status: "unknown" };
    await db.query("insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by) values($1,$2,$3,$4,$5)",[pid,randomUUID(),number,JSON.stringify(data),owner]);
  };
  const get = async (who = writer, pid = project, version = 3) =>
    (await actor<{r: any}>(who,`select public.portal_leave_read_v${version}($1,$2) r`,[pid,who])).rows[0].r;
  const id = randomUUID();
  const save = (expectedRevision: number, op = randomUUID()) => actor<{r: any}>(writer,"select public.portal_leave_command_v3($1,$2,$3,$4) r",
    [project,writer,op,JSON.stringify({type:"saveRequest",id,expectedRevision,form:{kind:"sick",reason:"Synthetic reason",contact:"",startTime:"09:00",endTime:"10:00",appliedOn:"2026-11-18",grantId:null},
      allocations:[{date:"2026-12-01",startTime:"09:00",endTime:"10:00",units:0.5}]})]);
  await directory("001", email.toUpperCase());
  await directory("002", email, other);
  expect((await get()).directoryApplicant).toEqual(person);
  expect((await get()).profiles).toEqual([]);
  expect((await get(owner)).directoryApplicant).toBe(null);
  expect(await get(writer,project,2)).not.toHaveProperty("directoryApplicant");
  await expect(get(writer, other)).rejects.toMatchObject({code:"42501"});
  await expect(actor(writer,"select * from public.portal_staff_directory_records")).rejects.toMatchObject({code:"42501"});
  const op = randomUUID(), saved = (await save(0,op)).rows[0].r;
  expect(saved.requests[0].applicant).toEqual(person);
  expect(saved.profiles[0].verified).toBe(false);
  expect((await save(0,op)).rows[0].r.requests[0].revision).toBe(1);
  await db.query(`update public.portal_staff_directory_records set data=jsonb_set(data,'{department}','"Revised team"') where employee_number='001'`);
  expect((await get()).directoryApplicant.affiliation).toBe("Revised team");
  expect((await get()).requests[0].applicant.affiliation).toBe(person.affiliation);
  expect((await save(1)).rows[0].r.requests[0].applicant.affiliation).toBe("Revised team");
  await directory("003", email);
  expect((await get()).directoryApplicant.displayName).toBe("");
  await expect(save(2)).rejects.toMatchObject({code:"22023"});
  await db.query("update public.portal_staff_directory_records set archived_at=now() where employee_number='001'");
  await expect(save(2)).rejects.toMatchObject({code:"22023"}); // Different record with the old email.
  await db.query("update auth.users set email_confirmed_at=null where id=$1",[writer]);
  expect((await get()).directoryApplicant.displayName).toBe("");
});

it("lets HR explicitly connect a verified internal account without matching emails or assigning roles", async () => {
 await db.query("insert into public.portal_hr_roles values($1,$2,true,true)",[project,owner]);
 const id = randomUUID(), second = randomUUID(), op = randomUUID();
 for (const [recordId, number] of [[id, "LINK-1"], [second, "LINK-2"]]) {
  const data = {employeeNumber:number,name:"Synthetic linked employee",department:"Synthetic team",position:"Synthetic position",hireDate:"2024-01-02",email:"",phone:"",notes:"",status:"active"};
  await db.query("insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by) values($1,$2,$3,$4,$5)",[project,recordId,number,JSON.stringify(data),owner]);
 }
 const link = (who:string, accountUserId:string, requestId = randomUUID(), recordId = id) =>
  actor(who,"select public.portal_staff_directory_command($1,$2,$3,$4) r",[project,who,requestId,JSON.stringify({type:"linkStaffAccount",id:recordId,expectedRevision:1,accountUserId})]);
 await expect(link(writer,writer)).rejects.toMatchObject({code:"42501"});
 await expect(link(owner,outsider)).rejects.toMatchObject({code:"22023"});
 const saved = await link(owner,writer,op);
 expect(await link(owner,writer,op)).toEqual(saved);
 await expect(link(owner,writer,randomUUID(),second)).rejects.toMatchObject({code:"23505"});
 const roster = (await actor<{r:any}>(owner,"select public.portal_staff_directory_read($1,$2) r",[project,owner])).rows[0].r;
 expect(roster.staff.find((row:any) => row.id === id)).toMatchObject({accountUserId:writer,revision:2});
 const sheet = (await actor<{r:any}>(writer,"select public.portal_leave_read_v3($1,$2) r",[project,writer])).rows[0].r;
 expect(sheet.directoryApplicant).toMatchObject({displayName:"Synthetic linked employee",affiliation:"Synthetic team"});
 expect(sheet.canManage).toBe(false);
});
it("projects only the matched employee phone in v4 and keeps v3 unchanged", async () => {
 const person = {employeeNumber:"CONTACT-1",name:"Synthetic contact owner",department:"Synthetic team",position:"Synthetic staff",hireDate:"2024-01-01",email:"different-directory@example.invalid",phone:"010-0000-0000",notes:"Private fixture note",status:"active"};
 const id=randomUUID();
 await db.query("insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by,account_user_id) values($1,$2,$3,$4,$5,$6)",[project,id,person.employeeNumber,JSON.stringify(person),owner,writer]);
 const otherPerson={...person,employeeNumber:"CONTACT-2",name:"Synthetic unrelated record",email:"synthetic-writer@example.invalid",phone:"010-9999-9999"};
 await db.query("insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by) values($1,$2,$3,$4,$5)",[project,randomUUID(),otherPerson.employeeNumber,JSON.stringify(otherPerson),owner]);
 const readContact=async(user=writer,pid=project,expected=user)=>(await actor<{r:any}>(user,"select public.portal_leave_read_v4($1,$2) r",[pid,expected])).rows[0].r;
 expect((await readContact()).directoryContact).toBe(person.phone);
 expect((await readContact()).directoryApplicant.displayName).toBe(person.name);
 expect((await readContact(owner)).directoryContact).toBe(null);
 const v3=(await actor<{r:any}>(writer,"select public.portal_leave_read_v3($1,$2) r",[project,writer])).rows[0].r;
 expect(v3).not.toHaveProperty("directoryContact");
 await expect(readContact(writer,other)).rejects.toMatchObject({code:"42501"});
 await expect(readContact(writer,project,owner)).rejects.toMatchObject({code:"42501"});
 await db.query("update public.portal_staff_directory_records set archived_at=now() where id=$1",[id]);
 expect((await readContact()).directoryContact).toBe("");
 await db.exec("set role anon");
 try{await expect(db.query("select public.portal_leave_read_v4($1,$2)",[project,writer])).rejects.toMatchObject({code:"42501"});}finally{await db.exec("reset role");}
});
