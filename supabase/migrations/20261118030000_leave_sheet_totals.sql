-- Capture only the figures printed on a submitted application. Other staff
-- applications remain private even when a nominated approver prints this one.
begin;
select set_config('leave_sheet.migration_role',current_user,true);
grant portal_leave_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_leave_executor;
alter table public.portal_leave_requests add column sheet_projection jsonb;

create function portal_private.leave_capture_sheet_totals() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
declare
 first_day date;
 last_day date;
 selected public.portal_leave_grants;
begin
 select min((a->>'date')::date), max((a->>'date')::date) into first_day,last_day
 from jsonb_array_elements(new.allocations) a;
 select g.* into selected from public.portal_leave_grants g
 where g.project_id=new.project_id and g.user_id=new.user_id
   and g.period_start<=first_day and g.period_end>=last_day
   and (new.form->>'kind'<>'annual' or g.id=(new.form->>'grantId')::uuid);

 with own_grants as (
   select g.id,g.period_start,g.period_end,g.opening_usage from public.portal_leave_grants g
   where g.project_id=new.project_id and g.user_id=new.user_id
 ), charges(grant_id,month,units) as (
   select g.id,a->>'month',(a->>'units')::numeric from own_grants g
   cross join lateral jsonb_array_elements(g.opening_usage) a
   union all
   select g.id,left(a->>'date',7),(a->>'units')::numeric from public.portal_leave_requests r
   join own_grants g on g.id=(r.form->>'grantId')::uuid
   cross join lateral jsonb_array_elements(r.allocations) a
   where r.project_id=new.project_id and r.user_id=new.user_id and r.id<>new.id
     and r.form->>'kind'='annual' and r.status in ('approved','used','cancelRequested')
     and (a->>'date')::date between g.period_start and g.period_end
   union all
   select selected.id,left(a->>'date',7),(a->>'units')::numeric from jsonb_array_elements(new.allocations) a
   where new.form->>'kind'='annual'
 ), calendar as (
   select to_char(d,'YYYY-MM') as month from generate_series(
     date_trunc('year',least(first_day,selected.period_start)::timestamp),
     date_trunc('year',greatest(last_day,selected.period_end)::timestamp)+interval '11 months',interval '1 month') d
 ), totals as (
   select calendar.month,coalesce(sum(charges.units),0) as units from calendar
   left join charges using(month) group by calendar.month
 )
 select jsonb_build_object(
   'totalUnits',selected.total_units,
   'remainingUnits',selected.total_units-coalesce((select sum(units) from charges where grant_id=selected.id),0),
   'months',jsonb_agg(jsonb_build_object('month',month,'units',units) order by month)
 ) into new.sheet_projection from totals;
 return new;
end;
$$;
revoke all on function portal_private.leave_capture_sheet_totals() from public,anon,authenticated,service_role;
create trigger leave_capture_sheet_totals before update of status on public.portal_leave_requests
 for each row when (new.status='submitted' and old.status is distinct from new.status)
 execute function portal_private.leave_capture_sheet_totals();

set local role portal_leave_executor;
create or replace function portal_private.leave_sheet_totals(p_project_id uuid,p_snapshot jsonb) returns jsonb
language sql stable security invoker set search_path='' set row_security=on as $$
 select jsonb_set(p_snapshot, '{requests}', coalesce((
   select jsonb_agg(case when r.sheet_projection is null or r.status in ('draft','rejected','cancelled') then s.value
                    else s.value || jsonb_build_object('sheetProjection',r.sheet_projection) end order by s.position)
   from jsonb_array_elements(p_snapshot->'requests') with ordinality s(value,position)
   left join public.portal_leave_requests r on r.project_id=p_project_id and r.id=(s.value->>'id')::uuid
 ),'[]'::jsonb));
$$;
revoke all on function portal_private.leave_sheet_totals(uuid,jsonb) from public,anon,authenticated,service_role;
do $$begin execute format('set local role %I',current_setting('leave_sheet.migration_role')); end;$$;
revoke create on schema portal_private from portal_leave_executor;
grant portal_leave_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
