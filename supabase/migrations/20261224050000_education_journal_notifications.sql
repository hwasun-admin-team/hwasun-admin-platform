-- Only outstanding actions are visible. Recheck account, page, assignment and
-- review permissions on every read instead of persisting recipient lists.
begin;

alter table portal_private.journal_lessons add column returned_at timestamptz;

-- A save after a return also has status 'returned'. Use the actual command,
-- leaving the time unknown if the audit entry is unavailable.
update portal_private.journal_lessons j set returned_at=(
  select e.recorded_at from portal_private.journal_events e
  where (e.project_id,e.program_id,e.instructor_id,e.lesson)=
        (j.project_id,j.program_id,j.instructor_id,j.lesson)
    and e.revision<=j.revision and e.command->>'type'='return'
  order by e.revision desc limit 1
) where j.status='returned';

create function portal_private.journal_return_time()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  new.returned_at:=case when new.status='returned' then new.updated_at end;
  return new;
end;
$$;
revoke all on function portal_private.journal_return_time() from public,anon,authenticated,service_role;
create trigger journal_return_time before update of status on portal_private.journal_lessons
  for each row when (old.status is distinct from new.status)
  execute function portal_private.journal_return_time();

create index journal_pending_by_project on portal_private.journal_lessons(project_id,status,program_id,instructor_id)
  where status in ('submitted','returned');

-- As in journal_workflow, own private RPCs with the restricted executor and
-- restore the migrator's original membership, including any SET FALSE.
do $enter$
declare membership record;
begin
  select set_option into membership from pg_auth_members where roleid='portal_foundation_executor'::regrole
    and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('journal.membership',case when membership.set_option then 'retain'
    when membership.set_option is false then 'restore' else 'absent' end,true);
  if membership.set_option is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not membership.set_option then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('journal.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

create function portal_private.journal_notifications(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  scope jsonb:=portal_private.journal_scope(p_project,p_actor);
  teacher uuid:=(scope->>'instructorId')::uuid;
  items jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'programId',j.program_id,'instructorId',j.instructor_id,'session',j.lesson,
    'title',c.program_data->>'title','instructorName',c.instructor_name,
    'status',j.status,'at',case when j.status='returned' then j.returned_at else j.submitted_at end
  ) order by case when j.status='returned' then j.returned_at else j.submitted_at end desc nulls last,j.program_id,j.lesson)
  into items
  from portal_private.journal_lessons j
  join portal_private.journal_programs(p_project,teacher) c using(program_id,instructor_id)
  where j.project_id=p_project and (
    (j.status='submitted' and scope->>'canManage'='true' and scope->>'canReview'='true'
      and j.saved_by<>p_actor and j.submitted_by is distinct from p_actor)
    or (j.status='returned' and j.instructor_id=teacher)
  );
  return jsonb_build_object('projectId',p_project,'actorId',p_actor,'items',coalesce(items,'[]'::jsonb));
end;
$$;
revoke all on function portal_private.journal_notifications(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.journal_notifications(uuid,uuid) to authenticated;

reset role;
do $leave$
begin
  if current_setting('journal.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('journal.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('journal.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_journal_notifications(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.journal_notifications(p_project_id,p_expected_actor_id);
$$;
revoke all on function public.portal_journal_notifications(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_journal_notifications(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
