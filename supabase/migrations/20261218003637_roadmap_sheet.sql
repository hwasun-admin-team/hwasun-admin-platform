-- The printable planning sheet is independent of the operational task tables.
begin;

create table portal_private.roadmap_sheets (
  project_id uuid primary key references public.portal_projects(id),
  revision integer not null check (revision > 0),
  document jsonb not null check (jsonb_typeof(document)='object'),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default statement_timestamp()
);
create index roadmap_sheets_actor on portal_private.roadmap_sheets(updated_by);
alter table portal_private.roadmap_sheets enable row level security;
revoke all on portal_private.roadmap_sheets from public,anon,authenticated,service_role;
grant select,insert,update(document,revision,updated_by,updated_at)
  on portal_private.roadmap_sheets to portal_foundation_executor;
create policy roadmap_sheet_read on portal_private.roadmap_sheets for select to portal_foundation_executor
  using (exists(select from public.portal_memberships m where m.project_id=roadmap_sheets.project_id
    and m.user_id=(select portal_private.foundation_actor()) and m.role in ('coordinator','developer','reviewer')));
create policy roadmap_sheet_create on portal_private.roadmap_sheets for insert to portal_foundation_executor
  with check (updated_by=(select portal_private.foundation_actor()) and exists(
    select from public.portal_memberships m where m.project_id=roadmap_sheets.project_id
      and m.user_id=roadmap_sheets.updated_by and m.role in ('coordinator','developer')));
