begin;

-- Keep the original integer serial and QR identity. Older rows without
-- confirmed copy receipts retain their established displayed numbers.
alter table portal_private.library_books
  add column copy_base_serial integer,
  add column copy_index integer,
  add constraint library_copy_number_pair check (
    (copy_base_serial is null and copy_index is null) or
    (copy_base_serial is not null and copy_index is not null
      and copy_base_serial > 0 and copy_base_serial < serial and copy_index > 0)
  ),
  add constraint library_copy_number_base foreign key (project_id,copy_base_serial)
    references portal_private.library_books(project_id,serial);
create unique index library_copy_number_by_project
  on portal_private.library_books(project_id,copy_base_serial,copy_index)
  where copy_base_serial is not null;

-- Correct the three known copies created before display numbering was available.
-- The original write stored SHA-256 of its exact copy command, even though it
-- tagged each resulting receipt as create. The display-number repair is all or
-- nothing and leaves prior inspection snapshots and book/loan identities intact.
do $known_copy_repair$
declare
  source_project uuid;
  source_book uuid;
  confirmed_copies uuid[];
begin
  begin
    select b.project_id,b.id into strict source_project,source_book
      from portal_private.library_books b
      where b.serial=139 and b.isbn='9788930232296' and b.deleted_at is null;
  exception
    when no_data_found then return;
    when too_many_rows then
      raise warning 'Known library copy numbering skipped: ambiguous source';
      return;
  end;

  select array(
    select b.id from (values (509,1,2,2),(510,2,2,2),(511,3,3,1))
      e(serial,suffix,source_revision,copy_count)
      join portal_private.library_books b on b.project_id=source_project and b.serial=e.serial
      where b.deleted_at is null and b.copy_base_serial is null and b.copy_index is null
        and exists (
          select from portal_private.library_requests r
            where r.project_id=source_project and r.book_id=b.id and r.operation='create'
              and r.command_hash=sha256(convert_to(jsonb_build_object(
                'op','copy','id',source_book::text,'revision',e.source_revision,'count',e.copy_count
              )::text,'UTF8'))
        )
      order by e.suffix
  ) into confirmed_copies;

  if cardinality(confirmed_copies)=0 then return; end if;
  if cardinality(confirmed_copies)<>3 or exists (
    select from portal_private.library_books b where b.project_id=source_project
      and b.copy_base_serial=139 and b.copy_index between 1 and 3
  ) then
    raise warning 'Known library copy numbering skipped: incomplete or conflicting evidence';
    return;
  end if;

  update portal_private.library_books b
    set copy_base_serial=139,copy_index=matched.suffix::integer
    from unnest(confirmed_copies) with ordinality matched(id,suffix)
    where b.project_id=source_project and b.id=matched.id;
end;
$known_copy_repair$;

alter table portal_private.library_shelf_audit_copies add column book_number text;

create or replace view portal_private.library_catalog with (security_invoker = true) as
  select b.project_id, b.id, b.serial, b.title, b.author, b.publisher, b.note, b.barcode,
         b.verified_at is not null as verified, l.id is not null as loaned, b.revision,
         meta.missing as "needsInfo", meta.missing and origin.added as quick, origin.added as "manuallyAdded",
         b.classification_code as "classificationCode", b.storage_location as "storageLocation", b.isbn,
         b.copy_condition as "condition", b.recheck_reason as "recheckReason", b.recheck_note as "recheckNote",
         b.copy_base_serial::text||'-'||b.copy_index::text as "bookNumber"
    from portal_private.library_books b
    cross join lateral (values (b.author ~ '^[[:space:]]*$' or b.publisher ~ '^[[:space:]]*$')) meta(missing)
    cross join lateral (select exists (
      select from portal_private.library_requests r
       where r.project_id = b.project_id and r.book_id = b.id and r.operation = 'create'
    ) as added) origin
    left join portal_private.library_loans l on l.project_id = b.project_id and l.book_id = b.id and l.returned_at is null
   where b.deleted_at is null;

grant portal_foundation_executor,portal_library_reference_reader to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor,portal_library_reference_reader;
set local role portal_foundation_executor;

-- The report's fixed reference projection adds only the optional number.
create function portal_private.library_reference_numbered_books(sandbox uuid, expected_actor uuid, book_id uuid)
returns table (id uuid, serial integer, title text, author text, publisher text, note text, barcode text,
               verified boolean, loaned boolean, revision integer, quick boolean, "needsInfo" boolean,
               "manuallyAdded" boolean, "bookNumber" text)
language plpgsql stable security definer set search_path='' set row_security=on as $books$
declare
  source_id uuid := portal_private.library_reference_source_id(sandbox,expected_actor);
