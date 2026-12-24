-- Isolated preview; apply after disclosure-stage-audience.preview.sql.
begin;
alter table portal_private.staff_duty_disclosure_stage_audience
  add column revision bigint not null default 1 check (revision > 0),
  add column changed_by uuid references auth.users(id),
  add column changed_at timestamptz not null default statement_timestamp();

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;

-- Reuse the application's real active-account and case-owner/manager guards.
set local role portal_foundation_executor;
create function portal_private.staff_duty_disclosure_can_configure(p_project uuid,p_case uuid)
returns boolean language sql stable security invoker set search_path='' set row_security=on
as $fn$
  select exists (
    select from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(p_project,p_case) and t.deleted_at is null
      and (t.assignee_id=portal_private.foundation_actor() or portal_private.access_admin(p_project))
  );
$fn$;
revoke all on function portal_private.staff_duty_disclosure_can_configure(uuid,uuid) from public,anon,authenticated,service_role;
reset role;
grant insert, update (revoked_at,revision,changed_by,changed_at)
  on portal_private.staff_duty_disclosure_stage_audience to portal_foundation_executor;
create policy staff_duty_disclosure_audience_config_read
  on portal_private.staff_duty_disclosure_stage_audience for select to portal_foundation_executor
  using (portal_private.staff_duty_disclosure_can_configure(project_id,case_id));
create policy staff_duty_disclosure_audience_config_insert
  on portal_private.staff_duty_disclosure_stage_audience for insert to portal_foundation_executor
  with check (portal_private.staff_duty_disclosure_can_configure(project_id,case_id)
    and changed_by=portal_private.foundation_actor());
create policy staff_duty_disclosure_audience_config_update
  on portal_private.staff_duty_disclosure_stage_audience for update to portal_foundation_executor
  using (portal_private.staff_duty_disclosure_can_configure(project_id,case_id))
  with check (portal_private.staff_duty_disclosure_can_configure(project_id,case_id)
    and changed_by=portal_private.foundation_actor());

set local role portal_foundation_executor;
create function portal_private.staff_duty_disclosure_configure_stage(
  p_project uuid,p_actor uuid,p_case uuid,p_step text,p_recipient uuid,p_visible boolean,p_revision bigint)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on
as $fn$
declare revision_ bigint;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_visible is null or p_revision is null or p_revision<0 or p_revision>=2147483647 then
    raise exception using errcode='22023',message='staff_disclosure_invalid_setting';
  end if;
  if not portal_private.staff_duty_disclosure_can_configure(p_project,p_case)
    or not exists (select from portal_private.staff_workflow_steps s
      where (s.project_id,s.case_id,s.step_key)=(p_project,p_case,p_step))
    or p_recipient=p_actor
    or (p_visible and not exists(select from portal_private.staff_duty_people(p_project,p_recipient))) then
    raise exception using errcode='42501',message='staff_disclosure_setting_unavailable';
  end if;
  if p_revision=0 then
    if not p_visible then
      raise exception using errcode='22023',message='staff_disclosure_no_existing_setting';
    end if;
    insert into portal_private.staff_duty_disclosure_stage_audience
      (project_id,case_id,step_key,recipient_id,changed_by)
      values(p_project,p_case,p_step,p_recipient,p_actor)
      on conflict(project_id,case_id,recipient_id,step_key) do nothing
      returning revision into revision_;
  else
    update portal_private.staff_duty_disclosure_stage_audience a
     set revoked_at=case when p_visible then null else coalesce(a.revoked_at,statement_timestamp()) end,
         revision=a.revision+1,changed_by=p_actor,changed_at=statement_timestamp()
     where (a.project_id,a.case_id,a.recipient_id,a.step_key)=(p_project,p_case,p_recipient,p_step)
       and a.revision=p_revision returning a.revision into revision_;
  end if;
  if revision_ is null then
    raise exception using errcode='40001',message='staff_disclosure_setting_changed';
  end if;
  return jsonb_build_object('revision',revision_,'visible',p_visible);
end;
$fn$;
create function public.portal_staff_duty_disclosure_configure_stage_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_step_key text,p_recipient_id uuid,p_visible boolean,p_expected_revision bigint)
returns jsonb language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_duty_disclosure_configure_stage(
    p_project_id,p_expected_actor_id,p_case_id,p_step_key,p_recipient_id,p_visible,p_expected_revision);
$rpc$;
revoke all on function portal_private.staff_duty_disclosure_configure_stage(uuid,uuid,uuid,text,uuid,boolean,bigint),
  public.portal_staff_duty_disclosure_configure_stage_v1(uuid,uuid,uuid,text,uuid,boolean,bigint)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_disclosure_configure_stage(uuid,uuid,uuid,text,uuid,boolean,bigint),
  public.portal_staff_duty_disclosure_configure_stage_v1(uuid,uuid,uuid,text,uuid,boolean,bigint) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
