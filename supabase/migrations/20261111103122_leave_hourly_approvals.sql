-- V2 keeps one unit = 0.25 day; a half-unit is one confirmed work hour.
-- No account, manager, approver, grant or application is seeded.
begin;
grant portal_leave_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_leave_executor;
alter table public.portal_leave_profiles add column default_contact text not null default '' check(length(default_contact)<=100);
grant update(default_contact) on public.portal_leave_profiles to portal_leave_executor;
alter table public.portal_leave_grants alter column total_units type numeric(8,1) using total_units::numeric;
alter table public.portal_leave_grants add constraint leave_grant_half_units check(total_units*2=trunc(total_units*2));
alter table public.portal_leave_requests drop constraint portal_leave_requests_units_check;
alter table public.portal_leave_requests alter column units type numeric(8,1) using units::numeric;
alter table public.portal_leave_requests add constraint leave_request_half_units check(units between 0.5 and 1464 and units*2=trunc(units*2));
alter table public.portal_leave_requests add column approval jsonb not null default '{"stage":"author","viceApproverId":null,"directorApproverId":null,"author":null,"vice":null,"director":null}';
grant update(approval) on public.portal_leave_requests to portal_leave_executor;
-- Existing completed decisions remain legacy facts, without invented approvers.
update public.portal_leave_requests set approval=jsonb_set(approval,'{stage}','"legacy"') where status in ('approved','used','cancelRequested') or status='cancelled';
-- A submitted v1 form has no two-stage routing. Return only pending forms to
-- draft with an explicit SYSTEM event; do not invent an applicant action.
alter table public.portal_leave_events alter column actor_id drop not null;
with previous as materialized(select * from public.portal_leave_requests where status='submitted'), changed as (
 update public.portal_leave_requests r set status='draft',revision=r.revision+1,submitted_at=null,decided_by=null,decided_at=null,decision_note='시스템 호환 전환: 부원장·교육원장 결재선을 선택하여 다시 제출하세요.',updated_at=statement_timestamp()
 from previous p where r.project_id=p.project_id and r.id=p.id returning r.project_id,r.id,r.user_id,to_jsonb(p) as before_record,to_jsonb(r) as after_record
) insert into public.portal_leave_events(project_id,request_id,user_id,actor_id,action,note,before_record,after_record) select project_id,id,user_id,null,'migrationReset','SYSTEM: 시간 단위·2단계 결재 전환. 기존 대기 기록 보존; 사용자 결재 아님.',before_record,after_record from changed;
create table public.portal_leave_approvers(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),stage text not null check(stage in ('vice','director')),enabled boolean not null default true,granted_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),primary key(project_id,user_id,stage),foreign key(project_id,user_id) references public.portal_memberships(project_id,user_id) on delete cascade);
create index leave_approvers_user on public.portal_leave_approvers(user_id);
create index leave_approvers_granter on public.portal_leave_approvers(granted_by);
alter table public.portal_leave_approvers enable row level security;
revoke all on public.portal_leave_approvers from public,anon,authenticated,service_role;
grant select,insert,update(enabled) on public.portal_leave_approvers to portal_leave_executor;
create policy leave_approvers_executor on public.portal_leave_approvers to portal_leave_executor using(portal_private.leave_member(project_id)) with check(portal_private.leave_member(project_id));
create function portal_private.leave_reviewer(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$select portal_private.leave_member(p_project) and exists(select 1 from public.portal_leave_approvers where project_id=p_project and user_id=(select auth.uid()) and enabled);$$;
create function portal_private.leave_nominated(p_project uuid,p_approval jsonb) returns boolean language sql stable security invoker set search_path='' as $$select portal_private.leave_member(p_project) and exists(select 1 from public.portal_leave_approvers where project_id=p_project and user_id=(select auth.uid()) and enabled and (stage='vice' and p_approval->>'viceApproverId'=auth.uid()::text or stage='director' and p_approval->>'directorApproverId'=auth.uid()::text));$$;
alter function portal_private.leave_reviewer(uuid) owner to portal_leave_executor;
alter function portal_private.leave_nominated(uuid,jsonb) owner to portal_leave_executor;
drop policy leave_scoped_executor on public.portal_leave_requests;
-- This NOLOGIN executor needs to finish a rejection after clearing routing.
-- The RPC read below applies the narrower current-nomination output filter.
create policy leave_scoped_executor on public.portal_leave_requests to portal_leave_executor using(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id) or portal_private.leave_reviewer(project_id))) with check(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id) or portal_private.leave_reviewer(project_id)));
drop policy leave_scoped_executor on public.portal_leave_profiles;
create policy leave_scoped_executor on public.portal_leave_profiles to portal_leave_executor using(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id) or exists(select 1 from public.portal_leave_approvers ap where ap.project_id=portal_leave_profiles.project_id and ap.user_id=portal_leave_profiles.user_id and ap.enabled) or exists(select 1 from public.portal_leave_requests r where r.project_id=portal_leave_profiles.project_id and r.user_id=portal_leave_profiles.user_id and portal_private.leave_nominated(r.project_id,r.approval)))) with check(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id)));
drop policy leave_scoped_executor on public.portal_leave_grants;
create policy leave_scoped_executor on public.portal_leave_grants to portal_leave_executor using(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id) or exists(select 1 from public.portal_leave_requests r where r.project_id=portal_leave_grants.project_id and r.user_id=portal_leave_grants.user_id and portal_private.leave_nominated(r.project_id,r.approval)))) with check(portal_private.leave_member(project_id) and portal_private.leave_manager(project_id));
drop policy leave_scoped_executor on public.portal_leave_events;
create policy leave_scoped_executor on public.portal_leave_events to portal_leave_executor using(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id) or exists(select 1 from public.portal_leave_requests r where r.project_id=portal_leave_events.project_id and r.id=portal_leave_events.request_id and portal_private.leave_nominated(r.project_id,r.approval)))) with check(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id) or portal_private.leave_reviewer(project_id)));
create function portal_private.leave_quantity(p jsonb,p_key text,p_min numeric,p_max numeric) returns numeric language plpgsql immutable security invoker set search_path='' as $$declare v text;n numeric;begin v:=p->>p_key;if jsonb_typeof(p->p_key) is distinct from 'number' or v !~ '^(0|[1-9][0-9]{0,5})(\.[05])?$' then raise exception using errcode='22023',message='quantity requires whole hours';end if;n:=v::numeric;if n not between p_min and p_max or n*2<>trunc(n*2) then raise exception using errcode='22023',message='hour quantity out of range';end if;return n;end;$$;
create function portal_private.leave_validate_hour_rows(p_rows jsonb) returns void language plpgsql immutable security invoker set search_path='' as $$declare entry jsonb;n numeric;duration integer;begin
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 2928 then raise exception using errcode='22023',message='hourly allocations required';end if;
 for entry in select value from jsonb_array_elements(p_rows) loop
  if not portal_private.leave_fields(entry,array['date','units','startTime','endTime']) then raise exception using errcode='22023',message='complete hourly row required';end if;
  perform portal_private.leave_date(entry->>'date');n:=portal_private.leave_quantity(entry,'units',0.5,4);
  if jsonb_typeof(entry->'startTime') is distinct from 'string' or jsonb_typeof(entry->'endTime') is distinct from 'string' or entry->>'startTime' !~ '^(09|1[0-6]):00$' or entry->>'endTime' !~ '^(1[0-7]):00$' or entry->>'startTime'>=entry->>'endTime' then raise exception using errcode='22023',message='whole hours within confirmed 09 to 17 schedule required';end if;
  duration:=(substring(entry->>'endTime',1,2)::integer-substring(entry->>'startTime',1,2)::integer)*60;
  if n*120<>duration then raise exception using errcode='22023',message='hour duration and units disagree';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_rows) d group by d->>'date' having sum((d->>'units')::numeric)>4) then raise exception using errcode='22023',message='daily total exceeds eight hours';end if;
 if exists(select 1 from (select d->>'startTime' as starts,lag(d->>'endTime') over(partition by d->>'date' order by d->>'startTime',d->>'endTime') as prior_end from jsonb_array_elements(p_rows) d) ordered where ordered.prior_end>ordered.starts) then raise exception using errcode='22023',message='same-day hourly ranges overlap';end if;