begin
  if source_id is null then
    raise exception using errcode='42501', message='library_catalog_reference_required';
  end if;
  return query
    select c.id,c.serial,c.title,c.author,c.publisher,''::text,c.barcode,
           c.verified,c.loaned,c.revision,c.quick,c."needsInfo",c."manuallyAdded",c."bookNumber"
      from portal_private.library_catalog c
      where c.project_id=source_id and (book_id is null or c.id=book_id);
end;
$books$;
revoke all on function portal_private.library_reference_numbered_books(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.library_reference_numbered_books(uuid,uuid,uuid)
  to portal_library_reference_reader;

-- Use the existing project write lock and request replay. Suffixes count
-- deleted copies too, and a copy of a copy still belongs to its first family.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$  first_serial integer;$before$,
      $after$  first_serial integer;
  base_serial integer;
  first_copy_index integer;$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$  if (operation = 'copy' and portal_private.ops_integer$before$,
      $after$  if operation = 'create' then
    if cmd ? 'author' then
      if portal_private.ops_text(cmd->'author',200) is not true or cmd->>'author' ~ '[[:cntrl:]]' then
        raise exception using errcode='22023', message='library_invalid_command';
      end if;
      required_keys := array_append(required_keys,'author');
    end if;
    if cmd ? 'publisher' then
      if portal_private.ops_text(cmd->'publisher',200) is not true or cmd->>'publisher' ~ '[[:cntrl:]]' then
        raise exception using errcode='22023', message='library_invalid_command';
      end if;
      required_keys := array_append(required_keys,'publisher');
    end if;
  end if;
  if (operation = 'copy' and portal_private.ops_integer$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$insert into portal_private.library_books(project_id,serial,title,barcode,verified_at,storage_location,isbn)$before$,
      $after$insert into portal_private.library_books(project_id,serial,title,barcode,verified_at,storage_location,isbn,author,publisher)$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$clock_timestamp(),coalesce(btrim(cmd->>'storageLocation'),''),cmd->>'isbn')$before$,
      $after$clock_timestamp(),coalesce(btrim(cmd->>'storageLocation'),''),cmd->>'isbn',
                coalesce(btrim(cmd->>'author'),''),coalesce(btrim(cmd->>'publisher'),''))$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$      for copy_offset in 0..(cmd->>'count')::integer-1 loop
        insert into portal_private.library_books(project_id,serial,title,author,publisher,classification_code,isbn)
          values(project,first_serial+copy_offset,copy.title,copy.author,copy.publisher,copy.classification_code,copy.isbn)$before$,
      $after$      base_serial := coalesce(copy.copy_base_serial,copy.serial);
      select coalesce(max(b.copy_index),0)+1 into first_copy_index
        from portal_private.library_books b where b.project_id=project and b.copy_base_serial=base_serial;
      for copy_offset in 0..(cmd->>'count')::integer-1 loop
        insert into portal_private.library_books(project_id,serial,title,author,publisher,classification_code,isbn,copy_base_serial,copy_index)
          values(project,first_serial+copy_offset,copy.title,copy.author,copy.publisher,copy.classification_code,copy.isbn,
                 base_serial,first_copy_index+copy_offset)$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $before$select c.id,c.serial,c.verified,c.loaned,$before$,
      $after$select c.id,c.serial,c.verified,c.loaned,
           case when ordering='serial' then coalesce(split_part(c."bookNumber",'-',1)::integer,c.serial)
             else c.serial end as sort_serial,$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$term = '' or c.serial::text = term$before$,
      $after$term = '' or c.serial::text = term or c."bookNumber" = term or split_part(c."bookNumber",'-',1) = term$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$select id, serial,$before$,
      $after$select id, serial, sort_serial,$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$order by status_rank, serial$before$,
      $after$order by status_rank, sort_serial, serial$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$order by p.status_rank,p.serial$before$,
      $after$order by p.status_rank,p.sort_serial,p.serial$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$kind not in ('list','book','barcode','labels','borrowers','serial')$before$,
      $after$kind not in ('list','book','barcode','labels','borrowers','serial','number')$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$  if kind='serial' then$before$,
      $after$  if kind='number' then
    if not portal_private.ops_keys(q,array['kind','bookNumber'])
       or jsonb_typeof(q->'bookNumber') is distinct from 'string'
       or q->>'bookNumber' !~ '^[1-9][0-9]{0,9}-[1-9][0-9]{0,9}$' then
      raise exception using errcode='22023', message='library_invalid_serial';
    end if;
    select b.id into book_id from portal_private.library_books b
      where b.project_id=project and b.deleted_at is null
        and b.copy_base_serial=split_part(q->>'bookNumber','-',1)::bigint
        and b.copy_index=split_part(q->>'bookNumber','-',2)::bigint;
    if not found then raise exception using errcode='22023', message='library_book_unavailable'; end if;
    return portal_private.library_read(project,actor,jsonb_build_object('kind','book','id',book_id));
  elsif kind='serial' then$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$term = '' or c.serial::text = term$before$,
      $after$term = '' or c.serial::text = term or c."bookNumber" = term or split_part(c."bookNumber",'-',1) = term$after$),
    ('portal_private.library_shelf_audit_legacy(uuid,uuid,text,uuid,uuid,text)',
      $before$jsonb_build_object('serial',b.serial,'title',b.title$before$,
      $after$jsonb_build_object('serial',b.serial,
        'bookNumber',b.copy_base_serial::text||'-'||b.copy_index::text,'title',b.title$after$),
    ('portal_private.library_shelf_audit_legacy(uuid,uuid,text,uuid,uuid,text)',
      $before$serial,title,expected_location,loaned)
        select b.project_id,audit,b.id,b.serial,b.title,b.storage_location,$before$,
      $after$serial,title,expected_location,book_number,loaned)
        select b.project_id,audit,b.id,b.serial,b.title,b.storage_location,
          b.copy_base_serial::text||'-'||b.copy_index::text,$after$),
    ('portal_private.library_audit_copy_v2(portal_private.library_shelf_audit_copies)',
      $before$'id',c.book_id,'serial',c.serial,'title',c.title$before$,
      $after$'id',c.book_id,'serial',c.serial,'bookNumber',c.book_number,'title',c.title$after$),
    ('portal_private.library_audit_observe_v2(uuid,uuid,uuid,uuid,text,jsonb,text)',
      $before$'id',snapshot.book_id,'serial',snapshot.serial,'observed',snapshot.observed_location$before$,
      $after$'id',snapshot.book_id,'serial',snapshot.serial,
    'bookNumber',snapshot.book_number,'observed',snapshot.observed_location$after$),
    ('portal_private.library_inspect_qr(uuid,uuid,text)',
      $before$'alreadyVerified',copy.verified_at is not null);$before$,
      $after$'alreadyVerified',copy.verified_at is not null) ||
    case when copy.copy_base_serial is null then '{}'::jsonb else jsonb_build_object(
      'bookNumber',copy.copy_base_serial::text||'-'||copy.copy_index::text) end;$after$)
  ) as patches(signature,anchor,replacement)
  loop
    definition:=pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(definition,change.anchor))<>2 then
      raise exception 'unexpected library copy-number definition for %',change.signature;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
