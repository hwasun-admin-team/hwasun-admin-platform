begin;

-- Table validation runs under the migration owner.
do $validator$
declare
  definition text := pg_get_functiondef('portal_private.staff_duty_structure_valid(jsonb)'::regprocedure);
  anchor constant text := $old$c.item - array['title','workType','section','schedule'] <> '{}'::jsonb$old$;
begin
  if cardinality(string_to_array(definition,anchor)) <> 2 then raise exception 'Unexpected checklist structure validator'; end if;
  execute replace(definition,anchor,$new$c.item - array['title','workType','section','schedule','childKind'] <> '{}'::jsonb
    or (c.item ? 'childKind' and (c.item->>'childKind' in ('band','dot')) is not true)$new$);
end;
$validator$;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- An optional shape belongs to a single checklist entry. Stored entries without
-- a shape retain the calendar's inherited display. Keep the existing command's
-- project lock, ownership, optimistic revision, audit and replay handling.
do $migration$
declare
  edit record;
  definition text;
begin
  for edit in select * from (values
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
     $old$not portal_private.ops_keys(p_command,array['op','id','title','workType','expectedRevision'])$old$,
     $new$not portal_private.ops_keys(p_command - 'childKind',array['op','id','title','workType','expectedRevision'])
      or (p_command ? 'childKind' and (p_command->>'childKind' in ('band','dot')) is not true)$new$),
    ('portal_private.staff_duty_calendar_command(uuid,uuid,uuid,jsonb)',
     $old$child := jsonb_build_object('title',item_title,'workType',p_command->'workType');$old$,
     $new$child := jsonb_build_object('title',item_title,'workType',p_command->'workType')
      || case when p_command ? 'childKind' then jsonb_build_object('childKind',p_command->'childKind') else '{}'::jsonb end;$new$),
    ('portal_private.staff_map_register(uuid,uuid,uuid,text[],text,date,jsonb)',
     $old$'importance',case when n->>'node_kind' in ('dot','occurrence','child') then 'low'$old$,
     $new$'importance',case when n->>'node_kind'='child' and
        source.structure->'checklist'->((n->>'child_index')::integer)->>'childKind'='band' then 'high'
        when n->>'node_kind' in ('dot','occurrence','child') then 'low'$new$)
  ) as edits(signature, anchor, replacement) loop
    definition := pg_get_functiondef(edit.signature::regprocedure);
    if cardinality(string_to_array(definition,edit.anchor)) <> 2 then
      raise exception 'Unexpected checklist definition in %', edit.signature;
    end if;
    execute replace(definition,edit.anchor,edit.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;

commit;
