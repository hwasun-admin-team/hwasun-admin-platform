-- An application is a request for one menu only. Approval delegates to the
-- current, audited v5 personal page command, never to an account/preset writer.
begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;

create table portal_private.account_page_requests (
  id uuid primary key,
  project_id uuid not null references public.portal_projects(id),
  user_id uuid not null references auth.users(id),
  page text not null,
  requested_role text not null,
  account_revision integer not null,
  operator_version text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  created_at timestamptz not null default statement_timestamp(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id),
  check ((status='pending' and decided_at is null and decided_by is null)
      or (status<>'pending' and decided_at is not null and decided_by is not null
          and (user_id=decided_by)=(status='cancelled')))
);
create unique index account_page_requests_open on portal_private.account_page_requests(project_id,user_id,page)
  where status='pending';
create index account_page_requests_queue on portal_private.account_page_requests(project_id,status,created_at desc);
create index account_page_requests_account on portal_private.account_page_requests(user_id,project_id,created_at desc);
create index account_page_requests_reviewer on portal_private.account_page_requests(decided_by);
alter table portal_private.account_page_requests enable row level security;
revoke all on portal_private.account_page_requests from public, anon, authenticated, service_role;
grant select,insert,update(status,decided_at,decided_by) on portal_private.account_page_requests to portal_foundation_executor;
create policy page_request_executor on portal_private.account_page_requests to portal_foundation_executor
  using (true) with check (true);

set local role portal_foundation_executor;
create function portal_private.account_page_requests_v1(
  p_project uuid, p_actor uuid, p_action text, p_id uuid, p_page text
) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
  reviewing boolean := p_action in ('review','approve','reject');
  snap jsonb; person jsonb; command jsonb; outcome text;
  q portal_private.account_page_requests; choices text[] := '{}'; history jsonb;
  account_revision integer; operator_version text; identity_kind text;
  personal_only boolean; ineligible text[] := '{}'; settings public.portal_role_page_settings;
