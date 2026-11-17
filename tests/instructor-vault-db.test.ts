import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect } from "vitest";
let db: PGlite;
const p = "a1000000-0000-4000-8000-000000000001",
  u = "a2000000-0000-4000-8000-000000000001",
  person = "a3000000-0000-4000-8000-000000000001",
  program = "a4000000-0000-4000-8000-000000000001",
  id = "a5000000-0000-4000-8000-000000000001";
beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    `create role anon;create role authenticated;create role portal_foundation_executor;create schema portal_private;grant usage on schema portal_private to authenticated,portal_foundation_executor;create schema storage;grant usage on schema storage to authenticated;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key,bucket_id text,name text,owner_id text,metadata jsonb);alter table storage.objects enable row level security;grant select,insert on storage.objects to authenticated;create table portal_projects(id uuid primary key);create table portal_documents(project_id uuid,id uuid);alter table portal_documents enable row level security;create table portal_document_versions(project_id uuid,document_id uuid,id uuid,filename text,mime text,size int,sha256 text);alter table portal_document_versions enable row level security;create table portal_people_records(project_id uuid,id uuid,kind text,data jsonb default '{"engagementType":"external"}',primary key(project_id,id));create table portal_people_assignments(project_id uuid,program_id uuid,instructor_id uuid);grant select on portal_people_records,portal_people_assignments to portal_foundation_executor;create function portal_private.foundation_actor() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function portal_private.access_admin(p uuid) returns boolean language sql stable as $$select current_setting('request.jwt.claim.sub',true)='${u}' and p='${p}'::uuid$$;create function portal_private.access_person_deleted(p uuid,i uuid) returns boolean language sql stable as $$select false$$;insert into portal_projects values('${p}');insert into portal_people_records(project_id,id,kind) values('${p}','${person}','instructor');insert into portal_people_assignments values('${p}','${program}','${person}');`,
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261117040000_instructor_vault.sql",
      "utf8",
    ),
  );
}, 30000);
afterAll(async () => {
  await db?.close();
});
async function cmd(c: object, request = crypto.randomUUID(), actor = u) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    actor,
  ]);
  try {
    return (
      await db.query<{ result: any }>(
        "select portal_instructor_vault_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result",
        [p, actor, request, JSON.stringify(c)],
      )
    ).rows[0].result;
  } finally {
    await db.exec("reset role");
  }
}
const contract = {
  type: "save",
  kind: "contract",
  id,
  instructorId: person,
  expectedRevision: 0,
  data: {
    year: 2026,
    semester: 2,
    start: "2026-09-01",
    end: "2026-12-31",
    programIds: [program],
    firstRate: 50000,
    extraRate: 20000,
    bank: "SYNTHETIC",
    account: "000",
    holder: "SYNTHETIC",
    state: "draft",
  },
};
it("stores private contract with exact retry and optimistic conflict", async () => {
  const request = crypto.randomUUID();
  const a = await cmd(contract, request);
  expect(a.revision).toBe(1);
  expect(await cmd(contract, request)).toEqual(a);
  await expect(
    cmd({ ...contract, data: { ...contract.data, firstRate: 1 } }, request),
  ).rejects.toThrow("request reused");
  await expect(cmd(contract)).rejects.toThrow("conflict");
});
it("denies outsider, direct table access and wrong program assignments", async () => {
  await expect(
    cmd(contract, crypto.randomUUID(), "a2000000-0000-4000-8000-000000000002"),
  ).rejects.toThrow("access required");
  await db.exec("set role authenticated");
  await expect(
    db.query("select * from portal_instructor_vault"),
  ).rejects.toThrow();
  await db.exec("reset role");
  await expect(
    cmd({
      ...contract,
      id: crypto.randomUUID(),
      data: { ...contract.data, year: 2027, programIds: [crypto.randomUUID()] },
    }),
  ).rejects.toThrow("assignment mismatch");
});
it("requires an uploaded matching object before commit and reason before revision", async () => {
  const fileId = crypto.randomUUID(),
    reserve = {
      type: "reserve",
      kind: "file",
      id: fileId,
      instructorId: person,
      expectedRevision: 0,
      data: {
        year: 2026,
        semester: 2,
        category: "identity",
        filename: "synthetic.pdf",
        mime: "application/pdf",
        size: 10,
        sha256: "a".repeat(64),
      },
    };
  const r = await cmd(reserve);
  await expect(
    cmd({
      type: "commit",
      kind: "file",
      id: fileId,
      instructorId: person,
      expectedRevision: 1,
      data: {},
    }),
  ).rejects.toThrow("verification");
  await db.query("insert into storage.objects values($1,$2,$3,$4,$5)", [
    crypto.randomUUID(),
    "hwasun-instructor-vault",
    r.data.path,
    u,
    { size: 10, mimetype: "application/pdf" },
  ]);
  const committed = await cmd({
    type: "commit",
    kind: "file",
    id: fileId,
    instructorId: person,
    expectedRevision: 1,
    data: {},
  });
  expect(committed.data.state).toBe("committed");
  await expect(
    cmd({
      type: "review",
      kind: "file",
      id: fileId,
      instructorId: person,
      expectedRevision: 2,
      data: { review: "revision", reason: "" },
    }),
  ).rejects.toThrow("reason required");
  const reviewed = await cmd({
    type: "review",
    kind: "file",
    id: fileId,
    instructorId: person,
    expectedRevision: 2,
    data: { review: "accepted", reason: "" },
  });
  expect(reviewed.data.review).toBe("accepted");
});

it("rejects missing rates and denies cross-project reads and storage objects", async () => {
  await expect(
    cmd({
      ...contract,
      id: crypto.randomUUID(),
      data: { ...contract.data, year: 2027, firstRate: null },
    }),
  ).rejects.toThrow("rates");
  await expect(cmd({ ...contract, id: crypto.randomUUID() })).rejects.toThrow(
    "term contract",
  );
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    "a2000000-0000-4000-8000-000000000002",
  ]);
  expect((await db.query("select * from storage.objects")).rows).toHaveLength(
    0,
  );
  await expect(
    db.query("select portal_instructor_vault_read($1::uuid,$2::uuid)", [
      p,
      "a2000000-0000-4000-8000-000000000002",
    ]),
  ).rejects.toThrow("access");
  await db.exec("reset role");
});

it("links a saved server journal version without reupload and rejects other projects", async () => {
  const document = "a8000000-0000-4000-8000-000000000001",
    version = "a9000000-0000-4000-8000-000000000001";
  await db.query("insert into portal_documents values($1,$2)", [p, document]);
  await db.query(
    "insert into portal_document_versions values($1,$2,$3,$4,$5,$6,$7)",
    [
      p,
      document,
      version,
      "SYNTHETIC-JOURNAL.pdf",
      "application/pdf",
      10,
      "b".repeat(64),
    ],
  );
  const command = {
    type: "linkJournal",
    kind: "file",
    id: crypto.randomUUID(),
    instructorId: person,
    expectedRevision: 0,
    data: {
      year: 2026,
      semester: 2,
      programId: program,
      documentId: document,
      versionId: version,
    },
  };
  const linked = await cmd(command);
  expect(linked.data).toMatchObject({
    category: "journal",
    source: "document-library",
    sourceDocumentId: document,
    sourceVersionId: version,
    state: "committed",
    review: "pending",
  });
  await expect(
    cmd({
      ...command,
      id: crypto.randomUUID(),
      data: { ...command.data, versionId: crypto.randomUUID() },
    }),
  ).rejects.toThrow("saved journal version");
});
