-- Only return times already visible on this duty, verified against the
-- signed-in actor's own request. A name is not a stable identity, and a
-- checklist index can shift when another entry is removed.
begin;
set local lock_timeout='3s';
create index staff_duty_check_receipts on portal_private.staff_duty_requests
  (project_id, task_id, actor_id, recorded_at)
  where changed and operation in ('completeSubtask','setOccurrenceDone');

do $enter$
declare
  may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('today_history.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('today_history.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

do $projection$
declare
  duties text:=pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  dots text:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  anchor constant text:='''completedSubtasks'',t.completed_subtasks';
  received constant text:='p.assignee_id=p_actor and t.assignee_id<>p_actor and p.completed_at is not null';
begin
  if cardinality(string_to_array(duties,anchor))<>2 or position('ownCheckTimes' in duties)>0 or
      cardinality(string_to_array(dots,received))<>2 or position('ownCompletion' in dots)=0 then
    raise exception 'Unexpected Today projection';
  end if;
  execute replace(duties,anchor,anchor || $new$,
    'ownCheckTimes',case when p_view='mine' and t.assignee_id=p_actor
      and (t.completed_subtasks<>'[]'::jsonb or t.completed_occurrences<>'{}'::jsonb or t.occurrence_checks<>'{}'::jsonb)
      then coalesce((
        select jsonb_agg(c.at_ order by c.at_)
        from (
          select i->>'completedAt' at_, null::text day_, false item_
            from jsonb_array_elements(t.completed_subtasks) i
          union all
          select d.value,d.key,false from jsonb_each_text(t.completed_occurrences) d
          union all
          select k.value,d.key,true from jsonb_each(t.occurrence_checks) d
            cross join lateral jsonb_each_text(d.value) k
        ) c
        where exists (
          select from portal_private.staff_duty_requests r
          where (r.project_id,r.task_id,r.actor_id,r.recorded_at)=(t.project_id,t.id,p_actor,c.at_::timestamptz)
            and r.changed and r.operation in ('completeSubtask','setOccurrenceDone')
            and case when c.day_ is null then r.operation='completeSubtask'
              else r.operation='setOccurrenceDone' and r.change_details->>'done'='true'
                and r.change_details->>'date'=c.day_ and (r.change_details ? 'checkIndex')=c.item_ end
        )
      ),'[]'::jsonb) else '[]'::jsonb end$new$);
  -- Keep the direct action receipt, stage and editability checks intact.
  execute replace(dots,received,'coalesce(p.assignee_id,t.assignee_id)=p_actor and p.completed_at is not null');
end;
$projection$;

reset role;
do $leave$
begin
  if current_setting('today_history.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('today_history.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('today_history.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst,'reload schema';
commit;
