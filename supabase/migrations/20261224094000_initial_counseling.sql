create table public.portal_counseling_staff (
 project_id uuid not null references public.portal_projects(id),
 user_id uuid not null references auth.users(id),
 can_edit boolean not null default false,
 primary key(project_id,user_id)
);
create table public.portal_initial_counseling (
 id uuid primary key default gen_random_uuid(),
 waitlist_id uuid not null references public.portal_waitlist_applications(id),
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(),
 revision integer not null default 0,
 sections jsonb not null default '{}'
);
create index initial_counseling_waitlist on public.portal_initial_counseling(waitlist_id,created_at desc);
create table public.portal_initial_counseling_audit (
 id bigint generated always as identity primary key,
 project_id uuid not null references public.portal_projects(id),
 counseling_id uuid references public.portal_initial_counseling(id),
 actor uuid not null references auth.users(id),
 action text not null,
 data jsonb not null default '{}',
 at timestamptz not null default clock_timestamp()
);
alter table public.portal_counseling_staff enable row level security;
alter table public.portal_initial_counseling enable row level security;
alter table public.portal_initial_counseling_audit enable row level security;
revoke all on public.portal_counseling_staff,public.portal_initial_counseling,public.portal_initial_counseling_audit from public,anon,authenticated;

create function public.portal_initial_counseling_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid();
 permission public.portal_counseling_staff;
 session_row public.portal_initial_counseling;
 waiting public.portal_waitlist_applications;
 registration public.portal_registration_applications;
 consent_result jsonb;
 allowed text[];
 part text;
 changes jsonb:='{}';
 patch jsonb;
 result jsonb;
 field_name text;
