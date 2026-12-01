begin;

grant portal_foundation_executor, portal_library_reference_reader to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor, portal_library_reference_reader;
set local role portal_foundation_executor;

-- Match only fields supplied by the caller's already-authorized projection.
-- The reference catalogue omits ISBN and location, including from search.
create function portal_private.library_search_matches(
  term text, display_number text, title text, author text, publisher text,
  barcode text, isbn text, storage_location text
) returns boolean language sql immutable security invoker set search_path='' as $match$
  with alphabet as (
    select 'ᄀᄁᄂᄃᄄᄅᄆᄇᄈᄉᄊᄋᄌᄍᄎᄏᄐᄑᄒ'::text as leading_jamo,
           'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'::text as consonants
  ), forms as (
    select leading_jamo, consonants,
           case when term ~ '^[0-9]{1,10}$' then ltrim(term,'0') else term end as number_term,
           regexp_replace(term,'[-[:space:]]+','','g') as isbn_term,
           regexp_replace(translate(term,leading_jamo,consonants),'[[:space:]]+','','g') as initials
      from alphabet
  )
  select coalesce(
    term='' or display_number=number_term or split_part(display_number,'-',1)=number_term
    or strpos(lower(normalize(title,NFC)),term)>0
    or strpos(lower(normalize(author,NFC)),term)>0
    or strpos(lower(normalize(publisher,NFC)),term)>0
    or strpos(lower(normalize(storage_location,NFC)),term)>0
    or strpos(lower(barcode),term)>0
    or (isbn_term ~ '^([0-9]{9}[0-9x]|(978|979)[0-9]{10})$'
        and (lower(isbn)=isbn_term or lower(barcode)=isbn_term))
    or case when initials<>'' and translate(initials,consonants,'')=''
      then strpos(regexp_replace(translate(normalize(title,NFD),leading_jamo,consonants),
          '[ᅡ-ᇿ[:space:]]+','','g'),initials)>0
      else false end,
    false)
    from forms
