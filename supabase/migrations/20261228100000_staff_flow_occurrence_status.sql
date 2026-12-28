begin;

-- Recompile only the existing private reader, retaining its owner, ACL,
-- visibility predicates, fixed search path and row-security settings.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('flow_occurrence.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('flow_occurrence.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- The calendar stores the original event timestamptz as JSON. Keep that
-- value verbatim, even if the visit was checked after the scheduled date.
-- A per-day check has no recorded name in this projection. Do not borrow
-- the actor of a later whole-series completion.
do $patch$
declare
  reader regprocedure := 'portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)'::regprocedure;
  definition text := pg_get_functiondef(reader);
  part record;
begin
  if (select proowner from pg_proc where oid=reader) <> current_user::regrole then
    raise exception 'unexpected staff workflow flow owner';
  end if;
  for part in select * from (values
    ($a$join portal_private.staff_duty_tasks source on (source.project_id,source.id)=(l.project_id,l.duty_id)$a$,
     $b$join portal_private.staff_duty_tasks source on (source.project_id,source.id)=(l.project_id,l.duty_id)
      cross join lateral (
        select case when not l.whole_case and l.occurrence_on is not null
          and portal_private.staff_check_day_eligible(source) then
          case when l.child_index is null
            then source.completed_occurrences -> to_char(l.occurrence_on,'YYYY-MM-DD')
            else source.occurrence_checks -> to_char(l.occurrence_on,'YYYY-MM-DD') -> (l.child_index::text)
          end
        end as checked_at
      ) visit$b$),
    ($a$'completedAt',case when l.child_index is null then to_jsonb(source.completed_at)$a$,
     $b$'completedAt',case when visit.checked_at is not null then visit.checked_at
        when l.child_index is null then to_jsonb(source.completed_at)$b$),
    ($a$'completedByName',case when l.child_index is null then source.completed_by_name$a$,
     $b$'completedByName',case when visit.checked_at is not null then null
        when l.child_index is null then source.completed_by_name$b$)
  ) edits(anchor,replacement) loop
    if array_length(string_to_array(definition,part.anchor),1) is distinct from 2 then
      raise exception 'unexpected staff workflow flow definition';
    end if;
    definition:=replace(definition,part.anchor,part.replacement);
  end loop;
  execute definition;
end;
$patch$;

reset role;
do $leave$
begin
  if current_setting('flow_occurrence.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('flow_occurrence.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('flow_occurrence.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;
