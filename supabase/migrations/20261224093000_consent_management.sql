create table public.portal_consent_staff (
 project_id uuid not null references public.portal_projects(id),
 user_id uuid not null references auth.users(id),
 can_manage boolean not null default false,
 private_read boolean not null default false,
 can_signatures boolean not null default false,
 can_print boolean not null default false,
 can_media boolean not null default false,
 primary key(project_id,user_id)
);
create table public.portal_consent_versions (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.portal_projects(id),
 waitlist_id uuid references public.portal_waitlist_applications(id),
 kind text not null check(kind in ('privacy','sensitive','photo','external')),
 version text not null,
 effective_on date not null,
 content jsonb not null,
 change_reason text not null,
 reconfirm boolean not null default false,
 created_by uuid not null references auth.users(id),
 approved_by uuid references auth.users(id),
 approved_at timestamptz,
 unique nulls not distinct(project_id,waitlist_id,kind,version),
 check ((kind='external')=(waitlist_id is not null))
);
create table public.portal_consent_records (
 id bigint generated always as identity primary key,
 waitlist_id uuid not null references public.portal_waitlist_applications(id),
 version_id uuid not null references public.portal_consent_versions(id),
 kind text not null,
 action text not null check(action in ('submit','change','withdraw')),
 previous_id bigint references public.portal_consent_records(id),
 choices jsonb not null,
 snapshot jsonb not null,
 learner_name text not null,
 signer jsonb not null,
 signature text not null,
 reason text not null default '',
 staff_id uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(),
 effective_at timestamptz not null default clock_timestamp()
);
create index portal_consent_records_latest on public.portal_consent_records(waitlist_id,kind,id desc);
create table public.portal_consent_drafts (
 waitlist_id uuid not null references public.portal_waitlist_applications(id),
 staff_id uuid not null references auth.users(id),
 data jsonb not null,
 primary key(waitlist_id,staff_id)
);
create table public.portal_consent_audit (
 id bigint generated always as identity primary key,
 project_id uuid not null references public.portal_projects(id),
 waitlist_id uuid references public.portal_waitlist_applications(id),
 actor_id uuid not null references auth.users(id),
 action text not null,
 created_at timestamptz not null default clock_timestamp()
);
alter table public.portal_consent_staff enable row level security;
alter table public.portal_consent_versions enable row level security;
alter table public.portal_consent_records enable row level security;
alter table public.portal_consent_drafts enable row level security;
alter table public.portal_consent_audit enable row level security;
revoke all on public.portal_consent_staff,public.portal_consent_versions,public.portal_consent_records,public.portal_consent_drafts,public.portal_consent_audit from public,anon,authenticated;

create function portal_private.consent_current(p_project uuid,p_id uuid)
returns setof public.portal_consent_versions language sql stable set search_path='' as $$
 select distinct on (v.kind) v.* from public.portal_consent_versions v
 where v.project_id=p_project and (v.waitlist_id is null or v.waitlist_id=p_id)
   and v.approved_at is not null and v.effective_on<=(statement_timestamp() at time zone 'Asia/Seoul')::date
 order by v.kind,v.effective_on desc,v.approved_at desc,v.id desc
$$;

