begin;

-- A managed account may use its individually checked business pages only.
-- Existing accounts keep the usual combination of role and personal pages.
alter table public.portal_access_accounts
  add column personal_pages_only boolean not null default false;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

do $migration$
declare
  definition text := pg_get_functiondef('portal_private.role_page_read_v5(uuid,uuid,integer)'::regprocedure);
  anchor constant text := '  if p_version<5 and config=''{}''::jsonb then return snap; end if;';
  apply_selection constant text := $policy$
  if exists (select from public.portal_access_accounts a where a.project_id=p_project
      and a.user_id=p_actor and a.status='active' and a.personal_pages_only) then
    if p_version<>5 or (snap->>'canManage')::boolean then
      raise exception using errcode='42501',message='individual workspace policy required';
    end if;
    declare
      selected jsonb;
    begin
      select coalesce(jsonb_agg(p order by p),'[]'::jsonb) into selected
        from public.portal_role_page_extras e
        cross join lateral jsonb_array_elements_text(e.pages) checked(p)
       where e.project_id=p_project and e.user_id=p_actor
         and e.identity_kind=portal_private.role_page_identity_v3(p_project,p_actor,snap->>'role')
         and (snap->'allowedPages') ? p;
      snap:=snap||jsonb_build_object('allowedPages',selected,'personalPages',selected,
        'roleExceptionPages','[]'::jsonb,'legacyWorkspace',false);
    end;
    -- The existing duty workspace separately admits all managed staff unless blocked.
    -- Merge its block into this response only; institution role settings remain shared.
    config:=jsonb_set(config,array[snap->>'role'],to_jsonb(array(
      select unnest(portal_private.role_page_exception_choices_v4(config,snap->>'role'))
      union select 'common-staff-duties'
    )));
  end if;
$policy$;
begin
  if cardinality(string_to_array(definition,anchor))<>2 then
    raise exception 'unrecognized role page reader';
  end if;
  execute replace(definition,anchor,apply_selection||anchor);
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
