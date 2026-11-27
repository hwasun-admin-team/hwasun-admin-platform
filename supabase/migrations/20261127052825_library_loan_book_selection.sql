begin;

-- Existing loans have no recorded book selection method.
alter table portal_private.library_loans add column book_selection text
  check (book_selection in ('qr','ledger'));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Preserve the project, actor, recipient, copy revision and replay checks in
-- the active circulation functions. Only extend the optional loan input and
-- returned history so clients from before this migration still work.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$  if operation in ('create','verify') and cmd ? 'allowShared' then$before$,
      $after$  if operation = 'loan' and cmd ? 'bookSelection' then
    required_keys := array_append(required_keys,'bookSelection');
    if not coalesce(cmd->>'bookSelection' in ('qr','ledger'),false) then
      raise exception using errcode = '22023', message = 'library_invalid_book_selection';
    end if;
  end if;
  if operation in ('create','verify') and cmd ? 'allowShared' then$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$insert into portal_private.library_loans(project_id,book_id,borrower_id) values (project,copy.id,recipient);$before$,
      $after$insert into portal_private.library_loans(project_id,book_id,borrower_id,book_selection)
        values (project,copy.id,recipient,cmd->>'bookSelection');$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $before$'loanedAt',h.loaned_at,'returnedAt',h.returned_at)$before$,
      $after$'loanedAt',h.loaned_at,'returnedAt',h.returned_at,'bookSelection',h.book_selection)$after$)
  ) patches(signature,anchor,replacement)
  loop
    definition := pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(definition,change.anchor)) <> 2 then
      raise exception 'Unexpected library circulation definition for %',change.signature;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
