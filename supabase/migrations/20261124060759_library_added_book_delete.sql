begin;

alter table portal_private.library_books add column deleted_at timestamptz;
alter table portal_private.library_requests drop constraint library_requests_operation_check;
alter table portal_private.library_requests add constraint library_requests_operation_check
  check (operation in ('create','verify','unverify','edit','loan','return','delete'));

-- Old and new clients share this view for lists, QR resolution, labels and the shelf walk.
-- A manual registration's provenance survives bibliographic edits. The quick badge also
-- depends on whether the operator still needs to enter an author or publisher.
create or replace view portal_private.library_catalog with (security_invoker = true) as
  select b.project_id, b.id, b.serial, b.title, b.author, b.publisher, b.note, b.barcode,
         b.verified_at is not null as verified, l.id is not null as loaned, b.revision,
         meta.missing as "needsInfo", meta.missing and origin.added as quick, origin.added as "manuallyAdded"
    from portal_private.library_books b
    cross join lateral (values (b.author ~ '^[[:space:]]*$' or b.publisher ~ '^[[:space:]]*$')) meta(missing)
    cross join lateral (select exists (
      select from portal_private.library_requests r
       where r.project_id = b.project_id and r.book_id = b.id and r.operation = 'create'
    ) as added) origin
    left join portal_private.library_loans l on l.project_id = b.project_id and l.book_id = b.id and l.returned_at is null
   where b.deleted_at is null;

