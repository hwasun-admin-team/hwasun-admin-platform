import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect } from "vitest";
let db: PGlite,
  project: string,
  feedbackId = "10000000-0000-4000-8000-000000000001";
const A = "00000000-0000-4000-8000-000000000001",
  B = "00000000-0000-4000-8000-000000000002",
  C = "00000000-0000-4000-8000-000000000003",
  N = "00000000-0000-4000-8000-000000000004";
async function asUser(user: string, sql: string) {
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub','${user}',false);`,
  );
  try {
    return await db.query(sql);
  } finally {
    await db.exec("reset role");
  }
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    `create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`,
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261103025346_collaboration_portal.sql",
      "utf8",
    ),
  );
  project = (await db.query<{ id: string }>("select id from portal_projects"))
    .rows[0].id;
  await db.exec(
    `insert into auth.users values('${A}'),('${B}'),('${C}'),('${N}'); insert into portal_memberships values('${project}','${A}','reviewer'),('${project}','${B}','developer'),('${project}','${C}','coordinator');`,
  );
}, 30000);
afterAll(async () => {
  await db.close();
});
it("local PostgreSQL: all nine tables enforce RLS, no public functions or definer helpers", async () => {
  const tables = await db.query<{ relrowsecurity: boolean }>(
    "select relrowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r'",
  );
  expect(tables.rows).toHaveLength(9);
  expect(tables.rows.every((r) => r.relrowsecurity)).toBe(true);
  expect(
    (
      await db.query(
        "select 1 from pg_proc where pronamespace='portal_private'::regnamespace and prosecdef",
      )
    ).rows,
  ).toHaveLength(0);
  expect(
    (
      await db.query(
        "select has_function_privilege('anon','portal_private.has_role(uuid,text[])','execute') as allowed",
      )
    ).rows[0],
  ).toEqual({ allowed: false });
});
it("local JWT simulation: A creates; independent B role sees same opinion", async () => {
  await asUser(
    A,
    `insert into portal_feedback(id,project_id,page,version,target,description,kind) values('${feedbackId}','${project}','lesson','sample-0.2','lesson-summary','가상 A 의견','제안')`,
  );
  expect(
    (
      await asUser(
        B,
        `select description from portal_feedback where id='${feedbackId}'`,
      )
    ).rows,
  ).toEqual([{ description: "가상 A 의견" }]);
});
it("local JWT simulation: B replies and changes status, A cannot change status", async () => {
  await asUser(
    B,
    `insert into portal_replies(id,project_id,feedback_id,body) values('20000000-0000-4000-8000-000000000001','${project}','${feedbackId}','가상 B 답변')`,
  );
  expect((await asUser(A, "select body from portal_replies")).rows).toEqual([
    { body: "가상 B 답변" },
  ]);
  expect(
    (
      await asUser(
        B,
        `update portal_feedback set status='개발' where id='${feedbackId}' and revision=1 returning revision`,
      )
    ).rows,
  ).toEqual([{ revision: 2 }]);
  expect(
    (
      await asUser(
        A,
        `update portal_feedback set status='완료' where id='${feedbackId}' returning id`,
      )
    ).rows,
  ).toHaveLength(0);
});
it("local JWT simulation: revision conflict prevents stale overwrite", async () => {
  expect(
    (
      await asUser(
        B,
        `update portal_feedback set status='완료' where id='${feedbackId}' and revision=1 returning id`,
      )
    ).rows,
  ).toHaveLength(0);
  expect(
    (
      await asUser(
        B,
        `select status,revision from portal_feedback where id='${feedbackId}'`,
      )
    ).rows,
  ).toEqual([{ status: "개발", revision: 2 }]);
});
it("local JWT simulation: duplicate request/content rejected, server author cannot be spoofed", async () => {
  await expect(
    asUser(
      A,
      `insert into portal_feedback(id,project_id,page,version,target,description,kind) values('${feedbackId}','${project}','lesson','sample-0.2','lesson-summary','가상 A 의견','제안')`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(
      A,
      `insert into portal_feedback(id,project_id,page,version,target,description,kind) values('10000000-0000-4000-8000-000000000002','${project}','lesson','sample-0.2','lesson-summary','가상 A 의견','제안')`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(
      A,
      `update portal_feedback set author_id='${B}' where id='${feedbackId}'`,
    ),
  ).rejects.toThrow();
});
it("local JWT simulation: member cannot self-promote; user_metadata does not grant role", async () => {
  await expect(
    asUser(
      A,
      `update portal_memberships set role='coordinator' where user_id='${A}'`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(
      A,
      `insert into portal_memberships values('${project}','${N}','coordinator')`,
    ),
  ).rejects.toThrow();
  await db.exec(
    `select set_config('request.jwt.claims','{"user_metadata":{"role":"coordinator"}}',false)`,
  );
  expect(
    (await asUser(A, "update portal_decisions set resolved=true returning id"))
      .rows,
  ).toHaveLength(0);
  expect(
    (
      await asUser(
        C,
        "update portal_decisions set resolved=true returning revision",
      )
    ).rows,
  ).toEqual([{ revision: 2 }]);
});
it("local JWT simulation: nonmember, anonymous, project reassignment and delete blocked", async () => {
  expect((await asUser(N, "select * from portal_feedback")).rows).toHaveLength(
    0,
  );
  await expect(
    asUser(
      N,
      `insert into portal_replies(id,project_id,feedback_id,body) values('20000000-0000-4000-8000-000000000002','${project}','${feedbackId}','차단해야 함')`,
    ),
  ).rejects.toThrow();
  await db.exec("set role anon");
  try {
    await expect(db.query("select * from portal_feedback")).rejects.toThrow();
  } finally {
    await db.exec("reset role");
  }
  await expect(
    asUser(
      B,
      `update portal_feedback set project_id=gen_random_uuid() where id='${feedbackId}'`,
    ),
  ).rejects.toThrow();
  await expect(asUser(C, "delete from portal_feedback")).rejects.toThrow();
});
it("local JWT simulation: append-only review preserved without changing workflow status", async () => {
  await asUser(
    A,
    `insert into portal_reviews(id,project_id,feedback_id,page,version,target,result) values('30000000-0000-4000-8000-000000000001','${project}','${feedbackId}','lesson','sample-0.2','lesson-summary','통과')`,
  );
  expect((await asUser(B, "select result from portal_reviews")).rows).toEqual([
    { result: "통과" },
  ]);
  expect((await asUser(B, "select status from portal_feedback")).rows).toEqual([
    { status: "개발" },
  ]);
  await expect(
    asUser(A, "update portal_reviews set result='수정 필요'"),
  ).rejects.toThrow();
});

it("handoff minimal SQL runs without accounts or permanent writes", async () => {
  const results = await db.exec(
    readFileSync("scripts/db-minimal-permissions.sql", "utf8"),
  );
  for (const result of results)
    for (const row of result.rows)
      for (const value of Object.values(row))
        if (typeof value === "boolean") expect(value).toBe(true);
});

it("ledger privilege migration requires the platform function and preserves its event trigger", async () => {
  // An empty local database does not provide Supabase's platform-created function.
  expect(
    (
      await db.query(
        "select to_regprocedure('public.rls_auto_enable()') as function_oid",
      )
    ).rows[0],
  ).toEqual({ function_oid: null });
  // LOCAL TEST FIXTURE ONLY: tests ACL changes, not the platform auto-RLS implementation.
  await db.exec(
    `create function public.rls_auto_enable() returns event_trigger language plpgsql security definer set search_path=pg_catalog as $$ begin return; end; $$; create event trigger ensure_rls on ddl_command_end execute function public.rls_auto_enable();`,
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261103025600_restrict_auto_rls_function_execution.sql",
      "utf8",
    ),
  );
  expect(
    (
      await db.query(
        "select has_function_privilege('anon','public.rls_auto_enable()','execute') as anon_allowed, has_function_privilege('authenticated','public.rls_auto_enable()','execute') as authenticated_allowed",
      )
    ).rows[0],
  ).toEqual({ anon_allowed: false, authenticated_allowed: false });
  expect(
    (
      await db.query(
        "select evtenabled from pg_event_trigger where evtname='ensure_rls'",
      )
    ).rows[0],
  ).toEqual({ evtenabled: "O" });
});
