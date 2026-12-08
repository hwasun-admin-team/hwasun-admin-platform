begin;

-- A job can change hands, but that alone must never change who can read its originals.
alter table portal_private.staff_duty_originals
  add column evidence_owner uuid references auth.users(id),
  add column evidence_visibility text not null default 'private' check (evidence_visibility in ('private','selected','project')),
  add column evidence_recipients uuid[] not null default '{}',
  add column evidence_revision integer not null default 0 check (evidence_revision >= 0),
  add check ((evidence_visibility='selected')=(cardinality(evidence_recipients)>0));
alter table portal_private.staff_workflow_files
  add column evidence_owner uuid references auth.users(id),
  add column evidence_requester uuid references auth.users(id),
  add column evidence_visibility text not null default 'private' check (evidence_visibility in ('private','selected','project')),
  add column evidence_recipients uuid[] not null default '{}',
  add column evidence_revision integer not null default 0 check (evidence_revision >= 0),
  add check ((evidence_visibility='selected')=(cardinality(evidence_recipients)>0));

-- Backfill the primary holder when its assignment predates the deposit.
-- Otherwise use the recorded depositor; never extend access to a later holder.
update portal_private.staff_duty_originals o set evidence_owner=
  case when t.assigned_at<=o.committed_at then t.assignee_id else o.uploader end
  from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(o.project_id,o.duty_id);
update portal_private.staff_workflow_files f set evidence_owner=coalesce(
  (select h.sender_id from portal_private.staff_workflow_stage_help h
   where (h.project_id,h.case_id,h.id)=(f.project_id,f.case_id,f.help_request_id)),
  f.dot_plan_recipient,case when t.assigned_at<=f.prepared_at then t.assignee_id end,f.uploader)
  from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(f.project_id,f.case_id);
-- A delegated DOT submission goes to the task holder whose assignment predates
-- the reservation. Do not grant a historical original to a later assignee.
update portal_private.staff_workflow_files f set evidence_requester=t.assignee_id
  from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(f.project_id,f.case_id)
  and f.dot_plan_id is not null and f.dot_plan_recipient is not null and t.assigned_at<=f.prepared_at;
alter table portal_private.staff_duty_originals alter column evidence_owner set not null;
alter table portal_private.staff_workflow_files alter column evidence_owner set not null;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
grant trigger,update(evidence_visibility,evidence_recipients,evidence_revision)
  on portal_private.staff_duty_originals,portal_private.staff_workflow_files to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_evidence_capture_owner() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
declare parent_id uuid;
begin
  if tg_table_name='staff_duty_originals' then
    parent_id:=new.duty_id;
  else
    parent_id:=new.case_id;
    if new.help_request_id is not null then
      select h.sender_id into strict new.evidence_owner from portal_private.staff_workflow_stage_help h
        where (h.project_id,h.case_id,h.id)=(new.project_id,parent_id,new.help_request_id);
      return new;
    end if;
    if new.dot_plan_recipient is not null then
      new.evidence_owner:=new.dot_plan_recipient;
      select t.assignee_id into strict new.evidence_requester from portal_private.staff_duty_tasks t
        where (t.project_id,t.id)=(new.project_id,parent_id);
      return new;
    end if;
  end if;
  select t.assignee_id into strict new.evidence_owner from portal_private.staff_duty_tasks t
    where (t.project_id,t.id)=(new.project_id,parent_id);
  return new;
end;
$$;
create trigger duty_evidence_owner before insert on portal_private.staff_duty_originals
  for each row execute function portal_private.staff_evidence_capture_owner();
create trigger workflow_evidence_owner before insert on portal_private.staff_workflow_files
  for each row execute function portal_private.staff_evidence_capture_owner();

create function portal_private.staff_evidence_manager(p_project uuid,p_owner uuid) returns boolean
language sql stable security invoker set search_path='' set row_security=on as $$
  select exists(select from portal_private.staff_duty_people(p_project,portal_private.foundation_actor()) a
    where a.id=portal_private.foundation_actor() and (a.id=p_owner or portal_private.access_admin(p_project)));
