begin;

create table public.portal_inventory_receipt_failure_hours (
  project_id uuid not null references public.portal_projects(id) on delete cascade,
  occurred_hour timestamptz not null default date_trunc('hour', statement_timestamp(), 'UTC'),
  failure_code text not null check (failure_code in ('attachment_rejected', 'read_failed', 'no_item_rows')),
  primary key (project_id, occurred_hour, failure_code)
);

alter table public.portal_inventory_receipt_failure_hours enable row level security;
revoke all on table public.portal_inventory_receipt_failure_hours from public, anon, authenticated, service_role;
grant insert (project_id, failure_code) on public.portal_inventory_receipt_failure_hours to authenticated;

create policy portal_inventory_receipt_failure_insert on public.portal_inventory_receipt_failure_hours
for insert to authenticated with check (
  (select auth.uid()) is not null and portal_private.inventory_can_read(project_id)
);

create function public.portal_record_inventory_receipt_failure_v1(
  p_project_id uuid, p_expected_actor_id uuid, p_failure_code text
)
returns void language plpgsql volatile security invoker set search_path = '' as $$
begin
  if p_expected_actor_id is null or (select auth.uid()) is distinct from p_expected_actor_id then
    raise exception using errcode = '42501', message = 'inventory diagnostic actor changed';
  end if;
  insert into public.portal_inventory_receipt_failure_hours (project_id, failure_code)
  values (p_project_id, p_failure_code)
  on conflict do nothing;
end;
$$;
revoke all on function public.portal_record_inventory_receipt_failure_v1(uuid, uuid, text)
from public, anon, authenticated, service_role;
grant execute on function public.portal_record_inventory_receipt_failure_v1(uuid, uuid, text)
to authenticated;

notify pgrst, 'reload schema';
commit;
