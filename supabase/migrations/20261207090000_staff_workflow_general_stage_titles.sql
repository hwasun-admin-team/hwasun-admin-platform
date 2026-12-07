begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Update only the fallback used when attaching a fresh general timeline. Map
-- defaults, published procedures and already-attached cases use their saved plan.
do $migration$
declare
  definition text := pg_get_functiondef('portal_private.staff_workflow_attach(uuid,uuid,uuid,jsonb)'::regprocedure);
  label record;
begin
  for label in select * from (values
    ('이번 업무의 기준과 준비 자료 확인', '준비'),
    ('업무 진행과 중간 기록 저장', '진행'),
    ('결과와 필요한 자료 정리', '결과')
  ) as labels(previous_title, new_title)
  loop
    if cardinality(string_to_array(definition, label.previous_title)) <> 2 then
      raise exception 'Unexpected general workflow attachment definition';
    end if;
    definition := replace(definition, label.previous_title, label.new_title);
  end loop;
  execute definition;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
