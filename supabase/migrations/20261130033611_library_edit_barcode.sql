begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- A re-scan uses the existing edit transaction, revision check and request replay.
-- It keeps the copy's verification stamp and its existing circulation history.
do $migration$
declare
  change record;
  definition text := pg_get_functiondef('portal_private.library_command(uuid,uuid,uuid,jsonb)'::regprocedure);
begin
  for change in select * from (values
    ($before$  if operation in ('create','verify') and cmd ? 'allowShared' then$before$,
      $after$  if operation = 'edit' and cmd ? 'barcode' then
    if portal_private.ops_text(cmd->'barcode',160,true) is not true
      or cmd->>'barcode' ~ '[[:cntrl:]]|^[[:space:]]*$'
      or btrim(cmd->>'barcode') ~* '^(hwasun:|hwi1-)' then
      raise exception using errcode='22023', message='library_invalid_barcode';
    end if;
    required_keys := array_append(required_keys,'barcode');
  end if;
  if (operation in ('create','verify') or (operation = 'edit' and cmd ? 'barcode')) and cmd ? 'allowShared' then$after$),
    ($before$  if operation in ('create','verify') then
    code := btrim(cmd->>'barcode');$before$,
      $after$  if operation in ('create','verify') or (operation = 'edit' and cmd ? 'barcode') then
    code := btrim(cmd->>'barcode');$after$),
    ($before$    if not coalesce((cmd->>'allowShared')::boolean,false) and exists (
      select from portal_private.library_books b where b.project_id = project and b.barcode = code and b.deleted_at is null
    ) then raise exception using errcode = '23514', message = 'library_shared_barcode'; end if;$before$,
      $after$    if operation = 'edit' and code is distinct from copy.barcode then
      if copy.verified_at is null then
        raise exception using errcode='23514', message='library_book_unverified';
      end if;
      if exists (select from portal_private.library_loans l
          where l.project_id=project and l.book_id=copy.id and l.returned_at is null) then
        raise exception using errcode='23514', message='library_book_on_loan';
      end if;
    end if;
    if (operation <> 'edit' or code is distinct from copy.barcode)
      and not coalesce((cmd->>'allowShared')::boolean,false) and exists (
      select from portal_private.library_books b
        where b.project_id=project and b.barcode=code and b.deleted_at is null
          and (operation <> 'edit' or b.id <> copy.id)
    ) then raise exception using errcode='23514', message='library_shared_barcode'; end if;$after$),
    ($before$          isbn=case when cmd ? 'isbn' then cmd->>'isbn' else copy.isbn end,$before$,
      $after$          isbn=case when cmd ? 'isbn' then cmd->>'isbn' else copy.isbn end,
          barcode=coalesce(code,copy.barcode),$after$)
  ) as replacements(anchor,replacement)
  loop
    if length(definition)-length(replace(definition,change.anchor,'')) <> length(change.anchor) then
      raise exception 'Known library barcode migration anchor did not match';
    end if;
    definition := replace(definition,change.anchor,change.replacement);
  end loop;
  execute definition;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
