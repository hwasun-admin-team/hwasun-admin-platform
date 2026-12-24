-- A printed sheet is a view over two independent lessons.  Keep the existing
-- education ledger untouched: its session IDs have no guaranteed roster link.
begin;

create table portal_private.journal_lessons (
  project_id uuid not null references public.portal_projects(id),
  program_id uuid not null,
  instructor_id uuid not null,
  lesson integer not null check (lesson between 1 and 500),
  revision integer not null check (revision > 0),
  status text not null check (status in ('draft','submitted','reviewed','returned','approved')),
  topic text not null default '',
  content text not null default '',
  notes text not null default '',
  photos jsonb not null default '[null,null]' check (jsonb_typeof(photos)='array' and jsonb_array_length(photos)=2),
  reason text not null default '',
  updated_at timestamptz not null,
  saved_by uuid not null,
  submitted_by uuid,
  submitted_by_staff boolean not null default false,
  session_date date,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  approved_at timestamptz,
  primary key(project_id,program_id,instructor_id,lesson)
);

-- A request is also an immutable audit entry. Staff assistance never
-- impersonates the assigned instructor, including during background saves.
create table portal_private.journal_events (
  project_id uuid not null references public.portal_projects(id),
  program_id uuid not null,
  instructor_id uuid not null,
  lesson integer not null,
  revision integer not null,
  actor_id uuid not null,
  by_staff boolean not null,
  request_id uuid not null,
  command jsonb not null,
  status text not null,
  lesson_date date,
  recorded_at timestamptz not null default statement_timestamp(),
  primary key(project_id,program_id,instructor_id,lesson,revision),
  unique(project_id,actor_id,request_id)
);

alter table portal_private.journal_lessons enable row level security;
alter table portal_private.journal_events enable row level security;
revoke all on portal_private.journal_lessons,portal_private.journal_events from public,anon,authenticated,service_role;
grant select,insert,update on portal_private.journal_lessons to portal_foundation_executor;
grant select,insert on portal_private.journal_events to portal_foundation_executor;
create policy journal_lesson_executor on portal_private.journal_lessons to portal_foundation_executor
  using (portal_private.access_operator(project_id) or portal_private.access_managed_active(project_id));
create policy journal_event_executor on portal_private.journal_events to portal_foundation_executor
  using (actor_id=portal_private.foundation_actor() and
         (portal_private.access_operator(project_id) or portal_private.access_managed_active(project_id)));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('portal-journal-photos','portal-journal-photos',false,2097152,array['image/jpeg']);

-- Reference Storage at creation time, without additional schema grants.
-- Only the uploader may attach a new object. Unchanged references are
-- carried forward on the locked lesson, never accepted from another lesson.
create policy journal_photo_commit on storage.objects for select to portal_foundation_executor
  using (bucket_id='portal-journal-photos' and owner_id=(select portal_private.foundation_actor())::text);
create function portal_private.journal_uploaded(p_path text,p_actor uuid)
returns boolean language sql stable security invoker set search_path='' set row_security=on
begin atomic
  select exists(select from storage.objects o where o.bucket_id='portal-journal-photos' and o.name=p_path
    and o.owner_id=p_actor::text and lower(split_part(o.metadata->>'mimetype',';',1))='image/jpeg'
    and case when o.metadata->>'size' ~ '^[1-9][0-9]{0,6}$'
             then (o.metadata->>'size')::integer<=2097152 else false end);
