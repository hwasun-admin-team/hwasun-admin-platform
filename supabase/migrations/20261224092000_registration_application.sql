create table public.portal_registration_applications (
 waitlist_id uuid primary key references public.portal_waitlist_applications(id),
 staff_id uuid not null references auth.users(id),
 started_at timestamptz not null default now(),
 submitted_at timestamptz,
 revision integer not null default 0,
 status text not null default '작성 중',
 answers jsonb not null default '{}',
 documents jsonb not null default '{}'
);
create table public.portal_registration_policy (
 project_id uuid primary key references public.portal_projects(id),
 third_party_notice text not null default '',
 required_documents text[] not null default '{}'
);
alter table public.portal_registration_applications enable row level security;
alter table public.portal_registration_policy enable row level security;
revoke all on public.portal_registration_applications,public.portal_registration_policy from public,anon,authenticated;

create function public.portal_registration_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 staff uuid:=auth.uid();
 permission public.portal_waitlist_staff;
 waiting public.portal_waitlist_applications;
 sensitive_allowed boolean;
 reg public.portal_registration_applications;
 policy_row public.portal_registration_policy;
 form_answers jsonb;
 docs jsonb;
 item jsonb;
 decision text;
 prior text;
 actor_name text;
begin
 if not coalesce(portal_private.access_verified(staff),false) or not
 (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false)) then
   raise exception '등록원서 접근 권한이 없습니다.' using errcode='42501';
 end if;
 select * into permission from public.portal_waitlist_staff where project_id=p_project and user_id=staff;
 if not found then raise exception '등록원서 접근 권한이 없습니다.' using errcode='42501'; end if;
 if coalesce(p_action,'') not in ('list','open','start','save','submit','documents','print','status') then raise exception '지원하지 않는 요청입니다.'; end if;
 if p_action not in ('list','open','print') and not permission.can_edit then raise exception '수정 권한이 없습니다.' using errcode='42501'; end if;
 if p_action<>'list' and not permission.private_read then raise exception '개인정보 열람 권한이 없습니다.' using errcode='42501'; end if;
 if p_action='print' and not permission.can_print then raise exception '출력 권한이 없습니다.' using errcode='42501'; end if;
 if p_action='list' then
   return jsonb_build_object('canEdit',permission.can_edit and permission.private_read,'canRead',permission.private_read,'canPrint',permission.can_print and permission.private_read,
   'programs',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'data',p.data-array['notes','instructorName']))
     from public.portal_operations_records p where p.project_id=p_project and p.entity='program'),'[]'),
   'rows',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',coalesce(r.answers->>'name',v.answers->>'name'),
     'programs',coalesce(r.answers->>'programs',v.answers->>'programs'),'startedAt',r.started_at,
     'staff',coalesce(nullif(u.raw_user_meta_data->>'display_name',''),u.email),'submittedAt',r.submitted_at,
     'status',coalesce(r.status,'작성 예정'),'counselingStatus',coalesce((
       select coalesce(f.status,case when c.revision>0 then '임시저장' else '상담 진행 중' end)
       from public.portal_initial_counseling c left join public.portal_counseling_outcomes f on f.counseling_id=c.id
       where c.waitlist_id=a.id order by c.created_at desc,c.id desc limit 1),'미진행'),'documents',case when r.documents is null or r.documents='{}' then '미확인' else '확인 기록 있음' end,'hasForm',r.waitlist_id is not null)
     order by coalesce(r.started_at,a.submitted_at) desc)
     from public.portal_waitlist_applications a
     left join public.portal_registration_applications r on r.waitlist_id=a.id
     left join auth.users u on u.id=r.staff_id
     cross join lateral (select a.answers||coalesce((select jsonb_object_agg(k,value order by e.id)
       from public.portal_waitlist_events e cross join lateral jsonb_each(e.data) as f(k,value)
       where e.application_id=a.id and e.kind='edit'),'{}') answers) v
     where a.project_id=p_project and a.submitted_at is not null and (r.waitlist_id is not null or
       (select e.data->>'status' from public.portal_waitlist_events e where e.application_id=a.id and e.kind in ('status','registration') order by e.id desc limit 1)='등록원서 작성 예정')),'[]'));
 end if;
 select * into waiting from public.portal_waitlist_applications where project_id=p_project and id=p_id and submitted_at is not null for update;
 if not found then raise exception '대기 신청을 찾을 수 없습니다.'; end if;
 sensitive_allowed:=portal_private.registration_disability_allowed(p_project,p_id,waiting.answers);
 select * into policy_row from public.portal_registration_policy where project_id=p_project;
 select * into reg from public.portal_registration_applications where waitlist_id=p_id;
 select data->>'status' into prior from public.portal_waitlist_events where application_id=p_id and kind in ('status','registration') order by id desc limit 1;
 if p_action='start' and reg.waitlist_id is null then
   if prior in ('정식 등록 완료','대기 취소') then raise exception '현재 상태에서 작성할 수 없습니다.'; end if;
   select jsonb_object_agg(k,value) into form_answers from jsonb_each(waiting.answers||coalesce((
     select jsonb_object_agg(k,value order by e.id) from public.portal_waitlist_events e cross join lateral jsonb_each(e.data) as f(k,value)
     where e.application_id=p_id and e.kind='edit'),'{}')) as fields(k,value)
   where k in ('name','birth','city','town','phone','target','contact','writer','disability','severity','service','programs','favorite','slots','frequency','start');
   if not sensitive_allowed then form_answers:=form_answers-array['disability','severity']; end if;
   insert into public.portal_registration_applications(waitlist_id,staff_id,answers) values(p_id,staff,coalesce(form_answers,'{}')) returning * into reg;
   insert into public.portal_waitlist_events(application_id,actor,kind,data) values(p_id,staff,'status',
     jsonb_build_object('status','등록 진행 중','previous',coalesce(prior,'대기 중'),'reason','등록원서 작성 시작'));
 end if;
 if reg.waitlist_id is null then raise exception '등록원서가 아직 작성되지 않았습니다.'; end if;
 if p_action in ('save','submit','documents','status') then
   if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>80000 or
      p_data->>'revision' is distinct from reg.revision::text then raise exception '기록이 변경되었습니다. 원서를 다시 열어 주세요.'; end if;
   decision:=reg.status;
   form_answers:=reg.answers;
   docs:=reg.documents;
   if p_action in ('save','submit') then
     if reg.status='신청 취소' then raise exception '취소된 원서입니다.'; end if;
     if p_action='save' and reg.submitted_at is not null then raise exception '제출된 원서는 검토 후 다시 제출해 주세요.'; end if;
     form_answers:=p_data->'answers';
     if jsonb_typeof(form_answers) is distinct from 'object' or exists(select 1 from jsonb_each(form_answers) x where
       x.key not in ('name','birth','birthDate','city','town','address','addressDetail','gender','phone','target','contact','writer','disability','severity','service','programs','favorite','slots','frequency','start','education','school','graduation','experience','institution','using','activity','emergency','noEmergency','alternative','supporters','rules','signature','signer','signerRole','helper','legalCheck','thirdPartyConfirmed','step')
       or (x.key not in ('emergency','supporters') and (jsonb_typeof(x.value)<>'string' or length(x.value#>>'{}')>case when x.key='signature' then 16000 else 2000 end))) then
       raise exception '등록원서 입력값을 확인해 주세요.';
     end if;
     if not sensitive_allowed then form_answers:=form_answers-array['disability','severity']; end if;
     if form_answers->>'target'='본인' then form_answers:=form_answers-'contact'; end if;
     if form_answers->>'education'='학교에 다닌 경험 없음' then form_answers:=form_answers-array['school','graduation']; end if;
     if coalesce(form_answers->>'service','') not in ('이용 중','이용하고 있어요.') then form_answers:=form_answers-'supporters'; end if;
     if form_answers->>'noEmergency'='yes' then form_answers:=form_answers-'emergency'; end if;
     if jsonb_typeof(coalesce(form_answers->'emergency','[]'))<>'array' or jsonb_typeof(coalesce(form_answers->'supporters','[]'))<>'array' then raise exception '연락망 입력값을 확인해 주세요.'; end if;
     if jsonb_array_length(coalesce(form_answers->'emergency','[]'))>3 then raise exception '비상연락인은 세 명까지 추가할 수 있습니다.'; end if;
     if jsonb_array_length(coalesce(form_answers->'emergency','[]'))+jsonb_array_length(coalesce(form_answers->'supporters','[]'))>0 and
       (nullif(trim(policy_row.third_party_notice),'') is null or form_answers->>'thirdPartyConfirmed' is distinct from 'yes') then
       raise exception '연락인 정보 처리 안내를 확인해 주세요.';
     end if;
     for item in select value from jsonb_array_elements(coalesce(form_answers->'emergency','[]')||coalesce(form_answers->'supporters','[]')) loop
       if jsonb_typeof(item)<>'object' or exists(select 1 from jsonb_each(item) x where x.key not in ('name','relationship','phone','live','agency','days','times','accompany','needs') or jsonb_typeof(x.value)<>'string' or length(x.value#>>'{}')>500)
         or (nullif(item->>'phone','') is not null and item->>'phone' !~ '^[0-9 +()-]{8,20}$') then raise exception '연락인 정보를 확인해 주세요.'; end if;
     end loop;
     if exists(select 1 from unnest(string_to_array(concat_ws('|',nullif(form_answers->>'programs',''),nullif(form_answers->>'favorite','')),'|')) as item(course_id)
       where not exists(select 1 from public.portal_operations_records r where r.project_id=p_project and r.entity='program' and r.id::text=item.course_id)) then raise exception '선택한 과목을 확인해 주세요.'; end if;
     if nullif(form_answers->>'birthDate','') is not null and ((form_answers->>'birthDate')::date>current_date or (form_answers->>'birthDate')::date<date '1900-01-01') then raise exception '생년월일을 확인해 주세요.'; end if;
     if p_action='submit' then
       if nullif(trim(form_answers->>'name'),'') is null or nullif(trim(form_answers->>'birthDate'),'') is null or form_answers->>'rules' is distinct from 'yes'
       or coalesce(form_answers->>'signature','') !~ '^M[0-9]+ [0-9]+( [ML][0-9]+ [0-9]+)* L[0-9]+ [0-9]+( [ML][0-9]+ [0-9]+)*$'
       or nullif(trim(form_answers->>'signer'),'') is null or coalesce(form_answers->>'signerRole','') not in ('본인','법적 대리인')
       or (form_answers->>'signerRole'='법적 대리인' and form_answers->>'legalCheck' is distinct from 'yes') then raise exception '필수 인적사항, 이용규칙 및 서명을 확인해 주세요.'; end if;
       decision:='동의서 작성 예정';
       if exists(select 1 from unnest(policy_row.required_documents) required
         where coalesce(docs->required->>'state','') not in ('확인','제출')) then decision:='서류 보완 필요'; end if;
       insert into public.portal_waitlist_events(application_id,actor,kind,data) values(p_id,staff,'status',
        jsonb_build_object('status','등록원서 작성 완료','previous',coalesce(prior,'등록 진행 중'),'reason','등록원서 제출'));
     end if;
   elsif p_action='documents' then
     docs:=p_data->'documents';
     if jsonb_typeof(docs) is distinct from 'object' or exists(select 1 from jsonb_each(docs) d where
       d.key not in ('disability','residence','fee','other') or jsonb_typeof(d.value)<>'object'
       or not coalesce((d.value->>'state')=any(case when d.key in ('residence','fee')
          then array['제출','미제출','해당 없음'] else array['확인','미확인','해당 없음'] end),false)
       or length(coalesce(d.value->>'note',''))>500) then raise exception '증빙서류 확인 내용을 확인해 주세요.'; end if;
     if reg.submitted_at is not null and reg.status in ('서류 보완 필요','동의서 작성 예정') then
       decision:=case when exists(select 1 from unnest(policy_row.required_documents) required
         where coalesce(docs->required->>'state','') not in ('확인','제출')) then '서류 보완 필요' else '동의서 작성 예정' end;
     end if;
     select coalesce(nullif(raw_user_meta_data->>'display_name',''),email,staff::text) into actor_name from auth.users where id=staff;
     docs:=coalesce((select jsonb_object_agg(k,
       case when reg.documents->k->>'state' is not distinct from v->>'state' and
                 reg.documents->k->>'note' is not distinct from v->>'note'
         then reg.documents->k
         else jsonb_build_object('state',v->>'state','note',v->>'note','checkedAt',clock_timestamp(),'staff',staff,'staffName',actor_name)
       end) from jsonb_each(docs) entry(k,v)),'{}');
   else
     decision:=p_data->>'status';
     if coalesce(decision,'') not in ('등록 보류','신청 취소') or nullif(trim(p_data->>'reason'),'') is null then raise exception '상태와 변경 사유를 확인해 주세요.'; end if;
   end if;
   if not sensitive_allowed then
     form_answers:=form_answers||coalesce((select jsonb_object_agg(key,value) from jsonb_each(reg.answers) where key in ('disability','severity')),'{}');
   end if;
   update public.portal_registration_applications set answers=form_answers,
     documents=docs,status=decision,revision=revision+1,
     submitted_at=case when p_action='submit' then clock_timestamp() else submitted_at end
   where waitlist_id=p_id returning * into reg;
 end if;
 insert into public.portal_waitlist_events(application_id,actor,kind,data) values(p_id,staff,'registration_'||p_action,
   jsonb_build_object('revision',reg.revision,'status',reg.status,'reason',p_data->>'reason'));
 select coalesce(nullif(raw_user_meta_data->>'display_name',''),email) into actor_name from auth.users where id=reg.staff_id;
 return to_jsonb(reg)||jsonb_build_object('answers',case when sensitive_allowed then reg.answers else reg.answers-array['disability','severity'] end,'staffName',actor_name,'sensitiveAllowed',sensitive_allowed,
   'thirdPartyNotice',policy_row.third_party_notice);
end;
$$;
revoke all on function public.portal_registration_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_registration_manage(uuid,text,uuid,jsonb) to authenticated;
