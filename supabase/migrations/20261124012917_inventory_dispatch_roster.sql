begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Extend just the dispatch branch of the existing writer. Its project lock,
-- recipient permission, original request, stock check and movement audit cover
-- both methods. Replacing the same function preserves its owner and grants.
do $migration$
declare
  original text := pg_get_functiondef('portal_private.inventory_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  qr_guard text := $old$  if not portal_private.ops_keys(p_command,array['type','id','date','itemId','expectedItemRevision','recipientToken','quantity','reason']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_uuid(p_command->'itemId') and portal_private.ops_uuid(p_command->'recipientToken') and portal_private.ops_integer(p_command->'expectedItemRevision',1,1000000),false) then raise exception using errcode='22023',message='invalid inventory dispatch';end if;$old$;
  dispatch_guard text := $new$  if (p_command ? 'recipientId') = (p_command ? 'recipientToken')
    or not portal_private.ops_keys(p_command - 'recipientToken' - 'recipientId',
      array['type','id','date','itemId','expectedItemRevision','quantity','reason'])
    or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_uuid(p_command->'itemId')
      and portal_private.ops_uuid(coalesce(p_command->'recipientId',p_command->'recipientToken'))
      and portal_private.ops_integer(p_command->'expectedItemRevision',1,1000000),false) then
    raise exception using errcode='22023',message='invalid inventory dispatch';
  end if;$new$;
  qr_lookup text := $old$  select learner_id into learner from public.portal_inventory_recipient_qr where project_id=p_project and token=(p_command->>'recipientToken')::uuid and active;
  if learner is null or portal_private.inventory_recipient(p_project,learner) is null then raise exception using errcode='23514',message='inventory recipient QR unavailable';end if;$old$;
  dispatch_lookup text := $new$  if p_command ? 'recipientId' then
    learner := (p_command->>'recipientId')::uuid;
    if portal_private.inventory_recipient(p_project,learner) is null then
      raise exception using errcode='23514',message='inventory roster recipient unavailable';
    end if;
  else
    select learner_id into learner from public.portal_inventory_recipient_qr
      where project_id=p_project and token=(p_command->>'recipientToken')::uuid and active;
    if learner is null or portal_private.inventory_recipient(p_project,learner) is null then
      raise exception using errcode='23514',message='inventory recipient QR unavailable';
    end if;
  end if;$new$;
begin
  if cardinality(string_to_array(original,qr_guard)) <> 2 or cardinality(string_to_array(original,qr_lookup)) <> 2 then
    raise exception 'unexpected existing inventory dispatch implementation';
  end if;
  execute replace(replace(original,qr_guard,dispatch_guard),qr_lookup,dispatch_lookup);
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
