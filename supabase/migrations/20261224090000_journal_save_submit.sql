-- A completed journal can be saved and submitted in one call. Preserve
-- existing draft, submit, review and correction commands for older clients.
-- Reuse each current writer's authorization, locks and validation. Only the
-- local action is normalized; the original command remains the replay key.
begin;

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

do $scheduled$
declare
  body text:=replace(pg_get_functiondef('portal_private.journal_command(uuid,uuid,uuid,jsonb)'::regprocedure),chr(13),'');
  command_marker text:=$old$action text:=p_command->>'type';$old$;
  save_marker text:=$old$    insert into portal_private.journal_lessons
      (project_id,program_id,instructor_id,lesson,revision,status,topic,content,notes,photos,updated_at,saved_by,session_date)
    values (p_project,course.program_id,course.instructor_id,n,1,'draft',p_command->>'topic',p_command->>'content',
      coalesce(p_command->>'notes',item.notes,''),p_command->'photos',at_time,p_actor,lesson_date)
    on conflict(project_id,program_id,instructor_id,lesson) do update set
      revision=item.revision+1,topic=excluded.topic,content=excluded.content,notes=excluded.notes,
      photos=excluded.photos,updated_at=excluded.updated_at,saved_by=excluded.saved_by,session_date=excluded.session_date
    returning * into item;
  else$old$;
  update_marker text:=$old$    update portal_private.journal_lessons set
      revision=item.revision+1,status=item.status,reason=item.reason,updated_at=at_time,
      submitted_at=item.submitted_at,submitted_by=item.submitted_by,
      submitted_by_staff=item.submitted_by_staff,session_date=lesson_date,
      reviewed_at=item.reviewed_at,approved_at=item.approved_at
    where project_id=p_project and program_id=course.program_id and instructor_id=course.instructor_id and lesson=n
    returning * into item;
  end if;$old$;
begin
  if cardinality(string_to_array(body,command_marker))<>2
      or cardinality(string_to_array(body,save_marker))<>2
      or cardinality(string_to_array(body,update_marker))<>2
      or position('journal_can_review(scope,course.instructor_id)' in body)=0
      or position('journal_duplicate_date' in body)=0
      or position('journal_incomplete' in body)=0 then
    raise exception 'unexpected regular journal writer';
  end if;

  body:=replace(body,command_marker,$new$action text:=case p_command->>'type'
    when 'save_submit' then 'save' else p_command->>'type' end;$new$);

  -- Stage the validated fields in memory. For a combined command the
  -- ordinary submit guard must also succeed before any lesson is written.
  body:=replace(body,save_marker,$new$    item.status:=coalesce(item.status,'draft');
    item.topic:=p_command->>'topic';
    item.content:=p_command->>'content';
    item.notes:=coalesce(p_command->>'notes',item.notes,'');
    item.photos:=p_command->'photos';
    item.saved_by:=p_actor;
    if p_command->>'type'='save_submit' then action:='submit'; end if;
  end if;
  if action<>'save' then$new$);

  -- One revision and one audit event for the whole user action. Keep the
  -- original saved_by on a separate submit, review, return or approval.
  execute replace(body,update_marker,$new$  end if;
  if item.revision is null then
    insert into portal_private.journal_lessons
      (project_id,program_id,instructor_id,lesson,revision,status,topic,content,notes,photos,
       updated_at,saved_by,session_date,submitted_at,submitted_by,submitted_by_staff)
    values (p_project,course.program_id,course.instructor_id,n,1,item.status,item.topic,item.content,item.notes,
      item.photos,at_time,item.saved_by,lesson_date,item.submitted_at,item.submitted_by,coalesce(item.submitted_by_staff,false))
    returning * into item;
  else
    update portal_private.journal_lessons set
      revision=item.revision+1,status=item.status,reason=item.reason,updated_at=at_time,
      topic=item.topic,content=item.content,notes=item.notes,photos=item.photos,saved_by=item.saved_by,
      submitted_at=item.submitted_at,submitted_by=item.submitted_by,
      submitted_by_staff=item.submitted_by_staff,session_date=lesson_date,
      reviewed_at=item.reviewed_at,approved_at=item.approved_at
    where project_id=p_project and program_id=course.program_id and instructor_id=course.instructor_id
      and lesson=n and revision=item.revision
    returning * into item;
    if not found then raise exception using errcode='40001',message='journal_revision'; end if;
  end if;$new$);
end;
$scheduled$;

do $flexible$
declare
  body text:=replace(pg_get_functiondef('portal_private.journal_flex(uuid,uuid,jsonb)'::regprocedure),chr(13),'');
  command_marker text:=$old$action:=c->>'type';$old$;
  submit_marker text:=$old$elsif action='submit' then$old$;
  review_marker text:=$old$else
      entry.status:='reviewed';$old$;
begin
  if cardinality(string_to_array(body,command_marker))<>2
      or cardinality(string_to_array(body,submit_marker))<>2
      or cardinality(string_to_array(body,review_marker))<>2
      or position('flex_author' in body)=0 or position('flex_fields' in body)=0 then
    raise exception 'unexpected activity journal writer';
  end if;

  -- The activity writer already stages all inputs before its single write.
  -- Let save_submit use the same owner/revision checks as save and flow into
  -- the existing completeness, date and activity-kind checks for submit.
  body:=replace(body,command_marker,$new$action:=case c->>'type'
      when 'save_submit' then 'save' else c->>'type' end;$new$);
  body:=replace(body,submit_marker,$new$end if;
    if action='submit' or c->>'type'='save_submit' then$new$);
  execute replace(body,review_marker,$new$elsif action='review' then
      entry.status:='reviewed';$new$);
end;
$flexible$;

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

notify pgrst,'reload schema';
commit;
