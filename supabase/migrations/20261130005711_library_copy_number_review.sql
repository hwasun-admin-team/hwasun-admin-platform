begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Compare a supplied batch in one transaction via the existing (project_id, serial) key.
-- No catalog pagination, loans, or borrower metadata are needed for this task.
create function portal_private.library_copy_number_review(project uuid, actor uuid, serials integer[])
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $review$
begin
  perform portal_private.inventory_lock(project,actor,false);
  if serials is null or cardinality(serials) not between 1 and 1000 or array_ndims(serials) <> 1
      or exists (select from unnest(serials) as n(number) where n.number is null or n.number <= 0) then
    raise exception using errcode = '22023', message = 'library_invalid_number_batch';
  end if;

  return jsonb_build_object('copies',coalesce((
    select jsonb_agg(jsonb_build_object('serial',b.serial,'title',b.title,'barcode',b.barcode,
      'verified',b.verified_at is not null) order by b.serial)
    from (select distinct n.number from unnest(serials) as n(number)) wanted
    join portal_private.library_books b on b.project_id=project and b.serial=wanted.number
    where b.deleted_at is null
  ),'[]'::jsonb));
end;
$review$;

create function public.portal_library_copy_number_review_v1(p_project_id uuid,p_expected_actor_id uuid,p_serials integer[])
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_copy_number_review(p_project_id,p_expected_actor_id,p_serials)
$$;

revoke all on function portal_private.library_copy_number_review(uuid,uuid,integer[]),
  public.portal_library_copy_number_review_v1(uuid,uuid,integer[]) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_copy_number_review(uuid,uuid,integer[]),
  public.portal_library_copy_number_review_v1(uuid,uuid,integer[]) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;
