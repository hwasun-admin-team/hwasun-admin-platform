-- Empty HR ledger. Explicit HR/admin assignments; no copied account metadata or personal records.
begin;
grant portal_foundation_executor to current_user with inherit false,set true;
grant usage,create on schema public,portal_private to portal_foundation_executor;
-- HR has no category in managed-account permissions yet. Keep its original
-- explicit project-membership boundary; foundation_member also admits linked
-- instructors and must not by itself expose the staff directory or HR records.
create function portal_private.hr_member(p uuid) returns boolean language sql stable security invoker set search_path='' as $$select portal_private.foundation_member(p) and exists(select 1 from public.portal_memberships where project_id=p and user_id=portal_private.foundation_actor() and role in ('coordinator','developer','reviewer'));$$;
create table public.portal_hr_roles(project_id uuid not null references public.portal_projects(id),user_id uuid not null references auth.users(id),hr boolean not null default false,admin boolean not null default false,primary key(project_id,user_id),foreign key(project_id,user_id) references public.portal_memberships(project_id,user_id));
create table public.portal_hr_profiles(project_id uuid not null,user_id uuid not null, data jsonb not null,revision integer not null default 1,primary key(project_id,user_id),foreign key(project_id,user_id) references public.portal_memberships(project_id,user_id));
create table public.portal_hr_grants(project_id uuid not null,user_id uuid not null,year integer not null check(year between 2000 and 2200),days numeric not null check(days between 0 and 366 and mod(days,0.125)=0),primary key(project_id,user_id,year),foreign key(project_id,user_id) references public.portal_hr_profiles(project_id,user_id));
create table public.portal_hr_leaves(project_id uuid not null,id uuid not null,user_id uuid not null,data jsonb not null,status text not null default 'submitted' check(status in ('submitted','approved','rejected')),revision integer not null default 1,review_note text not null default '',primary key(project_id,id),foreign key(project_id,user_id) references public.portal_hr_profiles(project_id,user_id));
create table public.portal_hr_trips(project_id uuid not null,id uuid not null,user_id uuid not null,data jsonb not null,primary key(project_id,id),foreign key(project_id,user_id) references public.portal_hr_profiles(project_id,user_id));
create table public.portal_hr_attachments(project_id uuid not null,trip_id uuid not null,id uuid not null,name text not null,content bytea not null check(octet_length(content) between 5 and 10485760),primary key(project_id,trip_id,id),foreign key(project_id,trip_id) references public.portal_hr_trips(project_id,id));
create table public.portal_hr_requests(project_id uuid not null,id uuid not null,actor_id uuid not null references auth.users(id),command jsonb not null,created_at timestamptz not null default now(),primary key(project_id,id));
create table public.portal_hr_audit(project_id uuid not null,id uuid not null,actor_id uuid not null references auth.users(id),command jsonb not null,created_at timestamptz not null default now(),primary key(project_id,id));
-- No client table grants. The constrained executor always rechecks membership in each RPC.
do $$declare t text;begin foreach t in array array['roles','profiles','grants','leaves','trips','attachments','requests','audit'] loop
 execute format('alter table public.portal_hr_%I enable row level security',t);
 execute format('revoke all on public.portal_hr_%I from public,anon,authenticated,service_role',t);
 execute format('grant select,insert,update on public.portal_hr_%I to portal_foundation_executor',t);
 execute format('create policy hr_executor on public.portal_hr_%I to portal_foundation_executor using(portal_private.hr_member(project_id)) with check(portal_private.hr_member(project_id))',t);
 end loop;end$$;