grant update (deleted_at) on portal_private.library_books to portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.library_command(project uuid, actor uuid, request uuid, cmd jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' set row_security = on as $write$
declare
  operation text := cmd->>'op';
  fingerprint bytea;
  prior portal_private.library_requests%rowtype;
  copy portal_private.library_books%rowtype;
  result_id uuid;
  recipient uuid;
  code text;
  required_keys text[];
begin
  -- Acquires the same project/authority lock used by recipient edits and QR
  -- revocation. Concurrent readers see a complete committed library operation.
  perform portal_private.inventory_lock(project, actor, true, coalesce(operation = 'loan',false));
  if operation = 'delete' and not portal_private.access_can(project,'inventory','delete') then
    raise exception using errcode = '42501', message = 'library_delete_permission_required';
  end if;
  if request is null or jsonb_typeof(cmd) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'library_invalid_command';
  end if;
  case operation
    when 'create' then required_keys := array['op','title','barcode'];
    when 'verify' then required_keys := array['op','id','revision','barcode'];
    when 'unverify' then required_keys := array['op','id','revision'];
    when 'edit' then required_keys := array['op','id','revision','title','author','publisher','note'];
    when 'return' then required_keys := array['op','id','revision'];
    when 'delete' then required_keys := array['op','id','revision'];
    when 'loan' then
      required_keys := array['op','id','revision',case when cmd ? 'borrowerId' then 'borrowerId' else 'recipientToken' end];
    else raise exception using errcode = '22023', message = 'library_invalid_command';
  end case;
  if operation in ('create','verify') and cmd ? 'allowShared' then
    required_keys := array_append(required_keys,'allowShared');
    if jsonb_typeof(cmd->'allowShared') <> 'boolean' then
      raise exception using errcode = '22023', message = 'library_invalid_shared_flag';
    end if;
  end if;
  if not portal_private.ops_keys(cmd,required_keys)
      or (operation <> 'create' and (portal_private.ops_uuid(cmd->'id') is not true
        or not portal_private.ops_integer(cmd->'revision',1,2147483647)))
      or (operation in ('create','edit') and (portal_private.ops_text(cmd->'title',300,true) is not true
        or (cmd->>'title') ~ '[[:cntrl:]]|^[[:space:]]*$'))
      or (operation = 'edit' and not coalesce(portal_private.ops_text(cmd->'author',200) and
        portal_private.ops_text(cmd->'publisher',200) and portal_private.ops_text(cmd->'note',1000),false))
      or (operation in ('create','verify') and (portal_private.ops_text(cmd->'barcode',160,true) is not true
        or (cmd->>'barcode') ~ '[[:cntrl:]]|^[[:space:]]*$'))
      or (operation = 'loan' and portal_private.ops_uuid(coalesce(cmd->'borrowerId',cmd->'recipientToken')) is not true) then
    raise exception using errcode = '22023', message = 'library_invalid_command';
  end if;

  fingerprint := sha256(convert_to(cmd::text,'UTF8'));
  select * into prior from portal_private.library_requests r
    where r.project_id = project and r.actor_id = actor and r.request_id = request;
  if found then
    if prior.command_hash <> fingerprint then
      raise exception using errcode = '40001', message = 'library_request_conflict';
    end if;
    return jsonb_build_object('id',prior.book_id);
  end if;

  if operation <> 'create' then
    select * into copy from portal_private.library_books b
      where b.project_id = project and b.id = (cmd->>'id')::uuid and b.deleted_at is null for update;
    if not found then raise exception using errcode = '22023', message = 'library_book_unavailable'; end if;
    if copy.revision <> (cmd->>'revision')::integer then
      raise exception using errcode = '40001', message = 'library_revision_conflict';
    end if;
    result_id := copy.id;
  end if;
  if operation in ('create','verify') then
    code := btrim(cmd->>'barcode');
    if operation = 'verify' and copy.verified_at is not null then
      raise exception using errcode = '23514', message = 'library_book_already_verified';
    end if;
    if not coalesce((cmd->>'allowShared')::boolean,false) and exists (
      select from portal_private.library_books b where b.project_id = project and b.barcode = code and b.deleted_at is null
    ) then raise exception using errcode = '23514', message = 'library_shared_barcode'; end if;
  end if;

  case operation
    when 'delete' then
      if not exists (select from portal_private.library_requests r
          where r.project_id = project and r.book_id = copy.id and r.operation = 'create') then
        raise exception using errcode = '23514', message = 'library_original_book';
      end if;
      if exists (select from portal_private.library_loans l
          where l.project_id = project and l.book_id = copy.id and l.returned_at is null) then
        raise exception using errcode = '23514', message = 'library_book_on_loan';
      end if;
      -- Leave the copy, its serial, and its loan/request history intact for audit and replay.
      update portal_private.library_books set deleted_at = clock_timestamp(), revision = revision+1
        where project_id = project and id = copy.id;
    when 'create' then
      insert into portal_private.library_books(project_id,serial,title,barcode,verified_at)
        values (project,(select coalesce(max(b.serial),0)+1 from portal_private.library_books b where b.project_id = project),
                btrim(cmd->>'title'),code,clock_timestamp())
        returning id into result_id;
    when 'verify' then
      update portal_private.library_books set barcode = code, verified_at = clock_timestamp(), revision = revision+1
        where project_id = project and id = copy.id;
    when 'unverify' then
      if copy.verified_at is null then raise exception using errcode = '23514', message = 'library_book_unverified'; end if;
      if exists (select from portal_private.library_loans r where r.project_id = project and r.book_id = copy.id and r.returned_at is null) then
        raise exception using errcode = '23514', message = 'library_book_on_loan';
      end if;
      update portal_private.library_books set barcode = null, verified_at = null, revision = revision+1
        where project_id = project and id = copy.id;
    when 'edit' then
      update portal_private.library_books set title = btrim(cmd->>'title'), author = btrim(cmd->>'author'),
          publisher = btrim(cmd->>'publisher'), note = btrim(cmd->>'note'), revision = revision+1
        where project_id = project and id = copy.id;
    when 'loan' then
      if copy.verified_at is null then raise exception using errcode = '23514', message = 'library_book_unverified'; end if;
      if exists (select from portal_private.library_loans r where r.project_id = project and r.book_id = copy.id and r.returned_at is null) then
        raise exception using errcode = '23514', message = 'library_book_on_loan';
      end if;
      if cmd ? 'borrowerId' then recipient := (cmd->>'borrowerId')::uuid;
      else
        select learner_id into recipient from public.portal_inventory_recipient_qr
          where project_id = project and token = (cmd->>'recipientToken')::uuid and active;
      end if;
      if recipient is null or portal_private.inventory_recipient(project,recipient) is null then
        raise exception using errcode = '23514', message = 'library_borrower_unavailable';
      end if;
      insert into portal_private.library_loans(project_id,book_id,borrower_id) values (project,copy.id,recipient);
      update portal_private.library_books set revision = revision+1 where project_id = project and id = copy.id;
    when 'return' then
      update portal_private.library_loans set returned_at = clock_timestamp()
        where project_id = project and book_id = copy.id and returned_at is null;
      if not found then raise exception using errcode = '23514', message = 'library_no_open_loan'; end if;
      update portal_private.library_books set revision = revision+1 where project_id = project and id = copy.id;
  end case;
  insert into portal_private.library_requests(project_id,actor_id,request_id,operation,command_hash,book_id)
    values (project,actor,request,operation,fingerprint,result_id);
  return jsonb_build_object('id',result_id);
end;
$write$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
