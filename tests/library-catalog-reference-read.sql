-- Run in a READ ONLY transaction as the fixture administrator. The outer
-- runner supplies the two tester emails and the independently identified projects.
do $check$
declare
  source_id uuid := current_setting('catalog_check.source_id')::uuid;
  sandbox_id uuid := current_setting('catalog_check.sandbox_id')::uuid;
  tester uuid;
  peer uuid;
  other_sandbox uuid;
  expected uuid[];
  seen uuid[] := '{}';
  book_fields text[] := array['id','serial','title','author','publisher','note','barcode','verified',
                              'loaned','revision','quick','needsInfo','manuallyAdded'];
  page jsonb;
  item jsonb;
  first_item jsonb;
  detail jsonb;
  query jsonb;
  sql_to_deny text;
  scanned_pages integer := 0;
  previous_serial integer := 0;
  practice_access jsonb;
begin
  if current_setting('transaction_read_only') <> 'on' then raise exception 'read only transaction required'; end if;
  select u.id into strict tester from auth.users u join portal_private.inventory_tester_accounts t on t.user_id=u.id
    where u.email=current_setting('catalog_check.tester_email') and t.project_id=sandbox_id;
  select u.id,t.project_id into strict peer,other_sandbox from auth.users u
    join portal_private.inventory_tester_accounts t on t.user_id=u.id where u.email=current_setting('catalog_check.peer_email');
  if peer=tester or source_id=sandbox_id then raise exception 'expected separate actors and catalogues'; end if;
  select array_agg(id order by serial) into expected from portal_private.library_books
    where project_id=source_id and deleted_at is null;
  if coalesce(cardinality(expected),0)=0 then raise exception 'expected operational books'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',tester::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',tester,'role','authenticated')::text,true);
  if (public.portal_library_catalog_source_v1(sandbox_id,tester)->'enabled') is distinct from 'true'::jsonb then
    raise exception 'assigned catalog source is unavailable'; end if;
  loop
    page := public.portal_library_reference_v1(sandbox_id,tester,jsonb_build_object(
      'kind','list','limit',100,'offset',cardinality(seen),'sort','serial','status','all'));
    if (page->>'total')::int is distinct from cardinality(expected)
       or (page#>>'{counts,all}')::int is distinct from cardinality(expected)
       or jsonb_typeof(page->'books') is distinct from 'array'
       or jsonb_array_length(page->'books') <> least(100,cardinality(expected)-cardinality(seen))
       or (page - array['total','counts','books']) <> '{}'::jsonb then
      raise exception 'operational catalogue pagination or total mismatch';
    end if;
    if jsonb_array_length(page->'books')=0 then exit; end if;
    scanned_pages := scanned_pages+1;
    for item in select value from jsonb_array_elements(page->'books') loop
      if not (item ?& book_fields)
         or (item-(book_fields || array['bookNumber','kdcClassification'])) <> '{}'::jsonb
         or (item->'kdcClassification' is not null and item->'kdcClassification' <> 'null'::jsonb and (
           jsonb_typeof(item->'kdcClassification') is distinct from 'string' or (
             item->>'kdcClassification' not in ('기타1','기타2')
             and item->>'kdcClassification' !~ '^[0-9]{3}([.][0-9]{1,16})?
        raise exception 'reference page contained an unexpected field or order'; end if;
      previous_serial := (item->>'serial')::int;
      seen := array_append(seen,(item->>'id')::uuid);
      first_item := coalesce(first_item,item);
    end loop;
  end loop;
  if seen is distinct from expected then raise exception 'projected copies differ from the operational catalogue'; end if;
  detail := public.portal_library_reference_v1(sandbox_id,tester,jsonb_build_object('kind','book','id',first_item->>'id'));
  if detail is distinct from jsonb_build_object('book', first_item,'history','[]'::jsonb) then
    raise exception 'unexpected reference detail or loan history'; end if;
  -- Serials identify physical copies even if several titles or ISBNs coincide.
  -- Query a unique *title* in the synthetic test as separate coverage.
  page := public.portal_library_reference_v1(sandbox_id,tester,
    jsonb_build_object('kind','list','search',first_item->>'serial','limit',100,'sort','serial'));
  if not (page->'books' @> jsonb_build_array(jsonb_build_object('id',first_item->>'id'))) then
    raise exception 'copy number search did not find its catalogue record'; end if;
  page := public.portal_library_reference_v1(sandbox_id,tester,
    jsonb_build_object('kind','list','search',gen_random_uuid()::text));
  if page->>'total' is distinct from '0' or page->'books' is distinct from '[]'::jsonb then
    raise exception 'nonmatching search did not restrict the catalogue'; end if;

  foreach query in array array[
    '{"kind":"borrowers"}'::jsonb,'{"kind":"labels"}'::jsonb,
    jsonb_build_object('kind','list','sourceProjectId',source_id),
    jsonb_build_object('kind','book','id',first_item->>'id','op','edit')
  ] loop
    begin
      perform public.portal_library_reference_v1(sandbox_id,tester,query);
      raise exception 'unexpected reference operation accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  -- All commands here must fail authorization *before* the read-only database
  -- rejects an attempted write. A 25006 read-only error fails the test.
  foreach sql_to_deny in array array[
    format('select public.portal_library_catalog_source_v1(%L,%L)',source_id,tester),
    format('select public.portal_library_reference_v1(%L,%L,%L)',source_id,tester,'{"kind":"list"}'),
    format('select public.portal_library_reference_v1(%L,%L,%L)',sandbox_id,peer,'{"kind":"list"}'),
    format('select public.portal_library_catalog_v1(%L,%L,%L)',source_id,tester,'{}'),
    format('select public.portal_library_read_v1(%L,%L,%L)',source_id,tester,'{"kind":"borrowers"}'),
    format('select public.portal_inventory_read_v1(%L,%L)',source_id,tester),
    format('select public.portal_library_command_v1(%L,%L,gen_random_uuid(),%L)',source_id,tester,
      jsonb_build_object('op','return','id',first_item->>'id','revision',first_item->'revision')),
    'select id from portal_private.library_books limit 1',
    'select borrower_id from portal_private.library_loans limit 1',
    'select user_id from portal_private.library_catalog_reference_grants limit 1'
  ] loop
    begin
      execute sql_to_deny;
      raise exception 'unexpected access to source, private data, or another actor';
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',peer,'role','authenticated')::text,true);
  if (public.portal_library_catalog_source_v1(other_sandbox,peer)->'enabled') is distinct from 'false'::jsonb then
    raise exception 'second practice account unexpectedly received a source'; end if;
  begin
    perform public.portal_library_reference_v1(other_sandbox,peer,'{"kind":"list"}');
    raise exception 'second practice account was able to browse the operational catalogue';
  exception when insufficient_privilege then null; end;
  practice_access := public.portal_role_page_read_v5(other_sandbox,peer);
  if practice_access->>'projectId' is distinct from other_sandbox::text
     or practice_access->>'workScope' is distinct from 'library-inventory'
     or not ((practice_access->'allowedPages') @> '["operations-inventory"]'::jsonb) then
    raise exception 'second tester lost sandbox access'; end if;
  reset role;
  perform set_config('catalog_check.result',jsonb_build_object('source_copies',cardinality(expected),
    'unique_projected_copies',cardinality(seen),'nonempty_pages',scanned_pages,
    'reference_detail_checked',true,'source_writes_denied',true,'peer_practice_scope_checked',true)::text,true);
end
$check$;

           )))
         or item->>'note' is distinct from '' or (item->>'serial')::int <= previous_serial then
        raise exception 'reference page contained an unexpected field or order'; end if;
      previous_serial := (item->>'serial')::int;
      seen := array_append(seen,(item->>'id')::uuid);
      first_item := coalesce(first_item,item);
    end loop;
  end loop;
  if seen is distinct from expected then raise exception 'projected copies differ from the operational catalogue'; end if;
  detail := public.portal_library_reference_v1(sandbox_id,tester,jsonb_build_object('kind','book','id',first_item->>'id'));
  if detail is distinct from jsonb_build_object('book', first_item,'history','[]'::jsonb) then
    raise exception 'unexpected reference detail or loan history'; end if;
  -- Serials identify physical copies even if several titles or ISBNs coincide.
  -- Query a unique *title* in the synthetic test as separate coverage.
  page := public.portal_library_reference_v1(sandbox_id,tester,
    jsonb_build_object('kind','list','search',first_item->>'serial','limit',100,'sort','serial'));
  if not (page->'books' @> jsonb_build_array(jsonb_build_object('id',first_item->>'id'))) then
    raise exception 'copy number search did not find its catalogue record'; end if;
  page := public.portal_library_reference_v1(sandbox_id,tester,
    jsonb_build_object('kind','list','search',gen_random_uuid()::text));
  if page->>'total' is distinct from '0' or page->'books' is distinct from '[]'::jsonb then
    raise exception 'nonmatching search did not restrict the catalogue'; end if;

  foreach query in array array[
    '{"kind":"borrowers"}'::jsonb,'{"kind":"labels"}'::jsonb,
    jsonb_build_object('kind','list','sourceProjectId',source_id),
    jsonb_build_object('kind','book','id',first_item->>'id','op','edit')
  ] loop
    begin
      perform public.portal_library_reference_v1(sandbox_id,tester,query);
      raise exception 'unexpected reference operation accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  -- All commands here must fail authorization *before* the read-only database
  -- rejects an attempted write. A 25006 read-only error fails the test.
  foreach sql_to_deny in array array[
    format('select public.portal_library_catalog_source_v1(%L,%L)',source_id,tester),
    format('select public.portal_library_reference_v1(%L,%L,%L)',source_id,tester,'{"kind":"list"}'),
    format('select public.portal_library_reference_v1(%L,%L,%L)',sandbox_id,peer,'{"kind":"list"}'),
    format('select public.portal_library_catalog_v1(%L,%L,%L)',source_id,tester,'{}'),
    format('select public.portal_library_read_v1(%L,%L,%L)',source_id,tester,'{"kind":"borrowers"}'),
    format('select public.portal_inventory_read_v1(%L,%L)',source_id,tester),
    format('select public.portal_library_command_v1(%L,%L,gen_random_uuid(),%L)',source_id,tester,
      jsonb_build_object('op','return','id',first_item->>'id','revision',first_item->'revision')),
    'select id from portal_private.library_books limit 1',
    'select borrower_id from portal_private.library_loans limit 1',
    'select user_id from portal_private.library_catalog_reference_grants limit 1'
  ] loop
    begin
      execute sql_to_deny;
      raise exception 'unexpected access to source, private data, or another actor';
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',peer,'role','authenticated')::text,true);
  if (public.portal_library_catalog_source_v1(other_sandbox,peer)->'enabled') is distinct from 'false'::jsonb then
    raise exception 'second practice account unexpectedly received a source'; end if;
  begin
    perform public.portal_library_reference_v1(other_sandbox,peer,'{"kind":"list"}');
    raise exception 'second practice account was able to browse the operational catalogue';
  exception when insufficient_privilege then null; end;
  practice_access := public.portal_role_page_read_v5(other_sandbox,peer);
  if practice_access->>'projectId' is distinct from other_sandbox::text
     or practice_access->>'workScope' is distinct from 'library-inventory'
     or not ((practice_access->'allowedPages') @> '["operations-inventory"]'::jsonb) then
    raise exception 'second tester lost sandbox access'; end if;
  reset role;
  perform set_config('catalog_check.result',jsonb_build_object('source_copies',cardinality(expected),
    'unique_projected_copies',cardinality(seen),'nonempty_pages',scanned_pages,
    'reference_detail_checked',true,'source_writes_denied',true,'peer_practice_scope_checked',true)::text,true);
end
$check$;
