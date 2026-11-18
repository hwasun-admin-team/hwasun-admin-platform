-- HR may link a roster entry to an existing verified internal account.
begin;
select set_config('staff_link.migration_role',current_user,true);
grant portal_foundation_executor,portal_leave_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant create on schema portal_private to portal_leave_executor;

alter table public.portal_staff_directory_records add column account_user_id uuid references auth.users(id);
create unique index staff_directory_account_unique on public.portal_staff_directory_records(project_id,account_user_id)
 where account_user_id is not null;
grant update(account_user_id) on public.portal_staff_directory_records to portal_foundation_executor;
grant select(account_user_id) on public.portal_staff_directory_records to portal_leave_executor;

alter table public.portal_staff_directory_audit drop constraint portal_staff_directory_audit_action_check;
alter table public.portal_staff_directory_audit add check(action in ('saveStaff','archiveStaff','restoreStaff','importStaff','linkStaffAccount'));
alter table public.portal_staff_directory_audit add column linked_account_id uuid;
grant select(project_id,user_id,directory_record_id) on public.portal_leave_profiles to portal_foundation_executor;
create policy leave_profile_staff_link_conflict on public.portal_leave_profiles for select to portal_foundation_executor
 using(portal_private.staff_directory_allowed(project_id));

set local role portal_foundation_executor;
create or replace function portal_private.staff_directory_record(r public.portal_staff_directory_records)
returns jsonb language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('id',r.id,'revision',r.revision,'data',r.data,'source',r.source,
  'accountUserId',r.account_user_id,'archivedAt',r.archived_at,'updatedAt',r.updated_at,'updatedBy',r.updated_by);
$$;

create or replace function public.portal_staff_directory_read(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language plpgsql security definer set search_path='' set row_security=on set statement_timeout='15s' as $$
begin
 perform portal_private.staff_directory_guard(p_project_id,p_expected_actor_id);
 return jsonb_build_object('contractVersion','staff-directory-1','projectId',p_project_id,
  'actorId',portal_private.foundation_actor(),
  'staff',coalesce((select jsonb_agg(portal_private.staff_directory_record(r) order by r.employee_number,r.id)
   from public.portal_staff_directory_records r where r.project_id=p_project_id),'[]'::jsonb),
  'accounts',coalesce((
   select jsonb_agg(jsonb_build_object('userId',u.user_id,'email',identity.value->>'email') order by identity.value->>'email',u.user_id)
   from (
    select user_id from public.portal_memberships where project_id=p_project_id
    union select user_id from public.portal_access_accounts where project_id=p_project_id and kind='staff' and status='active'
   ) u cross join lateral (select portal_private.access_auth_lookup(u.user_id) as value) identity
   where (identity.value->>'verified')::boolean and nullif(identity.value->>'email','') is not null
    and not exists(select 1 from public.portal_access_accounts a where a.project_id=p_project_id and a.user_id=u.user_id
        and (a.kind<>'staff' or a.status<>'active'))
  ),'[]'::jsonb));
end;$$;

-- Use the existing permission recheck, project lock, version, receipt and audit.
do $upgrade$
declare body text; anchor text:=' if typ=''saveStaff'' then';
begin
 body:=pg_get_functiondef('public.portal_staff_directory_command(uuid,uuid,uuid,jsonb)'::regprocedure);
 if array_length(string_to_array(body,anchor),1)<>2 then raise exception 'unknown roster command'; end if;
 execute replace(replace(body,anchor,$link$
 if typ='linkStaffAccount' then
  if not portal_private.staff_directory_keys(p_command,array['type','id','expectedRevision','accountUserId'])
    or not portal_private.ops_uuid(p_command->'id') or not portal_private.ops_uuid(p_command->'accountUserId')
    or not portal_private.ops_integer(p_command->'expectedRevision',1,999999) then
   raise exception using errcode='22023',message='직원과 연결할 계정을 선택하세요.';
  end if;
  item:=(p_command->>'id')::uuid;
  expected:=(p_command->>'expectedRevision')::integer;
  select * into r from public.portal_staff_directory_records where project_id=p_project_id and id=item;
  if not found or r.revision<>expected or r.archived_at is not null or r.data->>'status'='inactive' or r.account_user_id is not null then
   raise exception using errcode='40001',message='직원 명부의 최신 연결 상태를 다시 확인하세요.';
  end if;
  if not exists(select 1 from jsonb_array_elements(public.portal_staff_directory_read(p_project_id,p_expected_actor_id)->'accounts') a
                where a->>'userId'=p_command->>'accountUserId') then
   raise exception using errcode='22023',message='현재 기관의 확인된 내부 계정을 선택하세요.';
  end if;
  if exists(select 1 from public.portal_leave_profiles p
    where p.project_id=p_project_id and p.directory_record_id is not null
      and (p.directory_record_id=item)<>(p.user_id=(p_command->>'accountUserId')::uuid)) then
   raise exception using errcode='40001',message='기존 연차 직원 연결과 충돌합니다.';
  end if;
  update public.portal_staff_directory_records set account_user_id=(p_command->>'accountUserId')::uuid,
    revision=revision+1,updated_at=statement_timestamp(),updated_by=actor
    where project_id=p_project_id and id=item returning * into r;
  result_id:=r.id;result_revision:=r.revision;
 elsif typ='saveStaff' then
$link$), 'reason,imported,skipped)' || chr(10) || '  values(p_project_id,p_request_id,actor,typ,result_id,result_revision,remark,imported,skipped);',
 'reason,imported,skipped,linked_account_id)' || chr(10) || '  values(p_project_id,p_request_id,actor,typ,result_id,result_revision,remark,imported,skipped,case when typ=''linkStaffAccount'' then (p_command->>''accountUserId'')::uuid end);');
end;
$upgrade$;

do $$begin execute format('set local role %I',current_setting('staff_link.migration_role')); end;$$;
alter policy staff_directory_leave_self on public.portal_staff_directory_records to portal_leave_executor using (
 portal_private.leave_member(project_id) and (select portal_private.leave_verified_email()) is not null
 and (account_user_id=(select auth.uid()) or
     (account_user_id is null and archived_at is null and lower(btrim(data->>'email'))=(select portal_private.leave_verified_email())))
);

set local role portal_leave_executor;
do $upgrade$
declare body text; anchor text:=' select array_agg(id) into ids';
begin
 body:=pg_get_functiondef('portal_private.leave_directory_match(uuid)'::regprocedure);
 if array_length(string_to_array(body,anchor),1)<>2 then raise exception 'unknown roster resolver';end if;
 execute replace(replace(body,' previous_id uuid;',' previous_id uuid; strict_candidate_id uuid;'),anchor,$hook$
 select id,data into strict_candidate_id,staff from public.portal_staff_directory_records
  where project_id=p_project_id and account_user_id=actor;
 if found then
  if (previous_id is not null and previous_id<>strict_candidate_id)
    or exists(select 1 from public.portal_staff_directory_records
              where project_id=p_project_id and id=strict_candidate_id and archived_at is not null)
    or staff->>'status'='inactive' then return '{}'::jsonb; end if;
  return jsonb_build_object('id',strict_candidate_id,'displayName',staff->>'name','affiliation',staff->>'department',
    'jobTitle',staff->>'position','hiredOn',coalesce(staff->>'hireDate',''));
 end if;
$hook$||anchor);
end;
$upgrade$;
do $$begin execute format('set local role %I',current_setting('staff_link.migration_role')); end;$$;
revoke create on schema public,portal_private from portal_foundation_executor;
revoke create on schema portal_private from portal_leave_executor;
grant portal_foundation_executor,portal_leave_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
