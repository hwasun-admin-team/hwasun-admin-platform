begin;

-- The header needs only actionable event identities and short labels.
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public to portal_foundation_executor;
set local role portal_foundation_executor;

create function public.portal_staff_workflow_help_alerts_v1(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare payload jsonb;
begin
  perform portal_private.staff_duty_actor(p_project_id,p_expected_actor_id,false);
  with pending as materialized (
    select h.id,h.case_title,h.step_title,
      case h.state when 'requested' then 'request' else 'answer' end kind,
      case h.state when 'requested' then h.requested_at else h.answered_at end happened_at
    from portal_private.staff_workflow_stage_help h
    join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(h.project_id,h.case_id)
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null
    where h.project_id=p_project_id and (
      (h.recipient_id=p_expected_actor_id and h.state='requested' and c.status='open') or
      (h.sender_id=p_expected_actor_id and h.state='answered')
    )
  ), newest as (
    select * from pending order by happened_at desc,id limit 12
  )
  select jsonb_build_object(
    'count',(select count(*) from pending),
    'alerts',coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'title',case_title,'stepTitle',step_title,'kind',kind,
      'occurredAt',to_char(happened_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) order by happened_at desc,id),'[]'::jsonb)
  ) into payload from newest;
  return payload;
end;
$$;

revoke all on function public.portal_staff_workflow_help_alerts_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_workflow_help_alerts_v1(uuid,uuid) to authenticated;
reset role;
revoke create on schema public from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
