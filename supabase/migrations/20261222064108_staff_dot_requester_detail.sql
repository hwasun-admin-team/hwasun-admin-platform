begin;

-- Replace the reader under its original non-login owner. Restore both the
-- schema privilege and the prior membership settings within this transaction.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('dot_requester.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('dot_requester.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- requesterId remains the parent duty lead. Only parties opening one
-- cooperation assignment can see the recorded sender. A missing record or
-- a sender outside the active directory must not disclose an ID or name.
do $read$
declare
  body text:=pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  anchor constant text:=$old$) payload$old$;
begin
  if cardinality(string_to_array(body,anchor))<>2 or position('''requestedBy''' in body)>0 then
    raise exception 'Unexpected staff_dot_plans_read projection';
  end if;
  execute replace(body,anchor,$new$) || case
      when p_mode='one' and rights.party and p.assignee_id<>t.assignee_id then
        jsonb_build_object('requestedBy',case when p.result_requested_by is not null then (
          select jsonb_build_object('id',sender.id,'name',sender.name)
          from portal_private.staff_duty_people(p_project,p.result_requested_by) sender
          where sender.id=p.result_requested_by
        ) end)
      else '{}'::jsonb end payload$new$);
end;
$read$;

reset role;
do $leave$
begin
  if current_setting('dot_requester.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('dot_requester.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('dot_requester.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;
