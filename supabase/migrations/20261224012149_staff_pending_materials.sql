begin;
set local lock_timeout='3s';

do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('material_gap.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false,set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('material_gap.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- One explicit requirement belongs to one timeline DOT, not every dated
-- occurrence, every reader, or the material on the original that was copied.
-- The source table contains committed originals and reservations; references
-- live separately. RESTRICTIVE policies also hide recalled submissions.
create function portal_private.staff_pending_material_rows(p uuid,u uuid,only_case uuid)
returns table(case_id uuid,case_title text,step_key text,step_title text,dot_key text,dot_title text,
  guidance text,due_on date,done boolean,closed boolean)
language sql stable security invoker set search_path='' set row_security=on as $rows$
  select c.id,t.title,s.step_key,s.title,d.item->>'key',d.item->>'title',
    btrim(substr(ltrim(d.item->>'evidenceHint'),char_length('[자료 등록 필요]')+1)),
    coalesce(pl.next_due,pl.last_due,t.due_on),
    c.status='closed' or t.completed_at is not null or s.status='done'
      or coalesce(d.item->>'done'='true',false) or coalesce(pl.all_checked,false),
    c.status='closed'
  from portal_private.staff_duty_tasks t
  join portal_private.staff_workflow_cases c on (c.project_id,c.id)=(t.project_id,t.id)
  join portal_private.staff_workflow_steps s on (s.project_id,s.case_id)=(c.project_id,c.id)
  cross join lateral jsonb_array_elements(s.timeline->'subtasks') d(item)
  left join lateral (
    select min(coalesce(a.due_on,a.occurrence_on)) filter(where not a.occurrence_done) next_due,
      max(coalesce(a.due_on,a.occurrence_on)) last_due,
      bool_and(a.occurrence_done) all_checked
    from portal_private.staff_workflow_dot_plans a
    where (a.project_id,a.case_id,a.step_key,a.dot_key)=(p,c.id,s.step_key,d.item->>'key')
  ) pl on true
  where u=portal_private.foundation_actor() and (t.project_id,t.assignee_id)=(p,u)
    and (only_case is null or t.id=only_case) and t.deleted_at is null
    and s.status not in ('skipped','not_applicable')
    and starts_with(ltrim(d.item->>'evidenceHint'),'[자료 등록 필요]')
    and not exists (
      select from portal_private.staff_workflow_files f
      where (f.project_id,f.case_id,f.step_key,f.dot_key)=(p,c.id,s.step_key,d.item->>'key')
        and f.kind='material' and f.committed_at is not null
    );
$rows$;

create function portal_private.staff_pending_materials(p uuid,u uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $list$
declare rows_ jsonb;
begin
  perform portal_private.staff_duty_actor(p,u,false);
  select coalesce(jsonb_agg(jsonb_build_object(
    'caseId',r.case_id,'caseTitle',r.case_title,'stepKey',r.step_key,'stepTitle',r.step_title,
    'dotKey',r.dot_key,'dotTitle',r.dot_title,'hint',r.guidance,'dueOn',r.due_on,'done',r.done
  ) order by r.done desc,r.due_on nulls last,r.case_id,r.step_key,r.dot_key),'[]'::jsonb) into rows_
  from portal_private.staff_pending_material_rows(p,u,null) r;
  return jsonb_build_object('items',rows_);
end;
$list$;

-- Keep the generic case, edit, stage, final-evidence and assignment policies
-- unchanged. A closed duty only admits the ONE missing direct DOT original.
-- Check again at commit after the project lock in case another tab finished.
create function portal_private.staff_pending_upload_scope(p uuid,u uuid,c uuid,writing boolean,k text,s text,d text)
returns table(name text,can_manage boolean,can_edit boolean,status text,revision integer)
language plpgsql volatile security invoker set search_path='' set row_security=on as $grant$
declare a record; rev integer;
begin
  if writing and k='material' and s is not null and d is not null then
    select * into strict a from portal_private.staff_duty_actor(p,u,true);
    select w.revision into rev from portal_private.staff_workflow_cases w
      where (w.project_id,w.id,w.status)=(p,c,'closed') and exists (
        select from portal_private.staff_pending_material_rows(p,u,c) r
        where r.closed and (r.step_key,r.dot_key)=(s,d)
      ) for update;
    if found then
      return query select a.name,a.can_manage,true,'closed'::text,rev;
      return;
    end if;
  end if;
  return query select * from portal_private.staff_workflow_scope(p,u,c,writing);
end;
$grant$;

-- Match existing bodies exactly and fail closed on drift. Preserve the
-- caller/uploader checks, metadata, size, MIME and Storage owner verification,
-- idempotent receipts, plus the independent help and plan authorization.
do $integrate$
declare edit record; def text;
begin
  for edit in select * from (values
    ('portal_private.staff_workflow_file_prepare_at(uuid,uuid,uuid,uuid,text,text,text,text,text,integer,text)',
      $src$portal_private.staff_workflow_scope(p_project,p_actor,p_case,f.committed_at is null)$src$,
      $dst$portal_private.staff_pending_upload_scope(p_project,p_actor,p_case,f.committed_at is null,
    case when f.help_request_id is null and f.dot_plan_id is null then p_kind end,p_step,p_dot)$dst$),
    ('portal_private.staff_workflow_file_commit_scope(uuid,uuid,uuid,uuid,boolean)',
      $src$portal_private.staff_workflow_scope(p_project,p_actor,p_case,p_write)$src$,
      $dst$portal_private.staff_pending_upload_scope(p_project,p_actor,p_case,p_write,f.kind,f.step_key,f.dot_key)$dst$),
    ('portal_private.staff_workflow_object_allowed(text,text,boolean)',
      $src$if f.committed_at is null then return scope.can_edit or$src$,
      $dst$if f.committed_at is null then return scope.can_edit or
      (scope.status='closed' and f.kind='material' and f.help_request_id is null and f.dot_plan_id is null
       and exists(select from portal_private.staff_pending_material_rows(f.project_id,actor,f.case_id) r
         where r.closed and (r.step_key,r.dot_key)=(f.step_key,f.dot_key))) or$dst$)
  ) changes(signature,anchor,replacement)
  loop
    def:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(def,edit.anchor))<>2 then raise exception 'Unexpected material gate %',edit.signature; end if;
    execute replace(def,edit.anchor,edit.replacement);
  end loop;
end;
$integrate$;

revoke all on function portal_private.staff_pending_material_rows(uuid,uuid,uuid),
  portal_private.staff_pending_upload_scope(uuid,uuid,uuid,boolean,text,text,text),
  portal_private.staff_pending_materials(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_pending_materials(uuid,uuid) to authenticated;
reset role;
do $leave$
begin
  if current_setting('material_gap.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('material_gap.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('material_gap.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;

create function public.portal_staff_pending_materials_v1(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $rpc$
  select portal_private.staff_pending_materials(p_project_id,p_expected_actor_id);
$rpc$;
revoke all on function public.portal_staff_pending_materials_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.portal_staff_pending_materials_v1(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
