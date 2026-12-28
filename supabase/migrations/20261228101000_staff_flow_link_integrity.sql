begin;

-- Recompile only the private reader and writer, retaining their owners, ACLs,
-- visibility predicates, fixed search path and row-security settings.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('flow_link_integrity.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('flow_link_integrity.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Authorization, project locks and the original request receipt are checked
-- before the existing-link branch. A fresh create may never edit its files.
-- Keep old no-op lookups (neither sourceRevision nor fileIds) idempotent.
do $writer$
declare
  writer regprocedure := 'portal_private.staff_workflow_flow_command(uuid,uuid,uuid,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(writer);
  anchor text := 'if ids is not null and link.file_ids is distinct from ids then';
begin
  if (select proowner from pg_proc where oid=writer) <> current_user::regrole
    or cardinality(string_to_array(definition,anchor)) is distinct from 2 then
    raise exception 'unexpected workflow link writer';
  end if;
  execute replace(definition,anchor,$guard$if (cmd ? 'fileIds' or cmd ? 'sourceRevision')
        and not (cmd ? 'linkId' and cmd ? 'expectedLinkRevision') then
        raise exception using errcode='40001',message='staff_workflow_revision_conflict';
      end if;
      if ids is not null and link.file_ids is distinct from ids then$guard$);
end;
$writer$;

-- Match the map's schedule precedence and Seoul calendar day. Explicit
-- occurrence checks keep the event time even when entered on a later day.
-- An unrelated series completion contributes neither timestamp nor actor.
do $reader$
declare
  reader regprocedure := 'portal_private.staff_workflow_flow(uuid,uuid,uuid,uuid)'::regprocedure;
  definition text := pg_get_functiondef(reader);
  part record;
begin
  if (select proowner from pg_proc where oid=reader) <> current_user::regrole then
    raise exception 'unexpected workflow link reader owner';
  end if;
  for part in select * from (values
    ($a$end as checked_at$a$,
     $b$end as checked_at,
        case when not l.whole_case and l.occurrence_on is not null
          and (case when source.structure->'checklist'->l.child_index ? 'schedule'
            then source.structure->'checklist'->l.child_index->'schedule'
            else source.calendar end)->'recurring' = 'true'::jsonb then
          ((case when l.child_index is null then source.completed_at
            else (select (e->>'completedAt')::timestamptz
              from jsonb_array_elements(source.completed_subtasks) e
              where (e->>'index')::integer=l.child_index)
          end) at time zone 'Asia/Seoul')::date is distinct from l.occurrence_on
        else false end as hide_series$b$),
    ($a$'completedAt',case when visit.checked_at is not null then visit.checked_at$a$,
     $b$'completedAt',case when visit.checked_at is not null then visit.checked_at
        when visit.hide_series then null$b$),
    ($a$'completedByName',case when visit.checked_at is not null then null$a$,
     $b$'completedByName',case when visit.checked_at is not null or visit.hide_series then null$b$)
  ) edits(anchor,replacement) loop
    if cardinality(string_to_array(definition,part.anchor)) is distinct from 2 then
      raise exception 'unexpected workflow link reader';
    end if;
    definition:=replace(definition,part.anchor,part.replacement);
  end loop;
  execute definition;
end;
$reader$;

reset role;
do $leave$
begin
  if current_setting('flow_link_integrity.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('flow_link_integrity.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('flow_link_integrity.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;
