-- Private instructor/learner directory and extensible typed fields. No actual rows seeded.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
create table public.portal_people_records (
 project_id uuid not null references public.portal_projects(id),id uuid not null,kind text not null check(kind in ('instructor','learner')),
 data jsonb not null,source jsonb,revision integer not null check(revision between 1 and 1000000),
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),primary key(project_id,id)
);
create unique index people_source_identity on public.portal_people_records(project_id,kind,(source->>'system'),(source->>'id')) where source is not null;
create index people_records_actor on public.portal_people_records(updated_by);
create table public.portal_people_fields (
 project_id uuid not null references public.portal_projects(id),id uuid not null,data jsonb not null,revision integer not null check(revision between 1 and 1000000),
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),primary key(project_id,id)
);
create index people_fields_actor on public.portal_people_fields(updated_by);
create table public.portal_people_assignments (
 project_id uuid not null references public.portal_projects(id),program_id uuid not null,instructor_id uuid,revision integer not null check(revision between 1 and 1000000),notes text not null,
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),primary key(project_id,program_id),
 foreign key(project_id,instructor_id) references public.portal_people_records(project_id,id)
);
create index people_assignments_instructor on public.portal_people_assignments(project_id,instructor_id);
create index people_assignments_actor on public.portal_people_assignments(updated_by);
create table public.portal_people_requests (
 id uuid primary key,project_id uuid not null references public.portal_projects(id),actor_id uuid not null references auth.users(id),command jsonb not null,receipt jsonb not null,created_at timestamptz not null default statement_timestamp()
);
create index people_requests_project on public.portal_people_requests(project_id,created_at);
create index people_requests_actor on public.portal_people_requests(actor_id);
create table public.portal_people_audit (
 project_id uuid not null references public.portal_projects(id),entity text not null,id uuid not null,revision integer not null,data jsonb not null,
 actor_id uuid not null references auth.users(id),request_id uuid not null references public.portal_people_requests(id) deferrable initially deferred,
 created_at timestamptz not null default statement_timestamp(),primary key(project_id,entity,id,revision)
);
create index people_audit_actor on public.portal_people_audit(actor_id);
create index people_audit_request on public.portal_people_audit(request_id);
create table public.portal_people_imports (
 project_id uuid not null references public.portal_projects(id),request_id uuid not null references public.portal_people_requests(id) deferrable initially deferred,
 source_revision bigint not null,summary jsonb not null,created_at timestamptz not null default statement_timestamp(),primary key(project_id,request_id)
);
do $$ declare n text;begin
 foreach n in array array['records','fields','assignments','requests','audit','imports'] loop
  execute format('alter table public.portal_people_%I enable row level security',n);
  execute format('revoke all on public.portal_people_%I from public,anon,authenticated,service_role',n);
  execute format('grant select,insert on public.portal_people_%I to portal_foundation_executor',n);
  execute format('create policy people_executor on public.portal_people_%I to portal_foundation_executor using(portal_private.foundation_operator(project_id)) with check(portal_private.foundation_operator(project_id))',n);
 end loop;
end $$;
grant update(data,revision,updated_by,updated_at) on public.portal_people_records,public.portal_people_fields to portal_foundation_executor;
grant update(instructor_id,revision,notes,updated_by,updated_at) on public.portal_people_assignments to portal_foundation_executor;

-- Shared learner IDs remain distinct from instructor-only records, including older Ops clients.
create function portal_private.people_learner_identity() returns trigger language plpgsql security invoker set search_path='' set row_security=on as $$
begin
 if new.entity='learner' and exists(select 1 from public.portal_people_records p where p.project_id=new.project_id and p.id=new.id and p.kind='instructor') then
  raise exception using errcode='23514',message='person identity already belongs to instructor';
 end if;
 return new;
end;$$;
create trigger people_learner_identity before insert or update of project_id,entity,id on public.portal_operations_records for each row execute function portal_private.people_learner_identity();

