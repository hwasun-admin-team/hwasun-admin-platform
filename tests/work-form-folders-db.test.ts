import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

const member = randomUUID(), peer = randomUUID(), ungranted = randomUUID(), outsider = randomUUID();
const bucket = "hwasun-work-forms";
type Folder = { id: string; scope: "private" | "shared"; name: string; revision: number };
type FileRecord = { id: string; folderId: string; title: string; path: string; revision: number; uploadedAt: string };
type Listing = { canManage: boolean; folders: Folder[]; files: FileRecord[] };

function forms<T = unknown>(actor: string, command: object, scope = project, expected = actor) {
  return asActor<T>(actor, "select public.portal_work_forms_v1($1,$2,$3) result", [scope, expected, command]);
}
const list = (actor: string, scope = project) => forms<Listing>(actor, { op: "list" }, scope);
const folder = (actor: string, scope: Folder["scope"], name: string) =>
  forms<Folder>(actor, { op: "createFolder", scope, name, id: randomUUID() });
const metadata = (folderId: string) => ({
  op: "prepare", id: randomUUID(), folderId, title: "교육 준비 확인서", name: "합성 양식.hwpx",
  mime: "application/vnd.hancom.hwpx", size: 128, sha256: "e".repeat(64),
});
// Supabase Storage sets the authenticated caller and operation per HTTP
// request. All table permissions, guards and policies run inside Postgres.
function storage<T>(actor: string, operation: string, sql: string, values: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('fixture.storage_operation',$2,true)",
      [actor, "storage.object." + operation]);
    return (await tx.query<{result: T}>(sql, values)).rows[0].result;
  });
}
const upload = (actor: string, path: string, owner = actor, size = 128, mimetype = "application/vnd.hancom.hwpx", op = "upload") =>
  storage<string>(actor, op, "insert into storage.objects(bucket_id,name,owner_id,metadata) values($1,$2,$3,$4) returning name result",
    [bucket, path, owner, { size, mimetype }]);
const readable = (actor: string, path: string, operation = "get_authenticated") =>
  storage<boolean>(actor, operation, "select exists(select from storage.objects where bucket_id=$1 and name=$2) result", [bucket, path]);
const remove = (actor: string, path: string) =>
  storage<number>(actor, "delete_many", "with x as (delete from storage.objects where bucket_id=$1 and name=$2 returning 1) select count(*)::int result from x", [bucket, path]);
const commit = (actor: string, id: string) => forms<FileRecord>(actor, { op: "commit", id });
const prepare = (actor: string, data: object) => forms<{ path: string; file: FileRecord | null }>(actor, data);
const denied = { code: "42501" };

beforeAll(async () => {
  await openAccountLinkDatabase([]);
  const grants = async () => (await db.query(
    "select member,grantor,admin_option,inherit_option,set_option,has_schema_privilege(roleid,'portal_private','create') can_create " +
    "from pg_auth_members where roleid='portal_foundation_executor'::regrole order by member,grantor"
  )).rows;
  const before = await grants();
  await db.exec("set session authorization account_migrator");
  await db.exec("create function storage.allow_only_operation(op text) returns boolean language sql stable as " +
    "$$ select coalesce(current_setting('fixture.storage_operation',true)=op,false) $$");
  await db.exec(readFileSync("supabase/migrations/20261216053635_work_form_folders.sql", "utf8"));
  await db.exec("set session authorization postgres");
  expect(await grants()).toEqual(before);

  const signup = (actor: string, scope: string | null, command: object) =>
    asActor<{ id: string; revision: number }>(actor, "select public.portal_account_command($1,$2,$3,$4) result",
      [scope, actor, randomUUID(), command]);
  for (const [index, actor] of [member, peer, ungranted, outsider].entries()) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [actor, "form" + index + "@example.invalid"]);
    if (actor === outsider) continue;
    const request = await signup(actor, null, {
      type: "requestSignup", institutionCode: "hwasun", name: "합성 직원", phone: "010-0000-0000", kind: "staff",
    });
    await signup(admin, project, { type: "approveSignup", requestId: request.id, expectedRevision: request.revision,
      preset: "education", instructorId: null, expectedInstructorRevision: null, expectedAccountRevision: 0 });
    if (actor !== ungranted) {
      await db.query("insert into public.portal_role_page_extras(project_id,user_id,identity_kind,pages,updated_by) " +
        "values($1,$2,'staff',$3,$4)", [project, actor, JSON.stringify(["documents-templates"]), admin]);
    }
  }
}, 90_000);
afterAll(async () => db?.close());

