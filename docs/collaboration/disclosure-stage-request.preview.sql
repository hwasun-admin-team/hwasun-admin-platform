-- Preview only; apply after audience, config, and origin previews.
begin;
grant select on portal_private.staff_duty_disclosure_origin to portal_foundation_executor;
create policy staff_duty_disclosure_origin_for_participant
  on portal_private.staff_duty_disclosure_origin for select to portal_foundation_executor
  using (exists (
    select from portal_private.staff_duty_disclosure_stage_audience a
    where (a.project_id,a.case_id)=(staff_duty_disclosure_origin.project_id,staff_duty_disclosure_origin.case_id)
      and a.recipient_id=portal_private.foundation_actor() and a.revoked_at is null
  ));

create table portal_private.staff_duty_disclosure_requests (
  project_id uuid not null,
  case_id uuid not null,
  step_key text not null,
  requester_id uuid not null,
  representative_id uuid not null,
  audience_revision bigint not null,
  public_id uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default statement_timestamp(),
  primary key (project_id,case_id,step_key,requester_id,audience_revision),
  foreign key (project_id,case_id,requester_id,step_key)
    references portal_private.staff_duty_disclosure_stage_audience(project_id,case_id,recipient_id,step_key),
  check (requester_id<>representative_id)
);
alter table portal_private.staff_duty_disclosure_requests enable row level security;
revoke all on portal_private.staff_duty_disclosure_requests from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_duty_disclosure_requests to portal_foundation_executor;
create policy staff_duty_disclosure_request_read
  on portal_private.staff_duty_disclosure_requests for select to portal_foundation_executor
  using (requester_id=portal_private.foundation_actor()
         or representative_id=portal_private.foundation_actor());
create policy staff_duty_disclosure_request_write
  on portal_private.staff_duty_disclosure_requests for insert to portal_foundation_executor
  with check (requester_id=portal_private.foundation_actor()
    and exists(
      select from portal_private.staff_duty_disclosure_stage_audience a
      join portal_private.staff_duty_disclosure_origin o on (o.project_id,o.case_id)=(a.project_id,a.case_id)
      where (a.project_id,a.case_id,a.step_key,a.recipient_id,a.revision) =
        (staff_duty_disclosure_requests.project_id,staff_duty_disclosure_requests.case_id,
         staff_duty_disclosure_requests.step_key,staff_duty_disclosure_requests.requester_id,
         staff_duty_disclosure_requests.audience_revision)
        and a.revoked_at is null
        and coalesce(o.first_assignee_id,o.creator_id)=staff_duty_disclosure_requests.representative_id
    ));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_duty_disclosure_request_stage(
  p_project uuid,p_actor uuid,p_case uuid,p_step text,p_revision bigint)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on
as $fn$
declare rep uuid; result_id uuid;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  select coalesce(o.first_assignee_id,o.creator_id) into rep
    from portal_private.staff_duty_disclosure_stage_audience a
    join portal_private.staff_duty_disclosure_origin o on (o.project_id,o.case_id)=(a.project_id,a.case_id)
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(a.project_id,a.case_id)
    where (a.project_id,a.case_id,a.step_key,a.recipient_id,a.revision)=(p_project,p_case,p_step,p_actor,p_revision)
      and a.revoked_at is null and t.deleted_at is null;
  if rep is null or rep=p_actor or not exists(select from portal_private.staff_duty_people(p_project,rep)) then
    raise exception using errcode='42501',message='staff_disclosure_request_unavailable';
  end if;
  insert into portal_private.staff_duty_disclosure_requests
    (project_id,case_id,step_key,requester_id,representative_id,audience_revision)
    values(p_project,p_case,p_step,p_actor,rep,p_revision)
    on conflict(project_id,case_id,step_key,requester_id,audience_revision) do nothing
    returning public_id into result_id;
  if result_id is null then
    select r.public_id into strict result_id
      from portal_private.staff_duty_disclosure_requests r
      where (r.project_id,r.case_id,r.step_key,r.requester_id,r.audience_revision) =
        (p_project,p_case,p_step,p_actor,p_revision);
  end if;
  return jsonb_build_object('id',result_id,'status','pending');
end;
$fn$;

create function public.portal_staff_duty_disclosure_request_stage_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_step_key text,p_expected_revision bigint)
returns jsonb language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_duty_disclosure_request_stage(
    p_project_id,p_expected_actor_id,p_case_id,p_step_key,p_expected_revision);
$rpc$;
revoke all on function portal_private.staff_duty_disclosure_request_stage(uuid,uuid,uuid,text,bigint),
  public.portal_staff_duty_disclosure_request_stage_v1(uuid,uuid,uuid,text,bigint)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_disclosure_request_stage(uuid,uuid,uuid,text,bigint),
  public.portal_staff_duty_disclosure_request_stage_v1(uuid,uuid,uuid,text,bigint) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
