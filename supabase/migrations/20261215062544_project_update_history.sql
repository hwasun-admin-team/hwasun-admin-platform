-- Manual, append-only notes. Replaying an upload or including an earlier
-- note in a new batch must not change the displayed history.
begin;

create table portal_private.project_update_batches (
  project_id uuid not null references public.portal_projects(id),
  batch_no bigint generated always as identity,
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  submitted_at timestamptz not null default statement_timestamp(),
  payload_hash bytea not null,
  primary key(project_id,batch_no),
  unique(project_id,request_id)
);
create index project_update_batches_actor on portal_private.project_update_batches(actor_id);

create table portal_private.project_updates (
  project_id uuid not null,
  batch_no bigint not null,
  position_in_batch integer not null,
  entry jsonb not null,
  entry_hash bytea not null,
  primary key(project_id,entry_hash),
  foreign key(project_id,batch_no) references portal_private.project_update_batches(project_id,batch_no)
);
create index project_updates_batch on portal_private.project_updates(project_id,batch_no);

alter table portal_private.project_update_batches enable row level security;
alter table portal_private.project_updates enable row level security;
revoke all on portal_private.project_update_batches,portal_private.project_updates from public,anon,authenticated,service_role;
grant select,insert on portal_private.project_update_batches,portal_private.project_updates to portal_foundation_executor;
create policy project_update_batches_read on portal_private.project_update_batches for select to portal_foundation_executor
  using (actor_id=(select portal_private.foundation_actor()));
create policy project_update_batches_create on portal_private.project_update_batches for insert to portal_foundation_executor
  with check (actor_id=(select portal_private.foundation_actor()));
create policy project_updates_read on portal_private.project_updates for select to portal_foundation_executor
  using (exists(select from public.portal_memberships m where m.project_id=project_updates.project_id
    and m.user_id=(select portal_private.foundation_actor()) and m.role in ('coordinator','developer','reviewer')));
create policy project_updates_create on portal_private.project_updates for insert to portal_foundation_executor
  with check (exists(select from public.portal_memberships m where m.project_id=project_updates.project_id
    and m.user_id=(select portal_private.foundation_actor()) and m.role in ('coordinator','developer')));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.update_history_line(p_value jsonb,p_limit integer) returns boolean
language sql immutable security invoker set search_path='' as $$
  select jsonb_typeof(p_value)='string' and char_length(s) between 1 and p_limit
    and s !~ U&'[\0001-\001F\007F-\009F\2028\2029]'
    and s !~ U&'^[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]|[ \00A0\1680\2000-\200A\202F\205F\3000\FEFF]$'
  from (select p_value#>>'{}' as s) line;
$$;

create function portal_private.project_update_history(p_project uuid,p_actor uuid,p_publish boolean,p_request uuid,p_entries jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  policy jsonb;
  member_role text;
  can_publish boolean;
  note jsonb;
  noted_on text;
  batch bigint;
  digest bytea;
  entries jsonb;
begin
  -- The same verified page policy as DEV-04, plus a current collaboration
  -- membership. An individual navigation exception never grants data access.
  policy:=portal_private.role_page_read_v5(p_project,p_actor,5);
  select role into member_role from public.portal_memberships
    where project_id=p_project and user_id=p_actor for share;
  if member_role is null or member_role not in ('coordinator','developer','reviewer')
    or ((policy->'allowedPages') ? 'handoff' or (policy->'mandatoryPages') ? 'handoff') is not true then
    raise exception using errcode='42501',message='project update access required';
  end if;
  can_publish:=member_role in ('coordinator','developer');
  if p_publish then
    if not can_publish then
      raise exception using errcode='42501',message='project update publishing permission required';
    end if;
    if p_request is null or jsonb_typeof(p_entries) is distinct from 'array'
       or jsonb_array_length(p_entries) not between 1 and 31 then
      raise exception using errcode='22023',message='invalid project update batch';
    end if;
    for note in select value from jsonb_array_elements(p_entries) loop
      noted_on:=note->>'date';
      if not portal_private.ops_keys(note,array['date','title','changes'])
        or noted_on is null or noted_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or not pg_input_is_valid(noted_on,'date')
        or noted_on::date not between date '2000-01-01' and (statement_timestamp() at time zone 'Asia/Seoul')::date
        or portal_private.update_history_line(note->'title',80) is not true
        or jsonb_typeof(note->'changes') is distinct from 'array'
        or jsonb_array_length(note->'changes') not between 1 and 10
        or exists(select from jsonb_array_elements(note->'changes') c where portal_private.update_history_line(c,240) is not true) then
        raise exception using errcode='22023',message='invalid project update entry';
      end if;
    end loop;

    digest:=sha256(convert_to(p_entries::text,'UTF8'));
    insert into portal_private.project_update_batches(project_id,request_id,actor_id,payload_hash)
      values(p_project,p_request,p_actor,digest)
      on conflict(project_id,request_id) do nothing returning batch_no into batch;
    if batch is null then
      if not exists(select from portal_private.project_update_batches b where b.project_id=p_project
          and b.request_id=p_request and b.actor_id=p_actor and b.payload_hash=digest) then
        raise exception using errcode='40001',message='project update request conflict';
      end if;
    else
      -- Lock conflicting entries in a consistent order across overlapping uploads.
      insert into portal_private.project_updates(project_id,batch_no,position_in_batch,entry,entry_hash)
        select p_project,batch,n,value,sha256(convert_to(value::text,'UTF8'))
          from jsonb_array_elements(p_entries) with ordinality as notes(value,n)
          order by 5,n
        on conflict(project_id,entry_hash) do nothing;
    end if;
  end if;

  select coalesce(jsonb_agg(entry order by entry->>'date' desc,batch_no desc,position_in_batch),'[]'::jsonb)
    into entries from portal_private.project_updates where project_id=p_project;
  return jsonb_build_object('projectId',p_project,'actorId',p_actor,'canPublish',can_publish,'entries',entries);
end;
$$;

create function public.portal_update_history_read(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.project_update_history(p_project_id,p_expected_actor_id,false,null,null);
$$;
create function public.portal_update_history_publish(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_entries jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.project_update_history(p_project_id,p_expected_actor_id,true,p_request_id,p_entries);
$$;
revoke all on function portal_private.update_history_line(jsonb,integer),
  portal_private.project_update_history(uuid,uuid,boolean,uuid,jsonb),
  public.portal_update_history_read(uuid,uuid),public.portal_update_history_publish(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.project_update_history(uuid,uuid,boolean,uuid,jsonb),
  public.portal_update_history_read(uuid,uuid),public.portal_update_history_publish(uuid,uuid,uuid,jsonb)
  to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
