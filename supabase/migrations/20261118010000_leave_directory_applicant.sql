-- Only project members can see their own four application fields. The internal
-- roster stays HR-only, and connecting an application never assigns a role.
begin;
select set_config('leave_sheet.migration_role',current_user,true);
grant portal_foundation_executor, portal_leave_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_leave_executor;
grant usage,create on schema portal_private to portal_foundation_executor;

-- Resolve the email under the existing least-privilege Auth reader. No JWT
-- metadata, client-supplied email, or name matching participates.
create function portal_private.leave_verified_email() returns text
language sql stable security definer set search_path='' set row_security=on as $$
 select nullif(lower(btrim(v->>'email')), '') from
 (select portal_private.access_auth_lookup(portal_private.foundation_actor()) v) account
 where (v->>'verified')::boolean
$$;
alter function portal_private.leave_verified_email() owner to portal_foundation_executor;
set local role portal_foundation_executor;
revoke all on function portal_private.leave_verified_email() from public,anon,authenticated,service_role;
grant execute on function portal_private.leave_verified_email() to portal_leave_executor;
do $$begin execute format('set local role %I',current_setting('leave_sheet.migration_role')); end;$$;

grant select(project_id,id,data,archived_at) on public.portal_staff_directory_records to portal_leave_executor;
create policy staff_directory_leave_self on public.portal_staff_directory_records
 for select to portal_leave_executor using (
   portal_private.leave_member(project_id) and archived_at is null
   and lower(btrim(data->>'email')) = (select portal_private.leave_verified_email())
 );

alter table public.portal_leave_profiles add column directory_record_id uuid;
alter table public.portal_leave_profiles add foreign key(project_id,directory_record_id)
 references public.portal_staff_directory_records(project_id,id);
create unique index leave_directory_profile_identity on public.portal_leave_profiles(project_id,directory_record_id)
 where directory_record_id is not null;
grant update(directory_record_id) on public.portal_leave_profiles to portal_leave_executor;

