-- Keep the selected date window and printed category alongside the charged
-- hourly rows. The original v2 read contract remains exact for older clients.
begin;
select set_config('leave_sheet.migration_role',current_user,true);
grant portal_leave_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_leave_executor;
set local role portal_leave_executor;

create function portal_private.leave_validate_sheet_range(p_form jsonb, p_rows jsonb) returns void
language plpgsql immutable security invoker set search_path='' as $$
declare
  r jsonb := p_form->'sheetRange';
  k text := r->>'category';
  first_day date;
  last_day date;
begin
  if not (p_form ? 'sheetRange') then return; end if;
  if jsonb_typeof(r) is distinct from 'object'
     or not portal_private.leave_fields(r, array['start','end','category'])
     or k is null or k not in ('annual','half','quarter','hourly','sick','family','other')
     or p_form->>'kind' is distinct from (case when k in ('half','quarter','hourly') then 'annual' else k end)
     or jsonb_typeof(r->'start') is distinct from 'string' or jsonb_typeof(r->'end') is distinct from 'string' then
    raise exception using errcode='22023', message='invalid leave sheet range or category';
  end if;
  first_day := portal_private.leave_date(r->>'start');
  last_day := portal_private.leave_date(r->>'end');
  if last_day < first_day or last_day-first_day >= 366
     or exists (select 1 from jsonb_array_elements(p_rows) d where (d->>'date')::date not between first_day and last_day) then
    raise exception using errcode='22023', message='sheet date range must include all allocated dates';
  end if;
end;
$$;
revoke all on function portal_private.leave_validate_sheet_range(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Amend just the v2 command's save-form validation, retaining the same
-- function owner, authorization, transaction, receipt and audit handling.
do $$
declare
  original text := pg_get_functiondef('portal_private.leave_command_v2(uuid,uuid,uuid,jsonb)'::regprocedure);
  patched text;
  anchor text := 'perform portal_private.leave_validate_hour_rows(p_command->''allocations'');';
begin
  patched := replace(original, 'leave_fields(p_command->''form'',array[''kind''',
                               'leave_fields((p_command->''form'') - ''sheetRange'',array[''kind''');
  if patched = original or strpos(patched, anchor) = 0 then
    raise exception 'Expected leave save validator was not found';
  end if;
  execute replace(patched, anchor, anchor || ' perform portal_private.leave_validate_sheet_range(v,p_command->''allocations'');');

  original := pg_get_functiondef('portal_private.leave_read_v2(uuid,uuid)'::regprocedure);
  anchor := 'jsonb_agg(portal_private.leave_request_json_v2(r) order by';
  patched := replace(original, anchor, 'jsonb_agg((portal_private.leave_request_json_v2(r) #- ''{form,sheetRange}'') order by');
  if original = patched then raise exception 'Expected v2 leave request projection was not found'; end if;
  execute patched;
end;
$$;

-- Enrich only records the scoped reader has already returned. Never return
-- another applicant's metadata from the project-wide registry.
create or replace function portal_private.leave_sheet_ranges(p_project_id uuid, p_snapshot jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_set(p_snapshot, '{requests}', coalesce((
    select jsonb_agg(
      case when r.form ? 'sheetRange' then jsonb_set(s.value, '{form,sheetRange}', r.form->'sheetRange')
           else s.value end order by s.position)
    from jsonb_array_elements(p_snapshot->'requests') with ordinality s(value,position)
    left join public.portal_leave_requests r on r.project_id=p_project_id and r.id=(s.value->>'id')::uuid
  ), '[]'::jsonb));
$$;
revoke all on function portal_private.leave_sheet_ranges(uuid,jsonb) from public,anon,authenticated,service_role;
do $$begin execute format('set local role %I',current_setting('leave_sheet.migration_role')); end;$$;
revoke create on schema portal_private from portal_leave_executor;
grant portal_leave_executor to current_user with inherit false,set false;
commit;
