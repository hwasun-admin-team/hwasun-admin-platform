begin;

-- Grants belong to the database administrator. Revoking/reissuing a tester
-- assignment also removes its grant, even when the same user is reassigned.
create unique index inventory_tester_accounts_user_project
  on portal_private.inventory_tester_accounts(user_id, project_id);
create table portal_private.library_catalog_reference_grants (
  user_id uuid primary key,
  sandbox_project_id uuid not null,
  source_project_id uuid not null references public.portal_access_institutions(project_id) on delete cascade,
  foreign key (user_id, sandbox_project_id)
    references portal_private.inventory_tester_accounts(user_id, project_id) on delete cascade,
  check (sandbox_project_id <> source_project_id)
);
create index library_catalog_reference_source on portal_private.library_catalog_reference_grants(source_project_id);
alter table portal_private.library_catalog_reference_grants enable row level security;
revoke all on portal_private.library_catalog_reference_grants from public, anon, authenticated, service_role;
grant select on portal_private.library_catalog_reference_grants to portal_foundation_executor;
create policy library_catalog_reference_lookup on portal_private.library_catalog_reference_grants
  for select to portal_foundation_executor using (true);

create role portal_library_reference_reader nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant portal_foundation_executor, portal_library_reference_reader to current_user with inherit false, set true;
grant usage, create on schema portal_private to portal_foundation_executor, portal_library_reference_reader;
grant usage, create on schema public to portal_library_reference_reader;

set local role portal_foundation_executor;

-- Only the foundation executor can resolve an institution ID. Discovery and
-- book reads use the same current Auth identity and verified tester assignment.
create function portal_private.library_reference_source_id(sandbox uuid, expected_actor uuid) returns uuid
language plpgsql stable security invoker set search_path = '' set row_security = on as $scope$
declare
  actor uuid := portal_private.foundation_actor();
begin
  if actor is null or actor is distinct from expected_actor or not portal_private.inventory_tester(sandbox) then
    raise exception using errcode = '42501', message = 'library_reference_tester_required';
  end if;
  return (select g.source_project_id from portal_private.library_catalog_reference_grants g
           where g.user_id = actor and g.sandbox_project_id = sandbox);
end;
$scope$;

create function portal_private.library_catalog_source(sandbox uuid, expected_actor uuid) returns jsonb
language sql stable security definer set search_path = '' set row_security = on as $$
  select jsonb_build_object('enabled', portal_private.library_reference_source_id(sandbox, expected_actor) is not null)
$$;

-- Fixed return columns form the reader's only source of book data. The
-- existing catalog view excludes deleted copies and calculates circulation and
-- registration flags. The private note and all loan/borrower records stay out
-- of this row type, including when new columns are added to the existing view.
create function portal_private.library_reference_books(sandbox uuid, expected_actor uuid, book_id uuid)
returns table (id uuid, serial integer, title text, author text, publisher text, note text, barcode text,
               verified boolean, loaned boolean, revision integer, quick boolean, "needsInfo" boolean, "manuallyAdded" boolean)
language plpgsql stable security definer set search_path = '' set row_security = on as $books$
declare
  source_id uuid := portal_private.library_reference_source_id(sandbox, expected_actor);
begin
  if source_id is null then
    raise exception using errcode = '42501', message = 'library_catalog_reference_required';
  end if;
  return query
    select c.id, c.serial, c.title, c.author, c.publisher, ''::text, c.barcode,
           c.verified, c.loaned, c.revision, c.quick, c."needsInfo", c."manuallyAdded"
      from portal_private.library_catalog c
     where c.project_id = source_id and (book_id is null or c.id = book_id);
end;
$books$;

