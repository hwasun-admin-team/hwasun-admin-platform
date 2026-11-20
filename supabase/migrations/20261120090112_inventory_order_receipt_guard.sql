-- All inventory and legacy operations writers hold the existing project advisory
-- transaction lock before touching the ledger. Enforce the order balance inside
-- that transaction, after idempotent replays and before a new receipt commits.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_foundation_executor;

create function portal_private.inventory_po_terms(p_note text) returns jsonb
language plpgsql immutable strict security invoker set search_path='' as $$
declare
  header text := split_part(p_note,E'\n',1);
  terms jsonb;
begin
  if left(header,10) not in ('HEDU-PO/1 ','HEDU-PO!1 ') then return null; end if;
  begin
    terms := substring(header from 11)::jsonb;
  exception when invalid_text_representation then return null;
  end;
  if not coalesce(portal_private.ops_uuid(terms->'id') and portal_private.ops_uuid(terms->'itemId')
     and portal_private.ops_integer(terms->'quantity',1,1000000)
     and portal_private.ops_text(terms->'vendor',200,true)
     and portal_private.ops_text(terms->'memo',1000)
     and portal_private.ops_date(terms->'orderedOn') and portal_private.ops_date(terms->'dueOn',true)
     and ((terms->>'dueOn')='' or (terms->>'dueOn') >= (terms->>'orderedOn'))
     and (not (terms ? 'itemName') or portal_private.ops_text(terms->'itemName',200))
     and (not (terms ? 'spec') or portal_private.ops_text(terms->'spec',200))
     and (not (terms ? 'unit') or portal_private.ops_text(terms->'unit',30)), false) then return null; end if;
  return terms;
end;
$$;

-- A part UUID shares its first 96 bits with the order and differs in its last
-- 32 bits. Use the ledger PK range so ordinary project receipts are never parsed.
create function portal_private.inventory_po_received(p_project uuid,p_order uuid,p_item uuid,p_exclude_purchase uuid default null)
returns bigint language sql stable security invoker set search_path='' set row_security=on as $$
  select coalesce(sum((line->>'quantity')::bigint),0)::bigint
  from public.portal_operations_records r cross join lateral jsonb_array_elements(r.data->'lines') line
  where r.project_id=p_project and r.entity='purchase' and not r.inventory_voided
    and r.id between (left(p_order::text,28)||'00000000')::uuid and (left(p_order::text,28)||'ffffffff')::uuid
    and r.id<>p_order and r.id is distinct from p_exclude_purchase
    and portal_private.inventory_po_terms(r.data->>'notes') @> jsonb_build_object('id',p_order,'itemId',p_item)
    and not exists (select 1 from jsonb_array_elements(r.data->'lines') other where other->>'itemId' is distinct from p_item::text);
$$;

-- Compare the package measures wherever printed (name or specification), the
-- remaining specification options, and the separate inventory unit. Retain
-- paper grammage and model suffixes as options instead of treating them as pack counts.
create function portal_private.inventory_po_pack_key(p_name text,p_spec text) returns jsonb
language plpgsql immutable strict security invoker set search_path='' as $$
declare
  n constant text := '[0-9]+(?:[.,][0-9]+)?';
  u constant text := '개입|매입|장입|입|개|매|장|권|롤|봉|병|팩|통|박스|세트|묶음|포|캡슐|정|티백|스틱|킬로그램|밀리리터|리터|그램|kg|mg|ml|g|l';
  measure constant text := n||'\s*(?:'||u||')(?:\s*(?:묶음|포장))?';
  multiplier constant text := '[x×*]\s*'||n||'(?:\s*(?:'||u||'))?';
  pattern constant text := '\(\s*(?:'||multiplier||'|[0-9]+)\s*\)|'||multiplier||'|'||measure;
  source text; raw_token text; prefix text; following text; factor numeric; token text[];
  start_pos int; end_pos int; cursor_pos int; option_start int;
  spec_options text := ''; measures jsonb := '{}'::jsonb; dimension text;
begin
  for field in 1..2 loop
    source := normalize(case when field=1 then p_name else p_spec end,NFKC);
    cursor_pos := 1; option_start := 1;
    loop
      start_pos := regexp_instr(source,pattern,cursor_pos,1,0,'i');
      exit when start_pos=0;
      end_pos := regexp_instr(source,pattern,cursor_pos,1,1,'i');
      prefix := left(source,start_pos-1); following := substring(source from end_pos);
      raw_token := substring(source from start_pos for end_pos-start_pos);
      cursor_pos := end_pos;
      if following ~ '^[[:alpha:]가-힣]' and following !~* '^x\s*[0-9]'
        or (prefix ~ '(^|[^A-Za-z0-9])[A-Z]{1,3}$' and raw_token ~* '^[0-9]+[a-z]+$')
        or (raw_token ~* '^[0-9]+([.,][0-9]+)?\s*(g|그램)' and prefix ~* '(^|\s)[AB](10|[0-9])\s*$')
        or (raw_token ~* '^x' and prefix ~ '[A-Za-z]$' and prefix !~* '[0-9]\s*(mg|kg|ml|g|l)$')
      then continue; end if;
      raw_token := translate(lower(regexp_replace(raw_token,'[[:space:]()\[\]]','','g')),'×*','xx');
      raw_token := regexp_replace(raw_token,'([0-9]),(?=[0-9]{3}(?![0-9]))','\1','g');
      token := regexp_match(raw_token,'^(x?)([0-9]+(?:\.[0-9]+)?)(.*)$');
      if token is null then continue; end if;
      dimension := coalesce(nullif(regexp_replace(token[3],'(포장|묶음)$',''),''),token[3]);
      factor := case when dimension in ('kg','킬로그램') then 1000000
                     when dimension in ('g','그램','l','리터') then 1000 else 1 end;
      dimension := case when dimension in ('kg','킬로그램','g','그램','mg') then 'weight'
                        when dimension in ('l','리터','ml','밀리리터') then 'volume'
                        when dimension in ('개','개입') then '입'
                        when dimension in ('장','장입','매입') then '매' else dimension end;
      if token[1]='x' then dimension := 'multiplier:'||dimension;
      elsif dimension='' then dimension := 'printed-number'; end if;
      measures := measures || jsonb_build_object(dimension||'='||trim_scale(token[2]::numeric*factor)::text,true);
      if field=2 then
        spec_options := spec_options||substring(source from option_start for start_pos-option_start);
        option_start := end_pos;
      end if;
    end loop;
    if field=2 then spec_options := spec_options||substring(source from option_start); end if;
  end loop;
  return jsonb_build_array(translate(lower(regexp_replace(spec_options,'[[:space:]()\[\]]','','g')),'×*','xx'),measures);
