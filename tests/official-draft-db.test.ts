import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, it, expect } from "vitest";
import {
  newOfficialDraft,
  parseOfficialDraft,
  type OfficialDraft,
} from "../src/official-draft-model";
let db: PGlite;
const project = "a1000000-0000-4000-8000-000000000001",
  other = "a1000000-0000-4000-8000-000000000002";
const owner = "a2000000-0000-4000-8000-000000000001",
  manager = "a2000000-0000-4000-8000-000000000002",
  outsider = "a2000000-0000-4000-8000-000000000003";
const permissions = (category = "documents", action = "write") =>
  Object.fromEntries(
    [
      "programs",
      "learners",
      "enrollments",
      "instructors",
      "inventory",
      "documents",
    ].map((key) => [
      key,
      {
        read: key === category,
        write: key === category && action === "write",
        delete: false,
      },
    ]),
  );
async function applyMigration(name: string, _draftFlag?: string) {
  const files = readdirSync("supabase/migrations").filter((f) =>
    new RegExp(`^\\d{14}_${name}\\.sql$`).test(f),
  );
  expect(files).toHaveLength(1);
  try {
    await db.exec(readFileSync("supabase/migrations/" + files[0], "utf8"));
  } catch (e) {
    const error = e as { message: string; position?: string };
    throw new Error(`${name}: ${error.message} at ${error.position}`);
  }
}
async function actor<T>(user: string, sql: string, args: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  try {
    return await db.query<T>(sql, args);
  } finally {
    await db.exec("reset role");
  }
}
async function command(
  c: unknown,
  user = owner,
  request: string = randomUUID(),
  pid = project,
  expected = user,
): Promise<unknown> {
  return (
    await actor<{ result: unknown }>(
      user,
      "select public.portal_official_draft_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result",
      [pid, expected, request, JSON.stringify(c)],
    )
  ).rows[0].result;
}
async function read(user = owner, pid = project) {
  return (
    await actor<{
      result: { documents: OfficialDraft[]; counters: unknown[] };
    }>(
      user,
      "select public.portal_official_draft_read($1::uuid,$2::uuid) result",
      [pid, user],
    )
  ).rows[0].result;
}
const data = (year = 2026, team = "education") => ({
  ...newOfficialDraft(),
  team,
  year,
  date: `${year}-11-13`,
  title: "SYNTHETIC OFFICIAL TITLE",
  body: "SYNTHETIC OFFICIAL BODY",
});
const save = (
  id: string = randomUUID(),
  expectedRevision = 0,
  values = data(),
) => ({ type: "save", id, expectedRevision, data: values });
const baseline = (
  year = 2026,
  team = "education",
  lastValue = 31,
  expectedRevision = 0,
) => ({
  type: "configureCounter",
  team,
  year,
  lastValue,
  expectedRevision,
  reason: "SYNTHETIC register verified",
});
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create role lifecycle_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to lifecycle_fixture_migrator;alter schema public owner to lifecycle_fixture_migrator;
    create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean not null default false,encrypted_password text);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant usage on schema auth to lifecycle_fixture_migrator with grant option;
    grant references,select on auth.users to lifecycle_fixture_migrator with grant option;
    create schema storage authorization lifecycle_fixture_migrator;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.buckets owner to lifecycle_fixture_migrator;alter table storage.objects owner to lifecycle_fixture_migrator;alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant='';set role lifecycle_fixture_migrator;create schema portal_private;grant usage on schema public,portal_private to authenticated;
    create table public.portal_projects(id uuid primary key,name text);
    create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
    alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;
    create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
    alter default privileges in schema public,portal_private grant execute on functions to service_role;`);
  await applyMigration("protected_foundation_library");
  // The deployed foundation_member_enrollment migration already installs this
  // confirmed-user policy on Auth's separately owned, RLS-enabled table. Model
  // that existing prerequisite without granting the new migrator Auth ownership.
  await db.exec(
    "reset role;alter table auth.users enable row level security;grant usage on schema auth to portal_foundation_executor;grant select(id,email_confirmed_at) on auth.users to portal_foundation_executor;create policy foundation_verified_account_lookup on auth.users for select to portal_foundation_executor using(email_confirmed_at is not null);set role lifecycle_fixture_migrator;",
  );
  for (const name of [
    "operations_ledger",
    "people_directory",
    "people_api_timeout",
  ])
    await applyMigration(name);
  await applyMigration("account_access", "ACCOUNT_ACCESS_DRAFT_TEST");
  await applyMigration("people_lifecycle", "PEOPLE_LIFECYCLE_DRAFT_TEST");
  await applyMigration("official_drafts");
  // Reproduce the managed Auth boundary: the migrator may resolve Auth objects
  // but cannot delegate schema USAGE, and the restricted executor has no USAGE.
  await db.exec(
    "reset role;revoke grant option for usage on schema auth from lifecycle_fixture_migrator cascade;revoke usage on schema auth from portal_foundation_executor;",
  );
  const authACL = (
    await db.query<{ acl: string }>(
      "select nspacl::text acl from pg_namespace where nspname='auth'",
    )
  ).rows[0].acl;
  const authColumns = (
    await db.query(
      "select attname,attacl::text from pg_attribute where attrelid='auth.users'::regclass and attnum>0 order by attnum",
    )
  ).rows;
  const authTableACL = (
    await db.query(
      "select relacl::text from pg_class where oid='auth.users'::regclass",
    )
  ).rows;
  expect(
    (
      await db.query<{
        executor: boolean;
        migrator: boolean;
        grantable: boolean;
      }>(
        "select has_schema_privilege('portal_foundation_executor','auth','usage') executor,has_schema_privilege('lifecycle_fixture_migrator','auth','usage') migrator,has_schema_privilege('lifecycle_fixture_migrator','auth','usage with grant option') grantable",
      )
    ).rows[0],
  ).toEqual({ executor: false, migrator: true, grantable: false });
  await db.exec("set role lifecycle_fixture_migrator");
  await applyMigration("account_auth_lookup");
  await db.exec("reset role");
  expect(
    (
      await db.query<{ acl: string }>(
        "select nspacl::text acl from pg_namespace where nspname='auth'",
      )
    ).rows[0].acl,
  ).toBe(authACL);
  expect(
    (
      await db.query(
        "select attname,attacl::text from pg_attribute where attrelid='auth.users'::regclass and attnum>0 order by attnum",
      )
    ).rows,
  ).toEqual(authColumns);
  expect(
    (
      await db.query(
        "select relacl::text from pg_class where oid='auth.users'::regclass",
      )
    ).rows,
  ).toEqual(authTableACL);
  expect(
    (
      await db.query<{ allowed: boolean }>(
        "select has_column_privilege('portal_foundation_executor','auth.users','encrypted_password','select') allowed",
      )
    ).rows[0].allowed,
  ).toBe(false);
  expect(
    (
      await db.query<{
        usage: boolean;
        owner: string;
        definer: boolean;
        bound: boolean;
        exposed: boolean;
      }>(
        "select has_schema_privilege('portal_foundation_executor','auth','usage') usage,p.proowner::regrole::text owner,p.prosecdef definer,p.prosqlbody is not null bound,has_function_privilege('authenticated',p.oid,'execute') exposed from pg_proc p where p.oid='portal_private.access_auth_lookup(uuid)'::regprocedure",
      )
    ).rows[0],
  ).toEqual({
    usage: false,
    owner: "portal_foundation_executor",
    definer: false,
    bound: true,
    exposed: false,
  });
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'synthetic-owner@example.invalid',statement_timestamp()),($2,'synthetic-manager@example.invalid',statement_timestamp()),($3,'synthetic-outsider@example.invalid',statement_timestamp())",
    [owner, manager, outsider],
  );
  await db.query(
    "insert into public.portal_projects values($1,'SYNTHETIC_LIFECYCLE_PROJECT'),($2,'SYNTHETIC_OTHER_PROJECT')",
    [project, other],
  );
  await db.query(
    "insert into public.portal_memberships values($1,$2,'coordinator')",
    [project, owner],
  );
  await db.query(
    "insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values($1,$2,true,$2)",
    [project, owner],
  );
  await db.query(
    "insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values($1,$2,'SYNTHETIC_DELETE_ONLY_MANAGER','staff','active',null,$3::jsonb,1,$4)",
    [
      project,
      manager,
      JSON.stringify(permissions("documents", "write")),
      owner,
    ],
  );
}, 30000);
afterAll(async () => {
  await db?.close();
});
it("uses actual document permissions and keeps raw tables and helpers private", async () => {
  await expect(read(outsider)).rejects.toMatchObject({ code: "42501" });
  await expect(read(owner, other)).rejects.toMatchObject({ code: "42501" });
  await expect(
    command(save(), owner, randomUUID(), project, manager),
  ).rejects.toMatchObject({ code: "42501" });
  for (const table of ["drafts", "counters", "history", "requests"])
    await expect(
      actor(owner, `select * from public.portal_official_${table}`),
    ).rejects.toMatchObject({ code: "42501" });
  expect(
    (
      await db.query<{ anon: boolean; service: boolean; direct: boolean }>(
        "select has_function_privilege('anon','public.portal_official_draft_command(uuid,uuid,uuid,jsonb)','execute') anon,has_function_privilege('service_role','public.portal_official_draft_command(uuid,uuid,uuid,jsonb)','execute') service,has_function_privilege('authenticated','portal_private.official_data(jsonb)','execute') direct",
      )
    ).rows[0],
  ).toEqual({ anon: false, service: false, direct: false });
});
it("requires an administrator-confirmed historical baseline before automatic numbering", async () => {
  const draft = parseOfficialDraft(await command(save()));
  await expect(
    command({ type: "issue", id: draft.id, expectedRevision: 1 }),
  ).rejects.toMatchObject({ code: "22023" });
  await expect(command(baseline(), manager)).rejects.toMatchObject({
    code: "42501",
  });
  await command(baseline());
  const issued = parseOfficialDraft(
    await command({ type: "issue", id: draft.id, expectedRevision: 1 }),
  );
  expect(issued.number).toBe("교육팀2026-032");
  expect(issued.revision).toBe(2);
});
it("makes numbering retries idempotent and forbids changing their payload", async () => {
  await command(baseline(2027));
  const draft = parseOfficialDraft(
    await command(save(randomUUID(), 0, data(2027))),
  );
  const id = randomUUID(),
    issue = { type: "issue", id: draft.id, expectedRevision: 1 };
  const first = await command(issue, owner, id);
  expect(await command(issue, owner, id)).toEqual(first);
  await expect(
    command({ ...issue, expectedRevision: 2 }, owner, id),
  ).rejects.toMatchObject({ code: "40001" });
  const next = parseOfficialDraft(
    await command(save(randomUUID(), 0, data(2027))),
  );
  expect(
    parseOfficialDraft(
      await command({ type: "issue", id: next.id, expectedRevision: 1 }),
    ).number,
  ).toBe("교육팀2027-033");
});
it("allocates distinct sequential numbers to separate documents and separates team and year", async () => {
  await command(baseline(2028, "education", 5));
  await command(baseline(2028, "administration", 10));
  const docs = [];
  for (let i = 0; i < 3; i++) {
    const d = parseOfficialDraft(
      await command(save(randomUUID(), 0, data(2028))),
    );
    docs.push(
      parseOfficialDraft(
        await command({ type: "issue", id: d.id, expectedRevision: 1 }),
      ),
    );
  }
  expect(docs.map((d) => d.number)).toEqual([
    "교육팀2028-006",
    "교육팀2028-007",
    "교육팀2028-008",
  ]);
  const admin = parseOfficialDraft(
    await command(save(randomUUID(), 0, data(2028, "administration"))),
  );
  expect(
    parseOfficialDraft(
      await command({ type: "issue", id: admin.id, expectedRevision: 1 }),
    ).number,
  ).toBe("행정팀2028-011");
});
it("rejects stale saves, source forgery and issued team/year changes while preserving history", async () => {
  const draft = parseOfficialDraft(await command(save()));
  const newer = parseOfficialDraft(
    await command(
      save(draft.id, 1, { ...draft.data, title: "SYNTHETIC EDIT" }),
    ),
  );
  await expect(command(save(draft.id, 1))).rejects.toMatchObject({
    code: "40001",
  });
  const issued = parseOfficialDraft(
    await command({
      type: "issue",
      id: newer.id,
      expectedRevision: newer.revision,
    }),
  );
  await expect(
    command(
      save(issued.id, issued.revision, {
        ...issued.data,
        team: "administration",
      }),
    ),
  ).rejects.toMatchObject({ code: "22023" });
  await expect(
    command(save(randomUUID(), 0, { ...data(), copiedFrom: randomUUID() })),
  ).rejects.toMatchObject({ code: "22023" });
  const copied = parseOfficialDraft(
    await command(
      save(randomUUID(), 0, { ...issued.data, copiedFrom: issued.id }),
    ),
  );
  expect(copied.number).toBeNull();
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::int n from public.portal_official_history where document_id=$1",
        [issued.id],
      )
    ).rows[0].n,
  ).toBe(3);
});
it("never reuses issued counters and requires read plus write permission", async () => {
  const counter = (
    await db.query<{ revision: number; last_value: number }>(
      "select revision,last_value from public.portal_official_counters where project_id=$1 and team='education' and year=2026",
      [project],
    )
  ).rows[0];
  await expect(
    command(baseline(2026, "education", 0, counter.revision)),
  ).rejects.toMatchObject({ code: "40001" });
  await db.query(
    "update public.portal_access_accounts set permissions=$1::jsonb where user_id=$2",
    [JSON.stringify(permissions("documents", "read")), manager],
  );
  expect((await read(manager)).documents.length).toBeGreaterThan(0);
  await expect(command(save(), manager)).rejects.toMatchObject({
    code: "42501",
  });
});