create function portal_private.consent_state(p_project uuid,p_id uuid)
returns jsonb language sql stable set search_path='' as $$
 with kinds(kind) as (values ('privacy'),('sensitive'),('photo'),('external')),
 latest as (select distinct on (r.kind) r.* from public.portal_consent_records r where r.waitlist_id=p_id order by r.kind,r.id desc)
 select jsonb_object_agg(k.kind,jsonb_build_object(
   'status',case when r.id is null and k.kind='external' and v.id is null then '해당 없음'
      when r.id is null then '미작성'
      when r.action='withdraw' then '철회'
      when v.id is distinct from r.version_id and v.reconfirm then '재확인 필요'
      when r.action='change' then '변경'
      when exists(select 1 from jsonb_each_text(r.choices) where value='yes') and exists(select 1 from jsonb_each_text(r.choices) where value='no') then '일부 동의'
      when exists(select 1 from jsonb_each_text(r.choices) where value='yes') then '동의' else '비동의' end,
   'accepted',r.id is not null and r.action<>'withdraw' and not coalesce(v.id is distinct from r.version_id and v.reconfirm,false)
      and exists(select 1 from jsonb_each_text(r.choices) where value='yes'),
   'choices',case when r.action='withdraw' or (v.id is distinct from r.version_id and v.reconfirm) then '{}'::jsonb else coalesce(r.choices,'{}') end,
   'latestId',r.id))
 from kinds k left join latest r on r.kind=k.kind left join portal_private.consent_current(p_project,p_id) v on v.kind=k.kind
$$;

-- Internal consumers can use the effective sensitive decision without reading signatures.
create function portal_private.registration_disability_allowed(p_project uuid,p_id uuid,p_legacy jsonb)
returns boolean language sql stable set search_path='' as $$
 select case when c->'sensitive'->>'latestId' is null and not exists(
   select 1 from portal_private.consent_current(p_project,p_id) where kind='sensitive' and reconfirm)
   then coalesce(p_legacy->>'sensitive'='yes',false)
   else coalesce(c->'sensitive'->>'accepted'='true' and c->'sensitive'->'choices'->>'disability'='yes',false) end
 from portal_private.consent_state(p_project,p_id) c
$$;

create function public.portal_consent_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 access_row public.portal_consent_staff;
 wait_access public.portal_waitlist_staff;
 admin boolean;
 application public.portal_waitlist_applications;
 form public.portal_registration_applications;
 doc public.portal_consent_versions;
 request_kind text;
 item jsonb;
 cert jsonb;
 current_state jsonb;
 selected_items jsonb;
 expected text[];
 previous bigint;
 action_kind text;
 chosen_action text;
 history jsonb;
