-- Supplement to protected_foundation_library. No accounts, grants or documents are seeded.
-- Only a foundation approver who is already this project's coordinator may
-- connect a verified Auth account. Existing project roles are never changed.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema portal_private to portal_foundation_executor;
grant usage on schema auth to portal_foundation_executor;
grant select(id,email_confirmed_at) on auth.users to portal_foundation_executor;
-- Auth keeps RLS enabled. Only this nonlogin executor can see confirmation
-- for verified accounts; private helper calls still filter by one supplied UUID.
-- No authenticated/anonymous grant, email read, list RPC or account mutation.
create policy foundation_verified_account_lookup on auth.users for select to portal_foundation_executor
using(email_confirmed_at is not null);
grant insert(project_id,user_id,role) on public.portal_memberships to portal_foundation_executor;
-- SECURITY DEFINER prevents an INSERT policy from recursively expanding its
-- self-table authority query. The executor remains non-bypass, and the query
-- sees only the caller's row through the existing membership SELECT policy.
create function portal_private.foundation_enrollment_authority(p_project uuid) returns boolean
language sql stable security definer set search_path='' set row_security=on as $$
 select portal_private.foundation_approver(p_project) and exists(select 1 from public.portal_memberships where project_id=p_project and user_id=portal_private.foundation_actor() and role='coordinator');
$$;
alter function portal_private.foundation_enrollment_authority(uuid) owner to portal_foundation_executor;
create policy foundation_membership_enroll on public.portal_memberships for insert to portal_foundation_executor
with check(role in ('developer','reviewer') and portal_private.foundation_enrollment_authority(project_id)
 and exists(select 1 from auth.users target where target.id=portal_memberships.user_id and target.email_confirmed_at is not null));
do $migration$ declare original_role text:=current_user;begin
 set local role portal_foundation_executor;
create function portal_private.foundation_enroll_member(p_project uuid,p_target uuid,p_role text) returns void
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
begin
 if p_target is null or p_role is null or p_role not in ('developer','reviewer') or not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then
  raise exception using errcode='42501',message='verified target account required';
 end if;
 if portal_private.foundation_enrollment_authority(p_project) then
  -- Plain INSERT with a narrowly scoped duplicate catch preserves hidden existing
  -- rows without ON CONFLICT requiring target-row SELECT visibility under RLS.
  begin insert into public.portal_memberships(project_id,user_id,role) values(p_project,p_target,p_role);
  exception when unique_violation then null;end;
 end if;
 -- A noncoordinator approver does not enroll anyone. The caller's registry
 -- insert still checks the existing membership FK and fails atomically if absent.