$$;
create function portal_private.staff_evidence_visible(p_project uuid,p_owner uuid,p_visibility text,p_recipients uuid[])
returns boolean language sql stable security invoker set search_path='' set row_security=on as $$
  select exists(select from portal_private.staff_duty_people(p_project,portal_private.foundation_actor()) a
    where a.id=portal_private.foundation_actor() and (a.id=p_owner or portal_private.access_admin(p_project)
      or p_visibility='project' or (p_visibility='selected' and a.id=any(p_recipients))));
$$;

create or replace function portal_private.staff_duty_original_json(f portal_private.staff_duty_originals)
returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
  select jsonb_build_object('id',f.id,'name',f.filename,'mime',f.mime,'size',f.size_bytes,
    'sha256',f.sha256,'uploadedAt',f.committed_at,'visibilityMode',f.evidence_visibility,
    'canManageAccess',portal_private.staff_evidence_manager(f.project_id,f.evidence_owner));
$$;
create or replace function portal_private.staff_workflow_file_json(f portal_private.staff_workflow_files)
returns jsonb language sql stable security invoker set search_path='' set row_security=on as $$
  select jsonb_build_object('id',f.id,'caseId',f.case_id,'dotKey',f.dot_key,'stepKey',f.step_key,
    'kind',f.kind,'name',f.filename,'mime',f.mime,'size',f.size_bytes,'sha256',f.sha256,
    'uploadedAt',f.committed_at,'uploaderName',f.uploader_name,'stageHelpShareable',f.dot_plan_id is null,
    'isResponseOriginal',f.help_request_id is not null or (f.dot_plan_recipient is not null and f.uploader=f.dot_plan_recipient),
    'visibilityMode',f.evidence_visibility,'canManageAccess',portal_private.staff_evidence_manager(f.project_id,f.evidence_owner));
$$;

-- The same RPC addresses a canonical original even when invoked from an alias.
-- The roster and the explicit recipient list are returned only to the file manager.
create function portal_private.staff_evidence_access(p_project uuid,p_actor uuid,p_source text,p_parent uuid,p_file uuid,
  p_action text,p_visibility text,p_recipients uuid[],p_expected_revision integer)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare item record; ids uuid[]; people jsonb;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,p_action='set');
  if p_source is null or p_source not in ('duty','workflow') or p_action is null or p_action not in ('get','set','people') then
    raise exception using errcode='22023',message='staff_evidence_invalid';
  end if;
  select f.* into item from (
    select o.evidence_owner,o.evidence_visibility,o.evidence_recipients,o.evidence_revision
      from portal_private.staff_duty_originals o where p_source='duty' and (o.project_id,o.duty_id,o.id)=(p_project,p_parent,p_file)
        and o.committed_at is not null
    union all
    select w.evidence_owner,w.evidence_visibility,w.evidence_recipients,w.evidence_revision
      from portal_private.staff_workflow_files w where p_source='workflow' and (w.project_id,w.case_id,w.id)=(p_project,p_parent,p_file)
        and w.committed_at is not null
  ) f where exists(select from portal_private.staff_duty_tasks t where (t.project_id,t.id)=(p_project,p_parent) and t.deleted_at is null);
  if not found or not portal_private.staff_evidence_manager(p_project,item.evidence_owner) then
    raise insufficient_privilege using message='staff_evidence_unavailable';
  end if;
  if p_action='people' then
    select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'team',p.team) order by p.name,p.id),'[]') into people
      from portal_private.staff_duty_people(p_project) p;
    return people;
  end if;
  if p_action='set' then
    if p_visibility is null or p_visibility not in ('private','selected','project') or p_expected_revision is null
      or p_expected_revision<0 or p_recipients is null or coalesce(array_ndims(p_recipients),1)<>1
      or (p_visibility='selected')<>(cardinality(p_recipients)>0) then
      raise exception using errcode='22023',message='staff_evidence_invalid';
    end if;
    select coalesce(array_agg(p.id order by p.id),'{}') into ids from portal_private.staff_duty_people(p_project) p
      where p.id=any(p_recipients);
    if cardinality(ids)<>cardinality(p_recipients) then
      raise exception using errcode='22023',message='staff_evidence_invalid_recipients';
    end if;
    if (item.evidence_visibility,item.evidence_recipients) is not distinct from (p_visibility,ids)
        and (item.evidence_revision=p_expected_revision or item.evidence_revision-1=p_expected_revision) then
      null; -- Replayed successful save or a no-op. Never overwrite a newer change.
    elsif item.evidence_revision<>p_expected_revision then
      raise exception using errcode='40001',message='staff_evidence_conflict';
    else
      if p_source='duty' then
        update portal_private.staff_duty_originals set evidence_visibility=p_visibility,
          evidence_recipients=ids,evidence_revision=evidence_revision+1
          where (project_id,duty_id,id,evidence_revision)=(p_project,p_parent,p_file,p_expected_revision);
      else
        update portal_private.staff_workflow_files set evidence_visibility=p_visibility,
          evidence_recipients=ids,evidence_revision=evidence_revision+1
          where (project_id,case_id,id,evidence_revision)=(p_project,p_parent,p_file,p_expected_revision);
      end if;
      if not found then raise exception using errcode='40001',message='staff_evidence_conflict'; end if;
      item.evidence_visibility:=p_visibility; item.evidence_recipients:=ids; item.evidence_revision:=item.evidence_revision+1;
    end if;
  end if;
  return jsonb_build_object('visibility',item.evidence_visibility,'recipientIds',item.evidence_recipients,
    'revision',item.evidence_revision,'canManage',true);
