-- Additive education DEV foundation. No production learner data or membership changes.
-- Every write is one authenticated command; client table DML is deliberately unavailable.
begin;

create role portal_education_executor nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
-- PostgreSQL 17 CREATEROLE grants ADMIN but not SET to a non-superuser creator.
-- Ownership transfers need temporary SET and CREATE; no role privileges are inherited.
grant portal_education_executor to current_user with inherit false, set true;
grant usage,create on schema public,portal_private to portal_education_executor;
-- The migration runner can resolve auth.uid but cannot grant auth-schema privileges.
-- A SQL-standard body binds its OID at creation. At execution only the existing
-- PUBLIC EXECUTE ACL on auth.uid is needed; the executor receives no auth USAGE.
create function portal_private.education_actor() returns uuid
 language sql stable security invoker set search_path='' begin atomic
 select auth.uid();
end;
alter function portal_private.education_actor() owner to portal_education_executor;
revoke all on function portal_private.education_actor() from public,anon,authenticated;
grant select on public.portal_memberships to portal_education_executor;
create policy education_executor_membership_self on public.portal_memberships
 for select to portal_education_executor using(user_id=(select portal_private.education_actor()));

create function portal_private.education_role(p_project uuid) returns text
 language sql stable security invoker set search_path='' as $$
 select m.role from public.portal_memberships m
 where m.project_id=p_project and m.user_id=(select portal_private.education_actor());
$$;
alter function portal_private.education_role(uuid) owner to portal_education_executor;
revoke all on function portal_private.education_role(uuid) from public,anon,authenticated;

-- Match ECMAScript trim whitespace and UTF-16 field lengths before storing user text.
-- Database normalization is authoritative; it is not a permission or identity lookup.
create function portal_private.education_trim(p_value text) returns text
 language sql immutable parallel safe set search_path='' as $$
 select pg_catalog.btrim(p_value,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
$$;
alter function portal_private.education_trim(text) owner to portal_education_executor;
revoke all on function portal_private.education_trim(text) from public,anon,authenticated;
create function portal_private.education_key(p_value text) returns text
 language sql immutable parallel safe set search_path='' as $$
 select pg_catalog.lower(pg_catalog.normalize(portal_private.education_trim(p_value),'NFKC'));
$$;
alter function portal_private.education_key(text) owner to portal_education_executor;
revoke all on function portal_private.education_key(text) from public,anon,authenticated;
create function portal_private.education_text_length(p_value text) returns integer
 language sql immutable parallel safe set search_path='' as $$
 select coalesce(pg_catalog.sum(case when c='' then 0 when pg_catalog.ascii(c)>65535 then 2 else 1 end),0)::integer
 from pg_catalog.regexp_split_to_table(p_value,'') c;
$$;
alter function portal_private.education_text_length(text) owner to portal_education_executor;
revoke all on function portal_private.education_text_length(text) from public,anon,authenticated;

create table public.portal_education_sessions (
 project_id uuid not null references public.portal_projects(id),
 id uuid primary key default gen_random_uuid(),
 program text not null check(portal_private.education_text_length(program) between 1 and 80 and portal_private.education_trim(program)<>''),
 academic_year text not null check(academic_year ~ '^[0-9]{4}$' and academic_year between '1900' and '2200'),
 session_date date not null,
 period_label text not null check(portal_private.education_text_length(period_label) between 1 and 40 and portal_private.education_trim(period_label)<>''),
 instructor_alias text not null check(portal_private.education_text_length(instructor_alias) between 1 and 40 and portal_private.education_trim(instructor_alias)<>''),
 status text not null check(status in ('planned','cancelled')),
 revision integer not null default 1 check(revision>=1),
 created_by uuid not null default portal_private.education_actor() references auth.users(id),
 created_at timestamptz not null default statement_timestamp(),
 unique(project_id,id)
);
create unique index portal_education_session_identity on public.portal_education_sessions
 (project_id,portal_private.education_key(program),academic_year,session_date,
  portal_private.education_key(period_label),portal_private.education_key(instructor_alias));
create index portal_education_sessions_project_date on public.portal_education_sessions(project_id,session_date,id);

create table public.portal_education_journals (
 project_id uuid not null,
 session_id uuid not null,
 revision integer not null check(revision between 1 and 400),
 status text not null check(status in ('draft','submitted','returned','finalized')),
 latest_content_version integer not null check(latest_content_version between 1 and 100 and latest_content_version<=revision),
 submitted_version integer,
 finalized_version integer,
 primary key(project_id,session_id),
 foreign key(project_id,session_id) references public.portal_education_sessions(project_id,id),
 check(
  (status='draft' and finalized_version is null and (submitted_version is null or submitted_version<latest_content_version)) or
  (status in ('submitted','returned') and submitted_version is not null and submitted_version=latest_content_version and finalized_version is null) or
  (status='finalized' and submitted_version is not null and finalized_version is not null and submitted_version=latest_content_version and finalized_version=latest_content_version)
 )
);
create table public.portal_education_versions (
 project_id uuid not null,
 session_id uuid not null,
 version integer not null check(version between 1 and 100),
 template_version text not null check(template_version='education-dev-1'),
 activity text not null check(portal_private.education_text_length(activity)<=1500),
 next_plan text not null check(portal_private.education_text_length(next_plan)<=1000),
 actual_minutes integer not null check(actual_minutes between 0 and 720),
 created_by uuid not null default portal_private.education_actor() references auth.users(id),
 created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,session_id,version),
 foreign key(project_id,session_id) references public.portal_education_journals(project_id,session_id)
);
alter table public.portal_education_journals
 add constraint education_latest_version_fk foreign key(project_id,session_id,latest_content_version)
 references public.portal_education_versions(project_id,session_id,version) deferrable initially deferred,
 add constraint education_submitted_version_fk foreign key(project_id,session_id,submitted_version)
 references public.portal_education_versions(project_id,session_id,version) deferrable initially deferred,
 add constraint education_finalized_version_fk foreign key(project_id,session_id,finalized_version)
 references public.portal_education_versions(project_id,session_id,version) deferrable initially deferred;
