import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect } from "vitest";
let db: PGlite, p: string;
const C = "00000000-0000-4000-8000-000000000001",
  A = "00000000-0000-4000-8000-000000000002",
  R = "00000000-0000-4000-8000-000000000003",
  N = "00000000-0000-4000-8000-000000000004",
  AREA = "10000000-0000-4000-8000-000000000001",
  OTHER = "10000000-0000-4000-8000-000000000002",
  GUIDE = "20000000-0000-4000-8000-000000000001",
  DOC = "20000000-0000-4000-8000-000000000002",
  REVIEW = "30000000-0000-4000-8000-000000000010";
const request = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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
const write = (
  doc: string,
  kind: string,
  rev: number,
  req: string,
  guide: string | null = null,
  guideRev: number | null = null,
  area = AREA,
) =>
  `select portal_write_document_v2('${p}','${area}','${doc}','${kind}',${rev},'가상 제목','가상 내용','검사 설명',null,${guide ? `'${guide}'` : "null"},${guideRev ?? "null"},'${req}') as result`;
const review = (outcome = "comment", req = REVIEW, body = "버전 검토") =>
  `select portal_review_document('${p}','${DOC}',1,'${outcome}','${body}','${req}') as result`;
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
    `insert into auth.users values('${C}'),('${A}'),('${R}'),('${N}');insert into portal_memberships values('${p}','${C}','coordinator'),('${p}','${A}','developer'),('${p}','${R}','reviewer')`,
  );
  for (const file of [
    "workstream-access-proposal",
    "submission-revisions-proposal",
    "atomic-submission-proposal",
    "guideline-review-proposal",
  ])
    await db.exec(readFileSync(`docs/schema/${file}.sql`, "utf8"));
  await asUser(
    C,
    `insert into portal_workstreams(project_id,id,title) values('${p}','${AREA}','기본 분야'),('${p}','${OTHER}','다른 분야')`,
  );
  await asUser(
    C,
    `insert into portal_workstream_assignments(project_id,workstream_id,user_id) values('${p}','${AREA}','${A}')`,
  );
  await asUser(C, write(GUIDE, "guideline", 0, request(1)));
}, 30000);
afterAll(async () => {
  await db.close();
});
it("new submission requires exact guide; failure creates no shell; old API cannot bypass", async () => {
  await expect(
    asUser(A, write(DOC, "submission", 0, request(2))),
  ).rejects.toThrow("exact guideline");
  expect(
    (await db.query(`select id from portal_work_documents where id='${DOC}'`))
      .rows,
  ).toHaveLength(0);
  await expect(
    asUser(
      A,
      `select portal_write_document('${p}','${AREA}','${DOC}','submission',0,'x','x','',null,'${request(2)}')`,
    ),
  ).rejects.toThrow("permission denied");
  await asUser(A, write(DOC, "submission", 0, request(2), GUIDE, 1));
});
it("old guide version stays bound after guide changes and submission gets a new revision", async () => {
  await asUser(C, write(GUIDE, "guideline", 1, request(3)));
  await asUser(A, write(DOC, "submission", 1, request(4), GUIDE, 2));
  expect(
    (
      await asUser(
        R,
        `select revision,guideline_revision from portal_document_revisions where document_id='${DOC}' order by revision`,
      )
    ).rows,
  ).toEqual([
    { revision: 1, guideline_revision: 1 },
    { revision: 2, guideline_revision: 2 },
  ]);
});
it("wrong workstream, nonexistent guide version and submission-as-guide are rejected atomically", async () => {
  const otherGuide = "20000000-0000-4000-8000-000000000099";
  await asUser(
    C,
    write(otherGuide, "guideline", 0, request(5), null, null, OTHER),
  );
  await expect(
    asUser(A, write(DOC, "submission", 2, request(6), otherGuide, 1)),
  ).rejects.toThrow("same project and workstream");
  await expect(
    asUser(A, write(DOC, "submission", 2, request(7), GUIDE, 99)),
  ).rejects.toThrow("foreign key");
  await expect(
    asUser(A, write(DOC, "submission", 2, request(8), DOC, 1)),
  ).rejects.toThrow("same project and workstream");
  expect(
    (
      await db.query(
        `select revision from portal_document_revisions where document_id='${DOC}'`,
      )
    ).rows,
  ).toHaveLength(2);
});
it("review is an atomic idempotent exact-version event; changed payload conflicts", async () => {
  const first = await asUser(R, review());
  const replay = await asUser(R, review());
  expect(first.rows).toEqual(replay.rows);
  expect(
    (await db.query("select document_revision from portal_document_reviews"))
      .rows,
  ).toEqual([{ document_revision: 1 }]);
  await expect(asUser(R, review("changes_requested"))).rejects.toThrow(
    "different payload",
  );
  await expect(
    asUser(R, review("comment", REVIEW, "changed text")),
  ).rejects.toThrow("different payload");
});
it("review acceptance restricted to coordinator; only submissions reviewed; direct inserts disabled", async () => {
  await expect(asUser(A, review("accepted", request(11)))).rejects.toThrow(
    "current role",
  );
  await expect(asUser(R, review("accepted", request(11)))).rejects.toThrow(
    "current role",
  );
  await asUser(C, review("accepted", request(11)));
  await expect(
    asUser(
      C,
      `select portal_review_document('${p}','${GUIDE}',1,'accepted','not submission','${request(12)}')`,
    ),
  ).rejects.toThrow("submission revision");
  await expect(
    asUser(
      C,
      `insert into portal_document_reviews(project_id,document_id,document_revision,outcome,body) values('${p}','${DOC}',1,'accepted','bypass')`,
    ),
  ).rejects.toThrow("permission denied");
});
it("failed review leaves no receipt and nonmember cannot read or invoke", async () => {
  await expect(asUser(R, review("comment", request(13), ""))).rejects.toThrow();
  expect(
    (
      await db.query(
        `select request_id from portal_private.submission_receipts where request_id='${request(13)}'`,
      )
    ).rows,
  ).toHaveLength(0);
  await expect(asUser(N, review())).rejects.toThrow("current role");
  expect(
    (await asUser(N, "select * from portal_document_reviews")).rows,
  ).toHaveLength(0);
});
it("revoked reviewer cannot replay; historical exact-version review is retained", async () => {
  await db.exec(`delete from portal_memberships where user_id='${R}'`);
  await expect(asUser(R, review())).rejects.toThrow("current role");
  expect(
    (
      await db.query(
        `select document_revision from portal_document_reviews where reviewer_id='${R}'`,
      )
    ).rows,
  ).toEqual([{ document_revision: 1 }]);
});
it("latest RPCs expose no anonymous execution, auth-user directory or membership update privilege", async () => {
  expect(
    (
      await db.query(
        "select has_function_privilege('anon','public.portal_write_document_v2(uuid,uuid,uuid,text,integer,text,text,text,text,uuid,integer,uuid)','EXECUTE') as write,has_function_privilege('anon','public.portal_review_document(uuid,uuid,integer,text,text,uuid)','EXECUTE') as review",
      )
    ).rows,
  ).toEqual([{ write: false, review: false }]);
  expect(
    (
      await db.query(
        "select has_table_privilege('portal_submission_writer','auth.users','SELECT') as directory,has_column_privilege('portal_submission_writer','portal_memberships','role','UPDATE') as role_update,has_column_privilege('portal_submission_writer','portal_workstream_assignments','active','UPDATE') as assignment_update",
      )
    ).rows,
  ).toEqual([
    { directory: false, role_update: false, assignment_update: false },
  ]);
});
