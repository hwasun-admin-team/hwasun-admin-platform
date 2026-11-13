-- Official composition only. No approval, seal, dispatch, or historical documents seeded.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
create table public.portal_official_drafts(
 project_id uuid not null references public.portal_projects(id),id uuid not null,data jsonb not null,
 revision integer not null check(revision between 1 and 1000000),document_number text,sequence bigint,
 created_by uuid not null references auth.users(id),updated_at timestamptz not null default statement_timestamp(),
 primary key(project_id,id),unique(project_id,document_number),check((document_number is null)=(sequence is null))
);
create table public.portal_official_counters(
 project_id uuid not null references public.portal_projects(id),team text not null check(team in('education','administration')),
 year integer not null check(year between 1900 and 2200),last_value bigint not null check(last_value between 0 and 999999999),
 revision integer not null default 1,updated_by uuid not null references auth.users(id),primary key(project_id,team,year)
);
create table public.portal_official_history(
 project_id uuid not null,document_id uuid not null,revision integer not null,data jsonb not null,document_number text,
 actor_id uuid not null references auth.users(id),created_at timestamptz not null default statement_timestamp(),
 primary key(project_id,document_id,revision),foreign key(project_id,document_id) references public.portal_official_drafts(project_id,id)
);
create table public.portal_official_requests(
 id uuid primary key,project_id uuid not null references public.portal_projects(id),actor_id uuid not null references auth.users(id),
 command jsonb not null,result jsonb not null,created_at timestamptz not null default statement_timestamp()
);
create index official_drafts_actor on public.portal_official_drafts(created_by);
create index official_counters_actor on public.portal_official_counters(updated_by);
create index official_history_actor on public.portal_official_history(actor_id);
create index official_requests_actor on public.portal_official_requests(actor_id);
do $$declare t text;begin foreach t in array array['drafts','counters','history','requests'] loop
 execute format('alter table public.portal_official_%I enable row level security',t);
 execute format('revoke all on public.portal_official_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert on public.portal_official_%I to portal_foundation_executor',t);
 execute format('create policy official_executor on public.portal_official_%I to portal_foundation_executor using(true) with check(true)',t);
end loop;end $$;
grant update(data,revision,document_number,sequence,updated_at) on public.portal_official_drafts to portal_foundation_executor;
grant update(last_value,revision,updated_by) on public.portal_official_counters to portal_foundation_executor;
create function portal_private.official_lock(p_project uuid,p_actor uuid,p_write boolean) returns void language plpgsql volatile security invoker set search_path='' set row_security=on as $$begin
 if p_actor is null or p_actor is distinct from portal_private.foundation_actor() then raise exception using errcode='42501',message='official actor changed';end if;
 perform portal_private.access_lock(p_project,p_write);
 if not portal_private.access_can(p_project,'documents','read') or p_write and not portal_private.access_can(p_project,'documents','write') then raise exception using errcode='42501',message='official documents permission required';end if;
