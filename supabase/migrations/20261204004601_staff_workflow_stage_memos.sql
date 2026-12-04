begin;

-- Memos are separate from workflow events, step notes, snapshots and notifications.
create table portal_private.staff_stage_memos (
  project_id uuid not null,
  id uuid not null,
  case_id uuid not null,
  step_key text,
  author_id uuid not null references auth.users(id),
  author_name text not null,
  body text not null check (char_length(body) between 1 and 2000),
  shared boolean not null default false,
  revision integer not null check (revision > 0),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (project_id,id),
  foreign key (project_id,case_id) references portal_private.staff_workflow_cases(project_id,id),
  -- An explicitly removed stage must neither destroy a private memo nor
  -- reveal its existence by refusing the removal. The old memo stays detached.
  foreign key (project_id,case_id,step_key) references portal_private.staff_workflow_steps(project_id,case_id,step_key)
    on delete set null (step_key)
);
create index staff_stage_memos_stage on portal_private.staff_stage_memos(project_id,case_id,step_key,created_at,id);
create index staff_stage_memos_author on portal_private.staff_stage_memos(author_id);

-- A retry remembers the original acknowledgement, without retaining old text.
create table portal_private.staff_stage_memo_receipts (
  project_id uuid not null,
  author_id uuid not null,
  request_id uuid not null,
  memo_id uuid not null,
  revision integer not null check (revision > 0),
  command_hash bytea not null,
  primary key (project_id,author_id,request_id),
  foreign key (project_id,memo_id) references portal_private.staff_stage_memos(project_id,id)
);
create index staff_stage_memo_receipts_memo on portal_private.staff_stage_memo_receipts(project_id,memo_id);

alter table portal_private.staff_stage_memos enable row level security;
alter table portal_private.staff_stage_memo_receipts enable row level security;
revoke all on portal_private.staff_stage_memos,portal_private.staff_stage_memo_receipts from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_stage_memos,portal_private.staff_stage_memo_receipts to portal_foundation_executor;
grant update (body,shared,updated_at,revision) on portal_private.staff_stage_memos to portal_foundation_executor;
create policy staff_stage_memos_read on portal_private.staff_stage_memos for select to portal_foundation_executor
  using (shared or author_id=(select portal_private.foundation_actor()));
create policy staff_stage_memos_insert on portal_private.staff_stage_memos for insert to portal_foundation_executor
  with check (author_id=(select portal_private.foundation_actor()));
create policy staff_stage_memos_update on portal_private.staff_stage_memos for update to portal_foundation_executor
  using (author_id=(select portal_private.foundation_actor())) with check (author_id=(select portal_private.foundation_actor()));
create policy staff_stage_memo_receipts_owner on portal_private.staff_stage_memo_receipts to portal_foundation_executor
  using (author_id=(select portal_private.foundation_actor())) with check (author_id=(select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.staff_stage_memo_scope(p_project uuid,p_actor uuid,p_case uuid,p_step text) returns text
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare actor_name text;
begin
  -- A memo changes no duty state. Case read access is sufficient even after
  -- closure. A targeted help request alone grants no case-wide visibility.
  select s.name into strict actor_name from portal_private.staff_workflow_scope(p_project,p_actor,p_case,false) s;
  if p_step is null or not exists(select from portal_private.staff_workflow_steps
    where (project_id,case_id,step_key)=(p_project,p_case,p_step)) then
    raise exception using errcode='22023',message='staff_workflow_invalid_steps';
  end if;
  return actor_name;
end;
$$;

create function portal_private.staff_stage_memos_read(p_project uuid,p_actor uuid,p_case uuid,p_step text) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
begin
  perform portal_private.staff_stage_memo_scope(p_project,p_actor,p_case,p_step);
  return jsonb_build_object('memos',(select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'text',m.body,'shared',m.shared,'mine',m.author_id=p_actor,'authorName',m.author_name,
    'createdAt',m.created_at,'updatedAt',m.updated_at,'revision',m.revision
  ) order by m.created_at,m.id),'[]'::jsonb)
  from portal_private.staff_stage_memos m where (m.project_id,m.case_id,m.step_key)=(p_project,p_case,p_step)
    and (m.author_id=p_actor or m.shared)));
end;
$$;

