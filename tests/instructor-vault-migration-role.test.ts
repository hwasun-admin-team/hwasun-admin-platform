import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("migrates with a restricted role and restores temporary authority after success or rollback", async () => {
  const db = new PGlite();
  const migration = readFileSync(
    "supabase/migrations/20261117040000_instructor_vault.sql",
    "utf8",
  );
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role portal_foundation_executor nologin noinherit nobypassrls;
      create role vault_migration_runner login nosuperuser nocreatedb createrole noinherit nobypassrls;
      grant portal_foundation_executor to vault_migration_runner with admin true, inherit false, set false;
      revoke create on schema public from public;
      grant usage,create on schema public to vault_migration_runner with grant option;
      create schema portal_private authorization vault_migration_runner;
      create schema storage authorization vault_migration_runner;
      set session authorization vault_migration_runner;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text,owner_id text,metadata jsonb);
      alter table storage.objects enable row level security;
      create table public.portal_projects(id uuid primary key);
      create table public.portal_documents(project_id uuid,id uuid);
      create table public.portal_document_versions(project_id uuid,document_id uuid,id uuid,filename text,mime text,size int,sha256 text);
      create table public.portal_people_records(project_id uuid,id uuid,kind text,data jsonb,primary key(project_id,id));
      create table public.portal_people_assignments(project_id uuid,program_id uuid,instructor_id uuid);
      create function portal_private.foundation_actor() returns uuid language sql stable as $$select null::uuid$$;
      create function portal_private.access_admin(p uuid) returns boolean language sql stable as $$select false$$;
      create function portal_private.access_person_deleted(p uuid,i uuid) returns boolean language sql stable as $$select false$$;
    `);
    const authority = async () =>
      (
        await db.query(`
      select current_user as actor,session_user as authenticated_as,r.rolsuper as superuser,r.rolbypassrls as bypass,
        m.admin_option,m.inherit_option,m.set_option,
        has_schema_privilege('portal_foundation_executor','public','CREATE') as public_create,
        has_schema_privilege('portal_foundation_executor','portal_private','CREATE') as private_create
      from pg_roles r join pg_auth_members m on m.member=r.oid
      where r.rolname='vault_migration_runner' and m.roleid='portal_foundation_executor'::regrole
    `)
      ).rows[0];
    const closed = {
      actor: "vault_migration_runner",
      authenticated_as: "vault_migration_runner",
      superuser: false,
      bypass: false,
      admin_option: true,
      inherit_option: false,
      set_option: false,
      public_create: false,
      private_create: false,
    };
    expect(await authority()).toEqual(closed);

    // Fail after ownership changes while SET and schema CREATE are still open.
    const interrupted = migration.replace(
      "create function public.portal_instructor_vault_read",
      "select 1/0;\ncreate function public.portal_instructor_vault_read",
    );
    expect(interrupted).not.toBe(migration);
    await expect(db.exec(interrupted)).rejects.toThrow("division by zero");
    await db.exec("rollback");
    expect(await authority()).toEqual(closed);
    expect(
      (
        await db.query(
          "select to_regclass('public.portal_instructor_vault') as vault",
        )
      ).rows[0],
    ).toEqual({ vault: null });
    expect((await db.query("select id from storage.buckets")).rows).toEqual([]);

    await db.exec(migration);
    expect(await authority()).toEqual(closed);
    const functions = (
      await db.query(`
      select p.proname,pg_get_userbyid(p.proowner) as owner,
        has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
        has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where (n.nspname='public' and p.proname in ('portal_instructor_vault_read','portal_instructor_vault_command'))
        or (n.nspname='portal_private' and p.proname in ('instructor_vault_allowed','instructor_vault_storage'))
    `)
    ).rows;
    expect(functions).toHaveLength(4);
    for (const fn of functions)
      expect(fn).toMatchObject({
        owner: "portal_foundation_executor",
        anon_execute: false,
        authenticated_execute: true,
      });
    await expect(
      db.exec("set role portal_foundation_executor"),
    ).rejects.toThrow("permission denied to set role");
  } finally {
    await db.close();
  }
}, 30000);
