/** Actual PostgreSQL 17, synthetic-only People directory verification.
 * CI provides the isolated, pinned hwasun-account-access-pg container described below.
 * This harness never accepts a database URL or connects to an external DB.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

if (process.env.HWASUN_ACCOUNT_ACCESS_PG_TEST !== "1") throw new Error("Explicit synthetic-only HWASUN_ACCOUNT_ACCESS_PG_TEST=1 is required");
const container = "hwasun-account-access-pg", taskLabel = "account-link-and-scoped-access";
const image = "postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994";
const executor = "portal_foundation_executor", suffix = randomUUID().replaceAll("-", "");
const database = `access_fake_${suffix}`, runner = `access_migrate_${suffix}`, authOwner = `access_auth_${suffix}`;
const owner = "81000000-0000-4000-8000-000000000001", writer = "81000000-0000-4000-8000-000000000002", viewer = "81000000-0000-4000-8000-000000000003";
const project = "82000000-0000-4000-8000-000000000001";
const env = { ...process.env }, children = new Set();
for (const name of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[name];
function launch(args, input) {
 const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
 children.add(child); const state = { child, output: "", error: "", done: null };
 child.stdout.on("data", value => state.output += value); child.stderr.on("data", value => state.error += value);
 state.done = new Promise((resolve, reject) => {
  child.on("error", error => { children.delete(child); reject(error); });
  child.on("close", code => { children.delete(child); resolve({ code, output: state.output, error: state.error }); });
 });
 if (input !== undefined) child.stdin.end(input); return state;
}
function psql(sql, db = database, user = "postgres") {
 return launch(["exec", "-e", "PGOPTIONS=-c statement_timeout=15000 -c idle_in_transaction_session_timeout=15000", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql);
}
async function run(sql, db = database, user = "postgres") {
 const result = await psql(sql, db, user).done; assert.equal(result.code, 0, result.error || result.output); assert.doesNotMatch(result.error, /WARNING/); return result.output.trim();
}
const q = value => "'" + value.replaceAll("'", "''") + "'";
const auth = (actor = writer, app = "people-fixture") => `set role authenticated;select set_config('request.jwt.claim.sub',${q(actor)},false);set application_name=${q(app)};`;
const cmd = (value, requestId = randomUUID(), actor = writer) => `select public.portal_people_command('${project}','${actor}','${requestId}',${q(JSON.stringify(value))}::jsonb);`;
const read = (actor = writer) => `select public.portal_people_read('${project}','${actor}');`;
const opsCmd = (value, requestId = randomUUID(), actor = writer) => `select public.portal_operations_command('${project}','${actor}','${requestId}',${q(JSON.stringify(value))}::jsonb);`;
const opsRead = () => `select public.portal_operations_read('${project}','${writer}');`;
const opsSave = (entity, id, data, expectedRevision = 0) => ({ type: "save", entity, id, expectedRevision, data });
const person = overrides => ({ name: "Synthetic person", phone: "", email: "", gender: "", birthDate: "", address: "", status: "active", guardianName: "", guardianPhone: "", guardianRelationship: "", specialty: "", qualifications: "", engagementType: "unspecified", startDate: "", endDate: "", notes: "", extraValues: {}, ...overrides });
const savePerson = (id, kind, data, expectedRevision = 0, expectedBaseRevision = null) => ({ type: "savePerson", id, kind, expectedRevision, expectedBaseRevision, data });
const saveField = (id, data, expectedRevision = 0) => ({ type: "saveField", id, expectedRevision, data });
const field = overrides => ({ kind: "instructor", label: "Synthetic field", type: "text", choices: [], active: true, ...overrides });
const program = overrides => ({ sourceId: null, title: "Synthetic class", category: "Synthetic", academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "11:30", room: "", active: true, scheduleMode: "weekly", sessionDates: [], capacity: null, instructorName: "", notes: "", ...overrides });
const learner = overrides => ({ institutionNumber: "", name: "Synthetic learner", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "", ...overrides });
const json = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
async function execute(value, requestId = randomUUID(), actor = writer) { return json(await run(auth(actor) + cmd(value, requestId, actor))); }
async function opsExecute(value) { return json(await run(auth() + opsCmd(value))); }
async function snapshot() { return json(await run(auth() + read())); }
async function operations() { return json(await run(auth() + opsRead())); }
async function rejects(sql, state) { const result = await psql(sql).done; assert.equal(result.code, 3, result.output || result.error); assert.match(result.error, new RegExp(state)); return result; }
async function until(check, message) {
 const deadline = Date.now() + 10000;
 while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
 throw new Error(message);
}
async function ready(connection, marker) { await until(() => connection.output.includes(marker) || connection.error, "PostgreSQL holder did not become ready"); assert.equal(connection.error, ""); }
async function waitLock(app, connection) {
 await until(async () => (await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${q(app)}`, "postgres")) === "Lock" || connection.error, "Expected independent PostgreSQL lock was not observed"); assert.equal(connection.error, "");
}
async function restoreWriter() {
 await run(`insert into public.portal_memberships(project_id,user_id,role) values('${project}','${writer}','developer') on conflict(project_id,user_id) do update set role='developer';insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${writer}',false,'${owner}') on conflict(project_id,user_id) do nothing;`);
}
function migration(name) {
 const matches = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(value => new RegExp("^\\d{14}_" + name + "\\.sql$").test(value));
 assert.equal(matches.length, 1, `Exactly one canonical ${name} migration is required`);
 return readFileSync(new URL("../supabase/migrations/" + matches[0], import.meta.url), "utf8");
}
function migrationOrLocalDraft(name, flag) {
 const matches = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(value => new RegExp("^\\d{14}_" + name + "\\.sql$").test(value));
 const useDraft = matches.length === 0 && process.env[flag] === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
 assert.ok(matches.length === 1 || useDraft, `Exactly one canonical ${name} migration is required except explicit local ${flag}=1`);
 return readFileSync(useDraft ? new URL(`../supabase/${name}.draft.sql`, import.meta.url) : new URL("../supabase/migrations/" + matches[0], import.meta.url), "utf8");
}
async function timeoutBoundary() {
 return json(await run(`select jsonb_build_object(
  'functions',(select jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'owner',p.proowner::regrole::text,'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'body',md5(p.prosrc)) order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','portal_private')),
  'roles',(select jsonb_agg(jsonb_build_object('name',rolname,'superuser',rolsuper,'inherit',rolinherit,'createRole',rolcreaterole,'createDatabase',rolcreatedb,'login',rolcanlogin,'replication',rolreplication,'bypassRls',rolbypassrls,'config',rolconfig) order by rolname) from pg_roles),
  'memberships',(select jsonb_agg(jsonb_build_object('role',roleid::regrole::text,'member',member::regrole::text,'grantor',grantor::regrole::text,'admin',admin_option,'inherit',inherit_option,'set',set_option) order by roleid,member,grantor) from pg_auth_members),
  'databaseRoleSettings',(select coalesce(jsonb_agg(to_jsonb(s) order by setdatabase,setrole),'[]'::jsonb) from pg_db_role_setting s),
  'sessionTimeouts',(select jsonb_agg(jsonb_build_object('name',name,'setting',setting,'source',source,'reset',reset_val) order by name) from pg_settings where name in ('statement_timeout','lock_timeout','idle_in_transaction_session_timeout','transaction_timeout'))
 );`));
}

test("PostgreSQL 17 account linking, scoped legacy APIs, unchanged People CAS, and revocation locks", { timeout: 180000 }, async context => {
 const inspected = await launch(["inspect", "--format", "{{json .}}", container], "").done;
 assert.equal(inspected.code, 0, inspected.error); const info = JSON.parse(inspected.output);
 assert.equal(info.Name, "/" + container); assert.equal(info.Config.Labels?.["hwasun.task"], taskLabel); assert.equal(info.Config.Image, image);
 assert.equal(info.HostConfig.NetworkMode, "none"); assert.equal(Object.keys(info.HostConfig.PortBindings ?? {}).length, 0);
 for (const option of ["rw", "noexec", "nosuid", "nodev", "size=256m"]) assert.ok(info.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]?.split(",").includes(option));
 assert.equal(Boolean(info.HostConfig.Privileged), false); assert.equal((info.HostConfig.Binds ?? []).length, 0); assert.equal((info.Mounts ?? []).length, 0);
 assert.match(await run("show server_version", "postgres"), /^17\./); assert.equal(await run("show data_directory", "postgres"), "/var/lib/postgresql/data");
 const guard = psql(undefined, "postgres"); guard.child.stdin.write("select pg_try_advisory_lock(193720713,17112026);select 'PEOPLE_GUARD_READY';\n");
 let createdRoles = false, createdDatabase = false;
 try {
  await ready(guard, "PEOPLE_GUARD_READY"); assert.equal(guard.output.split("\n")[0], "t", "Another test owns this fixture");
  assert.equal(await run(`select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','${executor}')`, "postgres"), "0", "Refuse existing fixture roles");
  await run(`begin;create role anon nologin;create role authenticated nologin;alter role authenticated set statement_timeout='8s';create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;commit;`, "postgres"); createdRoles = true;
  await run(`create database ${database} owner ${runner};`, "postgres"); createdDatabase = true;
  await run(`create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false,raw_user_meta_data jsonb);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter table auth.users enable row level security;alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;grant references on auth.users to ${runner};grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to ${runner} with grant option;create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
  await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${migration("protected_foundation_library")}`, database, runner);
  // Existing verified-Auth policy is a prerequisite deployed by foundation_member_enrollment.
  // Keep Auth owned by the separate non-login Auth owner throughout the new migration.
  await run(`grant usage on schema auth to ${executor};grant select(id,email_confirmed_at) on auth.users to ${executor};create policy foundation_verified_account_lookup on auth.users for select to ${executor} using(email_confirmed_at is not null);`);
  await run(migration("actual_document_library"), database, runner);
  await run(migration("operations_ledger"), database, runner);
  const names = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(name => /^\d{14}_people_directory\.sql$/.test(name));
  const useDraft = names.length === 0 && process.env.PEOPLE_DIRECTORY_DRAFT_TEST === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  assert.ok(names.length === 1 || useDraft, "Canonical People migration required except explicit local PEOPLE_DIRECTORY_DRAFT_TEST=1");
  const source = readFileSync(useDraft ? new URL("../supabase/people_directory.draft.sql", import.meta.url) : new URL("../supabase/migrations/" + names[0], import.meta.url), "utf8");
  context.diagnostic("People migration SHA256: " + createHash("sha256").update(source).digest("hex"));
  await run(source, database, runner);
  // The API timeout is confined to the checked public command wrapper. Apply
  // with the same non-superuser and compare all private/public function ACLs,
  // ownership, bodies, role settings and membership options before and after.
  const timeoutBefore = await timeoutBoundary(), timeoutSource = migrationOrLocalDraft("people_api_timeout", "PEOPLE_API_TIMEOUT_DRAFT_TEST");
  context.diagnostic("People API timeout migration SHA256: " + createHash("sha256").update(timeoutSource).digest("hex"));
  await run(timeoutSource, database, runner);
  const timeoutAfter = await timeoutBoundary(), signature = "portal_people_command(uuid,uuid,uuid,jsonb)";
  const wrapperBefore = timeoutBefore.functions.find(fn => fn.signature === signature), wrapperAfter = timeoutAfter.functions.find(fn => fn.signature === signature);
  assert.ok(wrapperBefore && wrapperAfter, "Public checked People command wrapper must exist");
  assert.deepEqual(wrapperAfter.config, [...(wrapperBefore.config ?? []), "statement_timeout=55s"]);
  wrapperAfter.config = wrapperBefore.config;
  assert.deepEqual(timeoutAfter, timeoutBefore, "API timeout migration must preserve ACLs, owners, private/Ops functions and role/global settings");
  const accessSource = migrationOrLocalDraft("account_access", "ACCOUNT_ACCESS_DRAFT_TEST");
  context.diagnostic("Account access migration SHA256: " + createHash("sha256").update(accessSource).digest("hex"));
  await run(accessSource, database, runner);
  // Match the managed production namespace boundary exactly: migrator retains
  // USAGE but cannot delegate it; the fixed executor has column SELECT + RLS.
  await run(`revoke grant option for usage on schema auth from ${runner} cascade;revoke usage on schema auth from ${executor};`);
  assert.equal(await run(`select has_schema_privilege('${executor}','auth','usage');`),'f');
  const namespaceFailure=await rejects(auth(owner)+`select public.portal_account_entry('${owner}');`, '42501');assert.match(namespaceFailure.error,/schema auth/);
  const authNamespaceBefore=await run("select nspacl::text from pg_namespace where nspname='auth';");
  const lookupSource=migrationOrLocalDraft("account_auth_lookup","ACCOUNT_AUTH_LOOKUP_DRAFT_TEST");
  context.diagnostic("Account Auth lookup migration SHA256: "+createHash("sha256").update(lookupSource).digest("hex"));
  await run(lookupSource,database,runner);
  assert.equal(await run("select nspacl::text from pg_namespace where nspname='auth';"),authNamespaceBefore);
  assert.equal(await run(`select has_schema_privilege('${executor}','auth','usage');`),'f');
  assert.equal(await run(`select has_schema_privilege('${runner}','auth','usage') and not has_schema_privilege('${runner}','auth','usage with grant option');`),'t');
  await rejects(auth(owner)+`select portal_private.access_auth_lookup('${owner}');`,'42501');
  // The Auth owner delegates only the extra DDL/column privileges available
  // to the production migrator. The API executor still has no Auth namespace.
  await run(`set role ${authOwner};grant trigger on auth.users to ${runner};grant select(raw_user_meta_data) on auth.users to ${runner} with grant option;`);
  const authAcl=await run("select nspacl::text from pg_namespace where nspname='auth'");
  const signupSource=migration("verified_signup_queue");
  await run(signupSource,database,runner);
  const rolePageSource=migration("role_page_access");
  await run(rolePageSource,database,runner);
  const beforePrivacy=await timeoutBoundary();
  const privateAcl="select nspacl::text from pg_namespace where nspname='portal_private'";
  const privateAclBefore=await run(privateAcl);
  const privacySource=migration("private_instructor_birth_dates");
  await run(privacySource,database,runner);
  const afterPrivacy=await timeoutBoundary();
  const projection="portal_private.people_read(uuid,uuid)";
  const beforeRead=beforePrivacy.functions.find(fn=>fn.signature===projection);
  const afterRead=afterPrivacy.functions.find(fn=>fn.signature===projection);
  assert.ok(beforeRead && afterRead);
  assert.notEqual(afterRead.body,beforeRead.body);
  afterRead.body=beforeRead.body;
  assert.deepEqual(afterPrivacy,beforePrivacy,"Only the private directory read body may change");
  assert.equal(await run(privateAcl),privateAclBefore);
  context.diagnostic("Instructor birth date privacy migration SHA256: "+createHash("sha256").update(privacySource).digest("hex"));
  context.diagnostic("Role-page migration SHA256: "+createHash("sha256").update(rolePageSource).digest("hex"));
  context.diagnostic("Verified signup queue migration SHA256: "+createHash("sha256").update(signupSource).digest("hex"));
  assert.equal(await run("select nspacl::text from pg_namespace where nspname='auth'"),authAcl);
  assert.equal(await run(`select has_schema_privilege('${executor}','auth','usage')`),'f');
  assert.equal(await run(`select has_table_privilege('authenticated','auth.users','select') or has_column_privilege('authenticated','auth.users','raw_user_meta_data','select')`),'f');
  const triggerAcl=json(await run(`select json_build_object('definer',p.prosecdef,'anon',has_function_privilege('anon',p.oid,'execute'),
    'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'))
    from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgrelid='auth.users'::regclass and t.tgname='access_verified_signup_queue'`));
  assert.deepEqual(triggerAcl,{definer:true,anon:false,authenticated:false,service:false});
  for(const proc of ["public.portal_account_entry(uuid,boolean)","public.portal_account_admin(uuid,uuid,boolean)"]) {
    assert.equal(await run(`select has_function_privilege('authenticated','${proc}','execute') and not has_function_privilege('anon','${proc}','execute') and not has_function_privilege('service_role','${proc}','execute')`),"t");
  }

  assert.equal(await run(`select rolcanlogin or rolbypassrls from pg_roles where rolname='${executor}'`), "f");
  assert.equal(await run(`select count(*) from pg_auth_members where roleid='${executor}'::regrole and member='${runner}'::regrole and (set_option or inherit_option)`), "0");
  const acls = JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'authenticated',has_function_privilege('authenticated',p.oid,'execute'),'grantable',has_function_privilege('authenticated',p.oid,'execute with grant option'),'public',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0))) from pg_proc p where p.proowner='${executor}'::regrole and (p.proname like 'people_%' or p.proname like 'portal_people_%');`));
  assert.ok(acls.length >= 2);
  for (const fn of acls) { assert.equal(fn.anon, false, fn.name); assert.equal(fn.service, false, fn.name); assert.equal(fn.public, false, fn.name); assert.equal(fn.grantable, false, fn.name); assert.equal(fn.authenticated, ["people_read", "people_command", "portal_people_read", "portal_people_command"].includes(fn.name), fn.name); }
  for (const table of ["records", "fields", "assignments", "requests", "audit", "imports"]) {
   assert.equal(await run(`select has_table_privilege('authenticated','public.portal_people_${table}','select,insert,update,delete') or has_table_privilege('anon','public.portal_people_${table}','select,insert,update,delete')`), "f", table);
   assert.equal(await run(`select relrowsecurity from pg_class where oid='public.portal_people_${table}'::regclass`), "t", table);
  }
  for (const table of ["requests", "audit", "imports"]) assert.equal(await run(`select has_table_privilege('${executor}','public.portal_people_${table}','update,delete')`), "f", `Immutable ${table}`);
  await run(`insert into auth.users(id,email_confirmed_at) values('${owner}',now()),('${writer}',now()),('${viewer}',now());insert into public.portal_projects(id,name) values('${project}','synthetic-project');insert into public.portal_memberships(project_id,user_id,role) values('${project}','${owner}','coordinator'),('${project}','${writer}','developer'),('${project}','${viewer}','developer');insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${project}','${writer}',false,'${owner}');`);
  await rejects(auth(viewer) + read(viewer), "42501"); await rejects(read(), "42501");
  await rejects(auth(viewer) + cmd(savePerson(randomUUID(), "instructor", person()), randomUUID(), viewer), "42501");
  await rejects(auth() + cmd(savePerson(randomUUID(), "instructor", person()), randomUUID(), owner), "42501");
  await run(`update public.portal_memberships set role='teacher' where project_id='${project}' and user_id='${viewer}';insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${viewer}',false,'${owner}');`);
  await rejects(auth(viewer) + read(viewer), "42501"); await rejects(auth(viewer) + cmd(savePerson(randomUUID(), "instructor", person()), randomUUID(), viewer), "42501");
  await run(`delete from public.portal_foundation_operators where project_id='${project}' and user_id='${viewer}';update public.portal_memberships set role='developer' where project_id='${project}' and user_id='${viewer}';`);
  const initial = await snapshot(); assert.equal(initial.contractVersion, "people-directory-1"); assert.equal(initial.projectId, project); assert.deepEqual(initial.people, []);

  // Existing Ops learner IDs remain authoritative. The virtual profile starts
  // at revision 0; the richer profile and its base are one atomic transaction.
  const learnerId = randomUUID(); await opsExecute(opsSave("learner", learnerId, learner({ name: "Synthetic legacy learner" })));
  await rejects(auth() + cmd(savePerson(learnerId, "instructor", person({ name: "Synthetic conflicting instructor UUID" }))), "23514");
  let oldLearner = (await snapshot()).people.find(row => row.id === learnerId);
  assert.equal(oldLearner.kind, "learner"); assert.equal(oldLearner.revision, 0); assert.equal(oldLearner.baseRevision, 1); assert.match(oldLearner.institutionNumber, /^HSL-/);
  const number = oldLearner.institutionNumber, learnerData = person({ name: "Synthetic enhanced learner", guardianRelationship: "Synthetic relationship", notes: "Synthetic profile note" });
  await execute(savePerson(learnerId, "learner", learnerData, 0, 1));
  let storedLearner = (await snapshot()).people.find(row => row.id === learnerId);
  assert.equal(storedLearner.revision, 1); assert.equal(storedLearner.baseRevision, 2); assert.equal(storedLearner.institutionNumber, number);
  assert.equal((await operations()).learners.find(row => row.id === learnerId).data.name, learnerData.name);
  await rejects(auth() + cmd(savePerson(learnerId, "learner", person({ name: "Stale profile" }), 0, 2)), "40001");
  await opsExecute(opsSave("learner", learnerId, learner({ institutionNumber: number, name: "Synthetic direct base edit", phone: "synthetic-phone", guardianName: "Synthetic guardian", status: "inactive", notes: "Synthetic authoritative note" }), 2));
  storedLearner = (await snapshot()).people.find(row => row.id === learnerId);
  assert.equal(storedLearner.data.name, "Synthetic direct base edit"); assert.equal(storedLearner.data.phone, "synthetic-phone"); assert.equal(storedLearner.data.notes, "Synthetic authoritative note"); assert.equal(storedLearner.data.status, "inactive");
  assert.equal(storedLearner.data.guardianRelationship, "Synthetic relationship"); assert.equal(storedLearner.revision, 1); assert.equal(storedLearner.baseRevision, 3);
  await rejects(auth() + cmd(savePerson(learnerId, "learner", learnerData, 1, 2)), "40001");
  assert.equal((await snapshot()).people.find(row => row.id === learnerId).revision, 1);
  assert.equal((await operations()).learners.find(row => row.id === learnerId).revision, 3);
  assert.equal(await run(`select count(*) from public.portal_operations_audit where project_id='${project}' and entity='learner' and id='${learnerId}'`), "3", "Failed profile/base CAS must not add a base audit revision");
  await execute(savePerson(learnerId, "learner", { ...storedLearner.data, status: "active" }, 1, 3));
  assert.equal((await snapshot()).people.find(row => row.id === learnerId).institutionNumber, number);

  // Definitions and data are typed on the server, including option changes.
  const textId = randomUUID(), numberId = randomUUID(), dateId = randomUUID(), choiceId = randomUUID(), boolId = randomUUID(), learnerFieldId = randomUUID();
  await execute(saveField(textId, field())); await execute(saveField(numberId, field({ label: "Synthetic count", type: "number" })));
  await execute(saveField(dateId, field({ label: "Synthetic date", type: "date" }))); await execute(saveField(choiceId, field({ label: "Synthetic option", type: "choice", choices: ["A", "B"] })));
  await execute(saveField(boolId, field({ label: "Synthetic flag", type: "boolean" }))); await execute(saveField(learnerFieldId, field({ kind: "learner", label: "Learner-only synthetic field" })));
  const instructorId = randomUUID(), teacherData = person({ name: "Synthetic instructor", specialty: "Synthetic specialty", extraValues: { [textId]: "Synthetic text", [numberId]: 3.5, [dateId]: "2026-11-11", [choiceId]: "A", [boolId]: true } });
  const replayId = randomUUID(), replayBody = savePerson(instructorId, "instructor", teacherData), first = await execute(replayBody, replayId);
  assert.equal(first.requestId, replayId); assert.equal(first.id, instructorId); assert.equal(first.revision, 1);
  await rejects(auth() + opsCmd(opsSave("learner", instructorId, learner({ name: "Synthetic conflicting old-client learner UUID" }))), "23514");
  assert.equal((await operations()).learners.some(row => row.id === instructorId), false);
  assert.deepEqual(await execute(replayBody, replayId), first);
  await rejects(auth() + cmd(savePerson(instructorId, "instructor", person({ name: "Changed body" })), replayId), "40001");
  await rejects(auth(owner) + cmd(replayBody, replayId, owner), "40001");
  await rejects(auth() + cmd(savePerson(instructorId, "instructor", { ...teacherData, extraValues: { [numberId]: "3.5" } }, 1)), "22023|23514");
  await rejects(auth() + cmd(savePerson(instructorId, "instructor", { ...teacherData, extraValues: { [dateId]: "2026-02-30" } }, 1)), "22023|23514");
  await rejects(auth() + cmd(savePerson(instructorId, "instructor", { ...teacherData, extraValues: { [learnerFieldId]: "wrong kind" } }, 1)), "22023|23514");
  await rejects(auth() + cmd(saveField(choiceId, field({ type: "choice", choices: ["B"] }), 1)), "22023|23514");
  await rejects(auth() + cmd(saveField(numberId, field({ type: "text" }), 1)), "22023|23514");
  assert.equal((await snapshot()).people.find(row => row.id === instructorId).revision, 1);
  await execute(saveField(choiceId, field({ label: "Renamed synthetic option", type: "choice", choices: ["A", "B"], active: false }), 1));
  assert.equal((await snapshot()).people.find(row => row.id === instructorId).data.extraValues[choiceId], "A");
  assert.equal(await run(`select count(*) from auth.users`), "3", "Directory records must not create authentication accounts");

  // Assignment uses stable person/program IDs and updates the existing Ops
  // record. Renaming a teacher propagates without destroying programme data.
  const programId = randomUUID(), programData = program({ title: "Synthetic linked class", room: "Synthetic room", capacity: 8, notes: "Retain synthetic programme details" });
  await opsExecute(opsSave("program", programId, programData));
  const assign = (expectedRevision, expectedProgramRevision, instructor = instructorId) => ({ type: "assignInstructor", programId, instructorId: instructor, expectedRevision, expectedProgramRevision, notes: "Synthetic assignment note" });
  await execute(assign(0, 1)); let linked = (await operations()).programs.find(row => row.id === programId);
  assert.equal(linked.data.instructorName, teacherData.name); assert.equal(linked.revision, 2); assert.equal(linked.data.room, programData.room); assert.equal(linked.data.capacity, 8);
  await rejects(auth() + cmd(assign(1, 1, null)), "40001");
  assert.equal((await snapshot()).assignments.find(row => row.programId === programId).instructorId, instructorId);
  const divergentProgramId = randomUUID(), divergentData = program({ title: "Synthetic old-client edited class" });
  await opsExecute(opsSave("program", divergentProgramId, divergentData));
  await execute({ type: "assignInstructor", programId: divergentProgramId, instructorId, expectedRevision: 0, expectedProgramRevision: 1, notes: "" });
  await opsExecute(opsSave("program", divergentProgramId, { ...divergentData, instructorName: "Synthetic manually changed name" }, 2));
  const renamed = { ...teacherData, name: "Synthetic renamed instructor" }, renameReceipt = await execute(savePerson(instructorId, "instructor", renamed, 1));
  assert.ok(renameReceipt.unresolved >= 1, "A manual old-client change must be reported instead of overwritten");
  linked = (await operations()).programs.find(row => row.id === programId);
  assert.equal(linked.data.instructorName, renamed.name); assert.equal(linked.revision, 3); assert.equal(linked.data.notes, programData.notes); assert.equal(linked.data.room, programData.room);
  assert.equal((await operations()).programs.find(row => row.id === divergentProgramId).data.instructorName, "Synthetic manually changed name");

  // Identical names do not join identities; legacy source IDs (not Auth IDs)
  // map import links. Masked source phone never becomes a contact phone.
  const importedProgramId = randomUUID(), manualProgramId = randomUUID(), inactiveProgramId = randomUUID();
  await opsExecute(opsSave("program", importedProgramId, program({ sourceId: "synthetic-program-a", title: "Synthetic import class" })));
  await opsExecute(opsSave("program", manualProgramId, program({ sourceId: "synthetic-program-manual", instructorName: "Synthetic manually entered teacher" })));
  await opsExecute(opsSave("program", inactiveProgramId, program({ sourceId: "synthetic-program-inactive", active: false })));
  const payload = { system: "hamkke-baeum-platform", sourceRevision: 7, extractedAt: "2026-11-11T00:00:00.000Z", people: [
   { sourceId: "legacy-teacher-a", kind: "instructor", data: person({ name: "Synthetic duplicate name" }), maskedPhone: "***-synthetic" },
   { sourceId: "legacy-teacher-b", kind: "instructor", data: person({ name: "Synthetic duplicate name" }), maskedPhone: "" },
   { sourceId: "legacy-learner-a", kind: "learner", data: person({ name: "Synthetic source learner" }), maskedPhone: "" },
   { sourceId: "legacy-learner-inactive", kind: "learner", data: person({ name: "Synthetic inactive source learner", status: "inactive" }), maskedPhone: "" }
  ], assignments: [{ sourceProgramId: "synthetic-program-a", sourceInstructorId: "legacy-teacher-a" }, { sourceProgramId: "synthetic-program-manual", sourceInstructorId: "legacy-teacher-b" }, { sourceProgramId: "missing-synthetic-program", sourceInstructorId: "legacy-teacher-a" }], enrollments: [
   { sourceProgramId: "synthetic-program-a", sourceLearnerId: "legacy-learner-a" },
   { sourceProgramId: "synthetic-program-a", sourceLearnerId: "legacy-learner-inactive" }, { sourceProgramId: "synthetic-program-inactive", sourceLearnerId: "legacy-learner-a" }, { sourceProgramId: "synthetic-program-a", sourceLearnerId: "missing-synthetic-learner" }
  ] };
  const importRequestId = randomUUID(), importBody = { type: "importPeople", payload }, importedReceipt = await execute(importBody, importRequestId);
  assert.equal(importedReceipt.imported, 4); assert.equal(importedReceipt.unresolved, 5); assert.deepEqual(await execute(importBody, importRequestId), importedReceipt);
  const afterImport = await snapshot(), sourceTeachers = afterImport.people.filter(row => row.kind === "instructor" && row.source);
  assert.equal(sourceTeachers.length, 2); assert.notEqual(sourceTeachers[0].id, sourceTeachers[1].id);
  const sourceTeacher = sourceTeachers.find(row => row.source.id === "legacy-teacher-a"), sourceLearner = afterImport.people.find(row => row.source?.id === "legacy-learner-a");
  assert.equal(sourceTeacher.data.phone, ""); assert.equal(sourceTeacher.source.maskedPhone, "***-synthetic"); assert.equal(sourceTeacher.source.revision, 7); assert.match(sourceTeacher.source.importedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(await run(`select abs(extract(epoch from(now()-(source->>'importedAt')::timestamptz)))<60 from public.portal_people_records where project_id='${project}' and id='${sourceTeacher.id}'`), "t", "Import timestamp must come from the server clock");
  const importSummary = afterImport.imports.find(row => row.requestId === importRequestId);
  assert.equal(importSummary.instructors, 2); assert.equal(importSummary.learners, 2); assert.equal(importSummary.assignments, 1); assert.equal(importSummary.enrollments, 1); assert.equal(importSummary.unresolved, 5);
  assert.equal(afterImport.assignments.find(row => row.programId === importedProgramId).instructorId, sourceTeacher.id);
  assert.equal((await operations()).programs.find(row => row.id === manualProgramId).data.instructorName, "Synthetic manually entered teacher");
  const importedEnrollments = (await operations()).enrollments.filter(row => row.data.programId === importedProgramId);
  assert.equal(importedEnrollments.length, 1); assert.equal(importedEnrollments[0].data.learnerId, sourceLearner.id); assert.equal(importedEnrollments[0].data.status, "active"); assert.equal(importedEnrollments[0].data.assignedFrom, ""); assert.equal(importedEnrollments[0].data.assignedTo, "");
  await execute(savePerson(sourceTeacher.id, "instructor", { ...sourceTeacher.data, name: "Synthetic locally edited import" }, sourceTeacher.revision));
  const rerun = await execute({ type: "importPeople", payload: { ...payload, sourceRevision: 8 } }); assert.equal(rerun.imported, 0);
  const retainedImport = (await snapshot()).people.find(row => row.id === sourceTeacher.id);
  assert.equal(retainedImport.data.name, "Synthetic locally edited import"); assert.equal(retainedImport.source.revision, 7);
  assert.equal((await operations()).enrollments.filter(row => row.data.programId === importedProgramId).length, 1);
  assert.equal((await snapshot()).imports.length, 2);
  await rejects(auth() + cmd({ type: "importPeople", payload: { ...payload, people: [{ ...payload.people[0], password: "synthetic-forbidden-field" }] } }), "22023|23514");

  // Two independent sessions prove stale writers cannot both commit.
  const holder = psql(undefined), app = "people-cas-" + suffix;
  holder.child.stdin.write("begin;" + auth(writer, app + "-holder") + cmd(savePerson(instructorId, "instructor", { ...renamed, name: "Synthetic winning writer" }, 2)) + "select 'PEOPLE_CAS_READY';\n");
  await ready(holder, "PEOPLE_CAS_READY"); const loser = psql(auth(writer, app) + cmd(savePerson(instructorId, "instructor", { ...renamed, name: "Synthetic losing writer" }, 2)));
  await waitLock(app, loser); holder.child.stdin.end("commit;\n");
  const [won, lost] = await Promise.all([holder.done, loser.done]); assert.equal(won.code, 0, won.error); assert.equal(lost.code, 3); assert.match(lost.error, /40001/);
  assert.equal((await snapshot()).people.find(row => row.id === instructorId).data.name, "Synthetic winning writer");
  assert.equal(await run(`select count(*) from public.portal_people_audit where project_id='${project}' and entity='instructor' and id='${instructorId}'`), "3");

  // A committed revocation wins against both read and command authorization,
  // even when the request started while the old row existed in another session.
  for (const table of ["portal_memberships", "portal_foundation_operators"]) {
   const revoker = psql(undefined), revokeApp = "people-revoke-" + (table === "portal_memberships" ? "member" : "operator") + "-" + suffix;
   revoker.child.stdin.write(`begin;delete from public.${table} where project_id='${project}' and user_id='${writer}';select 'PEOPLE_REVOKE_READY';\n`); await ready(revoker, "PEOPLE_REVOKE_READY");
   const denied = psql(auth(writer, revokeApp) + cmd(savePerson(randomUUID(), "instructor", person()))); await waitLock(revokeApp, denied);
   const readApp = revokeApp + "-read", deniedRead = psql(auth(writer, readApp) + read()); await waitLock(readApp, deniedRead);
   revoker.child.stdin.end("commit;\n"); const [deleted, rejected, readRejected] = await Promise.all([revoker.done, denied.done, deniedRead.done]); assert.equal(deleted.code, 0, deleted.error);
   for (const result of [rejected, readRejected]) { assert.equal(result.code, 3); assert.match(result.error, /42501/); } await restoreWriter();
  }
  // Conversely authorization locks remain held until a blocked command ends.
  const recordHolder = psql(undefined), writeApp = "people-authorized-" + suffix, deleteApp = "people-after-" + suffix;
  recordHolder.child.stdin.write(`begin;select id from public.portal_people_records where project_id='${project}' and id='${instructorId}' for update;select 'PEOPLE_RECORD_READY';\n`); await ready(recordHolder, "PEOPLE_RECORD_READY");
  const writing = psql(auth(writer, writeApp) + cmd(savePerson(instructorId, "instructor", { ...renamed, name: "Synthetic last authorized write" }, 3))); await waitLock(writeApp, writing);
  const deleting = psql(`set application_name=${q(deleteApp)};delete from public.portal_memberships where project_id='${project}' and user_id='${writer}';`); await waitLock(deleteApp, deleting);
  recordHolder.child.stdin.end("commit;\n"); for (const result of await Promise.all([recordHolder.done, writing.done, deleting.done])) assert.equal(result.code, 0, result.error);
  await rejects(auth() + read(), "42501");
  await restoreWriter();
  await accountScenarios(context);
  await verifiedSignupRaces(context);
  await rolePageRaces(context);
  await personalPageRaces(context);
 } finally {
  for (const child of children) if (child !== guard.child && child.exitCode === null) child.kill("SIGTERM");
  if (createdDatabase) await run(`drop database if exists ${database} with (force);`, "postgres");
  if (createdRoles) await run(`drop role if exists ${executor};drop role if exists portal_document_executor;drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`, "postgres");
  guard.child.stdin.end("select pg_advisory_unlock(193720713,17112026);\n"); await guard.done;
 }
});

const accessCmd=(value,requestId=randomUUID(),actor=owner,pid=project)=>`select public.portal_account_command(${pid===null?'null':q(pid)}::uuid,${q(actor)}::uuid,${q(requestId)}::uuid,${q(JSON.stringify(value))}::jsonb);`;
const none=()=>Object.fromEntries(["programs","learners","enrollments","instructors","inventory","documents"].map(c=>[c,{read:false,write:false,delete:false}]));
async function accessExecute(value,requestId=randomUUID(),actor=owner,pid=project){return json(await run(auth(actor)+accessCmd(value,requestId,actor,pid)));}
async function accountScenarios(context){
 const target=randomUUID(),staff=randomUUID();
 await run(`insert into auth.users(id,email,email_confirmed_at) values('${target}','synthetic-teacher@example.invalid',now()),('${staff}','synthetic-staff@example.invalid',now());`);
 await accessExecute({type:'configureInstitution',expectedRevision:0,code:'synthetic-institute',label:'Synthetic institute',enabled:true});
 const teacherId=randomUUID(),programId=randomUUID();
 await execute(savePerson(teacherId,'instructor',person({name:'Unique synthetic teacher',phone:'010-0000-1234'})));
 await opsExecute(opsSave('program',programId,program()));
 await execute({type:'assignInstructor',programId,instructorId:teacherId,expectedRevision:0,expectedProgramRevision:1,notes:''});
 const body={type:'requestLink',institutionCode:'synthetic-institute',name:'Unique synthetic teacher',phone:'01000001234'},requestId=randomUUID();
 const receipt=await accessExecute(body,requestId,target,null);assert.deepEqual(await accessExecute(body,requestId,target,null),receipt);
 const own=json(await run(auth(target)+`select public.portal_account_entry('${target}');`));assert.equal(own.projects.length,0);assert.equal(own.requests.length,1);assert.equal('candidateIds' in own.requests[0],false);
 await rejects(auth(target)+`select public.portal_account_admin('${project}','${target}');`,'42501');
 await accessExecute({type:'approveLink',requestId:receipt.id,expectedRevision:1,instructorId:teacherId,expectedInstructorRevision:1,expectedAccountRevision:0});
 assert.equal(await run(`select count(*) from public.portal_memberships where user_id='${target}';`),'0');
 await rejects(`insert into public.portal_memberships values('${project}','${target}','reviewer');`,'23514');
 await rejects(auth(target)+read(target),'42501');await rejects(auth(target)+`select public.portal_document_read('${project}','${target}',null);`,'42501');
 const teaching=json(await run(auth(target)+`select public.portal_teacher_programs('${project}','${target}');`));assert.deepEqual(teaching.programs.map(p=>p.id),[programId]);
 const documentId=randomUUID(),documentVersion=randomUUID(),path=`${project}/${owner}/${documentId}/${documentVersion}`,metadata={bundleId:'programs',programId,title:'Synthetic assigned document',documentKind:'ledger',visibility:'teaching'};
 await run(`begin;insert into public.portal_foundation_uploads(id,project_id,item_id,actor_id,expected_revision,filename,mime,size,sha256,metadata,path,status) values('${documentVersion}','${project}','${documentId}','${owner}',0,'synthetic.pdf','application/pdf',1,repeat('a',64),${q(JSON.stringify(metadata))},${q(path)},'committed');insert into public.portal_foundation_items(project_id,id,filename,mime,size,revision,original_version_id,current_version_id,metadata,created_by) values('${project}','${documentId}','synthetic.pdf','application/pdf',1,1,'${documentVersion}','${documentVersion}',${q(JSON.stringify(metadata))},'${owner}');insert into public.portal_foundation_versions(project_id,item_id,id,version,filename,mime,size,sha256,path,metadata,created_by) values('${project}','${documentId}','${documentVersion}',1,'synthetic.pdf','application/pdf',1,repeat('a',64),${q(path)},${q(JSON.stringify(metadata))},'${owner}');insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-foundation',${q(path)},'${owner}','{}');commit;`);
 assert.equal((await run(auth(target)+`select count(*) from storage.objects where bucket_id='hwasun-foundation' and name=${q(path)};`)).split('\n').at(-1),'1');
 for(const update of ["banned_until=now()+interval '1 day'",'deleted_at=now()','is_anonymous=true']){
  await run(`update auth.users set ${update} where id='${target}';`);
  assert.equal((await run(auth(target)+`select count(*) from storage.objects where bucket_id='hwasun-foundation' and name=${q(path)};`)).split('\n').at(-1),'0');
  await run(`update auth.users set banned_until=null,deleted_at=null,is_anonymous=false where id='${target}';`);
 }
 // Model the lifecycle's retained instructor ID on revocation. Neither direct
 // activation nor suspended/staff detours can bypass fresh request approval.
 await run(`begin;update public.portal_access_accounts set status='revoked',revision=revision+1 where project_id='${project}' and user_id='${target}';insert into public.portal_access_audit(project_id,entity,id,revision,data,actor_id,request_id) select project_id,'account',user_id,revision,to_jsonb(a),'${owner}','${randomUUID()}' from public.portal_access_accounts a where project_id='${project}' and user_id='${target}';commit;`);
 for(const status of ['active','suspended']) await rejects(auth(owner)+accessCmd({type:'saveAccount',userId:target,expectedRevision:2,name:'Synthetic teacher',kind:'instructor',status,instructorId:teacherId,permissions:own.projects[0]?.permissions??Object.fromEntries(Object.entries(none()).map(([c,a])=>[c,{...a,read:['programs','enrollments','documents'].includes(c)}]))}),'23514');
 const renewed=await accessExecute(body,randomUUID(),target,null);await accessExecute({type:'approveLink',requestId:renewed.id,expectedRevision:1,instructorId:teacherId,expectedInstructorRevision:1,expectedAccountRevision:2});
 const permissions=none();permissions.instructors={read:true,write:true,delete:false};
 await accessExecute({type:'saveAccount',userId:staff,expectedRevision:0,name:'Synthetic scoped editor',kind:'staff',status:'active',instructorId:null,permissions});
 const scoped=json(await run(auth(staff)+read(staff)));assert.ok(scoped.people.every(p=>p.kind==='instructor'));assert.deepEqual(json(await run(auth(staff)+`select public.portal_operations_read('${project}','${staff}');`)).learners,[]);
 await rejects(auth(staff)+opsCmd(opsSave('program',programId,program(),2),randomUUID(),staff),'42501');
 // The checked admin command holds project lock before updating the managed row.
 // A later teacher read waits and observes revocation instead of stale permissions.
 const held=psql(undefined),app='access-revoke-'+suffix;
 held.child.stdin.write(`begin;${auth(owner)}${accessCmd({type:'unlinkAccount',userId:target,expectedRevision:3})}select 'ACCESS_REVOKE_READY';\n`);await ready(held,'ACCESS_REVOKE_READY');
 const denied=psql(auth(target,app)+`select public.portal_teacher_programs('${project}','${target}');`);await waitLock(app,denied);held.child.stdin.end('commit;\n');const [revoked,after]=await Promise.all([held.done,denied.done]);assert.equal(revoked.code,0,revoked.error);assert.equal(after.code,3);assert.match(after.error,/42501/);
 // The actor's old write category must be checked before an old request receipt is returned.
 const writeId=randomUUID(),personId=randomUUID(),birthDate='1974-05-06',write=savePerson(personId,'instructor',person({name:'Scoped synthetic original',birthDate}));
 await execute(write,writeId,staff);
 const instructorBirthDate = async actor => json(await run(auth(actor)+read(actor))).people.find(row=>row.id===personId).data.birthDate;
 assert.equal(await instructorBirthDate(staff),birthDate);
 permissions.instructors.write=false;
 await accessExecute({type:'saveAccount',userId:staff,expectedRevision:1,name:'Synthetic scoped reader',kind:'staff',status:'active',instructorId:null,permissions});
 assert.equal(await instructorBirthDate(staff),'');
 assert.equal(await instructorBirthDate(owner),birthDate);
 await rejects(auth(staff)+cmd(write,writeId,staff),'42501');
 const acls=JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'authenticated',has_function_privilege('authenticated',p.oid,'execute'))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and (p.proname like 'access_%' or p.proname='ops_apply')) or (n.nspname='public' and p.proname in ('portal_account_entry','portal_account_admin','portal_account_command','portal_teacher_programs'));`));
 const exposed=new Set(['access_signup_entry','access_signup_admin','access_signup_command','access_entry','access_admin_read','access_command','access_teacher_programs','portal_account_entry','portal_account_admin','portal_account_command','portal_teacher_programs']);
 for(const f of acls){assert.equal(f.anon,false,f.name);assert.equal(f.service,false,f.name);assert.equal(f.authenticated,exposed.has(f.name),f.name);}
 assert.equal(await run(`select count(*) from public.portal_access_audit where project_id='${project}' and entity='account' and id='${target}';`),'4');
 context.diagnostic('Approved identity link, private source candidate, scoped legacy API, exact replay, and independent revocation checks passed.');
}

async function verifiedSignupRaces(context) {
 const applicant=randomUUID();
 const metadata=JSON.stringify({onboarding_profile:{schemaVersion:1,kind:"staff",name:"SYNTHETIC VERIFIED SIGNUP",phone:"01000001234",institutionCode:"synthetic-institute"}});
 await run(`set role ${authOwner};insert into auth.users(id,email,raw_user_meta_data) values('${applicant}','synthetic-queue@example.invalid',${q(metadata)}::jsonb);`);
 const requests=`select count(*) from public.portal_access_link_requests where user_id='${applicant}';`;
 assert.equal(await run(requests),"0");
 // Two independent Auth confirmation writes meet on the same Auth row. Neither
 // needs an authenticated client callback to create the one pending request.
 const first=psql(undefined),secondApp="queue-confirm-"+suffix;
 first.child.stdin.write(`begin;set role ${authOwner};update auth.users set email_confirmed_at=now() where id='${applicant}';select 'SIGNUP_CONFIRM_READY';\n`);
 await ready(first,"SIGNUP_CONFIRM_READY");
 const second=psql(`set application_name=${q(secondApp)};set role ${authOwner};update auth.users set email_confirmed_at=email_confirmed_at where id='${applicant}';`);
 await waitLock(secondApp,second);first.child.stdin.end("commit;\n");
 for(const result of await Promise.all([first.done,second.done])) assert.equal(result.code,0,result.error);
 assert.equal(await run(requests),"1");
 const queue=async()=>json(await run(auth(owner)+`select public.portal_account_admin('${project}','${owner}',true);`));
 const row=(await queue()).requests.find(request=>request.userId===applicant);
 assert.ok(row);assert.equal(row.signupKind,"staff");assert.equal(row.status,"pending");
 const own=()=>run(auth(applicant)+`select public.portal_account_entry('${applicant}',true);`).then(json);
 assert.deepEqual((await own()).projects,[]);
 await rejects(auth(applicant)+`select public.portal_account_admin('${project}','${applicant}',true);`,"42501");
 // Reject wins this decision. An approval on a stale request waits, fails,
 // and cannot activate the applicant or replace the final decision.
 const reject={type:"rejectSignup",requestId:row.id,expectedRevision:1,reason:"SYNTHETIC REVIEW"};
 const approve={type:"approveSignup",requestId:row.id,expectedRevision:1,preset:"education",instructorId:null,expectedInstructorRevision:null,expectedAccountRevision:0};
 const reviewer=psql(undefined),otherApp="queue-review-"+suffix;
 reviewer.child.stdin.write(`begin;${auth(owner)}${accessCmd(reject)}select 'SIGNUP_REJECT_READY';\n`);
 await ready(reviewer,"SIGNUP_REJECT_READY");
 const queued=psql(auth(owner,otherApp)+accessCmd(approve));
 await waitLock(otherApp,queued);reviewer.child.stdin.end("commit;\n");
 const [winner,loser]=await Promise.all([reviewer.done,queued.done]);assert.equal(winner.code,0,winner.error);
 assert.equal(loser.code,3,loser.output);assert.match(loser.error,/40001|23514/);
 await run(`set role ${authOwner};update auth.users set raw_user_meta_data=raw_user_meta_data where id='${applicant}';`);
 const after=await own();assert.equal(after.requests.length,1);assert.equal(after.requests[0].status,"rejected");assert.deepEqual(after.projects,[]);
 assert.equal((await queue()).accounts.some(account=>account.userId===applicant),false);
 assert.equal(await run(`select count(*) from public.portal_memberships where user_id='${applicant}'`),"0");
 // A profile was confirmed while its indicated institution was unavailable.
 // Two tabs opening the first eligible entry snapshot reconcile the same row.
 const recovered=randomUUID(), lateCode="synthetic-late";
 const lateProfile=JSON.stringify({onboarding_profile:{schemaVersion:1,kind:"volunteer",name:"SYNTHETIC RECOVERY",phone:"01000006789",institutionCode:lateCode}});
 await run(`set role ${authOwner};insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values('${recovered}','synthetic-recovery@example.invalid',now(),${q(lateProfile)}::jsonb);`);
 const count=`select count(*) from public.portal_access_link_requests where user_id='${recovered}';`;
 assert.equal(await run(count),"0");
 const currentRevision=(await queue()).institution.revision;
 await accessExecute({type:"configureInstitution",expectedRevision:currentRevision,code:lateCode,label:"SYNTHETIC RECOVERY INSTITUTE",enabled:true});
 const entry=`select public.portal_account_entry('${recovered}',true);`, opener=psql(undefined), refreshApp="queue-entry-"+suffix;
 opener.child.stdin.write(`begin;${auth(recovered)}${entry}select 'SIGNUP_ENTRY_READY';
`);
 await ready(opener,"SIGNUP_ENTRY_READY");
 const refresh=psql(auth(recovered,refreshApp)+entry);
 await waitLock(refreshApp,refresh);opener.child.stdin.end("commit;\n");
 const opened=await Promise.all([opener.done,refresh.done]);
 for(const result of opened) {assert.equal(result.code,0,result.error);assert.equal(json(result.output).requests.length,1);}
 assert.equal(await run(count),"1");
 context.diagnostic("Concurrent verified signup delivery and conflicting approval decisions preserved a single reviewed request.");
}

async function rolePageRaces(context) {
  const readPages=() => run(auth(owner)+`select public.portal_role_page_read('${project}','${owner}');`).then(json);
  const change=(role,pages,revision) => ({type:"saveRolePages",role,allowedPages:pages,expectedRevision:revision});
  const save=(body,requestId=randomUUID()) => `select public.portal_role_page_command('${project}','${owner}','${requestId}',${q(JSON.stringify(body))}::jsonb);`;
  assert.equal((await readPages()).revision,0);
  const request=randomUUID(), body=change("staff",["education-programs"],0);
  const winner=psql(undefined);
  winner.child.stdin.write(auth(owner)+"begin;"+save(body,request)+"select 'PAGE_SAVE_READY';\n");
  await ready(winner,"PAGE_SAVE_READY");
  const staleApp="page-stale-"+suffix, replayApp="page-replay-"+suffix;
  const stale=psql(auth(owner,staleApp)+save(change("education",[],0)));
  const replay=psql(auth(owner,replayApp)+save(body,request));
  await Promise.all([waitLock(staleApp,stale),waitLock(replayApp,replay)]);
  winner.child.stdin.end("commit;\n");
  const [selected,lost,retried]=await Promise.all([winner.done,stale.done,replay.done]);
  assert.equal(selected.code,0,selected.error);
  assert.equal(lost.code,3,lost.output); assert.match(lost.error,/40001/);
  assert.equal(retried.code,0,retried.error);
  assert.deepEqual(json(retried.output),json(await run(auth(owner)+save(body,request))));
  const committed=await readPages();
  assert.equal(committed.revision,1);
  assert.deepEqual(committed.roles.find(row=>row.role==="staff").allowedPages,["education-programs"]);
  assert.equal(committed.roles.find(row=>row.role==="education").allowedPages,null);

  const abandoned=psql(undefined);
  abandoned.child.stdin.write(auth(owner)+"begin;"+save(change("staff",null,1))+"select 'PAGE_ROLLBACK_READY';\n");
  await ready(abandoned,"PAGE_ROLLBACK_READY");
  const nextApp="page-after-rollback-"+suffix;
  const next=psql(auth(owner,nextApp)+save(change("education",[],1)));
  await waitLock(nextApp,next);
  abandoned.child.stdin.end("rollback;\n");
  const [rolledBack,accepted]=await Promise.all([abandoned.done,next.done]);
  assert.equal(rolledBack.code,0,rolledBack.error); assert.equal(accepted.code,0,accepted.error);
  const final=await readPages();
  assert.equal(final.revision,2);
  assert.deepEqual(final.roles.find(row=>row.role==="staff").allowedPages,["education-programs"]);
  assert.deepEqual(final.roles.find(row=>row.role==="education").allowedPages,[]);
  // An already confirmed write cannot be replayed as an administrator after
  // that account has lost the approving operator grant in another session.
  const revoker=psql(undefined);
  revoker.child.stdin.write(`begin;update public.portal_foundation_operators set can_approve=false where project_id='${project}' and user_id='${owner}';select 'PAGE_REVOKE_READY';\n`);
  await ready(revoker,"PAGE_REVOKE_READY");
  const revokedApp="page-revoked-"+suffix;
  const afterRevocation=psql(auth(owner,revokedApp)+save(body,request));
  await waitLock(revokedApp,afterRevocation);
  revoker.child.stdin.end("commit;\n");
  const [committedRevoke,denied]=await Promise.all([revoker.done,afterRevocation.done]);
  assert.equal(committedRevoke.code,0,committedRevoke.error);
  assert.equal(denied.code,3,denied.output); assert.match(denied.error,/42501/);
  const restricted=await readPages();
  assert.equal(restricted.revision,2); assert.equal(restricted.canManage,false);
  assert.equal("roles" in restricted,false);
  context.diagnostic("Verified concurrent role-page saves, same-request retry, conflict, rollback and administrator revocation using independent PostgreSQL sessions.");
}

async function personalPageRaces(context) {
  // Upgrade the policy already modified by the two real V1 sessions above.
  const source=migration("personal_page_permissions");
  await run(source,database,runner);
  await run(`update public.portal_foundation_operators set can_approve=true where project_id='${project}' and user_id='${owner}'`);
  const readPages=user=>run(auth(user)+`select public.portal_role_page_read_v2('${project}','${user}');`).then(json);
  const upgraded=await readPages(owner);
  assert.equal(upgraded.roles.length,8);
  assert.equal(upgraded.revision,2);
  assert.deepEqual(upgraded.roles.find(row=>row.role==="staff").allowedPages,["education-programs"]);
  assert.deepEqual(upgraded.roles.find(row=>row.role==="education").allowedPages,[]);

  const target=randomUUID(), permissions=none();
  permissions.programs.read=true;
  permissions.inventory.read=true;
  await run(`insert into auth.users(id,email,email_confirmed_at) values('${target}','synthetic-pages@example.invalid',now())`);
  await accessExecute({type:"saveAccount",userId:target,expectedRevision:0,name:"Synthetic pages",kind:"staff",status:"active",instructorId:null,permissions});
  const request=randomUUID();
  const add={type:"savePersonPages",userId:target,extraPages:["operations-inventory"],expectedRevision:2,expectedAccountRevision:1};
  const change=(body,id) => `select public.portal_role_page_command_v2('${project}','${owner}','${id}',${q(JSON.stringify(body))}::jsonb);`;
  const hold=psql(undefined);
  hold.child.stdin.write(auth(owner)+"begin;"+change(add,request)+"select 'EXTRA_SAVE_READY';\n");
  await ready(hold,"EXTRA_SAVE_READY");
  const replayApp="extra-retry-"+suffix, staleApp="extra-stale-"+suffix;
  const replay=psql(auth(owner,replayApp)+change(add,request));
  const stale=psql(auth(owner,staleApp)+change({...add,extraPages:[]},randomUUID()));
  await Promise.all([waitLock(replayApp,replay),waitLock(staleApp,stale)]);
  hold.child.stdin.end("commit;\n");
  const [winner,retried,conflict]=await Promise.all([hold.done,replay.done,stale.done]);
  assert.equal(winner.code,0,winner.error);
  assert.equal(retried.code,0,retried.error);
  assert.deepEqual(json(retried.output),json(winner.output));
  assert.equal(conflict.code,3,conflict.output);
  assert.match(conflict.error,/40001/);
  const first=await readPages(target);
  assert.deepEqual([...first.allowedPages].sort(),["education-programs","operations-inventory"]);
  const revoking=psql(undefined), waiterApp="extra-read-"+suffix;
  revoking.child.stdin.write(auth(owner)+"begin;"+change({...add,extraPages:[],expectedRevision:3},randomUUID())+"select 'EXTRA_REVOKE_READY';\n");
  await ready(revoking,"EXTRA_REVOKE_READY");
  const reading=psql(auth(target,waiterApp)+`select public.portal_role_page_read_v2('${project}','${target}');`);
  await waitLock(waiterApp,reading);
  revoking.child.stdin.end("commit;\n");
  const [revoked,after]=await Promise.all([revoking.done,reading.done]);
  assert.equal(revoked.code,0,revoked.error);
  assert.equal(after.code,0,after.error);
  assert.deepEqual(json(after.output).allowedPages,["education-programs"]);
  context.diagnostic("Verified personal pages preserve V1 policies, concurrent write isolation, idempotent retries and immediate revocation.");
  const exceptions=migration("individual_page_exceptions");
  await run(exceptions,database,runner);
  const v3=(body,id) => `select public.portal_role_page_command_v3('${project}','${owner}','${id}',${q(JSON.stringify(body))}::jsonb);`;
  const readV3=`select public.portal_role_page_read_v3('${project}','${target}');`;
  const extra={...add,extraPages:["settings-access"],expectedRevision:4}, key=randomUUID();
  const writing=psql(undefined);
  writing.child.stdin.write(auth(owner)+"begin;"+v3(extra,key)+"select 'EXCEPTION_READY';\n");
  await ready(writing,"EXCEPTION_READY");
  const staleV2App="stale-v2-"+suffix, retryV3App="retry-v3-"+suffix;
  const staleV2=psql(auth(owner,staleV2App)+change({...extra,extraPages:[]},randomUUID()));
  const retryV3=psql(auth(owner,retryV3App)+v3(extra,key));
  await Promise.all([waitLock(staleV2App,staleV2),waitLock(retryV3App,retryV3)]);
  writing.child.stdin.end("commit;\n");
  const [authorized,staleClient,replayed]=await Promise.all([writing.done,staleV2.done,retryV3.done]);
  assert.equal(authorized.code,0,authorized.error);
  assert.equal(staleClient.code,3,staleClient.output);assert.match(staleClient.error,/40001/);
  assert.equal(replayed.code,0,replayed.error);
  assert.deepEqual(json(replayed.output),json(authorized.output));
  await run(auth(owner)+change({...extra,expectedRevision:5,extraPages:[]},randomUUID()));
  const v3Target=json(await run(auth(target)+readV3));
  assert.equal(v3Target.canManage,false);
  assert.deepEqual(v3Target.personalPages,["settings-access"]);
  assert.ok(v3Target.allowedPages.includes("settings-access"));
  assert.ok(!(await readPages(target)).allowedPages.includes("settings-access"));
  await rejects(auth(target)+`select public.portal_account_admin('${project}','${target}');`,"42501");
  const removal=psql(undefined), lastReadApp="after-v3-revoke-"+suffix;
  removal.child.stdin.write(auth(owner)+"begin;"+v3({...extra,expectedRevision:6,extraPages:[]},randomUUID())+"select 'V3_REVOKE_READY';\n");
  await ready(removal,"V3_REVOKE_READY");
  const lastRead=psql(auth(target,lastReadApp)+readV3);
  await waitLock(lastReadApp,lastRead);
  removal.child.stdin.end("commit;\n");
  const [removed,readAfter]=await Promise.all([removal.done,lastRead.done]);
  assert.equal(removed.code,0,removed.error);
  assert.equal(readAfter.code,0,readAfter.error);
  assert.deepEqual(json(readAfter.output).personalPages,[]);
  assert.ok(!json(readAfter.output).allowedPages.includes("settings-access"));
  context.diagnostic("Verified V3 exceptions are scope-limited, survive older client saves and disappear immediately when revoked. Migration SHA256: "+createHash("sha256").update(exceptions).digest("hex"));
  await roleExceptionRaces(context,target);
}

async function roleExceptionRaces(context,target) {
  const source=migration("role_page_exceptions");
  await run(source,database,runner);
  const readV4=`select public.portal_role_page_read_v4('${project}','${target}');`;
  const revision=json(await run(auth(target)+readV4)).revision;
  const command=(version,body,id) => `select public.portal_role_page_command_v${version}('${project}','${owner}','${id}',${q(JSON.stringify(body))}::jsonb);`;
  const grant={type:"saveRolePages",role:"staff",allowedPages:["education-programs","settings-access"],roleExceptionPages:["settings-access"],expectedRevision:revision};
  const grantKey=randomUUID(), holding=psql(undefined);
  holding.child.stdin.write(auth(owner)+"begin;"+command(4,grant,grantKey)+"select 'ROLE_EXCEPTION_READY';\n");
  await ready(holding,"ROLE_EXCEPTION_READY");
  const retryApp="role-exception-retry-"+suffix, staleApp="role-exception-v3-"+suffix;
  const retry=psql(auth(owner,retryApp)+command(4,grant,grantKey));
  const oldChange={type:"saveRolePages",role:"staff",expectedRevision:revision,allowedPages:["education-programs"]};
  const oldClient=psql(auth(owner,staleApp)+command(3,oldChange,randomUUID()));
  await Promise.all([waitLock(retryApp,retry),waitLock(staleApp,oldClient)]);
  holding.child.stdin.end("commit;\n");
  const [saved,replayed,stale]=await Promise.all([holding.done,retry.done,oldClient.done]);
  assert.equal(saved.code,0,saved.error);
  assert.equal(replayed.code,0,replayed.error);
  assert.deepEqual(json(saved.output),json(replayed.output));
  assert.equal(stale.code,3,stale.output);
  assert.match(stale.error,/40001/);

  const legacy=await run(auth(owner)+command(3,{...oldChange,expectedRevision:revision+1},randomUUID()));
  assert.equal(json(legacy).contractVersion,"role-page-3");
  const current=json(await run(auth(target)+readV4));
  assert.equal(current.canManage,false);
  assert.deepEqual(current.roleExceptionPages,["settings-access"]);
  assert.ok(current.allowedPages.includes("settings-access"));
  await rejects(auth(target)+`select public.portal_account_admin('${project}','${target}');`,"42501");

  const remove={...grant,roleExceptionPages:[],allowedPages:["education-programs"],expectedRevision:current.revision};
  const revoker=psql(undefined), readerApp="role-exception-revoke-"+suffix;
  revoker.child.stdin.write(auth(owner)+"begin;"+command(4,remove,randomUUID())+"select 'ROLE_EXCEPTION_REVOKE_READY';\n");
  await ready(revoker,"ROLE_EXCEPTION_REVOKE_READY");
  const reader=psql(auth(target,readerApp)+readV4);
  await waitLock(readerApp,reader);
  revoker.child.stdin.end("commit;\n");
  const [removed,refreshed]=await Promise.all([revoker.done,reader.done]);
  assert.equal(removed.code,0,removed.error);
  assert.equal(refreshed.code,0,refreshed.error);
  const final=json(refreshed.output);
  assert.deepEqual(final.roleExceptionPages,[]);
  assert.deepEqual(final.allowedPages,["education-programs"]);
  context.diagnostic("Verified role-wide exceptions under concurrent V4 and V3 saves, retries, scoped admin access and revocation. Migration SHA256: "+createHash("sha256").update(source).digest("hex"));
  await roleBlockRaces(context,target,final.revision);
}

async function roleBlockRaces(context,target,revision) {
  const source=migration("role_page_blocks");
  await run(source,database,runner);
  const page="operations-inventory";
  const personal={type:"savePersonPages",userId:target,extraPages:[page],expectedAccountRevision:1,expectedRevision:revision};
  const readV5=`select public.portal_role_page_read_v5('${project}','${target}');`;
  const write=(v,body,id) => `select public.portal_role_page_command_v${v}('${project}','${owner}','${id}',${q(JSON.stringify(body))}::jsonb);`;
  await run(auth(owner)+write(5,personal,randomUUID()));
  assert.ok(json(await run(auth(target)+readV5)).personalPages.includes(page));
  const deny={type:"saveRolePages",role:"staff",allowedPages:["education-programs"],roleExceptionPages:[],blockedPages:[page],expectedRevision:revision+1};
  const key=randomUUID(), holding=psql(undefined);
  holding.child.stdin.write(auth(owner)+"begin;"+write(5,deny,key)+"select 'BLOCK_READY';\n");
  await ready(holding,"BLOCK_READY");

  // A V4 reader and an old V4 personal draft started while the role change is
  // uncommitted must see its effect as soon as their project lock is acquired.
  const retryApp="block-retry-"+suffix, staleApp="block-stale-"+suffix, readerApp="block-v4-reader-"+suffix;
  const retry=psql(auth(owner,retryApp)+write(5,deny,key));
  const stale=psql(auth(owner,staleApp)+write(4,{...personal,extraPages:[],expectedRevision:revision+1},randomUUID()));
  const reader=psql(auth(target,readerApp)+`select public.portal_role_page_read_v4('${project}','${target}');`);
  await Promise.all([waitLock(retryApp,retry),waitLock(staleApp,stale),waitLock(readerApp,reader)]);
  holding.child.stdin.end("commit;\n");
  const [saved,replayed,conflict,refreshed]=await Promise.all([holding.done,retry.done,stale.done,reader.done]);
  assert.equal(saved.code,0,saved.error);assert.equal(replayed.code,0,replayed.error);
  assert.deepEqual(json(replayed.output),json(saved.output));
  assert.equal(conflict.code,3,conflict.error);assert.match(conflict.error,/40001/);
  assert.equal(refreshed.code,0,refreshed.error);
  assert.equal(json(refreshed.output).allowedPages.includes(page),false);
  assert.deepEqual(json(await run(auth(target)+readV5)).blockedPages,[page]);

  // Saving an unrelated personal change under the block retains only the
  // existing recipient's latent choice, ready for a later explicit unblock.
  await run(auth(owner)+write(5,{...personal,extraPages:[],expectedRevision:revision+2},randomUUID()));
  await run(auth(owner)+write(5,{...deny,blockedPages:[],expectedRevision:revision+3},randomUUID()));
  assert.ok(json(await run(auth(target)+readV5)).personalPages.includes(page));
  await rejects(auth(target)+`select public.portal_account_admin('${project}','${target}');`,"42501");
  context.diagnostic("Verified V5 role blocks under concurrent legacy reads, stale personal writes, replay and restoration. Migration SHA256: "+createHash("sha256").update(source).digest("hex"));
}
