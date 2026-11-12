-- Bind the existing permitted Auth column lookups at definition time. Supabase's
-- postgres role may use auth but cannot delegate schema USAGE; no schema/role
-- privileges are widened here. Runtime column ACLs and existing Auth RLS remain.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_foundation_executor;
do $auth_lookup_fix$
declare original_role text:=current_user;auth_acl aclitem[];column_name text;begin
 select nspacl into auth_acl from pg_namespace where nspname='auth';
 foreach column_name in array array['id','email','email_confirmed_at','deleted_at','banned_until','is_anonymous'] loop
  if not has_column_privilege('portal_foundation_executor','auth.users',column_name,'select') then raise exception 'Auth column prerequisite is missing';end if;
 end loop;
 create function portal_private.access_auth_lookup(p_user uuid) returns jsonb
 language sql stable security invoker set search_path='' set row_security=on
 begin atomic
  select jsonb_build_object('verified',email_confirmed_at is not null and deleted_at is null and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=statement_timestamp()),'email',coalesce(email,'')) from auth.users where id=p_user;
 end;
 alter function portal_private.access_auth_lookup(uuid) owner to portal_foundation_executor;
 set local role portal_foundation_executor;
 revoke all on function portal_private.access_auth_lookup(uuid) from public,anon,authenticated,service_role;
 create or replace function portal_private.access_verified(p_user uuid) returns boolean language sql stable security invoker set search_path='' set row_security=on as $$select coalesce((portal_private.access_auth_lookup(p_user)->>'verified')::boolean,false);$$;
create or replace function portal_private.access_account_json(p public.portal_access_accounts) returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$select jsonb_build_object('userId',p.user_id,'email',coalesce(portal_private.access_auth_lookup(p.user_id)->>'email',''),'name',p.name,'kind',p.kind,'status',p.status,'instructorId',p.instructor_id,'revision',p.revision,'permissions',p.permissions);$$;
create or replace function portal_private.access_admin_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare actor uuid:=portal_private.foundation_actor();r jsonb;begin
 if actor is null or actor is distinct from p_expected_actor_id then raise exception using errcode='42501',message='account authentication changed';end if;
 perform portal_private.access_lock(p_project_id,false);
 if not portal_private.access_admin(p_project_id) then raise exception using errcode='42501',message='account administrator required';end if;
 select jsonb_build_object('contractVersion','account-access-1','projectId',p_project_id,
 'institution',(select jsonb_build_object('code',code,'label',label,'enabled',enabled,'revision',revision) from public.portal_access_institutions where project_id=p_project_id),
 'requests',coalesce((select jsonb_agg(portal_private.access_request_json(q)||jsonb_build_object('userId',q.user_id,'email',coalesce(portal_private.access_auth_lookup(q.user_id)->>'email',''),'candidateIds',to_jsonb(portal_private.access_candidates(q.project_id,q.name,q.phone))) order by q.created_at desc,q.id) from public.portal_access_link_requests q where q.project_id=p_project_id),'[]'::jsonb),
 'accounts',coalesce((select jsonb_agg(portal_private.access_account_json(a) order by a.name,a.user_id) from public.portal_access_accounts a where project_id=p_project_id),'[]'::jsonb),
 'instructors',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',data->>'name','phone',data->>'phone','revision',revision) order by data->>'name',id) from public.portal_people_records where project_id=p_project_id and kind='instructor' and data->>'status'='active' and not portal_private.access_person_deleted(project_id,id)),'[]'::jsonb)) into r;
 return r;
end;$$;


 execute format('set local role %I',original_role);
 if (select nspacl from pg_namespace where nspname='auth') is distinct from auth_acl then raise exception 'Auth namespace ACL changed unexpectedly';end if;
 if has_function_privilege('anon','portal_private.access_auth_lookup(uuid)','execute') or has_function_privilege('authenticated','portal_private.access_auth_lookup(uuid)','execute') or has_function_privilege('service_role','portal_private.access_auth_lookup(uuid)','execute') then raise exception 'Auth lookup must remain executor-only';end if;
end $auth_lookup_fix$;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
