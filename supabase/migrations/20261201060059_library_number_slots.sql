begin;

-- A slot survives its occupant. Its key is a displayed number; the physical
-- book id and immutable serial keep all existing QR, loan and audit references.
create table portal_private.library_number_slots (
  project_id uuid not null references public.portal_projects(id),
  base_number integer not null check (base_number > 0),
  suffix integer not null check (suffix >= 0),
  book_number text generated always as
    (base_number::text || case when suffix = 0 then '' else '-' || suffix::text end) stored,
  book_id uuid,
  primary key (project_id,base_number,suffix),
  unique (project_id,book_id) deferrable initially immediate,
  foreign key (project_id,book_id) references portal_private.library_books(project_id,id) deferrable initially deferred
);
create index library_vacant_numbers on portal_private.library_number_slots(project_id,base_number,suffix)
  where book_id is null;

alter table portal_private.library_number_slots enable row level security;
revoke all on portal_private.library_number_slots from public,anon,authenticated,service_role;
grant select,insert,update(book_id) on portal_private.library_number_slots to portal_foundation_executor;
create policy library_slots_executor on portal_private.library_number_slots to portal_foundation_executor
  using (true) with check (true);

-- The command holds the project write lock before allocation. Reserve the
-- displayed number with its new physical id, then insert the matching book in
-- the same statement. The deferred FK enforces that relationship at commit.
create function portal_private.library_allocate_number(project uuid, source_book uuid) returns uuid
language plpgsql volatile security invoker set search_path='' as $allocate$
declare
  new_book uuid := gen_random_uuid();
  next_base bigint;
  next_suffix bigint := 0;
begin
  if source_book is null then
    select coalesce(max(s.base_number)::bigint,0)+1 into next_base
      from portal_private.library_number_slots s where s.project_id=project;
  else
    -- Use the selected copy's current displayed family even when its original
    -- parent was deleted or a different copy has since taken that parent's number.
    select s.base_number into strict next_base from portal_private.library_number_slots s
      where s.project_id=project and s.book_id=source_book;
    select coalesce(max(s.suffix)::bigint,0)+1 into next_suffix from portal_private.library_number_slots s
      where s.project_id=project and s.base_number=next_base;
  end if;
  if next_base>2147483647 or next_suffix>2147483647 then
    raise exception using errcode='22003',message='library_number_range_exhausted';
  end if;
  insert into portal_private.library_number_slots(project_id,base_number,suffix,book_id)
    values(project,next_base,next_suffix,new_book);
  return new_book;
