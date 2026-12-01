begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- A delete permission covers all catalogue origins. Keep the existing write
-- lock, delete permission, revision check, open-loan guard and soft deletion.
do $archive$
declare
  definition text := replace(
    pg_get_functiondef('portal_private.library_command(uuid,uuid,uuid,jsonb)'::regprocedure), E'\r\n', E'\n'
  );
  origin_guard constant text := $origin$      if not exists (select from portal_private.library_requests r
          where r.project_id = project and r.book_id = copy.id and r.operation = 'create') then
        raise exception using errcode = '23514', message = 'library_original_book';
      end if;
$origin$;
  normalized_guard constant text := replace(origin_guard, E'\r\n', E'\n');
begin
  if cardinality(string_to_array(definition,normalized_guard))<>2 then
    raise exception 'unexpected library delete origin guard';
  end if;
  execute replace(definition,normalized_guard,'');
end;
$archive$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
