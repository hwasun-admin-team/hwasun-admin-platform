begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.library_circulation_lookup(project uuid, actor uuid, request uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $lookup$
declare
  receipt_book uuid;
  receipt_operation text;
begin
  -- Wait for circulation writes under the same project lock before reading the receipt.
  perform portal_private.inventory_lock(project,actor,false);
  if not portal_private.access_can(project,'inventory','write') then
    raise exception using errcode = '42501', message = 'inventory permission required';
  end if;
  if request is null then
    raise exception using errcode = '22023', message = 'library_invalid_request';
  end if;

  select r.book_id,r.operation into receipt_book,receipt_operation
  from portal_private.library_requests r
  where r.project_id = project and r.actor_id = actor and r.request_id = request
    and r.operation in ('loan','return','correct_loan','correct_return');

  return jsonb_build_object('projectId',project,'actorId',actor,'requestId',request,
    'id',receipt_book,'operation',receipt_operation);
end;
$lookup$;

create function public.portal_library_circulation_lookup_v1(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_circulation_lookup(p_project_id,p_expected_actor_id,p_request_id)
$$;

revoke all on function portal_private.library_circulation_lookup(uuid,uuid,uuid),
  public.portal_library_circulation_lookup_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_circulation_lookup(uuid,uuid,uuid),
  public.portal_library_circulation_lookup_v1(uuid,uuid,uuid) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;
