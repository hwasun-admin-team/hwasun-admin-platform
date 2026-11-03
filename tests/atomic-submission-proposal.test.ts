import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect } from "vitest";
let db: PGlite, p: string;
const C = "00000000-0000-4000-8000-000000000001",
  A = "00000000-0000-4000-8000-000000000002",
  B = "00000000-0000-4000-8000-000000000003",
  N = "00000000-0000-4000-8000-000000000004",
  AREA = "10000000-0000-4000-8000-000000000001",
  DOC = "20000000-0000-4000-8000-000000000001",
  REQ = "30000000-0000-4000-8000-000000000001";
async function asUser(user: string, sql: string) {
  await db.exec(
    `set role authenticated;select set_config('request.jwt.claim.sub','${user}',false)`,
  );
  try {
    return await db.query(sql);
  } finally {
    await db.exec("reset role");
  }
}
const call = (doc = DOC, req = REQ, expected = 0, body = "가상 결과") =>
  `select public.portal_write_document('${p}','${AREA}','${doc}','submission',${expected},'작업 결과','${body}','가상 검사',null,'${req}') as result`;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    `create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated`,
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261103025346_collaboration_portal.sql",
      "utf8",
    ),
  );
  p = (await db.query<{ id: string }>("select id from portal_projects")).rows[0]
    .id;
  await db.exec(
    `insert into auth.users values('${C}'),('${A}'),('${B}'),('${N}');insert into portal_memberships values('${p}','${C}','coordinator'),('${p}','${A}','developer'),('${p}','${B}','developer')`,
  );
  for (const file of [
    "workstream-access-proposal",
    "submission-revisions-proposal",
    "atomic-submission-proposal",
  ])
    await db.exec(readFileSync(`docs/schema/${file}.sql`, "utf8"));
  await asUser(
    C,
    `insert into portal_workstreams(project_id,id,title) values('${p}','${AREA}','분야')`,
  );
  await asUser(
    C,
    `insert into portal_workstream_assignments(project_id,workstream_id,user_id) values('${p}','${AREA}','${A}'),('${p}','${AREA}','${B}')`,
  );
}, 30000);
afterAll(async () => {
  await db.close();
});
it("RPC role cannot log in, bypass RLS or be assumed by clients; anon cannot execute", async () => {
  expect(
    (
      await db.query(
        "select rolcanlogin,rolbypassrls from pg_roles where rolname='portal_submission_writer'",
      )
    ).rows,
  ).toEqual([{ rolcanlogin: false, rolbypassrls: false }]);
  expect(
    (
      await db.query(
        "select pg_has_role('authenticated','portal_submission_writer','MEMBER') as member",
      )
    ).rows,
  ).toEqual([{ member: false }]);
  await db.exec("set role anon");
  try {
    await expect(db.query(call())).rejects.toThrow();
  } finally {
    await db.exec("reset role");
  }
});
it("direct table creation and direct revision bypass are blocked even for coordinator", async () => {
  await expect(
    asUser(
      C,
      `insert into portal_work_documents(project_id,id,workstream_id,kind) values('${p}','${DOC}','${AREA}','submission')`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(
      A,
      `insert into portal_document_revisions(project_id,document_id,revision,title,body) values('${p}','${DOC}',1,'a','b')`,
    ),
  ).rejects.toThrow();
});
it("atomic RPC creates shell, revision and receipt once; exact replay returns original result", async () => {
  const first = await asUser(A, call());
  const replay = await asUser(A, call());
  expect(first.rows).toEqual(replay.rows);
  expect(first.rows).toEqual([{ result: { document_id: DOC, revision: 1 } }]);
  expect(
    (await db.query(`select id from portal_work_documents where id='${DOC}'`))
      .rows,
  ).toHaveLength(1);
  expect(
    (await db.query("select * from portal_private.submission_receipts")).rows,
  ).toHaveLength(1);
  await expect(asUser(A, call(DOC, REQ, 0, "다른 결과"))).rejects.toThrow(
    "different payload",
  );
});
it("failed initial revision rolls back document shell and receipt", async () => {
  const doc = "20000000-0000-4000-8000-000000000099",
    req = "30000000-0000-4000-8000-000000000099";
  await expect(asUser(A, call(doc, req, 0, ""))).rejects.toThrow();
  expect(
    (await db.query(`select id from portal_work_documents where id='${doc}'`))
      .rows,
  ).toHaveLength(0);
  expect(
    (
      await db.query(
        `select request_id from portal_private.submission_receipts where request_id='${req}'`,
      )
    ).rows,
  ).toHaveLength(0);
});
it("same-area other author and nonmember cannot append; stale revision cannot overwrite", async () => {
  const next = "30000000-0000-4000-8000-000000000002";
  await expect(asUser(B, call(DOC, next, 1))).rejects.toThrow();
  await expect(asUser(N, call(DOC, next, 1))).rejects.toThrow();
  await asUser(A, call(DOC, next, 1, "두 번째"));
  await expect(
    asUser(A, call(DOC, "30000000-0000-4000-8000-000000000003", 1)),
  ).rejects.toThrow("revision conflict");
  expect(
    (
      await db.query(
        "select revision from portal_document_revisions order by revision",
      )
    ).rows,
  ).toEqual([{ revision: 1 }, { revision: 2 }]);
});
it("current assignment checked before replay and receipts remain inaccessible", async () => {
  await expect(
    asUser(A, "select * from portal_private.submission_receipts"),
  ).rejects.toThrow();
  await asUser(
    C,
    `update portal_workstream_assignments set active=false where user_id='${A}'`,
  );
  await expect(asUser(A, call())).rejects.toThrow("current project role");
});

it("payload hash normalizes nullable test summary exactly like stored content", async () => {
  const doc = "20000000-0000-4000-8000-000000000010",
    req = "30000000-0000-4000-8000-000000000010";
  const base = call(doc, req);
  const first = await asUser(C, base.replace("'가상 검사'", "null"));
  const replay = await asUser(C, base.replace("'가상 검사'", "''"));
  expect(first.rows).toEqual(replay.rows);
});
