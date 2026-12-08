begin;

-- The initial request, formal answer, and recalled answer retain their existing
-- lifecycle. Follow-ups are append-only and may point to a single original.
create table portal_private.staff_stage_help_messages (
  project_id uuid not null, help_id uuid not null, id uuid not null default gen_random_uuid(),
  sender_id uuid not null references auth.users(id), request_id uuid not null,
  body text not null check (length(btrim(body)) between 1 and 2000), file_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  primary key (project_id,id),
  unique (project_id,sender_id,request_id),
  foreign key (project_id,help_id) references portal_private.staff_workflow_stage_help(project_id,id)
);
create index staff_stage_help_message_thread on portal_private.staff_stage_help_messages(project_id,help_id,created_at,id);
alter table portal_private.staff_stage_help_messages enable row level security;
revoke all on portal_private.staff_stage_help_messages from public,anon,authenticated,service_role;
grant select,insert on portal_private.staff_stage_help_messages to portal_foundation_executor;
create policy stage_help_message_reader on portal_private.staff_stage_help_messages for select to portal_foundation_executor
  using (exists(select from portal_private.staff_workflow_stage_help h
    where (h.project_id,h.id)=(staff_stage_help_messages.project_id,staff_stage_help_messages.help_id)
      and (portal_private.foundation_actor() in (h.sender_id,h.recipient_id) or portal_private.access_admin(h.project_id))));
-- Even a future reader of this table cannot return a memo whose canonical
-- original was recalled or is hidden by the original's current evidence ACL.
create policy stage_help_message_original on portal_private.staff_stage_help_messages as restrictive
  for select to portal_foundation_executor using (file_id is null or exists (
    select from portal_private.staff_workflow_stage_help h
    join portal_private.staff_workflow_files f on (f.project_id,f.case_id)=(h.project_id,h.case_id)
    where (h.project_id,h.id)=(staff_stage_help_messages.project_id,staff_stage_help_messages.help_id)
      and f.id=staff_stage_help_messages.file_id and f.committed_at is not null
      and (f.help_request_id=h.id or f.id=any(h.shared_file_ids))
  ));
create policy stage_help_message_writer on portal_private.staff_stage_help_messages for insert to portal_foundation_executor
  with check (sender_id=portal_private.foundation_actor() and exists(select from portal_private.staff_workflow_stage_help h
    where (h.project_id,h.id)=(staff_stage_help_messages.project_id,staff_stage_help_messages.help_id)
      and staff_stage_help_messages.sender_id in (h.sender_id,h.recipient_id) and h.state in ('requested','answered')));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Expose the same write decision to the composer and to the mutation.
do $projection$
declare definition text := pg_get_functiondef('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)'::regprocedure);
begin
  if cardinality(string_to_array(definition,'''canAnswer'',h.recipient_id=p_actor'))<>2 then
    raise exception 'Unexpected help request capability projection';
  end if;
  execute replace(definition,'''canAnswer'',h.recipient_id=p_actor',
    $flag$'canPostMessage',p_actor in (h.sender_id,h.recipient_id) and h.state in ('requested','answered') and c.status='open',
    'canAnswer',h.recipient_id=p_actor$flag$);
end;
$projection$;

create function portal_private.staff_stage_help_messages_read(p_project uuid,p_actor uuid,p_help uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  subject jsonb := portal_private.staff_stage_help_detail(p_project,p_actor,p_help)->0;
  messages_ jsonb;
begin
  -- Use the same source-file projection as the detail drawer. Drafts, revoked
  -- access, withdrawn files and expired request shares also hide their memos.
  with visible_files as (
    select (f->>'id')::uuid id from jsonb_array_elements((subject->'files') || (subject->'sharedFiles')) f
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'helpId',m.help_id,'senderId',m.sender_id,
    'senderName',case when m.sender_id=(subject->>'senderId')::uuid then subject->>'senderName' else subject->>'recipientName' end,
    'body',m.body,'fileId',m.file_id,'createdAt',m.created_at
  ) order by m.created_at,m.id),'[]'::jsonb) into messages_
  from portal_private.staff_stage_help_messages m
  where (m.project_id,m.help_id)=(p_project,p_help)
    and (m.file_id is null or m.file_id in (select id from visible_files));
  return messages_;
end;
$$;

create function portal_private.staff_stage_help_message_send(p_project uuid,p_actor uuid,p_help uuid,p_request uuid,p_body text,p_file uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  subject jsonb;
  existing portal_private.staff_stage_help_messages;
  clean_body text := btrim(p_body);
  message_id uuid;
begin
  -- Serialize with answer, resolve, access changes and recall before checking the target.
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  subject := portal_private.staff_stage_help_detail(p_project,p_actor,p_help)->0;
  if p_actor not in ((subject->>'senderId')::uuid,(subject->>'recipientId')::uuid) then
    raise exception using errcode='42501',message='staff_help_unavailable';
  end if;
  if p_request is null or clean_body is null or length(clean_body) not between 1 and 2000 then
    raise exception using errcode='22023',message='staff_help_invalid';
  end if;
  if p_file is not null and not exists(select from jsonb_array_elements((subject->'files') || (subject->'sharedFiles')) f
    where (f->>'id')::uuid=p_file) then
    raise exception using errcode='42501',message='staff_help_unavailable';
  end if;
  select * into existing from portal_private.staff_stage_help_messages m
    where (m.project_id,m.sender_id,m.request_id)=(p_project,p_actor,p_request);
  if found then
    if (existing.help_id,existing.body,existing.file_id) is distinct from (p_help,clean_body,p_file) then
      raise exception using errcode='40001',message='staff_help_conflict';
    end if;
    return jsonb_build_object('id',existing.id);
  end if;
  if (subject->>'canPostMessage')::boolean is not true then
    raise exception using errcode='40001',message='staff_help_conflict';
  end if;
  insert into portal_private.staff_stage_help_messages(project_id,help_id,sender_id,request_id,body,file_id)
    values (p_project,p_help,p_actor,p_request,clean_body,p_file)
    on conflict (project_id,sender_id,request_id) do nothing returning id into message_id;
  -- A key may already belong to a now-hidden file memo. Never reuse it.
  if not found then raise exception using errcode='40001',message='staff_help_conflict'; end if;
  return jsonb_build_object('id',message_id);
end;
$$;

create function public.portal_staff_workflow_help_messages_v1(p_project_id uuid,p_expected_actor_id uuid,p_help_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_help_messages_read(p_project_id,p_expected_actor_id,p_help_id);
$$;
create function public.portal_staff_workflow_help_message_send_v1(p_project_id uuid,p_expected_actor_id uuid,p_help_id uuid,
  p_request_id uuid,p_body text,p_file_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.staff_stage_help_message_send(p_project_id,p_expected_actor_id,p_help_id,p_request_id,p_body,p_file_id);
$$;
revoke all on function portal_private.staff_stage_help_messages_read(uuid,uuid,uuid),
  portal_private.staff_stage_help_message_send(uuid,uuid,uuid,uuid,text,uuid),
  public.portal_staff_workflow_help_messages_v1(uuid,uuid,uuid),
  public.portal_staff_workflow_help_message_send_v1(uuid,uuid,uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_stage_help_messages_read(uuid,uuid,uuid),
  portal_private.staff_stage_help_message_send(uuid,uuid,uuid,uuid,text,uuid),
  public.portal_staff_workflow_help_messages_v1(uuid,uuid,uuid),
  public.portal_staff_workflow_help_message_send_v1(uuid,uuid,uuid,uuid,text,uuid) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