end;
$allocate$;
revoke all on function portal_private.library_allocate_number(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_allocate_number(uuid,uuid) to portal_foundation_executor;

-- Source imports supply their own serials. Preserve those supplied labels,
-- even out of order; a collision with an issued slot requires explicit review.
create function portal_private.library_track_number() returns trigger
language plpgsql security invoker set search_path='' as $track$
declare
  next_base integer;
  next_suffix integer := 0;
begin
  if tg_op='UPDATE' then
    if new.deleted_at is not distinct from old.deleted_at then return null; end if;
    if new.deleted_at is not null then
      update portal_private.library_number_slots set book_id=null
        where project_id=new.project_id and book_id=new.id;
      return null;
    end if;
    -- A restored physical book can be numbered again without taking a slot
    -- which may since have been assigned to another book.
    select coalesce(max(s.base_number)::bigint,0)+1 into next_base
      from portal_private.library_number_slots s where s.project_id=new.project_id;
  else
    if exists (select from portal_private.library_number_slots s where s.project_id=new.project_id and s.book_id=new.id)
      then return null; end if;
    next_base:=coalesce(new.copy_base_serial,new.serial);
    next_suffix:=coalesce(new.copy_index,0);
  end if;
  insert into portal_private.library_number_slots(project_id,base_number,suffix,book_id)
    values(new.project_id,next_base,next_suffix,case when new.deleted_at is null then new.id end);
  return null;
end;
$track$;
revoke all on function portal_private.library_track_number() from public,anon,authenticated,service_role;
create trigger library_track_number after insert or update of deleted_at on portal_private.library_books
  for each row execute function portal_private.library_track_number();

create or replace view portal_private.library_catalog with (security_invoker=true) as
  select b.project_id,b.id,b.serial,b.title,b.author,b.publisher,b.note,b.barcode,
         b.verified_at is not null as verified,l.id is not null as loaned,b.revision,
         meta.missing as "needsInfo",meta.missing and origin.added as quick,origin.added as "manuallyAdded",
         b.classification_code as "classificationCode",b.storage_location as "storageLocation",b.isbn,
         b.copy_condition as "condition",b.recheck_reason as "recheckReason",b.recheck_note as "recheckNote",
         nullif(s.book_number,b.serial::text) as "bookNumber"
    from portal_private.library_books b
    join portal_private.library_number_slots s on s.project_id=b.project_id and s.book_id=b.id
    cross join lateral (values (b.author ~ '^[[:space:]]*$' or b.publisher ~ '^[[:space:]]*$')) meta(missing)
    cross join lateral (select exists (
      select from portal_private.library_requests r
       where r.project_id=b.project_id and r.book_id=b.id and r.operation='create'
    ) as added) origin
    left join portal_private.library_loans l on l.project_id=b.project_id and l.book_id=b.id and l.returned_at is null
   where b.deleted_at is null;

create function portal_private.library_number_parts(value text) returns integer[]
language plpgsql immutable strict security invoker set search_path='' as $parts$
declare
  pieces text[];
  base bigint;
  copy_index bigint;
begin
  if value !~ '^[1-9][0-9]{0,9}(-[1-9][0-9]{0,9})?$' then return null; end if;
  pieces:=string_to_array(value,'-');
  base:=pieces[1]::bigint;
  copy_index:=coalesce(pieces[2]::bigint,0);
  if base>2147483647 or copy_index>2147483647 then return null; end if;
  return array[base::integer,copy_index::integer];
end;
$parts$;

-- Reserve headroom for automatic allocation, which advances past the highest
-- issued base or suffix. Returning to an existing slot does not advance it.
create function portal_private.library_check_manual_number(project uuid, parts integer[]) returns void
language plpgsql stable strict security invoker set search_path='' as $limit$
begin
  if greatest(parts[1],parts[2])>999999999 and not exists (
    select from portal_private.library_number_slots s
     where s.project_id=project and s.base_number=parts[1] and s.suffix=parts[2]
  ) then
    raise exception using errcode='22023',message='library_new_number_limit';
  end if;
end;
$limit$;

-- Keep legacy ordinary numbers absent from optional output fields, including
-- their historical snapshots and reference projection.
create function portal_private.library_slot_override(project uuid, book uuid, original integer) returns text
language sql stable security invoker set search_path='' as $$
  select nullif(s.book_number,original::text) from portal_private.library_number_slots s
   where s.project_id=project and s.book_id=book;
$$;

create function portal_private.library_assign_number(project uuid, book uuid, change jsonb) returns void
language plpgsql volatile security invoker set search_path='' as $assign$
declare
  parts integer[] := portal_private.library_number_parts(change->>'bookNumber');
  expected jsonb := change->'expectedOccupant';
  occupant uuid;
  occupant_revision integer;
begin
  if not portal_private.ops_keys(change,array['bookNumber','expectedOccupant'])
     or jsonb_typeof(change->'bookNumber') is distinct from 'string' or parts is null
     or (expected <> 'null'::jsonb and (not portal_private.ops_keys(expected,array['id','revision'])
       or portal_private.ops_uuid(expected->'id') is not true
       or portal_private.ops_integer(expected->'revision',1,2147483647) is not true)) then
    raise exception using errcode='22023',message='library_invalid_command';
  end if;

  perform portal_private.library_check_manual_number(project,parts);
  insert into portal_private.library_number_slots(project_id,base_number,suffix)
    values(project,parts[1],parts[2]) on conflict(project_id,base_number,suffix) do nothing;
  select s.book_id,b.revision into occupant,occupant_revision from portal_private.library_number_slots s
    left join portal_private.library_books b on b.project_id=s.project_id and b.id=s.book_id
    where s.project_id=project and s.base_number=parts[1] and s.suffix=parts[2] for update of s;
  if occupant is distinct from (expected->>'id')::uuid
     or occupant_revision is distinct from (expected->>'revision')::integer then
    raise exception using errcode='40001',message='library_revision_conflict';
  end if;
  if occupant=book then return; end if;
  -- Both assignments form one SQL statement. The deferrable unique book key
  -- is checked at its end, so a swap never frees a live number for another writer.
  update portal_private.library_number_slots s
     set book_id=case when s.book_id=book then occupant else book end
   where s.project_id=project and (s.book_id=book or (s.base_number=parts[1] and s.suffix=parts[2]));
  if occupant is not null then
    update portal_private.library_books set revision=revision+1 where project_id=project and id=occupant;
  end if;
end;
$assign$;

revoke all on function portal_private.library_number_parts(text),portal_private.library_check_manual_number(uuid,integer[]),
  portal_private.library_slot_override(uuid,uuid,integer),
  portal_private.library_assign_number(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_number_parts(text) to portal_foundation_executor,portal_library_reference_reader;
grant execute on function portal_private.library_check_manual_number(uuid,integer[]),portal_private.library_slot_override(uuid,uuid,integer),
  portal_private.library_assign_number(uuid,uuid,jsonb) to portal_foundation_executor;

grant portal_foundation_executor,portal_library_reference_reader to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor,portal_library_reference_reader;
set local role portal_foundation_executor;

-- The integer batch-review API accepts printed ordinary numbers. Preserve its
-- response shape while resolving those numbers against current occupants.
create or replace function portal_private.library_copy_number_review(project uuid, actor uuid, serials integer[])
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $review$
begin
  perform portal_private.inventory_lock(project,actor,false);
  if serials is null or cardinality(serials) not between 1 and 1000 or array_ndims(serials)<>1
     or exists(select from unnest(serials) n where n is null or n<=0) then
    raise exception using errcode='22023',message='library_invalid_number_batch';
  end if;
  return jsonb_build_object('copies',coalesce((
    select jsonb_agg(jsonb_build_object('serial',s.base_number,'title',b.title,'barcode',b.barcode,
                    'verified',b.verified_at is not null) order by s.base_number)
      from portal_private.library_number_slots s
      join portal_private.library_books b on b.project_id=s.project_id and b.id=s.book_id
      where s.project_id=project and s.suffix=0 and s.base_number=any(serials) and b.deleted_at is null
  ),'[]'::jsonb));
end;
$review$;

-- Retain the original permission checks, project lock, request hash/replay and
-- checked source revision. Modify only the number-dependent parts of each RPC.
do $upgrade$
declare
  patch record;
  definition text;
  anchor text;
begin
  for patch in select * from (values
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $old$library_books(project_id,serial,title,barcode,verified_at,storage_location,isbn,author,publisher)
        values (project,$old$,
      $new$library_books(id,project_id,serial,title,barcode,verified_at,storage_location,isbn,author,publisher)
        values (portal_private.library_allocate_number(project,null),project,$new$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $old$library_books(project_id,serial,title,author,publisher,classification_code,isbn,copy_base_serial,copy_index)
          values(project,$old$,
      $new$library_books(id,project_id,serial,title,author,publisher,classification_code,isbn,copy_base_serial,copy_index)
          values(portal_private.library_allocate_number(project,copy.id),project,$new$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $old$  if not portal_private.ops_keys(cmd,required_keys)$old$,
      $new$  if operation='edit' and cmd ? 'numberChange' then
    required_keys:=array_append(required_keys,'numberChange');
  end if;
  if not portal_private.ops_keys(cmd,required_keys)$new$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $old$    when 'edit' then
      update portal_private.library_books set title$old$,
      $new$    when 'edit' then
      if cmd ? 'numberChange' then
        perform portal_private.library_assign_number(project,copy.id,cmd->'numberChange');
      end if;
      update portal_private.library_books set title$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$'borrowers','serial','number')$old$,$new$'borrowers','serial','number','numberSlot','vacantNumbers')$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$  if kind='number' then
    if not portal_private.ops_keys(q,array['kind','bookNumber'])
       or jsonb_typeof(q->'bookNumber') is distinct from 'string'
       or q->>'bookNumber' !~ '^[1-9][0-9]{0,9}-[1-9][0-9]{0,9}$' then
      raise exception using errcode='22023', message='library_invalid_serial';
    end if;
    select b.id into book_id from portal_private.library_books b
      where b.project_id=project and b.deleted_at is null
        and b.copy_base_serial=split_part(q->>'bookNumber','-',1)::bigint
        and b.copy_index=split_part(q->>'bookNumber','-',2)::bigint;$old$,
      $new$  if kind='vacantNumbers' then
    if q-array['kind','offset','limit'] <> '{}'::jsonb then
      raise exception using errcode='22023',message='library_invalid_query';
    end if;
    return jsonb_build_object(
      'numbers',(select coalesce(jsonb_agg(p.book_number order by p.base_number,p.suffix),'[]'::jsonb) from
        (select s.book_number,s.base_number,s.suffix from portal_private.library_number_slots s
         where s.project_id=project and s.book_id is null order by s.base_number,s.suffix limit page_limit offset page_offset) p),
      'total',(select count(*) from portal_private.library_number_slots s where s.project_id=project and s.book_id is null));
  elsif kind in ('number','numberSlot') then
    if not portal_private.ops_keys(q,array['kind','bookNumber']) or jsonb_typeof(q->'bookNumber') is distinct from 'string'
       or portal_private.library_number_parts(q->>'bookNumber') is null then
      raise exception using errcode='22023',message='library_invalid_serial';
    end if;
    if kind='numberSlot' then
      perform portal_private.library_check_manual_number(project,portal_private.library_number_parts(q->>'bookNumber'));
    end if;
    select b.id,jsonb_build_object('id',b.id,'title',b.title,'revision',b.revision)
      into book_id,payload from portal_private.library_number_slots s
      join portal_private.library_books b on b.project_id=s.project_id and b.id=s.book_id
      where s.project_id=project and s.base_number=(portal_private.library_number_parts(q->>'bookNumber'))[1]
        and s.suffix=(portal_private.library_number_parts(q->>'bookNumber'))[2] and b.deleted_at is null;
    if kind='numberSlot' then return jsonb_build_object('bookNumber',q->>'bookNumber','occupant',payload); end if;$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$where c.project_id=project and c.serial=(q->>'serial')::integer;$old$,
      $new$where c.project_id=project and c.serial=(q->>'serial')::integer and
        (c."bookNumber" is null or exists (
          select from portal_private.library_books b where b.project_id=c.project_id and b.id=c.id
            and c."bookNumber"=b.copy_base_serial::text||'-'||b.copy_index::text
            and not exists (select from portal_private.library_number_slots s
              where s.project_id=b.project_id and s.base_number=b.serial and s.suffix=0)));$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$c.serial::text = term or c."bookNumber" = term$old$,$new$coalesce(c."bookNumber",c.serial::text) = term$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $old$select c.id, c.serial from portal_private.library_catalog$old$,
      $new$select c.id,portal_private.library_number_parts(coalesce(c."bookNumber",c.serial::text)) as display_order
      from portal_private.library_catalog$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',$old$order by m.serial limit$old$,$new$order by m.display_order limit$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',$old$order by c.serial),'[]'$old$,
      $new$order by portal_private.library_number_parts(coalesce(c."bookNumber",c.serial::text))),'[]'$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',$old$from matches order by serial limit$old$,
      $new$from matches order by portal_private.library_number_parts(coalesce("bookNumber",serial::text)) limit$new$),
    ('portal_private.library_read(uuid,uuid,jsonb)',$old$order by page.serial),'[]'$old$,
      $new$order by portal_private.library_number_parts(coalesce(page."bookNumber",page.serial::text))),'[]'$new$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $old$c.serial::text = term or c."bookNumber" = term$old$,$new$coalesce(c."bookNumber",c.serial::text) = term$new$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)',
      $old$case when ordering='serial' then coalesce(split_part(c."bookNumber",'-',1)::integer,c.serial)
             else c.serial end as sort_serial$old$,
      $new$portal_private.library_number_parts(coalesce(c."bookNumber",c.serial::text)) as sort_serial$new$),
    ('portal_private.library_inspect_qr(uuid,uuid,text)',
      $old$case when copy.copy_base_serial is null then '{}'::jsonb else jsonb_build_object(
      'bookNumber',copy.copy_base_serial::text||'-'||copy.copy_index::text) end$old$,
      $new$jsonb_strip_nulls(jsonb_build_object('bookNumber',
        portal_private.library_slot_override(copy.project_id,copy.id,copy.serial)))$new$),
    ('portal_private.library_shelf_audit_legacy(uuid,uuid,text,uuid,uuid,text)',
      $old$'bookNumber',b.copy_base_serial::text||'-'||b.copy_index::text$old$,
      $new$'bookNumber',portal_private.library_slot_override(b.project_id,b.id,b.serial)$new$),
    ('portal_private.library_shelf_audit_legacy(uuid,uuid,text,uuid,uuid,text)',
      $old$          b.copy_base_serial::text||'-'||b.copy_index::text,$old$,
      $new$          portal_private.library_slot_override(b.project_id,b.id,b.serial),$new$)
  ) as patches(signature,anchor,replacement)
  loop
    definition:=replace(pg_get_functiondef(patch.signature::regprocedure),E'\r\n',E'\n');
    anchor:=replace(patch.anchor,E'\r\n',E'\n');
    if cardinality(string_to_array(definition,anchor))<>2 then
      raise exception 'Unexpected display-number source definition: % / %',patch.signature,anchor;
    end if;
    execute replace(definition,anchor,replace(patch.replacement,E'\r\n',E'\n'));
  end loop;