begin
 if not coalesce(portal_private.access_verified(actor_id),false) or not
 (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false)) then
   raise exception '초기상담 접근 권한이 없습니다.' using errcode='42501';
 end if;
 select * into permission from public.portal_counseling_staff where project_id=p_project and user_id=actor_id;
 if not found then raise exception '초기상담 접근 권한이 없습니다.' using errcode='42501'; end if;
 if coalesce(p_action,'') not in ('list','open','start','save') then raise exception '지원하지 않는 요청입니다.'; end if;
 if p_action in ('start','save') and not permission.can_edit then raise exception '초기상담 수정 권한이 없습니다.' using errcode='42501'; end if;
 if p_action='list' then
   insert into public.portal_initial_counseling_audit(project_id,actor,action) values(p_project,actor_id,p_action);
   return jsonb_build_object('canEdit',permission.can_edit,'rows',coalesce((
     select jsonb_agg(jsonb_build_object('id',c.id,'waitlistId',w.id,'name',r.answers->>'name','programs',r.answers->>'programs',
       'type',c.sections->'basic'->>'type','date',c.sections->'basic'->>'date','staff',coalesce(u.raw_user_meta_data->>'display_name',u.email,c.created_by::text),
       'status',coalesce(f.status,case when c.revision>0 then '임시저장' when c.id is not null then '상담 진행 중' else '상담 예정' end),
       'followup',f.sections->'result'->>'agreements','nextDate',f.sections->'result'->>'nextDate')
       order by c.created_at desc nulls last,w.submitted_at desc)
     from public.portal_registration_applications r join public.portal_waitlist_applications w on w.id=r.waitlist_id
     left join public.portal_initial_counseling c on c.waitlist_id=w.id
     left join public.portal_counseling_outcomes f on f.counseling_id=c.id
     left join auth.users u on u.id=c.created_by
     where w.project_id=p_project and r.submitted_at is not null and r.status<>'신청 취소'),'[]'),
     'programs',coalesce((select jsonb_object_agg(o.id::text,o.data->>'title') from public.portal_operations_records o
        where o.project_id=p_project and o.entity='program'),'{}'));
 end if;
 if p_action='start' then
   select * into waiting from public.portal_waitlist_applications where project_id=p_project and id=p_id and submitted_at is not null for update;
 else
   select c.* into session_row from public.portal_initial_counseling c join public.portal_waitlist_applications w on w.id=c.waitlist_id
     where c.id=p_id and w.project_id=p_project for update of c;
   select * into waiting from public.portal_waitlist_applications where id=session_row.waitlist_id and project_id=p_project;
 end if;
 if waiting.id is null then raise exception '연결된 신청을 찾을 수 없습니다.'; end if;
 select * into registration from public.portal_registration_applications where waitlist_id=waiting.id and submitted_at is not null and status<>'신청 취소';
 if not found then raise exception '제출된 등록원서를 확인해 주세요.'; end if;
 consent_result:=portal_private.consent_state(p_project,waiting.id);
 if p_action in ('start','save') and consent_result->'privacy'->>'accepted' is distinct from 'true' then
    raise exception '등록 단계 개인정보 처리 동의를 확인해 주세요.';
 end if;
 if p_action='start' then
   insert into public.portal_initial_counseling(waitlist_id,created_by) values(waiting.id,actor_id) returning * into session_row;
 elsif p_action='save' then
   if jsonb_typeof(p_data->'sections') is distinct from 'object' or p_data->'sections'='{}'
       or octet_length(p_data::text)>50000 or p_data->>'revision' is distinct from session_row.revision::text then
     raise exception '입력값 또는 변경된 기록을 확인해 주세요.';
   end if;
   for part,patch in select key,value from jsonb_each(p_data->'sections') loop
     allowed:=case part
       when 'basic' then array['date','start','end','place','type','method','participants','source','will','support']
       when 'motivation' then array['reasons','otherReason','learn','programs','time','enjoyed','difficult','memorable','stopped','currentAgency','worries','otherWorry']
       when 'strengths' then array['interests','otherInterest','goodAt','praise','independent','challenge']
       when 'professional' then array['learner','family','supporter','observation','strengths','interests','success','motivation','resources']
       else null end;
     if allowed is null or jsonb_typeof(patch) is distinct from 'object' or exists(
       select 1 from jsonb_each(patch) x where not (x.key=any(allowed)) or jsonb_typeof(x.value)<>'string' or length(x.value#>>'{}')>2000)
       then raise exception '저장할 상담 영역을 확인해 주세요.'; end if;
     if part='basic' then
       if nullif(patch->>'date','') is not null then perform (patch->>'date')::date; end if;
       foreach field_name in array array['start','end'] loop
          if nullif(patch->>field_name,'') is not null then perform (patch->>field_name)::time; end if;
       end loop;
       if nullif(patch->>'start','')::time>nullif(patch->>'end','')::time then raise exception '시작과 종료 시간을 확인해 주세요.'; end if;
     end if;
     if part='motivation' and exists(select 1 from unnest(string_to_array(nullif(patch->>'programs',''),'|')) selected(program)
       where not exists(select 1 from public.portal_operations_records o where o.project_id=p_project and o.entity='program' and o.id::text=selected.program))
       then raise exception '교육프로그램을 확인해 주세요.'; end if;
     changes:=changes||jsonb_build_object(part,patch);
   end loop;
   insert into public.portal_initial_counseling_audit(project_id,counseling_id,actor,action,data)
     values(p_project,session_row.id,actor_id,'save',jsonb_build_object('revision',session_row.revision+1,
        'before',(select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(session_row.sections) where changes ? key),'after',changes));
   update public.portal_initial_counseling set sections=sections||changes,revision=revision+1 where id=session_row.id returning * into session_row;
 else
   null;
 end if;
 if p_action<>'save' then
   insert into public.portal_initial_counseling_audit(project_id,counseling_id,actor,action) values(p_project,session_row.id,actor_id,p_action);
 end if;
 select jsonb_object_agg(x.key,x.value) into result from jsonb_each(registration.answers) x where x.key in
 ('name','birthDate','programs','slots','service','experience','institution','using','activity') or
 (x.key in ('disability','severity') and portal_private.registration_disability_allowed(p_project,waiting.id,waiting.answers));
 return jsonb_build_object('id',session_row.id,'waitlistId',waiting.id,'revision',session_row.revision,'sections',session_row.sections,
   'registration',coalesce(result,'{}'),'registrationDate',registration.started_at,'consent',jsonb_build_object('privacy',consent_result->'privacy'->>'status','sensitive',consent_result->'sensitive'->>'status'),
   'canEdit',permission.can_edit and consent_result->'privacy'->>'accepted'='true',
   'staff',(select coalesce(u.raw_user_meta_data->>'display_name',u.email,session_row.created_by::text) from auth.users u where u.id=session_row.created_by),
   'history',coalesce((select jsonb_agg(jsonb_build_object('at',a.at,'actor',coalesce(u.raw_user_meta_data->>'display_name',u.email,a.actor::text),'data',a.data) order by a.id desc)
     from public.portal_initial_counseling_audit a left join auth.users u on u.id=a.actor where a.counseling_id=session_row.id and a.action='save'),'[]'));
end;
$$;
revoke all on function public.portal_initial_counseling_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_initial_counseling_manage(uuid,text,uuid,jsonb) to authenticated;