create function portal_private.staff_stage_memo_save(p_project uuid,p_actor uuid,p_case uuid,p_step text,p_request uuid,
  p_id uuid,p_expected integer,p_text text,p_shared boolean) returns jsonb
language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  actor_name text; clean_text text:=btrim(p_text,E' \t\r\n'); saved_at timestamptz;
  fingerprint bytea; receipt portal_private.staff_stage_memo_receipts; next_revision integer;
begin
  actor_name:=portal_private.staff_stage_memo_scope(p_project,p_actor,p_case,p_step);
  if p_request is null or p_id is null or p_expected is null or p_expected<0 or p_shared is null
    or clean_text is null or char_length(clean_text) not between 1 and 2000 then
    raise exception using errcode='22023',message='staff_workflow_invalid_command';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('staff-stage-memo/'||p_project||'/'||p_actor,0));
  fingerprint:=sha256(convert_to(jsonb_build_array(p_case,p_step,p_id,p_expected,clean_text,p_shared)::text,'UTF8'));
  select * into receipt from portal_private.staff_stage_memo_receipts
    where (project_id,author_id,request_id)=(p_project,p_actor,p_request);
  if found then
    if fingerprint<>receipt.command_hash then raise exception using errcode='40001',message='staff_workflow_request_conflict'; end if;
    return jsonb_build_object('id',receipt.memo_id,'revision',receipt.revision);
  end if;
  saved_at:=clock_timestamp();
  if p_expected=0 then
    insert into portal_private.staff_stage_memos(project_id,id,case_id,step_key,author_id,author_name,body,shared,revision,created_at,updated_at)
      values(p_project,p_id,p_case,p_step,p_actor,actor_name,clean_text,p_shared,1,saved_at,saved_at)
      on conflict (project_id,id) do nothing returning revision into next_revision;
  else
    update portal_private.staff_stage_memos set body=clean_text,shared=p_shared,revision=revision+1,updated_at=saved_at
      where (project_id,id,case_id,step_key,author_id,revision)=(p_project,p_id,p_case,p_step,p_actor,p_expected)
      returning revision into next_revision;
  end if;
  if next_revision is null then
    if exists (select from portal_private.staff_stage_memos where
        (project_id,id,case_id,step_key,author_id)=(p_project,p_id,p_case,p_step,p_actor)) then
      raise exception using errcode='40001',message='staff_workflow_revision_conflict';
    end if;
    raise exception using errcode='42501',message='staff_workflow_unavailable';
  end if;
  insert into portal_private.staff_stage_memo_receipts(project_id,author_id,request_id,memo_id,revision,command_hash)
    values(p_project,p_actor,p_request,p_id,next_revision,fingerprint);
  return jsonb_build_object('id',p_id,'revision',next_revision);
end;
$$;

create function public.portal_staff_workflow_stage_memos_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_step_key text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_memos_read(p_project_id,p_expected_actor_id,p_case_id,p_step_key);
$$;
create function public.portal_staff_workflow_stage_memo_save_v1(p_project_id uuid,p_expected_actor_id uuid,p_case_id uuid,p_step_key text,
  p_request_id uuid,p_id uuid,p_expected_revision integer,p_text text,p_shared boolean)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_memo_save(p_project_id,p_expected_actor_id,p_case_id,p_step_key,p_request_id,p_id,p_expected_revision,p_text,p_shared);
$$;
revoke all on function portal_private.staff_stage_memo_scope(uuid,uuid,uuid,text),
  portal_private.staff_stage_memos_read(uuid,uuid,uuid,text),portal_private.staff_stage_memo_save(uuid,uuid,uuid,text,uuid,uuid,integer,text,boolean),
  public.portal_staff_workflow_stage_memos_v1(uuid,uuid,uuid,text),public.portal_staff_workflow_stage_memo_save_v1(uuid,uuid,uuid,text,uuid,uuid,integer,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_stage_memos_read(uuid,uuid,uuid,text),portal_private.staff_stage_memo_save(uuid,uuid,uuid,text,uuid,uuid,integer,text,boolean),
  public.portal_staff_workflow_stage_memos_v1(uuid,uuid,uuid,text),public.portal_staff_workflow_stage_memo_save_v1(uuid,uuid,uuid,text,uuid,uuid,integer,text,boolean)
  to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