end;
$$;
create function public.portal_staff_evidence_access_v1(p_project_id uuid,p_expected_actor_id uuid,p_source text,
  p_parent_id uuid,p_file_id uuid,p_action text,p_visibility text default null,p_recipients uuid[] default '{}',
  p_expected_revision integer default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_evidence_access(p_project_id,p_expected_actor_id,p_source,p_parent_id,p_file_id,
    p_action,p_visibility,p_recipients,p_expected_revision);
$$;

revoke all on function portal_private.staff_evidence_capture_owner(),portal_private.staff_evidence_manager(uuid,uuid),
  portal_private.staff_evidence_visible(uuid,uuid,text,uuid[]),portal_private.staff_evidence_access(uuid,uuid,text,uuid,uuid,text,text,uuid[],integer),
  public.portal_staff_evidence_access_v1(uuid,uuid,text,uuid,uuid,text,text,uuid[],integer) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_evidence_access(uuid,uuid,text,uuid,uuid,text,text,uuid[],integer),
  public.portal_staff_evidence_access_v1(uuid,uuid,text,uuid,uuid,text,text,uuid[],integer) to authenticated;
reset role;
create policy duty_evidence_acl_update on portal_private.staff_duty_originals for update to portal_foundation_executor
  using (committed_at is not null and portal_private.staff_evidence_manager(project_id,evidence_owner))
  with check (committed_at is not null and portal_private.staff_evidence_manager(project_id,evidence_owner));
create policy workflow_evidence_acl_update on portal_private.staff_workflow_files for update to portal_foundation_executor
  using (committed_at is not null and portal_private.staff_evidence_manager(project_id,evidence_owner))
  with check (committed_at is not null and portal_private.staff_evidence_manager(project_id,evidence_owner));

-- Filter original rows before any archive, timeline, linked task, handoff, or
-- file count is projected. The caller's existing task/participant scope still applies.
-- The routing role can see only identifiers, not any file names or bytes.
-- Preserve attachments even when the current timeline editor cannot list them.
grant portal_dot_route_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_dot_route_executor;
set local role portal_dot_route_executor;
create function portal_private.staff_dot_loses_original(p_project uuid,p_case uuid,p_step text,p_dots jsonb)
returns boolean language sql stable security definer set search_path='' set row_security=on as $$
  select exists(select from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id,f.step_key)=(p_project,p_case,p_step) and f.dot_key is not null
      and not exists(select from jsonb_array_elements(p_dots) d where d->>'key'=f.dot_key));
