begin;
create table portal_private.institution_calendar_events (
 project_id uuid not null references public.portal_projects(id), id uuid not null,
 title text not null check(length(trim(title)) between 1 and 160),
 kind text not null check(kind in ('classStart','classEnd','mealStart','mealEnd','event','monitoring','satisfaction','holiday','vacation','committee','meeting','other')),
 starts_on date not null, ends_on date not null, revision integer not null default 1,
 deleted_at timestamptz, updated_by uuid not null, updated_at timestamptz not null default now(),
 primary key(project_id,id), check(ends_on>=starts_on and ends_on-starts_on<=366)
);
alter table portal_private.institution_calendar_events enable row level security;
revoke all on portal_private.institution_calendar_events from public,anon,authenticated,service_role;

-- Deliberate minimal staff-wide projection. Never return the HR document,
-- reasons, contacts, destination, attachments, approval comments or balances.
create function public.portal_institution_calendar_read_v1(p_project_id uuid,p_expected_actor_id uuid,p_from date,p_to date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; entries jsonb;
begin
 select * into strict actor from portal_private.staff_duty_actor(p_project_id,p_expected_actor_id,false);
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>370 then raise exception using errcode='22023',message='calendar_invalid_period'; end if;
 with projected as (
  select e.id::text id,e.title,e.kind,e.starts_on::text start,e.ends_on::text "end",e.revision,'academic'::text source
   from portal_private.institution_calendar_events e where e.project_id=p_project_id and e.deleted_at is null and e.starts_on<=p_to and e.ends_on>=p_from
  union all
  select 'leave:'||r.id||':'||(a.value->>'date'), (r.applicant->>'displayName')||' · '||case coalesce(a.value->>'category',r.form->>'kind') when 'annual' then '연차' when 'half' then '반차' when 'quarter' then '반반차' when 'hourly' then '시차' else '휴가' end,
   'leave',a.value->>'date',a.value->>'date',r.revision,'service'
   from public.portal_leave_requests r cross join lateral jsonb_array_elements(r.allocations) a
   where r.project_id=p_project_id and r.status in ('approved','used','cancelRequested') and a.value->>'date' between p_from::text and p_to::text
  union all
  select 'hr-leave:'||l.id,(l.data->'profile'->>'name')||' · 휴가','leave',left(l.data->>'start',10),left(l.data->>'end',10),l.revision,'service'
   from public.portal_hr_leaves l where l.project_id=p_project_id and l.status='approved'
    and left(l.data->>'start',10)<=p_to::text and left(l.data->>'end',10)>=p_from::text
  union all
  select 'trip:'||t.id,coalesce((select string_agg(p.value->>'name',', ' order by p.value->>'name') from jsonb_array_elements(t.data->'people') p),'직원')||' · 출장',
   'trip',left(t.data->>'start',10),left(t.data->>'end',10),1,'service'
   from public.portal_hr_trips t where t.project_id=p_project_id and left(t.data->>'start',10)<=p_to::text and left(t.data->>'end',10)>=p_from::text
 ) select coalesce(jsonb_agg(to_jsonb(p) order by p.start,p.title,p.id),'[]') into entries from projected p;
 return jsonb_build_object('projectId',p_project_id,'actorId',p_expected_actor_id,'canManage',actor.can_manage,'events',entries);
end;
$$;
create function public.portal_institution_calendar_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_id uuid,p_expected_revision integer,p_event jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; result portal_private.institution_calendar_events;
begin
 select * into strict actor from portal_private.staff_duty_actor(p_project_id,p_expected_actor_id,true);
 if not actor.can_manage then raise exception using errcode='42501',message='calendar_manager_required'; end if;
 if p_id is null or p_expected_revision is null or p_expected_revision<0 or jsonb_typeof(p_event)<>'object' or p_event is null
  or (select count(*) from jsonb_object_keys(p_event))<>4 or not p_event ?& array['title','kind','start','end']
  or jsonb_typeof(p_event->'title')<>'string' or jsonb_typeof(p_event->'kind')<>'string'
  or not (p_event->>'start' ~ '^\d{4}-\d\d-\d\d$') or not (p_event->>'end' ~ '^\d{4}-\d\d-\d\d$') then
  raise exception using errcode='22023',message='calendar_invalid_event'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text||p_id::text,0));
 if p_expected_revision=0 then
  insert into portal_private.institution_calendar_events(project_id,id,title,kind,starts_on,ends_on,updated_by)
   values(p_project_id,p_id,p_event->>'title',p_event->>'kind',(p_event->>'start')::date,(p_event->>'end')::date,p_expected_actor_id)
   on conflict do nothing returning * into result;
 else
  update portal_private.institution_calendar_events set title=p_event->>'title',kind=p_event->>'kind',starts_on=(p_event->>'start')::date,ends_on=(p_event->>'end')::date,
   revision=revision+1,updated_by=p_expected_actor_id,updated_at=now()
   where project_id=p_project_id and id=p_id and revision=p_expected_revision and deleted_at is null returning * into result;
 end if;
 if result.id is null then raise exception using errcode='40001',message='calendar_revision_conflict'; end if;
 return jsonb_build_object('id',result.id,'revision',result.revision);
end;
$$;
revoke all on function public.portal_institution_calendar_read_v1(uuid,uuid,date,date),public.portal_institution_calendar_save_v1(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_institution_calendar_read_v1(uuid,uuid,date,date),public.portal_institution_calendar_save_v1(uuid,uuid,uuid,integer,jsonb) to authenticated;
commit;