it("requires the signed-in eligible account, exact project, menu grant and document read permission", async () => {
  await expect(list(admin)).resolves.toEqual({ canManage: true, folders: [], files: [] });
  await expect(list(member)).resolves.toEqual({ canManage: false, folders: [], files: [] });
  for (const attempt of [
    () => list(ungranted), () => list(outsider), () => list(member, other),
    () => forms(member, { op: "list" }, project, admin),
    () => asActor(member, "select * from portal_private.work_form_files", []),
    () => asActor(admin, "select * from portal_private.work_form_folders", []),
    () => folder(member, "shared", "권한 없음"),
  ]) await expect(attempt()).rejects.toMatchObject(denied);
  expect((await db.query("select public,file_size_limit::int from storage.buckets where id=$1", [bucket])).rows)
    .toEqual([{ public: false, file_size_limit: 20971520 }]);
  expect((await db.query("select has_function_privilege('anon','public.portal_work_forms_v1(uuid,uuid,jsonb)','execute') as anon," +
    "has_function_privilege('service_role','public.portal_work_forms_v1(uuid,uuid,jsonb)','execute') as service")).rows)
    .toEqual([{ anon: false, service: false }]);
});

it("publishes a shared original only after the manager's verified commit and keeps the original immutable", async () => {
  const d = await folder(admin, "shared", "공유 서식");
  const data = metadata(d.id);
  await expect(prepare(member, metadata(d.id))).rejects.toMatchObject(denied);
  const prepared = await prepare(admin, data);
  expect(prepared).toEqual({ path: project + "/" + data.id, file: null });
  expect(await prepare(admin, data)).toEqual(prepared);
  await expect(commit(admin, data.id)).rejects.toMatchObject({ code: "55000" });
  await expect(upload(peer, prepared.path)).rejects.toMatchObject(denied);
  await expect(upload(admin, prepared.path, peer)).rejects.toMatchObject(denied);
  await expect(upload(admin, prepared.path, admin, data.size, data.mime, "sign_upload_url")).rejects.toMatchObject(denied);
  await upload(admin, prepared.path);
  expect(await readable(admin, prepared.path)).toBe(true); // verify SHA-256 after an uncertain upload
  expect(await readable(admin, prepared.path, "sign")).toBe(false);
  expect(await readable(member, prepared.path)).toBe(false);
  expect((await list(member)).files).toHaveLength(0);
  await expect(commit(peer, data.id)).rejects.toMatchObject(denied);
  const saved = await commit(admin, data.id);
  expect(saved).toEqual({ id: data.id, folderId: d.id, title: data.title, name: data.name, mime: data.mime,
    size: data.size, sha256: data.sha256, path: prepared.path, revision: 1, uploadedAt: expect.any(String) });
  expect(await commit(admin, data.id)).toEqual(saved);
  expect((await prepare(admin, data)).file).toEqual(saved);
  expect(await readable(member, prepared.path)).toBe(true);
  for (const op of ["sign", "sign_many", "list", "list_v2", "copy", "move", "unknown"]) {
    expect(await readable(admin, prepared.path, op), op).toBe(false);
  }
  expect((await list(member)).files).toContainEqual(saved);
  expect(await readable(ungranted, prepared.path)).toBe(false);
  expect(await readable(outsider, prepared.path)).toBe(false);
  expect(await list(admin, other)).toEqual({ canManage: true, folders: [], files: [] });
  for (const cmd of [{ op: "renameFolder", id: d.id, name: "변경" }, { op: "deleteFolder", id: d.id },
    { op: "renameFile", id: saved.id, title: "변경" }, { op: "archiveFile", id: saved.id }]) {
    await expect(forms(member, { ...cmd, expectedRevision: 1 })).rejects.toMatchObject(denied);
  }
  await expect(forms(admin, { op: "cancel", id: saved.id })).rejects.toMatchObject({ code: "40001" });
  await expect(forms(admin, { op: "deleteFolder", id: d.id, expectedRevision: 1 })).rejects.toMatchObject({ code: "23503" });
  await expect(upload(admin, saved.path)).rejects.toMatchObject(denied);
  expect(await remove(admin, saved.path)).toBe(0);
  expect(await storage(admin, "upload_update", "with x as (update storage.objects set name='replacement' where bucket_id=$1 and name=$2 returning 1) " +
    "select count(*)::int result from x", [bucket, saved.path])).toBe(0);
});