end;$$;
create function portal_private.leave_profile_json_v2(p public.portal_leave_profiles) returns jsonb language sql immutable security invoker set search_path='' as $$select portal_private.leave_profile_json(p)||jsonb_build_object('defaultContact',p.default_contact);$$;
create function portal_private.leave_request_json_v2(p public.portal_leave_requests) returns jsonb language sql immutable security invoker set search_path='' as $$select portal_private.leave_request_json(p)||jsonb_build_object('approval',p.approval);$$;
create function portal_private.leave_read_v2(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql stable security definer set search_path='' set row_security=on as $$declare a uuid:=auth.uid();m boolean;rv boolean;initialized boolean;begin
 if a is null or a is distinct from p_expected_actor_id or not portal_private.leave_member(p_project_id) then raise exception using errcode='42501',message='leave project access unavailable';end if;
 m:=portal_private.leave_manager(p_project_id);rv:=portal_private.leave_reviewer(p_project_id);select exists(select 1 from public.portal_leave_managers where project_id=p_project_id and enabled) into initialized;
 return jsonb_build_object('contractVersion','leave-2','projectId',p_project_id,'actorId',a,'initialized',initialized,'canInitialize',not initialized and portal_private.leave_can_initialize(p_project_id),'canManage',m,'canReview',rv,
 'approvers',coalesce((select jsonb_agg(jsonb_build_object('userId',ap.user_id,'displayName',p.display_name,'stage',ap.stage) order by ap.stage,ap.user_id) from public.portal_leave_approvers ap join public.portal_leave_profiles p using(project_id,user_id) where ap.project_id=p_project_id and ap.enabled and p.verified),'[]'::jsonb),
 'managerIds',case when m then coalesce((select jsonb_agg(user_id order by user_id) from public.portal_leave_managers where project_id=p_project_id and enabled),'[]'::jsonb) else '[]'::jsonb end,
 'profiles',coalesce((select jsonb_agg(portal_private.leave_profile_json_v2(p) order by p.user_id) from public.portal_leave_profiles p where p.project_id=p_project_id and (m or p.user_id=a or exists(select 1 from public.portal_leave_requests r where r.project_id=p_project_id and r.user_id=p.user_id and portal_private.leave_nominated(p_project_id,r.approval)))),'[]'::jsonb),
 'grants',coalesce((select jsonb_agg(portal_private.leave_grant_json(g) order by g.period_start,g.id) from public.portal_leave_grants g where g.project_id=p_project_id),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg(portal_private.leave_request_json_v2(r) order by r.updated_at desc,r.id) from public.portal_leave_requests r where r.project_id=p_project_id and (m or r.user_id=a or portal_private.leave_nominated(p_project_id,r.approval))),'[]'::jsonb),
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'requestId',e.request_id,'userId',e.user_id,'action',e.action,'note',e.note,'createdAt',e.created_at) order by e.created_at desc,e.id) from public.portal_leave_events e where e.project_id=p_project_id),'[]'::jsonb));
end;$$;

