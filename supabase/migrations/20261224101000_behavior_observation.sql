create table public.portal_behavior_observations (
 id uuid primary key,
 number bigint generated always as identity,
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 program_id uuid,
 journal_id uuid references public.portal_counseling_journals(id),
 author uuid not null references auth.users(id),
 observed_on date not null,
 created_at timestamptz not null default now(),
 revision integer not null default 1,
 from_lesson boolean not null default false,
 body jsonb not null
);
create index behavior_observations_lookup on public.portal_behavior_observations(project_id,learner_id,observed_on desc);
create table public.portal_behavior_observation_events (
 id bigint generated always as identity primary key,
 project_id uuid not null references public.portal_projects(id),
 observation_id uuid references public.portal_behavior_observations(id),
 actor uuid not null references auth.users(id),
 action text not null,
 at timestamptz not null default clock_timestamp(),
 previous jsonb
);
create index behavior_observation_events_record on public.portal_behavior_observation_events(observation_id,id desc);
alter table public.portal_behavior_observations enable row level security;
alter table public.portal_behavior_observation_events enable row level security;
revoke all on public.portal_behavior_observations,public.portal_behavior_observation_events from public,anon,authenticated;

create function portal_private.behavior_class_access(p_project uuid,p_staff uuid,p_learner uuid,p_program uuid,p_teacher boolean)
returns boolean language sql stable set search_path='' as $$
 select not portal_private.access_person_deleted(p_project,p_learner) and exists(
   select 1 from public.portal_operations_records e
   join public.portal_operations_records l on l.project_id=e.project_id and l.entity='learner' and l.id::text=e.data->>'learnerId'
   join public.portal_operations_records o on o.project_id=e.project_id and o.entity='program' and o.id::text=e.data->>'programId'
   where e.project_id=p_project and e.entity='enrollment' and l.id=p_learner and o.id=p_program
     and (not p_teacher or (o.data->>'active'='true' and e.data->>'status'='active' and exists(
       select 1 from public.portal_access_accounts a join public.portal_people_assignments pa
         on pa.project_id=a.project_id and pa.instructor_id=a.instructor_id
       where a.project_id=p_project and a.user_id=p_staff and a.kind='instructor' and a.status='active' and pa.program_id=o.id
         and a.permissions->'programs'->>'read'='true' and a.permissions->'enrollments'->>'read'='true')))
 )
