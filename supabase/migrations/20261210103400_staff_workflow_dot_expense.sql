begin;

-- Record the classification on the canonical DOT alongside its other settings.
-- The existing timeline revision validates and saves the change atomically.
do $expense_validation$
declare
  body text := pg_get_functiondef('portal_private.staff_workflow_timeline_valid(jsonb,boolean)'::regprocedure);
  anchor constant text := $old$c-array['key','title','important','done','evidenceHint','color','recurrence']<>'{}'::jsonb$old$;
begin
  if cardinality(string_to_array(body,anchor)) <> 2 then
    raise exception 'Unexpected workflow DOT validator';
  end if;
  execute replace(body,anchor,$new$c-array['key','title','important','done','evidenceHint','color','recurrence','expense']<>'{}'::jsonb
      or (c ? 'expense' and c->'expense'<>'null'::jsonb and (case
        when jsonb_typeof(c->'expense')='object' then
        (c->'expense')-array['budgetSource','paymentMethod','subject']='{}'::jsonb
        and c->'expense'->>'budgetSource' in ('교육청','지자체')
        and c->'expense'->>'paymentMethod' in ('카드','계좌이체')
        and (not ((c->'expense') ? 'subject') or (
          jsonb_typeof(c->'expense'->'subject')='string'
          and char_length(c->'expense'->>'subject') between 1 and 120
          and c->'expense'->>'subject' !~ '^[[:space:]]*$|[[:cntrl:]]'
        ))
        else false end) is not true)$new$);
end;
$expense_validation$;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Reuse the calendar's existing read paths and their visibility checks.
-- The duty summary contains pairs from all of its stage DOTs, even with no dates.
do $expense_projection$
declare
  change record;
  body text;
begin
  for change in select * from (values
    ('portal_private.staff_workflow_preserve_dot_hints(jsonb,jsonb)',
      $old$'recurrence', prior.dot->'recurrence'$old$,
      $new$'recurrence', prior.dot->'recurrence', 'expense', prior.dot->'expense'$new$),
    ('portal_private.staff_duty_list(uuid,uuid,text)',
      $old$'completedSubtasks',t.completed_subtasks$old$,
      $new$'dotExpenses',coalesce((
        select jsonb_agg(distinct (dot.item->'expense') - 'subject' order by (dot.item->'expense') - 'subject')
        from portal_private.staff_workflow_steps step
        cross join lateral jsonb_array_elements(step.timeline->'subtasks') dot(item)
        where (step.project_id,step.case_id)=(t.project_id,t.id) and jsonb_typeof(dot.item->'expense')='object'
      ),'[]'::jsonb),'completedSubtasks',t.completed_subtasks$new$),
    ('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)',
      $old$'dotTitle',dot.val->>'title',$old$,
      $new$'dotTitle',dot.val->>'title','expense',dot.val->'expense',$new$)
  ) edits(signature,anchor,replacement) loop
    body := pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(body,change.anchor)) <> 2 then
      raise exception 'Unexpected workflow DOT expense dependency: %',change.signature;
    end if;
    execute replace(body,change.anchor,change.replacement);
  end loop;
end;
$expense_projection$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