create function portal_private.leave_command_v2(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=auth.uid();m boolean;typ text;target uuid;item uuid;expected integer;profile public.portal_leave_profiles;old_request public.portal_leave_requests;r public.portal_leave_requests;g public.portal_leave_grants;receipt public.portal_leave_receipts;v jsonb;part jsonb;day date;first_day date;last_day date;amount numeric;used_units numeric;opening_units numeric;txt text;act text;remark text:='';reqid uuid;before_value jsonb;after_value jsonb;subject uuid;role_name text;basis_value jsonb;as_of date;completed_months integer;tenure_years integer;max_days integer;confirmed_months integer;grant_start date;grant_end date;existing_grant public.portal_leave_grants;vice_id uuid;director_id uuid;approval_stage text;actor_profile public.portal_leave_profiles;empty_approval jsonb:='{"stage":"author","viceApproverId":null,"directorApproverId":null,"author":null,"vice":null,"director":null}'::jsonb;
begin
 if a is null or a is distinct from p_expected_actor_id or p_project_id is null or p_request_id is null or jsonb_typeof(p_command) is distinct from 'object' or not portal_private.leave_member(p_project_id) then raise exception using errcode='42501',message='leave project access unavailable';end if;
 -- Every writer for this project uses one transaction lock. Balance, overlap,
 -- grant and manager checks are repeated after waiting; two approvals cannot overspend.
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,194857));
 select role into role_name from public.portal_memberships where project_id=p_project_id and user_id=a and role in ('coordinator','developer','reviewer') for share;
 if not found then raise exception using errcode='42501',message='leave membership changed';end if;
 m:=portal_private.leave_manager(p_project_id);typ:=p_command->>'type';subject:=a;
 select * into receipt from public.portal_leave_receipts where project_id=p_project_id and id=p_request_id;
 if found then
  if receipt.actor_id<>a or receipt.command<>p_command then raise exception using errcode='40001',message='leave operation identity reused';end if;
  return portal_private.leave_read_v2(p_project_id,a);
 end if;
 if typ='initialize' then
  if not portal_private.leave_fields(p_command,array['type']) then raise exception using errcode='22023',message='invalid leave initialization';end if;
  perform 1 from public.portal_foundation_operators where project_id=p_project_id and user_id=a and can_approve for share;
  if not found or role_name<>'coordinator' or exists(select 1 from public.portal_leave_managers where project_id=p_project_id and enabled) then raise exception using errcode='42501',message='explicit HR initialization authority required';end if;
  insert into public.portal_leave_managers(project_id,user_id,granted_by) values(p_project_id,a,a) on conflict(project_id,user_id) do update set enabled=true;
 elsif typ='setManager' then
  if not m or not portal_private.leave_fields(p_command,array['type','userId','enabled']) or jsonb_typeof(p_command->'enabled') is distinct from 'boolean' then raise exception using errcode='42501',message='HR manager authority required';end if;
  target:=(p_command->>'userId')::uuid;subject:=target;
  if not (p_command->>'enabled')::boolean and target=a and (select count(*) from public.portal_leave_managers where project_id=p_project_id and enabled)<2 then raise exception using errcode='22023',message='at least one HR manager required';end if;
  insert into public.portal_leave_managers(project_id,user_id,enabled,granted_by) values(p_project_id,target,(p_command->>'enabled')::boolean,a) on conflict(project_id,user_id) do update set enabled=excluded.enabled;
 elsif typ='setApprover' then
  if not m or not portal_private.leave_fields(p_command,array['type','userId','stage','enabled']) or p_command->>'stage' not in ('vice','director') or jsonb_typeof(p_command->'enabled') is distinct from 'boolean' then raise exception using errcode='42501',message='explicit HR manager authority required';end if;
  target:=(p_command->>'userId')::uuid;subject:=target;
  select * into actor_profile from public.portal_leave_profiles where project_id=p_project_id and user_id=target;
  if (p_command->>'enabled')::boolean then
   if not found or not actor_profile.verified then raise exception using errcode='22023',message='verified approver profile required';end if;
  elsif not exists(select 1 from public.portal_leave_approvers where project_id=p_project_id and user_id=target and stage=p_command->>'stage') then raise exception using errcode='22023',message='existing approver assignment required for revocation';end if;
  select to_jsonb(x) into before_value from public.portal_leave_approvers x where x.project_id=p_project_id and x.user_id=target and x.stage=p_command->>'stage';
  insert into public.portal_leave_approvers(project_id,user_id,stage,enabled,granted_by) values(p_project_id,target,p_command->>'stage',(p_command->>'enabled')::boolean,a)
  on conflict(project_id,user_id,stage) do update set enabled=excluded.enabled;
  select to_jsonb(x) into after_value from public.portal_leave_approvers x where x.project_id=p_project_id and x.user_id=target and x.stage=p_command->>'stage';
 elsif typ='saveProfile' then
  if not portal_private.leave_fields(p_command,array['type','expectedRevision','profile']) or not (portal_private.leave_fields(p_command->'profile',array['displayName','affiliation','jobTitle','hiredOn']) or portal_private.leave_fields(p_command->'profile',array['displayName','affiliation','jobTitle','hiredOn','defaultContact'])) then raise exception using errcode='22023',message='invalid leave profile';end if;
  expected:=portal_private.leave_int(p_command,'expectedRevision',0,999999);v:=p_command->'profile';if not(v ? 'defaultContact') then v:=v||jsonb_build_object('defaultContact','');end if;perform portal_private.leave_text(v,'defaultContact',100);
  txt:=portal_private.leave_text(v,'displayName',100,true);perform portal_private.leave_text(v,'affiliation',150,true);perform portal_private.leave_text(v,'jobTitle',100,true);day:=portal_private.leave_date(v->>'hiredOn');
  if day>(statement_timestamp() at time zone 'Asia/Seoul')::date then raise exception using errcode='22023',message='hire date cannot be in future';end if;
  select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=a;
  if found and profile.revision<>expected or not found and expected<>0 then raise exception using errcode='40001',message='leave profile revision conflict';end if;
  before_value:=case when expected=0 then null else portal_private.leave_profile_json_v2(profile) end;
  insert into public.portal_leave_profiles(project_id,user_id,display_name,affiliation,job_title,hired_on,default_contact) values(p_project_id,a,v->>'displayName',v->>'affiliation',v->>'jobTitle',day,v->>'defaultContact')
   on conflict(project_id,user_id) do update set display_name=excluded.display_name,affiliation=excluded.affiliation,job_title=excluded.job_title,hired_on=excluded.hired_on,default_contact=excluded.default_contact,verified=case when row(public.portal_leave_profiles.display_name,public.portal_leave_profiles.affiliation,public.portal_leave_profiles.job_title,public.portal_leave_profiles.hired_on)=row(excluded.display_name,excluded.affiliation,excluded.job_title,excluded.hired_on) then public.portal_leave_profiles.verified else false end,revision=public.portal_leave_profiles.revision+1 returning * into profile;
  after_value:=portal_private.leave_profile_json_v2(profile);
 elsif typ='verifyProfile' then
  if not m or not portal_private.leave_fields(p_command,array['type','userId','expectedRevision']) then raise exception using errcode='42501',message='HR manager authority required';end if;
  target:=(p_command->>'userId')::uuid;subject:=target;expected:=portal_private.leave_int(p_command,'expectedRevision',1,999999);
  select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=target;
  if not found or profile.revision<>expected then raise exception using errcode='40001',message='leave profile revision conflict';end if;
  before_value:=portal_private.leave_profile_json_v2(profile);
  update public.portal_leave_profiles set verified=true,revision=revision+1 where project_id=p_project_id and user_id=target returning * into profile;
  after_value:=portal_private.leave_profile_json_v2(profile);
 elsif typ='grant' then
  if not m or not portal_private.leave_fields(p_command,array['type','id','userId','periodStart','periodEnd','totalUnits','openingUsage','note','expectedRevision','basis']) then raise exception using errcode='42501',message='HR manager authority required';end if;
  target:=(p_command->>'userId')::uuid;subject:=target;item:=(p_command->>'id')::uuid;grant_start:=portal_private.leave_date(p_command->>'periodStart');grant_end:=portal_private.leave_date(p_command->>'periodEnd');amount:=portal_private.leave_quantity(p_command,'totalUnits',0,1464);remark:=portal_private.leave_text(p_command,'note',1000,true);expected:=portal_private.leave_int(p_command,'expectedRevision',0,999999);basis_value:=p_command->'basis';
  if not portal_private.leave_fields(basis_value,array['asOf','attendance80','confirmedFullMonths']) or jsonb_typeof(basis_value->'attendance80') is distinct from 'boolean' then raise exception using errcode='22023',message='confirmed attendance basis required';end if;
  as_of:=portal_private.leave_date(basis_value->>'asOf');confirmed_months:=portal_private.leave_int(basis_value,'confirmedFullMonths',0,12);
  select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=target;
  if not found or not profile.verified then raise exception using errcode='22023',message='verified staff profile required';end if;
  if grant_start<profile.hired_on or grant_end<grant_start or grant_end-grant_start>366 or as_of not between grant_start and grant_end or as_of>(statement_timestamp() at time zone 'Asia/Seoul')::date or exists(select 1 from public.portal_leave_grants g0 where g0.project_id=p_project_id and g0.user_id=target and g0.id<>item and grant_start<=g0.period_end and grant_end>=g0.period_start) then raise exception using errcode='22023',message='grant periods must not overlap and basis must be current';end if;
  -- This is the supplied employment-rule table, not a declaration of all legal
  -- entitlements. No automatic carryover, lapse or hourly conversion is applied.
  completed_months:=(extract(year from as_of)::integer-extract(year from profile.hired_on)::integer)*12+extract(month from as_of)::integer-extract(month from profile.hired_on)::integer;
  if (profile.hired_on+make_interval(months=>completed_months))::date>as_of then completed_months:=completed_months-1;end if;
  tenure_years:=completed_months/12;
  if tenure_years<1 then
   if confirmed_months>least(completed_months,11) then raise exception using errcode='22023',message='first year accrual requires completed full-attendance months';end if;
   max_days:=confirmed_months;
  elsif not (basis_value->>'attendance80')::boolean then
   -- Confirmed months refer to the documented attendance year, which need
   -- not be the grant period. Do not infer prior-year attendance from tenure.
   max_days:=confirmed_months;
  else max_days:=case when tenure_years>=6 then 21 when tenure_years>=5 then 20 when tenure_years>=4 then 17 when tenure_years>=3 then 16 else 15 end;end if;
  if amount>max_days*4 then raise exception using errcode='22023',message='grant exceeds confirmed supplied-rule basis';end if;
  if jsonb_typeof(p_command->'openingUsage') is distinct from 'array' or jsonb_array_length(p_command->'openingUsage')>13 then raise exception using errcode='22023',message='invalid opening usage';end if;
  opening_units:=0;
  for part in select value from jsonb_array_elements(p_command->'openingUsage') loop
   if not portal_private.leave_fields(part,array['month','units']) or part->>'month' !~ '^[0-9]{4}-[0-9]{2}$' then raise exception using errcode='22023',message='invalid opening month';end if;
   day:=portal_private.leave_date((part->>'month')||'-01');
   if to_char(grant_start,'YYYY-MM')>part->>'month' or to_char(grant_end,'YYYY-MM')<part->>'month' then raise exception using errcode='22023',message='opening usage outside grant period';end if;
   opening_units:=opening_units+portal_private.leave_quantity(part,'units',0,124);
  end loop;
  if (select count(distinct value->>'month') from jsonb_array_elements(p_command->'openingUsage'))<>jsonb_array_length(p_command->'openingUsage') or opening_units>amount then raise exception using errcode='22023',message='opening usage exceeds grant or duplicates month';end if;
  select * into existing_grant from public.portal_leave_grants where project_id=p_project_id and id=item;
  if found then
   if existing_grant.revision<>expected then raise exception using errcode='40001',message='leave grant revision conflict';end if;
   if existing_grant.user_id<>target or existing_grant.period_start<>grant_start or existing_grant.period_end<>grant_end then raise exception using errcode='22023',message='grant period and staff identity cannot change';end if;
   select coalesce(sum(x.units),0) into used_units from public.portal_leave_requests x where x.project_id=p_project_id and x.user_id=target and x.form->>'kind'='annual' and x.form->>'grantId'=item::text and x.status in ('approved','used','cancelRequested');
   if opening_units+used_units>amount then raise exception using errcode='22023',message='corrected grant cannot fall below opening and committed usage';end if;
   before_value:=portal_private.leave_grant_json(existing_grant);
   update public.portal_leave_grants set total_units=amount,opening_usage=p_command->'openingUsage',basis=basis_value,revision=revision+1,note=remark,confirmed_by=a,confirmed_at=statement_timestamp() where project_id=p_project_id and id=item returning * into g;
  else
   if expected<>0 then raise exception using errcode='40001',message='leave grant revision conflict';end if;
   insert into public.portal_leave_grants(project_id,id,user_id,period_start,period_end,total_units,opening_usage,basis,note,confirmed_by) values(p_project_id,item,target,grant_start,grant_end,amount,p_command->'openingUsage',basis_value,remark,a) returning * into g;
  end if;
  after_value:=portal_private.leave_grant_json(g);
 elsif typ='saveRequest' then
  if not portal_private.leave_fields(p_command,array['type','id','expectedRevision','form','allocations']) or not portal_private.leave_fields(p_command->'form',array['kind','reason','contact','startTime','endTime','appliedOn','grantId']) then raise exception using errcode='22023',message='invalid leave application';end if;
  item:=(p_command->>'id')::uuid;expected:=portal_private.leave_int(p_command,'expectedRevision',0,999999);v:=p_command->'form';
  if v->>'kind' not in ('annual','sick','family','other') or jsonb_typeof(v->'kind') is distinct from 'string' then raise exception using errcode='22023',message='invalid leave kind';end if;
  perform portal_private.leave_text(v,'reason',1000,true);perform portal_private.leave_text(v,'contact',100);perform portal_private.leave_text(v,'startTime',5);perform portal_private.leave_text(v,'endTime',5);perform portal_private.leave_date(v->>'appliedOn');
  if (v->>'startTime'='')<>(v->>'endTime'='') or v->>'startTime'<>'' and ((v->>'startTime') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or (v->>'endTime') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then raise exception using errcode='22023',message='enter both valid start and end time';end if;
  if v->'grantId'<>'null'::jsonb then perform (v->>'grantId')::uuid;end if;
  if v->>'kind'<>'annual' and v->'grantId'<>'null'::jsonb then raise exception using errcode='22023',message='nonannual leave cannot deduct annual grant';end if;
  select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=a;
  if not found then raise exception using errcode='22023',message='staff profile required';end if;
  perform portal_private.leave_validate_hour_rows(p_command->'allocations');
  select sum((d->>'units')::numeric),min((d->>'date')::date),max((d->>'date')::date) into amount,first_day,last_day from jsonb_array_elements(p_command->'allocations') d;
  if first_day<profile.hired_on or last_day-first_day>=366 then raise exception using errcode='22023',message='hourly request dates must follow hire date and fit one year';end if;
  v:=jsonb_set(v,'{startTime}',to_jsonb((select d->>'startTime' from jsonb_array_elements(p_command->'allocations') d order by d->>'date',d->>'startTime' limit 1)));
  v:=jsonb_set(v,'{endTime}',to_jsonb((select d->>'endTime' from jsonb_array_elements(p_command->'allocations') d order by d->>'date' desc,d->>'endTime' desc limit 1)));
  select * into old_request from public.portal_leave_requests where project_id=p_project_id and id=item;
  if found and (old_request.user_id<>a or old_request.revision<>expected or old_request.status not in ('draft','rejected')) or not found and expected<>0 then raise exception using errcode='40001',message='leave request revision conflict';end if;
  before_value:=case when expected=0 then null else portal_private.leave_request_json_v2(old_request) end;
  insert into public.portal_leave_requests(project_id,id,user_id,applicant,form,allocations,units,approval) values(p_project_id,item,a,jsonb_build_object('displayName',profile.display_name,'affiliation',profile.affiliation,'jobTitle',profile.job_title,'hiredOn',profile.hired_on),v,(select jsonb_agg(value order by value->>'date',value->>'startTime') from jsonb_array_elements(p_command->'allocations')),amount,empty_approval)
  on conflict(project_id,id) do update set applicant=excluded.applicant,form=excluded.form,allocations=excluded.allocations,units=excluded.units,approval=empty_approval,status='draft',revision=public.portal_leave_requests.revision+1,submitted_at=null,decided_by=null,decided_at=null,decision_note='',updated_at=statement_timestamp() returning * into r;
  reqid:=item;after_value:=portal_private.leave_request_json_v2(r);
 elsif typ='transition' then
  act:=p_command->>'action';
  if not (portal_private.leave_fields(p_command,array['type','id','expectedRevision','action','comment']) or act='submit' and portal_private.leave_fields(p_command,array['type','id','expectedRevision','action','comment','viceApproverId','directorApproverId'])) then raise exception using errcode='22023',message='invalid staged leave transition';end if;
  item:=(p_command->>'id')::uuid;expected:=portal_private.leave_int(p_command,'expectedRevision',1,999999);remark:=portal_private.leave_text(p_command,'comment',1000);
  select * into r from public.portal_leave_requests where project_id=p_project_id and id=item;
  if not found or r.revision<>expected then raise exception using errcode='40001',message='leave request revision conflict';end if;
  subject:=r.user_id;reqid:=item;before_value:=portal_private.leave_request_json_v2(r);approval_stage:=r.approval->>'stage';
  if act in ('submit','cancel','requestCancel') then
   if r.user_id<>a then raise exception using errcode='42501',message='only applicant may submit or cancel';end if;
  elsif act in ('approve','reject') then
   if r.user_id=a or approval_stage not in ('vice','director') or (case when approval_stage='vice' then r.approval->>'viceApproverId' else r.approval->>'directorApproverId' end) is distinct from a::text then raise exception using errcode='42501',message='only nominated current-stage approver may decide';end if;
   perform 1 from public.portal_leave_approvers where project_id=p_project_id and user_id=a and stage=approval_stage and enabled for share;
   if not found then raise exception using errcode='42501',message='stage assignment revoked';end if;
   select * into actor_profile from public.portal_leave_profiles where project_id=p_project_id and user_id=a and verified;
   if not found then raise exception using errcode='42501',message='current verified approver profile required';end if;
  elsif act in ('confirmCancel','denyCancel','markUsed') then
   if not m or r.user_id=a then raise exception using errcode='42501',message='another designated HR manager must finalize';end if;
  else raise exception using errcode='22023',message='unknown staged leave transition';end if;
  if act='submit' and r.status='draft' then
   perform portal_private.leave_validate_hour_rows(r.allocations);
   vice_id:=(p_command->>'viceApproverId')::uuid;director_id:=(p_command->>'directorApproverId')::uuid;
   if vice_id is null or director_id is null or vice_id=director_id or vice_id=a or director_id=a then raise exception using errcode='22023',message='three distinct author, vice and director accounts required';end if;
   perform 1 from public.portal_leave_approvers where project_id=p_project_id and user_id=vice_id and stage='vice' and enabled for share;
   if not found then raise exception using errcode='22023',message='configured vice approver required';end if;
   perform 1 from public.portal_leave_approvers where project_id=p_project_id and user_id=director_id and stage='director' and enabled for share;
   if not found then raise exception using errcode='22023',message='configured director approver required';end if;
   if not exists(select 1 from public.portal_leave_profiles where project_id=p_project_id and user_id=vice_id and verified) or not exists(select 1 from public.portal_leave_profiles where project_id=p_project_id and user_id=director_id and verified) then raise exception using errcode='22023',message='confirmed nominated approver profiles required';end if;
   select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=a and verified;
   if not found then raise exception using errcode='22023',message='verified staff profile required';end if;
   r.applicant:=jsonb_build_object('displayName',profile.display_name,'affiliation',profile.affiliation,'jobTitle',profile.job_title,'hiredOn',profile.hired_on);
   r.approval:=jsonb_build_object('stage','vice','viceApproverId',vice_id,'directorApproverId',director_id,'author',jsonb_build_object('userId',a,'displayName',profile.display_name,'at',statement_timestamp(),'note',remark),'vice',null,'director',null);
   r.status:='submitted';r.submitted_at:=statement_timestamp();
  elsif act='approve' and r.status='submitted' then
   if r.approval->'author'='null'::jsonb or r.approval->>'viceApproverId'=r.approval->>'directorApproverId' or r.user_id::text in (r.approval->>'viceApproverId',r.approval->>'directorApproverId') then raise exception using errcode='22023',message='staged authorship must be complete';end if;
   if approval_stage='vice' then
    r.approval:=jsonb_set(jsonb_set(r.approval,'{vice}',jsonb_build_object('userId',a,'displayName',actor_profile.display_name,'at',statement_timestamp(),'note',remark)),'{stage}','"director"');
   else
    if r.approval->'vice'='null'::jsonb then raise exception using errcode='22023',message='vice approval must precede director approval';end if;
    if (select min((d->>'date')::date) from jsonb_array_elements(r.allocations) d)<(statement_timestamp() at time zone 'Asia/Seoul')::date+14 and r.form->>'kind'='annual' and length(trim(remark))=0 then raise exception using errcode='22023',message='late final approval requires institution decision note';end if;
    r.approval:=jsonb_set(jsonb_set(r.approval,'{director}',jsonb_build_object('userId',a,'displayName',actor_profile.display_name,'at',statement_timestamp(),'note',remark)),'{stage}','"complete"');
    r.status:='approved';r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
   end if;
  elsif act='reject' and r.status='submitted' and length(trim(remark))>0 then r.status:='rejected';r.approval:=empty_approval;r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  elsif act='cancel' and r.status in ('draft','submitted','rejected') then r.status:='cancelled';
  elsif act='requestCancel' and r.status in ('approved','used') then r.cancel_from:=r.status;r.status:='cancelRequested';
  elsif act='confirmCancel' and r.status='cancelRequested' then r.status:='cancelled';r.cancel_from:=null;r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  elsif act='denyCancel' and r.status='cancelRequested' and length(trim(remark))>0 then r.status:=r.cancel_from;r.cancel_from:=null;r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  elsif act='markUsed' and r.status='approved' and (select max((d->>'date')::date) from jsonb_array_elements(r.allocations) d)<=(statement_timestamp() at time zone 'Asia/Seoul')::date then r.status:='used';r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  else raise exception using errcode='22023',message='staged leave transition is not allowed';end if;
  if act in ('submit','approve') then
   select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=r.user_id;
   if not found or not profile.verified or exists(select 1 from jsonb_array_elements(r.allocations) d where (d->>'date')::date<profile.hired_on) then raise exception using errcode='22023',message='current verified staff profile must cover all dates';end if;
   if act='approve' and r.applicant<>jsonb_build_object('displayName',profile.display_name,'affiliation',profile.affiliation,'jobTitle',profile.job_title,'hiredOn',profile.hired_on) then raise exception using errcode='22023',message='applicant profile changed; return and resubmit';end if;
   perform portal_private.leave_validate_hour_rows(r.allocations);
   if exists(select 1 from jsonb_array_elements(r.allocations) proposed where (select sum((d->>'units')::numeric) from jsonb_array_elements(r.allocations) d where d->>'date'=proposed->>'date')+coalesce((select sum((existing->>'units')::numeric) from public.portal_leave_requests o cross join lateral jsonb_array_elements(o.allocations) existing where o.project_id=p_project_id and o.user_id=r.user_id and o.id<>r.id and o.status in ('submitted','approved','used','cancelRequested') and existing->>'date'=proposed->>'date'),0)>4) then raise exception using errcode='22023',message='daily leave total exceeds eight hours';end if;
   -- Legacy rows have no reliable row-level intervals. A common date stays
   -- blocked until reviewed; historical times are never invented or converted.
   if exists(select 1 from public.portal_leave_requests o cross join lateral jsonb_array_elements(o.allocations) od cross join lateral jsonb_array_elements(r.allocations) rd where o.project_id=p_project_id and o.user_id=r.user_id and o.id<>r.id and o.status in ('submitted','approved','used','cancelRequested') and od->>'date'=rd->>'date' and (not(od ? 'startTime' and od ? 'endTime') or rd->>'startTime'<od->>'endTime' and od->>'startTime'<rd->>'endTime')) then raise exception using errcode='22023',message='hourly leave overlaps or legacy date needs review';end if;
   if r.form->>'kind'='annual' then
    select * into g from public.portal_leave_grants where project_id=p_project_id and id=(r.form->>'grantId')::uuid and user_id=r.user_id;
    if not found or exists(select 1 from jsonb_array_elements(r.allocations) d where (d->>'date')::date not between g.period_start and g.period_end) then raise exception using errcode='22023',message='confirmed grant covering all dates required';end if;
    select coalesce(sum((d->>'units')::numeric),0) into opening_units from jsonb_array_elements(g.opening_usage) d;
    select coalesce(sum(x.units),0) into used_units from public.portal_leave_requests x where x.project_id=p_project_id and x.user_id=r.user_id and x.id<>r.id and x.form->>'kind'='annual' and x.form->>'grantId'=g.id::text and x.status in ('approved','used','cancelRequested');
    if opening_units+used_units+r.units>g.total_units then raise exception using errcode='22023',message='annual leave balance is insufficient';end if;
   end if;
  end if;
  -- Rejection clears routing and immediately removes nominee read access.
  -- Do not RETURNING the now-private row to the reviewer; build the audited
  -- server result from the locked record and return a newly scoped snapshot.
  r.revision:=r.revision+1;r.updated_at:=statement_timestamp();
  update public.portal_leave_requests set applicant=r.applicant,status=r.status,approval=r.approval,cancel_from=r.cancel_from,revision=r.revision,submitted_at=r.submitted_at,decided_by=r.decided_by,decided_at=r.decided_at,decision_note=r.decision_note,updated_at=r.updated_at where project_id=p_project_id and id=item and revision=expected;
  if not found then raise exception using errcode='40001',message='staged request changed before update';end if;
  after_value:=portal_private.leave_request_json_v2(r);typ:=case when act='approve' then approval_stage||'Approve' else act end;
 else raise exception using errcode='22023',message='unknown leave command';end if;
 insert into public.portal_leave_events(project_id,request_id,user_id,actor_id,action,note,before_record,after_record) values(p_project_id,reqid,subject,a,typ,remark,before_value,after_value);
 insert into public.portal_leave_receipts(project_id,id,actor_id,command) values(p_project_id,p_request_id,a,p_command);
 return portal_private.leave_read_v2(p_project_id,a);
exception when invalid_text_representation or foreign_key_violation or not_null_violation or check_violation or unique_violation then raise exception using errcode='22023',message='invalid leave identity, reference or duplicate record';
end;$$;
alter function portal_private.leave_command_v2(uuid,uuid,uuid,jsonb) owner to portal_leave_executor;



-- All new code is owned by a NOLOGIN, NOBYPASSRLS executor; no helper has
-- ambient PUBLIC/anonymous execution. Existing v1 helpers remain untouched.
do $acl$declare f record;original_role text:=current_user;begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proname in ('leave_reviewer','leave_nominated','leave_quantity','leave_validate_hour_rows','leave_profile_json_v2','leave_request_json_v2','leave_read_v2','leave_command_v2') loop execute format('alter function %s owner to portal_leave_executor',f.signature);end loop;
 set local role portal_leave_executor;
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proname in ('leave_reviewer','leave_nominated','leave_quantity','leave_validate_hour_rows','leave_profile_json_v2','leave_request_json_v2','leave_read_v2','leave_command_v2') loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);end loop;
 grant execute on function portal_private.leave_read_v2(uuid,uuid),portal_private.leave_command_v2(uuid,uuid,uuid,jsonb) to authenticated;
 execute format('set local role %I',original_role);