$$;
revoke all on function portal_private.behavior_class_access(uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated;

create function public.portal_behavior_observation_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 teacher boolean:=coalesce(portal_private.access_instructor_active(p_project),false);
 grant_row public.portal_counseling_staff;
 r public.portal_behavior_observations;
 learner uuid;
 program uuid;
 related uuid;
 observed date;
 body_data jsonb;
 current_program jsonb;
 result jsonb;
 filter_learner uuid:=nullif(p_data->>'learnerId','')::uuid;
 from_lesson boolean;
 print_ok boolean;
 array_fields constant text[]:=array['types','before','after','support','reaction','plan'];
 allowed constant jsonb := $choices${"before":["수업이 시작됨","새로운 과제가 제시됨","활동이 변경됨","기다려야 하는 상황","다른 학습자와의 상호작용","직원 또는 강사의 안내","학습자의 요청이 받아들여지지 않음","소음이나 주변 환경의 변화","신체적 불편감 또는 피로 표현","특별한 상황이 확인되지 않음","기타","확인하지 못함"],"after":["직원이 상황을 확인함","강사가 추가 설명을 제공함","활동을 잠시 중단함","휴식시간을 제공함","학습자가 자신의 의사를 표현함","과제 난이도를 조정함","다른 공간으로 이동하여 휴식함","활동을 다시 시작함","다른 학습자가 반응함","별도의 개입 없이 상황이 종료됨","기타","확인하지 못함"],"support":["학습자의 요구 및 불편사항 확인","짧고 명확한 설명","반복 안내","시각적 안내자료 제공","단계별 시범","과제 난이도 조정","선택권 제공","충분한 응답시간 제공","휴식시간 제공","환경적 자극 감소","정서적 지지","긍정적인 격려","다른 학습자와의 관계 조정","활동지원사와 협력","안전 확보 및 기관 내부 대응","기타","별도 지원 없음"],"reaction":["스스로 활동을 시작함","활동에 다시 참여함","자신의 의사를 표현함","다른 사람에게 도움을 요청함","정서적으로 안정된 모습을 보임","과제를 완료함","다른 학습자와 긍정적으로 상호작용함","휴식 후 활동을 재개함","기존 행동이 지속됨","추가적인 지원이 필요했음","변화를 확인하기 어려웠음","기타"],"plan":["현재 지원방법 유지","효과적인 지원방법 추가 확인","교육활동 난이도 조정","교육환경 조정","의사소통 지원방법 개선","강사 및 교육 담당자 협의","가족 또는 활동지원사 협의","추가 상담 진행","개인별 학습계획 반영 검토","외부 전문기관 연계 검토","추가 관찰 필요","별도 조치 없음"],"types":["긍정적 변화 및 성장 / 자발적인 교육 참여","긍정적 변화 및 성장 / 새로운 활동에 도전","긍정적 변화 및 성장 / 과제 수행 능력 향상","긍정적 변화 및 성장 / 스스로 도움 요청","긍정적 변화 및 성장 / 긍정적인 감정 표현","긍정적 변화 및 성장 / 다른 학습자와 협력","긍정적 변화 및 성장 / 일상생활 자립 능력 향상","긍정적 변화 및 성장 / 자기주도적인 활동","긍정적 변화 및 성장 / 기타","교육 참여 및 지원 필요 / 수업 집중의 어려움","교육 참여 및 지원 필요 / 과제 수행의 어려움","교육 참여 및 지원 필요 / 의사소통의 어려움","교육 참여 및 지원 필요 / 활동 참여 거부 또는 중단","교육 참여 및 지원 필요 / 환경 변화에 대한 어려움","교육 참여 및 지원 필요 / 대인관계 갈등","교육 참여 및 지원 필요 / 정서적 불편감","교육 참여 및 지원 필요 / 일상생활 및 개인위생 지원 필요","교육 참여 및 지원 필요 / 반복적인 행동","교육 참여 및 지원 필요 / 이동 및 안전 관련 지원 필요","교육 참여 및 지원 필요 / 기타","안전 관련 관찰 / 본인의 안전에 영향을 주는 행동","안전 관련 관찰 / 다른 사람의 안전에 영향을 주는 행동","안전 관련 관찰 / 시설 및 환경 관련 안전 문제","안전 관련 관찰 / 건강 이상 또는 신체적 불편감","안전 관련 관찰 / 기타"],"place":["강의실","교육원 공용공간","화장실 및 이동공간","야외활동 장소","직업체험 장소","기타"],"effect":["도움이 된 것으로 관찰됨","일부 도움이 된 것으로 관찰됨","뚜렷한 변화를 확인하지 못함","추가 관찰 필요","해당 없음"],"needs":["예","아니요","미확인"],"completion":["예정","진행 중","완료","해당 없음"]}$choices$;
 professional_fields constant text[]:=array['opinion','plan','followStaff','due','completion'];
begin
 if not coalesce(portal_private.access_verified(actor),false) then raise insufficient_privilege; end if;
 select * into grant_row from public.portal_counseling_staff g where g.project_id=p_project and g.user_id=actor;
 if not teacher and (not found or not coalesce(portal_private.access_can(p_project,'learners','read'),false)
  or not (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false))) then raise insufficient_privilege; end if;
 if teacher and not coalesce(portal_private.access_can(p_project,'programs','read'),false) then raise insufficient_privilege; end if;
 print_ok:=not teacher and exists(select 1 from public.portal_waitlist_staff g where g.project_id=p_project and g.user_id=actor and g.can_print and g.private_read);
 if p_action in ('print','period') and not print_ok then raise insufficient_privilege; end if;
 if p_action not in ('list','context','open','save','print','period') or p_action is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>84000 then raise exception '요청을 확인해 주세요.'; end if;
 if filter_learner is not null and not teacher and not coalesce(portal_private.journal_assigned(p_project,filter_learner,actor),false) then raise insufficient_privilege; end if;
 if p_action in ('open','print','save') then
  if p_id is null then raise exception '관찰기록을 선택해 주세요.'; end if;
  select * into r from public.portal_behavior_observations o where o.project_id=p_project and o.id=p_id for update;
  if r.id is null and p_action<>'save' then raise insufficient_privilege; end if;
  if r.id is not null and not coalesce(case when teacher then r.author=actor and portal_private.behavior_class_access(p_project,actor,r.learner_id,r.program_id,true)
       else portal_private.journal_assigned(p_project,r.learner_id,actor) end,false) then raise insufficient_privilege; end if;
 end if;
 if p_action='save' then
  if not teacher and not grant_row.can_edit then raise insufficient_privilege; end if;
  if p_data->>'revision' is distinct from coalesce(r.revision,0)::text then raise exception '다른 직원이 수정했습니다. 기록을 다시 열어 주세요.'; end if;
  learner:=filter_learner;
  program:=nullif(p_data->>'programId','')::uuid;
  related:=nullif(p_data->>'journalId','')::uuid;
  from_lesson:=coalesce(r.from_lesson,p_data->'fromLesson'='true'::jsonb,false);
  if learner is null or (r.id is not null and r.learner_id<>learner) then raise insufficient_privilege; end if;
  if teacher then
    if not from_lesson or related is not null or not portal_private.behavior_class_access(p_project,actor,learner,program,true) then raise insufficient_privilege; end if;
    if r.id is not null and r.program_id is distinct from program then raise insufficient_privilege; end if;
  elsif not coalesce(portal_private.journal_assigned(p_project,learner,actor),false) then raise insufficient_privilege;
  end if;
  if program is not null and not portal_private.behavior_class_access(p_project,actor,learner,program,teacher) and program is distinct from r.program_id then raise exception '수강배정된 과목을 선택해 주세요.'; end if;
  if related is not null and not exists(select 1 from public.portal_counseling_journals j where j.project_id=p_project and j.learner_id=learner and j.id=related) then raise insufficient_privilege; end if;
  body_data:=p_data->'body';
  if jsonb_typeof(body_data) is distinct from 'object' or exists(
   select 1 from jsonb_each(body_data) e where
    case when e.key=any(array_fields) then jsonb_typeof(e.value)<>'array' or jsonb_array_length(case when jsonb_typeof(e.value)='array' then e.value else '[]' end)>30
      or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(e.value)='array' then e.value else '[]' end) v where jsonb_typeof(v)<>'string' or length(v#>>'{}')>140)
    when e.key in ('date','mode','status','place','start','end','activity','people','situation','behavior','occurred','duration','count','impact','evidence','afterNote','supportNote','reactionNote','effect','facts','voice','environment','further','opinion','followStaff','due','completion','needs')
      then jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>3500 else true end
  ) then raise exception '관찰 입력 항목을 확인해 주세요.'; end if;
  if exists(select 1 from jsonb_each(body_data) e where allowed ? e.key and
    case when e.key=any(array_fields) then not ((allowed->e.key) @> e.value)
         else e.value#>>'{}'<>'' and not ((allowed->e.key) @> jsonb_build_array(e.value)) end)
   then raise exception '정의된 선택 항목을 사용해 주세요.'; end if;
  if teacher and body_data ?| professional_fields then raise insufficient_privilege; end if;
  if teacher and r.id is not null and (r.journal_id is not null or r.body ?| professional_fields) then raise exception '담당자의 검토 내용이 포함된 기록은 상담 담당자가 수정할 수 있습니다.'; end if;
  observed:=nullif(body_data->>'date','')::date;
  if observed is null or coalesce(body_data->>'mode','') not in ('간편 관찰','상세 관찰') or coalesce(body_data->>'status','') not in ('임시저장','작성 완료') then raise exception '관찰일과 작성 방식을 확인해 주세요.'; end if;
  if r.body->>'mode'='상세 관찰' and body_data->>'mode'='간편 관찰' then raise exception '상세 기록은 간편 기록으로 되돌릴 수 없습니다.'; end if;
  if body_data->>'status'='작성 완료' and nullif(btrim(body_data->>'behavior'),'') is null then raise exception '직접 관찰한 말이나 행동을 적어 주세요.'; end if;
  if exists(select 1 from jsonb_each_text(body_data) e where
    (e.key in ('start','end','occurred') and e.value<>'' and e.value !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') or
    (e.key in ('duration','count') and e.value<>'' and e.value !~ '^[0-9]{1,5}$')) then raise exception '시간과 횟수를 확인해 주세요.'; end if;
  if nullif(body_data->>'start','')::time > nullif(body_data->>'end','')::time then raise exception '종료 시간이 시작 시간보다 이릅니다.'; end if;
  perform nullif(body_data->>'due','')::date;
  if from_lesson and (r.id is null or r.observed_on<>observed or r.program_id is distinct from program) then
   select o.data into current_program from public.portal_operations_records o where o.project_id=p_project and o.entity='program' and o.id=program;
   if current_program is null or (case when current_program->>'scheduleMode'='specific_dates'
      then not coalesce(current_program->'sessionDates' ? observed::text,false)
      else not coalesce((current_program->>'weekday')::int=extract(isodow from observed) and (current_program->>'academicYear')::int=extract(year from observed),false) end)
     then raise exception '시간표에 등록된 수업일을 선택해 주세요.'; end if;
  end if;
  if program is not null then
   body_data:=body_data||coalesce((select jsonb_build_object('room',coalesce(o.data->>'room',''),'instructor',coalesce(i.data->>'name',o.data->>'instructorName',''))
    from public.portal_operations_records o left join public.portal_people_assignments a on a.project_id=o.project_id and a.program_id=o.id
    left join public.portal_people_records i on i.project_id=o.project_id and i.id=a.instructor_id and i.kind='instructor'
    where o.project_id=p_project and o.entity='program' and o.id=program),'{}');
  end if;
  if r.id is null then
   insert into public.portal_behavior_observations(id,project_id,learner_id,program_id,journal_id,author,observed_on,from_lesson,body)
     values(p_id,p_project,learner,program,related,actor,observed,from_lesson,body_data);
   insert into public.portal_behavior_observation_events(project_id,observation_id,actor,action) values(p_project,p_id,actor,'create');
  else
   insert into public.portal_behavior_observation_events(project_id,observation_id,actor,action,previous)
      values(p_project,p_id,actor,'edit',jsonb_build_object('revision',r.revision,'body',r.body,'programId',r.program_id,'journalId',r.journal_id));
   update public.portal_behavior_observations set program_id=program,journal_id=related,observed_on=observed,body=body_data,revision=r.revision+1 where id=p_id;
  end if;
  return jsonb_build_object('id',p_id);
 end if;
 if p_action='context' then
  if filter_learner is null then raise insufficient_privilege; end if;
  insert into public.portal_behavior_observation_events(project_id,actor,action) values(p_project,actor,'context');
  return jsonb_build_object('journals',case when teacher then '[]'::jsonb else coalesce((
   select jsonb_agg(jsonb_build_object('id',j.id,'date',j.body->>'date','title',j.body->>'type') order by j.body->>'date' desc)
   from public.portal_counseling_journals j where j.project_id=p_project and j.learner_id=filter_learner),'[]') end,
   'initial',case when teacher then '[]'::jsonb else coalesce((
   select jsonb_agg(jsonb_build_object('date',c.sections->'basic'->>'date','id',c.id,'open',c.created_by=actor) order by c.created_at desc)
   from public.portal_learner_registrations n join public.portal_initial_counseling c on c.waitlist_id=n.waitlist_id
   where n.project_id=p_project and n.learner_id=filter_learner
    and portal_private.consent_state(p_project,n.waitlist_id)->'privacy'->>'accepted'='true'),'[]') end);
 end if;
 if p_action='period' and (filter_learner is null or nullif(p_data->>'from','') is null or nullif(p_data->>'to','') is null or (p_data->>'from')::date>(p_data->>'to')::date) then raise exception '출력할 학습자와 기간을 확인해 주세요.'; end if;
 select coalesce(jsonb_agg(item order by record_day desc, seq desc),'[]') into result from (
  select o.observed_on as record_day,o.number seq,jsonb_build_object('id',o.id,'number',o.number,'learnerId',o.learner_id,
   'name',l.data->>'name','staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),'staffId',o.author,
   'programId',o.program_id,'program',g.data->>'title','fromLesson',o.from_lesson,'createdAt',o.created_at,'revision',o.revision,
   'journalId',case when not teacher then o.journal_id end,
   'canEdit',case when teacher then o.journal_id is null and not (o.body ?| professional_fields) else grant_row.can_edit end,
   'body',case when p_action='list' then jsonb_build_object('date',o.observed_on,'mode',o.body->>'mode','status',o.body->>'status','types',o.body->'types',
     'support',o.body->'support','reaction',o.body->'reaction','effect',o.body->>'effect','needs',o.body->>'needs','before',o.body->'before',
     'due',case when not teacher then o.body->>'due' end,'completion',case when not teacher then o.body->>'completion' end)
     when teacher then o.body-professional_fields else o.body end,
   'history',case when p_action='open' and not teacher then coalesce((
     select jsonb_agg(jsonb_build_object('at',e.at,'staff',coalesce(h.raw_user_meta_data->>'display_name',h.email),'previous',e.previous) order by e.id desc)
     from public.portal_behavior_observation_events e left join auth.users h on h.id=e.actor
     where e.observation_id=o.id and e.action='edit'),'[]') end) item
  from public.portal_behavior_observations o join public.portal_operations_records l on l.project_id=o.project_id and l.entity='learner' and l.id=o.learner_id
  left join public.portal_operations_records g on g.project_id=o.project_id and g.entity='program' and g.id=o.program_id
  left join auth.users u on u.id=o.author
  where o.project_id=p_project and (filter_learner is null or o.learner_id=filter_learner)
    and (case when teacher then o.author=actor and portal_private.behavior_class_access(p_project,actor,o.learner_id,o.program_id,true)
     else portal_private.journal_assigned(p_project,o.learner_id,actor) end)
    and (p_action not in ('open','print') or o.id=p_id)
    and (p_action<>'period' or o.observed_on between (p_data->>'from')::date and (p_data->>'to')::date)
  order by record_day desc,seq desc limit case when p_action='period' then 101 end
 ) q;
 if p_action='period' and jsonb_array_length(result)>100 then raise exception '출력할 기간을 줄여 주세요. 한 번에 100건까지 출력할 수 있습니다.'; end if;
 if p_action in ('period','print','open') then
  insert into public.portal_behavior_observation_events(project_id,observation_id,actor,action)
  select p_project,(x->>'id')::uuid,actor,p_action from jsonb_array_elements(result) x;
  return case when p_action='period' then result else result->0 end;
 end if;
 insert into public.portal_behavior_observation_events(project_id,actor,action) values(p_project,actor,'list');
 return jsonb_build_object('rows',result,'teacher',teacher,'canEdit',teacher or grant_row.can_edit,'canPrint',print_ok,
  'staffName',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=actor),
  'learners',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.data->>'name') order by l.data->>'name')
   from public.portal_operations_records l where l.project_id=p_project and l.entity='learner' and (filter_learner is null or l.id=filter_learner)
   and (case when teacher then exists(select 1 from public.portal_operations_records e where e.project_id=p_project and e.entity='enrollment' and e.data->>'learnerId'=l.id::text
      and portal_private.behavior_class_access(p_project,actor,l.id,(e.data->>'programId')::uuid,true)) else portal_private.journal_assigned(p_project,l.id,actor) end)),'[]'),
  'classes',coalesce((select jsonb_agg(distinct jsonb_build_object('learnerId',e.data->>'learnerId','id',g.id,'title',g.data->>'title','weekday',g.data->'weekday',
    'year',g.data->'academicYear','mode',g.data->>'scheduleMode','dates',g.data->'sessionDates','start',g.data->>'startTime','end',g.data->>'endTime',
    'room',g.data->>'room','instructor',coalesce(i.data->>'name',g.data->>'instructorName')))
   from public.portal_operations_records e join public.portal_operations_records g on g.project_id=e.project_id and g.entity='program' and g.id::text=e.data->>'programId'
   left join public.portal_people_assignments a on a.project_id=g.project_id and a.program_id=g.id
   left join public.portal_people_records i on i.project_id=g.project_id and i.kind='instructor' and i.id=a.instructor_id
   where e.project_id=p_project and e.entity='enrollment' and (filter_learner is null or e.data->>'learnerId'=filter_learner::text)
    and (case when teacher then portal_private.behavior_class_access(p_project,actor,(e.data->>'learnerId')::uuid,g.id,true) else portal_private.journal_assigned(p_project,(e.data->>'learnerId')::uuid,actor) end)),'[]'));
end
$$;
revoke all on function public.portal_behavior_observation_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_behavior_observation_manage(uuid,text,uuid,jsonb) to authenticated;