it("keeps private folders and file keys owner-only even for administrators and permissive policies on unrelated buckets", async () => {
  const d = await folder(member, "private", "개인 전용");
  const data = metadata(d.id);
  const { path } = await prepare(member, data);
  await upload(member, path);
  const saved = await commit(member, data.id);
  expect((await list(member)).files).toContainEqual(saved);
  expect(await readable(member, path)).toBe(true);
  // A new permissive storage policy elsewhere must not override the guard for this bucket.
  await db.exec("create policy fixture_extra on storage.objects for all to authenticated using(true) with check(true)");
  try {
    for (const user of [admin, peer]) {
      const snapshot = await list(user);
      expect(snapshot.folders).not.toContainEqual(d);
      expect(snapshot.files).not.toContainEqual(saved);
      expect(await readable(user, path)).toBe(false);
      expect(await remove(user, path)).toBe(0);
      await expect(prepare(user, metadata(d.id))).rejects.toMatchObject(denied);
      await expect(forms(user, { op: "renameFolder", id: d.id, name: "변경", expectedRevision: 1 })).rejects.toMatchObject(denied);
      await expect(forms(user, { op: "deleteFolder", id: d.id, expectedRevision: 1 })).rejects.toMatchObject(denied);
      await expect(forms(user, { op: "archiveFile", id: saved.id, expectedRevision: 1 })).rejects.toMatchObject(denied);
      await expect(commit(user, saved.id)).rejects.toMatchObject(denied);
      await expect(upload(user, project + "/" + randomUUID())).rejects.toMatchObject(denied);
      const own = await folder(user, "private", d.name);
      expect(own.id).not.toEqual(d.id);
    }
    expect(await remove(member, path)).toBe(0);
  } finally {
    await db.exec("drop policy fixture_extra on storage.objects");
  }
  await expect(folder(member, "private", d.name)).rejects.toMatchObject({ code: "23505" });
  await expect(forms(member, { op: "renameFolder", id: d.id, name: "변경", scope: "shared", expectedRevision: 1 }))
    .rejects.toMatchObject({ code: "22023" });
  const rename = { op: "renameFolder", id: d.id, name: "새 폴더명", expectedRevision: 1 };
  expect(await forms(member, rename)).toEqual({ ...d, name: rename.name, revision: 2 });
  await expect(forms(member, rename)).rejects.toMatchObject({ code: "40001" });
  expect(await forms(member, { op: "renameFile", id: data.id, title: "새 제목", expectedRevision: 1 }))
    .toEqual({ ...saved, title: "새 제목", revision: 2 });
  const archive = { op: "archiveFile", id: data.id };
  await expect(forms(member, { ...archive, expectedRevision: 1 })).rejects.toMatchObject({ code: "40001" });
  expect(await forms(member, { ...archive, expectedRevision: 2 })).toEqual({ id: data.id });
  expect(await readable(member, path)).toBe(false);
  await expect(prepare(member, data)).rejects.toMatchObject({ code: "40001" });
  expect(await forms(member, { op: "deleteFolder", id: d.id, expectedRevision: 2 })).toEqual({ id: d.id });
  expect((await list(member)).folders.some(x => x.id === d.id)).toBe(false);
  await expect(prepare(member, metadata(d.id))).rejects.toMatchObject(denied);
});

