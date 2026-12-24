import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";

test("only the verified applicant can register a pending request, delivery is server-only and idempotent", async () => {
  const db = new PGlite();
  const actor = crypto.randomUUID(), id = crypto.randomUUID(), attempt = crypto.randomUUID();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create role request_owner nologin noinherit;
      create role portal_foundation_executor nologin noinherit;
      create schema auth; create schema portal_private;
      grant usage on schema portal_private to authenticated, portal_foundation_executor;
      grant usage, create on schema public, portal_private to request_owner;
      grant usage on schema auth to request_owner;
      create table auth.users(id uuid primary key);
      create table public.portal_access_link_requests(id uuid primary key,user_id uuid,status text,project_id int);
      create table public.portal_access_institutions(code text,enabled boolean,project_id int);
      grant references on auth.users to request_owner;
      grant references, select, update on public.portal_access_link_requests to request_owner;
      grant select on public.portal_access_institutions to request_owner;
      insert into auth.users values('${actor}');
      insert into public.portal_access_institutions values('hwasun',true,1);
      insert into public.portal_access_link_requests values('${id}','${actor}','pending',1);
      create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
      create function portal_private.foundation_actor() returns uuid language sql begin atomic select auth.uid(); end;
      create function portal_private.access_verified(uuid) returns boolean language sql as $$select current_setting('app.verified')='true'$$;
      create function portal_private.access_entry(p_expected_actor_id uuid) returns jsonb
      language plpgsql security definer set search_path='' as $$
      declare actor uuid := portal_private.foundation_actor();
      begin
        if actor is null or actor is distinct from p_expected_actor_id or not portal_private.access_verified(actor) then
          raise exception using errcode='42501', message='verified authenticated account required';
        end if;
        return jsonb_build_object(
          'actorId', coalesce(nullif(current_setting('app.snapshot_actor', true), '')::uuid, actor),
          'projects', coalesce(current_setting('app.projects', true)::jsonb, '[]'::jsonb)
        );
      end;$$;
      alter function portal_private.foundation_actor() owner to portal_foundation_executor;
      alter function portal_private.access_verified(uuid) owner to portal_foundation_executor;
      alter function portal_private.access_entry(uuid) owner to portal_foundation_executor;
      revoke all on function portal_private.foundation_actor(), portal_private.access_verified(uuid),
        portal_private.access_entry(uuid) from public;
      grant execute on function portal_private.access_entry(uuid) to request_owner, authenticated;
      set role request_owner;
    `);
    for (const name of ["20261214053607_access_alert_delivery","20261214055417_record_access_request"])
      await db.exec(await readFile("supabase/migrations/" + name + ".sql", "utf8"));
    const request = (user = actor) => db.query("select public.portal_record_access_request($1) as status", [user]);
    const claim = () => db.query("select public.portal_claim_access_alert($1,$2,$3) as status", [actor, id, attempt]);
    // Reproduce the original failure under the non-superuser function owner.
    await db.exec("set role authenticated; set app.verified='true'");
    await expect(request()).rejects.toThrow(/permission denied for function foundation_actor/);
    await db.exec("set role request_owner");
    await db.exec(await readFile("supabase/migrations/20261214061330_access_request_verified_entry.sql", "utf8"));
    for (const role of ["request_owner", "authenticated"]) {
      await db.exec("set role " + role);
      await expect(db.query("select portal_private.foundation_actor()")).rejects.toThrow(/permission denied/);
      await expect(db.query("select portal_private.access_verified($1)", [actor])).rejects.toThrow(/permission denied/);
    }
    await db.exec("set role anon");
    await expect(request()).rejects.toThrow(/permission denied/);
    await db.exec("set role authenticated; set app.verified='false'");
    await expect(request()).rejects.toThrow(/verified authenticated account required/);
    await db.exec("set app.verified='true'");
    await expect(request(crypto.randomUUID())).rejects.toThrow(/Verified session/);
    await db.exec(`set app.snapshot_actor='${crypto.randomUUID()}'`);
    await expect(request()).rejects.toThrow(/Verified session/);
    await db.exec(`reset app.snapshot_actor; set app.projects='[{"id":"approved"}]'`);
    expect((await request()).rows).toEqual([{status:"unavailable"}]);
    await db.exec("set role service_role");
    expect((await claim()).rows).toEqual([{status:"unavailable"}]);
    await db.exec("set role authenticated; set app.projects='[]'");
    await expect(claim()).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from public.portal_access_alerts")).rejects.toThrow(/permission denied/);
    expect((await request()).rows).toEqual([{status:"registered"}]);
    expect((await request()).rows).toEqual([{status:"registered"}]);
    await db.exec("set role service_role");
    expect((await claim()).rows).toEqual([{status:"claimed"}]);
    expect((await claim()).rows).toEqual([{status:"busy"}]);
    await db.exec("update public.portal_access_alerts set sent_at=now()");
    expect((await claim()).rows).toEqual([{status:"sent"}]);
    await db.exec("reset role; update public.portal_access_link_requests set status='approved'; set role authenticated");
    expect((await request()).rows).toEqual([{status:"unavailable"}]);
  } finally { await db.close(); }
}, 30000);
