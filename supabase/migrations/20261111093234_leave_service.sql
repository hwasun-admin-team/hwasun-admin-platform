-- Empty HR workspace. No staff, managers, historical usage or personal forms are seeded.
begin;
create role portal_leave_executor nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant portal_leave_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_leave_executor;
grant usage on schema auth to portal_leave_executor;
grant select on public.portal_memberships to portal_leave_executor;
grant update(user_id) on public.portal_memberships to portal_leave_executor;
create policy leave_membership_self_read on public.portal_memberships for select to portal_leave_executor using(user_id=(select auth.uid()));
create policy leave_membership_self_lock on public.portal_memberships for update to portal_leave_executor using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create function portal_private.leave_member(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$ select auth.uid() is not null and exists(select 1 from public.portal_memberships where project_id=p_project and user_id=(select auth.uid()) and role in ('coordinator','developer','reviewer')); $$;
alter function portal_private.leave_member(uuid) owner to portal_leave_executor;
grant select on public.portal_foundation_operators to portal_leave_executor;
grant update(can_approve) on public.portal_foundation_operators to portal_leave_executor;
create policy leave_foundation_self_read on public.portal_foundation_operators for select to portal_leave_executor using(user_id=(select auth.uid()) and portal_private.leave_member(project_id));
create policy leave_foundation_self_lock on public.portal_foundation_operators for update to portal_leave_executor using(user_id=(select auth.uid()) and portal_private.leave_member(project_id)) with check(user_id=(select auth.uid()) and portal_private.leave_member(project_id));
create function portal_private.leave_can_initialize(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$ select portal_private.leave_member(p_project) and exists(select 1 from public.portal_memberships where project_id=p_project and user_id=(select auth.uid()) and role='coordinator') and exists(select 1 from public.portal_foundation_operators where project_id=p_project and user_id=(select auth.uid()) and can_approve); $$;
alter function portal_private.leave_can_initialize(uuid) owner to portal_leave_executor;

create table public.portal_leave_managers(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),enabled boolean not null default true,granted_by uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),primary key(project_id,user_id),foreign key(project_id,user_id) references public.portal_memberships(project_id,user_id) on delete cascade);
create index leave_managers_user on public.portal_leave_managers(user_id);
create index leave_managers_granter on public.portal_leave_managers(granted_by);
alter table public.portal_leave_managers enable row level security;
revoke all on public.portal_leave_managers from public,anon,authenticated,service_role;
grant select,insert,update(enabled) on public.portal_leave_managers to portal_leave_executor;
create policy leave_manager_executor on public.portal_leave_managers to portal_leave_executor using(portal_private.leave_member(project_id)) with check(portal_private.leave_member(project_id));
create function portal_private.leave_manager(p_project uuid) returns boolean language sql stable security invoker set search_path='' as $$ select portal_private.leave_member(p_project) and exists(select 1 from public.portal_leave_managers where project_id=p_project and user_id=(select auth.uid()) and enabled); $$;
alter function portal_private.leave_manager(uuid) owner to portal_leave_executor;