end;
$upgrade$;

reset role;
set local role portal_library_reference_reader;
do $reference$
declare
  patch record;
  definition text := pg_get_functiondef('portal_private.library_reference(uuid,uuid,jsonb)'::regprocedure);
begin
  for patch in select * from (values
    ('c.serial::text = term or c."bookNumber" = term','coalesce(c."bookNumber",c.serial::text) = term'),
    ('m.status_rank, (m.c).serial','m.status_rank,portal_private.library_number_parts(coalesce((m.c)."bookNumber",(m.c).serial::text))'),
    ('p.status_rank,(p.c).serial','p.status_rank,portal_private.library_number_parts(coalesce((p.c)."bookNumber",(p.c).serial::text))')
  ) as patches(anchor,replacement)
  loop
    if cardinality(string_to_array(definition,patch.anchor))<>2 then
      raise exception 'Unexpected reference display-number definition: %',patch.anchor;
    end if;
    definition:=replace(definition,patch.anchor,patch.replacement);
  end loop;
  execute definition;
end;
$reference$;

-- Existing copies queue deferred FK checks until commit. Finish all table DDL
-- before this backfill, using the executor's policies for both tables.
set local role portal_foundation_executor;
insert into portal_private.library_number_slots(project_id,base_number,suffix,book_id)
  select project_id,coalesce(copy_base_serial,serial),coalesce(copy_index,0),
         case when deleted_at is null then id end
    from portal_private.library_books;

reset role;
revoke create on schema portal_private from portal_foundation_executor,portal_library_reference_reader;
grant portal_foundation_executor,portal_library_reference_reader to current_user with inherit false,set false;
commit;
