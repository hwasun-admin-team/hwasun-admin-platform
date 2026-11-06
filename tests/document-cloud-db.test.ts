import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseDocumentRecord, type DocumentRecord } from "../src/document-cloud-repository";

// Isolated software fixtures only. This never connects to an external database or stores actual documents.
let db: PGlite;
const runner = "document_fixture_migrator";
const project = "11000000-0000-4000-8000-000000000001";
const other = "11000000-0000-4000-8000-000000000002";
const writer = "22000000-0000-4000-8000-000000000001";
const reviewer = "22000000-0000-4000-8000-000000000002";
const outsider = "22000000-0000-4000-8000-000000000003";
const coordinator = "22000000-0000-4000-8000-000000000004";
const mime = "application/pdf", sha = "a".repeat(64), size = 20;
async function asUser<T>(actor: string, sql: string, args: unknown[] = []) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  try { return await db.query<T>(sql, args); } finally { await db.exec("reset role"); }
}
async function command(actor: string, uploadId: string, value: unknown, projectId = project, expectedActor = actor) {
  return (await asUser<{ result: unknown }>(actor, "select public.portal_document_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as result", [projectId, expectedActor || null, uploadId, JSON.stringify(value)])).rows[0].result;
}
async function prepare(documentId: string = randomUUID(), expectedRevision = 0, actor = writer) {
  const uploadId = randomUUID();
  const p = await command(actor, uploadId, { type: "prepare", documentId, expectedRevision, filename: "test-form.pdf", mime, size, sha256: sha }) as { uploadId: string; path: string };
  return { uploadId, documentId, path: p.path, actor };
}
async function put(upload: Awaited<ReturnType<typeof prepare>>, overrides: Record<string, unknown> = {}) {
  return asUser(upload.actor, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-documents',$1,$2,$3::jsonb)", [upload.path, upload.actor, JSON.stringify({ size, mimetype: mime, ...overrides })]);
}
async function commit(upload: Awaited<ReturnType<typeof prepare>>): Promise<DocumentRecord> { return parseDocumentRecord(await command(upload.actor, upload.uploadId, { type: "commit" })); }
async function read(actor = writer, documentId: string | null = null, projectId = project, expectedActor = actor) {
  return (await asUser<{ result: { documents: DocumentRecord[]; versions: { id: string; version: number }[] } }>(actor, "select public.portal_document_read($1::uuid,$2::uuid,$3::uuid) as result", [projectId, expectedActor || null, documentId])).rows[0].result;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create role ${runner} nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to ${runner};alter schema public owner to ${runner};
    create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,${runner};grant references on auth.users to ${runner};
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
  const files = readdirSync("supabase/migrations").filter(f => /^\d{14}_actual_document_library.sql$/.test(f));
  expect(files).toHaveLength(1);
  const source = readFileSync(`supabase/migrations/${files[0]}`, "utf8");
  try { await db.exec(source); } catch (error) { const e = error as { position?: string; internalPosition?: string; internalQuery?: string; message?: string }; console.error({ ...e, query: undefined, sourceExcerpt: source.slice(Math.max(0, Number(e.position) - 250), Number(e.position) + 250) }); throw error; }
  expect((await db.query<{ role: string }>("select current_user as role")).rows[0].role).toBe(runner);
  await db.exec("reset role");
  await db.query("insert into auth.users(id) select unnest($1::uuid[])", [[writer, reviewer, outsider, coordinator]]);
  await db.query("insert into public.portal_projects(id,name) values($1,'test-project'),($2,'other-test-project')", [project, other]);
  await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'developer'),($1,$3,'reviewer'),($1,$4,'coordinator')", [project, writer, reviewer, coordinator]);
}, 30000);
afterAll(async () => { await db?.close(); });

