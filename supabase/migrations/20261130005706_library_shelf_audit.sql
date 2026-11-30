begin;

-- Store the copy list and each expected shelf at the time of the survey.
-- Later catalogue edits do not rewrite inspection evidence.
create table portal_private.library_shelf_audits (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null,
  started_at timestamptz not null default clock_timestamp(),
  started_by uuid not null references auth.users(id),
  closed_at timestamptz,
  closed_by uuid references auth.users(id),
  primary key (project_id,id),
  check ((closed_at is null) = (closed_by is null)),
  check (closed_at >= started_at)
);
create index library_shelf_audits_by_date on portal_private.library_shelf_audits(project_id,started_at desc);
create table portal_private.library_shelf_audit_copies (
  project_id uuid not null,
  audit_id uuid not null,
  book_id uuid not null,
  serial integer not null,
  title text not null,
  expected_location text not null,
  loaned boolean not null,
  observed_location text,
  observed_at timestamptz,
  observed_by uuid references auth.users(id),
  primary key (project_id,audit_id,book_id),
  unique (project_id,audit_id,serial),
  foreign key (project_id,audit_id) references portal_private.library_shelf_audits(project_id,id),
  check ((observed_at is null) = (observed_by is null)),
  check ((observed_at is null) = (observed_location is null))
);

alter table portal_private.library_shelf_audits enable row level security;
alter table portal_private.library_shelf_audit_copies enable row level security;
revoke all on portal_private.library_shelf_audits, portal_private.library_shelf_audit_copies from public,anon,authenticated,service_role;
grant select,insert on portal_private.library_shelf_audits, portal_private.library_shelf_audit_copies to portal_foundation_executor;
grant update (closed_at,closed_by) on portal_private.library_shelf_audits to portal_foundation_executor;
grant update (observed_location,observed_at,observed_by) on portal_private.library_shelf_audit_copies to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
create policy library_shelf_audit_access on portal_private.library_shelf_audits
  to portal_foundation_executor
  using (portal_private.inventory_can_read(project_id))
  with check (portal_private.inventory_can_read(project_id) and portal_private.access_can(project_id,'inventory','write'));
create policy library_shelf_audit_copy_access on portal_private.library_shelf_audit_copies
  to portal_foundation_executor
  using (portal_private.inventory_can_read(project_id))
  with check (portal_private.inventory_can_read(project_id) and portal_private.access_can(project_id,'inventory','write'));

set local role portal_foundation_executor;

create function portal_private.library_shelf_result(expected text, observed text) returns text
language sql immutable security invoker set search_path = '' as $$
  select case when observed is null then 'unverified'
    when expected = '' or expected is distinct from observed then 'mismatch'
    else 'confirmed' end
$$;
revoke all on function portal_private.library_shelf_result(text,text) from public,anon,authenticated,service_role;

create function portal_private.library_shelf_audit(project uuid, actor uuid, action text,
  audit uuid, book uuid, location text) returns jsonb
language plpgsql volatile security definer set search_path = '' set row_security = on as $fn$
declare
  entry portal_private.library_shelf_audits%rowtype;
  observation portal_private.library_shelf_audit_copies%rowtype;
  result jsonb;
