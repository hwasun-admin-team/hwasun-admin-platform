-- Keep the existing workflow RPC signatures and grants when adding formal registration.
-- Prior stage migrations can already be installed in connected environments.

create or replace function public.portal_waitlist_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}'::jsonb)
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
     if previous='정식 등록 완료' then raise exception '정식 등록이 완료된 신청의 상태는 학습자 통합카드에서 관리해 주세요.'; end if;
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

create or replace function public.portal_registration_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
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
 formal_registered boolean;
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
     'status',coalesce(r.status,'작성 예정'),'formalStatus',case when exists(select 1 from public.portal_learner_registrations f where f.waitlist_id=a.id and f.project_id=p_project) then '정식 등록 완료' end,'counselingStatus',coalesce((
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
 select exists(select 1 from public.portal_learner_registrations f where f.project_id=p_project and f.waitlist_id=p_id) into formal_registered;
 if formal_registered and p_action in ('save','submit','status') then raise exception '정식 등록 이후의 학습자 정보와 학적 상태는 통합카드에서 관리해 주세요.'; end if;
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
   'thirdPartyNotice',policy_row.third_party_notice)||case when formal_registered then '{"status":"정식 등록 완료"}'::jsonb else '{}'::jsonb end;
end;
$$;

create or replace function public.portal_counseling_outcome_manage(p_project uuid,p_id uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 staff uuid:=auth.uid();
 permission public.portal_counseling_staff;
 c public.portal_initial_counseling;
 w public.portal_waitlist_applications;
 r public.portal_registration_applications;
 f public.portal_counseling_outcomes;
 consent jsonb;
 section_name text;
 input jsonb;
 previous text;
 decision text;
 summary jsonb;
 learner uuid;
 extra jsonb;
 allowed text[];
 can_print boolean;
begin
 if not coalesce(portal_private.access_verified(staff),false) or not
 (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false)) then
   raise exception '상담 접근 권한이 없습니다.' using errcode='42501';
 end if;
 select * into permission from public.portal_counseling_staff where project_id=p_project and user_id=staff;
 if not found then raise exception '상담 접근 권한이 없습니다.' using errcode='42501'; end if;
 if coalesce(p_action,'') not in ('open','save','complete','more','review','approve_summary','withdraw_summary','print') then raise exception '지원하지 않는 요청입니다.'; end if;
 if p_action not in ('open','print') and not permission.can_edit then raise exception '상담 수정 권한이 없습니다.' using errcode='42501'; end if;
 select c0.* into c from public.portal_initial_counseling c0 join public.portal_waitlist_applications w0 on w0.id=c0.waitlist_id
 where c0.id=p_id and w0.project_id=p_project and w0.submitted_at is not null for update of c0;
 if not found then raise exception '상담을 찾을 수 없습니다.'; end if;
 select * into w from public.portal_waitlist_applications where id=c.waitlist_id and project_id=p_project for update;
 select * into r from public.portal_registration_applications where waitlist_id=w.id and submitted_at is not null and status<>'신청 취소';
 if not found then raise exception '유효한 등록원서를 확인해 주세요.'; end if;
 consent:=portal_private.consent_state(p_project,w.id);
 if consent->'privacy'->>'accepted' is distinct from 'true' then raise exception '등록 개인정보 처리 동의를 확인해 주세요.' using errcode='42501'; end if;
 select * into f from public.portal_counseling_outcomes where counseling_id=c.id;
 can_print:=exists(select 1 from public.portal_waitlist_staff access where access.project_id=p_project and access.user_id=staff and access.can_print);
 if p_action='print' and (not can_print or coalesce(p_data->>'type','') not in ('full','synthesis','goals','summary')) then raise exception '출력 권한 또는 유형을 확인해 주세요.' using errcode='42501'; end if;
 if p_action not in ('open','print') then
   if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>80000 or
     p_data->>'revision' is distinct from coalesce(f.revision,0)::text then raise exception '기록을 다시 열어 변경 사항을 확인해 주세요.'; end if;
   insert into public.portal_counseling_outcomes(counseling_id) values(c.id) on conflict do nothing;
   select * into f from public.portal_counseling_outcomes where counseling_id=c.id;
   decision:=f.status;
   if p_action='save' then
     section_name:=p_data->>'section';
     input:=p_data->'values';
     allowed:=case section_name
       when 'goals' then array['programs','learn','independent','change','lessHelp','goal','areas','otherArea','learner','family','proposed','agreed','support','recommended']
       when 'synthesis' then array['strengths','needs','current','support','emotional','barriers','network','health','environment','recommendation','agreed','methods','referral','additional','opinion']
       when 'summary' then array['strengths','interests','communication','methods','learning','mobility','safety','calm','facilities','goals']
       when 'result' then array['outcome','agreements','staff','support','request','nextDate','referral','opinion'] else null end;
     if allowed is null or jsonb_typeof(input) is distinct from 'object' or exists(select 1 from jsonb_each(input) e where
        not(e.key=any(allowed)) or jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>2000)
        then raise exception '입력 항목을 확인해 주세요.'; end if;
     if section_name='goals' and exists(select 1 from unnest(string_to_array(concat_ws('|',nullif(input->>'programs',''),nullif(input->>'recommended','')),'|')) pid
        where not exists(select 1 from public.portal_operations_records o where o.project_id=p_project and o.entity='program' and o.id::text=pid)) then
       raise exception '교육프로그램을 확인해 주세요.';
     end if;
     if section_name='result' then
       if nullif(input->>'nextDate','') is not null then perform (input->>'nextDate')::date; end if;
       if coalesce(input->>'outcome','') not in ('','정식 등록 진행','추가 상담 후 등록 결정','희망 교육프로그램 공석 대기','지원환경 조정 후 참여','교육프로그램 조정 필요','외부 전문기관 연계 검토','학습자 의사에 따른 등록 보류','학습자 의사에 따른 등록 취소') then raise exception '상담 결과를 확인해 주세요.'; end if;
     end if;
     insert into public.portal_initial_counseling_audit(project_id,counseling_id,actor,action,data)
       values(p_project,c.id,staff,'outcome_save',jsonb_build_object('section',section_name,'before',f.sections->section_name,'after',input));
     f.sections:=f.sections||jsonb_build_object(section_name,input);
     if f.status='담당자 검토 완료' and section_name<>'summary' then decision:='상담 완료'; end if;
     if section_name='summary' then f.approved_summary:=null;f.approved_at:=null;f.approved_by:=null;f.approved_learner:=null; end if;
   elsif p_action='complete' then
     if f.completed_at is not null and f.status in ('상담 완료','담당자 검토 완료') then raise exception '이미 완료된 상담입니다.'; end if;
     if nullif(f.sections->'result'->>'outcome','') is null then raise exception '상담 결과를 저장해 주세요.'; end if;
     f.completed_at:=clock_timestamp(); decision:='상담 완료';
     select e.data->>'status' into previous from public.portal_waitlist_events e where e.application_id=w.id and e.kind in ('status','registration') order by e.id desc limit 1;
     if coalesce(previous,'') not in ('정식 등록 완료','대기 취소','상담 완료','담당자 검토 완료') then
       insert into public.portal_waitlist_events(application_id,actor,kind,data) values(w.id,staff,'status',jsonb_build_object('previous',coalesce(previous,'대기 중'),'status','상담 완료','reason','초기상담 완료 · 최종 등록 별도 검토'));
     end if;
   elsif p_action='more' then
     if f.completed_at is not null then raise exception '완료 후 추가 사정은 새 상담기록으로 작성해 주세요.'; end if;
     decision:='추가 사정 필요';
   elsif p_action='review' then
     if f.status<>'상담 완료' then raise exception '상담 완료 후 검토할 수 있습니다.'; end if;
     decision:='담당자 검토 완료';
   elsif p_action='approve_summary' then
     if staff<>c.created_by then raise exception '상담 담당자만 요약 공유를 승인할 수 있습니다.' using errcode='42501'; end if;
     if f.status<>'담당자 검토 완료' or p_data->>'verified' is distinct from 'yes' then raise exception '검토 완료 및 공유 대상 확인이 필요합니다.'; end if;
     learner:=(p_data->>'learnerId')::uuid;
     if exists(select 1 from public.portal_learner_registrations n where n.project_id=p_project and n.waitlist_id=w.id and n.learner_id is distinct from learner)
       then raise exception '정식 등록으로 연결된 학습자의 ID를 사용해 주세요.'; end if;
     if not exists(select 1 from public.portal_operations_records l where l.project_id=p_project and l.entity='learner' and l.id=learner and l.data->>'status'='active' and not portal_private.access_person_deleted(l.project_id,l.id)) then
       raise exception '기존 등록 학습자 ID를 확인해 주세요.';
     end if;
     if not exists(select 1 from jsonb_each_text(coalesce(f.sections->'summary','{}')) e where nullif(trim(e.value),'') is not null) then raise exception '강사용 요약을 먼저 저장해 주세요.'; end if;
     f.approved_learner:=learner; f.approved_summary:=f.sections->'summary'; f.approved_at:=clock_timestamp(); f.approved_by:=staff;
   else
     if staff<>c.created_by then raise exception '상담 담당자만 공유를 철회할 수 있습니다.' using errcode='42501'; end if;
     f.approved_summary:=null;f.approved_at:=null;f.approved_by:=null;f.approved_learner:=null;
   end if;
   update public.portal_counseling_outcomes set sections=f.sections,revision=f.revision+1,status=decision,completed_at=f.completed_at,
     approved_at=f.approved_at,approved_by=f.approved_by,approved_learner=f.approved_learner,approved_summary=f.approved_summary where counseling_id=c.id returning * into f;
 end if;
 insert into public.portal_initial_counseling_audit(project_id,counseling_id,actor,action,data)
 values(p_project,c.id,staff,'outcome_'||p_action, jsonb_build_object('revision',coalesce(f.revision,0),'status',f.status,'printType',p_data->>'type'));
 if p_action='print' and p_data->>'type'='full' and permission.can_deep_assess then
   extra:=portal_counseling_deep_manage(p_project,c.id,'open')->'sections';
 end if;
 return jsonb_build_object('revision',coalesce(f.revision,0),'sections',case when p_action='print' and p_data->>'type'<>'full' then
     case p_data->>'type'
       when 'summary' then jsonb_build_object('summary',coalesce(f.sections->'summary','{}'))
       when 'goals' then jsonb_build_object('goals',coalesce(f.sections->'goals','{}'),'result',coalesce(f.sections->'result','{}'))
       else jsonb_build_object('synthesis',coalesce(f.sections->'synthesis','{}')) end else coalesce(f.sections,'{}') end,
   'status',coalesce(f.status,'임시저장'),'approvedAt',f.approved_at,'canEdit',permission.can_edit,'canPrint',can_print,
   'canApprove',permission.can_edit and staff=c.created_by,'learnerId',f.approved_learner,
   'name',r.answers->>'name','date',c.sections->'basic'->>'date',
   'staff',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=c.created_by),
   'prior',case when p_action<>'print' or p_data->>'type'='full' then c.sections else '{}' end,
   'deep',extra,'programs',coalesce((select jsonb_object_agg(o.id::text,o.data->>'title') from public.portal_operations_records o
     where o.project_id=p_project and o.entity='program'),'{}'),'preferred',r.answers->>'programs');
end;
$$;