create table public.portal_leave_profiles(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),display_name text not null,affiliation text not null,job_title text not null,hired_on date not null,verified boolean not null default false,revision integer not null default 1 check(revision between 1 and 1000000),primary key(project_id,user_id));
create index leave_profiles_user on public.portal_leave_profiles(user_id);
create table public.portal_leave_grants(project_id uuid not null references public.portal_projects(id),id uuid not null,user_id uuid not null references auth.users(id),period_start date not null,period_end date not null,total_units integer not null check(total_units between 0 and 1464),opening_usage jsonb not null,basis jsonb not null,revision integer not null default 1 check(revision between 1 and 1000000),note text not null,confirmed_by uuid not null references auth.users(id),confirmed_at timestamptz not null default statement_timestamp(),primary key(project_id,id),foreign key(project_id,user_id) references public.portal_leave_profiles(project_id,user_id),check(period_end>=period_start and period_end-period_start<=366));
create index leave_grants_staff_period on public.portal_leave_grants(project_id,user_id,period_start,period_end);
create index leave_grants_user on public.portal_leave_grants(user_id);
create index leave_grants_confirmer on public.portal_leave_grants(confirmed_by);
create table public.portal_leave_requests(project_id uuid not null references public.portal_projects(id),id uuid not null,user_id uuid not null references auth.users(id),applicant jsonb not null,form jsonb not null,allocations jsonb not null,units integer not null check(units between 1 and 1464),status text not null default 'draft' check(status in ('draft','submitted','approved','rejected','cancelRequested','cancelled','used')),cancel_from text check(cancel_from in ('approved','used')),revision integer not null default 1 check(revision between 1 and 1000000),submitted_at timestamptz,decided_by uuid references auth.users(id),decided_at timestamptz,decision_note text not null default '',created_at timestamptz not null default statement_timestamp(),updated_at timestamptz not null default statement_timestamp(),primary key(project_id,id),foreign key(project_id,user_id) references public.portal_leave_profiles(project_id,user_id));
create index leave_requests_staff on public.portal_leave_requests(project_id,user_id,status);
create index leave_requests_user on public.portal_leave_requests(user_id);
create index leave_requests_decider on public.portal_leave_requests(decided_by);
create table public.portal_leave_events(project_id uuid not null references public.portal_projects(id),id uuid not null default gen_random_uuid(),request_id uuid,user_id uuid not null references auth.users(id),actor_id uuid not null references auth.users(id),action text not null,note text not null default '',before_record jsonb,after_record jsonb,created_at timestamptz not null default statement_timestamp(),primary key(project_id,id),foreign key(project_id,request_id) references public.portal_leave_requests(project_id,id));
create index leave_events_staff_time on public.portal_leave_events(project_id,user_id,created_at);
create index leave_events_request on public.portal_leave_events(project_id,request_id);
create index leave_events_user on public.portal_leave_events(user_id);
create index leave_events_actor on public.portal_leave_events(actor_id);
create table public.portal_leave_receipts(project_id uuid not null references public.portal_projects(id),id uuid not null,actor_id uuid not null references auth.users(id),command jsonb not null,created_at timestamptz not null default statement_timestamp(),primary key(project_id,id));
create index leave_receipts_actor on public.portal_leave_receipts(actor_id);
do $$ declare t text;begin foreach t in array array['profiles','grants','requests','events'] loop
 execute format('alter table public.portal_leave_%I enable row level security',t);
 execute format('revoke all on public.portal_leave_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_leave_%I to portal_leave_executor',t);
 execute format('create policy leave_scoped_executor on public.portal_leave_%I to portal_leave_executor using(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id))) with check(portal_private.leave_member(project_id) and (user_id=(select auth.uid()) or portal_private.leave_manager(project_id)))',t);
end loop;end $$;
grant update(total_units,opening_usage,basis,revision,note,confirmed_by,confirmed_at) on public.portal_leave_grants to portal_leave_executor;
grant update(display_name,affiliation,job_title,hired_on,verified,revision) on public.portal_leave_profiles to portal_leave_executor;
grant update(applicant,form,allocations,units,status,cancel_from,revision,submitted_at,decided_by,decided_at,decision_note,updated_at) on public.portal_leave_requests to portal_leave_executor;
alter table public.portal_leave_receipts enable row level security;
revoke all on public.portal_leave_receipts from public,anon,authenticated,service_role;
grant select,insert on public.portal_leave_receipts to portal_leave_executor;
create policy leave_receipt_self on public.portal_leave_receipts to portal_leave_executor using(actor_id=(select auth.uid()) and portal_private.leave_member(project_id)) with check(actor_id=(select auth.uid()) and portal_private.leave_member(project_id));

