begin;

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

  -- Reserve the same project lock used by catalog writes before allocating suffixes.
  perform pg_advisory_xact_lock(hashtextextended(source_project::text,0));
  if not exists (
    select from portal_private.library_books b where b.project_id=source_project and b.id=source_book
      and b.serial=139 and b.isbn='9788930232296' and b.deleted_at is null
  ) then return; end if;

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

grant portal_library_reference_reader to current_user with inherit false,set true;
grant create on schema portal_private to portal_library_reference_reader;
set local role portal_library_reference_reader;

-- This updates only the ordering of the existing whitelisted read projection.
-- Environments with the same sort already installed need no SQL replacement.
do $reference_sort$
declare
  definition text := pg_get_functiondef('portal_private.library_reference(uuid,uuid,jsonb)'::regprocedure);
  already_sorted boolean := strpos(definition,'sort_serial')>0;
  change record;
begin
  for change in select * from (values
    ($before$else 1 end as status_rank$before$,
     $after$else 1 end as status_rank,
       case when ordering='serial' then coalesce(split_part(c."bookNumber",'-',1)::integer,c.serial)
         else c.serial end as sort_serial$after$),
    ($before$select m.c, m.status_rank from matches m order by m.status_rank, (m.c).serial$before$,
     $after$select m.c,m.status_rank,m.sort_serial from matches m order by m.status_rank,m.sort_serial,(m.c).serial$after$),
    ($before$else to_jsonb(p.c) end order by p.status_rank,(p.c).serial)$before$,
     $after$else to_jsonb(p.c) end order by p.status_rank,p.sort_serial,(p.c).serial)$after$)
  ) replacements(anchor,replacement)
  loop
    if already_sorted then
      if cardinality(string_to_array(definition,change.replacement))<>2 then
        raise exception 'unexpected existing library reference copy sort';
      end if;
    else
      if cardinality(string_to_array(definition,change.anchor))<>2 then
        raise exception 'unexpected library reference function for copy sort';
      end if;
      definition:=replace(definition,change.anchor,change.replacement);
    end if;
  end loop;
  if not already_sorted then execute definition; end if;
end;
$reference_sort$;

reset role;
revoke create on schema portal_private from portal_library_reference_reader;
grant portal_library_reference_reader to current_user with inherit false,set false;
commit;