create table public.portal_education_events (
 project_id uuid not null,
 session_id uuid not null,
 sequence integer not null check(sequence between 1 and 400),
 action text not null check(action in ('save','submit','return','finalize')),
 content_version integer not null,
 reason text not null default '' check(portal_private.education_text_length(reason)<=500),
 actor_id uuid not null default portal_private.education_actor() references auth.users(id),
 created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,session_id,sequence),
 foreign key(project_id,session_id,content_version) references public.portal_education_versions(project_id,session_id,version),
 check((action in ('save','submit') and reason='') or action='finalize' or (action='return' and portal_private.education_trim(reason)<>''))
);
create table public.portal_education_receipts (
 project_id uuid not null references public.portal_projects(id),
 actor_id uuid not null references auth.users(id),
 operation text not null check(operation in ('createSession','setSessionStatus','saveJournal','submitJournal','returnJournal','finalizeJournal')),
 request_id uuid not null,
 payload_hash text not null check(payload_hash ~ '^[a-f0-9]{64}$'),
 result jsonb not null,
 created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,actor_id,operation,request_id)
);
create index portal_education_receipts_session on public.portal_education_receipts(project_id,created_at);

alter table public.portal_education_sessions enable row level security;
alter table public.portal_education_journals enable row level security;
alter table public.portal_education_versions enable row level security;
alter table public.portal_education_events enable row level security;
alter table public.portal_education_receipts enable row level security;
revoke all on public.portal_education_sessions,public.portal_education_journals,public.portal_education_versions,public.portal_education_events,public.portal_education_receipts from public,anon,authenticated;
grant select,insert on public.portal_education_sessions,public.portal_education_journals,public.portal_education_versions,public.portal_education_events,public.portal_education_receipts to portal_education_executor;
grant update(status,revision) on public.portal_education_sessions to portal_education_executor;
grant update(revision,status,latest_content_version,submitted_version,finalized_version) on public.portal_education_journals to portal_education_executor;

