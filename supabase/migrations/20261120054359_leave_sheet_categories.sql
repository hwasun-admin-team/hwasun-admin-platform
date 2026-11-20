-- Local preparation: selected sheet categories and row-level accounting.
-- Existing permissions, operation receipts, locks and approval routing remain
-- in the existing command. Only explicitly categorized annual rows are charged.
begin;
select set_config('leave_sheet.migration_role',current_user,true);
grant portal_leave_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_leave_executor;
set local role portal_leave_executor;

create function portal_private.leave_row_is_annual(p_form jsonb,p_row jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
 select coalesce(p_row->>'category',p_form->>'kind') in ('annual','half','quarter','hourly')
$$;
create function portal_private.leave_annual_units(p_form jsonb,p_rows jsonb) returns numeric
language sql immutable security invoker set search_path='' as $$
 select coalesce(sum((d->>'units')::numeric),0) from jsonb_array_elements(p_rows) d
 where portal_private.leave_row_is_annual(p_form,d)
$$;
revoke all on function portal_private.leave_row_is_annual(jsonb,jsonb),portal_private.leave_annual_units(jsonb,jsonb)
 from public,anon,authenticated,service_role;

create or replace function portal_private.leave_validate_sheet_range(p_form jsonb,p_rows jsonb) returns void
language plpgsql immutable security invoker set search_path='' as $$
declare
 r jsonb:=p_form->'sheetRange'; k text:=r->>'category'; selected jsonb:=r->'categories';
 first_day date; last_day date;
begin
 if not (p_form ? 'sheetRange') then
  if exists(select 1 from jsonb_array_elements(p_rows) d where d ? 'category') then
   raise exception using errcode='22023',message='categorized rows require selected sheet categories';
  end if;
  return;
 end if;
 if jsonb_typeof(r) is distinct from 'object'
    or not portal_private.leave_fields(r-'categories',array['start','end','category'])
    or k is null or k not in ('annual','half','quarter','hourly','sick','family','other')
    or p_form->>'kind' is distinct from (case when k in ('half','quarter','hourly') then 'annual' else k end)
    or jsonb_typeof(r->'start') is distinct from 'string' or jsonb_typeof(r->'end') is distinct from 'string' then
  raise exception using errcode='22023',message='invalid leave sheet range or category';
 end if;
 if r ? 'categories' then
  if jsonb_typeof(selected) is distinct from 'array' then
   raise exception using errcode='22023',message='selected categories must be an array';
  end if;
  if jsonb_array_length(selected) not between 2 and 7
     or not (selected ? k)
     or (select count(distinct value) from jsonb_array_elements(selected))<>jsonb_array_length(selected)
     or exists(select 1 from jsonb_array_elements(selected) c where jsonb_typeof(c)<>'string'
        or c#>>'{}' not in ('annual','half','quarter','hourly','sick','family','other'))
     or (selected ?| array['annual','half','quarter','hourly']) and p_form->>'kind'<>'annual'
     or exists(select 1 from jsonb_array_elements(p_rows) d where jsonb_typeof(d->'category') is distinct from 'string' or not (selected ? (d->>'category'))) then
   raise exception using errcode='22023',message='invalid selected or row category';
  end if;
 elsif exists(select 1 from jsonb_array_elements(p_rows) d where d ? 'category') then
  raise exception using errcode='22023',message='row categories require multiple selected categories';
 end if;
 first_day:=portal_private.leave_date(r->>'start'); last_day:=portal_private.leave_date(r->>'end');
 if last_day<first_day or last_day-first_day>=366
    or exists(select 1 from jsonb_array_elements(p_rows) d where (d->>'date')::date not between first_day and last_day) then
  raise exception using errcode='22023',message='sheet range must cover every row';
 end if;
end;
$$;

do $patch$
declare original text; patched text; anchor text;
begin
 original:=pg_get_functiondef('portal_private.leave_validate_hour_rows(jsonb)'::regprocedure);
 anchor:='portal_private.leave_fields(entry,array[''date'',''units'',''startTime'',''endTime''])';
 patched:=replace(original,anchor,'portal_private.leave_fields(entry-''category'',array[''date'',''units'',''startTime'',''endTime''])');
 if patched=original then raise exception 'hour-row validator anchor missing'; end if;
 execute patched;

 original:=pg_get_functiondef('portal_private.leave_command_v2(uuid,uuid,uuid,jsonb)'::regprocedure);
 patched:=replace(original,'sum(x.units)','sum(portal_private.leave_annual_units(x.form,x.allocations))');
 if patched=original then raise exception 'annual balance anchor missing'; end if;
 original:=patched;
 patched:=replace(original,'opening_units+used_units+r.units>g.total_units',
                          'opening_units+used_units+portal_private.leave_annual_units(r.form,r.allocations)>g.total_units');
 if patched=original then raise exception 'approval balance anchor missing'; end if;
 original:=patched;
 patched:=replace(original,'where (d->>''date'')::date not between g.period_start and g.period_end',
                          'where portal_private.leave_row_is_annual(r.form,d) and (d->>''date'')::date not between g.period_start and g.period_end');
 if patched=original then raise exception 'grant date anchor missing'; end if;
 original:=patched;
 patched:=replace(original,'from jsonb_array_elements(r.allocations) d)<(statement_timestamp()',
                          'from jsonb_array_elements(r.allocations) d where portal_private.leave_row_is_annual(r.form,d))<(statement_timestamp()');
 if patched=original then raise exception 'annual notice anchor missing'; end if;
 execute patched;
end;
$patch$;

do $$begin execute format('set local role %I',current_setting('leave_sheet.migration_role')); end;$$;
do $projection$
declare original text; patched text;
begin
 if to_regprocedure('portal_private.leave_capture_sheet_totals()') is null then return; end if;
 original:=pg_get_functiondef('portal_private.leave_capture_sheet_totals()'::regprocedure);
 patched:=replace(original,'and r.form->>''kind''=''annual'' and r.status',
                            'and portal_private.leave_row_is_annual(r.form,a) and r.status');
 if patched=original then raise exception 'existing sheet charges anchor missing'; end if;
 original:=patched;
 patched:=replace(original,'where new.form->>''kind''=''annual''',
                            'where portal_private.leave_row_is_annual(new.form,a)');
 if patched=original then raise exception 'current sheet charges anchor missing'; end if;
 original:=patched;
 patched:=replace(original,'and g.period_start<=first_day and g.period_end>=last_day',
  'and (case when new.form->>''kind''=''annual'' then not exists(select 1 from jsonb_array_elements(new.allocations) d where portal_private.leave_row_is_annual(new.form,d) and (d->>''date'')::date not between g.period_start and g.period_end) else g.period_start<=first_day and g.period_end>=last_day end)');
 if patched=original then raise exception 'sheet grant coverage anchor missing'; end if;
 execute patched;
end;
$projection$;
set local role portal_leave_executor;

-- New clients never submit metadata to an older server that cannot account for it.
-- Invoker wrapper delegates to the same existing checked, scoped command.
create function public.portal_leave_command_v4(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
 return public.portal_leave_command_v3(p_project_id,p_expected_actor_id,p_request_id,p_command);
end;
$$;
revoke all on function public.portal_leave_command_v4(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_leave_command_v4(uuid,uuid,uuid,jsonb) to authenticated;

do $$begin execute format('set local role %I',current_setting('leave_sheet.migration_role')); end;$$;
revoke create on schema public,portal_private from portal_leave_executor;
grant portal_leave_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
