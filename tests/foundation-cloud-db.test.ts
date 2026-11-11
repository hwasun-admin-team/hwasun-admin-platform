import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

// Only synthetic IDs and object metadata in an isolated local database. No live service or actual file is used.
let db: PGlite;
const runner = "foundation_fixture_migrator";
const executor = "portal_foundation_executor";
const project = "41000000-0000-4000-8000-000000000001";
const other = "41000000-0000-4000-8000-000000000002";
const owner = "42000000-0000-4000-8000-000000000001";
const writer = "42000000-0000-4000-8000-000000000002";
const reviewer = "42000000-0000-4000-8000-000000000003";
const teacher = "42000000-0000-4000-8000-000000000004";
const outsider = "42000000-0000-4000-8000-000000000005";
const secondCoordinator = "42000000-0000-4000-8000-000000000006";
const registeredReviewer = "42000000-0000-4000-8000-000000000007";
const programA = "43000000-0000-4000-8000-000000000001";
const programB = "43000000-0000-4000-8000-000000000002";
const mime = "application/pdf", size = 24;

type Item = {
  id: string; projectId: string; revision: number; originalVersionId: string; currentVersionId: string;
  metadata: Record<string, unknown>; reviewState: string;
};
type Version = { id: string; version: number; metadata: Record<string, unknown>; path: string };
type Snapshot = { contractVersion: string; projectId: string; role: string; canApprove: boolean; items: Item[]; versions: Version[] };
const metadata = (overrides: Record<string, unknown> = {}) => ({
  bundleId: "programs", programId: programA, title: "Synthetic source form", documentKind: "blankForm",
  revisionDate: "2026-11-11", appliesFrom: "2026-08-01", appliesTo: "2026-12-31",
  referenceLocation: "synthetic-original", reviewNote: "Software verification only", visibility: "operators", ...overrides,
});
async function asUser<T>(actor: string, sql: string, args: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  try { return await db.query<T>(sql, args); } finally { await db.exec("reset role"); }
}
async function command(actor: string, requestId: string, value: unknown, projectId = project, expectedActor = actor): Promise<unknown> {
  return (await asUser<{ result: unknown }>(actor, "select public.portal_foundation_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as result", [projectId, expectedActor || null, requestId, JSON.stringify(value)])).rows[0].result;
}
async function read(actor = writer, itemId: string | null = null, projectId = project, expectedActor = actor): Promise<Snapshot> {
  return (await asUser<{ result: Snapshot }>(actor, "select public.portal_foundation_read($1::uuid,$2::uuid,$3::uuid) as result", [projectId, expectedActor || null, itemId])).rows[0].result;
}
async function prepare(options: { id?: string; expectedRevision?: number; actor?: string; sha?: string; meta?: Record<string, unknown>; filename?: string; mime?: string } = {}) {
  const actor = options.actor ?? writer, itemId = options.id ?? randomUUID(), requestId = randomUUID();
  const m = options.mime ?? mime, filename = options.filename ?? "synthetic-form.pdf", sha = options.sha ?? "a".repeat(64);
  const result = await command(actor, requestId, { type: "prepare", itemId, expectedRevision: options.expectedRevision ?? 0, filename, mime: m, size, sha256: sha, metadata: options.meta ?? metadata() }) as { uploadId: string; path: string };
  return { actor, itemId, requestId, path: result.path, mime: m, sha, filename };
}
async function put(upload: Awaited<ReturnType<typeof prepare>>, overrides: Record<string, unknown> = {}) {
  return asUser(upload.actor, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-foundation',$1,$2,$3::jsonb)", [upload.path, upload.actor, JSON.stringify({ size, mimetype: upload.mime, ...overrides })]);
}
async function commit(upload: Awaited<ReturnType<typeof prepare>>): Promise<Item> {
  return await command(upload.actor, upload.requestId, { type: "commit" }) as Item;
}
async function createItem(meta = metadata(), actor = writer) {
  const upload = await prepare({ actor, meta }); await put(upload);
  return { upload, item: await commit(upload) };
}
async function approve(item: Item, actor = writer) {
  await command(actor, randomUUID(), { type: "submit", itemId: item.id, expectedRevision: item.revision });
  return await command(owner, randomUUID(), { type: "approve", itemId: item.id, expectedRevision: item.revision }) as Item;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create role ${runner} nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to ${runner};alter schema public owner to ${runner};
    create schema auth;create table auth.users(id uuid primary key,email_confirmed_at timestamptz);alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;
    grant references on auth.users to ${runner};grant select(id,email_confirmed_at) on auth.users to ${runner} with grant option;
    create schema storage authorization ${runner};
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant='';set role ${runner};
    create schema portal_private;grant usage on schema public,portal_private to authenticated;
    create table public.portal_projects(id uuid primary key,name text);
    create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
    alter table public.portal_memberships enable row level security;
    grant select on public.portal_memberships to authenticated;
    create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
    alter default privileges in schema public,portal_private grant execute on functions to service_role;
  `);
  const files = readdirSync("supabase/migrations").filter(name => /^\d{14}_protected_foundation_library.sql$/.test(name));
  // CI/default runs require the deployable migration. Root may explicitly test
  // a local draft before its server-generated migration version is available.
  const useDraft = files.length === 0 && process.env.FOUNDATION_DRAFT_TEST === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  expect(files.length === 1 || useDraft, "A canonical migration is required except for an explicit local FOUNDATION_DRAFT_TEST=1 run").toBe(true);
  const path = useDraft ? "supabase/protected_foundation_library.draft.sql" : `supabase/migrations/${files[0]}`;
  const enrollmentFiles = readdirSync("supabase/migrations").filter(name => /^\d{14}_foundation_member_enrollment\.sql$/.test(name));
  const useEnrollmentDraft = enrollmentFiles.length === 0 && process.env.FOUNDATION_ENROLLMENT_DRAFT_TEST === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  expect(enrollmentFiles.length === 1 || useEnrollmentDraft, "A canonical member-enrollment migration is required except for explicit local FOUNDATION_ENROLLMENT_DRAFT_TEST=1").toBe(true);
  const enrollmentPath = useEnrollmentDraft ? "supabase/foundation_member_enrollment.draft.sql" : `supabase/migrations/${enrollmentFiles[0]}`;
  const source = readFileSync(path, "utf8");
  try { await db.exec(source); } catch (error) {
    const e = error as { position?: string; internalPosition?: string; internalQuery?: string; message?: string };
    console.error({ message: e.message, position: e.position, internalPosition: e.internalPosition, internalQuery: e.internalQuery, sourceExcerpt: source.slice(Math.max(0, Number(e.position) - 200), Number(e.position) + 200) });
    throw error;
  }
  expect((await db.query<{ role: string }>("select current_user as role")).rows[0].role).toBe(runner);
  await db.exec("reset role");
  // Auth policies require the native migration-admin boundary; the original
  // library migration above still runs as its non-superuser fixture owner.
  await db.exec(readFileSync(enrollmentPath, "utf8"));
  await db.query("insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()", [[owner, writer, reviewer, teacher, outsider, secondCoordinator, registeredReviewer]]);
  await db.query("insert into public.portal_projects(id,name) values($1,'synthetic-project'),($2,'other-synthetic-project')", [project, other]);
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'coordinator'),($1,$3,'developer'),($1,$4,'reviewer'),($1,$5,'reviewer'),($1,$6,'coordinator'),($1,$7,'reviewer')", [project, owner, writer, reviewer, teacher, secondCoordinator, registeredReviewer]);
}, 30000);
afterAll(async () => { await db?.close(); });

it("requires explicit operator enrollment; only the first coordinator can bootstrap the empty registry", async () => {
  await expect(command(writer, randomUUID(), { type: "bootstrap" })).rejects.toMatchObject({ code: "42501" });
  await expect(read(reviewer)).rejects.toMatchObject({ code: "P0002" });
  expect(await command(owner, randomUUID(), { type: "bootstrap" })).toMatchObject({ operator: true, canApprove: true });
  expect(await command(owner, randomUUID(), { type: "bootstrap" })).toMatchObject({ operator: true, canApprove: true });
  await expect(command(secondCoordinator, randomUUID(), { type: "bootstrap" })).rejects.toMatchObject({ code: "42501" });
  await expect(prepare({ actor: writer })).rejects.toMatchObject({ code: "42501" });
  expect(await command(owner, randomUUID(), { type: "grantOperator", userId: writer, canApprove: false })).toMatchObject({ granted: true });
  expect(await command(owner, randomUUID(), { type: "grantOperator", userId: registeredReviewer, canApprove: false })).toMatchObject({ granted: true });
  expect(await read(writer)).toMatchObject({ contractVersion: "foundation-library-1", projectId: project, role: "operator", canApprove: false, items: [] });
  expect((await read(registeredReviewer)).role).toBe("operator");
  await expect(command(writer, randomUUID(), { type: "grantOperator", userId: reviewer, canApprove: true })).rejects.toMatchObject({ code: "42501" });
});

it("uses a private bucket, immutable base tables, non-bypass executor and tight function grants", async () => {
  expect((await db.query("select public,file_size_limit from storage.buckets where id='hwasun-foundation'")).rows[0]).toEqual({ public: false, file_size_limit: 20971520 });
  expect((await db.query("select rolsuper,rolbypassrls,rolcanlogin from pg_roles where rolname=$1", [executor])).rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcanlogin: false });
  const membership = await db.query<{ inherit_option: boolean; set_option: boolean }>("select inherit_option,set_option from pg_auth_members where roleid=$1::regrole and member=$2::regrole", [executor, runner]);
  expect(membership.rows.length).toBeGreaterThan(0);
  expect(membership.rows.every(row => !row.inherit_option && !row.set_option)).toBe(true);
  const fns = await db.query<{ oid: number; name: string }>("select oid,proname as name from pg_proc where proowner=$1::regrole", [executor]);
  expect(fns.rows.length).toBeGreaterThan(4);
  const allowed = new Set(["foundation_storage_allowed", "foundation_read", "foundation_command", "portal_foundation_read", "portal_foundation_command"]);
  for (const fn of fns.rows) {
    const privileges = (await db.query("select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('service_role',$1,'execute') service,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('authenticated',$1,'execute with grant option') grantable", [fn.oid])).rows[0];
    expect(privileges).toEqual({ anon: false, service: false, authenticated: allowed.has(fn.name), grantable: false });
  }
  for (const table of ["portal_foundation_items", "portal_foundation_versions", "portal_foundation_uploads", "portal_foundation_operators", "portal_foundation_teaching_assignments", "portal_foundation_reviews"]) {
    await expect(asUser(writer, `select * from public.${table}`)).rejects.toMatchObject({ code: "42501" });
    expect((await db.query<{ enabled: boolean }>("select relrowsecurity as enabled from pg_class where oid=$1::regclass", [`public.${table}`])).rows[0].enabled).toBe(true);
  }
});

it("does not let the final approver demote the last remaining approval authority", async () => {
  await expect(command(owner, randomUUID(), { type: "grantOperator", userId: owner, canApprove: false })).rejects.toMatchObject({ code: "22023" });
  expect((await read(owner)).canApprove).toBe(true);
});

it("denies anonymous, unregistered members, outsiders, wrong projects and actor spoofing", async () => {
  for (const actor of [reviewer, outsider, secondCoordinator]) {
    await expect(read(actor)).rejects.toMatchObject({ code: "42501" });
    await expect(prepare({ actor })).rejects.toMatchObject({ code: "42501" });
  }
  await expect(read(writer, null, other)).rejects.toMatchObject({ code: "42501" });
  await expect(read(writer, null, project, owner)).rejects.toMatchObject({ code: "42501" });
  await expect(command(writer, randomUUID(), { type: "bootstrap" }, project, owner)).rejects.toMatchObject({ code: "42501" });
  await db.exec("set role anon");
  try { await expect(db.query("select public.portal_foundation_read($1,$2,null)", [project, owner])).rejects.toMatchObject({ code: "42501" }); } finally { await db.exec("reset role"); }
});

it("keeps original and revised metadata/paths immutable and replays only the same upload receipt", async () => {
  const initial = await createItem();
  expect(initial.item).toMatchObject({ id: initial.upload.itemId, revision: 1, originalVersionId: initial.upload.requestId, currentVersionId: initial.upload.requestId, reviewState: "draft", metadata: metadata() });
  const newMetadata = metadata({ title: "Revised synthetic form", revisionDate: "2026-11-12" });
  const secondUpload = await prepare({ id: initial.item.id, expectedRevision: 1, actor: registeredReviewer, sha: "b".repeat(64), meta: newMetadata });
  await put(secondUpload); const second = await commit(secondUpload);
  expect(second).toMatchObject({ revision: 2, originalVersionId: initial.upload.requestId, currentVersionId: secondUpload.requestId, metadata: newMetadata });
  const snapshot = await read(writer, second.id);
  expect(snapshot.versions.map(version => version.id)).toEqual([initial.upload.requestId, secondUpload.requestId]);
  expect(snapshot.versions[0].metadata).toEqual(metadata());
  expect(snapshot.versions[1].metadata).toEqual(newMetadata);
  expect(snapshot.versions[0].path).not.toBe(snapshot.versions[1].path);
  expect(await commit(initial.upload)).toEqual(initial.item);
  expect((await read(writer, second.id)).items[0].revision).toBe(2);
  await expect(asUser(writer, "update public.portal_foundation_items set revision=9 where id=$1", [second.id])).rejects.toMatchObject({ code: "42501" });
  await expect(asUser(writer, "delete from public.portal_foundation_versions where item_id=$1", [second.id])).rejects.toMatchObject({ code: "42501" });
  expect((await asUser(writer, "update storage.objects set metadata='{}' where name=$1 returning name", [initial.upload.path])).rows).toEqual([]);
  expect((await asUser(writer, "delete from storage.objects where name=$1 returning name", [initial.upload.path])).rows).toEqual([]);
});

it("rejects stale updates and enables cleanup only after a pending upload is explicitly cancelled", async () => {
  const first = await createItem();
  const left = await prepare({ id: first.item.id, expectedRevision: 1, sha: "b".repeat(64) });
  const right = await prepare({ id: first.item.id, expectedRevision: 1, sha: "c".repeat(64) });
  await put(left); await put(right); await commit(left);
  await expect(commit(right)).rejects.toMatchObject({ code: "40001" });
  expect((await asUser(writer, "delete from storage.objects where name=$1 returning name", [right.path])).rows).toEqual([]);
  expect(await command(writer, right.requestId, { type: "cancel" })).toMatchObject({ cancelled: true });
  await expect(commit(right)).rejects.toMatchObject({ code: "40001" });
  expect((await asUser(writer, "delete from storage.objects where name=$1 returning name", [right.path])).rows).toHaveLength(1);
  expect((await read(writer, first.item.id)).versions).toHaveLength(2);
});

it("requires submit then approver confirmation of the exact current revision; new content resets approval", async () => {
  const first = await createItem();
  await expect(command(owner, randomUUID(), { type: "approve", itemId: first.item.id, expectedRevision: 1 })).rejects.toBeDefined();
  const submitted = await command(writer, randomUUID(), { type: "submit", itemId: first.item.id, expectedRevision: 1 }) as Item;
  expect(submitted.reviewState).toBe("submitted");
  await expect(command(writer, randomUUID(), { type: "approve", itemId: first.item.id, expectedRevision: 1 })).rejects.toMatchObject({ code: "42501" });
  const approved = await command(owner, randomUUID(), { type: "approve", itemId: first.item.id, expectedRevision: 1 }) as Item;
  expect(approved.reviewState).toBe("approved");
  const next = await prepare({ id: first.item.id, expectedRevision: 1, sha: "d".repeat(64) }); await put(next);
  const revised = await commit(next);
  expect(revised).toMatchObject({ revision: 2, reviewState: "draft" });
  await expect(command(owner, randomUUID(), { type: "approve", itemId: first.item.id, expectedRevision: 1 })).rejects.toMatchObject({ code: "40001" });
  expect((await read(writer, first.item.id)).versions).toHaveLength(2);
  const evidence = await db.query<{ revision: number; version_id: string; action: string; actor_id: string }>("select revision,version_id,action,actor_id from public.portal_foundation_reviews where project_id=$1 and item_id=$2 order by action", [project, first.item.id]);
  expect(evidence.rows).toEqual([
    { revision: 1, version_id: first.upload.requestId, action: "approved", actor_id: owner },
    { revision: 1, version_id: first.upload.requestId, action: "submitted", actor_id: writer },
  ]);
});

it("teachers see only explicitly assigned educational files; finance and other-program objects remain inaccessible", async () => {
  const visible = await createItem(metadata({ bundleId: "attendance", programId: programA, visibility: "teaching" })); await approve(visible.item);
  const otherProgram = await createItem(metadata({ bundleId: "attendance", programId: programB, visibility: "teaching" })); await approve(otherProgram.item);
  const finance = await createItem(metadata({ bundleId: "payments", programId: programA, documentKind: "signedCopy", visibility: "operators" })); await approve(finance.item);
  await expect(read(teacher)).rejects.toMatchObject({ code: "42501" });
  expect((await asUser(teacher, "select name from storage.objects where name=$1", [visible.upload.path])).rows).toEqual([]);
  expect(await command(owner, randomUUID(), { type: "assignTeacher", userId: teacher, programId: programA })).toMatchObject({ assigned: true });
  const snapshot = await read(teacher);
  expect(snapshot.role).toBe("teacher");
  expect(snapshot.canApprove).toBe(false);
  expect(snapshot.items.map(item => item.id)).toContain(visible.item.id);
  expect(snapshot.items.map(item => item.id)).not.toContain(otherProgram.item.id);
  expect(snapshot.items.map(item => item.id)).not.toContain(finance.item.id);
  expect((await asUser(teacher, "select name from storage.objects where name=$1", [visible.upload.path])).rows).toHaveLength(1);
  for (const path of [otherProgram.upload.path, finance.upload.path]) expect((await asUser(teacher, "select name from storage.objects where name=$1", [path])).rows).toEqual([]);
  await expect(prepare({ actor: teacher })).rejects.toMatchObject({ code: "42501" });
  await expect(prepare({ meta: metadata({ bundleId: "payments", visibility: "teaching" }) })).rejects.toBeDefined();
});

it("validates reserved object identity, MIME, metadata and payload fields before registering a version", async () => {
  const pending = await prepare();
  await expect(commit(pending)).rejects.toMatchObject({ code: "22023" });
  await expect(asUser(writer, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-foundation',$1,$2,'{}')", [pending.path.replace(writer, outsider), writer])).rejects.toMatchObject({ code: "42501" });
  await expect(asUser(reviewer, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-foundation',$1,$2,'{}')", [pending.path, reviewer])).rejects.toMatchObject({ code: "42501" });
  await put(pending, { mimetype: "image/png" });
  await expect(commit(pending)).rejects.toMatchObject({ code: "22023" });
  await expect(command(writer, pending.requestId, { type: "prepare", itemId: pending.itemId, expectedRevision: 0, filename: "changed.pdf", mime, size, sha256: "a".repeat(64), metadata: metadata() })).rejects.toMatchObject({ code: "40001" });
  await expect(prepare({ filename: "../escape.pdf" })).rejects.toMatchObject({ code: "22023" });
  await expect(prepare({ meta: metadata({ arbitrarySecretField: "not permitted" }) })).rejects.toMatchObject({ code: "22023" });
  await expect(prepare({ meta: metadata({ appliesFrom: "2026-12-01", appliesTo: "2026-11-01" }) })).rejects.toMatchObject({ code: "22023" });
});

it("rejects missing or null file identity fields with a controlled contract error", async () => {
  const base: Record<string, unknown> = { type: "prepare", itemId: randomUUID(), expectedRevision: 0, filename: "synthetic-form.pdf", mime, size, sha256: "a".repeat(64), metadata: metadata() };
  for (const field of ["sha256", "mime", "filename"]) {
    for (const missing of [false, true]) {
      const value: Record<string, unknown> = { ...base, itemId: randomUUID() };
      if (missing) delete value[field]; else value[field] = null;
      await expect(command(writer, randomUUID(), value)).rejects.toMatchObject({ code: "22023" });
    }
  }
});

it("cannot submit or approve a revision without an explicit numeric expected revision", async () => {
  const created = await createItem();
  for (const expectedRevision of [undefined, null, "1"]) {
    const value: Record<string, unknown> = { type: "submit", itemId: created.item.id };
    if (expectedRevision !== undefined) value.expectedRevision = expectedRevision;
    await expect(command(writer, randomUUID(), value)).rejects.toMatchObject({ code: "22023" });
  }
  expect((await read(writer, created.item.id)).items[0].reviewState).toBe("draft");
  await command(writer, randomUUID(), { type: "submit", itemId: created.item.id, expectedRevision: 1 });
  for (const expectedRevision of [undefined, null, "1"]) {
    const value: Record<string, unknown> = { type: "approve", itemId: created.item.id };
    if (expectedRevision !== undefined) value.expectedRevision = expectedRevision;
    await expect(command(owner, randomUUID(), value)).rejects.toMatchObject({ code: "22023" });
  }
  expect((await read(writer, created.item.id)).items[0].reviewState).toBe("submitted");
});

it("preserves review-note line breaks and tabs while rejecting other control characters", async () => {
  const note = "Synthetic first line\nSecond line\r\n\tIndented note";
  const created = await createItem(metadata({ reviewNote: note }));
  expect(created.item.metadata.reviewNote).toBe(note);
  expect((await read(writer, created.item.id)).versions[0].metadata.reviewNote).toBe(note);
  await expect(prepare({ meta: metadata({ reviewNote: "invalid\u0001note" }) })).rejects.toMatchObject({ code: "22023" });
});

it("does not expose an older operators-only original when a later revision is shared for teaching", async () => {
  const original = await createItem(metadata({ bundleId: "contracts", programId: programA, documentKind: "signedCopy", visibility: "operators" }));
  const shared = await prepare({ id: original.item.id, expectedRevision: 1, sha: "e".repeat(64), meta: metadata({ bundleId: "attendance", programId: programA, visibility: "teaching" }) });
  await put(shared); await commit(shared);
  const snapshot = await read(teacher, original.item.id);
  expect(snapshot.items.map(item => item.id)).toContain(original.item.id);
  expect(snapshot.versions.map(version => version.id)).toContain(shared.requestId);
  expect(snapshot.versions.map(version => version.id)).not.toContain(original.upload.requestId);
  expect((await asUser(teacher, "select name from storage.objects where name=$1", [original.upload.path])).rows).toEqual([]);
  expect((await asUser(teacher, "select name from storage.objects where name=$1", [shared.path])).rows).toHaveLength(1);
});

it("accepts the supported document, spreadsheet and image MIME types without treating them as editable HWP/PDF", async () => {
  const formats = [
    ["form.hwp", "application/x-hwp"], ["form.hwpx", "application/vnd.hancom.hwpx"],
    ["table.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], ["table.xls", "application/vnd.ms-excel"],
    ["table.csv", "text/csv"], ["scan.png", "image/png"], ["scan.jpg", "image/jpeg"], ["scan.webp", "image/webp"], ["scan.heic", "image/heic"],
  ];
  for (const [filename, fileMime] of formats) {
    const upload = await prepare({ filename, mime: fileMime }); await put(upload);
    expect((await commit(upload)).revision).toBe(1);
  }
  await expect(prepare({ filename: "payload.html", mime: "text/html" })).rejects.toMatchObject({ code: "22023" });
});

it("revocation prevents later metadata, object reads and commit even if a reservation was made earlier", async () => {
  const pending = await prepare(); await put(pending);
  const visibleBefore = await createItem();
  await db.query("delete from public.portal_memberships where project_id=$1 and user_id=$2", [project, writer]);
  try {
    await expect(read()).rejects.toMatchObject({ code: "42501" });
    await expect(commit(pending)).rejects.toMatchObject({ code: "42501" });
    expect((await asUser(writer, "select name from storage.objects where name=$1", [visibleBefore.upload.path])).rows).toEqual([]);
  } finally {
    await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'developer')", [project, writer]);
  }
});
