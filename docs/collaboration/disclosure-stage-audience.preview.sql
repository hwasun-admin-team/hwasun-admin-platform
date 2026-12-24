-- Experimental: keep outside supabase/migrations until the whole scoped feature is ready.
begin;
create table portal_private.staff_duty_disclosure_stage_audience (
  project_id uuid not null,
  case_id uuid not null,
  step_key text not null,
  recipient_id uuid not null references auth.users(id),
  revoked_at timestamptz,
  primary key(project_id,case_id,recipient_id,step_key),
  foreign key(project_id,case_id,step_key)
    references portal_private.staff_workflow_steps(project_id,case_id,step_key)
);
alter table portal_private.staff_duty_disclosure_stage_audience enable row level security;
revoke all on portal_private.staff_duty_disclosure_stage_audience from public,anon,authenticated,service_role;
grant select on portal_private.staff_duty_disclosure_stage_audience to portal_foundation_executor;
create policy staff_duty_disclosure_stage_audience_select
  on portal_private.staff_duty_disclosure_stage_audience for select to portal_foundation_executor
  using (recipient_id = portal_private.foundation_actor() and revoked_at is null);

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_disclosure_stages(p_project uuid,p_actor uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on
as $fn$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',s.step_key,'title',s.title,'status',s.status)
      order by s.position,s.step_key)
    from portal_private.staff_duty_disclosure_stage_audience a
    join portal_private.staff_workflow_steps s
      on (s.project_id,s.case_id,s.step_key) = (a.project_id,a.case_id,a.step_key)
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(a.project_id,a.case_id)
    where (a.project_id,a.case_id,a.recipient_id)=(p_project,p_case,p_actor)
      and a.revoked_at is null and t.deleted_at is null
  ),'[]'::jsonb);
end;
$fn$;

create function public.portal_staff_duty_disclosure_stages_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_duty_disclosure_stages(p_project_id,p_expected_actor_id,p_case_id);
$rpc$;
revoke all on function portal_private.staff_duty_disclosure_stages(uuid,uuid,uuid),
  public.portal_staff_duty_disclosure_stages_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_disclosure_stages(uuid,uuid,uuid),
  public.portal_staff_duty_disclosure_stages_v1(uuid,uuid,uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
