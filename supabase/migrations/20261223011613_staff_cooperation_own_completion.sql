-- Match only the current version of a directly completed received DOT.
-- No new write path or exposed receipt fields. Stale versions fail closed.
begin;
set local lock_timeout='3s';
create index staff_flow_receipts_actor_result_idx
  on portal_private.staff_workflow_flow_receipts(project_id,actor_id,result_id);

do $enter$
declare
  may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('coop_receipt.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('coop_receipt.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

do $projection$
declare
  body text:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  anchor constant text:='''checkedWithStage'',p.checked_with_stage';
begin
  if cardinality(string_to_array(body,anchor))<>2 or position('ownCompletion' in body)>0 then
    raise exception 'Unexpected DOT plan reader';
  end if;
  execute replace(body,anchor,anchor || $new$,
      'ownCompletion',case when p_mode='mine' and rights.editable
        and p.assignee_id=p_actor and t.assignee_id<>p_actor and p.completed_at is not null
        and not p.checked_with_stage and (p.occurrence_on is not null
          or not (p.dot_key=any(coalesce(s.stage_checked_keys,'{}'::text[]))))
        then exists (
          select 1 from portal_private.staff_workflow_flow_receipts r
          where (r.project_id,r.actor_id,r.result_id)=(p.project_id,p_actor,p.id)
            and r.command_hash=sha256(convert_to(jsonb_build_array('dotPlan',jsonb_build_object(
              'op','setDone','id',p.id,'expectedRevision',p.revision-1,'done',true
            ))::text,'UTF8'))
        ) else false end$new$);
end;
$projection$;

reset role;
do $leave$
begin
  if current_setting('coop_receipt.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('coop_receipt.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('coop_receipt.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
notify pgrst,'reload schema';
commit;