end;
$$;

create function portal_private.inventory_po_guard_purchase() returns trigger
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare
  terms jsonb := portal_private.inventory_po_terms(new.data->>'notes');
  old_terms jsonb; item_data jsonb; order_id uuid; target_item_id uuid; sealed text;
  total bigint; old_quantity bigint := 0; new_quantity bigint;
begin
  if tg_op='UPDATE' then
    if new.inventory_voided then return new; end if;
    old_terms := portal_private.inventory_po_terms(old.data->>'notes');
    if old_terms is distinct from terms then
      raise exception using errcode='23514',message='inventory order receipt terms are immutable';
    end if;
  end if;
  if terms is null then
    -- Only typed PO envelopes occupy this namespace. Ordinary free-text receipts
    -- (including historical memos) keep the legacy purchase contract.
    if (tg_op='INSERT' or new.data->>'notes' is distinct from old.data->>'notes')
       and (new.data->>'notes') ~ '^HEDU-PO[/!]1 [[:space:]]*[{]' then
      raise exception using errcode='23514',message='invalid inventory order receipt terms';
    end if;
    return new;
  end if;

  order_id := (terms->>'id')::uuid; target_item_id := (terms->>'itemId')::uuid;
  if left(new.id::text,28)<>left(order_id::text,28) or new.id=order_id
    or jsonb_array_length(new.data->'lines')=0
    or exists(select 1 from jsonb_array_elements(new.data->'lines') l where l->>'itemId' is distinct from target_item_id::text) then
    raise exception using errcode='23514',message='inventory order receipt identity or item mismatch';
  end if;

  if tg_op='INSERT' then
    select i.note into sealed from public.portal_inventory_reorder_intents i
      where i.project_id=new.project_id and i.item_id=target_item_id and i.status='ordered';
    if left(sealed,10) is distinct from 'HEDU-PO!1 ' or portal_private.inventory_po_terms(sealed) is distinct from terms then
      raise exception using errcode='40001',message='inventory order is not current and sealed';
    end if;
    select r.data into item_data from public.portal_operations_records r
      where r.project_id=new.project_id and r.entity='item' and r.id=target_item_id;
    if item_data is null or not (item_data->>'active')::boolean
       or btrim(coalesce(terms->>'unit',item_data->>'unit')) is distinct from btrim(item_data->>'unit')
       or portal_private.inventory_po_pack_key(coalesce(terms->>'itemName',item_data->>'name'),coalesce(terms->>'spec',item_data->>'spec'))
          is distinct from portal_private.inventory_po_pack_key(item_data->>'name',item_data->>'spec') then
      raise exception using errcode='23514',message='inventory order packaging or unit mismatch';
    end if;
  else
    select sum((l->>'quantity')::bigint) into old_quantity from jsonb_array_elements(old.data->'lines') l;
  end if;

  select sum((l->>'quantity')::bigint) into new_quantity from jsonb_array_elements(new.data->'lines') l;
  if new_quantity>old_quantity then
    total := portal_private.inventory_po_received(new.project_id,order_id,target_item_id,new.id)+new_quantity;
    if total>(terms->>'quantity')::numeric then
      raise exception using errcode='23514',message='inventory order receipt exceeds ordered quantity';
    end if;
  end if;
  return new;
end;
$$;

create trigger inventory_po_guard_purchase before insert or update of data,inventory_voided on public.portal_operations_records
for each row when (new.entity='purchase') execute function portal_private.inventory_po_guard_purchase();

alter function portal_private.inventory_po_terms(text) owner to portal_foundation_executor;
alter function portal_private.inventory_po_received(uuid,uuid,uuid,uuid) owner to portal_foundation_executor;
alter function portal_private.inventory_po_pack_key(text,text) owner to portal_foundation_executor;
alter function portal_private.inventory_po_guard_purchase() owner to portal_foundation_executor;
set local role portal_foundation_executor;
revoke all on function portal_private.inventory_po_terms(text),portal_private.inventory_po_received(uuid,uuid,uuid,uuid),
  portal_private.inventory_po_pack_key(text,text),portal_private.inventory_po_guard_purchase()
  from public,anon,authenticated,service_role;
reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