it("migrates as a non-superuser; verifies effective and raw ACLs and restores NOINHERIT/NOSET", async () => {
  const fns = await db.query<{ oid: number; name: string; acl: { grantee: number; grantor: number; is_grantable: boolean }[] }>(`select p.oid,p.proname as name,(select json_agg(json_build_object('grantee',a.grantee,'grantor',a.grantor,'is_grantable',a.is_grantable)) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) acl from pg_proc p where p.proowner='portal_document_executor'::regrole`);
  expect(fns.rows).toHaveLength(9);
  for (const fn of fns.rows) {
    const allowed = ["document_storage_allowed", "document_read", "document_command", "portal_document_read", "portal_document_command"].includes(fn.name);
    const privileges = (await db.query("select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('service_role',$1,'execute') service,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('authenticated',$1,'execute with grant option') grantable", [fn.oid])).rows[0];
    expect(privileges).toEqual({ anon: false, service: false, authenticated: allowed, grantable: false });
    expect(fn.acl.some(a => a.grantee === 0 || a.is_grantable)).toBe(false);
  }
  expect((await db.query<{set_option:boolean;inherit_option:boolean}>("select set_option,inherit_option from pg_auth_members where roleid='portal_document_executor'::regrole and member=$1::regrole", [runner])).rows.every(r => !r.set_option && !r.inherit_option)).toBe(true);
  expect((await db.query("select rolsuper,rolbypassrls,rolcanlogin from pg_roles where rolname='portal_document_executor'")).rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcanlogin: false });
  expect((await db.query("select has_schema_privilege('portal_document_executor','auth','usage') auth,has_schema_privilege('portal_document_executor','storage','usage') storage,has_schema_privilege('portal_document_executor','public','create') public_create")).rows[0]).toEqual({ auth: false, storage: false, public_create: false });
  expect((await db.query("select public,file_size_limit from storage.buckets where id='hwasun-documents'")).rows[0]).toEqual({ public: false, file_size_limit: 20971520 });
});
it("starts empty; denies anonymous, nonmember, wrong expected actor and reviewer writes", async () => {
  expect((await read()).documents).toEqual([]);
  await expect(read(outsider)).rejects.toMatchObject({ code: "42501" });
  await expect(read(writer, null, other)).rejects.toMatchObject({ code: "42501" });
  await expect(read(writer, null, project, reviewer)).rejects.toMatchObject({ code: "42501" });
  await expect(prepare(randomUUID(), 0, reviewer)).rejects.toMatchObject({ code: "42501" });
  await db.exec("set role anon");
  try { await expect(db.query("select public.portal_document_read($1,$2,null)", [project, writer])).rejects.toMatchObject({ code: "42501" }); } finally { await db.exec("reset role"); }
});
it("preserves original bytes/path/history; saves another writer's next version with CAS", async () => {
  const original = await prepare();await put(original);const first = await commit(original);
  expect(first).toMatchObject({ revision: 1, originalVersionId: original.uploadId, currentVersionId: original.uploadId, createdBy: writer });
  const edit = await prepare(first.id, 1, coordinator);await put(edit);const second = await commit(edit);
  expect(second).toMatchObject({ revision: 2, originalVersionId: original.uploadId, currentVersionId: edit.uploadId, createdBy: writer });
  expect((await read(reviewer, first.id)).versions.map(v => v.id)).toEqual([original.uploadId, edit.uploadId]);
  const replay = await commit(original);expect(replay).toEqual(first);
  expect((await read(writer, first.id)).documents[0].revision).toBe(2);
  await expect(asUser(writer, "update public.portal_documents set revision=9 where id=$1", [first.id])).rejects.toMatchObject({ code: "42501" });
  await expect(asUser(writer, "delete from public.portal_document_versions where id=$1", [original.uploadId])).rejects.toMatchObject({ code: "42501" });
  expect((await asUser(reviewer, "select name from storage.objects where name=$1", [original.path])).rows).toHaveLength(1);
  expect((await asUser(outsider, "select name from storage.objects where name=$1", [original.path])).rows).toHaveLength(0);
  expect((await asUser(writer, "update storage.objects set metadata='{}' where name=$1 returning name", [original.path])).rows).toHaveLength(0);
  expect((await asUser(writer, "delete from storage.objects where name=$1 returning name", [original.path])).rows).toHaveLength(0);
  expect(await command(writer, original.uploadId, { type: "cancel" })).toEqual({ cancelled: false });
});
it("losing CAS cannot overwrite; acknowledged cancellation permits only orphan cleanup", async () => {
  const initial = await prepare();await put(initial);const first = await commit(initial);
  const left = await prepare(first.id, 1), right = await prepare(first.id, 1);
  await put(left);await put(right);await commit(left);
  await expect(commit(right)).rejects.toMatchObject({ code: "40001" });
  expect((await asUser(writer, "delete from storage.objects where name=$1 returning name", [right.path])).rows).toHaveLength(0);
  expect(await command(writer, right.uploadId, { type: "cancel" })).toEqual({ cancelled: true });
  await expect(commit(right)).rejects.toMatchObject({ code: "40001" });
  expect((await asUser(writer, "delete from storage.objects where name=$1 returning name", [right.path])).rows).toHaveLength(1);
  expect((await read(writer, first.id)).versions).toHaveLength(2);
});
it("rejects fabricated objects, path spoofing, metadata mismatch and reservation reuse", async () => {
  const pending = await prepare();
  await expect(commit(pending)).rejects.toMatchObject({ code: "22023" });
  await expect(asUser(writer, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-documents',$1,$2,'{}')", [pending.path.replace(writer, reviewer), writer])).rejects.toMatchObject({ code: "42501" });
  await expect(asUser(reviewer, "insert into storage.objects(bucket_id,name,owner_id,metadata) values('hwasun-documents',$1,$2,'{}')", [pending.path, reviewer])).rejects.toMatchObject({ code: "42501" });
  await put(pending, { size: size + 1 });
  await expect(commit(pending)).rejects.toMatchObject({ code: "22023" });
  await expect(command(writer, pending.uploadId, { type: "prepare", documentId: pending.documentId, expectedRevision: 0, filename: "changed.pdf", mime, size, sha256: sha })).rejects.toMatchObject({ code: "40001" });
  await expect(command(writer, randomUUID(), { type: "prepare", documentId: randomUUID(), expectedRevision: 0, filename: "../escape.pdf", mime, size, sha256: sha })).rejects.toMatchObject({ code: "22023" });
  await expect(command(writer, randomUUID(), { type: "prepare", documentId: randomUUID(), expectedRevision: 0, filename: "form.hwpx", mime, size, sha256: sha })).rejects.toMatchObject({ code: "22023" });
});
it("revoked membership prevents later file access and commit; no public signed URL is required", async () => {
  const pending = await prepare();await put(pending);
  await db.query("delete from public.portal_memberships where project_id=$1 and user_id=$2", [project, writer]);
  try {
    await expect(read()).rejects.toMatchObject({ code: "42501" });
    await expect(commit(pending)).rejects.toMatchObject({ code: "42501" });
    expect((await asUser(writer, "select name from storage.objects where name=$1", [pending.path])).rows).toHaveLength(0);
  } finally { await db.query("insert into public.portal_memberships(project_id,user_id,role) values($1,$2,'developer')", [project, writer]); }
});