create function portal_private.leave_immutable() returns trigger language plpgsql security invoker set search_path='' as $$ begin raise exception using errcode='42501',message='leave history is immutable';end;$$;
alter function portal_private.leave_immutable() owner to portal_leave_executor;
create trigger leave_grant_no_delete before delete on public.portal_leave_grants for each row execute function portal_private.leave_immutable();
create trigger leave_event_immutable before update or delete on public.portal_leave_events for each row execute function portal_private.leave_immutable();
create trigger leave_receipt_immutable before update or delete on public.portal_leave_receipts for each row execute function portal_private.leave_immutable();
create function portal_private.leave_fields(p jsonb,p_keys text[]) returns boolean language sql immutable security invoker set search_path='' as $$ select coalesce(jsonb_typeof(p)='object' and (select count(*) from jsonb_object_keys(p))=cardinality(p_keys) and not exists(select 1 from jsonb_object_keys(p) k where not(k=any(p_keys))),false);$$;
create function portal_private.leave_text(p jsonb,p_key text,p_max integer,p_required boolean default false) returns text language plpgsql immutable security invoker set search_path='' as $$declare v text;begin v:=p->>p_key;if jsonb_typeof(p->p_key) is distinct from 'string' or length(v)>p_max or v ~ '[\x00-\x08\x0b\x0c\x0e-\x1f]' or p_required and length(trim(v))=0 then raise exception using errcode='22023',message='invalid leave text';end if;return v;end;$$;
create function portal_private.leave_int(p jsonb,p_key text,p_min integer,p_max integer) returns integer language plpgsql immutable security invoker set search_path='' as $$declare v text;n integer;begin v:=p->>p_key;if jsonb_typeof(p->p_key) is distinct from 'number' or v !~ '^(0|[1-9][0-9]{0,8})$' then raise exception using errcode='22023',message='invalid leave integer';end if;n:=v::integer;if n not between p_min and p_max then raise exception using errcode='22023',message='leave integer out of range';end if;return n;end;$$;
create function portal_private.leave_date(v text) returns date language plpgsql immutable security invoker set search_path='' as $$declare d date;begin if v is null or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or v<'1900-01-01' or v>'2200-12-31' then raise exception using errcode='22023',message='invalid leave date';end if;d:=v::date;if to_char(d,'YYYY-MM-DD')<>v then raise exception using errcode='22023',message='invalid leave date';end if;return d;exception when invalid_datetime_format or datetime_field_overflow then raise exception using errcode='22023',message='invalid leave date';end;$$;
create function portal_private.leave_profile_json(p public.portal_leave_profiles) returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_build_object('userId',p.user_id,'displayName',p.display_name,'affiliation',p.affiliation,'jobTitle',p.job_title,'hiredOn',p.hired_on,'verified',p.verified,'revision',p.revision);$$;
create function portal_private.leave_grant_json(p public.portal_leave_grants) returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_build_object('id',p.id,'userId',p.user_id,'periodStart',p.period_start,'periodEnd',p.period_end,'totalUnits',p.total_units,'openingUsage',p.opening_usage,'note',p.note,'confirmedBy',p.confirmed_by,'confirmedAt',p.confirmed_at,'revision',p.revision,'basis',p.basis);$$;
create function portal_private.leave_request_json(p public.portal_leave_requests) returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_build_object('id',p.id,'userId',p.user_id,'applicant',p.applicant,'form',p.form,'allocations',p.allocations,'units',p.units,'status',p.status,'cancellationFrom',p.cancel_from,'revision',p.revision,'submittedAt',p.submitted_at,'decidedBy',p.decided_by,'decidedAt',p.decided_at,'decisionNote',p.decision_note,'createdAt',p.created_at,'updatedAt',p.updated_at);$$;
do $$ declare f record;begin for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proname like 'leave_%' loop execute format('alter function %s owner to portal_leave_executor',f.signature);end loop;end $$;

