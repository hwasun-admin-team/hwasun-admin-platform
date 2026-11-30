begin;

alter table portal_private.library_books
  add column recheck_reason text,
  add column recheck_note text,
  add constraint library_book_recheck_fields check (
    (recheck_reason is null or recheck_reason in ('barcode','title','author','publisher','classification','location','physical','other'))
    and ((recheck_reason is distinct from 'other' and recheck_note is null)
      or (recheck_reason is not distinct from 'other' and recheck_note is not null and recheck_note = btrim(recheck_note)
        and length(recheck_note) between 1 and 120 and recheck_note !~ '[[:cntrl:]]'))
  );
alter table portal_private.library_requests drop constraint library_requests_operation_check;
alter table portal_private.library_requests add constraint library_requests_operation_check
  check (operation in ('create','verify','unverify','edit','loan','return','delete','condition','correct_loan','correct_return','recheck'));

grant update (recheck_reason,recheck_note) on portal_private.library_books to portal_foundation_executor;

-- General project reads use this catalogue. The separate reference reader
-- projects its existing fixed list of columns without the internal flag or note.
create or replace view portal_private.library_catalog with (security_invoker = true) as
  select b.project_id, b.id, b.serial, b.title, b.author, b.publisher, b.note, b.barcode,
         b.verified_at is not null as verified, l.id is not null as loaned, b.revision,
         meta.missing as "needsInfo", meta.missing and origin.added as quick, origin.added as "manuallyAdded",
         b.classification_code as "classificationCode", b.storage_location as "storageLocation", b.isbn,
         b.copy_condition as "condition", b.recheck_reason as "recheckReason", b.recheck_note as "recheckNote"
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

-- Extend the existing command to share authorization, revision checks and
-- idempotent receipts. The independent flag does not change a loan or a scan.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$  case operation
    when 'create' then required_keys := array['op','title','barcode'];$before$,
      $after$  case operation
    when 'recheck' then required_keys := array['op','id','revision','reason'];
    when 'create' then required_keys := array['op','title','barcode'];$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$  if (operation = 'copy' and portal_private.ops_integer$before$,
      $after$  if operation = 'recheck' then
    if cmd ? 'note' then
      required_keys := array_append(required_keys,'note');
    end if;
    if (cmd->'reason' is distinct from 'null'::jsonb and
          coalesce(cmd->>'reason','') not in ('barcode','title','author','publisher','classification','location','physical','other'))
       or (cmd->>'reason' = 'other' and
          (portal_private.ops_text(cmd->'note',120,true) is not true or cmd->>'note' ~ '[[:cntrl:]]'))
       or (cmd->>'reason' is distinct from 'other' and cmd ? 'note') then
      raise exception using errcode='22023', message='library_invalid_recheck_reason';
    end if;
  end if;
  if (operation = 'copy' and portal_private.ops_integer$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$  case operation
    when 'delete' then
$before$,
      $after$  case operation
    when 'recheck' then
      update portal_private.library_books
        set recheck_reason=cmd->>'reason', recheck_note=btrim(cmd->>'note'), revision=revision+1
        where project_id=project and id=copy.id;
    when 'delete' then
$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$'available','loaned','location-needed')$before$,
      $after$'available','loaned','location-needed','recheck')$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$select c.id,c.serial,c.verified,c.loaned,c."needsInfo",c."condition",$before$,
      $after$select c.id,c.serial,c.verified,c.loaned,c."needsInfo",c."condition",c."recheckReason" is not null as requires_recheck,$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$(wanted_status='location-needed' and location_needed)$before$,
      $after$(wanted_status='location-needed' and location_needed) or (wanted_status='recheck' and requires_recheck)$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$'locationNeeded',count(*) filter (where location_needed),$before$,
      $after$'locationNeeded',count(*) filter (where location_needed), 'recheck',count(*) filter (where requires_recheck),$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$status not in ('all','verified','unverified','available','loaned')$before$,
      $after$status not in ('all','verified','unverified','available','loaned','recheck')$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$'available',count(*) filter (where verified and not loaned),'loaned',count(*) filter (where loaned))$before$,
      $after$'available',count(*) filter (where verified and not loaned),'loaned',count(*) filter (where loaned),
        'recheck',count(*) filter (where "recheckReason" is not null))$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$(status = 'loaned' and c.loaned))$before$,
      $after$(status = 'loaned' and c.loaned) or (status = 'recheck' and c."recheckReason" is not null))$after$)
  ) patches(signature,anchor,replacement)
  loop
    definition:=pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(definition,change.anchor))<>2 then
      raise exception 'unexpected library recheck definition for %',change.signature;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
