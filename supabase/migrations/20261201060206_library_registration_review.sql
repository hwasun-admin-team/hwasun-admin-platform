begin;

alter table portal_private.library_books
  add column quick_mark_dismissed boolean not null default false;
grant update (quick_mark_dismissed) on portal_private.library_books to portal_foundation_executor;

-- Classification and dismissal affect the badge only. The catalog still reports
-- missing metadata and the original registration source independently.
do $view$
declare
  definition text := pg_get_viewdef('portal_private.library_catalog'::regclass, true);
  anchor constant text := 'meta.missing AND origin.added AS quick';
begin
  if cardinality(string_to_array(definition, anchor)) <> 2 then
    raise exception 'Unexpected library quick badge expression';
  end if;
  execute 'create or replace view portal_private.library_catalog with (security_invoker = true) as '
    || replace(definition, anchor,
      'meta.missing AND origin.added AND b.classification_code IS NULL AND NOT b.quick_mark_dismissed AS quick');
end;
$view$;

alter table portal_private.library_requests drop constraint library_requests_operation_check;
alter table portal_private.library_requests add constraint library_requests_operation_check
  check (operation in ('create','verify','verify_manually','unverify','edit','loan','return','delete',
    'condition','correct_loan','correct_return','recheck','renew'));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Both operations share the existing actor checks, request receipt, lock and
-- revision check. A manual observation never supplies a placeholder barcode.
do $command$
declare
  definition text := pg_get_functiondef('portal_private.library_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  patch record;
begin
  for patch in select * from (values
    ('    when ''unverify'' then required_keys := array[''op'',''id'',''revision''];',
     '    when ''unverify'', ''verify_manually'' then required_keys := array[''op'',''id'',''revision''];'),
    ($before$  if not portal_private.ops_keys(cmd,required_keys)$before$,
     $after$  if operation = 'edit' and cmd ? 'dismissQuick' then
    if cmd->'dismissQuick' is distinct from 'true'::jsonb then
      raise exception using errcode='22023', message='library_invalid_command';
    end if;
    required_keys := array_append(required_keys,'dismissQuick');
  end if;
  if not portal_private.ops_keys(cmd,required_keys)$after$),
    ($before$          classification_code = case when cmd ? 'classificationCode'$before$,
     $after$          quick_mark_dismissed = copy.quick_mark_dismissed or copy.classification_code is not null
            or cmd->>'classificationCode' is not null or cmd ? 'dismissQuick',
          classification_code = case when cmd ? 'classificationCode'$after$),
    ($before$    when 'unverify' then$before$,
     $after$    when 'verify_manually' then
      if copy.verified_at is not null then
        raise exception using errcode='23514', message='library_book_already_verified';
      end if;
      update portal_private.library_books
         set verified_at = clock_timestamp(), revision = revision + 1
       where project_id = project and id = copy.id;
    when 'unverify' then$after$)
  ) changes(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,patch.anchor)) <> 2 then
      raise exception 'Unexpected library registration command near %', left(patch.anchor, 70);
    end if;
    definition := replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end;
$command$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
