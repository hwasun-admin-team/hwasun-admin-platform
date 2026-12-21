-- Preview only. Load after the stage request preview; no change to the legacy inbox.
begin;
create policy staff_duty_disclosure_audience_for_inbox
  on portal_private.staff_duty_disclosure_stage_audience for select to portal_foundation_executor
  using (exists (
    select from portal_private.staff_duty_disclosure_requests r
    where (r.project_id,r.case_id,r.step_key,r.requester_id,r.audience_revision)=
      (staff_duty_disclosure_stage_audience.project_id,staff_duty_disclosure_stage_audience.case_id,
       staff_duty_disclosure_stage_audience.step_key,staff_duty_disclosure_stage_audience.recipient_id,
       staff_duty_disclosure_stage_audience.revision)
      and r.representative_id=portal_private.foundation_actor()
  ));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;
create function portal_private.staff_duty_disclosure_inbox(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on
as $fn$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',x.public_id,'direction',x.direction,'status','pending',
      'createdAt',x.created_at) order by x.created_at desc,x.public_id)
    from (
      select r.public_id,case when r.requester_id=p_actor then 'sent' else 'received' end direction,r.created_at
      from portal_private.staff_duty_disclosure_requests r
      join portal_private.staff_duty_disclosure_stage_audience a
        on (a.project_id,a.case_id,a.step_key,a.recipient_id,a.revision)=
           (r.project_id,r.case_id,r.step_key,r.requester_id,r.audience_revision)
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(r.project_id,r.case_id)
      where r.project_id=p_project and p_actor in (r.requester_id,r.representative_id)
        and a.revoked_at is null and t.deleted_at is null
        and exists(select from portal_private.staff_duty_people(p_project,r.requester_id))
        and exists(select from portal_private.staff_duty_people(p_project,r.representative_id))
      order by r.created_at desc,r.public_id limit 100
    ) x
  ),'[]'::jsonb);
end;
$fn$;
create function public.portal_staff_duty_disclosure_inbox_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_duty_disclosure_inbox(p_project_id,p_expected_actor_id);
$rpc$;
revoke all on function portal_private.staff_duty_disclosure_inbox(uuid,uuid),
  public.portal_staff_duty_disclosure_inbox_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_duty_disclosure_inbox(uuid,uuid),
  public.portal_staff_duty_disclosure_inbox_v1(uuid,uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
