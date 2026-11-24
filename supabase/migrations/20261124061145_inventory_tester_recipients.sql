begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;

-- Only a database administrator can allocate these identities to a dedicated test project.
create table portal_private.inventory_tester_recipients (
  project_id uuid not null references portal_private.inventory_tester_projects(project_id) on delete cascade,
  slot smallint not null check (slot between 1 and 9),
  learner_id uuid not null default gen_random_uuid(),
  primary key (project_id, slot),
  unique (project_id, learner_id)
);
alter table portal_private.inventory_tester_recipients enable row level security;
revoke all on portal_private.inventory_tester_recipients from public, anon, authenticated, service_role, portal_foundation_executor;
grant select on portal_private.inventory_tester_recipients to portal_foundation_executor;
create policy inventory_tester_fixture_roster on portal_private.inventory_tester_recipients
  for select to portal_foundation_executor using (portal_private.inventory_tester(project_id));

set local role portal_foundation_executor;
create function portal_private.inventory_fixture_data(p_slot smallint) returns jsonb
language sql immutable strict security invoker set search_path = '' as $$
  select jsonb_build_object('institutionNumber','TEST-' || p_slot, 'name','연습 수령인 ' || p_slot,
    'phone','','guardianName','','guardianPhone','','status','active','notes','');
$$;
create function portal_private.inventory_fixture_matches(p_project uuid, p_id uuid, p_data jsonb) returns boolean
language sql stable security invoker set search_path = '' set row_security = on as $$
  select exists (
    select from portal_private.inventory_tester_recipients r
    where r.project_id = p_project and r.learner_id = p_id and p_data = portal_private.inventory_fixture_data(r.slot)
  );
$$;
create function portal_private.inventory_recipient_access(p_project uuid) returns boolean
language sql stable security invoker set search_path = '' set row_security = on as $$
  select portal_private.access_can(p_project,'learners','read') or portal_private.inventory_tester(p_project);
$$;
create function portal_private.inventory_seed_test_recipients(p_project uuid, p_actor uuid) returns void
language sql volatile security invoker set search_path = '' set row_security = on as $$
  -- Attribute initial creation to the authenticated session, retaining the FK and usual stock triggers.
  insert into public.portal_operations_records (project_id,entity,id,data,revision,updated_by)
    select r.project_id, 'learner', r.learner_id, portal_private.inventory_fixture_data(r.slot), 1, p_actor
    from portal_private.inventory_tester_recipients r where r.project_id = p_project
      and not exists (select from public.portal_operations_records o
        where o.project_id = r.project_id and o.entity = 'learner' and o.id = r.learner_id)
    order by r.slot
    on conflict (project_id,entity,id) do nothing;
$$;
revoke all on function portal_private.inventory_fixture_data(smallint), portal_private.inventory_fixture_matches(uuid,uuid,jsonb),
  portal_private.inventory_recipient_access(uuid), portal_private.inventory_seed_test_recipients(uuid,uuid)
  from public, anon, authenticated, service_role;

reset role;
create policy inventory_tester_fixture_read on public.portal_operations_records for select to portal_foundation_executor
  using (entity = 'learner' and portal_private.inventory_fixture_matches(project_id,id,data));
create policy inventory_tester_fixture_init on public.portal_operations_records for insert to portal_foundation_executor
  with check (entity = 'learner' and revision = 1 and updated_by = portal_private.foundation_actor()
    and portal_private.inventory_fixture_matches(project_id,id,data));

set local role portal_foundation_executor;
-- Reuse the stock lock/actor checks, circulation transaction, legacy stock validation and audit.
-- Fail closed on a differently versioned implementation instead of replacing unrelated upgrades.
do $migration$
declare
  change record;
  original text;
begin
  for change in select * from (values
    ('portal_private.inventory_lock(uuid,uuid,boolean,boolean)', 'portal_private.access_can(p_project,''learners'',''read'')',
      'portal_private.inventory_recipient_access(p_project)', 1),
    ('portal_private.inventory_lock(uuid,uuid,boolean,boolean)', $old$message='inventory permission required';end if;$old$,
      $new$message='inventory permission required';end if;
 if portal_private.inventory_tester(p_project) then
   perform portal_private.inventory_seed_test_recipients(p_project,p_actor);
 end if;$new$, 1),
    ('portal_private.inventory_read(uuid,uuid)', 'recipients:=portal_private.access_can(p_project,''learners'',''read'')',
      'recipients:=portal_private.inventory_recipient_access(p_project)', 1),
    ('portal_private.library_read(uuid,uuid,jsonb)', 'portal_private.access_can(project,''learners'',''read'')',
      'portal_private.inventory_recipient_access(project)', 2)
  ) patches(signature,anchor,replacement,matches)
  loop
    original := pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(original,change.anchor)) <> change.matches + 1 then
      raise exception 'unexpected tester recipient dependency %', change.signature;
    end if;
    execute replace(original,change.anchor,change.replacement);
  end loop;
end;
$migration$;
reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
