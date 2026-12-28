begin;
-- Ad hoc contributions never confer access to scheduled courses or their journals.
-- This ledger has independent ownership and is excluded from course totals.
create table portal_private.journal_flex_entries (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null, author_id uuid not null, author_name text not null,
  revision integer not null check (revision>0),
  kind text not null check(kind in ('특강','교육보조','자원봉사')),
  title text not null check(length(title) between 1 and 100),
  lesson_date date not null, starts time not null, ends time not null check(ends>starts),
  topic text not null check(length(topic)<=40), content text not null check(length(content)<=252),
  status text not null check(status in ('draft','submitted','returned','reviewed')),
  reason text not null default '' check(length(reason)<=500),
  updated_by uuid not null, updated_at timestamptz not null default statement_timestamp(),
  primary key(project_id,id)
);
create unique index journal_flex_one_time on portal_private.journal_flex_entries
 (project_id,author_id,lesson_date,starts,lower(regexp_replace(title,'[[:space:]]+','','g')));
alter table portal_private.journal_flex_entries enable row level security;
revoke all on portal_private.journal_flex_entries from public,anon,authenticated,service_role;
grant select,insert,update on portal_private.journal_flex_entries to portal_foundation_executor;
create policy journal_flex_executor on portal_private.journal_flex_entries to portal_foundation_executor
  using (portal_private.access_operator(project_id) or portal_private.access_managed_active(project_id))
  with check (updated_by=portal_private.foundation_actor() and
    (portal_private.access_operator(project_id) or portal_private.access_managed_active(project_id)));

