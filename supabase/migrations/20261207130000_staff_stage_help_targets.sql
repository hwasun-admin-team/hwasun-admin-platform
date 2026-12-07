begin;

-- Stage and DOT keys already route responses, files and permissions. Preserve the
-- displayed stage and ordinal at send time so two equal titles can be distinguished
-- after a reorder or a move. Earlier requests retain their actual title snapshots.
alter table portal_private.staff_workflow_stage_help
  add column requested_step_title text,
  add column requested_dot_position smallint,
  add check ((requested_step_title is null)=(requested_dot_position is null)
    and (requested_dot_position is null or (dot_key is not null and requested_dot_position between 1 and 20)));

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;
do $target$
declare
  cmd text:=pg_get_functiondef('portal_private.staff_stage_help_command(uuid,uuid,uuid,jsonb)'::regprocedure);
  list_ text:=pg_get_functiondef('portal_private.staff_stage_help_list(uuid,uuid,uuid,uuid)'::regprocedure);
  change record;
begin
  for change in select * from (values
    ($a$ dot_title_ text;$a$,$b$ dot_title_ text; dot_position_ integer;$b$),
    ($a$ops_keys(cmd-'dotKey'-'material'-'sharedFileIds',array[$a$,
     $b$ops_keys(cmd-'dotKey'-'material'-'sharedFileIds'-'expectedDot',array[$b$),
    ($a$select d->>'title' into dot_title_ from jsonb_array_elements(stage.timeline->'subtasks') d where d->>'key'=dot_;$a$,
     $b$select d->>'title',pos into dot_title_,dot_position_ from jsonb_array_elements(stage.timeline->'subtasks') with ordinality x(d,pos)
        where d->>'key'=dot_;$b$),
    ($a$    select * into person from portal_private.staff_duty_people$a$,
     $b$    if cmd ? 'expectedDot' and (dot_ is null or cmd->'expectedDot' is distinct from jsonb_build_object('title',dot_title_,'position',dot_position_)) then
      raise exception using errcode='40001',message='staff_help_target_changed';
    end if;
    select * into person from portal_private.staff_duty_people$b$),
    ($a$dot_key,dot_title,sender_id$a$,$b$dot_key,dot_title,requested_step_title,requested_dot_position,sender_id$b$),
    ($a$stage.step_title,dot_,dot_title_,p_actor$a$,
     $b$stage.step_title,dot_,dot_title_,case when dot_ is not null then stage.step_title end,dot_position_,p_actor$b$)
  ) edits(anchor,replacement) loop
    if cardinality(string_to_array(cmd,change.anchor))<>2 then raise exception 'Unexpected stage help target dependency'; end if;
    cmd:=replace(cmd,change.anchor,change.replacement);
  end loop;
  execute cmd;
  if cardinality(string_to_array(list_,'''dotTitle'',h.dot_title,'))<>2 then raise exception 'Unexpected stage help projection'; end if;
  execute replace(list_,'''dotTitle'',h.dot_title,',
    '''dotTitle'',h.dot_title,''requestedStepTitle'',h.requested_step_title,''requestedDotPosition'',h.requested_dot_position,');
end;
$target$;
reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
