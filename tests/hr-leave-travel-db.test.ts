import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { HrSnapshot } from "../src/hr-model";

let db: PGlite;
const project = "71000000-0000-4000-8000-000000000001";
const owner = "72000000-0000-4000-8000-000000000001";
const member = "72000000-0000-4000-8000-000000000002";
const reviewer = "72000000-0000-4000-8000-000000000003";
const instructor = "72000000-0000-4000-8000-000000000004";
const managedStaff = "72000000-0000-4000-8000-000000000005";
const personId = "73000000-0000-4000-8000-000000000001";

async function actor<T>(user: string, sql: string, args: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  try {
    return await db.query<T>(sql, args);
  } finally {
    await db.exec("reset role");
  }
}

async function command(value: unknown, user = owner) {
  return actor(user, "select public.portal_hr_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb)", [
    project, user, randomUUID(), JSON.stringify(value),
  ]);
}

async function read(user = owner): Promise<HrSnapshot> {
  return (await actor<{ result: HrSnapshot }>(user,
    "select public.portal_hr_read($1::uuid,$2::uuid) result", [project, user])).rows[0].result;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create role ops_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to ops_fixture_migrator;
    alter schema public owner to ops_fixture_migrator;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false);
    alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    grant usage on schema auth to ops_fixture_migrator with grant option;
    alter table auth.users owner to ops_fixture_migrator;
    grant references on auth.users to ops_fixture_migrator;
    grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to ops_fixture_migrator with grant option;
    create schema storage authorization ops_fixture_migrator;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.buckets owner to ops_fixture_migrator;
    alter table storage.objects owner to ops_fixture_migrator;
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant=''; set role ops_fixture_migrator;
    create schema portal_private;
    grant usage on schema public,portal_private to authenticated;
    create table public.portal_projects(id uuid primary key,name text);
    create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
    alter table public.portal_memberships enable row level security;
    grant select on public.portal_memberships to authenticated;
    create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
    alter default privileges in schema public,portal_private grant execute on functions to service_role;
  `);
  // Apply the shared dependencies and both PRs together, including the later
  // account-access change that broadens foundation_member to linked instructors.
  for (const suffix of [
    "protected_foundation_library", "foundation_member_enrollment", "actual_document_library",
    "operations_ledger", "leave_service", "leave_hourly_approvals", "people_directory",
    "people_api_timeout", "account_access", "people_lifecycle", "account_auth_lookup", "hr_leave_travel",
  ]) {
    const matches = readdirSync("supabase/migrations").filter(name => name.endsWith(`_${suffix}.sql`));
    expect(matches, `canonical ${suffix} migration`).toHaveLength(1);
    await db.exec(readFileSync(`supabase/migrations/${matches[0]}`, "utf8"));
  }
  await db.exec("reset role");
  await db.exec(`
    insert into auth.users(id,email,email_confirmed_at) values
      ('${owner}','owner@fixture.invalid',now()),('${member}','member@fixture.invalid',now()),
      ('${reviewer}','reviewer@fixture.invalid',now()),('${instructor}','instructor@fixture.invalid',now()),
      ('${managedStaff}','staff@fixture.invalid',now());
    insert into public.portal_projects values('${project}','Synthetic HR integration');
    insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${project}','${member}','developer'),('${project}','${reviewer}','reviewer');
    insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}');
    insert into public.portal_people_records(project_id,id,kind,data,revision,updated_by) values
      ('${project}','${personId}','instructor','{"name":"Synthetic instructor","status":"active"}',1,'${owner}');
    insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by) values
      ('${project}','synthetic-hr','Synthetic HR',true,1,'${owner}');
    insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values
      ('${project}','${instructor}','Synthetic instructor','instructor','active','${personId}',portal_private.access_teacher_defaults(),1,'${owner}'),
      ('${project}','${managedStaff}','Synthetic managed staff','staff','active',null,portal_private.access_none(),1,'${owner}');
  `);
  await command({ type: "bootstrap" });
  for (const [index, userId] of [owner, member, reviewer].entries()) {
    await command({ type: "profile", userId, expectedRevision: 0, data: {
      name: `Synthetic employee ${index}`, department: "Synthetic team", position: "Synthetic role",
      hireDate: "2024-01-01", phone: "010-0000-0000",
    } });
  }
}, 30000);

afterAll(async () => { await db?.close(); });

it("keeps legacy project members and explicit HR/travel assignments working after account access", async () => {
  expect((await read(owner)).profiles).toHaveLength(3);
  expect((await read(member)).profiles.map(p => p.userId)).toEqual([member]);
  expect((await read(reviewer)).profiles.map(p => p.userId)).toEqual([reviewer]);
  await command({ type: "role", userId: reviewer, hr: false, admin: true });
  expect(await read(reviewer)).toMatchObject({ hr: false, admin: true });
  await command({ type: "role", userId: reviewer, hr: true, admin: true });
  expect((await read(reviewer)).profiles).toHaveLength(3);
});

it("denies linked instructors and managed accounts access to every HR RPC despite shared membership", async () => {
  // Prove these are valid connected accounts, rather than testing an unrelated
  // authentication failure. The shared foundation predicate admits both.
  for (const user of [instructor, managedStaff]) {
    const entry = (await actor<{ result: { projects: { mode: string }[] } }>(user,
      "select public.portal_account_entry($1::uuid) result", [user])).rows[0].result;
    expect(entry.projects[0].mode).toBe(user === instructor ? "instructor" : "staff");
    await db.exec("set role portal_foundation_executor");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    try {
      expect((await db.query<{ allowed: boolean }>(
        "select portal_private.foundation_member($1::uuid) allowed", [project])).rows[0].allowed).toBe(true);
    } finally { await db.exec("reset role"); }
    await expect(read(user)).rejects.toMatchObject({ code: "42501" });
    await expect(command({ type: "bootstrap" }, user)).rejects.toMatchObject({ code: "42501" });
    await expect(actor(user, "select public.portal_hr_attachment($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [project, user, randomUUID(), randomUUID()])).rejects.toMatchObject({ code: "42501" });
  }
});

it("rechecks verification and membership and keeps private helpers and tables closed", async () => {
  await db.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1", [member]);
  try { await expect(read(member)).rejects.toMatchObject({ code: "42501" }); }
  finally { await db.query("update auth.users set banned_until=null where id=$1", [member]); }
  await db.query("update public.portal_memberships set role='viewer' where project_id=$1 and user_id=$2", [project, member]);
  try { await expect(read(member)).rejects.toMatchObject({ code: "42501" }); }
  finally { await db.query("update public.portal_memberships set role='developer' where project_id=$1 and user_id=$2", [project, member]); }
  await expect(actor(member, "select * from public.portal_hr_profiles")).rejects.toMatchObject({ code: "42501" });
  for (const role of ["anon", "authenticated", "service_role"]) {
    const grants = (await db.query<{ allowed: boolean }>(
      "select has_function_privilege($1,'portal_private.hr_member(uuid)','execute') allowed", [role])).rows[0];
    expect(grants.allowed).toBe(false);
  }
});