begin
  if p_action is null or p_action not in ('read','review','request','cancel','approve','reject')
      or (p_id is null)<>(p_action in ('read','review')) or (p_page is null)<>(p_action<>'request') then
    raise exception using errcode='22023', message='Invalid page request action';
  end if;
  -- Take the exclusive lock before reading when reviewing a decision. The
  -- actor/tenant check inside role_page_lock also requires current admin rights.
  if p_action in ('approve','reject') then
    perform portal_private.role_page_lock(p_project,p_actor,true);
  end if;
  snap:=portal_private.role_page_read_v5(p_project,p_actor,5);
  if snap ? 'workScope' or (reviewing and (snap->>'canManage')::boolean is not true) then
    raise exception using errcode='42501', message='Page request access denied';
  end if;

  if not reviewing then
    identity_kind:=portal_private.role_page_identity_v3(p_project,p_actor,snap->>'role');
    if identity_kind='operator' then
      account_revision:=0;
      operator_version:=portal_private.role_page_operator_version_v2(p_project,p_actor);
    elsif identity_kind is not null then
      select a.revision,a.personal_pages_only into account_revision,personal_only from public.portal_access_accounts a
       where a.project_id=p_project and a.user_id=p_actor and a.status='active';
    end if;
    if account_revision is not null then
      -- In a personal-only workspace inherited pages are deliberately hidden,
      -- and v5 cannot add them as individual exceptions either.
      if personal_only then
        select * into settings from public.portal_role_page_settings where project_id=p_project;
        ineligible:=portal_private.role_page_inherited_v3(
          portal_private.role_page_base_v2(settings.policies,snap->>'role',settings.v2_policies,false),
          portal_private.role_page_eligible_v2(p_project,p_actor,snap->>'role'),
          portal_private.role_page_exception_choices_v4(settings.role_exceptions,snap->>'role'));
      end if;
      choices:=array(select page from unnest(portal_private.role_page_catalog()) page
        where page not like 'settings-%' and page not like 'dashboard-%'
          and not (page=any(ineligible))
          and page not in ('roadmap','tasks','feedback','handoff')
          and not (snap->'mandatoryPages' ? page or snap->'blockedPages' ? page or snap->'allowedPages' ? page)
        order by page);
    end if;
  end if;

  if p_action='request' then
    if not (p_page=any(choices)) then
      raise exception using errcode='23514', message='Page unavailable for request';
    end if;
    insert into portal_private.account_page_requests(id,project_id,user_id,page,requested_role,account_revision,operator_version)
      values (p_id,p_project,p_actor,p_page,snap->>'role',account_revision,operator_version)
      on conflict(id) do nothing;
    if not found and not exists (select from portal_private.account_page_requests r
        where r.project_id=p_project and r.user_id=p_actor and r.id=p_id and r.page=p_page) then
      raise exception using errcode='40001', message='Page request identity changed';
    end if;
  elsif p_action in ('cancel','approve','reject') then
    select * into q from portal_private.account_page_requests r where r.project_id=p_project and r.id=p_id
      and (r.user_id=p_actor)=(p_action='cancel') for update;
    if not found then
      raise exception using errcode='42501', message='Page request unavailable';
    end if;
    outcome:=case p_action when 'approve' then 'approved' when 'reject' then 'rejected' else 'cancelled' end;
    if q.status='pending' then
      if p_action='approve' then
        select a into person from jsonb_array_elements(snap->'assignments') a
          where a->>'userId'=q.user_id::text and (a->>'canCustomize')::boolean;
        if person is null or person->>'role' is distinct from q.requested_role
            or (person->>'accountRevision')::integer is distinct from q.account_revision
            or person->>'operatorVersion' is distinct from q.operator_version then
          raise exception using errcode='40001', message='Applicant or role changed';
        end if;
        -- Re-read all existing additions inside the same lock. v5 checks the
        -- current role blocks, inherited pages, account and operator versions.
        command:=jsonb_strip_nulls(jsonb_build_object('type','savePersonPages','userId',q.user_id,
          'expectedRevision',snap->'revision','expectedAccountRevision',q.account_revision,
          'expectedOperatorVersion',q.operator_version,'extraPages',(person->'extraPages')||jsonb_build_array(q.page)));
        perform portal_private.role_page_command_v5(p_project,p_actor,gen_random_uuid(),command,5);
      end if;
      update portal_private.account_page_requests set status=outcome,decided_at=statement_timestamp(),decided_by=p_actor
        where id=p_id;
    elsif q.status<>outcome or q.decided_by<>p_actor then
      raise exception using errcode='40001', message='Page request already handled';
    end if;
  end if;

  -- Pending rows stay visible until settled. Only the latest 50 decisions
  -- are needed here. The complete audit trail stays in private storage.
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'userId',r.user_id,'page',r.page,
      'name',coalesce(a.display_name,''),'status',r.status,'createdAt',r.created_at,'decidedAt',r.decided_at)
      order by r.status='pending' desc,coalesce(r.decided_at,r.created_at) desc,r.id),'[]'::jsonb) into history
  from (select r.*,row_number() over(partition by (r.status='pending')
      order by coalesce(r.decided_at,r.created_at) desc,r.id) n
    from portal_private.account_page_requests r
    where r.project_id=p_project and (reviewing or r.user_id=p_actor)) r
  left join (select x->>'userId' uid,x->>'displayName' display_name
    from jsonb_array_elements(snap->'assignments') x where reviewing) a on a.uid=r.user_id::text
  where r.status='pending' or r.n<=50;
  return jsonb_build_object('actorId',p_actor,'projectId',p_project,'admin',reviewing,'items',history,
    'choices',array(select c.page from unnest(choices) c(page) where not exists
      (select from portal_private.account_page_requests r
        where r.project_id=p_project and r.user_id=p_actor and r.page=c.page and r.status='pending')));
end;
$$;
create function public.portal_account_page_requests(
  p_project_id uuid,p_expected_actor_id uuid,p_action text,p_id uuid,p_page text
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.account_page_requests_v1(p_project_id,p_expected_actor_id,p_action,p_id,p_page);
$$;
revoke all on function portal_private.account_page_requests_v1(uuid,uuid,text,uuid,text),
  public.portal_account_page_requests(uuid,uuid,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function portal_private.account_page_requests_v1(uuid,uuid,text,uuid,text),
  public.portal_account_page_requests(uuid,uuid,text,uuid,text) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;
