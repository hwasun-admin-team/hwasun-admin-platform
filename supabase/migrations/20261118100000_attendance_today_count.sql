create function public.portal_attendance_today_count(p_project_id uuid, p_actor_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  snapshot jsonb;
  total integer;
begin
  if not coalesce(portal_private.access_can(p_project_id,'programs','read'),false)
    or not coalesce(portal_private.access_can(p_project_id,'learners','read'),false)
    or not coalesce(portal_private.access_can(p_project_id,'enrollments','read'),false) then
    raise exception using errcode='42501', message='Attendance read permission required';
  end if;
  snapshot := portal_private.ops_read(p_project_id,p_actor_id);
  if not exists (
    select 1 from public.portal_attendance_sessions
    where project_id=p_project_id and session_date=today and confirmed
  ) then return null;
  end if;
  select count(distinct e->'data'->>'learnerId') into total
  from public.portal_attendance_sessions s
  cross join lateral jsonb_each_text(s.marks) mark
  join jsonb_array_elements(snapshot->'enrollments') e
    on e->>'id'=mark.key and e->'data'->>'programId'=s.program_id::text
  where s.project_id=p_project_id and s.session_date=today and s.confirmed and mark.value='present';
  return total;
end;
$$;
revoke all on function public.portal_attendance_today_count(uuid,uuid) from public,anon;
grant execute on function public.portal_attendance_today_count(uuid,uuid) to authenticated;