create function portal_private.leave_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql stable security definer set search_path='' set row_security=on as $$
declare a uuid:=auth.uid();m boolean;initialized boolean;begin
 if a is null or a is distinct from p_expected_actor_id or not portal_private.leave_member(p_project_id) then raise exception using errcode='42501',message='leave project access unavailable';end if;
 m:=portal_private.leave_manager(p_project_id);select exists(select 1 from public.portal_leave_managers where project_id=p_project_id and enabled) into initialized;
 return jsonb_build_object('contractVersion','leave-1','projectId',p_project_id,'actorId',a,'initialized',initialized,'canInitialize',not initialized and portal_private.leave_can_initialize(p_project_id),'canManage',m,
 'managerIds',case when m then coalesce((select jsonb_agg(user_id order by user_id) from public.portal_leave_managers where project_id=p_project_id and enabled),'[]'::jsonb) else '[]'::jsonb end,
 'profiles',coalesce((select jsonb_agg(portal_private.leave_profile_json(p) order by p.user_id) from public.portal_leave_profiles p where p.project_id=p_project_id),'[]'::jsonb),
 'grants',coalesce((select jsonb_agg(portal_private.leave_grant_json(g) order by g.period_start,g.id) from public.portal_leave_grants g where g.project_id=p_project_id),'[]'::jsonb),
 'requests',coalesce((select jsonb_agg(portal_private.leave_request_json(r) order by r.updated_at desc,r.id) from public.portal_leave_requests r where r.project_id=p_project_id),'[]'::jsonb),
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'requestId',e.request_id,'userId',e.user_id,'action',e.action,'note',e.note,'createdAt',e.created_at) order by e.created_at desc,e.id) from public.portal_leave_events e where e.project_id=p_project_id),'[]'::jsonb));
end;$$;
alter function portal_private.leave_read(uuid,uuid) owner to portal_leave_executor;

