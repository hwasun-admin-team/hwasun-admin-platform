begin;

-- Once most of a shelf is checked, finding the next missing copy should still
-- be an ordered index lookup, including at the end of the project catalogue.
create index library_unverified_by_serial on portal_private.library_books (project_id, serial)
  where verified_at is null;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.library_walk(project uuid, actor uuid, after_serial integer, request_id uuid, cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $walk$
declare
  verifying boolean := cmd is not null and cmd <> 'null'::jsonb;
  next_book jsonb;
begin
  perform portal_private.inventory_lock(project, actor, verifying);
  if after_serial is null or after_serial < 0 or verifying <> (request_id is not null) then
    raise exception using errcode = '22023', message = 'library_invalid_walk';
  end if;

  if verifying then
    if cmd->>'op' is distinct from 'verify' or portal_private.ops_uuid(cmd->'id') is not true then
      raise exception using errcode = '22023', message = 'library_invalid_walk';
    end if;
    if not exists (select from portal_private.library_books b
        where b.project_id = project and b.serial = after_serial and b.id = (cmd->>'id')::uuid) then
      raise exception using errcode = '40001', message = 'library_walk_target_changed';
    end if;
    -- Share the single-copy revision, shared-barcode consent and replay rules.
    perform portal_private.library_command(project, actor, request_id, cmd);
  end if;

  select to_jsonb(c) - 'project_id' into next_book from portal_private.library_catalog c
    where c.project_id = project and not c.verified and c.serial > after_serial
    order by c.serial limit 1;
  return jsonb_build_object('book', next_book);
end;
$walk$;

create function public.portal_library_walk_v1(p_project_id uuid, p_expected_actor_id uuid, p_after_serial integer,
  p_request_id uuid, p_command jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_walk(p_project_id, p_expected_actor_id, p_after_serial, p_request_id, p_command);
$$;

revoke all on function portal_private.library_walk(uuid,uuid,integer,uuid,jsonb),
  public.portal_library_walk_v1(uuid,uuid,integer,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function portal_private.library_walk(uuid,uuid,integer,uuid,jsonb),
  public.portal_library_walk_v1(uuid,uuid,integer,uuid,jsonb) to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
