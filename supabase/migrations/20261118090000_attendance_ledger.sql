create table public.portal_attendance_sessions (
  project_id uuid not null references public.portal_projects(id),
  program_id uuid not null,
  session_date date not null,
  revision integer not null,
  confirmed boolean not null,
  marks jsonb not null,
  primary key (project_id, program_id, session_date)
);

create table public.portal_attendance_history (
  project_id uuid not null,
  program_id uuid not null,
  session_date date not null,
  revision integer not null,
  confirmed boolean not null,
  marks jsonb not null,
  actor_id uuid not null,
  recorded_at timestamptz not null default now(),
  primary key (project_id, program_id, session_date, revision)
);

alter table public.portal_attendance_sessions enable row level security;
alter table public.portal_attendance_history enable row level security;
revoke all on public.portal_attendance_sessions, public.portal_attendance_history from public, anon, authenticated;

create function public.portal_attendance_session(
  p_project_id uuid, p_actor_id uuid, p_program_id uuid, p_date date,
  p_expected_revision integer default null,
  p_marks jsonb default null, p_confirm boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  snapshot jsonb;
  roster jsonb;
  current_row public.portal_attendance_sessions;
  member_role text;
  next_revision integer;
  notices jsonb;
begin
  if not coalesce(portal_private.access_can(p_project_id,'learners','read'),false)
    or not coalesce(portal_private.access_can(p_project_id,'enrollments','read'),false)
    or not coalesce(portal_private.access_can(p_project_id,'programs','read'),false) then
    raise exception using errcode='42501', message='Attendance read permission required';
  end if;
  snapshot := portal_private.ops_read(p_project_id, p_actor_id);
  select role into member_role from public.portal_memberships
    where project_id=p_project_id and user_id=p_actor_id;
  if not exists (
    select 1 from jsonb_array_elements(snapshot->'programs') p
    where p->>'id'=p_program_id::text and (p->'data'->'sessionDates') ? p_date::text
  ) then
    raise exception using errcode='22023', message='Choose a scheduled program date';
  end if;

  select coalesce(jsonb_object_agg(e->>'id', e->'data'->>'learnerId'), '{}'::jsonb)
    into roster from jsonb_array_elements(snapshot->'enrollments') e
    where e->'data'->>'programId'=p_program_id::text
      and (e->'data'->>'status'='active'
        or (e->'data'->>'status'='withdrawn' and e->'data'->>'assignedTo'<>''))
      and (e->'data'->>'assignedFrom'='' or e->'data'->>'assignedFrom'<=p_date::text)
      and (e->'data'->>'assignedTo'='' or e->'data'->>'assignedTo'>=p_date::text);

  if p_marks is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_project_id::text || ':' || p_program_id::text, 18));
  end if;
  select * into current_row from public.portal_attendance_sessions
    where project_id=p_project_id and program_id=p_program_id and session_date=p_date;

  if p_marks is not null then
    if coalesce(member_role,'') not in ('developer','coordinator')
      or not coalesce(portal_private.access_can(p_project_id,'enrollments','write'),false)
      or ((p_confirm or coalesce(current_row.confirmed,false)) and member_role<>'coordinator') then
      raise exception using errcode='42501', message='Attendance permission required';
    end if;
    if coalesce(current_row.revision,0) is distinct from p_expected_revision then
      raise exception using errcode='40001', message='Attendance changed; reload before editing';
    end if;
    if p_date > (now() at time zone 'Asia/Seoul')::date or jsonb_typeof(p_marks)<>'object'
      or exists (select 1 from jsonb_each_text(p_marks) m where not (roster ? m.key)
        or m.value is null or m.value not in ('present','absent','unexcused')
        or (m.value='unexcused' and member_role<>'coordinator'))
      or (p_confirm and (roster='{}'::jsonb or exists
        (select 1 from jsonb_object_keys(roster) k where not (p_marks ? k)))) then
      raise exception using errcode='22023', message='Check the session and attendance marks';
    end if;
    next_revision := coalesce(current_row.revision,0)+1;
    insert into public.portal_attendance_sessions values
      (p_project_id,p_program_id,p_date,next_revision,p_confirm,p_marks)
      on conflict (project_id,program_id,session_date) do update
        set revision=excluded.revision, confirmed=excluded.confirmed, marks=excluded.marks
      returning * into current_row;
    insert into public.portal_attendance_history
      (project_id,program_id,session_date,revision,confirmed,marks,actor_id)
      values (p_project_id,p_program_id,p_date,next_revision,p_confirm,p_marks,p_actor_id);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('enrollmentId',a.enrollment_id,
    'threshold',threshold, 'dates',a.dates)), '[]'::jsonb) into notices
  from (
    select m.key enrollment_id, array_agg(t.session_date order by t.session_date) dates
    from public.portal_attendance_sessions t cross join lateral jsonb_each_text(t.marks) m
    where t.project_id=p_project_id and t.program_id=p_program_id and t.confirmed and m.value='unexcused'
    group by m.key
  ) a cross join (values (2),(3)) thresholds(threshold)
  where cardinality(a.dates)>=threshold
    and (threshold=2 or member_role='coordinator');

  return jsonb_build_object('roster',roster,'marks',coalesce(current_row.marks,'{}'::jsonb),
    'revision',coalesce(current_row.revision,0),'confirmed',coalesce(current_row.confirmed,false),
    'canWrite',member_role in ('coordinator','developer') and portal_private.access_can(p_project_id,'enrollments','write'),
    'canConfirm',member_role='coordinator' and portal_private.access_can(p_project_id,'enrollments','write'),
    'notices',notices);
end;
$$;
revoke all on function public.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean) from public, anon;
grant execute on function public.portal_attendance_session(uuid,uuid,uuid,date,integer,jsonb,boolean) to authenticated;