create function portal_private.leave_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=auth.uid();m boolean;typ text;target uuid;item uuid;expected integer;profile public.portal_leave_profiles;old_request public.portal_leave_requests;r public.portal_leave_requests;g public.portal_leave_grants;receipt public.portal_leave_receipts;v jsonb;part jsonb;day date;first_day date;last_day date;amount integer;used_units integer;opening_units integer;txt text;act text;remark text:='';reqid uuid;before_value jsonb;after_value jsonb;subject uuid;role_name text;basis_value jsonb;as_of date;completed_months integer;tenure_years integer;max_days integer;confirmed_months integer;grant_start date;grant_end date;existing_grant public.portal_leave_grants;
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
  return portal_private.leave_read(p_project_id,a);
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
 elsif typ='saveProfile' then
  if not portal_private.leave_fields(p_command,array['type','expectedRevision','profile']) or not portal_private.leave_fields(p_command->'profile',array['displayName','affiliation','jobTitle','hiredOn']) then raise exception using errcode='22023',message='invalid leave profile';end if;
  expected:=portal_private.leave_int(p_command,'expectedRevision',0,999999);v:=p_command->'profile';
  txt:=portal_private.leave_text(v,'displayName',100,true);perform portal_private.leave_text(v,'affiliation',150,true);perform portal_private.leave_text(v,'jobTitle',100,true);day:=portal_private.leave_date(v->>'hiredOn');
  if day>(statement_timestamp() at time zone 'Asia/Seoul')::date then raise exception using errcode='22023',message='hire date cannot be in future';end if;
  select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=a;
  if found and profile.revision<>expected or not found and expected<>0 then raise exception using errcode='40001',message='leave profile revision conflict';end if;
  before_value:=case when expected=0 then null else portal_private.leave_profile_json(profile) end;
  insert into public.portal_leave_profiles(project_id,user_id,display_name,affiliation,job_title,hired_on) values(p_project_id,a,v->>'displayName',v->>'affiliation',v->>'jobTitle',day)
   on conflict(project_id,user_id) do update set display_name=excluded.display_name,affiliation=excluded.affiliation,job_title=excluded.job_title,hired_on=excluded.hired_on,verified=false,revision=public.portal_leave_profiles.revision+1 returning * into profile;
  after_value:=portal_private.leave_profile_json(profile);
 elsif typ='verifyProfile' then
  if not m or not portal_private.leave_fields(p_command,array['type','userId','expectedRevision']) then raise exception using errcode='42501',message='HR manager authority required';end if;
  target:=(p_command->>'userId')::uuid;subject:=target;expected:=portal_private.leave_int(p_command,'expectedRevision',1,999999);
  select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=target;
  if not found or profile.revision<>expected then raise exception using errcode='40001',message='leave profile revision conflict';end if;
  before_value:=portal_private.leave_profile_json(profile);
  update public.portal_leave_profiles set verified=true,revision=revision+1 where project_id=p_project_id and user_id=target returning * into profile;
  after_value:=portal_private.leave_profile_json(profile);
 elsif typ='grant' then
  if not m or not portal_private.leave_fields(p_command,array['type','id','userId','periodStart','periodEnd','totalUnits','openingUsage','note','expectedRevision','basis']) then raise exception using errcode='42501',message='HR manager authority required';end if;
  target:=(p_command->>'userId')::uuid;subject:=target;item:=(p_command->>'id')::uuid;grant_start:=portal_private.leave_date(p_command->>'periodStart');grant_end:=portal_private.leave_date(p_command->>'periodEnd');amount:=portal_private.leave_int(p_command,'totalUnits',0,1464);remark:=portal_private.leave_text(p_command,'note',1000,true);expected:=portal_private.leave_int(p_command,'expectedRevision',0,999999);basis_value:=p_command->'basis';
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
   opening_units:=opening_units+portal_private.leave_int(part,'units',0,124);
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
  if jsonb_typeof(p_command->'allocations') is distinct from 'array' or jsonb_array_length(p_command->'allocations') not between 1 and 366 then raise exception using errcode='22023',message='invalid leave date allocations';end if;
  amount:=0;first_day:=null;last_day:=null;
  for part in select value from jsonb_array_elements(p_command->'allocations') loop
   if not portal_private.leave_fields(part,array['date','units']) then raise exception using errcode='22023',message='invalid leave allocation';end if;
   day:=portal_private.leave_date(part->>'date');if day<profile.hired_on then raise exception using errcode='22023',message='leave date predates hire';end if;
   amount:=amount+portal_private.leave_int(part,'units',1,4);first_day:=least(first_day,day);last_day:=greatest(last_day,day);
  end loop;
  if (select count(distinct value->>'date') from jsonb_array_elements(p_command->'allocations'))<>jsonb_array_length(p_command->'allocations') or last_day-first_day>366 or first_day=last_day and v->>'startTime'<>'' and v->>'endTime'<=v->>'startTime' then raise exception using errcode='22023',message='duplicate leave dates or invalid time range';end if;
  select * into old_request from public.portal_leave_requests where project_id=p_project_id and id=item;
  if found and (old_request.user_id<>a or old_request.revision<>expected or old_request.status not in ('draft','rejected')) or not found and expected<>0 then raise exception using errcode='40001',message='leave request revision conflict';end if;
  before_value:=case when expected=0 then null else portal_private.leave_request_json(old_request) end;
  insert into public.portal_leave_requests(project_id,id,user_id,applicant,form,allocations,units) values(p_project_id,item,a,jsonb_build_object('displayName',profile.display_name,'affiliation',profile.affiliation,'jobTitle',profile.job_title,'hiredOn',profile.hired_on),v,(select jsonb_agg(value order by value->>'date') from jsonb_array_elements(p_command->'allocations')),amount)
  on conflict(project_id,id) do update set applicant=excluded.applicant,form=excluded.form,allocations=excluded.allocations,units=excluded.units,status='draft',revision=public.portal_leave_requests.revision+1,submitted_at=null,decided_by=null,decided_at=null,decision_note='',updated_at=statement_timestamp() returning * into r;
  reqid:=item;after_value:=portal_private.leave_request_json(r);
 elsif typ='transition' then
  if not portal_private.leave_fields(p_command,array['type','id','expectedRevision','action','comment']) then raise exception using errcode='22023',message='invalid leave transition';end if;
  item:=(p_command->>'id')::uuid;expected:=portal_private.leave_int(p_command,'expectedRevision',1,999999);act:=p_command->>'action';remark:=portal_private.leave_text(p_command,'comment',1000);
  select * into r from public.portal_leave_requests where project_id=p_project_id and id=item;
  if not found or r.revision<>expected then raise exception using errcode='40001',message='leave request revision conflict';end if;
  subject:=r.user_id;reqid:=item;before_value:=portal_private.leave_request_json(r);
  if act in ('submit','cancel','requestCancel') then
   if r.user_id<>a then raise exception using errcode='42501',message='only applicant may submit or cancel';end if;
  elsif act in ('approve','reject','confirmCancel','denyCancel','markUsed') then
   if not m or r.user_id=a then raise exception using errcode='42501',message='another HR manager must decide';end if;
  else raise exception using errcode='22023',message='unknown leave transition';end if;
  if act='submit' and r.status='draft' then
   select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=a;
   if not profile.verified then raise exception using errcode='22023',message='verified staff profile required';end if;
   r.applicant:=jsonb_build_object('displayName',profile.display_name,'affiliation',profile.affiliation,'jobTitle',profile.job_title,'hiredOn',profile.hired_on);
   r.status:='submitted';r.submitted_at:=statement_timestamp();
  elsif act='approve' and r.status='submitted' then
   if (select min((value->>'date')::date) from jsonb_array_elements(r.allocations)) < (statement_timestamp() at time zone 'Asia/Seoul')::date+14 and r.form->>'kind'='annual' and length(trim(remark))=0 then raise exception using errcode='22023',message='late annual leave requires institution decision note';end if;
   r.status:='approved';r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  elsif act='reject' and r.status='submitted' and length(trim(remark))>0 then r.status:='rejected';r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  elsif act='cancel' and r.status in ('draft','submitted','rejected') then r.status:='cancelled';
  elsif act='requestCancel' and r.status in ('approved','used') then r.cancel_from:=r.status;r.status:='cancelRequested';
  elsif act='confirmCancel' and r.status='cancelRequested' then r.status:='cancelled';r.cancel_from:=null;r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  elsif act='denyCancel' and r.status='cancelRequested' and length(trim(remark))>0 then r.status:=r.cancel_from;r.cancel_from:=null;r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  elsif act='markUsed' and r.status='approved' and (select max((value->>'date')::date) from jsonb_array_elements(r.allocations)) <= (statement_timestamp() at time zone 'Asia/Seoul')::date then r.status:='used';r.decided_by:=a;r.decided_at:=statement_timestamp();r.decision_note:=remark;
  else raise exception using errcode='22023',message='leave transition is not allowed';end if;
  if act in ('submit','approve') then
   select * into profile from public.portal_leave_profiles where project_id=p_project_id and user_id=r.user_id;
   if not found or not profile.verified or exists(select 1 from jsonb_array_elements(r.allocations) d where (d->>'date')::date<profile.hired_on) then raise exception using errcode='22023',message='current verified staff profile must cover all dates';end if;
   if act='approve' and r.applicant<>jsonb_build_object('displayName',profile.display_name,'affiliation',profile.affiliation,'jobTitle',profile.job_title,'hiredOn',profile.hired_on) then raise exception using errcode='22023',message='applicant profile changed; return and resubmit';end if;
   if r.form->>'kind'='annual' and exists(select 1 from jsonb_array_elements(r.allocations) d where (d->>'units')::integer<4) and (r.form->>'startTime'='' or r.form->>'endTime'='') then raise exception using errcode='22023',message='partial annual leave requires complete start and end times';end if;
   if exists(select 1 from jsonb_array_elements(r.allocations) proposed where (proposed->>'units')::integer+coalesce((select sum((existing->>'units')::integer) from public.portal_leave_requests other_request cross join lateral jsonb_array_elements(other_request.allocations) existing where other_request.project_id=p_project_id and other_request.user_id=r.user_id and other_request.id<>r.id and other_request.status in ('submitted','approved','used','cancelRequested') and existing->>'date'=proposed->>'date'),0)>4) then raise exception using errcode='22023',message='leave date allocations overlap';end if;
   if exists(select 1 from public.portal_leave_requests o cross join lateral jsonb_array_elements(o.allocations) od cross join lateral jsonb_array_elements(r.allocations) rd
     where o.project_id=p_project_id and o.user_id=r.user_id and o.id<>r.id and o.status in ('submitted','approved','used','cancelRequested') and od->>'date'=rd->>'date'
     and (o.form->>'startTime'='' or r.form->>'startTime'='' or (
      (case when rd->>'date'=(select min(value->>'date') from jsonb_array_elements(r.allocations)) then r.form->>'startTime' else '00:00' end)<(case when od->>'date'=(select max(value->>'date') from jsonb_array_elements(o.allocations)) then o.form->>'endTime' else '24:00' end)
      and (case when od->>'date'=(select min(value->>'date') from jsonb_array_elements(o.allocations)) then o.form->>'startTime' else '00:00' end)<(case when rd->>'date'=(select max(value->>'date') from jsonb_array_elements(r.allocations)) then r.form->>'endTime' else '24:00' end)
     ))) then raise exception using errcode='22023',message='leave time ranges overlap or need separate confirmed times';end if;
   if r.form->>'kind'='annual' then
    select * into g from public.portal_leave_grants where project_id=p_project_id and id=(r.form->>'grantId')::uuid and user_id=r.user_id;
    if not found or exists(select 1 from jsonb_array_elements(r.allocations) d where (d->>'date')::date not between g.period_start and g.period_end) then raise exception using errcode='22023',message='confirmed grant covering all dates required';end if;
    select coalesce(sum((value->>'units')::integer),0) into opening_units from jsonb_array_elements(g.opening_usage);
    select coalesce(sum(x.units),0) into used_units from public.portal_leave_requests x where x.project_id=p_project_id and x.user_id=r.user_id and x.id<>r.id and x.form->>'kind'='annual' and x.form->>'grantId'=g.id::text and x.status in ('approved','used','cancelRequested');
    if opening_units+used_units+r.units>g.total_units then raise exception using errcode='22023',message='annual leave balance is insufficient';end if;
   end if;
  end if;
  update public.portal_leave_requests set applicant=r.applicant,status=r.status,cancel_from=r.cancel_from,revision=revision+1,submitted_at=r.submitted_at,decided_by=r.decided_by,decided_at=r.decided_at,decision_note=r.decision_note,updated_at=statement_timestamp() where project_id=p_project_id and id=item returning * into r;
  after_value:=portal_private.leave_request_json(r);typ:=act;
 else raise exception using errcode='22023',message='unknown leave command';end if;
 insert into public.portal_leave_events(project_id,request_id,user_id,actor_id,action,note,before_record,after_record) values(p_project_id,reqid,subject,a,typ,remark,before_value,after_value);
 insert into public.portal_leave_receipts(project_id,id,actor_id,command) values(p_project_id,p_request_id,a,p_command);
 return portal_private.leave_read(p_project_id,a);
exception when invalid_text_representation or foreign_key_violation or not_null_violation or check_violation or unique_violation then raise exception using errcode='22023',message='invalid leave identity, reference or duplicate record';
end;$$;
alter function portal_private.leave_command(uuid,uuid,uuid,jsonb) owner to portal_leave_executor;

create function public.portal_leave_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql stable security invoker set search_path='' as $$select portal_private.leave_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_leave_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.leave_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
-- Clear inherited default EXECUTE grants too. Only the two authenticated entrypoints
-- and their narrowly scoped internal callees are callable; none is anonymous.
do $$declare f record;begin for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and p.proname like 'leave_%' loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);end loop;end $$;
grant execute on function portal_private.leave_read(uuid,uuid),portal_private.leave_command(uuid,uuid,uuid,jsonb) to authenticated;
revoke all on function public.portal_leave_read(uuid,uuid),public.portal_leave_command(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.portal_leave_read(uuid,uuid),public.portal_leave_command(uuid,uuid,uuid,jsonb) to authenticated;
revoke create on schema public,portal_private from portal_leave_executor;
revoke portal_leave_executor from current_user;
commit;