create function portal_private.people_empty() returns jsonb language sql immutable security invoker set search_path='' as $$
 select '{"name":"","phone":"","email":"","gender":"","birthDate":"","address":"","status":"active","guardianName":"","guardianPhone":"","guardianRelationship":"","specialty":"","qualifications":"","engagementType":"unspecified","startDate":"","endDate":"","notes":"","extraValues":{}}'::jsonb;
$$;
create function portal_private.people_stamp(p jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if jsonb_typeof(p) is distinct from 'string' or not ((p#>>'{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$') then return false;end if;
 perform (p#>>'{}')::timestamptz;return true;
 exception when others then return false;
end;$$;
create function portal_private.people_field(p jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if not portal_private.ops_keys(p,array['kind','label','type','choices','active']) or not coalesce(p->>'kind' in ('instructor','learner') and portal_private.ops_text(p->'label',120,true) and p->>'type' in ('text','multiline','number','date','choice','boolean') and jsonb_typeof(p->'active')='boolean',false) then return false;end if;
 if jsonb_typeof(p->'choices') is distinct from 'array' then return false;end if;
 if jsonb_array_length(p->'choices')>100 or (p->>'type'='choice' and jsonb_array_length(p->'choices')=0) or (p->>'type'<>'choice' and jsonb_array_length(p->'choices')<>0) then return false;end if;
 if exists(select 1 from jsonb_array_elements(p->'choices') v where not coalesce(portal_private.ops_text(v,200,true),false)) or (select count(*) from jsonb_array_elements(p->'choices'))<>(select count(distinct v) from jsonb_array_elements(p->'choices') v) then return false;end if;
 return true;
 exception when others then return false;
end;$$;
create function portal_private.people_value(f jsonb,v jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if v='null'::jsonb then return true;end if;
 case f->>'type'
 when 'text' then return coalesce(portal_private.ops_text(v,4000),false);
 when 'multiline' then return coalesce(portal_private.ops_text(v,4000),false);
 when 'number' then return jsonb_typeof(v)='number' and abs((v#>>'{}')::numeric)<=1000000000000000;
 when 'date' then return coalesce(portal_private.ops_date(v,true),false);
 when 'boolean' then return jsonb_typeof(v)='boolean';
 when 'choice' then return jsonb_typeof(v)='string' and (v='""'::jsonb or (f->'choices')@>jsonb_build_array(v));
 else return false;end case;
 exception when others then return false;
end;$$;
create function portal_private.people_data(p_project uuid,p_kind text,p jsonb) returns boolean language plpgsql stable security invoker set search_path='' set row_security=on as $$
declare k text;v jsonb;f jsonb;begin
 if p_kind not in ('instructor','learner') or not portal_private.ops_keys(p,array['name','phone','email','gender','birthDate','address','status','guardianName','guardianPhone','guardianRelationship','specialty','qualifications','engagementType','startDate','endDate','notes','extraValues']) or octet_length(p::text)>32768 then return false;end if;
 if not coalesce(portal_private.ops_text(p->'name',120,true) and portal_private.ops_text(p->'phone',80) and portal_private.ops_text(p->'email',254) and portal_private.ops_text(p->'gender',40) and portal_private.ops_date(p->'birthDate',true) and portal_private.ops_text(p->'address',500) and p->>'status' in ('active','inactive') and portal_private.ops_text(p->'guardianName',120) and portal_private.ops_text(p->'guardianPhone',80) and portal_private.ops_text(p->'guardianRelationship',80) and portal_private.ops_text(p->'specialty',500) and portal_private.ops_text(p->'qualifications',2000) and p->>'engagementType' in ('internal','external','unspecified') and portal_private.ops_date(p->'startDate',true) and portal_private.ops_date(p->'endDate',true) and (p->>'startDate'='' or p->>'endDate'='' or p->>'startDate'<=p->>'endDate') and portal_private.ops_text(p->'notes',1000) and jsonb_typeof(p->'extraValues')='object',false) then return false;end if;
 if (select count(*) from jsonb_object_keys(p->'extraValues'))>100 then return false;end if;
 for k,v in select key,value from jsonb_each(p->'extraValues') loop
  if not coalesce(portal_private.ops_uuid(to_jsonb(k)),false) or k<>lower(k) then return false;end if;
  select data into f from public.portal_people_fields where project_id=p_project and id=k::uuid and data->>'kind'=p_kind;
  if not found or not coalesce(portal_private.people_value(f,v),false) then return false;end if;
 end loop;
 return true;
 exception when others then return false;
end;$$;
create function portal_private.people_child(p_request uuid,p_salt text) returns uuid language sql immutable security invoker set search_path='' as $$select md5(p_request::text||':'||p_salt)::uuid;$$;
create function portal_private.people_person(p public.portal_people_records,b public.portal_operations_records) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',coalesce(p.id,b.id),'kind',coalesce(p.kind,'learner'),'revision',coalesce(p.revision,0),'baseRevision',case when coalesce(p.kind,'learner')='learner' then b.revision else null end,'institutionNumber',case when coalesce(p.kind,'learner')='learner' then b.data->>'institutionNumber' else null end,
 'data',coalesce(p.data,portal_private.people_empty())||case when coalesce(p.kind,'learner')='learner' then jsonb_build_object('name',b.data->>'name','phone',b.data->>'phone','guardianName',b.data->>'guardianName','guardianPhone',b.data->>'guardianPhone','status',b.data->>'status','notes',b.data->>'notes') else '{}'::jsonb end,
 'source',p.source,'updatedAt',greatest(p.updated_at,b.updated_at),'updatedBy',case when p.updated_at is null or b.updated_at>=p.updated_at then b.updated_by else p.updated_by end);
$$;

create function portal_private.people_save(p_project uuid,p_actor uuid,p_request uuid,p_id uuid,p_kind text,p_expected integer,p_base_expected integer,p_data jsonb,p_source jsonb default null) returns integer
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare old public.portal_people_records;b public.portal_operations_records;program_row public.portal_operations_records;linked record;next_revision integer;body jsonb;begin
 if p_id is null or p_kind not in ('instructor','learner') or p_expected is null or p_expected not between 0 and 999999 or not portal_private.people_data(p_project,p_kind,p_data) then raise exception using errcode='22023',message='invalid person data';end if;
 select * into old from public.portal_people_records where project_id=p_project and id=p_id for update;
 if (p_expected=0 and found) or (p_expected>0 and (not found or old.revision<>p_expected)) then raise exception using errcode='40001',message='person revision conflict';end if;
 if old.id is not null and old.kind<>p_kind then raise exception using errcode='23514',message='person kind is immutable';end if;
 if p_kind='instructor' and exists(select 1 from public.portal_operations_records where project_id=p_project and entity='learner' and id=p_id) then raise exception using errcode='23514',message='person identity already belongs to learner';end if;
 if p_kind='learner' then
  if p_base_expected is null or p_base_expected not between 0 and 999999 then raise exception using errcode='22023',message='learner base revision required';end if;
  select * into b from public.portal_operations_records where project_id=p_project and entity='learner' and id=p_id for update;
  if (p_base_expected=0 and found) or (p_base_expected>0 and (not found or b.revision<>p_base_expected)) then raise exception using errcode='40001',message='learner base revision conflict';end if;
  body:=jsonb_build_object('institutionNumber',coalesce(b.data->>'institutionNumber',''),'name',p_data->>'name','phone',p_data->>'phone','guardianName',p_data->>'guardianName','guardianPhone',p_data->>'guardianPhone','status',p_data->>'status','notes',p_data->>'notes');
  perform portal_private.ops_command(p_project,p_actor,portal_private.people_child(p_request,'learner:'||p_id::text),jsonb_build_object('type','save','entity','learner','id',p_id,'expectedRevision',p_base_expected,'data',body));
 elsif p_base_expected is not null then raise exception using errcode='22023',message='instructor has no learner base revision';end if;
 if p_expected=0 then
  if (select count(*) from public.portal_people_records where project_id=p_project)+(select count(*) from public.portal_operations_records b0 where b0.project_id=p_project and b0.entity='learner' and b0.id<>p_id and not exists(select 1 from public.portal_people_records r where r.project_id=p_project and r.id=b0.id))>=10000 then raise exception using errcode='54000',message='people directory exceeds snapshot limit';end if;
  insert into public.portal_people_records(project_id,id,kind,data,source,revision,updated_by) values(p_project,p_id,p_kind,p_data,p_source,1,p_actor) returning revision into next_revision;
 else
  update public.portal_people_records set data=p_data,revision=revision+1,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and id=p_id returning revision into next_revision;
 end if;
 insert into public.portal_people_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project,p_kind,p_id,next_revision,p_data,p_actor,p_request);
 if p_kind='instructor' and old.id is not null and old.data->>'name' is distinct from p_data->>'name' then
  for linked in select program_id from public.portal_people_assignments where project_id=p_project and instructor_id=p_id loop
   select * into program_row from public.portal_operations_records where project_id=p_project and entity='program' and id=linked.program_id for update;
   if program_row.id is not null and program_row.data->>'instructorName'=old.data->>'name' then
    perform portal_private.ops_command(p_project,p_actor,portal_private.people_child(p_request,'rename:'||program_row.id::text),jsonb_build_object('type','save','entity','program','id',program_row.id,'expectedRevision',program_row.revision,'data',jsonb_set(program_row.data,'{instructorName}',p_data->'name')));
   end if;
  end loop;
 end if;
 return next_revision;
end;$$;
create function portal_private.people_assign(p_project uuid,p_actor uuid,p_request uuid,p_program uuid,p_instructor uuid,p_expected integer,p_program_expected integer,p_notes text) returns integer
language plpgsql volatile security invoker set search_path='' set row_security=on as $$
declare a public.portal_people_assignments;p public.portal_operations_records;i public.portal_people_records;n integer;begin
 if p_program is null or p_expected is null or p_program_expected is null or p_expected not between 0 and 999999 or p_program_expected not between 1 and 999999 or not coalesce(portal_private.ops_text(to_jsonb(p_notes),1000),false) then raise exception using errcode='22023',message='invalid instructor assignment';end if;
 select * into p from public.portal_operations_records where project_id=p_project and entity='program' and id=p_program for update;
 if p.id is null or p.revision<>p_program_expected then raise exception using errcode='40001',message='program revision conflict';end if;
 if p_instructor is not null then
  select * into i from public.portal_people_records where project_id=p_project and id=p_instructor and kind='instructor';
  if i.id is null or i.data->>'status'<>'active' then raise exception using errcode='23514',message='active instructor required';end if;
 end if;
 select * into a from public.portal_people_assignments where project_id=p_project and program_id=p_program for update;
 if (p_expected=0 and found) or (p_expected>0 and (not found or a.revision<>p_expected)) then raise exception using errcode='40001',message='assignment revision conflict';end if;
 perform portal_private.ops_command(p_project,p_actor,portal_private.people_child(p_request,'assign:'||p_program::text),jsonb_build_object('type','save','entity','program','id',p_program,'expectedRevision',p_program_expected,'data',jsonb_set(p.data,'{instructorName}',to_jsonb(coalesce(i.data->>'name','')))));
 if p_expected=0 then
  if (select count(*) from public.portal_people_assignments where project_id=p_project)>=1000 then raise exception using errcode='54000',message='assignment snapshot limit';end if;
  insert into public.portal_people_assignments(project_id,program_id,instructor_id,revision,notes,updated_by) values(p_project,p_program,p_instructor,1,p_notes,p_actor) returning revision into n;
 else update public.portal_people_assignments set instructor_id=p_instructor,revision=revision+1,notes=p_notes,updated_by=p_actor,updated_at=statement_timestamp() where project_id=p_project and program_id=p_program returning revision into n;end if;
 insert into public.portal_people_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project,'assignment',p_program,n,jsonb_build_object('programId',p_program,'instructorId',p_instructor,'revision',n,'notes',p_notes),p_actor,p_request);
 return n;
end;$$;

create function portal_private.people_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare a uuid:=portal_private.foundation_actor();member_role text;r jsonb;begin
 if a is null or a is distinct from p_expected_actor_id then raise exception using errcode='42501',message='people authentication changed';end if;
 select role into member_role from public.portal_memberships where project_id=p_project_id and user_id=a for share;
 if member_role is null or member_role not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='people membership required';end if;
 perform 1 from public.portal_foundation_operators where project_id=p_project_id and user_id=a for share;
 if not found then raise exception using errcode='42501',message='people operator required';end if;
 perform pg_advisory_xact_lock_shared(hashtextextended(p_project_id::text,0));
 if (select count(*) from public.portal_people_records where project_id=p_project_id)+(select count(*) from public.portal_operations_records b where b.project_id=p_project_id and b.entity='learner' and not exists(select 1 from public.portal_people_records p where p.project_id=p_project_id and p.id=b.id))>10000 then raise exception using errcode='54000',message='people snapshot limit';end if;
 select jsonb_build_object('contractVersion','people-directory-1','projectId',p_project_id,
 'people',coalesce((select jsonb_agg(v order by v->'data'->>'name',v->>'id') from (
  select portal_private.people_person(p,b) v from public.portal_people_records p left join public.portal_operations_records b on b.project_id=p.project_id and p.kind='learner' and b.entity='learner' and b.id=p.id where p.project_id=p_project_id
  union all select portal_private.people_person(null::public.portal_people_records,b) from public.portal_operations_records b where b.project_id=p_project_id and b.entity='learner' and not exists(select 1 from public.portal_people_records p where p.project_id=p_project_id and p.id=b.id)
 ) x),'[]'::jsonb),
 'fields',coalesce((select jsonb_agg(jsonb_build_object('id',id,'revision',revision,'data',data) order by data->>'kind',data->>'label',id) from public.portal_people_fields where project_id=p_project_id),'[]'::jsonb),
 'assignments',coalesce((select jsonb_agg(jsonb_build_object('programId',program_id,'instructorId',instructor_id,'revision',revision,'notes',notes) order by program_id) from public.portal_people_assignments where project_id=p_project_id),'[]'::jsonb),
 'imports',coalesce((select jsonb_agg(summary order by created_at desc,request_id) from(select summary,created_at,request_id from public.portal_people_imports where project_id=p_project_id order by created_at desc,request_id limit 100)s),'[]'::jsonb)) into r;
 return r;
end;$$;

create function portal_private.people_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare
 a uuid:=portal_private.foundation_actor();member_role text;prior public.portal_people_requests;op text;doc uuid;kind text;expected integer;base_expected integer;n integer;
 body jsonb;f_old public.portal_people_fields;rec public.portal_people_records;program_row public.portal_operations_records;learner_row public.portal_operations_records;assignment public.portal_people_assignments;v jsonb;source_id text;source_revision bigint;summary jsonb;receipt jsonb;person_id uuid;
 imported integer:=0;skipped integer:=0;unresolved integer:=0;instructor_count integer:=0;learner_count integer:=0;assignment_count integer:=0;enrollment_count integer:=0;
begin
 if a is null or a is distinct from p_expected_actor_id or p_project_id is null or p_request_id is null then raise exception using errcode='42501',message='people authentication changed';end if;
 select role into member_role from public.portal_memberships where project_id=p_project_id and user_id=a for share;
 if member_role is null or member_role not in ('coordinator','developer','reviewer') then raise exception using errcode='42501',message='people membership required';end if;
 perform 1 from public.portal_foundation_operators where project_id=p_project_id and user_id=a for share;
 if not found then raise exception using errcode='42501',message='people operator required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,0));
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'type') is distinct from 'string' or octet_length(p_command::text)>1048576 then raise exception using errcode='22023',message='invalid people command';end if;
 select * into prior from public.portal_people_requests where id=p_request_id;
 if found then
  if prior.project_id<>p_project_id or prior.actor_id<>a or prior.command<>p_command then raise exception using errcode='40001',message='people request identity reused';end if;
  return prior.receipt;
 end if;
 op:=p_command->>'type';
 if op='savePerson' then
  if not portal_private.ops_keys(p_command,array['type','id','kind','expectedRevision','expectedBaseRevision','data']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',0,999999) and p_command->>'kind' in ('instructor','learner') and (p_command->'expectedBaseRevision'='null'::jsonb or portal_private.ops_integer(p_command->'expectedBaseRevision',0,999999)),false) then raise exception using errcode='22023',message='invalid person save';end if;
  doc:=(p_command->>'id')::uuid;kind:=p_command->>'kind';expected:=(p_command->>'expectedRevision')::integer;base_expected:=(p_command->>'expectedBaseRevision')::integer;
  if kind='instructor' then
   select * into rec from public.portal_people_records where project_id=p_project_id and id=doc;
   if rec.id is not null and rec.data->>'name' is distinct from p_command->'data'->>'name' then
    select count(*) into unresolved from public.portal_people_assignments l left join public.portal_operations_records b on b.project_id=l.project_id and b.entity='program' and b.id=l.program_id where l.project_id=p_project_id and l.instructor_id=doc and (b.id is null or b.data->>'instructorName' is distinct from rec.data->>'name');
   end if;
  end if;
  n:=portal_private.people_save(p_project_id,a,p_request_id,doc,kind,expected,base_expected,p_command->'data');
 elsif op='saveField' then
  if not portal_private.ops_keys(p_command,array['type','id','expectedRevision','data']) or not coalesce(portal_private.ops_uuid(p_command->'id') and portal_private.ops_integer(p_command->'expectedRevision',0,999999),false) or not portal_private.people_field(p_command->'data') then raise exception using errcode='22023',message='invalid field definition';end if;
  doc:=(p_command->>'id')::uuid;expected:=(p_command->>'expectedRevision')::integer;body:=p_command->'data';
  select * into f_old from public.portal_people_fields where project_id=p_project_id and id=doc for update;
  if (expected=0 and found) or (expected>0 and (not found or f_old.revision<>expected)) then raise exception using errcode='40001',message='field revision conflict';end if;
  if f_old.id is not null and f_old.data->>'kind'<>body->>'kind' then raise exception using errcode='23514',message='field kind is immutable';end if;
  if exists(select 1 from public.portal_people_records where project_id=p_project_id and data->'extraValues'?doc::text and not coalesce(portal_private.people_value(body,data->'extraValues'->doc::text),false)) then raise exception using errcode='23514',message='field change incompatible with saved values';end if;
  if expected=0 then
   if (select count(*) from public.portal_people_fields where project_id=p_project_id)>=500 then raise exception using errcode='54000',message='field snapshot limit';end if;
   insert into public.portal_people_fields(project_id,id,data,revision,updated_by) values(p_project_id,doc,body,1,a) returning revision into n;
  else update public.portal_people_fields set data=body,revision=revision+1,updated_by=a,updated_at=statement_timestamp() where project_id=p_project_id and id=doc returning revision into n;end if;
  insert into public.portal_people_audit(project_id,entity,id,revision,data,actor_id,request_id) values(p_project_id,'field',doc,n,body,a,p_request_id);
 elsif op='assignInstructor' then
  if not portal_private.ops_keys(p_command,array['type','programId','instructorId','expectedRevision','expectedProgramRevision','notes']) or not coalesce(portal_private.ops_uuid(p_command->'programId') and (p_command->'instructorId'='null'::jsonb or portal_private.ops_uuid(p_command->'instructorId')) and portal_private.ops_integer(p_command->'expectedRevision',0,999999) and portal_private.ops_integer(p_command->'expectedProgramRevision',1,999999) and portal_private.ops_text(p_command->'notes',1000),false) then raise exception using errcode='22023',message='invalid assignment save';end if;
  doc:=(p_command->>'programId')::uuid;
  n:=portal_private.people_assign(p_project_id,a,p_request_id,doc,(p_command->>'instructorId')::uuid,(p_command->>'expectedRevision')::integer,(p_command->>'expectedProgramRevision')::integer,p_command->>'notes');
 elsif op='importPeople' then
  body:=p_command->'payload';
  if not portal_private.ops_keys(p_command,array['type','payload']) or not portal_private.ops_keys(body,array['system','sourceRevision','extractedAt','people','assignments','enrollments']) or not coalesce(body->>'system'='hamkke-baeum-platform' and portal_private.ops_integer(body->'sourceRevision',1,9007199254740991) and portal_private.people_stamp(body->'extractedAt'),false) then raise exception using errcode='22023',message='invalid people import';end if;
  if jsonb_typeof(body->'people') is distinct from 'array' or jsonb_typeof(body->'assignments') is distinct from 'array' or jsonb_typeof(body->'enrollments') is distinct from 'array' then raise exception using errcode='22023',message='invalid import arrays';end if;
  if jsonb_array_length(body->'people') not between 1 and 500 or jsonb_array_length(body->'assignments')>1000 or jsonb_array_length(body->'enrollments')>1000 then raise exception using errcode='22023',message='import size limit';end if;
  if (select count(*) from jsonb_array_elements(body->'people'))<>(select count(distinct jsonb_build_array(e.value->>'kind',e.value->>'sourceId')) from jsonb_array_elements(body->'people') e) then raise exception using errcode='22023',message='duplicate source people';end if;
  if (select count(*) from jsonb_array_elements(body->'assignments'))<>(select count(distinct e.value->>'sourceProgramId') from jsonb_array_elements(body->'assignments') e) or (select count(*) from jsonb_array_elements(body->'enrollments'))<>(select count(distinct jsonb_build_array(e.value->>'sourceProgramId',e.value->>'sourceLearnerId')) from jsonb_array_elements(body->'enrollments') e) then raise exception using errcode='22023',message='duplicate import links';end if;
  source_revision:=(body->>'sourceRevision')::bigint;
  for v in select value from jsonb_array_elements(body->'people') loop
   if not portal_private.ops_keys(v,array['sourceId','kind','data','maskedPhone']) or not coalesce(portal_private.ops_text(v->'sourceId',160,true) and v->>'kind' in ('instructor','learner') and portal_private.ops_text(v->'maskedPhone',80),false) or not portal_private.people_data(p_project_id,v->>'kind',v->'data') then raise exception using errcode='22023',message='invalid imported person';end if;
   if v->'data'->>'phone' ~ '[*•●]' then raise exception using errcode='22023',message='masked phone must remain source metadata';end if;
   if v->'data'->'extraValues'<>'{}'::jsonb then raise exception using errcode='22023',message='source import cannot set local custom fields';end if;
   select * into rec from public.portal_people_records r where r.project_id=p_project_id and r.kind=v->>'kind' and source->>'system'='hamkke-baeum-platform' and source->>'id'=v->>'sourceId';
   if rec.id is not null then skipped:=skipped+1;continue;end if;
   person_id:=gen_random_uuid();
   perform portal_private.people_save(p_project_id,a,p_request_id,person_id,v->>'kind',0,case when v->>'kind'='learner' then 0 else null end,v->'data',jsonb_build_object('system','hamkke-baeum-platform','id',v->>'sourceId','revision',source_revision,'maskedPhone',v->>'maskedPhone','importedAt',statement_timestamp()));
   imported:=imported+1;
   if v->>'kind'='instructor' then instructor_count:=instructor_count+1;else learner_count:=learner_count+1;end if;
  end loop;
  for v in select value from jsonb_array_elements(body->'assignments') loop
   if not portal_private.ops_keys(v,array['sourceProgramId','sourceInstructorId']) or not coalesce(portal_private.ops_text(v->'sourceProgramId',160,true) and portal_private.ops_text(v->'sourceInstructorId',160,true),false) then raise exception using errcode='22023',message='invalid source assignment';end if;
   select * into rec from public.portal_people_records r where r.project_id=p_project_id and r.kind='instructor' and source->>'system'='hamkke-baeum-platform' and source->>'id'=v->>'sourceInstructorId';
   select * into program_row from public.portal_operations_records where project_id=p_project_id and entity='program' and data->>'sourceId'=v->>'sourceProgramId';
   if rec.id is null or program_row.id is null or rec.data->>'status'<>'active' then unresolved:=unresolved+1;continue;end if;
   select * into assignment from public.portal_people_assignments where project_id=p_project_id and program_id=program_row.id;
   if assignment.program_id is not null then
    if assignment.instructor_id is distinct from rec.id then unresolved:=unresolved+1;end if;
    continue;
   end if;
   if coalesce(program_row.data->>'instructorName','')<>'' then unresolved:=unresolved+1;continue;end if;
   perform portal_private.people_assign(p_project_id,a,p_request_id,program_row.id,rec.id,0,program_row.revision,'');
   assignment_count:=assignment_count+1;
  end loop;
  for v in select value from jsonb_array_elements(body->'enrollments') loop
   if not portal_private.ops_keys(v,array['sourceProgramId','sourceLearnerId']) or not coalesce(portal_private.ops_text(v->'sourceProgramId',160,true) and portal_private.ops_text(v->'sourceLearnerId',160,true),false) then raise exception using errcode='22023',message='invalid source enrollment';end if;
   select * into rec from public.portal_people_records r where r.project_id=p_project_id and r.kind='learner' and source->>'system'='hamkke-baeum-platform' and source->>'id'=v->>'sourceLearnerId';
   select * into program_row from public.portal_operations_records where project_id=p_project_id and entity='program' and data->>'sourceId'=v->>'sourceProgramId';
   if rec.id is null or program_row.id is null then unresolved:=unresolved+1;continue;end if;
   select * into learner_row from public.portal_operations_records where project_id=p_project_id and entity='learner' and id=rec.id;
   if learner_row.id is null or learner_row.data->>'status'<>'active' or not (program_row.data->>'active')::boolean then unresolved:=unresolved+1;continue;end if;
   if exists(select 1 from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and data->>'programId'=program_row.id::text and data->>'learnerId'=rec.id::text) then continue;end if;
   if program_row.data->'capacity'<>'null'::jsonb and (select count(*) from public.portal_operations_records where project_id=p_project_id and entity='enrollment' and data->>'programId'=program_row.id::text and data->>'status'='active')>=(program_row.data->>'capacity')::integer then unresolved:=unresolved+1;continue;end if;
   person_id:=gen_random_uuid();
   perform portal_private.ops_command(p_project_id,a,portal_private.people_child(p_request_id,'enrollment:'||person_id::text),jsonb_build_object('type','save','entity','enrollment','id',person_id,'expectedRevision',0,'data',jsonb_build_object('programId',program_row.id,'learnerId',rec.id,'assignedFrom','','assignedTo','','status','active','notes','')));
   enrollment_count:=enrollment_count+1;
  end loop;
  summary:=jsonb_build_object('requestId',p_request_id,'sourceRevision',source_revision,'importedAt',statement_timestamp(),'instructors',instructor_count,'learners',learner_count,'skipped',skipped,'assignments',assignment_count,'enrollments',enrollment_count,'unresolved',unresolved);
  insert into public.portal_people_imports(project_id,request_id,source_revision,summary) values(p_project_id,p_request_id,source_revision,summary);
  doc:=null;n:=null;
 else raise exception using errcode='22023',message='unknown people command';end if;
 receipt:=jsonb_build_object('contractVersion','people-directory-1','requestId',p_request_id,'id',doc,'revision',n,'imported',imported,'skipped',skipped,'unresolved',unresolved);
 insert into public.portal_people_requests(id,project_id,actor_id,command,receipt) values(p_request_id,p_project_id,a,p_command,receipt);
 return receipt;
 exception when unique_violation then raise exception using errcode='40001',message='people identity conflict';
end;$$;
create function public.portal_people_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.people_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_people_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.people_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
do $$ declare f record;entry boolean;original_role text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,7)='people_') or (n.nspname='public' and p.proname in ('portal_people_read','portal_people_command')) loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid,p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and left(p.proname,7)='people_') or (n.nspname='public' and p.proname in ('portal_people_read','portal_people_command')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  entry:=f.proname in ('people_read','people_command','portal_people_read','portal_people_command');
  if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
  if has_function_privilege('anon',f.oid,'execute') or has_function_privilege('service_role',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')<>entry or has_function_privilege('authenticated',f.oid,'execute with grant option') then raise exception 'people function ACL postcondition failed';end if;
 end loop;
 execute format('set local role %I',original_role);
end;$$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