do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_foundation_executor'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('journal.membership',case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('journal.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create or replace function portal_private.journal_overview(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  policy jsonb;
  result jsonb;
begin
  if p_project is null or p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='journal_actor';
  end if;
  policy:=portal_private.role_page_read_v5(p_project,p_actor,5);
  if policy ? 'workScope' or (policy->'blockedPages' ? 'education-journal')
      or not coalesce(
        (policy->>'role'='operator' and policy->>'canManage'='true' and portal_private.access_admin(p_project)
          and not exists(select from public.portal_operator_records
            where project_id=p_project and user_id=p_actor and status='revoked'))
        or (policy->>'role'='deputy' and portal_private.access_staff_active(p_project)
          and exists(select from public.portal_access_accounts a
            where a.project_id=p_project and a.user_id=p_actor and a.kind='staff' and a.status='active'
              and (not a.personal_pages_only or policy->'allowedPages' ? 'education-journal'))), false) then
    raise exception using errcode='42501',message='journal_overview';
  end if;

  -- Build a separate projection. Do not read the full journal and strip
  -- private fields later: future editor fields must stay private by default.
  with courses as materialized (
    select p.program_id,p.instructor_id,p.instructor_name,p.program_data,
      portal_private.journal_plan(p.program_data->>'notes') as plan
    from portal_private.journal_programs(p_project,null) p
  ), teachers as (
    select distinct instructor_id,instructor_name from courses where instructor_id is not null
  )
  select jsonb_build_object(
    'projectId',p_project,'actorId',p_actor,'overviewOnly',true,
    'canManage',false,'canReview',false,'canApprove',false,'canAssignManagers',false,
    'instructors',coalesce((select jsonb_agg(jsonb_build_object(
      'id',t.instructor_id,'name',t.instructor_name,'managerName',m.name) order by t.instructor_id)
      from teachers t
      left join portal_private.journal_manager_current(p_project) a using(instructor_id)
      left join portal_private.journal_manager_candidates(p_project) m on m.id=a.manager_id
    ),'[]'::jsonb),
    'programs',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.program_id,'instructorId',c.instructor_id,'instructorName',c.instructor_name,'canWrite',false,
      'data',jsonb_build_object('title',c.program_data->>'title','academicYear',c.program_data->'academicYear',
        'semester',c.program_data->'semester','weekday',c.program_data->'weekday',
        'category',c.program_data->'category','endTime',c.program_data->'endTime',
        'startTime',c.program_data->'startTime','sessionDates',c.program_data->'sessionDates',
        'notes',coalesce('학기 계획 강의 수: '||c.plan||'강',''))) order by c.program_id)
      from courses c),'[]'::jsonb),
    'journals',coalesce((select jsonb_agg(jsonb_build_object(
      'programId',j.program_id,'instructorId',j.instructor_id,'session',j.lesson,'sessionDate',j.session_date,
      'status',j.status,'submittedAt',j.submitted_at,'submittedByStaff',j.submitted_by_staff)
      order by j.program_id,j.lesson)
      from portal_private.journal_lessons j join courses c using(program_id,instructor_id)
      where j.project_id=p_project),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function portal_private.journal_overview(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_overview(uuid,uuid) to authenticated;

-- The weekly timetable often has no individual dates or lecture count.
-- Preserve the checked review gate, attachment guards and replay checks of
-- the deployed writer. Refuse the migration if its anchors have changed.
do $weekly$
declare
  body text:=pg_get_functiondef('portal_private.journal_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  dates text:=pg_get_functiondef('portal_private.journal_date(jsonb,integer)'::regprocedure);
  photo text:=pg_get_functiondef('portal_private.journal_photo(text,text,boolean)'::regprocedure);
  key_marker text:=$old$if p_command ? 'notes' then keys:=array_append(keys,'notes'); end if;$old$;
  date_marker text:=$old$if item.session_date is not null and item.session_date is distinct from lesson_date then$old$;
  limit_marker text:='nullif(cardinality(dates),0),2)';
  photo_marker text:='if scheduled>(now()';
begin
  if cardinality(string_to_array(body,key_marker))<>2 or cardinality(string_to_array(body,date_marker))<>2
      or cardinality(string_to_array(dates,limit_marker))<>2 or cardinality(string_to_array(photo,photo_marker))<>2
      or position('journal_can_review(scope,course.instructor_id)' in body)=0 then
    raise exception 'unexpected journal date validation';
  end if;
  execute replace(dates,limit_marker,$date$nullif(cardinality(dates),0),
      case when p_data->>'scheduleMode'='weekly' then 500 else 2 end)$date$);
  body:=replace(body,key_marker,key_marker||$fields$
    if p_command ? 'sessionDate' then keys:=array_append(keys,'sessionDate'); end if;$fields$);
  execute replace(body,date_marker,$assign$if lesson_date is null and course.program_data->>'scheduleMode'='weekly' then
      perform pg_advisory_xact_lock(hashtextextended(p_project::text||':'||course.program_id,273));
      if action='save' then
        if coalesce(p_command->>'sessionDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          raise exception using errcode='22023',message='journal_weekly_date';
        end if;
        lesson_date:=(p_command->>'sessionDate')::date;
      else
        lesson_date:=item.session_date;
      end if;
      if lesson_date is null then raise exception using errcode='22023',message='journal_weekly_date'; end if;
      if portal_private.journal_plan(course.program_data->>'notes') is null and n>2
          and n > (select coalesce(max(j.lesson),0)+1 from portal_private.journal_lessons j
             where j.project_id=p_project and j.program_id=course.program_id and j.instructor_id=course.instructor_id) then
        raise exception using errcode='22023',message='journal_weekly_sequence';
      end if;
      if exists(select from portal_private.journal_lessons j where j.project_id=p_project and
         j.program_id=course.program_id and j.instructor_id=course.instructor_id and j.lesson<>n
         and j.session_date=lesson_date) then
        raise exception using errcode='22023',message='journal_duplicate_date';
      end if;
    elsif p_command ? 'sessionDate' or (item.session_date is not null and item.session_date is distinct from lesson_date) then$assign$);
  execute replace(photo,photo_marker,$upload$if scheduled is null and data->>'scheduleMode'='weekly' then
      if portal_private.journal_plan(data->>'notes') is null and n>2
          and n>(select coalesce(max(j.lesson),0)+1 from portal_private.journal_lessons j
            where j.project_id=project and j.program_id=program and j.instructor_id=teacher) then return false; end if;
      select j.session_date into scheduled from portal_private.journal_lessons j
        where j.project_id=project and j.program_id=program and j.instructor_id=teacher and j.lesson=n;
    end if;
    if scheduled>(now()$upload$);
end;
$weekly$;

create function portal_private.journal_flex(p_project uuid,p_actor uuid,c jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  policy jsonb; actor_role text; author text;
  writer boolean:=false; reviewer boolean:=false; scope jsonb;
  entry portal_private.journal_flex_entries; eid uuid; expected integer; action text;
  is_new boolean; output jsonb;
begin
  if p_project is null or p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='journal_actor';
  end if;
  policy:=portal_private.role_page_read_v5(p_project,p_actor,5);
  actor_role:=policy->>'role';
  if policy ? 'workScope' or (policy->'blockedPages' ? 'education-journal')
      or (policy->'allowedPages' ? 'education-journal') is not true then
    raise exception using errcode='42501',message='journal_page';
  end if;
  if actor_role in ('staff','education','admin','education-lead','volunteer','instructor')
      and portal_private.access_managed_active(p_project) then
    select a.name into author from public.portal_access_accounts a
      where a.project_id=p_project and a.user_id=p_actor and a.status='active'
        and a.kind=case when actor_role='instructor' then 'instructor' else 'staff' end;
    writer:=author is not null;
  end if;
  if actor_role in ('operator','deputy','education-lead') and
    (actor_role='operator' or (portal_private.access_can(p_project,'programs','read')
      and portal_private.access_can(p_project,'documents','read') and
      (portal_private.access_can(p_project,'programs','write') or portal_private.access_can(p_project,'documents','write')))) then
    scope:=portal_private.journal_scope(p_project,p_actor);
    reviewer:=coalesce((scope->>'reviewAll')::boolean,false);
  end if;
  if not writer and not reviewer then raise exception using errcode='42501',message='flex_scope'; end if;
  if c is not null then
    action:=c->>'type';
    if jsonb_typeof(c) is distinct from 'object' or octet_length(c::text)>8192 or action is null or
        action not in ('save','submit','review','return') or (c->>'id') is null or
        not coalesce(portal_private.ops_integer(c->'expectedRevision',0,2147483646),false) then
      raise exception using errcode='22023',message='flex_command';
    end if;
    eid:=(c->>'id')::uuid; expected:=(c->>'expectedRevision')::integer;
    select * into entry from portal_private.journal_flex_entries f where f.project_id=p_project and f.id=eid for update;
    is_new:=not found;
    if (action in ('save','submit') and (not writer or (not is_new and entry.author_id<>p_actor))) or
       (action in ('review','return') and (not reviewer or is_new or entry.author_id=p_actor or entry.status='draft')) then
      raise exception using errcode='42501',message='flex_author';
    end if;
    if expected<>coalesce(entry.revision,0) or (is_new and action<>'save') or
       (action in ('save','submit') and not is_new and entry.status not in ('draft','returned')) or
       (action in ('review','return') and entry.status<>'submitted') then
      raise exception using errcode='40001',message='flex_revision';
    end if;
    if action='save' then
      if exists(select 1 from unnest(array['kind','title','date','startTime','endTime','topic','content']) k
                where jsonb_typeof(c->k) is distinct from 'string') or
          c->>'kind' not in ('특강','교육보조','자원봉사') or
          actor_role='instructor' and c->>'kind'<>'특강' or actor_role='volunteer' and c->>'kind'<>'자원봉사' or
          c->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
          c->>'startTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or c->>'endTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or
          c->>'startTime'>=c->>'endTime' or length(btrim(c->>'title')) not between 1 and 100 or
          c->>'title' !~ '[^[:space:]]' or length(c->>'topic')>40 or length(c->>'content')>252 then
        raise exception using errcode='22023',message='flex_lesson';
      end if;
      entry.kind:=c->>'kind'; entry.title:=btrim(c->>'title'); entry.lesson_date:=(c->>'date')::date;
      entry.starts:=(c->>'startTime')::time; entry.ends:=(c->>'endTime')::time;
      entry.topic:=c->>'topic'; entry.content:=c->>'content';
      if is_new then
        entry.project_id:=p_project; entry.id:=eid; entry.author_id:=p_actor; entry.author_name:=author;
        entry.status:='draft'; entry.reason:='';
      end if;
    elsif action='submit' then
      if actor_role='volunteer' and entry.kind<>'자원봉사' or actor_role='instructor' and entry.kind<>'특강' or
         entry.lesson_date>(statement_timestamp() at time zone 'Asia/Seoul')::date or
         entry.topic !~ '[^[:space:]]' or entry.content !~ '[^[:space:]]' then
        raise exception using errcode='22023',message='flex_fields';
      end if;
      entry.status:='submitted'; entry.reason:='';
    elsif action='return' then
      if jsonb_typeof(c->'reason') is distinct from 'string' or c->>'reason' !~ '[^[:space:]]' or
          length(c->>'reason')>500 then raise exception using errcode='22023',message='flex_reason'; end if;
      entry.status:='returned'; entry.reason:=btrim(c->>'reason');
    else
      entry.status:='reviewed';
    end if;
    entry.revision:=expected+1; entry.updated_by:=p_actor; entry.updated_at:=statement_timestamp();
    if is_new then
      insert into portal_private.journal_flex_entries select entry.*;
    else
      update portal_private.journal_flex_entries set
        revision=entry.revision,kind=entry.kind,title=entry.title,lesson_date=entry.lesson_date,
        starts=entry.starts,ends=entry.ends,topic=entry.topic,content=entry.content,status=entry.status,
        reason=entry.reason,updated_by=p_actor,updated_at=entry.updated_at
        where project_id=p_project and id=eid;
    end if;
  end if;
  select jsonb_build_object('projectId',p_project,'actorId',p_actor,'canWrite',writer,'canReview',reviewer,'role',actor_role,
    'items',coalesce(jsonb_agg(jsonb_build_object('id',f.id,'mine',f.author_id=p_actor,'author',f.author_name,
      'revision',f.revision,'kind',f.kind,'title',f.title,'date',f.lesson_date,'startTime',to_char(f.starts,'HH24:MI'),
      'endTime',to_char(f.ends,'HH24:MI'),'topic',f.topic,'content',f.content,'status',f.status,'reason',f.reason,
      'updatedAt',f.updated_at) order by f.lesson_date desc,f.starts desc,f.id),'[]'::jsonb))
    into output from portal_private.journal_flex_entries f
    where f.project_id=p_project and (f.author_id=p_actor or (reviewer and f.status in ('submitted','reviewed')));
  return output;
end;
$$;
revoke all on function portal_private.journal_flex(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_flex(uuid,uuid,jsonb) to authenticated;
reset role;
do $leave$
begin
  if current_setting('journal.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('journal.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('journal.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_journal_flex(p_project_id uuid,p_expected_actor_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.journal_flex(p_project_id,p_expected_actor_id,p_command);
$$;
revoke all on function public.portal_journal_flex(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_journal_flex(uuid,uuid,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
