import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, it, expect } from "vitest";
import type { HrSnapshot } from "../src/hr-model";
let db: PGlite;
const project = "71000000-0000-4000-8000-000000000001";
const owner = "72000000-0000-4000-8000-000000000001",
  staff = "72000000-0000-4000-8000-000000000002",
  other = "72000000-0000-4000-8000-000000000003",
  admin = "72000000-0000-4000-8000-000000000004",
  outsider = "72000000-0000-4000-8000-000000000005";
async function actor<T>(user: string, sql: string, args: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  try {
    return await db.query<T>(sql, args);
  } finally {
    await db.exec("reset role");
  }
}
async function command(c: unknown, user = owner, id = randomUUID()) {
  return actor(
    user,
    "select portal_hr_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb)",
    [project, user, id, JSON.stringify(c)],
  );
}
async function read(user = owner): Promise<HrSnapshot> {
  return (
    await actor<{ s: HrSnapshot }>(
      user,
      "select portal_hr_read($1::uuid,$2::uuid) s",
      [project, user],
    )
  ).rows[0].s;
}
beforeAll(async () => {
  db = new PGlite();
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

  for (const name of [
    "protected_foundation_library",
    "operations_ledger",
    "hr_leave_travel",
  ]) {
    const path = readdirSync("supabase/migrations").find((f) =>
      f.endsWith("_" + name + ".sql"),
    )!;
    try {
      await db.exec(readFileSync("supabase/migrations/" + path, "utf8"));
    } catch (e) {
      const x = e as {
        position?: string;
        internalPosition?: string;
        internalQuery?: string;
      };
      console.error(path, x.position, x.internalPosition, x.internalQuery);
      throw e;
    }
  }
  await db.exec("reset role");
  await db.exec(
    `insert into auth.users(id) values('${owner}'),('${staff}'),('${other}'),('${admin}'),('${outsider}');insert into portal_projects values('${project}','Synthetic HR');insert into portal_memberships values('${project}','${owner}','coordinator'),('${project}','${staff}','developer'),('${project}','${other}','reviewer'),('${project}','${admin}','reviewer');`,
  );
  await command({ type: "bootstrap" });
  for (const [i, userId] of [owner, staff, other, admin].entries())
    await command({
      type: "profile",
      userId,
      expectedRevision: 0,
      data: {
        name: "합성직원" + i,
        department: "시험팀",
        position: "시험직위",
        hireDate: "2024-01-01",
        phone: "010-0000-0000",
      },
    });
  await command({ type: "role", userId: admin, hr: false, admin: true });
  // Test-only January allocation fixture. Production still enforces January-only creation.
  await db.exec(
    `insert into portal_hr_grants values('${project}','${staff}',2026,2),('${project}','${other}',2026,3);`,
  );
}, 30000);
afterAll(async () => {
  await db?.close();
});
it("enforces own leave visibility, explicit roles and closed table/function ACLs", async () => {
  expect((await read(staff)).profiles.map((p) => p.userId)).toEqual([staff]);
  expect((await read(admin)).profiles.map((p) => p.userId)).toEqual([admin]);
  expect((await read(owner)).profiles).toHaveLength(4);
  expect((await read(staff)).directory).toHaveLength(4);
  expect((await read(staff)).directory[0]).not.toHaveProperty("phone");
  await expect(read(outsider)).rejects.toMatchObject({ code: "42501" });
  await expect(
    actor(staff, "select * from portal_hr_profiles"),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    command(
      { type: "profile", userId: staff, expectedRevision: 1, data: {} },
      staff,
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    command({ type: "grant", userId: staff, year: 2026, days: 15 }, staff),
  ).rejects.toMatchObject({ code: "42501" });
  const acl = (
    await db.query<{ a: boolean; s: boolean }>(
      `select has_function_privilege('anon','public.portal_hr_read(uuid,uuid)','execute') a,has_function_privilege('service_role','public.portal_hr_command(uuid,uuid,uuid,jsonb)','execute') s`,
    )
  ).rows[0];
  expect(acl).toEqual({ a: false, s: false });
});
it("calculates fractional leave server-side, idempotency, overlap, pending reservation, approval and rejection", async () => {
  const id = randomUUID(),
    data = {
      kind: "hourly",
      start: "2026-11-16T09:00",
      end: "2026-11-16T10:00",
      otherReason: "",
    };
  await command({ type: "leave", data }, staff, id);
  await command({ type: "leave", data }, staff, id);
  let l = (await read(staff)).leaves.find((l) => l.id === id)!;
  expect(l).toMatchObject({
    days: 0.125,
    charge: 0.125,
    status: "submitted",
    profile: { name: "합성직원1" },
  });
  expect((await read(other)).leaves).toHaveLength(0);
  expect((await read(admin)).leaves).toHaveLength(0);
  await expect(command({ type: "leave", data }, staff)).rejects.toMatchObject({
    code: "22023",
  });
  await expect(
    command(
      { type: "review", id, expectedRevision: 1, status: "approved", note: "" },
      staff,
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await command({
    type: "review",
    id,
    expectedRevision: 1,
    status: "approved",
    note: "",
  });
  l = (await read(staff)).leaves[0];
  expect(l.status).toBe("approved");
  await expect(
    command({
      type: "review",
      id,
      expectedRevision: 1,
      status: "rejected",
      note: "old",
    }),
  ).rejects.toMatchObject({ code: "40001" });
  await expect(
    command(
      {
        type: "leave",
        data: {
          ...data,
          kind: "annual",
          start: "2026-11-17T09:00",
          end: "2026-11-18T18:00",
        },
      },
      staff,
    ),
  ).rejects.toMatchObject({ code: "22023" });
  const rejection = randomUUID();
  await command(
    {
      type: "leave",
      data: { ...data, start: "2026-11-19T09:00", end: "2026-11-19T10:00" },
    },
    staff,
    rejection,
  );
  await expect(
    command({
      type: "review",
      id: rejection,
      expectedRevision: 1,
      status: "rejected",
      note: "",
    }),
  ).rejects.toMatchObject({ code: "22023" });
  await command({
    type: "review",
    id: rejection,
    expectedRevision: 1,
    status: "rejected",
    note: "기간 정정",
  });
  expect(
    (await read(staff)).leaves.find((l) => l.id === rejection)?.status,
  ).toBe("rejected");
  await expect(
    command(
      {
        type: "leave",
        data: { ...data, start: "2026-11-21T09:00", end: "2026-11-21T10:00" },
      },
      staff,
    ),
  ).rejects.toMatchObject({ code: "22023" });
  await expect(
    command(
      { type: "leave", data: { ...data, end: "2026-11-16T11:00" } },
      staff,
    ),
  ).rejects.toMatchObject({ code: "22023" });
});
it("preserves profile revisions and fixes allocations outside January", async () => {
  await expect(
    command({
      type: "profile",
      userId: staff,
      expectedRevision: 0,
      data: {
        name: "합성",
        department: "팀",
        position: "직위",
        hireDate: "2024-01-01",
        phone: "000",
      },
    }),
  ).rejects.toMatchObject({ code: "40001" });
  if (new Date().getUTCMonth() !== 0)
    await expect(
      command({
        type: "grant",
        userId: owner,
        year: new Date().getUTCFullYear(),
        days: 15,
      }),
    ).rejects.toMatchObject({ code: "22023" });
});
it("lists trips by access, resolves directory snapshots and restricts PDF attachment bytes", async () => {
  const id = randomUUID(),
    aid = randomUUID(),
    base64 = btoa("%PDF-synthetic");
  await command(
    {
      type: "trip",
      data: {
        people: [{ userId: staff, eligible: true }],
        content: "합성 출장",
        destination: "시험 장소",
        start: "2026-11-20T09:00",
        end: "2026-11-20T18:00",
        notes: "시험 이동",
      },
      attachments: [{ id: aid, name: "test.pdf", base64 }],
    },
    staff,
    id,
  );
  expect((await read(admin)).trips).toHaveLength(1);
  expect((await read(other)).trips).toHaveLength(0);
  expect((await read(owner)).trips).toHaveLength(1);
  const t = (await read(staff)).trips[0];
  expect(t.people[0]).toMatchObject({ name: "합성직원1", eligible: true });
  expect(t.attachments[0]).toMatchObject({ id: aid, name: "test.pdf" });
  expect(t.attachments[0]).not.toHaveProperty("base64");
  const query =
    "select portal_hr_attachment($1::uuid,$2::uuid,$3::uuid,$4::uuid)";
  await expect(
    actor(other, query, [project, other, id, aid]),
  ).rejects.toMatchObject({ code: "42501" });
  await actor(admin, query, [project, admin, id, aid]);
  await expect(
    command(
      {
        type: "trip",
        data: {
          ...t,
          people: [
            { userId: staff, eligible: true },
            { userId: staff, eligible: true },
          ],
        },
        attachments: [],
      },
      staff,
    ),
  ).rejects.toMatchObject({ code: "22023" });
});