set local role portal_leave_executor;
create function portal_private.leave_directory_match(p_project_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare
 actor uuid := portal_private.leave_actor();
 previous_id uuid;
 ids uuid[];
 staff jsonb;
begin
 if not portal_private.leave_member(p_project_id) then raise insufficient_privilege; end if;
 select directory_record_id into previous_id from public.portal_leave_profiles where project_id=p_project_id and user_id=actor;
 select array_agg(id) into ids from (select id from public.portal_staff_directory_records where project_id=p_project_id limit 2) candidates;
 if previous_id is null and ids is null then return null; end if;
 -- Once linked, an email reassignment, duplicate, or archived row requires HR
 -- reconciliation. Never silently switch a staff identity or reuse stale PII.
 if cardinality(ids) is distinct from 1 or (previous_id is not null and previous_id<>ids[1]) then return '{}'::jsonb; end if;
 select data into staff from public.portal_staff_directory_records where project_id=p_project_id and id=ids[1];
 if staff->>'status'='inactive' then return '{}'::jsonb; end if;
 return jsonb_build_object('id',ids[1],'displayName',staff->>'name','affiliation',staff->>'department',
                           'jobTitle',staff->>'position','hiredOn',coalesce(staff->>'hireDate',''));
end;
$$;

create function portal_private.leave_sync_directory_applicant(p_project_id uuid) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare person jsonb; actor uuid:=portal_private.leave_actor();
begin
 perform pg_advisory_xact_lock_shared(hashtextextended(p_project_id::text,136));
 person:=portal_private.leave_directory_match(p_project_id);
 if person is null then return; end if; -- Pre-existing independently verified profile.
 if person='{}'::jsonb or length(btrim(person->>'affiliation'))=0 or length(btrim(person->>'jobTitle'))=0
    or person->>'hiredOn'='' or length(person->>'displayName')>100 or length(person->>'jobTitle')>100 then
  raise exception using errcode='22023',message='staff directory match or required application fields need HR review';
 end if;
 insert into public.portal_leave_profiles as old(project_id,user_id,directory_record_id,display_name,affiliation,job_title,hired_on)
 values(p_project_id,actor,(person->>'id')::uuid,person->>'displayName',person->>'affiliation',person->>'jobTitle',(person->>'hiredOn')::date)
 on conflict(project_id,user_id) do update set directory_record_id=excluded.directory_record_id,
  display_name=excluded.display_name,affiliation=excluded.affiliation,job_title=excluded.job_title,
  hired_on=excluded.hired_on,revision=old.revision+1
 where row(old.directory_record_id,old.display_name,old.affiliation,old.job_title,old.hired_on)
   is distinct from row(excluded.directory_record_id,excluded.display_name,excluded.affiliation,excluded.job_title,excluded.hired_on);
 -- Existing explicit HR verification is retained. New rows use the unverified
 -- default. The leave command enforces verification and grant before submission.
end;
$$;

-- Insert after the existing project lock, membership recheck and replay receipt.
-- Both application versions must refresh the trusted fields on save and submit.
do $upgrade$
declare body text; anchor text:=' if typ=''initialize'' then';
begin
 body:=pg_get_functiondef('portal_private.leave_command_v2(uuid,uuid,uuid,jsonb)'::regprocedure);
 if array_length(string_to_array(body,anchor),1)<>2 then raise exception 'unknown leave command body'; end if;
 execute replace(body,anchor,$hook$
 if typ='saveRequest' or (typ='transition' and p_command->>'action'='submit') then
  perform portal_private.leave_sync_directory_applicant(p_project_id);
 end if;
$hook$||anchor);
end;
$upgrade$;

create function portal_private.leave_sheet_ranges(p_project_id uuid,p_snapshot jsonb) returns jsonb
 language sql stable security invoker set search_path='' as $$ select p_snapshot $$;
create function portal_private.leave_sheet_totals(p_project_id uuid,p_snapshot jsonb) returns jsonb
 language sql stable security invoker set search_path='' as $$ select p_snapshot $$;
create function portal_private.leave_sheet_snapshot(p_project_id uuid,p_snapshot jsonb) returns jsonb
 language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare person jsonb:=portal_private.leave_directory_match(p_project_id);
begin
 if person='{}'::jsonb then
  person:=jsonb_build_object('displayName','','affiliation','','jobTitle','','hiredOn','');
 end if;
 return portal_private.leave_sheet_totals(p_project_id,portal_private.leave_sheet_ranges(p_project_id,p_snapshot))
    ||jsonb_build_object('directoryApplicant',person-'id');
end;
$$;
create function public.portal_leave_read_v3(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
 language sql stable security definer set search_path='' set row_security=on as $$
 select portal_private.leave_sheet_snapshot(p_project_id,portal_private.leave_read_v2(p_project_id,p_expected_actor_id))
$$;
create function public.portal_leave_command_v3(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb)
 returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare result jsonb;
begin
 result:=portal_private.leave_command_v2(p_project_id,p_expected_actor_id,p_request_id,p_command);
 return portal_private.leave_sheet_snapshot(p_project_id,result);
end;
$$;
revoke all on function portal_private.leave_directory_match(uuid),portal_private.leave_sync_directory_applicant(uuid),
 portal_private.leave_sheet_ranges(uuid,jsonb),portal_private.leave_sheet_totals(uuid,jsonb),portal_private.leave_sheet_snapshot(uuid,jsonb),
 public.portal_leave_read_v3(uuid,uuid),public.portal_leave_command_v3(uuid,uuid,uuid,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.portal_leave_read_v3(uuid,uuid),public.portal_leave_command_v3(uuid,uuid,uuid,jsonb) to authenticated;
do $$begin execute format('set local role %I',current_setting('leave_sheet.migration_role')); end;$$;
revoke create on schema public,portal_private from portal_leave_executor;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor,portal_leave_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
