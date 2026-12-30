create table public.portal_counseling_journal_assignments (
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 staff_id uuid not null references auth.users(id),
 primary key(project_id,learner_id,staff_id)
);
create table public.portal_counseling_journals (
 id uuid primary key,
 number bigint generated always as identity,
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 actor uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 revision integer not null default 1,
 body jsonb not null,
 sensitive text not null default ''
);
create index counseling_journal_learner on public.portal_counseling_journals(project_id,learner_id);
create table public.portal_counseling_journal_events (
 id bigint generated always as identity primary key,
 project_id uuid not null references public.portal_projects(id),
 journal_id uuid references public.portal_counseling_journals(id),
 learner_id uuid,
 actor uuid not null references auth.users(id),
 action text not null,
 at timestamptz not null default clock_timestamp(),
 revision integer,
 previous_body jsonb,
 previous_sensitive text
);
create index counseling_journal_events_record on public.portal_counseling_journal_events(journal_id,id desc);
alter table public.portal_counseling_journal_assignments enable row level security;
alter table public.portal_counseling_journals enable row level security;
alter table public.portal_counseling_journal_events enable row level security;
revoke all on public.portal_counseling_journal_assignments,public.portal_counseling_journals,public.portal_counseling_journal_events from public,anon,authenticated;

create function portal_private.journal_assigned(p_project uuid,p_learner uuid,p_staff uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.portal_operations_records l where l.project_id=p_project and l.entity='learner' and l.id=p_learner
   and not portal_private.access_person_deleted(p_project,p_learner))
 and (
 exists(select 1 from public.portal_counseling_journal_assignments x where x.project_id=p_project and x.learner_id=p_learner and x.staff_id=p_staff)
 or p_staff=coalesce((select nullif(u.data->>'staffId','')::uuid from public.portal_learner_card_updates u where u.project_id=p_project and u.learner_id=p_learner),
 (select r.staff_id from public.portal_learner_registrations r where r.project_id=p_project and r.learner_id=p_learner order by r.registered_at desc,r.waitlist_id limit 1))
 )
$$;
revoke all on function portal_private.journal_assigned(uuid,uuid,uuid) from public,anon,authenticated;

create function public.portal_counseling_journal_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 staff uuid:=auth.uid();
 permission public.portal_counseling_staff;
 lesson public.portal_counseling_journals;
 learner uuid;
 entry_body jsonb;
 sensitive_value text;
 can_print boolean;
 confidential boolean;
 outcome jsonb;
 totals integer;
 enums constant jsonb := $enums${"method": ["대면상담", "전화상담", "비대면상담", "방문상담", "기타"], "type": ["정기상담", "수시상담", "가족 및 지원인 상담", "추가 상담", "기타"], "participants": ["학습자 본인", "가족", "활동지원사", "강사", "외부기관 관계자", "기타"], "trigger": ["학습자 본인의 상담 요청", "가족의 상담 요청", "활동지원사의 상담 요청", "강사의 상담 요청", "직원의 관찰에 따른 상담", "정기상담", "위기상황 발생", "기타"], "interventions": ["경청 및 정서적 지지", "공감 및 감정 표현 지원", "교육 관련 정보 제공", "학습 및 활동방법 안내", "문제해결 과정 지원", "의사소통 지원", "교육환경 조정", "관계 개선을 위한 중재", "가족 및 활동지원사와의 협의", "복지서비스 정보 제공", "외부기관 연계 검토", "안전 확보 및 기관 내부 대응", "기타"], "results": ["학습자의 의견 및 욕구 확인", "필요한 정보 제공 완료", "상담 과정에서 지원방안 협의", "교육 참여 관련 문제 일부 해결", "지속적인 관찰 필요", "추가 상담 필요", "교육환경 조정 필요", "가족 및 지원인과 협의 필요", "외부 전문기관 연계 검토", "현재 결과 확인 어려움", "기타"], "followups": ["경과 관찰", "정기상담 진행", "개별 추가상담", "보호자 또는 활동지원사 협의", "교육 담당자 및 강사 협의", "교육프로그램 조정 검토", "개인별 학습계획 수정 검토", "외부 복지기관 연계", "외부 전문상담기관 연계 검토", "기타"], "status": ["임시저장", "상담기록 작성 완료", "추가 상담 예정", "추후 조치 진행 중", "추후 조치 완료", "상담 종결"], "topics": ["교육 및 학습 관련 상담", "출석 및 교육 참여", "진로 및 직업", "일상생활 및 자립", "건강 및 안전", "정서 및 심리", "대인관계", "가족관계", "활동지원 서비스", "복지서비스 및 지역사회 자원", "행동 및 교육환경 적응", "고충 및 건의사항", "교육 중단 및 재등록", "기타"], "needsSupport": ["예", "아니요", "미확인"], "needsCounseling": ["예", "아니요", "미확인"], "completed": ["예", "아니요", "미확인"]}$enums$;
 array_keys constant text[] := array['participants','topics','interventions','results','followups'];