create function portal_private.hr_role(p uuid,k text) returns boolean language sql stable security invoker set search_path='' as $$select portal_private.hr_member(p) and exists(select 1 from public.portal_hr_roles where project_id=p and user_id=portal_private.foundation_actor() and case k when 'hr' then hr when 'admin' then admin else false end);$$;
create function portal_private.hr_guard(p uuid,a uuid) returns void language plpgsql security invoker set search_path='' as $$begin if a is null or a is distinct from portal_private.foundation_actor() or not portal_private.hr_member(p) then raise exception using errcode='42501',message='membership required';end if;end;$$;
create function portal_private.hr_profile(p public.portal_hr_profiles) returns jsonb language sql stable security invoker set search_path='' as $$select p.data||jsonb_build_object('userId',p.user_id,'revision',p.revision);$$;
create function portal_private.hr_days(s timestamp,e timestamp,k text) returns numeric language plpgsql immutable security invoker set search_path='' as $$declare n numeric;mins numeric;begin
 if s is null or e is null or e<=s or extract(year from s)<>extract(year from e) or e-s>interval '366 days' then raise exception using errcode='22023',message='같은 연도 안의 올바른 기간을 선택하세요.';end if;
 select count(*) into n from generate_series(s::date,e::date,'1 day') d where extract(isodow from d)<6;
 if k in ('annual','sick','family','other') then if n=0 then raise exception using errcode='22023',message='평일을 선택하세요.';end if;return n;end if;
 mins:=extract(epoch from e-s)/60;
 if n<>1 or s::date<>e::date or mins<>(case k when 'half' then 240 when 'quarter' then 120 when 'hourly' then 60 else -1 end) then raise exception using errcode='22023',message='휴가 구분에 맞는 평일 시간 범위를 선택하세요.';end if;return mins/480;end;$$;
