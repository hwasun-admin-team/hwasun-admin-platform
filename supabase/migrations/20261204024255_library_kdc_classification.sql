begin;

-- Keep former shelf/format numbers intact. KDC includes leading zeros and decimals.
alter table portal_private.library_books add column kdc_classification text
  check (kdc_classification in ('기타1','기타2') or kdc_classification ~ '^[0-9]{3}([.][0-9]{1,16})?$');
grant update (kdc_classification) on portal_private.library_books to portal_foundation_executor;

do $view$
declare
  definition text := pg_get_viewdef('portal_private.library_catalog'::regclass,true);
  number_anchor constant text := 'NULLIF(s.book_number, b.serial::text) AS "bookNumber"';
  quick_anchor constant text := 'b.classification_code IS NULL AND NOT b.quick_mark_dismissed AS quick';
begin
  if cardinality(string_to_array(definition,number_anchor)) <> 2
     or cardinality(string_to_array(definition,quick_anchor)) <> 2 then
    raise exception 'Unexpected library catalog projection';
  end if;
  definition := replace(definition,number_anchor,number_anchor || ', b.kdc_classification AS "kdcClassification"');
  definition := replace(definition,quick_anchor,
    'b.classification_code IS NULL AND (b.kdc_classification ~ ''^[0-9]'') IS NOT TRUE AND NOT b.quick_mark_dismissed AS quick');
  execute 'create or replace view portal_private.library_catalog with (security_invoker = true) as ' || definition;
end;
$view$;

grant portal_foundation_executor,portal_library_reference_reader to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor,portal_library_reference_reader;
set local role portal_foundation_executor;

-- The stored code is part of the existing locked, versioned and replayable command.
-- Omitting it keeps existing clients' behavior. A copy carries the same subject.
do $command$
declare
  definition text := pg_get_functiondef('portal_private.library_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  patch record;
begin
  for patch in select * from (values
    ($old$  if not portal_private.ops_keys(cmd,required_keys)$old$,
     $new$  if operation in ('create','edit') and cmd ? 'kdcClassification' then
    required_keys := array_append(required_keys,'kdcClassification');
    if cmd->'kdcClassification' <> 'null'::jsonb and (
       jsonb_typeof(cmd->'kdcClassification') is distinct from 'string' or (
         cmd->>'kdcClassification' not in ('기타1','기타2')
         and cmd->>'kdcClassification' !~ '^[0-9]{3}([.][0-9]{1,16})?$'
       )
    ) then
      raise exception using errcode='22023', message='library_invalid_classification';
    end if;
  end if;
  if not portal_private.ops_keys(cmd,required_keys)$new$),
    ('library_books(id,project_id,serial,title,barcode,verified_at,storage_location,isbn,author,publisher)',
     'library_books(id,project_id,serial,title,barcode,verified_at,storage_location,isbn,author,publisher,kdc_classification)'),
    ($old$coalesce(btrim(cmd->>'publisher'),''))$old$,
     $new$coalesce(btrim(cmd->>'publisher'),''),cmd->>'kdcClassification')$new$),
    ('library_books(id,project_id,serial,title,author,publisher,classification_code,isbn,copy_base_serial,copy_index)',
     'library_books(id,project_id,serial,title,author,publisher,classification_code,isbn,copy_base_serial,copy_index,kdc_classification)'),
    ('base_serial,first_copy_index+copy_offset)',
     'base_serial,first_copy_index+copy_offset,copy.kdc_classification)'),
    ($old$or cmd->>'classificationCode' is not null or cmd ? 'dismissQuick',$old$,
     $new$or cmd->>'classificationCode' is not null or cmd ? 'dismissQuick'
            or (copy.kdc_classification ~ '^[0-9]') is true
            or (cmd->>'kdcClassification' ~ '^[0-9]') is true,
          kdc_classification = case when cmd ? 'kdcClassification' then cmd->>'kdcClassification' else copy.kdc_classification end,$new$)
  ) patches(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,patch.anchor)) <> 2 then
      raise exception 'Unexpected library command near %', left(patch.anchor,80);
    end if;
    definition := replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end;
$command$;

do $search$
declare
  signature text;
  definition text;
  anchor constant text := $old$term = '' or coalesce(c."bookNumber",c.serial::text) = term$old$;
begin
  foreach signature in array array['portal_private.library_catalog_page(uuid,uuid,jsonb)',
                                   'portal_private.library_read(uuid,uuid,jsonb)']
  loop
    definition := pg_get_functiondef(signature::regprocedure);
    if cardinality(string_to_array(definition,anchor)) <> 2 then
      raise exception 'Unexpected library search: %',signature;
    end if;
    execute replace(definition,anchor,anchor || ' or c."kdcClassification" = term');
  end loop;
end;
$search$;

-- The reference reader may access only the fixed projection for its granted
-- source institution. Preserve the prior helper and today's privacy boundary.
create function portal_private.library_reference_classified_books(sandbox uuid, expected_actor uuid, book_id uuid)
returns table (id uuid, serial integer, title text, author text, publisher text, note text, barcode text,
               verified boolean, loaned boolean, revision integer, quick boolean, "needsInfo" boolean,
               "manuallyAdded" boolean, "bookNumber" text, "kdcClassification" text)
language plpgsql stable security definer set search_path='' set row_security=on as $books$
declare
  source_id uuid := portal_private.library_reference_source_id(sandbox,expected_actor);
begin
  if source_id is null then
    raise exception using errcode='42501',message='library_catalog_reference_required';
  end if;
  return query
    select c.id,c.serial,c.title,c.author,c.publisher,''::text,c.barcode,c.verified,c.loaned,
           c.revision,c.quick,c."needsInfo",c."manuallyAdded",c."bookNumber",c."kdcClassification"
      from portal_private.library_catalog c
     where c.project_id=source_id and (book_id is null or c.id=book_id);
end;
$books$;
revoke all on function portal_private.library_reference_classified_books(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.library_reference_classified_books(uuid,uuid,uuid)
  to portal_library_reference_reader;

reset role;
set local role portal_library_reference_reader;
do $reference$
declare
  definition text := pg_get_functiondef('portal_private.library_reference(uuid,uuid,jsonb)'::regprocedure);
  source_anchor constant text := 'portal_private.library_reference_numbered_books(';
  search_anchor constant text := $old$term = '' or coalesce(c."bookNumber",c.serial::text) = term$old$;
begin
  if cardinality(string_to_array(definition,source_anchor)) <> 3
     or cardinality(string_to_array(definition,search_anchor)) <> 2 then
    raise exception 'Unexpected reference library definition';
  end if;
  definition := replace(definition,source_anchor,'portal_private.library_reference_classified_books(');
  execute replace(definition,search_anchor,search_anchor || ' or c."kdcClassification" = term');
end;
$reference$;

reset role;
revoke create on schema portal_private from portal_foundation_executor,portal_library_reference_reader;
grant portal_foundation_executor,portal_library_reference_reader to current_user with inherit false,set false;
commit;