begin
  if action is null or action not in ('list','detail','start','scan','finish','catalog','loans')
     or (audit is null) is distinct from (action in ('list','catalog','loans'))
     or (book is null) is distinct from (action <> 'scan')
     or (location is null) is distinct from (action <> 'scan') then
    raise exception using errcode='22023',message='library_shelf_invalid_request';
  end if;
  perform portal_private.inventory_lock(project,actor,action in ('start','scan','finish'));

  if action = 'list' then
    return jsonb_build_object('sessions',coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'startedAt',a.started_at,'closedAt',a.closed_at)
        order by a.started_at desc,a.id)
      from portal_private.library_shelf_audits a where a.project_id=project
    ),'[]'::jsonb));
  end if;

  if action in ('catalog','loans') then
    return jsonb_build_object('rows',coalesce((
      select jsonb_agg(jsonb_build_object('serial',b.serial,'title',b.title,'location',b.storage_location,
        'condition',b.copy_condition,'verified',b.verified_at is not null,'loanedAt',l.loaned_at) order by b.serial)
      from portal_private.library_books b
      left join portal_private.library_loans l on l.project_id=b.project_id and l.book_id=b.id and l.returned_at is null
      where b.project_id=project and b.deleted_at is null and (action='catalog' or l.id is not null)
    ),'[]'::jsonb));
  end if;

  if action = 'start' then
    insert into portal_private.library_shelf_audits(project_id,id,started_by)
      values(project,audit,actor) on conflict do nothing;
    if found then
      insert into portal_private.library_shelf_audit_copies(project_id,audit_id,book_id,serial,title,expected_location,loaned)
        select b.project_id,audit,b.id,b.serial,b.title,b.storage_location,
          exists(select from portal_private.library_loans l where l.project_id=b.project_id and l.book_id=b.id and l.returned_at is null)
        from portal_private.library_books b where b.project_id=project and b.deleted_at is null;
    else
      if not exists(select from portal_private.library_shelf_audits a where a.project_id=project and a.id=audit and a.started_by=actor) then
        raise exception using errcode='40001',message='library_shelf_request_conflict';
      end if;
    end if;
  end if;

  select a.* into entry from portal_private.library_shelf_audits a where a.project_id=project and a.id=audit;
  if not found then raise exception using errcode='P0002',message='library_shelf_unknown_session';end if;

  if action = 'scan' then
    if length(btrim(location)) not between 1 and 120 or location ~ '[[:cntrl:]]' then
      raise exception using errcode='22023',message='library_shelf_invalid_location';
    end if;
    select c.* into observation from portal_private.library_shelf_audit_copies c
      where c.project_id=project and c.audit_id=audit and c.book_id=book;
    if not found then raise exception using errcode='P0002',message='library_shelf_unknown_book';end if;

    -- A camera may send the same code again or retry a response lost after commit.
    -- The first confirmed observation remains the historical record.
    if observation.observed_at is null then
      if entry.closed_at is not null then
        raise exception using errcode='40001',message='library_shelf_session_closed';
      end if;
      update portal_private.library_shelf_audit_copies c
        set observed_location=btrim(location), observed_at=clock_timestamp(), observed_by=actor
        where c.project_id=project and c.audit_id=audit and c.book_id=book
        returning c.* into observation;
    end if;
    return jsonb_build_object('id',observation.book_id,'serial',observation.serial,
      'observed',observation.observed_location,'observedAt',observation.observed_at,'status',
      portal_private.library_shelf_result(observation.expected_location,observation.observed_location));
  end if;

  if action='finish' and entry.closed_at is null then
    update portal_private.library_shelf_audits a set closed_at=clock_timestamp(),closed_by=actor
      where a.project_id=project and a.id=audit returning a.* into entry;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',c.book_id,'serial',c.serial,'title',c.title,'expected',c.expected_location,
    'observed',c.observed_location,'observedAt',c.observed_at,'loaned',c.loaned,'status',
      portal_private.library_shelf_result(c.expected_location,c.observed_location)) order by c.serial),'[]'::jsonb)
  into result from portal_private.library_shelf_audit_copies c where c.project_id=project and c.audit_id=audit;

  return jsonb_build_object('id',entry.id,'startedAt',entry.started_at,'closedAt',entry.closed_at,'copies',result);
end
$fn$;

create function public.portal_library_shelf_audit_v1(p_project_id uuid,p_expected_actor_id uuid,
  p_action text,p_audit_id uuid default null,p_book_id uuid default null,p_location text default null)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_shelf_audit(p_project_id,p_expected_actor_id,p_action,p_audit_id,p_book_id,p_location)
$$;
revoke all on function portal_private.library_shelf_audit(uuid,uuid,text,uuid,uuid,text),
  public.portal_library_shelf_audit_v1(uuid,uuid,text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_shelf_audit(uuid,uuid,text,uuid,uuid,text),
  public.portal_library_shelf_audit_v1(uuid,uuid,text,uuid,uuid,text) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;

commit;
