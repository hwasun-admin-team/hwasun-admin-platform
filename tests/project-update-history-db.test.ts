import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const project = randomUUID(), other = randomUUID();
const admin = randomUUID(), developer = randomUUID(), reviewer = randomUUID(), unverified = randomUUID(), outsider = randomUUID();
const note = { date: "2024-02-29", title: "오늘의 변경", changes: ["입력란을 줄였습니다.", "출력을 개선했습니다."] };
type Snapshot = { projectId: string; actorId: string; canPublish: boolean; entries: (typeof note)[] };

beforeAll(async () => {
  db = new PGlite();
  // Use the real membership, verified user and v5 page policy (including role blocks).
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create role history_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to history_migrator;
    alter schema public owner to history_migrator;
    create schema auth authorization history_migrator;
    create schema storage authorization history_migrator;
    set session authorization history_migrator;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,
      banned_until timestamptz,is_anonymous boolean default false,raw_user_meta_data jsonb default '{}');
    alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,storage to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),
      name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.objects enable row level security;
    grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant='';
    alter default privileges in schema public grant execute on functions to service_role;
  `);
  const migrations = new Set([
    "collaboration_portal", "actual_document_library", "protected_foundation_library", "foundation_member_enrollment",
    "operations_ledger", "leave_service", "leave_hourly_approvals", "people_directory", "people_api_timeout",
    "account_access", "people_lifecycle", "account_auth_lookup", "hr_leave_travel", "operator_appointments",
    "operator_leave_actor_compatibility", "smart_inventory", "smart_inventory_void_freeze", "staff_directory",
    "staff_account_link", "leave_directory_applicant", "verified_signup_queue", "private_instructor_birth_dates",
    "role_page_access", "personal_page_permissions", "individual_page_exceptions", "role_page_exceptions",
    "role_page_blocks", "personal_only_page_policy", "project_update_history",
  ]);
  for (const file of readdirSync("supabase/migrations").sort()) {
    if (!migrations.delete(file.slice(15, -4))) continue;
    try { await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8")); }
    catch (error) { throw new Error(`Test database migration failed: ${file}`, { cause: error }); }
  }
  expect([...migrations]).toEqual([]);
  await db.exec("set session authorization postgres");
  for (const user of [admin, developer, reviewer, outsider, unverified]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1::uuid,$2,case when $1::uuid<>$3 then now() end)",
      [user, user + "@example.invalid", unverified]);
  }
  await db.query("insert into public.portal_projects(id,name) values ($1,'Synthetic'),($2,'Other')", [project, other]);
  await db.query(`insert into public.portal_memberships values ($1,$3,'coordinator'),($2,$3,'coordinator'),
    ($1,$4,'developer'),($1,$5,'reviewer'),($1,$6,'developer')`, [project, other, admin, developer, reviewer, unverified]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values ($1,$2,true,$2)", [project, admin]);
  await db.query(`insert into public.portal_role_page_settings(project_id,policies,revision,updated_by)
    values($1,'{"operator":["handoff"]}',1,$2)`, [project, admin]);
}, 60_000);

afterAll(async () => { await db?.close(); });

async function asUser(user: string, sql: string, params: unknown[]) {
  await db.exec("set role authenticated");
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    const result = await db.query<{ response: Snapshot }>(sql, params);
    return result.rows[0].response;
  } finally { await db.exec("reset role"); }
}
const read = (user: string, scope = project, expected = user) =>
  asUser(user, "select public.portal_update_history_read($1,$2) response", [scope, expected]);
const publish = (user: string, entries: unknown, request: string | null = randomUUID(), scope = project) =>
  asUser(user, "select public.portal_update_history_publish($1,$2,$3,$4) response", [scope, user, request, JSON.stringify(entries)]);

it("accepts one atomic publication, preserves order, and never duplicates a note across retries or partially overlapping uploads", async () => {
  const earlier = { ...note, date: "2000-01-01" };
  const second = { ...note, title: "두 번째 항목" }, third = { ...note, title: "추가 등록" };
  const request = randomUUID(), upload = [earlier, note, second, note];
  const result = await publish(developer, upload, request);
  expect(result).toEqual({ projectId: project, actorId: developer, canPublish: true, entries: [note, second, earlier] });
  expect(await publish(developer, upload, request)).toEqual(result);
  await expect(publish(developer, [note], request)).rejects.toMatchObject({ code: "40001" });
  await expect(publish(admin, upload, request)).rejects.toMatchObject({ code: "40001" });
  expect((await publish(admin, [second, third])).entries).toEqual([third, note, second, earlier]);
  expect(await read(reviewer)).toEqual({ projectId: project, actorId: reviewer, canPublish: false, entries: [third, note, second, earlier] });
  expect((await read(admin, other)).entries).toEqual([]);
  expect((await publish(admin, [note], randomUUID(), other)).entries).toEqual([note]);
});

it("rejects the entire batch on invalid dates, counts, types, whitespace and multi-line or excessive content", async () => {
  const before = await read(developer);
  const first = { ...note, title: "미등록 항목" };
  for (const entries of [null, {}, [], Array(32).fill(note), ...[
    { date: "2024-2-01" }, { date: "2023-02-29" }, { date: "1999-12-31" }, { date: "2099-01-01" },
    { title: "" }, { title: null }, { title: 5 }, { title: "한".repeat(81) }, { title: " 앞" }, { title: "뒤　" },
    { changes: [] }, { changes: [null] }, { changes: "글" }, { changes: [""] }, { changes: ["앞\n뒤"] },
    { changes: ["중간\u2028줄"] }, { changes: ["한".repeat(241)] }, { changes: Array(11).fill("글") }, { extra: true },
  ].map(item => [first, { ...note, ...item }])]) {
    await expect(publish(developer, entries)).rejects.toMatchObject({ code: "22023" });
  }
  await expect(publish(developer, [first], null)).rejects.toMatchObject({ code: "22023" });
  expect(await read(developer)).toEqual(before);
});

it("includes today in Korea and permits the maximum batch, title, line count and Unicode character lengths", async () => {
  const { rows: [days] } = await db.query<{ today: string; tomorrow: string }>(`
    select d::text as today,(d+1)::text as tomorrow from (select (now() at time zone 'Asia/Seoul')::date d) kst`);
  const entries = Array.from({ length: 31 }, (_, index) => ({
    date: days.today, title: String(index).padStart(80, "한"), changes: Array(10).fill("글".repeat(240)),
  }));
  const result = await publish(admin, entries);
  expect(result.entries.slice(0, 31)).toEqual(entries);
  await expect(publish(admin, [{ ...note, date: days.tomorrow }])).rejects.toMatchObject({ code: "22023" });
});

it("denies impersonation, unverified and non-members, reviewer writes and blocked handoff access, including retried commands", async () => {
  const denied = { code: "42501" };
  await expect(read(reviewer, project, admin)).rejects.toMatchObject(denied);
  await expect(read(developer, other)).rejects.toMatchObject(denied);
  await expect(read(outsider)).rejects.toMatchObject(denied);
  await expect(read(unverified)).rejects.toMatchObject(denied);
  await expect(publish(reviewer, [note])).rejects.toMatchObject(denied);
  const request = randomUUID();
  await publish(developer, [note], request);
  await db.query(`update public.portal_role_page_settings set blocked_pages='{"staff":["handoff"]}' where project_id=$1`, [project]);
  await expect(read(reviewer)).rejects.toMatchObject(denied);
  await expect(publish(developer, [note], request)).rejects.toMatchObject(denied);
  expect((await read(admin)).canPublish).toBe(true);
});

it("exposes neither table to clients, and allows only authenticated users to call the RPCs", async () => {
  for (const role of ["anon", "service_role", "authenticated"]) {
    const { rows } = await db.query(`select
      has_table_privilege($1,'portal_private.project_updates','select,insert,update,delete') as notes,
      has_table_privilege($1,'portal_private.project_update_batches','select,insert,update,delete') as batches,
      has_function_privilege($1,'public.portal_update_history_read(uuid,uuid)','execute') as read,
      has_function_privilege($1,'public.portal_update_history_publish(uuid,uuid,uuid,jsonb)','execute') as publish`, [role]);
    expect(rows).toEqual([{ notes: false, batches: false, read: role === "authenticated", publish: role === "authenticated" }]);
  }
});