end;$acl$;
create function public.portal_leave_read_v2(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql stable security invoker set search_path='' as $$select portal_private.leave_read_v2(p_project_id,p_expected_actor_id);$$;
create function public.portal_leave_command_v2(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.leave_command_v2(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
revoke all on function public.portal_leave_read_v2(uuid,uuid),public.portal_leave_command_v2(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_leave_read_v2(uuid,uuid),public.portal_leave_command_v2(uuid,uuid,uuid,jsonb) to authenticated;
-- A cached v1 client must not bypass new staged approvals or truncate hours.
create or replace function public.portal_leave_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security invoker set search_path='' as $$begin raise exception using errcode='22023',message='leave version retired; refresh for hourly two-stage approvals';end;$$;
create or replace function public.portal_leave_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql stable security invoker set search_path='' as $$begin raise exception using errcode='22023',message='leave version retired; refresh for scoped hourly records';end;$$;
do $migration$ declare original_role text:=current_user;begin
 set local role portal_leave_executor;
 execute $stub$create or replace function portal_private.leave_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security invoker set search_path='' as $$begin raise exception using errcode='22023',message='leave version retired; refresh for hourly two-stage approvals';end;$$;$stub$;
 execute $stub$create or replace function portal_private.leave_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql stable security invoker set search_path='' as $$begin raise exception using errcode='22023',message='leave version retired; refresh for scoped hourly records';end;$$;$stub$;
 revoke all on function portal_private.leave_command(uuid,uuid,uuid,jsonb),portal_private.leave_read(uuid,uuid) from public,anon,authenticated,service_role;
 execute format('set local role %I',original_role);
end;$migration$;
revoke create on schema public,portal_private from portal_leave_executor;
revoke portal_leave_executor from current_user;
commit;
