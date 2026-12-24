begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Only the latest visible excerpt per stage. Never return the number or dates
-- of hidden memos, including for a manager or a targeted help recipient.
create function portal_private.staff_stage_memo_previews(p_project uuid,p_actor uuid,p_cases uuid[])
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor record;
begin
  select * into strict actor from portal_private.staff_duty_actor(p_project,p_actor,false);
  if p_cases is null or cardinality(p_cases) > 200 then
    raise exception using errcode='22023',message='staff_workflow_invalid_cases';
  end if;
  return jsonb_build_object('previews',(
    with visible as materialized (
      select t.id from portal_private.staff_workflow_cases c
      join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(c.project_id,c.id)
      where c.project_id=p_project and c.id=any(p_cases) and t.deleted_at is null
        and portal_private.staff_duty_visible_for(p_project,c.id,t.assignee_id,t.shared_team,p_actor,actor.team,actor.can_manage)
    ), latest as (
      select distinct on (m.case_id,m.step_key) m.case_id,m.step_key,s.title,m.shared,m.body,m.updated_at,
        count(*) over (partition by m.case_id,m.step_key) as amount
      from visible v
      join portal_private.staff_stage_memos m on m.project_id=p_project and m.case_id=v.id
      join portal_private.staff_workflow_steps s on (s.project_id,s.case_id,s.step_key)=(m.project_id,m.case_id,m.step_key)
      where m.shared or m.author_id=p_actor
      order by m.case_id,m.step_key,m.updated_at desc,m.id desc
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'caseId',case_id,'stepKey',step_key,'title',title,'shared',shared,'count',amount,
      'excerpt',left(btrim(regexp_replace(body,'[[:space:]]+',' ','g')),96)
    ) order by case_id,updated_at desc,step_key),'[]'::jsonb) from latest
  ));
end;
$$;
create function public.portal_staff_stage_memo_previews_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_ids uuid[])
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_memo_previews(p_project_id,p_expected_actor_id,p_case_ids);
$$;
revoke all on function portal_private.staff_stage_memo_previews(uuid,uuid,uuid[]),
  public.portal_staff_stage_memo_previews_v1(uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_stage_memo_previews(uuid,uuid,uuid[]),
  public.portal_staff_stage_memo_previews_v1(uuid,uuid,uuid[]) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
