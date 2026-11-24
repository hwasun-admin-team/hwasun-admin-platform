begin;

-- Every successful quick receipt records its immutable request in the same
-- transaction as the purchase, label bindings and optional lot dates. A replay
-- returns the existing receipt before it reaches this insert.
create function portal_private.inventory_check_quick_receive_names() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  line jsonb;
  item_name text;
  -- Match String.trim() for names entered on phones and external scanners.
  whitespace constant text := E' \t\n\r\f' || chr(11) ||
    U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  for line in select value from jsonb_array_elements(new.command->'lines')
              where jsonb_typeof(value->'item') = 'object' loop
    item_name := btrim(line#>>'{item,name}', whitespace);
    if item_name is null or item_name = '' or item_name = line->>'code'
       or item_name ~ '^미확인 (품명|품목)($| · )' then
      raise exception using errcode = '22023', message = 'new quick intake item requires a product name';
    end if;
  end loop;
  return new;
end;
$$;

create trigger inventory_check_quick_receive_names before insert on public.portal_inventory_requests
  for each row when (new.command->>'type' = 'quickReceive')
  execute function portal_private.inventory_check_quick_receive_names();
revoke all on function portal_private.inventory_check_quick_receive_names() from public, anon, authenticated, service_role;

commit;
