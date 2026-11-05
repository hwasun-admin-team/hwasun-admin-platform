-- Correct the education function ACLs as their actual owner. The applied foundation
-- migration is immutable: its non-inheriting runner could not revoke after OWNER TO.
-- No rows, memberships of clients, Auth grants, function bodies or RLS policies change.
do $education_acl$
declare
 runner name:=current_user;
 executor oid:='portal_education_executor'::regrole;
 authenticated_role oid:='authenticated'::regrole;
 targets text[]:=array[
  'portal_private.education_actor()',
  'portal_private.education_role(uuid)',
  'portal_private.education_trim(text)',
  'portal_private.education_key(text)',
  'portal_private.education_text_length(text)',
  'portal_private.education_immutable()',
  'portal_private.education_guard_session()',
  'portal_private.education_guard_journal()',
  'portal_private.education_integer(jsonb,integer,integer)',
  'portal_private.education_command(uuid,uuid,uuid,jsonb)',
  'portal_private.education_read(uuid,uuid)',
  'public.portal_education_command(uuid,uuid,uuid,jsonb)',
  'public.portal_education_read(uuid,uuid)'
 ];
 entries text[]:=array[
  'portal_private.education_command(uuid,uuid,uuid,jsonb)',
  'portal_private.education_read(uuid,uuid)',
  'public.portal_education_command(uuid,uuid,uuid,jsonb)',
  'public.portal_education_read(uuid,uuid)'
 ];
 signature text; target oid; acl_count integer;
begin
 -- Exact ownership is required; do not turn a correction into a broader privilege grant.
 foreach signature in array targets loop
  target:=pg_catalog.to_regprocedure(signature);
  if target is null or not exists(select 1 from pg_catalog.pg_proc p where p.oid=target and p.proowner=executor) then
   raise exception using errcode='42501',message='education ACL correction requires the exact executor-owned functions';
  end if;
 end loop;
 -- ADMIN from CREATEROLE permits this temporary SET grant without inheritance.
 execute pg_catalog.format('grant portal_education_executor to %I with inherit false,set true',runner);
 execute 'set local role portal_education_executor';
 if current_user<>'portal_education_executor' then
  raise exception using errcode='42501',message='education ACL owner role was not entered';
 end if;
 foreach signature in array targets loop
  execute pg_catalog.format('revoke all privileges on function %s from public,anon,authenticated,service_role',signature);
 end loop;
 foreach signature in array entries loop
  execute pg_catalog.format('grant execute on function %s to authenticated',signature);
 end loop;
 -- Check effective privileges as well as the raw ACL. Unexpected grantors or inherited
 -- access must fail the transaction instead of leaving a partially repaired endpoint.
 foreach signature in array targets loop
  target:=pg_catalog.to_regprocedure(signature);
  if pg_catalog.has_function_privilege('anon',target,'EXECUTE')
   or pg_catalog.has_function_privilege('service_role',target,'EXECUTE')
   or pg_catalog.has_function_privilege('authenticated',target,'EXECUTE')<>(signature=any(entries))
   or pg_catalog.has_function_privilege('authenticated',target,'EXECUTE WITH GRANT OPTION') then
   raise exception using errcode='42501',message='education function effective ACL postcondition failed';
  end if;
  if exists(
   select 1 from pg_catalog.pg_proc p,
    lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
   where p.oid=target and
    (a.grantor<>executor or a.privilege_type<>'EXECUTE' or a.is_grantable or
     not(a.grantee=executor or (a.grantee=authenticated_role and signature=any(entries))))
  ) then
   raise exception using errcode='42501',message='education function raw ACL postcondition failed';
  end if;
  select pg_catalog.count(*) into acl_count from pg_catalog.pg_proc p,
   lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a where p.oid=target;
  if acl_count<>(case when signature=any(entries) then 2 else 1 end) then
   raise exception using errcode='42501',message='education function exact ACL count failed';
  end if;
 end loop;
 -- RESET ROLE would restore session_user and lose a caller's preceding SET ROLE.
 execute pg_catalog.format('set local role %I',runner);
 if current_user<>runner then raise exception using errcode='42501',message='education ACL runner role was not restored'; end if;
 execute pg_catalog.format('grant portal_education_executor to %I with inherit false,set false',runner);
 -- Superusers can always SET ROLE; a normal creator must retain neither SET nor inheritance.
 if not (select r.rolsuper from pg_catalog.pg_roles r where r.rolname=runner) and
  (pg_catalog.pg_has_role(runner,executor,'SET') or pg_catalog.pg_has_role(runner,executor,'USAGE')) then
  raise exception using errcode='42501',message='education ACL temporary role privilege was not removed';
 end if;
end;
$education_acl$;