create policy roadmap_sheet_change on portal_private.roadmap_sheets for update to portal_foundation_executor
  using (exists(select from public.portal_memberships m where m.project_id=roadmap_sheets.project_id
    and m.user_id=(select portal_private.foundation_actor()) and m.role in ('coordinator','developer','reviewer')))
  with check (updated_by=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.roadmap_sheet_valid(doc jsonb,roster jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare
  part jsonb;
  categories text[]:='{}';
  titles text[]:='{}';
  items text[]:='{}';
  due text;
begin
  if not portal_private.ops_keys(doc,array['categories','items'])
    or jsonb_typeof(doc->'categories') is distinct from 'array'
    or jsonb_typeof(doc->'items') is distinct from 'array' then return false; end if;
  if jsonb_array_length(doc->'categories') not between 1 and 60 or jsonb_array_length(doc->'items')>250 then return false; end if;
  for part in select value from jsonb_array_elements(doc->'categories') loop
    if not portal_private.ops_keys(part,array['id','title'])
      or jsonb_typeof(part->'id') is distinct from 'string'
      or part->>'id' !~ '^[a-z0-9-]{1,64}$' or part->>'id'=any(categories)
      or portal_private.update_history_line(part->'title',100) is not true
      or part->>'title'=any(titles) then return false; end if;
    categories:=array_append(categories,part->>'id');
    titles:=array_append(titles,part->>'title');
  end loop;
  for part in select value from jsonb_array_elements(doc->'items') loop
    if not portal_private.ops_keys(part,array['id','categoryId','title','idea','team','assigneeId','dueOn','priority','status'])
      then return false; end if;
    due:=part->>'dueOn';
    if exists(select from jsonb_each(part) k where jsonb_typeof(k.value)<>'string')
      or part->>'id' !~ '^[a-z0-9-]{1,64}$' or part->>'id'=any(items)
      or not (part->>'categoryId'=any(categories))
      or portal_private.update_history_line(part->'title',140) is not true
      or portal_private.ops_text(part->'idea',600) is not true
      or (part->>'team'<>'' and portal_private.update_history_line(part->'team',30) is not true)
      or (part->>'assigneeId'<>'' and not (roster ? (part->>'assigneeId')))
      or (due<>'' and (due !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or due not between '1900-01-01' and '2200-12-31'
        or not pg_input_is_valid(due,'date')))
      or part->>'priority' not in ('우선','일반','나중') or part->>'status' not in ('구상','진행','완료')
      then return false; end if;
    items:=array_append(items,part->>'id');
  end loop;
  return true;
end;
$$;

-- Derive the only legal replacement from the stored sheet. This also protects
-- category order, item order, every other field and every other assignment.
create function portal_private.roadmap_self_assignment(prior jsonb,proposed jsonb,actor uuid) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare
  slot integer;
  assignee text;
begin
  if prior is null then return false; end if;
  select (n-1)::integer,item->>'assigneeId' into slot,assignee
    from jsonb_array_elements(prior->'items') with ordinality entries(item,n)
    where item is distinct from proposed->'items'->((n-1)::integer) order by n limit 1;
  if not found or assignee not in ('',actor::text) then return false; end if;
  return proposed=jsonb_set(prior,array['items',slot::text,'assigneeId'],
    to_jsonb(case when assignee='' then actor::text else '' end),false);
end;
$$;

create function portal_private.roadmap_sheet_v1(p_project uuid,p_actor uuid,p_revision integer,p_document jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  policy jsonb;
  member_role text;
  can_edit boolean;
  current_revision integer;
  sheet jsonb;
  roster jsonb;
  people jsonb;
begin
  -- Verify the signed-in actor, project and current page policy on every call.
  policy:=portal_private.role_page_read_v5(p_project,p_actor,5);
  select role into member_role from public.portal_memberships
    where project_id=p_project and user_id=p_actor for share;
  if member_role is null or member_role not in ('coordinator','developer','reviewer')
    or ((policy->'allowedPages') ? 'roadmap' or (policy->'mandatoryPages') ? 'roadmap') is not true then
    raise exception using errcode='42501',message='roadmap access required';
  end if;
  can_edit:=member_role in ('coordinator','developer');
  select revision,document into current_revision,sheet from portal_private.roadmap_sheets where project_id=p_project;
  current_revision:=coalesce(current_revision,0);
  if (p_revision is null)<>(p_document is null) or p_revision<0 then
    raise exception using errcode='22023',message='roadmap revision and document required together';
  end if;
  if p_revision is not null and p_revision<>current_revision then
    raise exception using errcode='40001',message='roadmap has changed';
  end if;

  -- Use the duty roster's approved display names and actual teams. A verified
  -- collaboration-only member may have no staff profile. Never use an email.
  with staff as materialized (
    select id,name,coalesce(team,'') team from portal_private.staff_duty_people(p_project)
  ), participants as (
    select * from staff
    union all
    select m.user_id,case m.role when 'coordinator' then '전체 관리자'
      when 'developer' then '개발 담당자' else '검토 참여자' end,''
    from public.portal_memberships m
    where m.project_id=p_project and m.role in ('coordinator','developer','reviewer')
      and portal_private.access_verified(m.user_id)
      and not exists(select from staff where id=m.user_id)
      and not exists(select from public.portal_access_accounts a where a.project_id=p_project and a.user_id=m.user_id)
      and not exists(select from public.portal_operator_records r where r.project_id=p_project
        and r.user_id=m.user_id and r.status='revoked')
  )
  select coalesce(jsonb_object_agg(id,to_jsonb(p)),'{}'::jsonb) into roster from participants p;

  if p_revision is not null then
    if can_edit then
      if not portal_private.roadmap_sheet_valid(p_document,roster) then
        raise exception using errcode='22023',message='invalid roadmap document';
      end if;
    elsif not (roster ? p_actor::text)
      or portal_private.roadmap_self_assignment(sheet,p_document,p_actor) is not true then
      raise exception using errcode='42501',message='only self-assignment is permitted';
    end if;
    -- Compare again at the mutation, including two simultaneous first saves.
    if p_revision=0 then
      insert into portal_private.roadmap_sheets(project_id,revision,document,updated_by)
        values(p_project,1,p_document,p_actor) on conflict(project_id) do nothing;
    else
      update portal_private.roadmap_sheets set document=p_document,revision=revision+1,
        updated_at=statement_timestamp(),updated_by=p_actor where project_id=p_project and revision=p_revision;
    end if;
    if not found then raise exception using errcode='40001',message='roadmap has changed'; end if;
    current_revision:=p_revision+1;
    sheet:=p_document;
  end if;

  select coalesce(jsonb_agg(person order by person->>'name',id),'[]'::jsonb) into people
    from jsonb_each(roster) p(id,person)
    where can_edit or id=p_actor::text or id in (select value->>'assigneeId' from jsonb_array_elements(sheet->'items'));
  return jsonb_build_object('revision',current_revision,'document',sheet,'canEdit',can_edit,'people',people);
end;
$$;

create function public.portal_roadmap_sheet_v1(p_project_id uuid,p_expected_actor_id uuid,
    p_revision integer default null,p_document jsonb default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.roadmap_sheet_v1(p_project_id,p_expected_actor_id,p_revision,p_document);
$$;
revoke all on function portal_private.roadmap_sheet_valid(jsonb,jsonb),portal_private.roadmap_self_assignment(jsonb,jsonb,uuid),
  portal_private.roadmap_sheet_v1(uuid,uuid,integer,jsonb),public.portal_roadmap_sheet_v1(uuid,uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.roadmap_sheet_v1(uuid,uuid,integer,jsonb),
  public.portal_roadmap_sheet_v1(uuid,uuid,integer,jsonb) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