create policy education_session_read on public.portal_education_sessions for select to portal_education_executor
 using(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'));
create policy education_session_insert on public.portal_education_sessions for insert to portal_education_executor
 with check(created_by=(select portal_private.education_actor()) and portal_private.education_role(project_id) in ('coordinator','developer'));
-- Reviewers need UPDATE visibility to acquire FOR UPDATE locks; the guarded command
-- and session trigger still deny their actual session status mutations.
create policy education_session_update on public.portal_education_sessions for update to portal_education_executor
 using(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'))
 with check(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'));
create policy education_journal_read on public.portal_education_journals for select to portal_education_executor
 using(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'));
create policy education_journal_insert on public.portal_education_journals for insert to portal_education_executor
 with check(portal_private.education_role(project_id) in ('coordinator','developer'));
create policy education_journal_update on public.portal_education_journals for update to portal_education_executor
 using(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'))
 with check(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'));
create policy education_version_read on public.portal_education_versions for select to portal_education_executor
 using(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'));
create policy education_version_insert on public.portal_education_versions for insert to portal_education_executor
 with check(created_by=(select portal_private.education_actor()) and portal_private.education_role(project_id) in ('coordinator','developer'));
create policy education_event_read on public.portal_education_events for select to portal_education_executor
 using(portal_private.education_role(project_id) in ('coordinator','developer','reviewer'));
create policy education_event_insert on public.portal_education_events for insert to portal_education_executor
 with check(actor_id=(select portal_private.education_actor()) and
  ((action in ('save','submit') and portal_private.education_role(project_id) in ('coordinator','developer')) or
   (action in ('return','finalize') and portal_private.education_role(project_id) in ('coordinator','reviewer'))));
create policy education_receipt_read on public.portal_education_receipts for select to portal_education_executor
 using(actor_id=(select portal_private.education_actor()) and portal_private.education_role(project_id) in ('coordinator','developer','reviewer'));
create policy education_receipt_insert on public.portal_education_receipts for insert to portal_education_executor
 with check(actor_id=(select portal_private.education_actor()) and
  ((operation in ('createSession','setSessionStatus','saveJournal','submitJournal') and portal_private.education_role(project_id) in ('coordinator','developer')) or
   (operation in ('returnJournal','finalizeJournal') and portal_private.education_role(project_id) in ('coordinator','reviewer'))));

create function portal_private.education_immutable() returns trigger
 language plpgsql security invoker set search_path='' as $$
begin raise exception using errcode='40001',message='immutable education record'; end;
$$;
alter function portal_private.education_immutable() owner to portal_education_executor;
revoke all on function portal_private.education_immutable() from public,anon,authenticated;
create trigger education_version_immutable before update or delete on public.portal_education_versions for each row execute function portal_private.education_immutable();
create trigger education_event_immutable before update or delete on public.portal_education_events for each row execute function portal_private.education_immutable();
create trigger education_receipt_immutable before update or delete on public.portal_education_receipts for each row execute function portal_private.education_immutable();

create function portal_private.education_guard_session() returns trigger
 language plpgsql security invoker set search_path='' as $$
begin
 if portal_private.education_role(new.project_id) not in ('coordinator','developer') then raise exception using errcode='42501',message='education session update unavailable'; end if;
 if row(new.project_id,new.id,new.program,new.academic_year,new.session_date,new.period_label,new.instructor_alias,new.created_by,new.created_at)
  is distinct from row(old.project_id,old.id,old.program,old.academic_year,old.session_date,old.period_label,old.instructor_alias,old.created_by,old.created_at)
  or new.revision<>old.revision+1 or new.status=old.status then
  raise exception using errcode='40001',message='education session identity or revision conflict';
 end if;
 return new;
end;
$$;
alter function portal_private.education_guard_session() owner to portal_education_executor;
revoke all on function portal_private.education_guard_session() from public,anon,authenticated;
create trigger education_session_guard before update on public.portal_education_sessions for each row execute function portal_private.education_guard_session();
create function portal_private.education_guard_journal() returns trigger
 language plpgsql security invoker set search_path='' as $$
begin
 if new.project_id<>old.project_id or new.session_id<>old.session_id or new.revision<>old.revision+1 or old.status='finalized' then
  raise exception using errcode='40001',message='education journal identity or revision conflict';
 end if;
 if (new.status='draft' and old.status in ('draft','returned') and new.latest_content_version=old.latest_content_version+1 and new.submitted_version is not distinct from old.submitted_version and new.finalized_version is null)
 or (new.status='submitted' and old.status='draft' and new.latest_content_version=old.latest_content_version and new.submitted_version=new.latest_content_version and new.finalized_version is null)
 or (new.status='returned' and old.status='submitted' and new.latest_content_version=old.latest_content_version and new.submitted_version=old.submitted_version and new.finalized_version is null)
 or (new.status='finalized' and old.status='submitted' and new.latest_content_version=old.latest_content_version and new.submitted_version=old.submitted_version and new.finalized_version=new.submitted_version) then return new; end if;
 raise exception using errcode='40001',message='invalid education journal transition';
end;
$$;
alter function portal_private.education_guard_journal() owner to portal_education_executor;
revoke all on function portal_private.education_guard_journal() from public,anon,authenticated;
create trigger education_journal_guard before update on public.portal_education_journals for each row execute function portal_private.education_guard_journal();

create function portal_private.education_integer(p_value jsonb,p_min integer,p_max integer) returns integer
 language plpgsql immutable set search_path='' as $$
declare n numeric;
begin
 if pg_catalog.jsonb_typeof(p_value) is distinct from 'number' or pg_catalog.length(p_value::text)>16 then
  raise exception using errcode='22023',message='invalid education integer';
 end if;
 n:=(p_value::text)::numeric;
 if n<>pg_catalog.trunc(n) or n<p_min or n>p_max then raise exception using errcode='22023',message='invalid education integer'; end if;
 return n::integer;
end;
$$;
alter function portal_private.education_integer(jsonb,integer,integer) owner to portal_education_executor;
revoke all on function portal_private.education_integer(jsonb,integer,integer) from public,anon,authenticated;

create function portal_private.education_command(p_project_id uuid,p_request_id uuid,p_expected_actor_id uuid,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 actor uuid:=portal_private.education_actor(); role_name text; command_type text; allowed text[]; required text[]; field text;
 input jsonb; content jsonb; payload text; receipt public.portal_education_receipts%rowtype;
 s public.portal_education_sessions%rowtype; h public.portal_education_journals%rowtype;
 v public.portal_education_versions%rowtype; found_head boolean;
 target_session_id uuid; expected_session integer; expected_journal integer; expected_version integer;
 program_value text; year_value text; date_value date; period_value text; alias_value text; status_value text;
 activity_value text; plan_value text; minutes_value integer; reason_value text:='';
 next_revision integer; next_version integer; event_action text; result jsonb; stamp timestamptz:=statement_timestamp();
begin
 if actor is null or actor is distinct from p_expected_actor_id then raise exception using errcode='42501',message='education authentication changed'; end if;
 if p_project_id is null or p_request_id is null or pg_catalog.jsonb_typeof(p_command) is distinct from 'object' or pg_catalog.octet_length(p_command::text)>20000 then raise exception using errcode='22023',message='invalid education command'; end if;
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='22023',message='education commands require READ COMMITTED'; end if;
 command_type:=p_command->>'type';
 if pg_catalog.jsonb_typeof(p_command->'type') is distinct from 'string' or command_type not in ('createSession','setSessionStatus','saveJournal','submitJournal','returnJournal','finalizeJournal') then raise exception using errcode='22023',message='unknown education command'; end if;
 role_name:=portal_private.education_role(p_project_id);
 if role_name is null or not (role_name='coordinator' or (command_type in ('createSession','setSessionStatus','saveJournal','submitJournal') and role_name='developer') or (command_type in ('returnJournal','finalizeJournal') and role_name='reviewer')) then raise exception using errcode='42501',message='education command unavailable'; end if;

 case command_type
 when 'createSession' then allowed:=array['type','input']; required:=allowed;
 when 'setSessionStatus' then allowed:=array['type','sessionId','expectedSessionRevision','status']; required:=allowed;
 when 'saveJournal' then allowed:=array['type','sessionId','expectedSessionRevision','expectedJournalRevision','content']; required:=allowed;
 when 'submitJournal' then allowed:=array['type','sessionId','expectedSessionRevision','expectedJournalRevision','expectedContentVersion']; required:=allowed;
 else allowed:=array['type','sessionId','expectedSessionRevision','expectedJournalRevision','expectedContentVersion','reason']; required:=allowed;
 end case;
 if not (p_command ?& required) or exists(select 1 from pg_catalog.jsonb_object_keys(p_command) k where not(k=any(allowed))) then raise exception using errcode='22023',message='invalid education command fields'; end if;

 if command_type='createSession' then
  input:=p_command->'input';
  if pg_catalog.jsonb_typeof(input) is distinct from 'object' or not(input ?& array['program','academicYear','date','periodLabel','instructorAlias','status']) or exists(select 1 from pg_catalog.jsonb_object_keys(input) k where not(k=any(array['program','academicYear','date','periodLabel','instructorAlias','status']))) then raise exception using errcode='22023',message='invalid education session fields'; end if;
  foreach field in array array['program','academicYear','date','periodLabel','instructorAlias','status'] loop
   if pg_catalog.jsonb_typeof(input->field) is distinct from 'string' then raise exception using errcode='22023',message='invalid education session field type'; end if;
  end loop;
  if portal_private.education_text_length(input->>'program')>80 or portal_private.education_text_length(input->>'periodLabel')>40 or portal_private.education_text_length(input->>'instructorAlias')>40 then raise exception using errcode='22023',message='education session field too long'; end if;
  program_value:=portal_private.education_trim(input->>'program'); year_value:=portal_private.education_trim(input->>'academicYear'); period_value:=portal_private.education_trim(input->>'periodLabel'); alias_value:=portal_private.education_trim(input->>'instructorAlias'); status_value:=input->>'status';
  if program_value='' or period_value='' or alias_value='' or year_value !~ '^[0-9]{4}$' or year_value<'1900' or year_value>'2200' or status_value not in ('planned','cancelled') or (input->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception using errcode='22023',message='invalid education session value'; end if;
  begin date_value:=(input->>'date')::date; exception when others then raise exception using errcode='22023',message='invalid education session date'; end;
 else
  if pg_catalog.jsonb_typeof(p_command->'sessionId') is distinct from 'string' then raise exception using errcode='22023',message='invalid education session identifier'; end if;
  begin target_session_id:=(p_command->>'sessionId')::uuid; exception when others then raise exception using errcode='22023',message='invalid education session identifier'; end;
  expected_session:=portal_private.education_integer(p_command->'expectedSessionRevision',1,2147483647);
  if command_type='setSessionStatus' then
   if pg_catalog.jsonb_typeof(p_command->'status') is distinct from 'string' or p_command->>'status' not in ('planned','cancelled') then raise exception using errcode='22023',message='invalid education session status'; end if;
   status_value:=p_command->>'status';
  else
   if command_type='saveJournal' and p_command->'expectedJournalRevision'='null'::jsonb then expected_journal:=null;
   else expected_journal:=portal_private.education_integer(p_command->'expectedJournalRevision',1,400); end if;
   if command_type='saveJournal' then
    content:=p_command->'content';
    if pg_catalog.jsonb_typeof(content) is distinct from 'object' or not(content ?& array['activity','nextPlan','actualMinutes']) or exists(select 1 from pg_catalog.jsonb_object_keys(content) k where not(k=any(array['activity','nextPlan','actualMinutes']))) or pg_catalog.jsonb_typeof(content->'activity') is distinct from 'string' or pg_catalog.jsonb_typeof(content->'nextPlan') is distinct from 'string' then raise exception using errcode='22023',message='invalid education content fields'; end if;
    if portal_private.education_text_length(content->>'activity')>1500 or portal_private.education_text_length(content->>'nextPlan')>1000 then raise exception using errcode='22023',message='education content too long'; end if;
    activity_value:=portal_private.education_trim(content->>'activity'); plan_value:=portal_private.education_trim(content->>'nextPlan'); minutes_value:=portal_private.education_integer(content->'actualMinutes',0,720);
   else
    expected_version:=portal_private.education_integer(p_command->'expectedContentVersion',1,100);
    if command_type in ('returnJournal','finalizeJournal') then
     if pg_catalog.jsonb_typeof(p_command->'reason') is distinct from 'string' or portal_private.education_text_length(p_command->>'reason')>500 then raise exception using errcode='22023',message='invalid education review reason'; end if;
     reason_value:=portal_private.education_trim(p_command->>'reason');
     if command_type='returnJournal' and reason_value='' then raise exception using errcode='22023',message='education return reason required'; end if;
    end if;
   end if;
  end if;
 end if;

 payload:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_command::text,'UTF8')),'hex');
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id::text||actor::text||command_type||p_request_id::text,0));
 role_name:=portal_private.education_role(p_project_id);
 if role_name is null or not (role_name='coordinator' or (command_type in ('createSession','setSessionStatus','saveJournal','submitJournal') and role_name='developer') or (command_type in ('returnJournal','finalizeJournal') and role_name='reviewer')) then raise exception using errcode='42501',message='current education role unavailable'; end if;
 select * into receipt from public.portal_education_receipts r where r.project_id=p_project_id and r.actor_id=actor and r.operation=command_type and r.request_id=p_request_id;
 if found then
  if receipt.payload_hash<>payload then raise exception using errcode='23505',message='education request ID reused with different payload'; end if;
  return receipt.result;
 end if;

 if command_type='createSession' then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id::text||'education-create-session',0));
  if (select pg_catalog.count(*) from public.portal_education_sessions where project_id=p_project_id)>=200 then raise exception using errcode='22023',message='education session capacity reached'; end if;
  insert into public.portal_education_sessions(project_id,program,academic_year,session_date,period_label,instructor_alias,status,created_by)
   values(p_project_id,program_value,year_value,date_value,period_value,alias_value,status_value,actor) returning * into s;
  target_session_id:=s.id;
 else
  -- A session row also serializes the first journal creation (there may be no head row yet).
  select * into s from public.portal_education_sessions where project_id=p_project_id and id=target_session_id for update;
  if not found then raise exception using errcode='P0002',message='education session unavailable'; end if;
  select * into h from public.portal_education_journals where project_id=p_project_id and session_id=s.id for update;
  found_head:=found;
  role_name:=portal_private.education_role(p_project_id);
  if role_name is null or not (role_name='coordinator' or (command_type in ('setSessionStatus','saveJournal','submitJournal') and role_name='developer') or (command_type in ('returnJournal','finalizeJournal') and role_name='reviewer')) then raise exception using errcode='42501',message='current education role unavailable'; end if;
  if s.revision<>expected_session then raise exception using errcode='40001',message='education session revision conflict'; end if;
  if command_type='setSessionStatus' then
   if s.status=status_value or (status_value='cancelled' and found_head and h.status in ('submitted','finalized')) then raise exception using errcode='40001',message='education session state conflict'; end if;
   update public.portal_education_sessions set status=status_value,revision=revision+1 where project_id=p_project_id and id=s.id returning * into s;
   if not found then raise exception using errcode='42501',message='education session update unavailable'; end if;
  else
   if s.status<>'planned' then raise exception using errcode='40001',message='cancelled education session is read-only'; end if;
   if (found_head and h.revision is distinct from expected_journal) or (not found_head and expected_journal is not null) then raise exception using errcode='40001',message='education journal revision conflict'; end if;
   if command_type='saveJournal' then
    if found_head and h.status not in ('draft','returned') then raise exception using errcode='40001',message='education journal is not editable'; end if;
    next_revision:=case when found_head then h.revision+1 else 1 end;
    next_version:=case when found_head then h.latest_content_version+1 else 1 end;
    if next_revision>400 or next_version>100 then raise exception using errcode='22023',message='education journal capacity reached'; end if;
    if not found_head then
     insert into public.portal_education_journals(project_id,session_id,revision,status,latest_content_version) values(p_project_id,s.id,1,'draft',1) returning * into h;
    end if;
    insert into public.portal_education_versions(project_id,session_id,version,template_version,activity,next_plan,actual_minutes,created_by)
     values(p_project_id,s.id,next_version,'education-dev-1',activity_value,plan_value,minutes_value,actor);
    if found_head then
     update public.portal_education_journals set revision=next_revision,status='draft',latest_content_version=next_version where project_id=p_project_id and session_id=s.id returning * into h;
     if not found then raise exception using errcode='42501',message='education journal update unavailable'; end if;
    end if;
    event_action:='save';
   else
    if not found_head then raise exception using errcode='P0002',message='education journal unavailable'; end if;
    if h.revision>=400 then raise exception using errcode='22023',message='education journal event capacity reached'; end if;
    if command_type='submitJournal' then
     if h.status<>'draft' or expected_version<>h.latest_content_version then raise exception using errcode='40001',message='education submission snapshot conflict'; end if;
     select * into v from public.portal_education_versions where project_id=p_project_id and session_id=s.id and version=h.latest_content_version;
     if not found or portal_private.education_trim(v.activity)='' or v.actual_minutes<1 then raise exception using errcode='22023',message='education submission is incomplete'; end if;
     update public.portal_education_journals set revision=revision+1,status='submitted',submitted_version=latest_content_version where project_id=p_project_id and session_id=s.id returning * into h;
     event_action:='submit';
    else
     if h.status<>'submitted' or expected_version is distinct from h.submitted_version then raise exception using errcode='40001',message='education review snapshot conflict'; end if;
     if command_type='returnJournal' then
      update public.portal_education_journals set revision=revision+1,status='returned' where project_id=p_project_id and session_id=s.id returning * into h;
      event_action:='return';
     else
      update public.portal_education_journals set revision=revision+1,status='finalized',finalized_version=submitted_version where project_id=p_project_id and session_id=s.id returning * into h;
      event_action:='finalize';
     end if;
    end if;
    if not found then raise exception using errcode='42501',message='education journal transition unavailable'; end if;
   end if;
   insert into public.portal_education_events(project_id,session_id,sequence,action,content_version,reason,actor_id)
    values(p_project_id,s.id,h.revision,event_action,h.latest_content_version,reason_value,actor);
  end if;
 end if;

 result:=pg_catalog.jsonb_build_object('contractVersion','education-cloud-dev-1','requestId',p_request_id,'projectId',p_project_id,'actorId',actor,'operation',command_type,'sessionId',target_session_id,'sessionRevision',s.revision,'journalRevision',case when h.session_id is null then null else h.revision end,'contentVersion',case when h.session_id is null then null else h.latest_content_version end,'createdAt',stamp);
 insert into public.portal_education_receipts(project_id,actor_id,operation,request_id,payload_hash,result,created_at) values(p_project_id,actor,command_type,p_request_id,payload,result,stamp);
 return result;
end;
$$;
alter function portal_private.education_command(uuid,uuid,uuid,jsonb) owner to portal_education_executor;
revoke all on function portal_private.education_command(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function portal_private.education_command(uuid,uuid,uuid,jsonb) to authenticated;

-- STABLE read uses one statement snapshot for both sessions and their journal versions/events.
create function portal_private.education_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' set row_security=on as $$
declare role_name text; result jsonb;
begin
 if portal_private.education_actor() is null or portal_private.education_actor() is distinct from p_expected_actor_id then raise exception using errcode='42501',message='education authentication changed'; end if;
 role_name:=portal_private.education_role(p_project_id);
 if p_project_id is null or role_name not in ('coordinator','developer','reviewer') or role_name is null then raise exception using errcode='42501',message='education project unavailable'; end if;
 select pg_catalog.jsonb_build_object(
  'contractVersion','education-cloud-dev-1','projectId',p_project_id,'role',role_name,
  'sessions',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'program',s.program,'academicYear',s.academic_year,'date',s.session_date,'periodLabel',s.period_label,'instructorAlias',s.instructor_alias,'status',s.status,'revision',s.revision,'createdBy',s.created_by,'createdAt',s.created_at) order by s.session_date,s.period_label,s.id) from public.portal_education_sessions s where s.project_id=p_project_id),'[]'::jsonb),
  'journals',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
   'sessionId',h.session_id,'revision',h.revision,'status',h.status,'submittedVersion',h.submitted_version,'finalizedVersion',h.finalized_version,
   'versions',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('version',v.version,'templateVersion',v.template_version,'activity',v.activity,'nextPlan',v.next_plan,'actualMinutes',v.actual_minutes,'createdBy',v.created_by,'createdAt',v.created_at) order by v.version) from public.portal_education_versions v where v.project_id=p_project_id and v.session_id=h.session_id),'[]'::jsonb),
   'events',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('action',e.action,'version',e.content_version,'reason',e.reason,'sequence',e.sequence,'actorId',e.actor_id,'createdAt',e.created_at) order by e.sequence) from public.portal_education_events e where e.project_id=p_project_id and e.session_id=h.session_id),'[]'::jsonb)
  ) order by h.session_id) from public.portal_education_journals h where h.project_id=p_project_id),'[]'::jsonb)
 ) into result;
 return result;