revoke all on function portal_private.library_reference_source_id(uuid,uuid),
  portal_private.library_catalog_source(uuid,uuid), portal_private.library_reference_books(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.library_catalog_source(uuid,uuid) to authenticated;
grant execute on function portal_private.library_reference_books(uuid,uuid,uuid),
  portal_private.ops_uuid(jsonb), portal_private.ops_integer(jsonb,numeric,numeric) to portal_library_reference_reader;
reset role;

set local role portal_library_reference_reader;

create function portal_private.library_reference(sandbox uuid, expected_actor uuid, q jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' set row_security = on as $read$
declare
  term text := lower(btrim(coalesce(q->>'search', '')));
  status text := coalesce(q->>'status', 'all');
  ordering text := coalesce(q->>'sort', 'serial');
  result jsonb;
begin
  if jsonb_typeof(q) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'library_invalid_reference_query';
  end if;
  if q->>'kind' = 'book' then
    if q - array['kind','id'] <> '{}'::jsonb or portal_private.ops_uuid(q->'id') is not true then
      raise exception using errcode = '22023', message = 'library_invalid_reference_query';
    end if;
    select jsonb_build_object('book', to_jsonb(b), 'history', '[]'::jsonb) into result
      from portal_private.library_reference_books(sandbox, expected_actor, (q->>'id')::uuid) b;
    if not found then raise exception using errcode = '22023', message = 'library_book_unavailable'; end if;
    return result;
  end if;
  if q->>'kind' is distinct from 'list'
     or q - array['kind','search','status','offset','limit','sort','needsInfo'] <> '{}'::jsonb
     or (q ? 'search' and (jsonb_typeof(q->'search') <> 'string' or length(q->>'search') > 300))
     or (q ? 'status' and jsonb_typeof(q->'status') <> 'string')
     or (q ? 'sort' and jsonb_typeof(q->'sort') <> 'string')
     or (q ? 'needsInfo' and jsonb_typeof(q->'needsInfo') <> 'boolean')
     or status not in ('all','verified','unverified','available','loaned')
     or ordering not in ('serial','status')
     or not portal_private.ops_integer(coalesce(q->'offset', '0'::jsonb), 0, 2147483647)
     or not portal_private.ops_integer(coalesce(q->'limit', '25'::jsonb), 1, 100) then
    raise exception using errcode = '22023', message = 'library_invalid_reference_query';
  end if;

  with catalog as materialized (
    select b.* from portal_private.library_reference_books(sandbox, expected_actor, null) b
  ), matches as materialized (
    select c, case when ordering = 'serial' or not c.verified then 0 when c.loaned then 2 else 1 end as status_rank
      from catalog c
     where (term = '' or c.serial::text = term or strpos(lower(c.title),term) > 0
              or strpos(lower(c.author),term) > 0 or strpos(lower(c.publisher),term) > 0 or strpos(lower(c.barcode),term) > 0)
       and (not coalesce((q->>'needsInfo')::boolean,false) or c."needsInfo")
       and (status = 'all' or (status = 'verified' and c.verified) or (status = 'unverified' and not c.verified)
            or (status = 'available' and c.verified and not c.loaned) or (status = 'loaned' and c.loaned))
  ), page as (
    select m.c, m.status_rank from matches m order by m.status_rank, (m.c).serial
     limit coalesce((q->'limit')::integer,25) offset coalesce((q->'offset')::integer,0)
  )
  select jsonb_build_object(
    'counts', (select jsonb_build_object('all',count(*),'unverified',count(*) filter (where not verified),
                  'available',count(*) filter (where verified and not loaned),'loaned',count(*) filter (where loaned),
                  'needsInfo',count(*) filter (where "needsInfo")) from catalog),
    'total', (select count(*) from matches),
    'books', (select coalesce(jsonb_agg(to_jsonb(p.c) order by p.status_rank,(p.c).serial),'[]'::jsonb) from page p)
  ) into result;
  return result;
end;
$read$;

create function public.portal_library_catalog_source_v1(p_project_id uuid, p_expected_actor_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select portal_private.library_catalog_source(p_project_id, p_expected_actor_id)
$$;

create function public.portal_library_reference_v1(p_project_id uuid, p_expected_actor_id uuid, p_query jsonb) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select portal_private.library_reference(p_project_id, p_expected_actor_id, p_query)
$$;

revoke all on function portal_private.library_reference(uuid,uuid,jsonb), public.portal_library_catalog_source_v1(uuid,uuid),
  public.portal_library_reference_v1(uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function portal_private.library_reference(uuid,uuid,jsonb), public.portal_library_catalog_source_v1(uuid,uuid),
  public.portal_library_reference_v1(uuid,uuid,jsonb) to authenticated;

reset role;
revoke create on schema portal_private from portal_foundation_executor, portal_library_reference_reader;
revoke create on schema public from portal_library_reference_reader;
grant portal_foundation_executor, portal_library_reference_reader to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;
