begin;

-- A per-copy library QR can identify a physical book with no publisher barcode.
-- Keep publisher barcodes valid and attached only to confirmed books.
alter table portal_private.library_books
  drop constraint library_books_check,
  add constraint library_barcode_requires_verification check (barcode is null or verified_at is not null);

alter table portal_private.library_catalog_reference_grants
  add column can_inspect boolean not null default false;

-- Share the tester assignment lock so withdrawal of an inspection grant and a
-- scan of that shelf cannot commit in reverse order. Reissue grants on reassignment.
create function portal_private.library_inspection_grant_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(old.sandbox_project_id::text,0));
  if tg_op = 'DELETE' then return old; end if;
  if (new.user_id,new.sandbox_project_id,new.source_project_id)
      is distinct from (old.user_id,old.sandbox_project_id,old.source_project_id) then
    raise exception using errcode='23514', message='revoke and reissue a library catalog grant to change its scope';
  end if;
  return new;
end;
$$;
create trigger library_inspection_grant_guard before update or delete on portal_private.library_catalog_reference_grants
  for each row execute function portal_private.library_inspection_grant_guard();
revoke all on function portal_private.library_inspection_grant_guard() from public, anon, authenticated, service_role;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.library_catalog_source(sandbox uuid, expected_actor uuid) returns jsonb
language sql stable security definer set search_path = '' set row_security = on as $$
  select jsonb_build_object('enabled',s.source_id is not null, 'canInspect',coalesce(g.can_inspect,false),
    'inspectionProjectId',case when g.can_inspect then s.source_id end)
  from (select portal_private.library_reference_source_id(sandbox,expected_actor) as source_id) s
  left join portal_private.library_catalog_reference_grants g
    on g.user_id=expected_actor and g.sandbox_project_id=sandbox and g.source_project_id=s.source_id
$$;

create function portal_private.library_inspect_qr(sandbox uuid, expected_actor uuid, qr text) returns jsonb
language plpgsql volatile security definer set search_path = '' set row_security = on as $$
declare
  source_id uuid;
  parts text[];
  copy portal_private.library_books%rowtype;
begin
  -- A verified tester identity and a live grant are required on every request.
  source_id := portal_private.library_reference_source_id(sandbox,expected_actor);
  if source_id is null then
    raise exception using errcode='42501', message='library_inspection_permission_required';
  end if;
  perform portal_private.inventory_actor_lock(sandbox,true);
  if not exists (select from portal_private.library_catalog_reference_grants g where g.user_id=expected_actor
      and g.sandbox_project_id=sandbox and g.source_project_id=source_id and g.can_inspect) then
    raise exception using errcode='42501', message='library_inspection_permission_required';
  end if;

  parts := string_to_array(lower(btrim(qr)),':');
  if cardinality(parts) is distinct from 6 or parts[1:4] <> array['hwasun','library','v1','book']
      or parts[5] <> source_id::text or portal_private.ops_uuid(to_jsonb(parts[6])) is not true then
    raise exception using errcode='22023', message='library_invalid_inspection_qr';
  end if;

  select * into copy from portal_private.library_books
    where project_id=source_id and id=parts[6]::uuid and deleted_at is null for update;
  if not found then raise exception using errcode='22023', message='library_book_unavailable'; end if;

  -- Repeated scans, including simultaneous scans of the same copy, preserve
  -- the first confirmation, revision, audit entry and any existing barcode.
  if copy.verified_at is null then
    update portal_private.library_books set verified_at=clock_timestamp(), revision=revision+1
      where project_id=source_id and id=copy.id;
    insert into portal_private.library_requests(project_id,actor_id,request_id,operation,command_hash,book_id)
      values(source_id,expected_actor,gen_random_uuid(),'verify',sha256(convert_to(array_to_string(parts,':'),'UTF8')),copy.id);
  end if;
  return jsonb_build_object('id',copy.id,'serial',copy.serial,'title',copy.title,'alreadyVerified',copy.verified_at is not null);
end;
$$;

create function public.portal_library_inspect_qr_v1(p_project_id uuid,p_expected_actor_id uuid,p_qr text) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_inspect_qr(p_project_id,p_expected_actor_id,p_qr)
$$;
revoke all on function portal_private.library_inspect_qr(uuid,uuid,text),
  public.portal_library_inspect_qr_v1(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function portal_private.library_inspect_qr(uuid,uuid,text),
  public.portal_library_inspect_qr_v1(uuid,uuid,text) to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;