end;
revoke all on function portal_private.journal_uploaded(text,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_uploaded(text,uuid) to portal_foundation_executor;

-- Restore the migrator's original membership after creating the restricted
-- NOLOGIN, NOBYPASSRLS functions, including any pre-existing SET FALSE.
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

-- Shared by both RPCs and the Storage policies. Page exceptions cannot
-- bypass category checks. A teacher's document grant remains read-only.
create function portal_private.journal_scope(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  policy jsonb;
  teacher uuid;
  manager boolean:=false;
  approver boolean:=false;
  reviewer boolean:=false;
begin
  if p_project is null or p_actor is null or p_actor is distinct from portal_private.foundation_actor() then
    raise exception using errcode='42501',message='journal_actor';
  end if;
  -- Takes the shared institution lock and verifies active identity.
  policy:=portal_private.role_page_read_v5(p_project,p_actor,5);
  if policy ? 'workScope' or (policy->'allowedPages' ? 'education-journal') is not true then
    raise exception using errcode='42501',message='journal_page';
  end if;
  if policy->>'role'='instructor' and portal_private.access_instructor_active(p_project) then
    select instructor_id into teacher from public.portal_access_accounts
      where project_id=p_project and user_id=p_actor and kind='instructor' and status='active'
        and permissions->'programs'->>'read'='true' and permissions->'documents'->>'read'='true';
  elsif policy->>'role' in ('operator','deputy','education-lead','education','admin','staff') then
    approver:=portal_private.access_admin(p_project) is true and not exists (
      select from public.portal_operator_records where project_id=p_project and user_id=p_actor and status='revoked');
    manager:=(approver or portal_private.access_staff_active(p_project))
      and portal_private.access_can(p_project,'programs','read')
      and portal_private.access_can(p_project,'documents','read')
      and (portal_private.access_can(p_project,'programs','write')
           or portal_private.access_can(p_project,'documents','write'));
    reviewer:=approver or policy->>'role' in ('deputy','education-lead');
  end if;
  if teacher is null and manager is not true then
    raise exception using errcode='42501',message='journal_access';
  end if;
  return jsonb_build_object('projectId',p_project,'actorId',p_actor,'instructorId',teacher,
    'canManage',manager,'canReview',reviewer,'canApprove',approver);
end;
$$;

-- Mirror program-session-plan.ts, retaining only an unambiguous plan count.
create function portal_private.journal_plan(p_memo text)
returns integer language sql immutable security invoker set search_path='' as $$
  select case when count(*)=1 and min(n)<=500 then min(n) end
  from (select (m)[1]::integer as n
    from regexp_matches(replace(p_memo,chr(13),''),'^학기 계획 강의 수: ([1-9][0-9]{0,2})강$','gn') m) plans;
$$;

create function portal_private.journal_date(p_data jsonb,p_lesson integer)
returns date language plpgsql immutable security invoker set search_path='' as $$
declare dates text[];
begin
  dates:=array(select d from jsonb_array_elements_text(p_data->'sessionDates') d order by d);
  if p_lesson not between 1 and coalesce(portal_private.journal_plan(p_data->>'notes'),nullif(cardinality(dates),0),2)
    or (cardinality(dates)>0 and dates[p_lesson] is null) then
    raise exception using errcode='22023',message='journal_date';
  end if;
  return dates[p_lesson]::date;
end;
$$;

-- Scope is computed internally, never supplied by a client. Display
-- names are never used as identity, even when a program has only a label.
create function portal_private.journal_programs(p_project uuid,p_teacher uuid)
returns table(program_id uuid,instructor_id uuid,assignment_revision integer,
  program_revision integer,instructor_name text,program_data jsonb)
language sql stable security invoker set search_path='' set row_security=on as $$
  select p.id,i.id,coalesce(a.revision,0),p.revision,
    coalesce(i.data->>'name',p.data->>'instructorName',''),p.data
  from public.portal_operations_records p
  left join public.portal_people_assignments a on a.project_id=p.project_id and a.program_id=p.id
  left join public.portal_people_records i on i.project_id=p.project_id and i.id=a.instructor_id
    and i.kind='instructor' and i.data->>'status'='active'
    and not portal_private.access_person_deleted(i.project_id,i.id)
  where p.project_id=p_project and p.entity='program' and p.data->>'active'='true'
    and (p_teacher is null or p_teacher=i.id);
$$;

create function portal_private.journal_result(p_scope jsonb)
returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
  with courses as materialized (
    select p.*,portal_private.journal_plan(p.program_data->>'notes') as plan
      from portal_private.journal_programs((p_scope->>'projectId')::uuid,(p_scope->>'instructorId')::uuid) p
  )
  select p_scope||jsonb_build_object(
    'programs',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.program_id,'instructorId',c.instructor_id,'assignmentRevision',c.assignment_revision,
      'revision',c.program_revision,'instructorName',c.instructor_name,'canWrite',c.instructor_id is not null,
      'data',c.program_data||jsonb_build_object('instructorName',c.instructor_name,
        'notes',coalesce('학기 계획 강의 수: '||c.plan||'강','')),
      'attendanceByDate',coalesce((
        select jsonb_object_agg(s.session_date::text,
          (select count(*) from jsonb_each_text(s.marks) m where m.value='present'))
        from public.portal_attendance_sessions s where s.project_id=(p_scope->>'projectId')::uuid
          and s.program_id=c.program_id and s.confirmed
          and (c.program_data->'sessionDates' ? s.session_date::text or exists(
            select from portal_private.journal_lessons j where j.project_id=s.project_id and j.program_id=s.program_id
              and j.instructor_id=c.instructor_id and j.session_date=s.session_date))
      ),'{}'::jsonb)) order by c.program_data->>'weekday',c.program_data->>'startTime',c.program_id)
      from courses c),'[]'::jsonb),
    'journals',coalesce((select jsonb_agg(jsonb_build_object(
      'programId',j.program_id,'instructorId',j.instructor_id,'session',j.lesson,
      'sessionDate',j.session_date,'submittedByStaff',j.submitted_by_staff,
      'revision',j.revision,'status',j.status,'topic',j.topic,'content',j.content,'notes',j.notes,
      'photos',j.photos,'reason',j.reason,'updatedAt',j.updated_at,'submittedAt',j.submitted_at,
      'reviewedAt',j.reviewed_at,'approvedAt',j.approved_at,
      'canReview',p_scope->>'canReview'='true' and j.saved_by<>(p_scope->>'actorId')::uuid
        and j.submitted_by is distinct from (p_scope->>'actorId')::uuid,
      'canApprove',p_scope->>'canApprove'='true' and j.saved_by<>(p_scope->>'actorId')::uuid
        and j.submitted_by is distinct from (p_scope->>'actorId')::uuid)
      order by j.program_id,j.lesson)
      from portal_private.journal_lessons j join courses c using(program_id,instructor_id)
      where j.project_id=(p_scope->>'projectId')::uuid),'[]'::jsonb),
    'instructors',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',i.data->>'name','linked',exists(
        select from public.portal_access_accounts a where a.project_id=i.project_id
        and a.instructor_id=i.id and a.kind='instructor' and a.status='active'))
      order by i.data->>'name',i.id)
      from public.portal_people_records i where i.project_id=(p_scope->>'projectId')::uuid
      and i.kind='instructor' and i.data->>'status'='active' and not portal_private.access_person_deleted(i.project_id,i.id)
      and (i.id=(p_scope->>'instructorId')::uuid or
        (p_scope->>'canManage'='true' and portal_private.access_can(i.project_id,'instructors','read')))),'[]'::jsonb));