$$;
revoke all on function portal_private.staff_dot_loses_original(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_dot_loses_original(uuid,uuid,text,jsonb) to portal_foundation_executor;
reset role;
revoke create on schema portal_private from portal_dot_route_executor;
grant portal_dot_route_executor to current_user with inherit false,set false;

grant trigger on portal_private.staff_workflow_stage_help,portal_private.staff_workflow_dot_plans to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.staff_workflow_preserve_dot_files() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
begin
  if portal_private.staff_dot_loses_original(old.project_id,old.case_id,old.step_key,new.timeline->'subtasks') or exists (
    select from portal_private.staff_workflow_material_links l
    where (l.project_id,l.case_id,l.step_key)=(old.project_id,old.case_id,old.step_key)
      and not exists(select from jsonb_array_elements(new.timeline->'subtasks') d where d->>'key'=l.dot_key)
  ) then raise exception using errcode='22023',message='staff_workflow_dot_has_evidence'; end if;
  return new;
end;
$$;

create function portal_private.staff_workflow_evidence_read(f portal_private.staff_workflow_files)
returns boolean language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare actor uuid := portal_private.foundation_actor(); h portal_private.staff_workflow_stage_help;
begin
  if actor is null or not exists(select from portal_private.staff_duty_people(f.project_id,actor)) then return false; end if;
  if f.committed_at is null then return f.uploader=actor; end if;
  if portal_private.access_admin(f.project_id) then return true; end if;

  if f.help_request_id is not null then
    select * into h from portal_private.staff_workflow_stage_help
      where (project_id,case_id,id)=(f.project_id,f.case_id,f.help_request_id);
    if not found then return false; end if;
    -- Uploading bytes prepares a reply. Only 'answer' delivers it.
    if h.answered_at is null or h.state not in ('answered','resolved') then return f.uploader=actor; end if;
    if actor in (h.sender_id,f.uploader) then return true; end if;
  end if;

  if f.dot_plan_id is not null and f.dot_plan_recipient is not null then
    -- The dedicated DOT file submission has no second 'answer' transition.
    -- Its destination is captured at upload; reassigning the task cannot inherit it.
    if f.uploader=f.dot_plan_recipient and f.evidence_requester=actor then return true; end if;
    if actor=f.dot_plan_recipient and not exists(select from portal_private.staff_workflow_dot_plans p
      where (p.project_id,p.case_id,p.id,p.assignee_id)=(f.project_id,f.case_id,f.dot_plan_id,actor)) then
      return false;
    end if;
  end if;

  return portal_private.staff_evidence_visible(f.project_id,f.evidence_owner,f.evidence_visibility,f.evidence_recipients);
end;
$$;

-- A list of source IDs on a help request, DOT assignment, or handoff is a
-- selection of files already shared with that addressee. It is not an ACL.
create function portal_private.staff_evidence_can_forward(f portal_private.staff_workflow_files, recipient uuid)
returns boolean language sql stable security invoker set search_path='' set row_security=on as $$
  select f.committed_at is not null and f.kind='material'
    and portal_private.staff_evidence_manager(f.project_id,f.evidence_owner)
    and (f.evidence_visibility='project' or (f.evidence_visibility='selected' and recipient=any(f.evidence_recipients)))
    and exists(select from portal_private.staff_duty_people(f.project_id,recipient) p where p.id=recipient);
$$;

create function portal_private.staff_evidence_check_reference_recipients() returns trigger
language plpgsql security invoker set search_path='' set row_security=on as $$
declare recipient uuid; eligible integer;
begin
  if cardinality(new.shared_file_ids)=0 then return new; end if;
  if tg_table_name='staff_workflow_stage_help' then recipient:=new.recipient_id;
  else recipient:=new.assignee_id; end if;
  select count(*) into eligible from portal_private.staff_workflow_files f
    where (f.project_id,f.case_id)=(new.project_id,new.case_id) and f.id=any(new.shared_file_ids)
      and portal_private.staff_evidence_can_forward(f,recipient);
  if eligible<>cardinality(new.shared_file_ids) then
    raise exception using errcode='42501',message='staff_evidence_share_required';
  end if;
  return new;
end;
$$;
create trigger workflow_help_check_reference_access before insert or update of recipient_id,shared_file_ids
  on portal_private.staff_workflow_stage_help for each row execute function portal_private.staff_evidence_check_reference_recipients();
create trigger dot_plan_check_reference_access before insert or update of assignee_id,shared_file_ids
  on portal_private.staff_workflow_dot_plans for each row execute function portal_private.staff_evidence_check_reference_recipients();

-- The legacy Storage gates still handle pending writes, named handoffs, help
-- inboxes in private cases, and current assignment scope. A committed row in a
-- visible parent has already passed the same restrictive ACL as its metadata.
do $visibility$
declare def text; edit record;
begin
  def:=pg_get_functiondef('portal_private.staff_workflow_object_allowed(text,text,boolean)'::regprocedure);
  if cardinality(string_to_array(def,'  if p_insert and f.committed_at is not null then return false; end if;'))<>2 then
    raise exception 'Unexpected workflow original storage gate'; end if;
  execute replace(def,'  if p_insert and f.committed_at is not null then return false; end if;',
    $gate$  if p_insert and f.committed_at is not null then return false; end if;
  if not p_insert and f.committed_at is not null and exists (
    select from portal_private.staff_duty_tasks t
    join lateral portal_private.staff_duty_people(f.project_id,actor) a on a.id=actor
    where (t.project_id,t.id)=(f.project_id,f.case_id) and t.deleted_at is null
      and portal_private.staff_duty_visible_for(t.project_id,t.id,t.assignee_id,t.shared_team,actor,a.team,portal_private.access_admin(t.project_id))
  ) then return true; end if;$gate$);

  def:=pg_get_functiondef('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)'::regprocedure);
  -- A help subject or free-text request may itself identify a sensitive document.
  -- Sharing the surrounding task does not disclose either party's correspondence.
  if cardinality(string_to_array(def,'  where h.project_id=p_project and ('))<>2 then
    raise exception 'Unexpected stage help participation scope'; end if;
  def:=replace(def,'  where h.project_id=p_project and (',
    '  where h.project_id=p_project and (actor.can_manage or p_actor in (h.sender_id,h.recipient_id)) and (');
  if cardinality(string_to_array(def,'p_actor in (h.sender_id,t.assignee_id) or actor.can_manage'))<>2 then
    raise exception 'Unexpected stage help resolution projection'; end if;
  execute replace(def,'p_actor in (h.sender_id,t.assignee_id) or actor.can_manage','p_actor=h.sender_id or actor.can_manage');

  def:=pg_get_functiondef('portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  if cardinality(string_to_array(def,'where (sh.project_id,sh.id)=(p_project,(cmd->>''id'')::uuid)'))<>2 then
    raise exception 'Unexpected stage help command scope'; end if;
  execute replace(def,'where (sh.project_id,sh.id)=(p_project,(cmd->>''id'')::uuid)',
    $scope$where (sh.project_id,sh.id)=(p_project,(cmd->>'id')::uuid)
      and (op<>'resolve' or actor.can_manage or p_actor=sh.sender_id)$scope$);

  -- Purchase readers may see the ledger but must not discover private original
  -- IDs. Receipt and statement IDs are bound to their original handoff, even
  -- when IDs happen to coincide across cases in the same project.
  if to_regprocedure('portal_private.staff_purchase_read(uuid,uuid,uuid,uuid)') is not null then
    def:=pg_get_functiondef('portal_private.staff_purchase_read(uuid,uuid,uuid,uuid)'::regprocedure);
    for edit in select * from (values
      ('preregistrationFileId','preregistration_file_id','preregistration_case_id'),
      ('photoFileId','photo_file_id','photo_case_id'),
      ('receiptFileId','receipt_file_id',null),
      ('statementFileId','statement_file_id',null)
    ) as fields(label,column_name,case_column) loop
      if cardinality(string_to_array(def,format('%L,x.%I',edit.label,edit.column_name)))<>2 then
        raise exception 'Unexpected purchase evidence field: %',edit.label;
      end if;
      def:=replace(def,format('%L,x.%I',edit.label,edit.column_name),format('%L,',edit.label) ||
        case when edit.case_column is not null then format(
          '(select f.id from portal_private.staff_workflow_files f where (f.project_id,f.case_id,f.id)=(p_project,x.%I,x.%I) and f.committed_at is not null)',
          edit.case_column,edit.column_name)
        else format('(select f.id from portal_private.staff_workflow_handoff_files hf join portal_private.staff_workflow_files f using(project_id,case_id)
          where (hf.project_id,hf.handoff_id,hf.file_id)=(p_project,x.handoff_id,x.%I) and f.id=hf.file_id and f.committed_at is not null)',edit.column_name)
        end);
    end loop;
    execute def;
  end if;

  -- Final-evidence publication is also opt-in. Existing discovery scopes stay
  -- in place while file-level RLS determines which finals may appear.
  for edit in select * from (values
    ('portal_private.staff_workflow_file_list(uuid,uuid,uuid)',' and (f.kind=''material'' or finals)',1),
    ('portal_private.staff_workflow_file_list(uuid,uuid,uuid)',' and (f.kind=''material'' or portal_private.staff_workflow_can_read_final(p_project,r.source_case_id,p_actor,actor.can_manage))',1),
    ('portal_private.staff_map_material_uses(uuid,uuid[],uuid[],uuid[])',' and (f.kind=''material'' or f.case_id=any(p_finals))',2),
    ('portal_private.staff_map_overview_mode(uuid,uuid,boolean)',' and (f.kind=''material'' or src.can_edit)',1),
    ('portal_private.staff_map_file_rows(uuid,uuid,jsonb,uuid,uuid)',' and (f.kind=''material'' or portal_private.staff_workflow_can_read_final(p_project,src.id,p_actor,actor.can_manage))',1),
    ('portal_private.staff_duty_select_files(uuid,uuid,uuid,jsonb)',' and (f.kind=''material'' or portal_private.staff_workflow_can_read_final(p_project,t.id,p_actor,actor.can_manage))',1)
  ) as edits(signature,anchor,expected) loop
    def:=pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(def,edit.anchor))<>edit.expected+1 then
      raise exception 'Unexpected final-evidence projection: %',edit.signature;
    end if;
    execute replace(def,edit.anchor,'');
  end loop;
end;
$visibility$;
revoke all on function portal_private.staff_workflow_evidence_read(portal_private.staff_workflow_files),
  portal_private.staff_evidence_can_forward(portal_private.staff_workflow_files,uuid),
  portal_private.staff_evidence_check_reference_recipients() from public,anon,authenticated,service_role;
reset role;

create policy duty_original_evidence_scope on portal_private.staff_duty_originals as restrictive for select to portal_foundation_executor using (
  (committed_at is null and uploader=(select portal_private.foundation_actor()))
  or (committed_at is not null and portal_private.staff_evidence_visible(project_id,evidence_owner,evidence_visibility,evidence_recipients)));
drop policy workflow_dot_file_metadata_scope on portal_private.staff_workflow_files;
create policy workflow_file_evidence_scope on portal_private.staff_workflow_files as restrictive for select to portal_foundation_executor
  using (portal_private.staff_workflow_evidence_read(staff_workflow_files));

alter policy workflow_handoff_files_write on portal_private.staff_workflow_handoff_files with check (exists (
  select from portal_private.staff_workflow_handoffs h join portal_private.staff_workflow_files f
    on (f.project_id,f.case_id,f.id)=(h.project_id,staff_workflow_handoff_files.case_id,staff_workflow_handoff_files.file_id)
    where (h.project_id,h.id)=(staff_workflow_handoff_files.project_id,staff_workflow_handoff_files.handoff_id)
      and h.sender_id=(select portal_private.foundation_actor()) and portal_private.staff_evidence_can_forward(f,h.recipient_id)
));
revoke trigger on portal_private.staff_workflow_stage_help,portal_private.staff_workflow_dot_plans from portal_foundation_executor;
revoke trigger on portal_private.staff_duty_originals,portal_private.staff_workflow_files from portal_foundation_executor;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
