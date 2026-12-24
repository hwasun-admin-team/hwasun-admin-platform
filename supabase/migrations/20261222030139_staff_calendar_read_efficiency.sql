begin;

-- Work as the original function owner without changing its privileges.
do $enter$
declare may_set boolean;
begin
  select set_option into may_set from pg_auth_members
    where roleid='portal_foundation_executor'::regrole and member=current_user::regrole and grantor=current_user::regrole;
  perform set_config('calendar_reads.membership',case when may_set then 'retain'
    when may_set is false then 'restore' else 'absent' end,true);
  if may_set is null then
    grant portal_foundation_executor to current_user with inherit false, set true;
  elsif not may_set then
    grant portal_foundation_executor to current_user with set true;
  end if;
  if not has_schema_privilege('portal_foundation_executor','portal_private','create') then
    perform set_config('calendar_reads.revoke_create','yes',true);
    grant create on schema portal_private to portal_foundation_executor;
  end if;
end;
$enter$;
set local role portal_foundation_executor;

-- Keep the authorized page, cursor, file projections, completion logic and
-- occurrence overrides intact. Resolve each distinct non-null assignee on
-- that page once. A missing or no-longer-visible person still yields null.
do $read$
declare
  body text := pg_get_functiondef('portal_private.staff_dot_plans_read(uuid,uuid,text,uuid,uuid,uuid)'::regprocedure);
  edit record;
begin
  for edit in select * from (values
    ($old$select coalesce(jsonb_agg(r.payload order by r.id),'[]'::jsonb) into rows_ from ($old$,
     $new$with page as materialized ($new$),
    ($old$select p.id,jsonb_build_object($old$,
     $new$select p.id,p.assignee_id,jsonb_build_object($new$),
    ($old$,'assigneeName',recipient.name$old$, ''),
    ($old$left join lateral portal_private.staff_duty_people(p_project,p.assignee_id) recipient on p.assignee_id is not null and recipient.id=p.assignee_id$old$, ''),
    ($old$) r;$old$,
     $new$), names as materialized (
    select person.id,person.name
    from (select distinct assignee_id from page where assignee_id is not null) a
    cross join lateral portal_private.staff_duty_people(p_project,a.assignee_id) person
    where person.id=a.assignee_id
  )
  select coalesce(jsonb_agg(r.payload || jsonb_build_object('assigneeName',n.name) order by r.id),'[]'::jsonb)
    into rows_ from page r left join names n on n.id=r.assignee_id;$new$)
  ) anchors(needle, replacement) loop
    if cardinality(string_to_array(body,edit.needle)) <> 2 then
      raise exception 'Unexpected staff_dot_plans_read projection';
    end if;
    body := replace(body,edit.needle,edit.replacement);
  end loop;
  execute body;
end;
$read$;

-- The existing projection includes everyone on the actor's team. Reuse it
-- inside this call only. Leave the team predicate and access locks intact.
do $lists$
declare
  body text := pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  needle text := 'select p.id from portal_private.staff_duty_people(p_project) p';
  change record;
begin
  if cardinality(string_to_array(body,needle)) <> 2 then
    raise exception 'Unexpected staff_duty_list projection';
  end if;
  execute replace(body,needle,'select p.id from jsonb_to_recordset(assignees) as p(id uuid,team text)');

  -- Many results can come from the same person. Only DOT events display
  -- this name. Keep the visibility checks on both the event and its task.
  body := pg_get_functiondef('portal_private.staff_results_for(uuid,uuid,boolean,text,boolean,text,uuid)'::regprocedure);
  for change in select * from (values
    ('with latest as (','with latest as materialized ('),
    ('select e.source,e.object_id,e.occurred_at,',
     $new$, dot_people as materialized (
        select p.id,p.name from (select distinct person_id from latest where source='dot' and person_id is not null) a
        cross join lateral portal_private.staff_duty_people(p_project,a.person_id) p where p.id=a.person_id
      )
      select e.source,e.object_id,e.occurred_at,$new$),
    ('left join lateral portal_private.staff_duty_people(p_project,e.person_id) person on',
     'left join dot_people person on')
  ) anchors(needle, replacement) loop
    if cardinality(string_to_array(body,change.needle)) <> 2 then
      raise exception 'Unexpected staff_results_for projection';
    end if;
    body := replace(body,change.needle,change.replacement);
  end loop;
  execute body;
end;
$lists$;

reset role;
do $leave$
begin
  if current_setting('calendar_reads.revoke_create',true)='yes' then
    revoke create on schema portal_private from portal_foundation_executor;
  end if;
  if current_setting('calendar_reads.membership')='absent' then
    revoke portal_foundation_executor from current_user;
  elsif current_setting('calendar_reads.membership')='restore' then
    grant portal_foundation_executor to current_user with set false;
  end if;
end;
$leave$;
commit;
