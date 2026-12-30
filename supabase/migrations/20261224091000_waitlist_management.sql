create table public.portal_waitlist_staff (
 project_id uuid not null references public.portal_projects(id),
 user_id uuid not null references auth.users(id),
 private_read boolean not null default false,
 can_edit boolean not null default false,
 can_print boolean not null default false,
 primary key(project_id,user_id)
);
create table public.portal_waitlist_events (
 id bigint generated always as identity primary key,
 application_id uuid not null references public.portal_waitlist_applications(id),
 actor uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 kind text not null,
 data jsonb not null
);
create index waitlist_event_application on public.portal_waitlist_events(application_id,kind,id desc);
alter table public.portal_waitlist_staff enable row level security;
alter table public.portal_waitlist_events enable row level security;
revoke all on public.portal_waitlist_staff,public.portal_waitlist_events from public,anon,authenticated;

create function public.portal_waitlist_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 staff_actor uuid:=auth.uid();
 grant_row public.portal_waitlist_staff;
 app_row public.portal_waitlist_applications;
 previous text;
 result jsonb;
begin
 if not coalesce(portal_private.access_verified(staff_actor),false) or not
   (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false)) then
   raise exception '접근 권한이 없습니다.' using errcode='42501';
 end if;
 select * into grant_row from public.portal_waitlist_staff where project_id=p_project and user_id=staff_actor;
 if not found then raise exception '대기자 관리 권한이 없습니다.' using errcode='42501'; end if;
 if p_action not in ('list','detail','edit','status','contact','registration','note','print') or p_action is null then raise exception '지원하지 않는 요청입니다.'; end if;
 if p_action not in ('list','detail','print') and not grant_row.can_edit then raise exception '수정 권한이 없습니다.' using errcode='42501'; end if;
 if p_action='print' and (not grant_row.can_print or (p_id is not null and not grant_row.private_read)) then raise exception '출력 권한이 없습니다.' using errcode='42501'; end if;
 if p_id is not null then
   select * into app_row from public.portal_waitlist_applications where project_id=p_project and id=p_id and submitted_at is not null for update;
   if not found then raise exception '신청을 찾을 수 없습니다.'; end if;
 elsif p_action not in ('list','print') then raise exception '신청을 선택해 주세요.'; end if;
 if p_action in ('edit','status','contact','registration','note') then
   if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>12000
      or exists(select 1 from jsonb_each(p_data) e where jsonb_typeof(e.value)<>'string') then raise exception '입력 내용을 확인해 주세요.'; end if;
   if p_action in ('status','registration') then
     select data->>'status' into previous from public.portal_waitlist_events
       where application_id=p_id and kind in ('status','registration') order by id desc limit 1;
     if p_action='registration' then
       if not exists(select 1 from public.portal_operations_records where project_id=p_project and entity='program' and id::text=p_data->>'program' and data->>'active'='true')
         or nullif(trim(p_data->>'date'),'') is null or nullif(trim(p_data->>'result'),'') is null then raise exception '과목, 등록 안내 결과, 작성 예정일을 확인해 주세요.'; end if;
       perform (p_data->>'date')::date;
       p_data:=p_data||jsonb_build_object('status','등록원서 작성 예정','reason',p_data->>'result');
     end if;
     if coalesce(p_data->>'status','') not in ('대기 중','등록 안내','등록원서 작성 예정','연락 불가','등록 보류','대기 취소')
       or nullif(trim(p_data->>'reason'),'') is null then raise exception '상태 및 변경 사유를 확인해 주세요.'; end if;
     p_data:=p_data||jsonb_build_object('previous',coalesce(previous,'대기 중'));
   elsif p_action='edit' then
     if p_data='{}'::jsonb or exists(select 1 from jsonb_object_keys(p_data) k where k not in ('name','birth','city','town','phone','target','contact','method','writer','service','visit','programs','favorite','slots','frequency','start','otherProgram','undecided','source','sourceDetail','disability','severity','counselor','consultationDate')) then
       raise exception '수정 가능한 항목을 확인해 주세요.';
     end if;
     if (p_data ?| array['phone','contact','disability','severity','birth','city','town']) and not grant_row.private_read then raise exception '개인정보 수정 권한이 없습니다.' using errcode='42501'; end if;
     if (p_data ? 'name' and length(trim(p_data->>'name')) not between 1 and 160)
        or (p_data ? 'target' and p_data->>'target' not in ('본인','가족','활동지원사','기타'))
        or (p_data ? 'writer' and p_data->>'writer' not in ('본인','가족','활동지원사','직원','기타'))
        or (p_data ? 'method' and p_data->>'method' not in ('','전화','문자'))
        or (nullif(p_data->>'phone','') is not null and p_data->>'phone' !~ '^[0-9 +()-]{8,20}$')
        or (nullif(p_data->>'contact','') is not null and p_data->>'contact' !~ '^[0-9 +()-]{8,20}$')
        or (nullif(p_data->>'birth','') is not null and p_data->>'birth' !~ '^[0-9]{4}$') then
       raise exception '수정한 기본정보를 확인해 주세요.';
     end if;
     if nullif(p_data->>'consultationDate','') is not null then
       if p_data->>'consultationDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
         raise exception '상담날짜를 확인해 주세요.';
       end if;
       perform (p_data->>'consultationDate')::date;
     end if;
     if exists(select 1 from unnest(string_to_array(concat_ws('|',nullif(p_data->>'programs',''),nullif(p_data->>'favorite','')),'|')) as item(program)
       where not exists(select 1 from public.portal_operations_records p where p.project_id=p_project and p.entity='program' and p.id::text=item.program)) then
       raise exception '수정한 과목을 확인해 주세요.';
     end if;
     if (p_data ?| array['disability','severity']) and app_row.answers->>'sensitive' is distinct from 'yes' then raise exception '민감정보 동의 상태를 확인해 주세요.'; end if;
   elsif p_action='contact' then
     if nullif(trim(p_data->>'at'),'') is null or nullif(trim(p_data->>'target'),'') is null
     or coalesce(p_data->>'method','') not in ('전화','문자','방문','기타')
     or coalesce(p_data->>'purpose','') not in ('대기자 정보 확인','수강 공석 안내','등록원서 작성 안내','상담 일정 안내','등록 의사 확인','기타')
     or coalesce(p_data->>'result','') not in ('등록 희망','등록 보류','연락 불가','재연락 요청','다른 과목 희망','등록 포기','기타') then raise exception '연락 기록의 필수 항목을 확인해 주세요.'; end if;
     p_data:=p_data||jsonb_build_object('at',(p_data->>'at')::timestamptz,'nextDate',nullif(p_data->>'nextDate','')::date);
   elsif nullif(trim(p_data->>'text'),'') is null then raise exception '참고사항을 입력해 주세요.';
   elsif nullif(p_data->>'replaces','') is not null and not exists(select 1 from public.portal_waitlist_events where application_id=p_id and kind='note' and id::text=p_data->>'replaces') then
     raise exception '수정할 참고사항을 찾을 수 없습니다.';
   end if;
   insert into public.portal_waitlist_events(application_id,actor,kind,data) values(p_id,staff_actor,p_action,p_data);
   return jsonb_build_object('saved',true);
 end if;
 if p_action='detail' or (p_action='print' and p_id is not null) then
   insert into public.portal_waitlist_events(application_id,actor,kind,data) values(p_id,staff_actor,p_action,'{}');
   select jsonb_build_object('original',
     case when grant_row.private_read then app_row.answers else app_row.answers - array['phone','contact','birth','city','town','disability','severity','signature'] end,
     'policyVersion',app_row.policy->>'version','submittedAt',app_row.submitted_at,'events',coalesce(jsonb_agg(
       jsonb_build_object('id',e.id,'kind',e.kind,'actor',e.actor,'staff',coalesce(nullif(u.raw_user_meta_data->>'display_name',''),u.email,e.actor::text),'at',e.created_at,
       'data',case when grant_row.private_read then e.data when e.kind='edit' then e.data - array['phone','contact','birth','city','town','disability','severity'] when e.kind in ('note','contact','registration','status') then e.data - array['text','content','followup','notes','reason','target'] else e.data end)
       order by e.id) filter(where e.id is not null),'[]')) into result
   from public.portal_waitlist_events e left join auth.users u on u.id=e.actor
   where e.application_id=p_id and e.kind in ('edit','status','registration','note','contact');
   return result;
 end if;
 insert into public.portal_waitlist_events(application_id,actor,kind,data)
 select id,staff_actor,p_action,'{}' from public.portal_waitlist_applications a
 where project_id=p_project and submitted_at is not null
 and (p_action='list' or exists(select 1 from jsonb_array_elements_text(coalesce(p_data->'ids','[]')) item where item.value=a.id::text));
 return jsonb_build_object('privateRead',grant_row.private_read,'canEdit',grant_row.can_edit,'canPrint',grant_row.can_print,
 'programs',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.data->>'title','capacity',p.data->'capacity','active',p.data->>'active'='true','enrolled',
    (select count(*) from public.portal_operations_records e where e.project_id=p_project and e.entity='enrollment' and e.data->>'programId'=p.id::text and e.data->>'status'='active')))
   from public.portal_operations_records p where p.project_id=p_project and p.entity='program'),'[]'),
 'rows',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'submittedAt',a.submitted_at,
 'status',coalesce(s.data->>'status','대기 중'),'owner',coalesce(nullif(u.raw_user_meta_data->>'display_name',''),u.email,s.actor::text),'lastContact',c.data->>'at',
 'answers',jsonb_build_object('name',v.answers->>'name','programs',v.answers->>'programs','slots',v.answers->>'slots','target',v.answers->>'target')
 || case when p_action='list' then jsonb_build_object('counselor',v.answers->>'counselor','consultationDate',v.answers->>'consultationDate') else '{}' end
 || case when grant_row.private_read and p_action='list' then jsonb_build_object('disability',v.answers->>'disability','severity',v.answers->>'severity',
 'contact',case when v.answers->>'target'='본인' then v.answers->>'phone' else v.answers->>'contact' end) else '{}' end)
 order by a.submitted_at,a.id)
 from public.portal_waitlist_applications a
 cross join lateral (select a.answers||coalesce((select jsonb_object_agg(k,value order by e.id)
   from public.portal_waitlist_events e cross join lateral jsonb_each(e.data) as fields(k,value) where application_id=a.id and kind='edit'),'{}') as answers) v
 left join lateral (select e.data,e.actor from public.portal_waitlist_events e where application_id=a.id and kind in ('status','registration') order by id desc limit 1) s on true
 left join auth.users u on u.id=s.actor
 left join lateral (select e.data from public.portal_waitlist_events e where application_id=a.id and kind='contact' order by (e.data->>'at')::timestamptz desc,id desc limit 1) c on true
 where a.project_id=p_project and a.submitted_at is not null
 and (p_action='list' or exists(select 1 from jsonb_array_elements_text(coalesce(p_data->'ids','[]')) item where item.value=a.id::text))),'[]'));
end;
$$;
revoke all on function public.portal_waitlist_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_waitlist_manage(uuid,text,uuid,jsonb) to authenticated;