$$;

create function portal_private.journal_snapshot(p_project uuid,p_actor uuid)
returns jsonb language sql volatile security definer set search_path='' set row_security=on as $$
  select portal_private.journal_result(portal_private.journal_scope(p_project,p_actor));
$$;

create function portal_private.journal_fits(p_value jsonb,p_lines integer,p_columns integer)
returns boolean language sql immutable security invoker set search_path='' as $$
  select portal_private.ops_text(p_value,p_lines*p_columns)
    and (p_value#>>'{}') !~ '[\r\t]'
    and (select sum(greatest(1,(char_length(line)+p_columns-1)/p_columns))
      from regexp_split_to_table(p_value#>>'{}',E'\n') line)<=p_lines;
$$;

create function portal_private.journal_path(p_project uuid,p_program uuid,p_teacher uuid,
  p_lesson integer,p_actor uuid,p_path text)
returns boolean language sql immutable security invoker set search_path='' as $$
  select p_path ~ ('^'||p_project||'/'||p_program||'/'||p_teacher||'/'||p_lesson||'/'||p_actor||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$');
$$;

create function portal_private.journal_command(p_project uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  scope jsonb:=portal_private.journal_scope(p_project,p_actor);
  action text:=p_command->>'type';
  keys text[]:=array['type','programId','instructorId','session','expectedRevision','programRevision','assignmentRevision'];
  course record;
  item portal_private.journal_lessons;
  previous jsonb;
  n integer;
  photo text;
  lesson_date date;
  at_time timestamptz:=statement_timestamp();
begin
  if action='save' then
    keys:=keys||array['topic','content','photos'];
    if p_command ? 'notes' then keys:=array_append(keys,'notes'); end if;
  elsif action='return' then
    keys:=array_append(keys,'reason');
  end if;
  if p_request is null or octet_length(p_command::text)>16384
    or not coalesce(action in ('save','submit','review','approve','return')
      and portal_private.ops_keys(p_command,keys)
      and portal_private.ops_uuid(p_command->'programId')
      and portal_private.ops_uuid(p_command->'instructorId')
      and portal_private.ops_integer(p_command->'session',1,500)
      and portal_private.ops_integer(p_command->'programRevision',1,2147483647)
      and portal_private.ops_integer(p_command->'assignmentRevision',1,2147483647)
      and portal_private.ops_integer(p_command->'expectedRevision',0,2147483647),false) then
    raise exception using errcode='22023',message='journal_fields';
  end if;
  n:=(p_command->>'session')::numeric::integer;
  select * into course from portal_private.journal_programs(p_project,(scope->>'instructorId')::uuid)
    where program_id=(p_command->>'programId')::uuid and instructor_id=(p_command->>'instructorId')::uuid;
  if not found then
    raise exception using errcode='42501',message='journal_assignment';
  end if;

  -- Serialize retries and first inserts without blocking unrelated lessons.
  -- A replay returns the latest authorized snapshot, never a stale cached one.
  perform pg_advisory_xact_lock(hashtextextended(p_project::text||':'||p_actor||':'||p_request,271));
  select command into previous from portal_private.journal_events
    where project_id=p_project and actor_id=p_actor and request_id=p_request;
  if found then
    if previous<>p_command then
      raise exception using errcode='23505',message='journal_request';
    end if;
    return portal_private.journal_result(scope);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text||':'||course.program_id||':'||n,272));
  select * into item from portal_private.journal_lessons
    where project_id=p_project and program_id=course.program_id and instructor_id=course.instructor_id and lesson=n;
  if course.program_revision<>(p_command->>'programRevision')::numeric
     or course.assignment_revision<>(p_command->>'assignmentRevision')::numeric
     or coalesce(item.revision,0)<>(p_command->>'expectedRevision')::numeric then
    raise exception using errcode='40001',message='journal_revision';
  end if;
  -- A changed timetable must not silently relabel an existing dated lesson.
  -- Reviewing a historical submission still refers to its original date.
  if action in ('save','submit') then
    begin
      lesson_date:=portal_private.journal_date(course.program_data,n);
    exception when invalid_parameter_value then
      if item.revision is not null then
        raise exception using errcode='40001',message='journal_date_changed';
      end if;
      raise;
    end;
    if item.session_date is not null and item.session_date is distinct from lesson_date then
      raise exception using errcode='40001',message='journal_date_changed';
    end if;
    if lesson_date>(now() at time zone 'Asia/Seoul')::date then
      raise exception using errcode='22023',message='journal_date';
    end if;
  else
    lesson_date:=item.session_date;
  end if;
  if action in ('return','review','approve') then
    if scope->>'canReview'<>'true' or (action='approve' and scope->>'canApprove'<>'true')
        or p_actor=item.saved_by or p_actor=item.submitted_by then
      raise exception using errcode='42501',message='journal_review';
    end if;
  end if;

  if action='save' then
    if coalesce(item.status,'draft') not in ('draft','returned') then
      raise exception using errcode='40001',message='journal_locked';
    end if;
    if not coalesce(portal_private.journal_fits(p_command->'topic',1,40)
      and portal_private.journal_fits(p_command->'content',6,42)
      and portal_private.journal_fits(coalesce(p_command->'notes','""'::jsonb),2,42)
      and jsonb_typeof(p_command->'photos')='array',false) then
      raise exception using errcode='22023',message='journal_fields';
    end if;
    if jsonb_array_length(p_command->'photos')<>2 then
      raise exception using errcode='22023',message='journal_photo';
    end if;
    for photo in select value from jsonb_array_elements_text(p_command->'photos') where value is not null loop
      if not coalesce(item.photos ? photo,false)
        and not (portal_private.journal_path(p_project,course.program_id,course.instructor_id,n,p_actor,photo)
                 and portal_private.journal_uploaded(photo,p_actor)) then
        raise exception using errcode='22023',message='journal_photo';
      end if;
    end loop;
    insert into portal_private.journal_lessons
      (project_id,program_id,instructor_id,lesson,revision,status,topic,content,notes,photos,updated_at,saved_by,session_date)
    values (p_project,course.program_id,course.instructor_id,n,1,'draft',p_command->>'topic',p_command->>'content',
      coalesce(p_command->>'notes',item.notes,''),p_command->'photos',at_time,p_actor,lesson_date)
    on conflict(project_id,program_id,instructor_id,lesson) do update set
      revision=item.revision+1,topic=excluded.topic,content=excluded.content,notes=excluded.notes,
      photos=excluded.photos,updated_at=excluded.updated_at,saved_by=excluded.saved_by,session_date=excluded.session_date
    returning * into item;
  else
    if action='submit' and item.status in ('draft','returned') then
      if item.topic !~ '[^[:space:]　]' or item.content !~ '[^[:space:]　]' then
        raise exception using errcode='22023',message='journal_incomplete';
      end if;
      item.status:='submitted';
      item.submitted_at:=at_time;
      item.submitted_by:=p_actor;
      item.submitted_by_staff:=(scope->>'canManage')::boolean;
      item.reviewed_at:=null;
      item.reason:='';
    elsif action='return' and item.status in ('submitted','reviewed') then
      if portal_private.ops_text(p_command->'reason',500,true) is not true
          or p_command->>'reason' !~ '[^[:space:]　]' then
        raise exception using errcode='22023',message='journal_reason';
      end if;
      item.status:='returned';
      item.reason:=btrim(p_command->>'reason');
    elsif action='review' and item.status='submitted' then
      item.status:='reviewed';
      item.reviewed_at:=at_time;
    elsif action='approve' and item.status='reviewed' then
      item.status:='approved';
      item.approved_at:=at_time;
    else
      raise exception using errcode='40001',message='journal_locked';
    end if;
    update portal_private.journal_lessons set
      revision=item.revision+1,status=item.status,reason=item.reason,updated_at=at_time,
      submitted_at=item.submitted_at,submitted_by=item.submitted_by,
      submitted_by_staff=item.submitted_by_staff,session_date=lesson_date,
      reviewed_at=item.reviewed_at,approved_at=item.approved_at
    where project_id=p_project and program_id=course.program_id and instructor_id=course.instructor_id and lesson=n
    returning * into item;
  end if;
  insert into portal_private.journal_events(project_id,program_id,instructor_id,lesson,revision,
    actor_id,by_staff,request_id,command,status,lesson_date)
  values(p_project,course.program_id,course.instructor_id,n,item.revision,
    p_actor,(scope->>'canManage')::boolean,p_request,p_command,item.status,lesson_date);
  return portal_private.journal_result(scope);
end;
$$;

-- A caller must be able to open this exact roster assignment now. A download
-- must also be a current photo, not a replaced file or a staged upload.
create function portal_private.journal_photo(p_bucket text,p_path text,p_upload boolean)
returns boolean language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  parts text[];
  actor uuid:=portal_private.foundation_actor();
  project uuid;
  program uuid;
  teacher uuid;
  n integer;
  scope jsonb;
  data jsonb;
  scheduled date;
begin
  if p_bucket is distinct from 'portal-journal-photos' or p_path is null or p_upload is null or actor is null then
    return false;
  end if;
  parts:=string_to_array(p_path,'/');
  if cardinality(parts)<>6 or parts[4] !~ '^[1-9][0-9]{0,2}$' then return false; end if;
  project:=parts[1]::uuid;
  program:=parts[2]::uuid;
  teacher:=parts[3]::uuid;
  n:=parts[4]::integer;
  if not portal_private.journal_path(project,program,teacher,n,parts[5]::uuid,p_path)
    or (p_upload and parts[5]<>actor::text) then return false; end if;
  scope:=portal_private.journal_scope(project,actor);
  select program_data into data from portal_private.journal_programs(project,(scope->>'instructorId')::uuid)
    where program_id=program and instructor_id=teacher;
  if not found then return false; end if;
  if p_upload then
    scheduled:=portal_private.journal_date(data,n);
    if scheduled>(now() at time zone 'Asia/Seoul')::date then return false; end if;
    return not exists(select from portal_private.journal_lessons
      where project_id=project and program_id=program and instructor_id=teacher and lesson=n
        and (status not in ('draft','returned') or (session_date is not null and session_date is distinct from scheduled)));
  end if;
  return exists(select from portal_private.journal_lessons
    where project_id=project and program_id=program and instructor_id=teacher and lesson=n and photos ? p_path);
exception when invalid_text_representation or insufficient_privilege or invalid_parameter_value then
  return false;
end;
$$;

revoke all on function portal_private.journal_scope(uuid,uuid),
  portal_private.journal_plan(text),portal_private.journal_date(jsonb,integer),
  portal_private.journal_programs(uuid,uuid),portal_private.journal_result(jsonb),
  portal_private.journal_fits(jsonb,integer,integer),portal_private.journal_path(uuid,uuid,uuid,integer,uuid,text),
  portal_private.journal_snapshot(uuid,uuid),portal_private.journal_command(uuid,uuid,uuid,jsonb),
  portal_private.journal_photo(text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_snapshot(uuid,uuid),
  portal_private.journal_command(uuid,uuid,uuid,jsonb),portal_private.journal_photo(text,text,boolean) to authenticated;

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

create function public.portal_journal_snapshot(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.journal_snapshot(p_project_id,p_expected_actor_id);
$$;
create function public.portal_journal_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.journal_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
revoke all on function public.portal_journal_snapshot(uuid,uuid),public.portal_journal_command(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.portal_journal_snapshot(uuid,uuid),public.portal_journal_command(uuid,uuid,uuid,jsonb)
  to authenticated;

-- Only direct authenticated downloads and new uploads. Never list, copy,
-- sign, overwrite or delete journal images via an unrelated permissive policy.
create policy journal_photo_read on storage.objects for select to authenticated
  using(bucket_id='portal-journal-photos');
create policy journal_photo_insert on storage.objects for insert to authenticated
  with check(bucket_id='portal-journal-photos');
create policy journal_photo_read_guard on storage.objects as restrictive for select to authenticated
  using(bucket_id<>'portal-journal-photos' or case
    when storage.allow_only_operation('storage.object.get_authenticated') then portal_private.journal_photo(bucket_id,name,false)
    when storage.allow_only_operation('storage.object.upload') then owner_id=(select auth.uid())::text
      and portal_private.journal_photo(bucket_id,name,true)
    else false end);
create policy journal_photo_insert_guard on storage.objects as restrictive for insert to authenticated
  with check(bucket_id<>'portal-journal-photos' or
    (storage.allow_only_operation('storage.object.upload') and owner_id=(select auth.uid())::text
      and portal_private.journal_photo(bucket_id,name,true)));
create policy journal_photo_update_guard on storage.objects as restrictive for update to authenticated
  using(bucket_id<>'portal-journal-photos') with check(bucket_id<>'portal-journal-photos');
create policy journal_photo_delete_guard on storage.objects as restrictive for delete to authenticated
  using(bucket_id<>'portal-journal-photos');
create policy journal_photo_anon_guard on storage.objects as restrictive for all to anon
  using(bucket_id<>'portal-journal-photos') with check(bucket_id<>'portal-journal-photos');

notify pgrst,'reload schema';
commit;
