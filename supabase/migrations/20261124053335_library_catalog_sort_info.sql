begin;

-- A request that created the physical copy records its provenance even for
-- copies entered before these flags existed. Imported ledger rows have none.
create index library_quick_registrations on portal_private.library_requests (project_id, book_id)
  where operation = 'create';

create or replace view portal_private.library_catalog with (security_invoker = true) as
  select b.project_id, b.id, b.serial, b.title, b.author, b.publisher, b.note, b.barcode,
         b.verified_at is not null as verified, l.id is not null as loaned, b.revision,
         meta.missing as "needsInfo",
         meta.missing and exists (
           select from portal_private.library_requests r
            where r.project_id = b.project_id and r.book_id = b.id and r.operation = 'create'
         ) as quick
    from portal_private.library_books b
    cross join lateral (values (b.author ~ '^[[:space:]]*$' or b.publisher ~ '^[[:space:]]*$')) meta(missing)
    left join portal_private.library_loans l on l.project_id = b.project_id and l.book_id = b.id and l.returned_at is null;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.library_catalog_page(project uuid, actor uuid, q jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' set row_security = on as $catalog$
declare
  term text := lower(btrim(coalesce(q->>'search','')));
  wanted_status text := coalesce(q->>'status','all');
  ordering text := coalesce(q->>'sort','serial');
  result jsonb;
begin
  perform portal_private.inventory_lock(project,actor,false);
  if jsonb_typeof(q) is distinct from 'object' or length(term) > 300
     or wanted_status not in ('all','verified','unverified','available','loaned')
     or ordering not in ('serial','status')
     or (q ? 'needsInfo' and jsonb_typeof(q->'needsInfo') is distinct from 'boolean')
     or not portal_private.ops_integer(coalesce(q->'offset','0'::jsonb),0,2147483647)
     or not portal_private.ops_integer(coalesce(q->'limit','25'::jsonb),1,100) then
    raise exception using errcode = '22023', message = 'library_invalid_catalog_query';
  end if;

  with catalogue as materialized (
    select c.id, c.serial, c.verified, c.loaned, c."needsInfo",
           (term = '' or c.serial::text = term or strpos(lower(c.title),term) > 0
             or strpos(lower(c.author),term) > 0 or strpos(lower(c.publisher),term) > 0
             or strpos(lower(c.barcode),term) > 0) as matches_search
      from portal_private.library_catalog c where c.project_id = project
  ), matches as materialized (
    select id, serial,
           case when ordering = 'serial' or not verified then 0 when loaned then 2 else 1 end as status_rank
      from catalogue
     where matches_search and ("needsInfo" or not coalesce((q->>'needsInfo')::boolean,false))
       and (wanted_status = 'all' or (wanted_status = 'verified' and verified)
         or (wanted_status = 'unverified' and not verified) or (wanted_status = 'available' and verified and not loaned)
         or (wanted_status = 'loaned' and loaned))
  ), page as (
    select * from matches order by status_rank, serial
      limit coalesce((q->>'limit')::integer,25) offset coalesce((q->>'offset')::integer,0)
  )
  select jsonb_build_object(
    'counts', (select jsonb_build_object('all',count(*),'unverified',count(*) filter (where not verified),
        'available',count(*) filter (where verified and not loaned),'loaned',count(*) filter (where loaned),
        'needsInfo',count(*) filter (where "needsInfo")) from catalogue),
    'total', (select count(*) from matches),
    'books', (select coalesce(jsonb_agg(to_jsonb(c) - 'project_id' order by p.status_rank,p.serial),'[]'::jsonb)
                from page p join portal_private.library_catalog c on c.project_id = project and c.id = p.id)
  ) into result;
  return result;
end;
$catalog$;

create function public.portal_library_catalog_v1(p_project_id uuid, p_expected_actor_id uuid, p_query jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_catalog_page(p_project_id,p_expected_actor_id,p_query);
$$;
revoke all on function portal_private.library_catalog_page(uuid,uuid,jsonb), public.portal_library_catalog_v1(uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.library_catalog_page(uuid,uuid,jsonb), public.portal_library_catalog_v1(uuid,uuid,jsonb)
  to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