end;
$$;
alter function portal_private.foundation_enroll_member(uuid,uuid,text) owner to portal_foundation_executor;
create or replace function portal_private.foundation_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();r text;op text;d public.portal_foundation_items;u public.portal_foundation_uploads;doc uuid;expected integer;info jsonb;target uuid;target_program text;begin
 if a is null or a is distinct from p_expected_actor_id or p_request_id is null then raise exception using errcode='42501',message='foundation authentication changed';end if;
 select role into r from public.portal_memberships where project_id=p_project_id and user_id=a for share;
 if r is null or r not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='foundation membership required';end if;
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'type') is distinct from 'string' then raise exception using errcode='22023',message='invalid foundation command';end if;
 op:=p_command->>'type';
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,0));
 if op='bootstrap' then
  if (select count(*) from jsonb_object_keys(p_command))<>1 then raise exception using errcode='22023',message='unexpected bootstrap fields';end if;
  if portal_private.foundation_operator(p_project_id) then return jsonb_build_object('operator',true,'canApprove',portal_private.foundation_approver(p_project_id));end if;
  if r<>'coordinator' or exists(select 1 from public.portal_foundation_operators where project_id=p_project_id) then raise exception using errcode='42501',message='foundation bootstrap unavailable';end if;
  insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values(p_project_id,a,true,a);
  return jsonb_build_object('operator',true,'canApprove',true);
 end if;
 if not portal_private.foundation_operator(p_project_id) then raise exception using errcode='42501',message='foundation operator required';end if;
 if op='grantOperator' then
  if not portal_private.foundation_approver(p_project_id) or (select count(*) from jsonb_object_keys(p_command))<>3 or jsonb_typeof(p_command->'canApprove') is distinct from 'boolean' then raise exception using errcode='42501',message='foundation approval authority required';end if;
  begin target:=(p_command->>'userId')::uuid;exception when others then raise exception using errcode='22023',message='invalid operator identity';end;
  if not (p_command->>'canApprove')::boolean and exists(select 1 from public.portal_foundation_operators where project_id=p_project_id and user_id=target and can_approve) and (select count(*) from public.portal_foundation_operators where project_id=p_project_id and can_approve)<=1 then raise exception using errcode='22023',message='last foundation approver required';end if;
  perform portal_private.foundation_enroll_member(p_project_id,target,'developer');
  begin insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values(p_project_id,target,(p_command->>'canApprove')::boolean,a) on conflict(project_id,user_id) do update set can_approve=excluded.can_approve;
  exception when foreign_key_violation or not_null_violation then raise exception using errcode='42501',message='target membership required';end;
  return jsonb_build_object('granted',true);
 elsif op='assignTeacher' then
  if not portal_private.foundation_approver(p_project_id) or (select count(*) from jsonb_object_keys(p_command))<>3 then raise exception using errcode='42501',message='foundation approval authority required';end if;
  begin target:=(p_command->>'userId')::uuid;exception when others then raise exception using errcode='22023',message='invalid teacher identity';end;
  target_program:=p_command->>'programId';
  if target_program is null or length(target_program) not between 1 and 160 or target_program ~ '[\x00-\x1f]' then raise exception using errcode='22023',message='invalid program identity';end if;
  perform portal_private.foundation_enroll_member(p_project_id,target,'reviewer');
  begin insert into public.portal_foundation_teaching_assignments(project_id,user_id,program_id,assigned_by) values(p_project_id,target,target_program,a) on conflict do nothing;
  exception when foreign_key_violation or not_null_violation then raise exception using errcode='42501',message='target membership required';end;
  return jsonb_build_object('assigned',true);
 elsif op='prepare' then
  if (select count(*) from jsonb_object_keys(p_command))<>8 or exists(select 1 from jsonb_object_keys(p_command) k where k not in ('type','itemId','expectedRevision','filename','mime','size','sha256','metadata')) or jsonb_typeof(p_command->'itemId') is distinct from 'string' or jsonb_typeof(p_command->'filename') is distinct from 'string' or jsonb_typeof(p_command->'mime') is distinct from 'string' or jsonb_typeof(p_command->'sha256') is distinct from 'string' or jsonb_typeof(p_command->'metadata') is distinct from 'object' or not portal_private.foundation_metadata(p_command->'metadata') then raise exception using errcode='22023',message='invalid foundation metadata';end if;
  begin doc:=(p_command->>'itemId')::uuid;expected:=(p_command->>'expectedRevision')::integer;exception when others then raise exception using errcode='22023',message='invalid item identity';end;
  if doc is null or expected is null or expected<0 or expected>999 or jsonb_typeof(p_command->'expectedRevision') is distinct from 'number' or (p_command->>'size') !~ '^[1-9][0-9]{0,7}$' or (p_command->>'size')::bigint>20971520 or jsonb_typeof(p_command->'size') is distinct from 'number' or (p_command->>'sha256') !~ '^[a-f0-9]{64}$' or length(p_command->>'filename') not between 1 and 200 or (p_command->>'filename') ~ '[/\\\x00-\x1f]' or portal_private.foundation_mime(p_command->>'filename') is null or portal_private.foundation_mime(p_command->>'filename') is distinct from p_command->>'mime' then raise exception using errcode='22023',message='invalid foundation file';end if;
  select * into u from public.portal_foundation_uploads where id=p_request_id for update;
  if found then
   if u.project_id<>p_project_id or u.actor_id<>a or u.item_id<>doc or u.expected_revision<>expected or u.filename<>p_command->>'filename' or u.mime<>p_command->>'mime' or u.size<>(p_command->>'size')::integer or u.sha256<>p_command->>'sha256' or u.metadata<>p_command->'metadata' or u.status='cancelled' then raise exception using errcode='40001',message='foundation request identity reused';end if;
   return jsonb_build_object('uploadId',u.id,'path',u.path,'committed',u.status='committed');
  end if;
  select * into d from public.portal_foundation_items where project_id=p_project_id and id=doc for update;
  if (expected=0 and found) or (expected>0 and (not found or d.revision<>expected)) then raise exception using errcode='40001',message='foundation revision conflict';end if;
  insert into public.portal_foundation_uploads(id,project_id,item_id,actor_id,expected_revision,filename,mime,size,sha256,metadata,path) values(p_request_id,p_project_id,doc,a,expected,p_command->>'filename',p_command->>'mime',(p_command->>'size')::integer,p_command->>'sha256',p_command->'metadata',p_project_id::text||'/'||a::text||'/'||doc::text||'/'||p_request_id::text) returning * into u;
  return jsonb_build_object('uploadId',u.id,'path',u.path,'committed',false);
 elsif op in ('commit','cancel') then
  if (select count(*) from jsonb_object_keys(p_command))<>1 then raise exception using errcode='22023',message='unexpected upload fields';end if;
  select * into u from public.portal_foundation_uploads where id=p_request_id and project_id=p_project_id and actor_id=a for update;
  if not found then raise exception using errcode='42501',message='foundation upload unavailable';end if;
  if op='cancel' then if u.status='committed' then return jsonb_build_object('cancelled',false);end if;update public.portal_foundation_uploads set status='cancelled' where id=u.id;return jsonb_build_object('cancelled',true);end if;
  if u.status='committed' then return u.result;end if;
  if u.status='cancelled' then raise exception using errcode='40001',message='foundation upload cancelled';end if;
  select * into d from public.portal_foundation_items where project_id=p_project_id and id=u.item_id for update;
  if (u.expected_revision=0 and found) or (u.expected_revision>0 and (not found or d.revision<>u.expected_revision)) then raise exception using errcode='40001',message='foundation revision conflict';end if;
  info:=portal_private.foundation_storage_info(u.path);
  if info is null or info->>'owner' is distinct from a::text or info->>'size' is distinct from u.size::text or info->>'mime' is distinct from u.mime then raise exception using errcode='22023',message='foundation object metadata mismatch';end if;
  if u.expected_revision=0 then
   insert into public.portal_foundation_items(project_id,id,filename,mime,size,revision,original_version_id,current_version_id,metadata,created_by) values(p_project_id,u.item_id,u.filename,u.mime,u.size,1,u.id,u.id,u.metadata,a) returning * into d;
  else
   update public.portal_foundation_items set filename=u.filename,mime=u.mime,size=u.size,revision=revision+1,current_version_id=u.id,metadata=u.metadata,review_state='draft',submitted_by=null,approved_by=null,approved_revision=null,updated_at=statement_timestamp() where project_id=p_project_id and id=u.item_id returning * into d;
  end if;
  insert into public.portal_foundation_versions(project_id,item_id,id,version,filename,mime,size,sha256,path,metadata,created_by) values(p_project_id,u.item_id,u.id,d.revision,u.filename,u.mime,u.size,u.sha256,u.path,u.metadata,a);
  update public.portal_foundation_uploads set status='committed',result=portal_private.foundation_record(d) where id=u.id;
  return portal_private.foundation_record(d);
 elsif op in ('submit','approve') then
  if (select count(*) from jsonb_object_keys(p_command))<>3 or exists(select 1 from jsonb_object_keys(p_command) k where k not in ('type','itemId','expectedRevision')) or jsonb_typeof(p_command->'expectedRevision') is distinct from 'number' then raise exception using errcode='22023',message='unexpected review fields';end if;
  begin doc:=(p_command->>'itemId')::uuid;expected:=(p_command->>'expectedRevision')::integer;exception when others then raise exception using errcode='22023',message='invalid review identity';end;
  select * into d from public.portal_foundation_items where project_id=p_project_id and id=doc for update;
  if not found then raise exception using errcode='42501',message='foundation item unavailable';end if;
  if expected is null or expected not between 1 and 1000 or d.revision<>expected then raise exception using errcode='40001',message='foundation revision conflict';end if;
  if op='approve' and not portal_private.foundation_approver(p_project_id) then raise exception using errcode='42501',message='foundation approver required';end if;
  if op='submit' then
   if d.review_state='draft' then update public.portal_foundation_items set review_state='submitted',submitted_by=a,updated_at=statement_timestamp() where project_id=p_project_id and id=doc returning * into d;
   elsif d.review_state='approved' then raise exception using errcode='40001',message='approved revision is immutable';end if;
  elsif d.review_state='submitted' then update public.portal_foundation_items set review_state='approved',approved_by=a,approved_revision=d.revision,updated_at=statement_timestamp() where project_id=p_project_id and id=doc returning * into d;
  elsif d.review_state<>'approved' then raise exception using errcode='40001',message='submit revision before approval';end if;
  insert into public.portal_foundation_reviews(project_id,item_id,revision,version_id,action,actor_id) values(p_project_id,doc,d.revision,d.current_version_id,case when op='submit' then 'submitted' else 'approved' end,a) on conflict do nothing;
  return portal_private.foundation_record(d);
 end if;
 raise exception using errcode='22023',message='unknown foundation command';end;$$;
alter function portal_private.foundation_command(uuid,uuid,uuid,jsonb) owner to portal_foundation_executor;
-- Private enrollment helper has no public entrypoint or grant-option privilege.
revoke all on function portal_private.foundation_enroll_member(uuid,uuid,text),portal_private.foundation_enrollment_authority(uuid) from public,anon,authenticated,service_role;
execute format('set local role %I',original_role);
end;$migration$;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
