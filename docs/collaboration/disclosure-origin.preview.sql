-- Capture evidence for newly created tasks only. Never backfill original assignees from current rows.
begin;
create table portal_private.staff_duty_disclosure_origin (
  project_id uuid not null,
  case_id uuid not null,
  first_assignee_id uuid,
  creator_id uuid not null,
  captured_at timestamptz not null default statement_timestamp(),
  primary key (project_id,case_id)
);
alter table portal_private.staff_duty_disclosure_origin enable row level security;
revoke all on portal_private.staff_duty_disclosure_origin from public,anon,authenticated,service_role;
grant insert on portal_private.staff_duty_disclosure_origin to portal_foundation_executor;
create policy staff_duty_disclosure_capture_origin
  on portal_private.staff_duty_disclosure_origin for insert to portal_foundation_executor
  with check (exists (
    select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id,t.assigned_by)=(staff_duty_disclosure_origin.project_id,staff_duty_disclosure_origin.case_id,staff_duty_disclosure_origin.creator_id)
      and t.assignee_id is not distinct from staff_duty_disclosure_origin.first_assignee_id
  ));

create function portal_private.staff_duty_disclosure_capture_origin()
returns trigger language plpgsql security invoker set search_path='' set row_security=on
as $fn$
begin
  insert into portal_private.staff_duty_disclosure_origin (project_id,case_id,first_assignee_id,creator_id)
    values (new.project_id,new.id,new.assignee_id,new.assigned_by);
  return new;
end;
$fn$;
revoke all on function portal_private.staff_duty_disclosure_capture_origin() from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_disclosure_capture_origin() to portal_foundation_executor;
create trigger staff_duty_disclosure_capture_origin after insert on portal_private.staff_duty_tasks
  for each row execute function portal_private.staff_duty_disclosure_capture_origin();
commit;
