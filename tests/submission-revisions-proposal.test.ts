import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect } from "vitest";
let db: PGlite, p: string;
const C = "00000000-0000-4000-8000-000000000001",
  A = "00000000-0000-4000-8000-000000000002",
  B = "00000000-0000-4000-8000-000000000003",
  R = "00000000-0000-4000-8000-000000000004",
  N = "00000000-0000-4000-8000-000000000005";
const AREA = "10000000-0000-4000-8000-000000000001",
  DOC = "30000000-0000-4000-8000-000000000001";
async function asUser(user: string, sql: string) {
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub','${user}',false)`,
  );
  try {
    return await db.query(sql);
  } finally {
    await db.exec("reset role");
  }
}
const revision = (n: number) =>
  `insert into portal_document_revisions(project_id,document_id,revision,title,body) values('${p}','${DOC}',${n},'구현 결과','가상 테스트 설명')`;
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
  p = (await db.query<{ id: string }>("select id from portal_projects")).rows[0]
    .id;
  await db.exec(
    `insert into auth.users values('${C}'),('${A}'),('${B}'),('${R}'),('${N}');insert into portal_memberships values('${p}','${C}','coordinator'),('${p}','${A}','developer'),('${p}','${B}','developer'),('${p}','${R}','reviewer'),('${p}','${N}','developer')`,
  );
  await db.exec(
    readFileSync("docs/schema/workstream-access-proposal.sql", "utf8"),
  );
  await db.exec(
    readFileSync("docs/schema/submission-revisions-proposal.sql", "utf8"),
  );
  await asUser(
    C,
    `insert into portal_workstreams(project_id,id,title) values('${p}','${AREA}','전자결재')`,
  );
  await asUser(
    C,
    `insert into portal_workstream_assignments(project_id,workstream_id,user_id) values('${p}','${AREA}','${A}'),('${p}','${AREA}','${B}')`,
  );
}, 30000);
afterAll(async () => {
  await db.close();
});
it("only assigned developer creates submission; guideline restricted to coordinator", async () => {
  await expect(
    asUser(
      N,
      `insert into portal_work_documents(project_id,workstream_id,kind) values('${p}','${AREA}','submission')`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(
      A,
      `insert into portal_work_documents(project_id,workstream_id,kind) values('${p}','${AREA}','guideline')`,
    ),
  ).rejects.toThrow();
  await asUser(
    A,
    `insert into portal_work_documents(project_id,id,workstream_id,kind) values('${p}','${DOC}','${AREA}','submission')`,
  );
  await asUser(A, revision(1));
});
it("server-managed author/time cannot be supplied or changed; no update/delete grants", async () => {
  expect(
    (await asUser(R, "select author_id from portal_document_revisions")).rows,
  ).toEqual([{ author_id: A }]);
  await expect(
    asUser(
      A,
      `insert into portal_document_revisions(project_id,document_id,revision,title,body,author_id) values('${p}','${DOC}',2,'test','test','${C}')`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(C, `update portal_document_revisions set body='rewritten'`),
  ).rejects.toThrow();
  await expect(
    asUser(C, "delete from portal_document_revisions"),
  ).rejects.toThrow();
  await expect(
    asUser(C, `update portal_work_documents set created_by='${C}'`),
  ).rejects.toThrow();
});
it("review binds exact version; developer cannot accept own work and reviewer cannot accept", async () => {
  const review = (outcome: string) =>
    `insert into portal_document_reviews(project_id,document_id,document_revision,outcome,body) values('${p}','${DOC}',1,'${outcome}','v1 검토')`;
  await expect(asUser(A, review("accepted"))).rejects.toThrow();
  await expect(asUser(R, review("accepted"))).rejects.toThrow();
  await asUser(R, review("changes_requested"));
  await asUser(C, review("accepted"));
  await asUser(A, revision(2));
  expect(
    (
      await asUser(
        A,
        "select distinct document_revision from portal_document_reviews",
      )
    ).rows,
  ).toEqual([{ document_revision: 1 }]);
  expect(
    (
      await asUser(
        A,
        "select revision from portal_document_revisions order by revision",
      )
    ).rows,
  ).toEqual([{ revision: 1 }, { revision: 2 }]);
});
it("stale duplicate, version gap and other author writes fail without altering earlier revisions", async () => {
  await expect(asUser(A, revision(2))).rejects.toThrow("revision conflict");
  await expect(asUser(A, revision(4))).rejects.toThrow("revision conflict");
  await expect(asUser(B, revision(3))).rejects.toThrow();
  expect(
    (await asUser(A, "select revision from portal_document_revisions")).rows,
  ).toHaveLength(2);
});
it("review author spoof, update and nonexistent target version are rejected", async () => {
  await expect(
    asUser(
      C,
      `insert into portal_document_reviews(project_id,document_id,document_revision,outcome,body,reviewer_id) values('${p}','${DOC}',2,'accepted','fake','${R}')`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(C, `update portal_document_reviews set document_revision=2`),
  ).rejects.toThrow();
  await expect(
    asUser(
      R,
      `insert into portal_document_reviews(project_id,document_id,document_revision,outcome,body) values('${p}','${DOC}',99,'comment','missing')`,
    ),
  ).rejects.toThrow("foreign key");
});
it("revoked area assignment blocks new versions; old approved version is not rewritten", async () => {
  await asUser(
    C,
    `update portal_workstream_assignments set active=false where user_id='${A}'`,
  );
  await expect(asUser(A, revision(3))).rejects.toThrow();
  expect(
    (
      await asUser(
        C,
        "select distinct document_revision from portal_document_reviews",
      )
    ).rows,
  ).toEqual([{ document_revision: 1 }]);
});

it("nonmember cannot read documents; cross-project revision cannot reference another project document", async () => {
  const outsider = "00000000-0000-4000-8000-000000000099";
  const otherProject = "20000000-0000-4000-8000-000000000099";
  await db.exec(
    `insert into auth.users values('${outsider}');insert into portal_projects values('${otherProject}','Other');insert into portal_memberships values('${otherProject}','${C}','coordinator')`,
  );
  expect(
    (await asUser(outsider, "select * from portal_work_documents")).rows,
  ).toHaveLength(0);
  expect(
    (await asUser(outsider, "select * from portal_document_revisions")).rows,
  ).toHaveLength(0);
  await expect(
    asUser(
      C,
      `insert into portal_document_revisions(project_id,document_id,revision,title,body) values('${otherProject}','${DOC}',1,'cross','cross')`,
    ),
  ).rejects.toThrow();
});
it("known rollout blocker: direct two-step creation can leave an empty shell", async () => {
  const empty = "30000000-0000-4000-8000-000000000099";
  await asUser(
    C,
    `insert into portal_work_documents(project_id,id,workstream_id,kind) values('${p}','${empty}','${AREA}','guideline')`,
  );
  await expect(
    asUser(
      C,
      `insert into portal_document_revisions(project_id,document_id,revision,title,body) values('${p}','${empty}',1,'','invalid')`,
    ),
  ).rejects.toThrow();
  expect(
    (
      await asUser(
        C,
        `select id from portal_work_documents where id='${empty}'`,
      )
    ).rows,
  ).toHaveLength(1);
  expect(
    (
      await asUser(
        C,
        `select revision from portal_document_revisions where document_id='${empty}'`,
      )
    ).rows,
  ).toHaveLength(0);
});
it("known rollout blocker: generated review IDs do not provide logical retry idempotency", async () => {
  const sql = `insert into portal_document_reviews(project_id,document_id,document_revision,outcome,body) values('${p}','${DOC}',2,'comment','same logical retry')`;
  await asUser(R, sql);
  await asUser(R, sql);
  expect(
    (
      await asUser(
        R,
        "select id from portal_document_reviews where body='same logical retry'",
      )
    ).rows,
  ).toHaveLength(2);
});