it("checks current menu, document permissions, account and session again on direct object access", async () => {
  const d = await folder(peer, "private", "회수 확인");
  const data = metadata(d.id);
  const { path } = await prepare(peer, data);
  await upload(peer, path);
  await commit(peer, data.id);
  const pending = metadata(d.id);
  const next = await prepare(peer, pending);
  const deny = async () => {
    await expect(list(peer)).rejects.toMatchObject(denied);
    expect(await readable(peer, path)).toBe(false);
    await expect(upload(peer, next.path)).rejects.toMatchObject(denied);
    await expect(commit(peer, data.id)).rejects.toMatchObject(denied);
  };
  const account = "update public.portal_access_accounts set ";
  const where = " where project_id=$1 and user_id=$2";
  for (const [revoke, restore] of [
    ["status='suspended'", "status='active'"],
    ["permissions=jsonb_set(permissions,'{documents,read}','false')", "permissions=jsonb_set(permissions,'{documents,read}','true')"],
  ]) {
    await db.query(account + revoke + where, [project, peer]);
    try { await deny(); }
    finally { await db.query(account + restore + where, [project, peer]); }
  }
  await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1", [peer]);
  try { await deny(); }
  finally { await db.query("update auth.users set banned_until=null where id=$1", [peer]); }
  await db.query("update public.portal_role_page_extras set pages='[]'" + where, [project, peer]);
  try { await deny(); }
  finally {
    await db.query("update public.portal_role_page_extras set pages=$3" + where, [project, peer, JSON.stringify(["documents-templates"])]);
  }
  expect(await readable(peer, path)).toBe(true);
});

it("binds each upload to one request, checks extension / MIME / byte count, and allows only cancelled-object cleanup", async () => {
  const d = await folder(member, "private", "재시도");
  const base = metadata(d.id);
  for (const invalid of [
    { name: "../bad.hwpx" }, { name: "a\\b.hwpx" }, { name: "a\u202Ehwpx.pdf", mime: "application/pdf" },
    { name: "a.html", mime: "text/html" }, { name: "a.pdf" }, { mime: null }, { title: " " }, { title: "가".repeat(121) },
    { title: "\u00a0" }, { title: "\u3000제목" }, { name: "\ufeff양식.hwpx" },
    { size: 0 }, { size: 20 * 1024 * 1024 + 1 }, { sha256: null }, { sha256: "x".repeat(64) }, { uploader: admin },
  ]) await expect(prepare(member, { ...base, ...invalid })).rejects.toMatchObject({ code: "22023" });
  for (const [size, mime] of [[129, base.mime], [base.size, "application/pdf"]] as const) {
    const data = metadata(d.id);
    const { path } = await prepare(member, data);
    await expect(prepare(member, { ...data, size: data.size + 1 })).rejects.toMatchObject({ code: "40001" });
    await upload(member, path, member, size, mime);
    await expect(commit(member, data.id)).rejects.toMatchObject({ code: "55000" });
    expect((await list(member)).files.some(f => f.id === data.id)).toBe(false);
    expect(await remove(member, path)).toBe(0);
    const cancel = { op: "cancel", id: data.id };
    await expect(forms(admin, cancel)).rejects.toMatchObject(denied);
    expect(await forms(member, cancel)).toEqual({ id: data.id });
    expect(await forms(member, cancel)).toEqual({ id: data.id });
    expect(await readable(member, path)).toBe(false);
    await expect(commit(member, data.id)).rejects.toMatchObject({ code: "40001" });
    expect(await remove(peer, path)).toBe(0);
    expect(await remove(member, path)).toBe(1);
    await expect(upload(member, path)).rejects.toMatchObject(denied);
    await expect(prepare(member, data)).rejects.toMatchObject({ code: "40001" });
  }
  const { path } = await prepare(member, base);
  await upload(member, path);
  await forms(member, { op: "deleteFolder", id: d.id, expectedRevision: 1 });
  await expect(commit(member, base.id)).rejects.toMatchObject(denied);
  expect(await remove(member, path)).toBe(1);
});