end;$$;
create function portal_private.official_json(p public.portal_official_drafts) returns jsonb language sql immutable security invoker set search_path='' as $$select jsonb_build_object('id',p.id,'revision',p.revision,'number',p.document_number,'sequence',p.sequence,'data',p.data,'createdBy',p.created_by,'updatedAt',p.updated_at);$$;
create function portal_private.official_data(v jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$declare k text;d date;begin
 if not portal_private.ops_keys(v,array['team','year','kind','date','title','recipient','via','body','attachments','disclosure','copiedFrom']) then return false;end if;
 if not coalesce(v->>'team' in('education','administration') and portal_private.ops_integer(v->'year',1900,2200) and v->>'kind' in('internal','external') and v->>'disclosure' in('public','private') and portal_private.ops_date(v->'date',false),false) then return false;end if;
 if left(v->>'date',4)<>v->>'year' then return false;end if;
 foreach k in array array['title','recipient','via','body','attachments'] loop
  if jsonb_typeof(v->k)<>'string' or length(v->>k)>(case k when 'body' then 50000 when 'attachments' then 10000 when 'title' then 200 else 300 end) or v->>k ~ '[\x01-\x08\x0B\x0C\x0E-\x1F]' then return false;end if;
 end loop;
 if not(v->'copiedFrom'='null'::jsonb or jsonb_typeof(v->'copiedFrom')='string' and v->>'copiedFrom' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') then return false;end if;
 return true;
end;$$;
create function portal_private.official_read(p_project uuid,p_actor uuid) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$begin
 perform portal_private.official_lock(p_project,p_actor,false);
 return jsonb_build_object('contractVersion','official-draft-1','projectId',p_project,
 'documents',coalesce((select jsonb_agg(portal_private.official_json(d) order by updated_at desc,id) from public.portal_official_drafts d where project_id=p_project),'[]'::jsonb),
 'counters',coalesce((select jsonb_agg(jsonb_build_object('team',team,'year',year,'lastValue',last_value,'revision',revision)) from public.portal_official_counters where project_id=p_project),'[]'::jsonb),
 'canConfigure',portal_private.access_admin(p_project));
end;$$;
create function portal_private.official_command(p_project uuid,p_actor uuid,p_request uuid,c jsonb) returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $$
declare prior public.portal_official_requests;doc public.portal_official_drafts;counter public.portal_official_counters;d jsonb;docid uuid;expected integer;n bigint;result jsonb;begin
 perform portal_private.official_lock(p_project,p_actor,true);
 if p_request is null or c is null or jsonb_typeof(c)<>'object' then raise exception using errcode='22023',message='invalid official request';end if;
 -- A request lock serializes retries before either numbering or writing a history row.
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select * into prior from public.portal_official_requests where id=p_request;
 if found then if prior.project_id<>p_project or prior.actor_id<>p_actor or prior.command<>c then raise exception using errcode='40001',message='official request reused';end if;return prior.result;end if;
 if c->>'type'='configureCounter' then
  if not portal_private.access_admin(p_project) then raise exception using errcode='42501',message='official counter admin required';end if;
  if not portal_private.ops_keys(c,array['type','team','year','lastValue','expectedRevision','reason']) or not coalesce(c->>'team' in('education','administration') and portal_private.ops_integer(c->'year',1900,2200) and portal_private.ops_integer(c->'lastValue',0,999999998) and portal_private.ops_integer(c->'expectedRevision',0,1000000) and jsonb_typeof(c->'reason')='string' and length(trim(c->>'reason')) between 1 and 500,false) then raise exception using errcode='22023',message='invalid official counter';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text||(c->>'team')||(c->>'year'),0));
  select * into counter from public.portal_official_counters where project_id=p_project and team=c->>'team' and year=(c->>'year')::integer for update;
  if coalesce(counter.revision,0)<>(c->>'expectedRevision')::integer or counter.last_value>(c->>'lastValue')::bigint then raise exception using errcode='40001',message='official counter changed';end if;
  insert into public.portal_official_counters(project_id,team,year,last_value,updated_by) values(p_project,c->>'team',(c->>'year')::integer,(c->>'lastValue')::bigint,p_actor)
  on conflict(project_id,team,year) do update set last_value=excluded.last_value,revision=portal_official_counters.revision+1,updated_by=p_actor;
  result:=jsonb_build_object('configured',true);
 else
  if not coalesce(c->>'type' in('save','issue') and portal_private.ops_integer(c->'expectedRevision',0,999999) and jsonb_typeof(c->'id')='string' and c->>'id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',false) then raise exception using errcode='22023',message='invalid official command';end if;
  if not portal_private.ops_keys(c,case when c->>'type'='save' then array['type','id','expectedRevision','data'] else array['type','id','expectedRevision'] end) then raise exception using errcode='22023',message='invalid official command keys';end if;
  docid:=(c->>'id')::uuid;expected:=(c->>'expectedRevision')::integer;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text||docid::text,0));
  select * into doc from public.portal_official_drafts where project_id=p_project and id=docid for update;
  if coalesce(doc.revision,0)<>expected then raise exception using errcode='40001',message='official revision changed';end if;
  if c->>'type'='save' then
   d:=c->'data';if not portal_private.official_data(d) then raise exception using errcode='22023',message='invalid official data';end if;
   if doc.document_number is not null and (doc.data->>'team'<>d->>'team' or doc.data->>'year'<>d->>'year') then raise exception using errcode='22023',message='issued official team and year immutable';end if;
   if doc.id is not null and doc.data->'copiedFrom' is distinct from d->'copiedFrom' then raise exception using errcode='22023',message='official copy provenance immutable';end if;
   if d->>'copiedFrom' is not null and not exists(select 1 from public.portal_official_drafts where project_id=p_project and id=(d->>'copiedFrom')::uuid) then raise exception using errcode='22023',message='official source missing';end if;
   if doc.id is null then insert into public.portal_official_drafts(project_id,id,data,revision,created_by) values(p_project,docid,d,1,p_actor) returning * into doc;
   else update public.portal_official_drafts set data=d,revision=revision+1,updated_at=statement_timestamp() where project_id=p_project and id=docid returning * into doc;end if;
  else
   if doc.id is null or length(trim(doc.data->>'title'))=0 or length(trim(doc.data->>'body'))=0 or doc.data->>'kind'='external' and length(trim(doc.data->>'recipient'))=0 then raise exception using errcode='22023',message='official title body recipient required';end if;
   if doc.document_number is null then
    select * into counter from public.portal_official_counters where project_id=p_project and team=doc.data->>'team' and year=(doc.data->>'year')::integer for update;
    if not found then raise exception using errcode='22023',message='official counter baseline required';end if;
    if counter.last_value>=999999999 then raise exception using errcode='22023',message='official sequence exhausted';end if;
    n:=counter.last_value+1;
    update public.portal_official_counters set last_value=n,revision=revision+1,updated_by=p_actor where project_id=p_project and team=counter.team and year=counter.year;
    update public.portal_official_drafts set sequence=n,document_number=(case counter.team when 'education' then '교육팀' else '행정팀' end)||counter.year||'-'||case when n<1000 then lpad(n::text,3,'0') else n::text end,revision=revision+1,updated_at=statement_timestamp() where project_id=p_project and id=docid returning * into doc;
   end if;
  end if;
  insert into public.portal_official_history(project_id,document_id,revision,data,document_number,actor_id) values(p_project,doc.id,doc.revision,doc.data,doc.document_number,p_actor) on conflict do nothing;
  result:=portal_private.official_json(doc);
 end if;
 insert into public.portal_official_requests(id,project_id,actor_id,command,result) values(p_request,p_project,p_actor,c,result);
 return result;
end;$$;
create function public.portal_official_draft_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.official_read(p_project_id,p_expected_actor_id);$$;
create function public.portal_official_draft_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language sql volatile security invoker set search_path='' as $$select portal_private.official_command(p_project_id,p_expected_actor_id,p_request_id,p_command);$$;
do $$declare f record;entry boolean;original text:=current_user;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and left(p.proname,9)='official_' or n.nspname='public' and p.proname in('portal_official_draft_read','portal_official_draft_command') loop execute format('alter function %s owner to portal_foundation_executor',f.signature);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='portal_private' and left(p.proname,9)='official_' or n.nspname='public' and p.proname in('portal_official_draft_read','portal_official_draft_command') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);entry:=f.proname in('official_read','official_command','portal_official_draft_read','portal_official_draft_command');if entry then execute format('grant execute on function %s to authenticated',f.signature);end if;
 end loop;execute format('set local role %I',original);
end $$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