begin
 if not coalesce(portal_private.access_verified(staff),false) or portal_private.access_instructor_active(p_project) or not
   (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false))
   then raise exception '상담일지 접근 권한이 없습니다.' using errcode='42501'; end if;
 select * into permission from public.portal_counseling_staff s where s.project_id=p_project and s.user_id=staff;
 if not found or not coalesce(portal_private.access_can(p_project,'learners','read'),false) then raise exception '상담일지 접근 권한이 없습니다.' using errcode='42501'; end if;
 if coalesce(p_action,'') not in ('list','reference','open','save','print','period') or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>84000
   then raise exception '상담일지 요청을 확인해 주세요.'; end if;
 can_print:=exists(select 1 from public.portal_waitlist_staff g where g.project_id=p_project and g.user_id=staff and g.can_print and g.private_read);
 confidential:=permission.can_deep_assess and permission.can_read_personal_history;
 if p_action in ('print','period') and not can_print then raise exception '상담일지 출력 권한이 없습니다.' using errcode='42501'; end if;
 if p_action in ('open','save','print') and p_id is not null then
   select * into lesson from public.portal_counseling_journals j where j.project_id=p_project and j.id=p_id for update;
   if not found and p_action<>'save' then raise exception '상담일지를 확인해 주세요.' using errcode='42501'; end if;
 end if;
 learner:=case when p_action in ('list','period','reference') then p_id else coalesce(lesson.learner_id,nullif(p_data->>'learnerId','')::uuid) end;
 if learner is not null and not coalesce(portal_private.journal_assigned(p_project,learner,staff),false)
   then raise exception '담당 학습자 범위를 확인해 주세요.' using errcode='42501'; end if;
 confidential:=confidential and learner is not null and exists(
   select 1 from public.portal_learner_registrations n cross join lateral portal_private.consent_state(p_project,n.waitlist_id) c
   where n.project_id=p_project and n.learner_id=learner and c->'privacy'->>'accepted'='true'
    and (c->'sensitive'->'choices'->>'counseling'='yes' or c->'sensitive'->'choices'->>'emotionalDeep'='yes'));
 if p_action='save' then
   if not permission.can_edit or learner is null or p_id is null then raise exception '작성 권한 및 학습자를 확인해 주세요.' using errcode='42501'; end if;
   entry_body:=p_data->'body';
   if lesson.id is not null and p_data->>'learnerId' is distinct from lesson.learner_id::text then raise exception '저장된 상담일지의 학습자는 변경할 수 없습니다.'; end if;
   if p_data->>'revision' is distinct from coalesce(lesson.revision,0)::text then raise exception '다른 직원이 수정했습니다. 기록을 다시 열어 주세요.'; end if;
   if jsonb_typeof(entry_body) is distinct from 'object' or exists(select 1 from jsonb_each(entry_body) e
    where (not(enums ? e.key) and e.key not in ('date','start','end','place','reason','voice','supporterVoice','content','observation','opinion','interventionDetails','response','plan','checks','sensitive','nextDate','assignedStaff','dueDate'))
    or case when e.key=any(array_keys) then case when jsonb_typeof(e.value)<>'array' then true else not ((enums->e.key) @> e.value) end
       else jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>3500 or
            (enums ? e.key and e.value#>>'{}'<>'' and not (enums->e.key @> jsonb_build_array(e.value))) end)
     then raise exception '상담일지 입력 항목을 확인해 주세요.'; end if;
   if nullif(entry_body->>'date','') is null then raise exception '상담일을 입력해 주세요.'; end if;
   perform (entry_body->>'date')::date, nullif(entry_body->>'nextDate','')::date,nullif(entry_body->>'dueDate','')::date;
   if exists(select 1 from jsonb_each_text(entry_body) e where e.key in ('start','end') and e.value<>'' and e.value !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then raise exception '상담 시간을 확인해 주세요.'; end if;
   if nullif(entry_body->>'start','')::time >= nullif(entry_body->>'end','')::time then raise exception '종료 시간은 시작 시간보다 나중이어야 합니다.'; end if;
   if coalesce(entry_body->>'status','')<>'임시저장' and (nullif(entry_body->>'start','') is null or nullif(entry_body->>'end','') is null or nullif(entry_body->>'method','') is null
      or nullif(entry_body->>'type','') is null or coalesce(jsonb_array_length(entry_body->'topics'),0)=0) then raise exception '상담 유형, 시작·종료 시간, 방법과 주제를 확인해 주세요.'; end if;
   if entry_body->>'status'='추가 상담 예정' and nullif(entry_body->>'nextDate','') is null then raise exception '다음 상담 예정일을 입력해 주세요.'; end if;
   if entry_body->>'status'='추후 조치 완료' and entry_body->>'completed' is distinct from '예' then raise exception '조치 완료 여부를 확인해 주세요.'; end if;
   if nullif(entry_body->>'assignedStaff','') is not null and not exists(select 1 from public.portal_counseling_staff g where g.project_id=p_project
       and g.user_id::text=entry_body->>'assignedStaff' and portal_private.journal_assigned(p_project,learner,g.user_id)) then raise exception '담당 직원 범위를 확인해 주세요.'; end if;
   if not confidential and entry_body ? 'sensitive' then raise exception '민감한 개인사 작성 권한이 없습니다.' using errcode='42501'; end if;
   sensitive_value:=case when confidential and entry_body ? 'sensitive' then entry_body->>'sensitive' else coalesce(lesson.sensitive,'') end;
   entry_body:=jsonb_set(entry_body-'sensitive','{status}',to_jsonb(coalesce(nullif(entry_body->>'status',''),'임시저장')));
   if lesson.id is null then
     insert into public.portal_counseling_journals(id,project_id,learner_id,actor,body,sensitive) values(p_id,p_project,learner,staff,entry_body,sensitive_value) returning * into lesson;
     insert into public.portal_counseling_journal_events(project_id,journal_id,actor,action,revision) values(p_project,p_id,staff,'create',lesson.revision);
   else
     insert into public.portal_counseling_journal_events(project_id,journal_id,actor,action,revision,previous_body,previous_sensitive)
       values(p_project,p_id,staff,'edit',lesson.revision,lesson.body,lesson.sensitive);
     update public.portal_counseling_journals j set body=entry_body,sensitive=sensitive_value,revision=j.revision+1 where j.id=p_id returning * into lesson;
   end if;
   return jsonb_build_object('id',lesson.id,'revision',lesson.revision);
 end if;
 if p_action in ('open','print') then
   if lesson.id is null then raise exception '상담일지를 선택해 주세요.'; end if;
   insert into public.portal_counseling_journal_events(project_id,journal_id,actor,action) values(p_project,lesson.id,staff,p_action);
   return jsonb_build_object('id',lesson.id,'number',lesson.number,'revision',lesson.revision,'learnerId',lesson.learner_id,'createdAt',lesson.created_at,'data',
     lesson.body||case when confidential and (p_action<>'print' or p_data->'includeSensitive'='true'::jsonb) then jsonb_build_object('sensitive',lesson.sensitive) else '{}'::jsonb end,
     'name',(select l.data->>'name' from public.portal_operations_records l where l.project_id=p_project and l.entity='learner' and l.id=learner),
     'staff',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=lesson.actor),
     'assignedStaffName',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id::text=lesson.body->>'assignedStaff'),
     'history',(select coalesce(jsonb_agg(jsonb_build_object('at',e.at,'revision',e.revision,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),'previous',e.previous_body) order by e.id desc),'[]') from public.portal_counseling_journal_events e left join auth.users u on u.id=e.actor where e.journal_id=p_id and e.action='edit'));
 end if;
 if p_action='period' and (learner is null or nullif(p_data->>'from','') is null or nullif(p_data->>'to','') is null or (p_data->>'from')::date>(p_data->>'to')::date)
  then raise exception '출력할 학습자와 기간을 확인해 주세요.'; end if;
 if p_action in ('list','reference','period') then
   select coalesce(jsonb_agg(item order by d desc,n desc),'[]'),count(*) into outcome,totals from (
    select j.body->>'date' d,j.number n,jsonb_build_object('id',j.id,'number',j.number,'learnerId',j.learner_id,'name',l.data->>'name',
     'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),'createdAt',j.created_at,
     'assignedStaffName',(select coalesce(a.raw_user_meta_data->>'display_name',a.email) from auth.users a where a.id::text=j.body->>'assignedStaff'),'data',
      case when p_action='period' then j.body||case when confidential and p_data->'includeSensitive'='true'::jsonb then jsonb_build_object('sensitive',j.sensitive) else '{}'::jsonb end
       else jsonb_build_object('date',j.body->>'date','type',j.body->>'type','topics',j.body->'topics','results',j.body->'results','nextDate',j.body->>'nextDate','status',j.body->>'status',
         'followups',j.body->'followups','dueDate',j.body->>'dueDate','completed',j.body->>'completed','assignedStaff',j.body->>'assignedStaff',
         'plan',case when p_action='reference' then j.body->>'plan' end) end) item
    from public.portal_counseling_journals j
    join public.portal_operations_records l on l.project_id=j.project_id and l.entity='learner' and l.id=j.learner_id
    left join auth.users u on u.id=j.actor
    where j.project_id=p_project and (learner is null or j.learner_id=learner)
      and portal_private.journal_assigned(p_project,j.learner_id,staff)
      and (p_action<>'period' or (j.body->>'date')::date between (p_data->>'from')::date and (p_data->>'to')::date)
    order by d desc,n desc limit case p_action when 'reference' then 10 when 'period' then 101 else null end
   ) q;
   if p_action='period' and totals>100 then raise exception '출력할 기간을 줄여 주세요. 한 번에 100건까지 출력할 수 있습니다.'; end if;
   insert into public.portal_counseling_journal_events(project_id,journal_id,actor,action)
     select p_project,(r->>'id')::uuid,staff,'period_print' from jsonb_array_elements(outcome) r where p_action='period';
   if p_action='period' then return outcome; end if;
   if p_action='reference' then
     if learner is null then raise exception '학습자를 선택해 주세요.'; end if;
     insert into public.portal_counseling_journal_events(project_id,learner_id,actor,action) values(p_project,learner,staff,'reference');
     return jsonb_build_object('rows',outcome,
       'initial',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'date',c.sections->'basic'->>'date','type',c.sections->'basic'->>'type',
        'status',f.status,'result',f.sections->'result'->>'outcome','nextDate',f.sections->'result'->>'nextDate','canOpen',c.created_by=staff) order by c.created_at desc)
        from public.portal_learner_registrations r join public.portal_initial_counseling c on c.waitlist_id=r.waitlist_id
        left join public.portal_counseling_outcomes f on f.counseling_id=c.id
        where r.project_id=p_project and r.learner_id=learner and portal_private.consent_state(p_project,r.waitlist_id)->'privacy'->>'accepted'='true'),'[]'),
       'education',(select jsonb_build_object('goal',coalesce(f.sections->'goals'->>'agreed',f.approved_summary->>'goals'),'summary',case when f.approved_at is not null and f.approved_learner=learner then f.approved_summary end)
        from public.portal_learner_registrations r join public.portal_initial_counseling c on c.waitlist_id=r.waitlist_id join public.portal_counseling_outcomes f on f.counseling_id=c.id
        where r.project_id=p_project and r.learner_id=learner and c.created_by=staff and f.status='담당자 검토 완료'
         and portal_private.consent_state(p_project,r.waitlist_id)->'privacy'->>'accepted'='true'
        order by f.approved_at desc limit 1));
   end if;
   insert into public.portal_counseling_journal_events(project_id,learner_id,actor,action) values(p_project,learner,staff,'list');
   return jsonb_build_object('rows',outcome,'canEdit',permission.can_edit,'canPrint',can_print,'canSensitive',confidential,
    'staffName',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=staff),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',g.user_id,'name',coalesce(u.raw_user_meta_data->>'display_name',u.email))) from public.portal_counseling_staff g
     join auth.users u on u.id=g.user_id where g.project_id=p_project and (g.user_id=staff or (learner is not null and portal_private.journal_assigned(p_project,learner,g.user_id)))),'[]'),
    'learners',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.data->>'name','number',l.data->>'institutionNumber') order by l.data->>'name',l.id)
     from public.portal_operations_records l where l.project_id=p_project and l.entity='learner' and (learner is null or l.id=learner)
      and portal_private.journal_assigned(p_project,l.id,staff)),'[]'));
 end if;
end;
$$;
revoke all on function public.portal_counseling_journal_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_counseling_journal_manage(uuid,text,uuid,jsonb) to authenticated;

-- The card must open before the journal tab can be selected. Correct the audit timestamp used by its existing counseling projection.
do $$
declare def text:=pg_get_functiondef('public.portal_learner_card_manage(uuid,text,uuid,jsonb)'::regprocedure);
begin
 if strpos(def,'min(a.created_at) first_saved,max(a.created_at) last_saved')>0 then
   execute replace(def,'min(a.created_at) first_saved,max(a.created_at) last_saved','min(a.at) first_saved,max(a.at) last_saved');
 elsif strpos(def,'min(a.at) first_saved,max(a.at) last_saved')=0 then
   raise exception 'Unexpected learner card counseling projection';
 end if;
end $$;