begin
 if not coalesce(portal_private.access_verified(actor),false) then raise exception '접근 권한이 없습니다.' using errcode='42501'; end if;
 admin:=coalesce(portal_private.access_admin(p_project),false);
 if not admin and not coalesce(portal_private.access_staff_active(p_project),false) then raise exception '접근 권한이 없습니다.' using errcode='42501'; end if;
 select * into access_row from public.portal_consent_staff where project_id=p_project and user_id=actor;
 select * into wait_access from public.portal_waitlist_staff where project_id=p_project and user_id=actor;
 if coalesce(p_action,'') not in ('summary','list','media','versions','version_draft','approve','open','draft','submit','print') or
    jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>140000 then raise exception '요청 값을 확인해 주세요.'; end if;

 if p_action='summary' then
   if wait_access.user_id is null then raise exception '조회 권한이 없습니다.' using errcode='42501'; end if;
   insert into public.portal_consent_audit(project_id,actor_id,action) values(p_project,actor,'summary');
   return coalesce((select jsonb_object_agg(a.id,jsonb_build_object('privacy',c->'privacy'->>'status','sensitive',case when wait_access.private_read then c->'sensitive'->>'status' else '열람 제한' end,
     'photo',c->'photo'->>'status','external',c->'external'->>'status','privacyReady',c->'privacy'->>'accepted'='true','sensitiveReady',wait_access.private_read and c->'sensitive'->>'accepted'='true'))
     from public.portal_waitlist_applications a cross join lateral portal_private.consent_state(p_project,a.id) c
     where a.project_id=p_project and a.submitted_at is not null and (p_id is null or a.id=p_id)),'{}');
 end if;
 if p_action='media' then
   if not coalesce(access_row.can_media,false) then raise exception '홍보 활용 확인 권한이 없습니다.' using errcode='42501'; end if;
   insert into public.portal_consent_audit(project_id,actor_id,action) values(p_project,actor,'media');
   return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',r.answers->>'name','status',c->'photo'->>'status','choices',c->'photo'->'choices') order by r.answers->>'name')
     from public.portal_registration_applications r join public.portal_waitlist_applications a on a.id=r.waitlist_id
     cross join lateral portal_private.consent_state(p_project,a.id) c
     where a.project_id=p_project and r.submitted_at is not null),'[]');
 end if;
 if p_action in ('versions','version_draft','approve') then
   if not admin then raise exception '관리자 승인 권한이 없습니다.' using errcode='42501'; end if;
   if p_action='versions' then
     insert into public.portal_consent_audit(project_id,actor_id,action) values(p_project,actor,'versions');
     return coalesce((select jsonb_agg(to_jsonb(v) order by effective_on desc,id) from public.portal_consent_versions v where v.project_id=p_project),'[]');
   end if;
   if p_action='approve' then
     update public.portal_consent_versions set approved_by=actor,approved_at=clock_timestamp()
     where project_id=p_project and id=p_id and approved_at is null returning * into doc;
     if not found then raise exception '승인할 초안을 확인해 주세요.'; end if;
   else
     request_kind:=p_data->>'kind';cert:=p_data->'content';
     if coalesce(request_kind,'') not in ('privacy','sensitive','photo','external') or
        coalesce(length(trim(p_data->>'version')),0) not between 1 and 40 or
        coalesce(length(trim(p_data->>'reason')),0) not between 1 and 500 or
        coalesce(p_data->>'effectiveOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
        jsonb_typeof(cert) is distinct from 'object' or
        exists(select 1 from unnest(array['title','purpose','items','retention','refusal','fullText','plain','basis','rights','contact']) k
          where jsonb_typeof(cert->k) is distinct from 'string' or coalesce(length(trim(cert->>k)),0) not between 1 and 15000)
     then raise exception '문구와 적용 기준을 확인해 주세요.'; end if;
     if request_kind='sensitive' and (nullif(trim(cert->>'access'),'') is null or
       jsonb_typeof(cert->'scopes') is distinct from 'object' or (select count(*) from jsonb_object_keys(cert->'scopes'))=0 or
       exists(select 1 from jsonb_each(cert->'scopes') e where e.key not in ('disability','onset','health','medication','allergy','emergency','daily','communication','learning','emotional','emotionalDeep','mobility','counseling','assessment')
         or jsonb_typeof(e.value)<>'string' or coalesce(length(trim(e.value#>>'{}')),0) not between 1 and 500))
       then raise exception '민감정보 범위와 열람 담당자를 확인해 주세요.'; end if;
     if request_kind='photo' and exists(select 1 from unnest(array['disclosure','withdrawal','recovery']) k where nullif(trim(cert->>k),'') is null)
       then raise exception '공개 범위, 철회 및 회수 안내를 확인해 주세요.'; end if;
     if request_kind='external' and (p_id is null or nullif(trim(cert->>'recipient'),'') is null or nullif(trim(cert->>'timing'),'') is null or
       not exists(select 1 from public.portal_waitlist_applications a where a.id=p_id and a.project_id=p_project and a.submitted_at is not null))
       then raise exception '제공받는 기관, 제공 시기 및 대상 신청을 확인해 주세요.'; end if;
     insert into public.portal_consent_versions(project_id,waitlist_id,kind,version,effective_on,content,change_reason,reconfirm,created_by)
       values(p_project,case when request_kind='external' then p_id end,request_kind,trim(p_data->>'version'),
       (p_data->>'effectiveOn')::date,cert,trim(p_data->>'reason'),coalesce(p_data->>'reconfirm'='yes',false),actor) returning * into doc;
   end if;
   insert into public.portal_consent_audit(project_id,waitlist_id,actor_id,action) values(p_project,doc.waitlist_id,actor,p_action);
   return to_jsonb(doc);
 end if;

 if not coalesce(access_row.can_manage,false) then raise exception '동의서 관리 권한이 없습니다.' using errcode='42501'; end if;
 if p_action='list' then
   insert into public.portal_consent_audit(project_id,actor_id,action) values(p_project,actor,'list');
   return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',r.answers->>'name',
       'state',case when access_row.private_read then c else c-'sensitive' end,
       'firstAt',h.first_at,'lastAt',h.last_at,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email)) order by r.started_at desc)
     from public.portal_registration_applications r join public.portal_waitlist_applications a on a.id=r.waitlist_id
     cross join lateral portal_private.consent_state(p_project,a.id) c
     left join lateral (select min(cr.created_at) first_at,max(cr.created_at) last_at,(array_agg(cr.staff_id order by cr.id desc))[1] staff
       from public.portal_consent_records cr where cr.waitlist_id=a.id and (access_row.private_read or cr.kind<>'sensitive')) h on true
     left join auth.users u on u.id=h.staff
     where a.project_id=p_project and r.submitted_at is not null),'[]');
 end if;
 select * into application from public.portal_waitlist_applications where id=p_id and project_id=p_project and submitted_at is not null for update;
 if not found then raise exception '신청을 찾을 수 없습니다.'; end if;
 select * into form from public.portal_registration_applications where waitlist_id=p_id and submitted_at is not null;
 if not found then raise exception '제출된 등록원서를 확인해 주세요.'; end if;
 current_state:=portal_private.consent_state(p_project,p_id);
 if p_action in ('open','print') then
   if p_action='print' and not (access_row.can_print and access_row.can_signatures) then raise exception '출력 권한이 없습니다.' using errcode='42501'; end if;
   select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'action',r.action,'previousId',r.previous_id,
     'previousChoices',prev.choices,'choices',r.choices,'snapshot',r.snapshot,'name',r.learner_name,'signer',r.signer,
     'signature',case when access_row.can_signatures then r.signature end,'reason',r.reason,'at',r.created_at,'effectiveAt',r.effective_at,
     'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email)) order by r.id desc),'[]') into history
     from public.portal_consent_records r left join public.portal_consent_records prev on prev.id=r.previous_id
     left join auth.users u on u.id=r.staff_id where r.waitlist_id=p_id and (access_row.private_read or r.kind<>'sensitive')
       and (p_action='open' or (p_data->>'recordId' is null or r.id::text=p_data->>'recordId'));
   insert into public.portal_consent_audit(project_id,waitlist_id,actor_id,action) values(p_project,p_id,actor,p_action);
   return jsonb_build_object('name',form.answers->>'name','canPrint',access_row.can_print and access_row.can_signatures,
     'canSign',access_row.can_signatures,'legacy',jsonb_build_object('privacy',application.answers->>'privacy',
       'sensitive',case when access_row.private_read then application.answers->>'sensitive' end,'version',application.policy->>'version','date',application.submitted_at),
     'state',case when access_row.private_read then current_state else current_state-'sensitive' end,'history',history,
     'versions',coalesce((select jsonb_agg(to_jsonb(v)) from portal_private.consent_current(p_project,p_id) v where access_row.private_read or v.kind<>'sensitive'),'[]'),
     'draft',(select case when access_row.private_read then d.data else jsonb_build_object('items',(d.data->'items')-'sensitive') end from public.portal_consent_drafts d where d.waitlist_id=p_id and d.staff_id=actor));
 end if;
 if not access_row.can_signatures then raise exception '서명 처리 권한이 없습니다.' using errcode='42501'; end if;
 if jsonb_typeof(p_data->'items') is distinct from 'object' or p_data->'items'='{}' then raise exception '동의 항목을 확인해 주세요.'; end if;
 if p_action='submit' then
   cert:=p_data->'signer';
   if jsonb_typeof(cert) is distinct from 'object' or coalesce(length(trim(cert->>'name')),0) not between 1 and 160
   or coalesce(cert->>'role','') not in ('학습자 본인','법적 대리인','기타 정당한 대리 권한 보유자')
   or (cert->>'role'<>'학습자 본인' and (nullif(trim(cert->>'relation'),'') is null or cert->>'verified' is distinct from 'yes'))
   or coalesce(p_data->>'signature','') !~ '^M[0-9]+ [0-9]+( [ML][0-9]+ [0-9]+)* L[0-9]+ [0-9]+( [ML][0-9]+ [0-9]+)*$'
   or length(p_data->>'signature')>16000 or length(coalesce(p_data->>'reason',''))>500 then raise exception '서명자와 서명을 확인해 주세요.'; end if;
   cert:=jsonb_build_object('name',trim(cert->>'name'),'role',cert->>'role','relation',case when cert->>'role'='학습자 본인' then '본인' else cert->>'relation' end,
       'helper',left(cert->>'helper',160),'verified',cert->>'verified');
 end if;
 for request_kind,item in select key,value from jsonb_each(p_data->'items') loop
   if request_kind='sensitive' and not access_row.private_read then raise exception '민감정보 권한이 없습니다.' using errcode='42501'; end if;
   previous:=(current_state->request_kind->>'latestId')::bigint;
   if (item->>'previousId')::bigint is distinct from previous then raise exception '동의 상태가 변경되었습니다. 다시 열어 주세요.'; end if;
   chosen_action:=item->>'action';
   action_kind:=case when chosen_action='withdraw' then 'withdraw' when previous is not null then 'change' else 'submit' end;
   if action_kind='withdraw' then
     if previous is null or current_state->request_kind->>'status'='철회' then raise exception '철회할 동의 기록이 없습니다.'; end if;
     select v.* into doc from public.portal_consent_versions v join public.portal_consent_records r on r.version_id=v.id where r.id=previous;
   else
     select * into doc from portal_private.consent_current(p_project,p_id) where kind=request_kind;
   end if;
   if not found or doc.id::text is distinct from item->>'versionId' then raise exception '동의서 승인 또는 버전 변경 여부를 확인해 주세요.'; end if;
   selected_items:=case when action_kind='withdraw' then '{}'::jsonb else item->'choices' end;
   expected:=case request_kind when 'photo' then array['internal','exhibition','newsletter','blog','sns','video']
      when 'sensitive' then array(select jsonb_object_keys(doc.content->'scopes')) else array['consent'] end;
   if jsonb_typeof(selected_items) is distinct from 'object' or
      exists(select 1 from jsonb_each_text(selected_items) c where not (c.key=any(expected)) or c.value not in ('yes','no') or c.value is null)
      or (p_action='submit' and action_kind<>'withdraw' and not (selected_items ?& expected)) then
      raise exception '항목별 동의 또는 비동의를 확인해 주세요.';
   end if;
   if p_action='submit' then
     insert into public.portal_consent_records(waitlist_id,version_id,kind,action,previous_id,choices,snapshot,learner_name,signer,signature,reason,staff_id)
       values(p_id,doc.id,request_kind,action_kind,previous,selected_items,to_jsonb(doc),form.answers->>'name',cert,p_data->>'signature',coalesce(p_data->>'reason',''),actor);
   end if;
 end loop;
 if p_action='draft' then
   insert into public.portal_consent_drafts(waitlist_id,staff_id,data) values(p_id,actor,jsonb_build_object('items',p_data->'items'))
   on conflict(waitlist_id,staff_id) do update set data=excluded.data;
 else
   delete from public.portal_consent_drafts d where d.waitlist_id=p_id and d.staff_id=actor;
 end if;
 insert into public.portal_consent_audit(project_id,waitlist_id,actor_id,action) values(p_project,p_id,actor,p_action);
 return jsonb_build_object('saved',true);
end;
$$;
revoke all on function portal_private.consent_current(uuid,uuid),portal_private.consent_state(uuid,uuid),portal_private.registration_disability_allowed(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.portal_consent_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_consent_manage(uuid,text,uuid,jsonb) to authenticated;
