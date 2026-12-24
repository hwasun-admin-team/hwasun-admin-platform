begin;

-- Keep the existing non-login, RLS-constrained workflow executor. Preserve
-- membership options for environments where this role has already been set up.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('calendar_reuse.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('calendar_reuse.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Limit the new behavior to the explicit selection contract on reuse. Keep
-- the current project lock, source/destination permission and revision checks,
-- idempotent receipt (which hashes the whole plan) and canonical file links.
do $selective$
declare
  body text := replace(pg_get_functiondef(
    'portal_private.staff_calendar_reuse(uuid,uuid,uuid,uuid,integer,uuid,integer,jsonb)'::regprocedure
  ), E'\r\n', E'\n');
  edit record;
begin
  for edit in select * from (values
    ($old$  steps jsonb:=p_plan->'steps';$old$,
     $new$  steps jsonb:=p_plan->'steps';
  selection jsonb:=p_plan->'selection';
  omitted jsonb:=selection->'omittedSteps';
  materials jsonb:=selection->'materials';
  matched integer:=0;
  missing jsonb;
  source_links jsonb;$new$),
    ($old$portal_private.ops_keys(p_plan,array[$old$,
     $new$portal_private.ops_keys(p_plan-'selection',array[$new$),
    ($old$  if exists(select from unnest(case chosen$old$,
     $new$  -- The original command still requires every default stage. A selection
  -- can omit only explicitly listed baseline keys. The normal step validator
  -- above continues to reject empty outlines and completed DOTs.
  if selection is not null then
    if jsonb_typeof(selection) is distinct from 'object'
      or portal_private.ops_keys(selection,array['omittedSteps','materials']) is not true
      or jsonb_typeof(omitted) is distinct from 'array'
      or jsonb_typeof(materials) is distinct from 'array' then
      raise exception using errcode='22023',message='staff_workflow_invalid_steps';
    end if;
    if jsonb_array_length(omitted)>4 or exists(
      select from jsonb_array_elements(steps) s where omitted ? (s->>'key')
    ) then
      raise exception using errcode='22023',message='staff_workflow_baseline_required';
    end if;
    -- Compare keys, never titles. Only authorized calendar links can become
    -- independent DOTs. A custom stage can carry any subset of its own DOTs.
    source_links:=public.portal_staff_workflow_flow_v1(p_project,p_actor,p_source,null)->'links';
    if exists(
      select from jsonb_array_elements(steps) s
        left join portal_private.staff_workflow_steps src
          on (src.project_id,src.case_id,src.step_key)=(p_project,p_source,s->>'key')
        where src.case_id is null or exists(
          select from jsonb_array_elements(s->'subtasks') d where
            not exists(select from jsonb_array_elements(src.timeline->'subtasks') original
              where original->>'key'=d->>'key')
            and not exists(select from jsonb_array_elements(source_links) l
              where l->>'wholeCase'='false' and l->>'caseId'=p_source::text
                and l->>'stepKey'=src.step_key and 'linked_'||(l->>'id')=d->>'key')
        )
    ) then
      raise exception using errcode='22023',message='staff_workflow_invalid_steps';
    end if;
  else
    omitted:='[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(required.step_key),'[]'::jsonb) into missing
    from unnest(case chosen$new$),
    ($old$where not exists(select from jsonb_array_elements(steps) s
        where s->>'key'=required.step_key and s->>'requirement'='required')) then$old$,
     $new$where not exists(select from jsonb_array_elements(steps) s
        where s->>'key'=required.step_key and s->>'requirement'='required');
  -- Exact set equality, also rejecting duplicate or unknown omission keys.
  if not (omitted @> missing) or jsonb_array_length(omitted)<>jsonb_array_length(missing) then$new$),
    ($old$from jsonb_array_elements(public.portal_staff_workflow_flow_v1(p_project,p_actor,p_source,null)->'links') l$old$,
     $new$from jsonb_array_elements(coalesce(source_links,
            public.portal_staff_workflow_flow_v1(p_project,p_actor,p_source,null)->'links')) l$new$),
    ($old$  loop
    if placement.dot_key is not null then$old$,
     $new$        -- Intersect with the server's authorized placement list. A request
        -- cannot expand file visibility or relocate a file to a different DOT.
        and (selection is null or jsonb_build_object(
          'stepKey',a.step_key,'dotKey',a.dot_key,'sourceCaseId',a.source_id,'fileId',a.file_id
        ) in (select value from jsonb_array_elements(materials)))
  loop
    matched:=matched+1;
    if placement.dot_key is not null then$new$),
    ($old$  if jsonb_array_length(refs)>0 then$old$,
     $new$  -- The candidates are distinct. A removed, mismatched, duplicated or
  -- newly inaccessible selection must not produce a partially saved outline.
  if selection is not null and matched<>jsonb_array_length(materials) then
    raise exception using errcode='22023',message='staff_duty_reference_selection_changed';
  end if;
  if jsonb_array_length(refs)>0 then$new$)
  ) anchors(needle,replacement) loop
    if cardinality(string_to_array(body,edit.needle))<>2 then
      raise exception 'Unexpected staff_calendar_reuse definition';
    end if;
    body:=replace(body,edit.needle,edit.replacement);
  end loop;
  execute body;
end;
$selective$;

reset role;
do $leave$
begin
  if current_setting('calendar_reuse.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('calendar_reuse.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('calendar_reuse.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;
