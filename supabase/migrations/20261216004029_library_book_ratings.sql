begin;

-- NULL inherits the printed legacy recommendation marker. An explicit 0
-- overrides it without rewriting the shelf code or completing a quick entry.
alter table portal_private.library_books
  add column recommendation_level smallint check (recommendation_level between 0 and 2),
  drop constraint library_books_kdc_classification_check,
  add constraint library_books_kdc_classification_check check (
    kdc_classification ~ '^([0-9]{3}|group:[0-9])$'
    or (
      left(kdc_classification,6) = 'other:'
      and char_length(kdc_classification) between 7 and 46
      and kdc_classification !~ U&'[\0001-\001F\007F-\009F\2028\2029]'
      and substr(kdc_classification,7) = btrim(substr(kdc_classification,7),
        U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\202F\205F\3000\FEFF')
    )
  );
grant update (recommendation_level) on portal_private.library_books to portal_foundation_executor;

do $view$
declare
  definition text := pg_get_viewdef('portal_private.library_catalog'::regclass,true);
  anchor constant text := 'b.kdc_classification AS "kdcClassification"';
begin
  if cardinality(string_to_array(definition,anchor)) <> 2 then
    raise exception 'Unexpected library catalog projection';
  end if;
  execute 'create or replace view portal_private.library_catalog with (security_invoker = true) as ' ||
    replace(definition,anchor,anchor || $projection$,
      coalesce(b.recommendation_level,case when b.classification_code % 10 = 1 then 1 else 0 end) AS "recommendationLevel"$projection$);
end;
$view$;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Keep validation inside the existing versioned command. Use the new CHECK
-- as its predicate too so invalid input still reports the normal RPC error.
do $command$
declare
  definition text := pg_get_functiondef('portal_private.library_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  kdc_check text;
  patch record;
begin
  select replace(pg_get_expr(conbin,conrelid),'kdc_classification',$value$(cmd->>'kdcClassification')$value$)
    into strict kdc_check from pg_constraint
   where conrelid='portal_private.library_books'::regclass and conname='library_books_kdc_classification_check';
  for patch in select * from (values
    ($old$  if operation in ('create','edit') and cmd ? 'kdcClassification' then$old$,
     $new$  if operation = 'edit' and cmd ? 'recommendationLevel' then
    required_keys := array_append(required_keys,'recommendationLevel');
    if jsonb_typeof(cmd->'recommendationLevel') is distinct from 'number'
       or cmd->>'recommendationLevel' !~ '^[0-2]$' then
      raise exception using errcode='22023', message='library_invalid_classification';
    end if;
  end if;
  if operation in ('create','edit') and cmd ? 'kdcClassification' then$new$),
    ($old$cmd->>'kdcClassification' !~ '^([0-9]{3}|group:[0-9])$'$old$,
     'not (' || kdc_check || ')'),
    ('copy_base_serial,copy_index,kdc_classification)',
     'copy_base_serial,copy_index,kdc_classification,recommendation_level)'),
    ('base_serial,first_copy_index+copy_offset,copy.kdc_classification)',
     'base_serial,first_copy_index+copy_offset,copy.kdc_classification,copy.recommendation_level)'),
    ($old$          kdc_classification = case when cmd ? 'kdcClassification'$old$,
     $new$          recommendation_level = coalesce((cmd->>'recommendationLevel')::smallint,copy.recommendation_level),
          kdc_classification = case when cmd ? 'kdcClassification'$new$)
  ) patches(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,patch.anchor)) <> 2 then
      raise exception 'Unexpected library command near %',left(patch.anchor,80);
    end if;
    definition := replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end;
$command$;

-- Search the custom text literally, excluding the storage prefix. The
-- reference projection must mask it before any filtering or serialization.
do $search$
declare
  signature text;
  definition text;
  anchor text;
  custom constant text := $match$ or (left(c."kdcClassification",6)='other:'
             and strpos(lower(substr(c."kdcClassification",7)),term)>0)$match$;
begin
  foreach signature in array array['portal_private.library_catalog_page(uuid,uuid,jsonb)',
                                   'portal_private.library_read(uuid,uuid,jsonb)',
                                   'portal_private.library_reading(uuid,uuid,jsonb)']
  loop
    definition := pg_get_functiondef(signature::regprocedure);
    anchor := case when signature='portal_private.library_reading(uuid,uuid,jsonb)'
      then 'c."kdcClassification"=term' else 'c."kdcClassification" = term' end;
    if cardinality(string_to_array(definition,anchor)) <> 2 then
      raise exception 'Unexpected library search in %',signature;
    end if;
    execute replace(definition,anchor,anchor || custom);
  end loop;
  definition := pg_get_functiondef('portal_private.library_reference_classified_books(uuid,uuid,uuid)'::regprocedure);
  anchor := 'c."bookNumber",c."kdcClassification"';
  if cardinality(string_to_array(definition,anchor)) <> 2 then
    raise exception 'Unexpected reference book projection';
  end if;
  execute replace(definition,anchor,$mask$c."bookNumber",
           case when left(c."kdcClassification",6)='other:' then null else c."kdcClassification" end$mask$);
end;
$search$;

-- Staff picks outrank the common group of recommended books and reader
-- votes. Loan order and the within-group tie breakers remain unchanged.
do $ranking$
declare
  definition text := pg_get_functiondef('portal_private.library_reading(uuid,uuid,jsonb)'::regprocedure);
  patch record;
begin
  for patch in select * from (values
    ('(coalesce(c."classificationCode" % 10 = 1,false) or coalesce(r.recommendations,0)>0) as featured',
     'case when c."recommendationLevel"=2 then 2
                 when c."recommendationLevel"=1 or coalesce(r.recommendations,0)>0 then 1 else 0 end as featured'),
    ($old$ordering='recommendations' and featured as priority$old$,
     $new$case when ordering='recommendations' then featured else 0 end as priority$new$),
    ('where featured or loans>0','where featured>0 or loans>0')
  ) patches(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,patch.anchor)) <> 2 then
      raise exception 'Unexpected library ranking near %',left(patch.anchor,80);
    end if;
    definition := replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end;
$ranking$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst, 'reload schema';
commit;
