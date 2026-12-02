import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

const project = "a1000000-0000-4000-8000-000000000001";
const caseId = "a2000000-0000-4000-8000-000000000001";
const owner = "a3000000-0000-4000-8000-000000000001";
const manager = "a3000000-0000-4000-8000-000000000002";
const team = "a3000000-0000-4000-8000-000000000003";
const outsider = "a3000000-0000-4000-8000-000000000004";
const material = "a4000000-0000-4000-8000-000000000001";
const final = "a4000000-0000-4000-8000-000000000002";
const hash = "a".repeat(64);
const bucket = "hwasun-staff-workflow";
let db: PGlite;
const path = (id: string) => [project,caseId,id].join("/");

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create role portal_foundation_executor;
    create schema auth; create table auth.users(id uuid primary key);
    insert into auth.users values ('${owner}'),('${manager}'),('${team}'),('${outsider}');
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create schema portal_private;
    grant usage on schema auth,portal_private to authenticated,portal_foundation_executor;
    create function portal_private.foundation_actor() returns uuid language sql as $$ select auth.uid() $$;
    create schema storage; grant usage on schema storage to authenticated,portal_foundation_executor,anon;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,metadata jsonb,primary key(bucket_id,name));
    grant select on storage.objects to portal_foundation_executor;
    grant select,insert,update,delete on storage.objects to authenticated,anon;
    alter table storage.objects enable row level security;
    create function portal_private.instructor_vault_storage(bucket text,path text,op text) returns boolean language sql as $$select false$$;
    create policy instructor_vault_object_insert on storage.objects for insert to authenticated with check (
      owner_id=portal_private.foundation_actor()::text and portal_private.instructor_vault_storage(bucket_id,name,'insert')
    );
    revoke execute on function portal_private.foundation_actor() from public;
    grant execute on function portal_private.foundation_actor() to portal_foundation_executor;
    create table portal_private.staff_duty_tasks(project_id uuid,id uuid,assignee_id uuid,primary key(project_id,id));
    create table portal_private.staff_workflow_cases(project_id uuid,id uuid,status text,category text,primary key(project_id,id));
    create table portal_private.staff_workflow_steps(project_id uuid,case_id uuid,step_key text,primary key(project_id,case_id,step_key));
    grant select on portal_private.staff_workflow_cases,portal_private.staff_duty_tasks,portal_private.staff_workflow_steps to portal_foundation_executor;
    insert into portal_private.staff_workflow_cases values ('${project}','${caseId}','open','inspection');
    insert into portal_private.staff_duty_tasks values ('${project}','${caseId}','${owner}');
    insert into portal_private.staff_workflow_steps values ('${project}','${caseId}','collect');
    create function portal_private.staff_workflow_scope(p uuid,a uuid,c uuid,w boolean)
    returns table(name text,can_manage boolean,can_edit boolean,status text,revision integer)
    language plpgsql as $$
    declare s text;
    begin
      if a is distinct from auth.uid() or a not in ('${owner}','${manager}','${team}') or p <> '${project}' or c <> '${caseId}' then
        raise exception using errcode='42501',message='scope denied'; end if;
      select x.status into strict s from portal_private.staff_workflow_cases x where x.project_id=p and x.id=c;
      if w and s<>'open' then raise exception using errcode='22023',message='closed'; end if;
      return query select '담당자'::text,a='${manager}',a='${owner}' and s='open',s,1;
    end $$;
  `);
  await db.exec(readFileSync("supabase/migrations/20261130054207_staff_workflow_files.sql","utf8"));
  await db.exec("alter table portal_private.staff_workflow_steps add column timeline jsonb not null default '{}'::jsonb");
  await db.exec(readFileSync("supabase/migrations/20261202042555_staff_workflow_dot_files.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261202074735_staff_workflow_document_formats.sql","utf8"));
});
afterAll(async () => db?.close());

async function login(actor: string) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
  await db.exec("set role authenticated");
}
function prepare(id: string, kind: string, step = "collect", mime = "application/pdf") {
  return db.query<{ receipt: {path: string; file: { id: string } | null} }>(
    "select public.portal_staff_workflow_file_prepare_v1($1,auth.uid(),$2,$3,$4,$5,'원본.pdf',$6,4,$7) receipt",
    [project,caseId,id,kind,step,mime,hash]);
}
function commit(id: string) {
  return db.query<{ file: { id: string; stepKey: string; uploadedAt: string } }>(
    "select public.portal_staff_workflow_file_commit_v1($1,auth.uid(),$2,$3) file", [project,caseId,id]);
}
function originals() {
  return db.query<{ name: string }>("select name from storage.objects where bucket_id=$1 order by name",[bucket]);
}
function list(actor: string) {
  return db.query<{ files: {id:string}[] }>("select public.portal_staff_workflow_file_list_v1($1,$2,$3) files",[project,actor,caseId]);
}
function uploadObject(id: string, size = 4) {
  return db.query(`insert into storage.objects values ($1,$2,auth.uid()::text,jsonb_build_object('size',$3::int,'mimetype','application/pdf'))`,[bucket,path(id),size]);
}
async function close() {
  await db.exec("reset role");
  return db.query("update portal_private.staff_workflow_cases set status='closed' where project_id=$1 and id=$2",[project,caseId]);
}

it("keeps evidence on its original DOT through renaming, retries and attempted removal", async () => {
  await db.exec("begin");
  try {
    const definition = (key: string, title: string) => JSON.stringify({ subtasks: [{key, title, important: false, done: false}] });
    const updatePlan = (plan: string) => db.query("update portal_private.staff_workflow_steps set timeline=$1 where step_key='collect'", [plan]);
    const attach = (key: string) => db.query("select public.portal_staff_workflow_dot_file_prepare_v1($1,auth.uid(),$2,$3,'material','collect',$4,'원본.pdf','application/pdf',4,$5)", [project,caseId,material,key,hash]);
    await updatePlan(definition("verify", "대조"));
    await login(owner);
    await attach("verify");
    await uploadObject(material);
    expect((await commit(material)).rows[0].file).toMatchObject({dotKey: "verify", stepKey: "collect"});
    await attach("verify");
    await db.exec("reset role");
    await updatePlan(definition("verify", "실물 대조"));
    await expect(updatePlan(definition("different", "다른 일"))).rejects.toThrow("staff_workflow_dot_has_evidence");
  } finally {
    await db.exec("rollback");
  }
});

it("accepts the same Korean office originals in Storage and both the stage and DOT ledgers", async () => {
  await db.exec("begin");
  try {
    const { rows: [config] } = await db.query<{public: boolean; allowed_mime_types: string[]; file_size_limit: number}>(
      "select public,allowed_mime_types,file_size_limit from storage.buckets where id=$1", [bucket]);
    expect(config.public).toBe(false);
    expect(Number(config.file_size_limit)).toBe(20 * 1024 * 1024);
    await db.query("update portal_private.staff_workflow_steps set timeline=$1 where step_key='collect'", [
      JSON.stringify({ subtasks: [{ key: "verify", title: "서류 확인", done: false, important: false }] })]);
    await login(owner);
    for (const [ext, mime] of [["hwp","application/x-hwp"],["hwpx","application/vnd.hancom.hwpx"],
      ["xls","application/vnd.ms-excel"],["heic","image/heic"]]) {
      expect(config.allowed_mime_types).toContain(mime);
      for (const dot of [false, true]) {
        const id = crypto.randomUUID(), name = "개별 업무 서류." + ext;
        const sql = dot ? "portal_staff_workflow_dot_file_prepare_v1($1,auth.uid(),$2,$3,'material','collect','verify',$4,$5,4,$6)" :
          "portal_staff_workflow_file_prepare_v1($1,auth.uid(),$2,$3,'material','collect',$4,$5,4,$6)";
        await db.query("select public." + sql, [project,caseId,id,name,mime,hash]);
        await db.query("insert into storage.objects values ($1,$2,auth.uid()::text,jsonb_build_object('size',4,'mimetype',$3::text))", [bucket,path(id),mime]);
        expect((await commit(id)).rows[0].file).toMatchObject({ id, name, mime, dotKey: dot ? "verify" : null, stepKey: "collect" });
      }
    }
    await expect(db.query("select public.portal_staff_workflow_file_prepare_v1($1,auth.uid(),$2,$3,'material','collect','서류.hwp','text/html',4,$4)",
      [project,caseId,crypto.randomUUID(),hash])).rejects.toThrow(/check constraint/);
  } finally { await db.exec("rollback"); }
});

it("binds immutable reservation, real object metadata, step and current roles through closure", async () => {
  await login(owner);
  await expect(prepare(material,"material","not-a-step")).rejects.toThrow("staff_workflow_invalid_step");
  await expect(prepare(material,"material","collect","text/html")).rejects.toThrow();
  await expect(uploadObject(material)).rejects.toThrow("row-level security");
  expect((await prepare(material,"material")).rows[0].receipt.file).toBeNull();
  await expect(commit(material)).rejects.toThrow("not_uploaded");
  await expect(prepare(material,"final")).rejects.toThrow("request_mismatch");
  await uploadObject(material);
  expect((await originals()).rows).toEqual([{name:path(material)}]);
  await login(team);
  expect((await originals()).rows).toEqual([]);
  await expect(prepare(final,"final")).rejects.toThrow("assignee_required");
  await login(owner);
  const saved = (await commit(material)).rows[0].file;
  expect(saved.stepKey).toBe("collect");
  expect((await commit(material)).rows[0].file.uploadedAt).toBe(saved.uploadedAt);
  expect((await prepare(material,"material")).rows[0].receipt.file?.id).toBe(material);
  await prepare(final,"final"); await uploadObject(final,2);
  await expect(commit(final)).rejects.toThrow("not_uploaded");
  await expect(close()).rejects.toThrow("staff_workflow_evidence_required");
  await db.query("update storage.objects set metadata=jsonb_set(metadata,'{size}','4') where name=$1",[path(final)]);
  await login(owner); await commit(final);
  expect((await db.query("update storage.objects set metadata='{}' where name=$1 returning name",[path(final)])).rows).toEqual([]);
  expect((await db.query("delete from storage.objects where name=$1 returning name",[path(final)])).rows).toEqual([]);
  await close();
  for (const actor of [team,manager,owner]) {
    await login(actor);
    const ids = actor === team ? [material] : [material,final];
    expect((await list(actor)).rows[0].files.map(r => r.id)).toEqual(ids);
    expect((await originals()).rows.map(r=>r.name)).toEqual(ids.map(path));
  }
  expect((await prepare(final,"final")).rows[0].receipt.file?.id).toBe(final);
  await login(outsider);
  await expect(list(outsider)).rejects.toThrow("scope denied");
  await expect(list(owner)).rejects.toThrow("scope denied");
  expect((await originals()).rows).toEqual([]);
  await expect(db.query("select * from portal_private.staff_workflow_files")).rejects.toThrow("permission denied");
  await db.exec("reset role; set role anon");
  await expect(list(owner)).rejects.toThrow("permission denied");
  expect((await originals()).rows).toEqual([]);
});