set local role portal_library_reference_reader;
do $reference$
declare
  change record;
  definition text := pg_get_functiondef('portal_private.library_reference(uuid,uuid,jsonb)'::regprocedure);
begin
  for change in select * from (values
    ($before$from portal_private.library_reference_books(sandbox, expected_actor, (q->>'id')::uuid)$before$,
     $after$from portal_private.library_reference_numbered_books(sandbox, expected_actor, (q->>'id')::uuid)$after$),
    ($before$from portal_private.library_reference_books(sandbox, expected_actor, null)$before$,
     $after$from portal_private.library_reference_numbered_books(sandbox, expected_actor, null)$after$),
    ($before$'book', to_jsonb(b), 'history'$before$,
     $after$'book', case when b."bookNumber" is null then to_jsonb(b)-'bookNumber' else to_jsonb(b) end, 'history'$after$),
    ($before$term = '' or c.serial::text = term$before$,
     $after$term = '' or c.serial::text = term or c."bookNumber" = term or split_part(c."bookNumber",'-',1) = term$after$),
    ($before$else 1 end as status_rank$before$,
     $after$else 1 end as status_rank,
       case when ordering='serial' then coalesce(split_part(c."bookNumber",'-',1)::integer,c.serial)
         else c.serial end as sort_serial$after$),
    ($before$select m.c, m.status_rank from matches m order by m.status_rank, (m.c).serial$before$,
     $after$select m.c,m.status_rank,m.sort_serial from matches m order by m.status_rank,m.sort_serial,(m.c).serial$after$),
    ($before$jsonb_agg(to_jsonb(p.c) order by p.status_rank,(p.c).serial)$before$,
     $after$jsonb_agg(case when (p.c)."bookNumber" is null then to_jsonb(p.c)-'bookNumber'
       else to_jsonb(p.c) end order by p.status_rank,p.sort_serial,(p.c).serial)$after$)
  ) replacements(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,change.anchor))<>2 then
      raise exception 'unexpected library reference copy-number definition';
    end if;
    definition:=replace(definition,change.anchor,change.replacement);
  end loop;
  execute definition;
end;
$reference$;

reset role;
revoke create on schema portal_private from portal_foundation_executor,portal_library_reference_reader;
grant portal_foundation_executor,portal_library_reference_reader to current_user with inherit false, set false;
commit;
