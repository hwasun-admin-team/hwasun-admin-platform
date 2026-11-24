begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Keep the existing request replay, label validation, receipt and audit path.
-- The receiver already updates an item and its category in one revision when
-- given an item object. Construct that object from the resolved server record.
do $migration$
declare
  original text := pg_get_functiondef('portal_private.inventory_field_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  old_keys text := $old$portal_private.ops_keys(line,array['itemId','expectedItemRevision','item','category','quantity','unitPrice','code','kind'])$old$;
  new_keys text := $new$portal_private.ops_keys(line-'correctedName',array['itemId','expectedItemRevision','item','category','quantity','unitPrice','code','kind'])$new$;
  old_line text := $old$   lines:=lines||jsonb_build_array(line-'code'-'kind');$old$;
  new_line text := $new$   if line ? 'correctedName' then
    if resolved->>'kind' is distinct from 'item' or line->'item' is distinct from 'null'::jsonb then
     raise exception using errcode='22023',message='quick name correction requires a registered item';
    end if;
    if not portal_private.inventory_catalog_text(line->'correctedName',200,true)
       or line->>'correctedName' <> portal_private.inventory_catalog_trim(line->>'correctedName')
       or line->>'correctedName' = code or line->>'correctedName' ~ '^미확인 (품명|품목)($| · )' then
     raise exception using errcode='22023',message='quick intake requires a reviewed item name';
    end if;
    if line->'correctedName' is distinct from resolved#>'{item,data,name}' then
     line := jsonb_set(line,'{item}',jsonb_set(resolved#>'{item,data}','{name}',line->'correctedName'));
    end if;
   end if;
   lines:=lines||jsonb_build_array(line-'code'-'kind'-'correctedName');$new$;
begin
  if cardinality(string_to_array(original,old_keys)) <> 2 or cardinality(string_to_array(original,old_line)) <> 2 then
    raise exception 'unexpected existing inventory quick receipt implementation';
  end if;
  execute replace(replace(original,old_keys,new_keys),old_line,new_line);
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
