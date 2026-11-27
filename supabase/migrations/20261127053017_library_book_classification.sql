begin;

-- A shelf class is independent of the permanent serial and copy QR.
alter table portal_private.library_books add column classification_code smallint
  check (classification_code::text ~ '^[1-3][0-2][01]$');
grant update (classification_code) on portal_private.library_books to portal_foundation_executor;

create or replace view portal_private.library_catalog with (security_invoker = true) as
  select b.project_id, b.id, b.serial, b.title, b.author, b.publisher, b.note, b.barcode,
         b.verified_at is not null as verified, l.id is not null as loaned, b.revision,
         meta.missing as "needsInfo", meta.missing and origin.added as quick, origin.added as "manuallyAdded",
         b.classification_code as "classificationCode"
    from portal_private.library_books b
    cross join lateral (values (b.author ~ '^[[:space:]]*$' or b.publisher ~ '^[[:space:]]*$')) meta(missing)
    cross join lateral (select exists (
      select from portal_private.library_requests r
       where r.project_id = b.project_id and r.book_id = b.id and r.operation = 'create'
    ) as added) origin
    left join portal_private.library_loans l on l.project_id = b.project_id and l.book_id = b.id and l.returned_at is null
   where b.deleted_at is null;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Extend the existing versioned and audited edit transaction. Old clients
-- omit this key and leave the class intact. Explicit null clears it.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.library_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  key_anchor constant text := '  if not portal_private.ops_keys(cmd,required_keys)';
  field_anchor constant text := $old$publisher = btrim(cmd->>'publisher'), note = btrim(cmd->>'note'), revision = revision+1$old$;
begin
  if cardinality(string_to_array(definition,key_anchor))<>2 or cardinality(string_to_array(definition,field_anchor))<>2 then
    raise exception 'unrecognized library edit implementation';
  end if;
  definition:=replace(definition,key_anchor,$policy$  if operation = 'edit' and cmd ? 'classificationCode' then
    required_keys := array_append(required_keys,'classificationCode');
    if cmd->'classificationCode' <> 'null'::jsonb and
       (jsonb_typeof(cmd->'classificationCode') <> 'number' or cmd->>'classificationCode' !~ '^[1-3][0-2][01]$') then
      raise exception using errcode='22023', message='library_invalid_classification';
    end if;
  end if;
$policy$||key_anchor);
  definition:=replace(definition,field_anchor,$new$publisher = btrim(cmd->>'publisher'), note = btrim(cmd->>'note'),
          classification_code = case when cmd ? 'classificationCode' then (cmd->>'classificationCode')::smallint else copy.classification_code end,
          revision = revision+1$new$);
  execute definition;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