end;
$$;
alter function portal_private.education_read(uuid,uuid) owner to portal_education_executor;
revoke all on function portal_private.education_read(uuid,uuid) from public,anon,authenticated;
grant execute on function portal_private.education_read(uuid,uuid) to authenticated;

-- The exposed RPC names are invokers; privileged code remains in the unexposed schema.
create function public.portal_education_command(p_project_id uuid,p_request_id uuid,p_expected_actor_id uuid,p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select portal_private.education_command(p_project_id,p_request_id,p_expected_actor_id,p_command);
$$;
alter function public.portal_education_command(uuid,uuid,uuid,jsonb) owner to portal_education_executor;
revoke all on function public.portal_education_command(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.portal_education_command(uuid,uuid,uuid,jsonb) to authenticated;
create function public.portal_education_read(p_project_id uuid,p_expected_actor_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select portal_private.education_read(p_project_id,p_expected_actor_id);
$$;
alter function public.portal_education_read(uuid,uuid) owner to portal_education_executor;
revoke all on function public.portal_education_read(uuid,uuid) from public,anon,authenticated;
grant execute on function public.portal_education_read(uuid,uuid) to authenticated;

-- Retain only runtime schema usage; restore the creator's non-inheriting, non-SET membership.
revoke create on schema public,portal_private from portal_education_executor;
grant portal_education_executor to current_user with inherit false,set false;
commit;