$match$;
revoke all on function portal_private.library_search_matches(text,text,text,text,text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.library_search_matches(text,text,text,text,text,text,text,text)
  to portal_foundation_executor, portal_library_reference_reader;

-- Retain each RPC's authority check, result columns, paging and sort.
do $unify$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $old$term text := lower(btrim(coalesce(q->>'search','')));$old$,
      $new$term text := lower(normalize(btrim(coalesce(q->>'search','')),NFC));
  number_term text := case when term ~ '^[0-9]{1,10}$' then ltrim(term,'0') else term end;$new$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $old$(term = '' or coalesce(c."bookNumber",c.serial::text) = term or split_part(c."bookNumber",'-',1) = term or strpos(lower(c.title),term) > 0
             or strpos(lower(c.author),term) > 0 or strpos(lower(c.publisher),term) > 0
             or strpos(lower(c.barcode),term) > 0 or lower(c.isbn)=regexp_replace(term,'[ -]','','g')) as matches_search$old$,
      $new$coalesce(c."bookNumber",c.serial::text)=number_term as exact_number,
           portal_private.library_search_matches(term,coalesce(c."bookNumber",c.serial::text),c.title,c.author,
             c.publisher,c.barcode,c.isbn,c."storageLocation") as matches_search$new$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $old$select id, serial, sort_serial,$old$,
      $new$select id, serial, sort_serial, exact_number,$new$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $old$order by status_rank, sort_serial, serial$old$,
      $new$order by exact_number desc, status_rank, sort_serial, serial$new$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $old$order by p.status_rank,p.sort_serial,p.serial$old$,
      $new$order by p.exact_number desc,p.status_rank,p.sort_serial,p.serial$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$term text := lower(btrim(coalesce(q->>'search','')));$old$,
      $new$term text := lower(normalize(btrim(coalesce(q->>'search','')),NFC));
  number_term text := case when term ~ '^[0-9]{1,10}$' then ltrim(term,'0') else term end;$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$(term = '' or coalesce(c."bookNumber",c.serial::text) = term or split_part(c."bookNumber",'-',1) = term or strpos(lower(c.title),term) > 0
          or strpos(lower(c.author),term) > 0 or strpos(lower(c.publisher),term) > 0 or strpos(lower(c.barcode),term) > 0)$old$,
      $new$portal_private.library_search_matches(term,coalesce(c."bookNumber",c.serial::text),c.title,c.author,
          c.publisher,c.barcode,c.isbn,c."storageLocation")$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$select c.id,portal_private.library_number_parts$old$,
      $new$select c.id,coalesce(c."bookNumber",c.serial::text)=number_term as exact_number,
             portal_private.library_number_parts$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$select m.id from matches m order by m.display_order$old$,
      $new$select m.id,m.exact_number from matches m order by m.exact_number desc,m.display_order$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$order by portal_private.library_number_parts(coalesce(c."bookNumber",c.serial::text))$old$,
      $new$order by page.exact_number desc,portal_private.library_number_parts(coalesce(c."bookNumber",c.serial::text))$new$),
    ('portal_private.library_title_search(uuid,uuid,text,integer,integer)',
      $old$  if translate(initials, consonants, '') <> '' or initials = '' then initials := null; end if;
$old$,$new$$new$),
    ('portal_private.library_title_search(uuid,uuid,text,integer,integer)',
      $old$     where c.project_id = project and (
       display.number = number_term or strpos(lower(normalize(c.title, NFC)), term) > 0
       or case when initials is not null then strpos(
         regexp_replace(translate(normalize(c.title, NFD), leading_jamo, consonants), '[ᅡ-ᇿ[:space:]]+', '', 'g'),
         initials) > 0 else false end
     )$old$,
      $new$     where c.project_id = project and portal_private.library_search_matches(
       term,display.number,c.title,c.author,c.publisher,c.barcode,c.isbn,c."storageLocation")$new$),
    ('portal_private.library_title_search(uuid,uuid,text,integer,integer)',
      $old$  -- Decomposing syllables exposes the 19 initial consonants. Accept both keyboard forms.
  leading_jamo constant text := 'ᄀᄁᄂᄃᄄᄅᄆᄇᄈᄉᄊᄋᄌᄍᄎᄏᄐᄑᄒ';
  consonants constant text := 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  initials text := regexp_replace(translate(term, leading_jamo, consonants), '[[:space:]]+', '', 'g');
$old$,$new$$new$)
  ) as patches(signature,anchor,replacement)
  loop
    definition:=pg_get_functiondef(patch.signature::regprocedure);
    if cardinality(string_to_array(definition,patch.anchor))<>2 then
      raise exception 'unexpected library search definition for %',patch.signature;
    end if;
    execute replace(definition,patch.anchor,patch.replacement);
  end loop;
end;
$unify$;

reset role;
set local role portal_library_reference_reader;
do $reference$
declare
  definition text := pg_get_functiondef('portal_private.library_reference(uuid,uuid,jsonb)'::regprocedure);
  patch record;
begin
  for patch in select * from (values
    ($old$term text := lower(btrim(coalesce(q->>'search', '')));$old$,
      $new$term text := lower(normalize(btrim(coalesce(q->>'search', '')),NFC));
  number_term text := case when term ~ '^[0-9]{1,10}$' then ltrim(term,'0') else term end;$new$),
    ($old$(term = '' or coalesce(c."bookNumber",c.serial::text) = term or split_part(c."bookNumber",'-',1) = term or strpos(lower(c.title),term) > 0
              or strpos(lower(c.author),term) > 0 or strpos(lower(c.publisher),term) > 0 or strpos(lower(c.barcode),term) > 0)$old$,
      $new$portal_private.library_search_matches(term,
       coalesce(c."bookNumber",c.serial::text),c.title,c.author,c.publisher,c.barcode,null,null)$new$),
    ($old$select c, case when ordering$old$,
      $new$select c, coalesce(c."bookNumber",c.serial::text)=number_term as exact_number, case when ordering$new$),
    ($old$select m.c, m.status_rank from matches m order by m.status_rank,$old$,
      $new$select m.c,m.status_rank,m.exact_number from matches m order by m.exact_number desc,m.status_rank,$new$),
    ($old$order by p.status_rank,$old$,
      $new$order by p.exact_number desc,p.status_rank,$new$)
  ) as patches(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,patch.anchor))<>2 then
      raise exception 'unexpected library reference search definition';
    end if;
    definition:=replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end;
$reference$;

reset role;
revoke create on schema portal_private from portal_foundation_executor, portal_library_reference_reader;
grant portal_foundation_executor, portal_library_reference_reader to current_user with inherit false, set false;
commit;