create function public.portal_hr_read(p_project_id uuid,p_expected_actor_id uuid) returns jsonb language plpgsql security definer set search_path='' set row_security=on set statement_timeout='30s' as $$declare h boolean;b boolean;c boolean;begin
 perform portal_private.hr_guard(p_project_id,p_expected_actor_id);h:=portal_private.hr_role(p_project_id,'hr');b:=portal_private.hr_role(p_project_id,'admin');
 select exists(select 1 from public.portal_memberships where project_id=p_project_id and user_id=portal_private.foundation_actor() and role='coordinator') into c;
 return jsonb_build_object('projectId',p_project_id,'actorId',portal_private.foundation_actor(),'hr',h,'admin',b,'coordinator',c,
 'roles',case when h then coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'hr',hr,'admin',admin)) from public.portal_hr_roles where project_id=p_project_id),'[]') else '[]'::jsonb end,
 'profiles',coalesce((select jsonb_agg(portal_private.hr_profile(p)) from public.portal_hr_profiles p where project_id=p_project_id and (h or user_id=portal_private.foundation_actor())),'[]'),
 'directory',coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'name',data->>'name','department',data->>'department','position',data->>'position')) from public.portal_hr_profiles where project_id=p_project_id),'[]'),
 'grants',coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'year',year,'days',days)) from public.portal_hr_grants where project_id=p_project_id and (h or user_id=portal_private.foundation_actor())),'[]'),
 'leaves',coalesce((select jsonb_agg(data||jsonb_build_object('id',id,'userId',user_id,'status',status,'revision',revision,'reviewNote',review_note) order by data->>'start',id) from public.portal_hr_leaves where project_id=p_project_id and (h or user_id=portal_private.foundation_actor())),'[]'),
 'trips',coalesce((select jsonb_agg(t.data||jsonb_build_object('id',t.id,'userId',t.user_id,'attachments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'size',octet_length(a.content)) order by a.id) from public.portal_hr_attachments a where a.project_id=t.project_id and a.trip_id=t.id),'[]')) order by t.data->>'start',t.id) from public.portal_hr_trips t where t.project_id=p_project_id and (b or t.user_id=portal_private.foundation_actor() or t.data->'people' @> jsonb_build_array(jsonb_build_object('userId',portal_private.foundation_actor())))),'[]'));
end;$$;
create function public.portal_hr_command(p_project_id uuid,p_expected_actor_id uuid,p_request_id uuid,p_command jsonb) returns jsonb language plpgsql security definer set search_path='' set row_security=on set statement_timeout='30s' as $$
declare a uuid:=portal_private.foundation_actor();h boolean;b boolean;t text:=p_command->>'type';u uuid;d jsonb;p public.portal_hr_profiles;l public.portal_hr_leaves;old public.portal_hr_requests;s timestamp;e timestamp;n numeric;charge numeric;total numeric;used numeric;yr integer;people jsonb:='[]';person jsonb;f jsonb;bytes bytea;att_count integer:=0;att_size integer:=0;begin
 perform portal_private.hr_guard(p_project_id,p_expected_actor_id);
 perform 1 from public.portal_memberships where project_id=p_project_id and user_id=a for update;
 if p_request_id is null or p_command is null or jsonb_typeof(p_command)<>'object' or octet_length(p_command::text)>30000000 then raise exception using errcode='22023',message='요청 형식 또는 첨부파일 용량을 확인하세요.';end if;
 -- All commands in a project are serialized: grant/approval/overlap races cannot overspend balances.
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,12));
 select * into old from public.portal_hr_requests where project_id=p_project_id and id=p_request_id;
 if found then if old.actor_id<>a or old.command<>p_command then raise exception using errcode='22023',message='같은 요청 번호에 다른 입력을 사용할 수 없습니다.';end if;return jsonb_build_object('saved',true);end if;
 h:=portal_private.hr_role(p_project_id,'hr');b:=portal_private.hr_role(p_project_id,'admin');
 if t='bootstrap' then
 if exists(select 1 from public.portal_hr_roles where project_id=p_project_id) or not exists(select 1 from public.portal_memberships where project_id=p_project_id and user_id=a and role='coordinator') then raise exception using errcode='42501',message='HR bootstrap unavailable';end if;
 insert into public.portal_hr_roles values(p_project_id,a,true,true);
 elsif t='role' then
 if not h then raise exception using errcode='42501',message='HR required';end if;u:=(p_command->>'userId')::uuid;
 if u=a and not coalesce((p_command->>'hr')::boolean,false) then raise exception using errcode='22023',message='본인의 인사관리 권한은 해제할 수 없습니다.';end if;
 insert into public.portal_hr_roles values(p_project_id,u,(p_command->>'hr')::boolean,(p_command->>'admin')::boolean) on conflict(project_id,user_id) do update set hr=excluded.hr,admin=excluded.admin;
 elsif t='profile' then
 if not h then raise exception using errcode='42501',message='HR required';end if;u:=(p_command->>'userId')::uuid;d:=p_command->'data';
 if not coalesce(portal_private.ops_text(d->'name',120,true) and portal_private.ops_text(d->'department',120,true) and portal_private.ops_text(d->'position',120,true) and portal_private.ops_date(d->'hireDate',false) and portal_private.ops_text(d->'phone',80,true),false) then raise exception using errcode='22023',message='성명·소속·직위·입사일·휴대폰을 확인하세요.';end if;
 select * into p from public.portal_hr_profiles where project_id=p_project_id and user_id=u;
 if coalesce(p.revision,0) is distinct from (p_command->>'expectedRevision')::integer then raise exception using errcode='40001',message='profile conflict';end if;
 insert into public.portal_hr_profiles values(p_project_id,u,d,1) on conflict(project_id,user_id) do update set data=excluded.data,revision=portal_hr_profiles.revision+1;
 elsif t='grant' then
 if not h then raise exception using errcode='42501',message='HR required';end if;
 -- Annual allocation is entered once; January for the current year. No silent edits later.
 yr:=(p_command->>'year')::integer;
 if yr<>extract(year from timezone('Asia/Seoul',statement_timestamp())) or extract(month from timezone('Asia/Seoul',statement_timestamp()))<>1 then raise exception using errcode='22023',message='총 연차는 해당 연도 1월에만 최초 등록할 수 있습니다.';end if;
 insert into public.portal_hr_grants values(p_project_id,(p_command->>'userId')::uuid,yr,(p_command->>'days')::numeric);
 elsif t='leave' then
 select * into p from public.portal_hr_profiles where project_id=p_project_id and user_id=a;
 if not found then raise exception using errcode='22023',message='인사관리자에게 계정별 인사정보 등록을 요청하세요.';end if;
 d:=p_command->'data';s:=(d->>'start')::timestamp;e:=(d->>'end')::timestamp;yr:=extract(year from s);
 if not coalesce(d->>'start' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and d->>'end' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and d->>'kind' in ('annual','half','quarter','hourly','sick','family','other') and portal_private.ops_text(d->'otherReason',1000),false) then raise exception using errcode='22023',message='휴가 구분·기간·기타 사유를 확인하세요.';end if;
 if d->>'kind'='other' and length(trim(d->>'otherReason'))=0 then raise exception using errcode='22023',message='기타 사유를 입력하세요.';end if;
 n:=portal_private.hr_days(s,e,d->>'kind');charge:=case when d->>'kind' in ('annual','half','quarter','hourly') then n else 0 end;
 if exists(select 1 from public.portal_hr_leaves where project_id=p_project_id and user_id=a and status in ('submitted','approved') and (data->>'start')::timestamp<e and (data->>'end')::timestamp>s) then raise exception using errcode='22023',message='이미 신청·승인된 휴가와 기간이 겹칩니다.';end if;
 if charge>0 then
 select days into total from public.portal_hr_grants where project_id=p_project_id and user_id=a and year=yr;
 select coalesce(sum((data->>'charge')::numeric),0) into used from public.portal_hr_leaves where project_id=p_project_id and user_id=a and status in ('submitted','approved') and extract(year from (data->>'start')::timestamp)=yr;
 if total is null or used+charge>total then raise exception using errcode='22023',message='발생 연차 또는 신청 중인 휴가를 포함한 잔여 연차를 확인하세요.';end if;end if;
 insert into public.portal_hr_leaves(project_id,id,user_id,data) values(p_project_id,p_request_id,a,jsonb_build_object('profile',portal_private.hr_profile(p),'kind',d->>'kind','otherReason',d->>'otherReason','start',d->>'start','end',d->>'end','days',n,'charge',charge,'createdDate',to_char(timezone('Asia/Seoul',statement_timestamp()),'YYYY-MM-DD')));
 elsif t='review' then
 if not h then raise exception using errcode='42501',message='HR required';end if;
 select * into l from public.portal_hr_leaves where project_id=p_project_id and id=(p_command->>'id')::uuid;
 if not found or l.revision is distinct from (p_command->>'expectedRevision')::integer or l.status<>'submitted' then raise exception using errcode='40001',message='leave conflict';end if;
 if not coalesce(p_command->>'status' in ('approved','rejected') and portal_private.ops_text(p_command->'note',1000),false) or (p_command->>'status'='rejected' and length(trim(p_command->>'note'))=0) then raise exception using errcode='22023',message='반려 사유를 입력하세요.';end if;
 update public.portal_hr_leaves set status=p_command->>'status',review_note=p_command->>'note',revision=revision+1 where project_id=p_project_id and id=l.id;
 elsif t='trip' then
 if not exists(select 1 from public.portal_hr_profiles where project_id=p_project_id and user_id=a) then raise exception using errcode='22023',message='계정별 인사정보를 먼저 등록하세요.';end if;
 d:=p_command->'data';s:=(d->>'start')::timestamp;e:=(d->>'end')::timestamp;
 if s is null or e is null or e<=s or e-s>interval '366 days' or not coalesce(portal_private.ops_text(d->'content',2000,true) and portal_private.ops_text(d->'destination',1000,true) and portal_private.ops_text(d->'notes',4000) and d->>'start' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and d->>'end' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$',false) then raise exception using errcode='22023',message='출장 내용·출장지·기간을 확인하세요.';end if;
 if jsonb_typeof(d->'people') is distinct from 'array' or jsonb_array_length(d->'people') not between 1 and 30 then raise exception using errcode='22023',message='출장 직원을 1~30명 선택하세요.';end if;
 for person in select value from jsonb_array_elements(d->'people') loop
 select * into p from public.portal_hr_profiles where project_id=p_project_id and user_id=(person->>'userId')::uuid;
 if not found or jsonb_typeof(person->'eligible') is distinct from 'boolean' or people @> jsonb_build_array(jsonb_build_object('userId',p.user_id)) then raise exception using errcode='22023',message='직원 선택과 여비 지급 대상을 확인하세요.';end if;
 people:=people||jsonb_build_array(jsonb_build_object('userId',p.user_id,'name',p.data->>'name','department',p.data->>'department','position',p.data->>'position','eligible',person->'eligible'));
 end loop;
 insert into public.portal_hr_trips values(p_project_id,p_request_id,a,jsonb_build_object('people',people,'content',d->>'content','destination',d->>'destination','start',d->>'start','end',d->>'end','notes',d->>'notes','createdDate',to_char(timezone('Asia/Seoul',statement_timestamp()),'YYYY-MM-DD')));
 if jsonb_typeof(p_command->'attachments') is distinct from 'array' then raise exception using errcode='22023',message='첨부파일 목록을 확인하세요.';end if;
 for f in select value from jsonb_array_elements(p_command->'attachments') loop
 bytes:=decode(f->>'base64','base64');att_count:=att_count+1;att_size:=att_size+octet_length(bytes);
 if att_count>5 or att_size>20971520 or left(encode(substring(bytes from 1 for 5),'escape'),5)<>'%PDF-' or not coalesce(portal_private.ops_text(f->'name',200,true),false) or lower(f->>'name') !~ '\.pdf$' then raise exception using errcode='22023',message='PDF 첨부는 최대 5개, 개별 10MB, 합계 20MB입니다.';end if;
 insert into public.portal_hr_attachments values(p_project_id,p_request_id,(f->>'id')::uuid,f->>'name',bytes);
 end loop;
 else raise exception using errcode='22023',message='지원하지 않는 인사 요청입니다.';end if;
 -- Audit keeps business command, but never duplicates attachment bytes.
 insert into public.portal_hr_audit values(p_project_id,p_request_id,a,p_command-'attachments',statement_timestamp());
 insert into public.portal_hr_requests values(p_project_id,p_request_id,a,p_command,statement_timestamp());
 return jsonb_build_object('saved',true);
end;$$;
create function public.portal_hr_attachment(p_project_id uuid,p_expected_actor_id uuid,p_trip_id uuid,p_attachment_id uuid) returns jsonb language plpgsql security definer set search_path='' set row_security=on set statement_timeout='30s' as $$declare t public.portal_hr_trips;f public.portal_hr_attachments;begin
 perform portal_private.hr_guard(p_project_id,p_expected_actor_id);select * into t from public.portal_hr_trips where project_id=p_project_id and id=p_trip_id;
 if not found or not (portal_private.hr_role(p_project_id,'admin') or t.user_id=portal_private.foundation_actor() or t.data->'people' @> jsonb_build_array(jsonb_build_object('userId',portal_private.foundation_actor()))) then raise exception using errcode='42501',message='trip access denied';end if;
 select * into f from public.portal_hr_attachments where project_id=p_project_id and trip_id=p_trip_id and id=p_attachment_id;
 if not found then raise exception using errcode='22023',message='첨부파일을 찾을 수 없습니다.';end if;
 return jsonb_build_object('name',f.name,'base64',encode(f.content,'base64'));end;$$;
do $$declare f record;original_role text:=current_user;begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and p.proname like 'hr_%') or (n.nspname='public' and p.proname like 'portal_hr_%') loop
 execute format('alter function %s owner to portal_foundation_executor',f.sig);end loop;
 set local role portal_foundation_executor;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='portal_private' and p.proname like 'hr_%') or (n.nspname='public' and p.proname like 'portal_hr_%') loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f.sig);end loop;
 grant execute on function public.portal_hr_read(uuid,uuid),public.portal_hr_command(uuid,uuid,uuid,jsonb),public.portal_hr_attachment(uuid,uuid,uuid,uuid) to authenticated;
 execute format('set local role %I',original_role);
end$$;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
