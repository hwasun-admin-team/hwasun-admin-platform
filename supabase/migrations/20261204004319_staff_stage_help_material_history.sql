begin;

alter table portal_private.staff_workflow_stage_help add column requested_material text
  check (length(btrim(requested_material)) between 1 and 160 and requested_material !~ '[[:cntrl:]]');

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Extend the existing scoped read/write path without replacing its current
-- co-assignee checks. Earlier clients and command receipts remain valid.
do $material$
declare
  cmd text := pg_get_functiondef('portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  list text := pg_get_functiondef('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)'::regprocedure);
  validation text := 'if not portal_private.ops_keys(cmd-''dotKey'',array[';
  fields text := 'recipient_id,recipient_name,note)';
  vals text := 'person.id,person.name,note_)';
  output text := '''note'',h.note,''state'',h.state';
begin
  if cardinality(string_to_array(cmd,validation))<>2 or cardinality(string_to_array(cmd,fields))<>2
    or cardinality(string_to_array(cmd,vals))<>2 or cardinality(string_to_array(list,output))<>2 then
    raise exception 'Unexpected stage help definition';
  end if;
  cmd := replace(cmd,validation,$v$if (cmd ? 'material' and (portal_private.ops_text(cmd->'material',160,true) is not true
        or cmd->>'material' ~ '[[:cntrl:]]')) or not portal_private.ops_keys(cmd-'dotKey'-'material',array[$v$);
  cmd := replace(replace(cmd,fields,'recipient_id,recipient_name,note,requested_material)'),vals,
    'person.id,person.name,note_,btrim(cmd->>''material''))');
  execute cmd;
  execute replace(list,output,'''material'',h.requested_material,'||output);
end;
$material$;

create function portal_private.staff_stage_help_history(p_project uuid,p_actor uuid,p_help uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $history$
declare target portal_private.staff_workflow_stage_help; result jsonb;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  select h.* into target from portal_private.staff_workflow_stage_help h join portal_private.staff_duty_tasks t
    on (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null
    where (h.project_id,h.id,h.recipient_id)=(p_project,p_help,p_actor);
  if not found then raise exception using errcode='42501',message='staff_help_unavailable'; end if;

  -- Both directions of a real exchange are relevant. Case visibility alone
  -- never grants the personal exchange history of its contributors.
  with candidates as (
    select h.id,h.answered_at,
      coalesce(lower(h.requested_material)=lower(target.requested_material),false) same_material,
      coalesce(lower(h.dot_title)=lower(target.dot_title),false) same_dot,
      lower(h.step_title)=lower(target.step_title) same_stage,
      (h.case_id=target.case_id or lower(h.case_title)=lower(target.case_title)) same_case,
      target.sender_id in (h.sender_id,h.recipient_id) same_partner
    from portal_private.staff_workflow_stage_help h
    join portal_private.staff_duty_tasks t on (t.project_id,t.id)=(h.project_id,h.case_id) and t.deleted_at is null
    where h.project_id=p_project and (h.recipient_id=p_actor or h.sender_id=p_actor)
      and h.answered_at<=target.requested_at and h.id<>target.id
  ), shortlist as materialized (
    select c.*, (16*same_material::int + 8*same_dot::int + 4*same_case::int
      + 2*same_stage::int + same_partner::int) score
    from candidates c order by score desc,answered_at desc,id limit 30
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'request',portal_private.staff_stage_help_list(p_project,p_actor,null,s.id)->0,
    'reasons',array_remove(array[case when same_material then 'material' end,case when same_dot then 'dot' end,
      case when same_case then 'case' end,case when same_stage then 'stage' end,case when same_partner then 'partner' end],null))
    order by score desc,answered_at desc,id),'[]') into result from shortlist s;
  return result;
end;
$history$;

create function public.portal_staff_workflow_help_history_v1(p_project_id uuid,p_expected_actor_id uuid,p_help_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select portal_private.staff_stage_help_history(p_project_id,p_expected_actor_id,p_help_id);
$$;
revoke all on function portal_private.staff_stage_help_history(uuid,uuid,uuid),
 public.portal_staff_workflow_help_history_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_stage_help_history(uuid,uuid,uuid),
 public.portal_staff_workflow_help_history_v1(uuid,uuid,uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
