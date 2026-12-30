create table public.portal_education_reviews (
 id uuid primary key,
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 author uuid not null references auth.users(id),
 kind text not null check(kind in ('evaluation','teaching','follow','lifecycle')),
 plan_id uuid references public.portal_education_support_plans(id),
 program_id uuid,
 revision integer not null default 1,
 finalized boolean not null default false,
 body jsonb not null,
 plan_snapshot jsonb,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index education_reviews_learner on public.portal_education_reviews(project_id,learner_id,kind,updated_at desc);
create table public.portal_education_review_events (
 id bigint generated always as identity primary key,
 review_id uuid not null references public.portal_education_reviews(id),
 actor uuid not null references auth.users(id),
 event text not null,
 at timestamptz not null default now(),
 previous jsonb
);
create index education_review_events_record on public.portal_education_review_events(review_id,id desc);
alter table public.portal_education_reviews enable row level security;
alter table public.portal_education_review_events enable row level security;
revoke all on public.portal_education_reviews,public.portal_education_review_events from public,anon,authenticated;

create function public.portal_education_review_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 teacher boolean:=coalesce(portal_private.access_instructor_active(p_project),false);
 staff public.portal_counseling_staff;
 row_record public.portal_education_reviews;
 plan public.portal_education_support_plans;
 learner uuid:=nullif(p_data->>'learnerId','')::uuid;
 selected_program uuid;
 selected_plan uuid;
 requested_kind text;
 body_data jsonb;
 snapshot jsonb;
 card jsonb;
 mapped_status text;
 confirmed boolean;
 result jsonb;
 print_ok boolean;
 start_date date;
 end_date date;
 goal_results constant text[]:=array['목표 달성','부분 달성','현재 상태 유지','지속 지원 필요','목표 및 지원 조정 필요','평가 어려움'];
begin
 if not coalesce(portal_private.access_verified(actor),false) then raise insufficient_privilege; end if;
 if teacher then
   if not coalesce(portal_private.access_can(p_project,'programs','read'),false) then raise insufficient_privilege; end if;
 else
   select * into staff from public.portal_counseling_staff g where g.project_id=p_project and g.user_id=actor;
   if not found or not coalesce(portal_private.access_can(p_project,'learners','read'),false)
    or not (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false)) then raise insufficient_privilege; end if;
 end if;
 print_ok:=not teacher and exists(select 1 from public.portal_waitlist_staff g where g.project_id=p_project and g.user_id=actor and g.can_print and g.private_read);
 if p_action is null or p_action not in ('list','context','open','save','print','previous','semester_print') or jsonb_typeof(p_data) is distinct from 'object'
  or octet_length(p_data::text)>200000 then raise exception '평가 요청을 확인해 주세요.'; end if;
 if p_action in ('print','semester_print') and not print_ok then raise insufficient_privilege; end if;
 if p_action in ('open','save','print') then
  if p_id is null then raise insufficient_privilege; end if;
  select * into row_record from public.portal_education_reviews r where r.project_id=p_project and r.id=p_id for update;
  if not found and p_action<>'save' then raise insufficient_privilege; end if;
  if row_record.id is not null and learner is not null and learner<>row_record.learner_id then raise insufficient_privilege; end if;
  learner:=coalesce(row_record.learner_id,learner);
 end if;
 if not teacher and learner is not null and not coalesce(portal_private.journal_assigned(p_project,learner,actor),false) then raise insufficient_privilege; end if;
 if p_action='save' then
   requested_kind:=p_data->>'kind';
   selected_plan:=nullif(p_data->>'planId','')::uuid;
   selected_program:=nullif(p_data->>'programId','')::uuid;
   body_data:=p_data->'body';
   confirmed:=coalesce(p_data->'finalized'='true',false);
   if learner is null or requested_kind is null or requested_kind not in ('evaluation','teaching','follow','lifecycle')
     or jsonb_typeof(body_data) is distinct from 'object' then raise exception '작성 항목을 확인해 주세요.'; end if;
   if (case when teacher then requested_kind<>'teaching' or selected_plan is not null or not coalesce(portal_private.behavior_class_access(p_project,actor,learner,selected_program,true),false)
       else not (staff.can_edit and (requested_kind<>'follow' or staff.can_deep_assess)) end) then raise insufficient_privilege; end if;
   if row_record.id is not null and (row_record.finalized or row_record.kind<>requested_kind or row_record.plan_id is distinct from selected_plan
     or row_record.program_id is distinct from selected_program or (teacher and row_record.author<>actor)) then raise exception '확정되었거나 기존 작성 범위와 다른 기록입니다.'; end if;
   if p_data->>'revision' is distinct from coalesce(row_record.revision,0)::text then raise exception '다른 직원이 수정했습니다. 기록을 다시 열어 주세요.'; end if;
   if exists(select 1 from jsonb_each(body_data) e where
     case when e.key='goals' then jsonb_typeof(e.value)<>'object'
       when e.key in ('changes','difficulty','plans','evidenceTypes','evidenceIds','reasons','methods') then jsonb_typeof(e.value)<>'array'
         or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(e.value)='array' then e.value else '[]' end) x where jsonb_typeof(x)<>'string' or length(x#>>'{}')>200)
       else jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>4000 end
   ) then raise exception '평가 기록의 입력값을 확인해 주세요.'; end if;
   if nullif(body_data->>'date','') is null then raise exception '기록일을 입력해 주세요.'; end if;
   perform (body_data->>'date')::date,nullif(body_data->>'next','')::date;
   if requested_kind in ('evaluation','teaching') then
     start_date:=nullif(body_data->>'from','')::date;
     end_date:=nullif(body_data->>'to','')::date;
     if start_date is null or end_date is null or start_date>end_date or not coalesce(body_data->>'year' ~ '^[0-9]{4}$',false)
       or nullif(btrim(body_data->>'semester'),'') is null or not coalesce(body_data->>'type'=any(array['중간평가','학기 종료 평가','수시평가','교육 종결 평가','재등록 평가']),false)
       then raise exception '평가 연도, 학기, 기간 및 유형을 확인해 주세요.'; end if;
   end if;
   if requested_kind='teaching' then
     if not coalesce(portal_private.behavior_class_access(p_project,actor,learner,selected_program,teacher),false) or exists(
       select 1 from jsonb_each(body_data) e where e.key not in ('date','year','semester','from','to','type','courseReview','staffSupport','evaluationNote','teachingDirection')
     ) then raise insufficient_privilege; end if;
   elsif requested_kind='evaluation' then
     if selected_program is not null then raise insufficient_privilege; end if;
     select * into plan from public.portal_education_support_plans g where g.id=selected_plan and g.project_id=p_project and g.learner_id=learner for share;
     if not found then raise exception '해당 학습자의 교육지원계획을 선택해 주세요.'; end if;
     if row_record.id is null and plan.revision::text is distinct from p_data->>'planRevision' then raise exception '교육지원계획이 바뀌었습니다. 계획을 다시 선택해 주세요.'; end if;
     snapshot:=coalesce(row_record.plan_snapshot,jsonb_build_object('goals',plan.goals,'situation',plan.situation,'revision',plan.revision,'semester',plan.semester));
     if jsonb_typeof(body_data->'goals') is distinct from 'object' or exists(
       select 1 from jsonb_each(body_data->'goals') g where jsonb_typeof(g.value) is distinct from 'object'
        or not exists(select 1 from jsonb_array_elements(snapshot->'goals') x where x->>'id'=g.key)
        or exists(select 1 from jsonb_each(case when jsonb_typeof(g.value)='object' then g.value else '{}' end) e
           where e.key not in ('change','provided','result','evidence','direction') or jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>2000)
        or (nullif(g.value->>'result','') is not null and not ((g.value->>'result')=any(goal_results)))
     ) then raise exception '목표 평가 항목을 확인해 주세요.'; end if;
     if confirmed and exists(select 1 from jsonb_array_elements(snapshot->'goals') x where nullif(body_data->'goals'->(x->>'id')->>'result','') is null)
       then raise exception '모든 목표의 평가 결과를 선택해 주세요.'; end if;
   elsif requested_kind='follow' then
     if not coalesce(body_data->>'followState'=any(array['사후관리 예정','진행 중','추가 확인 필요','기관 연계 진행 중','교육 재참여 예정','지원 완료','사후관리 종결']),false)
      or (nullif(btrim(body_data->>'reason'),'') is null and jsonb_array_length(coalesce(body_data->'reasons','[]'))=0) then raise exception '사후관리 사유와 상태를 확인해 주세요.'; end if;
     if body_data->>'journalId'<>'' and not exists(select 1 from public.portal_counseling_journals j where j.id::text=body_data->>'journalId' and j.project_id=p_project and j.learner_id=learner) then raise insufficient_privilege; end if;
   elsif requested_kind='lifecycle' then
     if not coalesce(body_data->>'type'=any(array['교육 종료','교육 일시 중단','재등록']),false) or nullif(btrim(body_data->>'reason'),'') is null
       then raise exception '교육 상태와 그 사유를 확인해 주세요.'; end if;
     if body_data->>'lastEvaluation'<>'' and not exists(select 1 from public.portal_education_reviews r where r.id::text=body_data->>'lastEvaluation' and r.project_id=p_project and r.learner_id=learner and r.kind='evaluation' and r.finalized) then raise insufficient_privilege; end if;
   end if;
   if requested_kind in ('evaluation','follow','lifecycle') and selected_program is not null or requested_kind in ('follow','lifecycle') and selected_plan is not null then raise insufficient_privilege; end if;
   if requested_kind='evaluation' then
     if jsonb_typeof(coalesce(body_data->'evidenceIds','[]'))<>'array' then raise exception '근거 자료를 확인해 주세요.'; end if;
     if exists(select 1 from jsonb_array_elements_text(coalesce(body_data->'evidenceIds','[]')) e(id) where not (
       exists(select 1 from public.portal_education_reviews t where t.id::text=e.id and t.project_id=p_project and t.learner_id=learner and t.kind='teaching' and t.finalized)
       or exists(select 1 from public.portal_education_support_links l where l.plan_id=selected_plan and (l.journal_id::text=e.id or l.observation_id::text=e.id))
       or (exists(select 1 from public.portal_memberships m where m.project_id=p_project and m.user_id=actor and m.role in ('coordinator','developer','reviewer'))
         and exists(select 1 from public.portal_documents d where d.project_id=p_project and d.id::text=e.id))
       or (coalesce(portal_private.access_can(p_project,'enrollments','read'),false)
         and exists(select 1 from public.portal_attendance_sessions a join public.portal_operations_records e2 on e2.project_id=a.project_id and e2.entity='enrollment' and e2.data->>'programId'=a.program_id::text
          where a.project_id=p_project and a.confirmed and e2.data->>'learnerId'=learner::text and a.marks ? e2.id::text and a.session_date between start_date and end_date
           and 'attendance:'||a.program_id::text||':'||a.session_date::text=e.id))
     )) then raise insufficient_privilege; end if;
   end if;
   if requested_kind='lifecycle' and confirmed and nullif(body_data->>'applyStatus','') is not null then
     select p.status_map->>(body_data->>'applyStatus') into mapped_status from public.portal_learner_card_policy p where p.project_id=p_project;
     if mapped_status is distinct from (case when body_data->>'type'='재등록' then 'active' else 'inactive' end)
       then raise exception '기관에서 승인한 학적 상태를 선택해 주세요.'; end if;
     perform portal_private.access_lock(p_project,true);
     card:=public.portal_learner_card_manage(p_project,'detail',learner);
     perform public.portal_learner_card_manage(p_project,'edit',learner,jsonb_build_object(
       'revision',card->'revision','personRevision',card->'personRevision','ledgerRevision',card->'ledgerRevision',
       'changes',jsonb_build_object('status',body_data->>'applyStatus'),'reason',left(body_data->>'reason',500)));
   end if;
   if row_record.id is null then
    insert into public.portal_education_reviews(id,project_id,learner_id,author,kind,plan_id,program_id,finalized,body,plan_snapshot)
     values(p_id,p_project,learner,actor,requested_kind,selected_plan,selected_program,confirmed,body_data,snapshot);
    insert into public.portal_education_review_events(review_id,actor,event) values(p_id,actor,'create');
   else
    insert into public.portal_education_review_events(review_id,actor,event,previous) values(p_id,actor,'edit',jsonb_build_object('revision',row_record.revision,'body',row_record.body));
    update public.portal_education_reviews r set revision=r.revision+1,finalized=confirmed,body=body_data,updated_at=clock_timestamp() where r.id=p_id;
   end if;
   if confirmed then insert into public.portal_education_review_events(review_id,actor,event) values(p_id,actor,'finalize'); end if;
   return jsonb_build_object('id',p_id);
 end if;

 if p_action='previous' then
   if teacher or learner is null then raise insufficient_privilege; end if;
   return coalesce((select jsonb_agg(x.item order by x.record_day desc) from (
    select r.body->>'date' as record_day,jsonb_build_object('date',r.body->>'date','semester',r.body->>'semester','year',r.body->>'year','direction',r.body->>'direction','plans',r.body->'plans',
      'goals',(select coalesce(jsonb_agg(jsonb_build_object('title',g->>'title','result',r.body->'goals'->(g->>'id')->>'result')),'[]')
       from jsonb_array_elements(r.plan_snapshot->'goals') g)) item
    from public.portal_education_reviews r where r.project_id=p_project and r.learner_id=learner and r.kind='evaluation' and r.finalized
    order by r.body->>'date' desc limit 5
   ) x),'[]');
 end if;
 if p_action='context' then
   if teacher or learner is null then raise insufficient_privilege; end if;
   selected_plan:=nullif(p_data->>'planId','')::uuid;
   if selected_plan is not null and not exists(select 1 from public.portal_education_support_plans g where g.project_id=p_project and g.learner_id=learner and g.id=selected_plan) then raise insufficient_privilege; end if;
   start_date:=nullif(p_data->>'from','')::date;
   end_date:=nullif(p_data->>'to','')::date;
   return jsonb_build_object(
    'statuses',case when exists(select 1 from public.portal_learner_card_staff g where g.project_id=p_project and g.user_id=actor and g.can_edit and g.private_read)
       and coalesce(portal_private.access_can(p_project,'learners','write'),false) then coalesce((select p.status_map from public.portal_learner_card_policy p where p.project_id=p_project),'{}') else '{}' end,
    'teaching',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'date',r.body->>'date','label',g.data->>'title','details',jsonb_build_array(r.body->>'courseReview',r.body->>'staffSupport',r.body->>'evaluationNote')) order by r.body->>'date' desc)
      from public.portal_education_reviews r join public.portal_operations_records g on g.project_id=r.project_id and g.entity='program' and g.id=r.program_id
      where r.project_id=p_project and r.learner_id=learner and r.kind='teaching' and r.finalized),'[]'),
    'initial',(select jsonb_strip_nulls(jsonb_build_object('date',c.sections->'basic'->>'date','strengths',c.sections->'professional'->>'strengths','goal',f.sections->'goals'->>'agreed','support',f.sections->'synthesis'->>'support'))
      from public.portal_learner_registrations n join public.portal_initial_counseling c on c.waitlist_id=n.waitlist_id and c.created_by=actor
      left join public.portal_counseling_outcomes f on f.counseling_id=c.id
      where n.project_id=p_project and n.learner_id=learner and portal_private.consent_state(p_project,n.waitlist_id)->'privacy'->>'accepted'='true' order by c.created_at desc limit 1),
    'progress',coalesce((select jsonb_agg(e.data order by e.at desc) from public.portal_education_support_events e where e.plan_id=selected_plan and e.action='progress'),'[]'),
    'journals',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'date',j.body->>'date','label',j.body->>'type') order by j.body->>'date' desc)
      from public.portal_counseling_journals j where j.project_id=p_project and j.learner_id=learner),'[]'),
    'linked',coalesce((select jsonb_agg(jsonb_build_object('id',coalesce(j.id,o.id),'goal',l.goal_title,
      'label',case when j.id is not null then '상담일지' else '행동관찰일지' end,'date',coalesce(j.body->>'date',o.observed_on::text),
      'details',coalesce(j.body->'results',o.body->'reaction','[]')) order by coalesce(j.body->>'date',o.observed_on::text) desc)
      from public.portal_education_support_links l left join public.portal_counseling_journals j on j.id=l.journal_id
      left join public.portal_behavior_observations o on o.id=l.observation_id where l.plan_id=selected_plan),'[]'),
    'documents',case when exists(select 1 from public.portal_memberships m where m.project_id=p_project and m.user_id=actor and m.role in ('coordinator','developer','reviewer'))
      then coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'label',d.filename,'date',d.updated_at::date) order by d.updated_at desc)
        from public.portal_documents d where d.project_id=p_project),'[]') else '[]' end,
    'attendance',case when coalesce(portal_private.access_can(p_project,'enrollments','read'),false) then coalesce((
     select jsonb_agg(jsonb_build_object('id','attendance:'||a.program_id::text||':'||a.session_date::text,'date',a.session_date,'label',g.data->>'title','mark',a.marks->>e.id::text) order by a.session_date desc)
     from public.portal_attendance_sessions a join public.portal_operations_records e on e.project_id=a.project_id and e.entity='enrollment' and e.data->>'programId'=a.program_id::text
     join public.portal_operations_records g on g.project_id=a.project_id and g.entity='program' and g.id=a.program_id
     where a.project_id=p_project and a.confirmed and a.session_date between start_date and end_date and e.data->>'learnerId'=learner::text and a.marks ? e.id::text
    ),'[]') else '[]' end);
 end if;
 if p_action in ('open','print','semester_print') then
   if p_action<>'semester_print' and not coalesce(case when teacher then row_record.kind='teaching' and row_record.author=actor
        and portal_private.behavior_class_access(p_project,actor,row_record.learner_id,row_record.program_id,true)
        else row_record.kind<>'follow' or staff.can_deep_assess end,false) then raise insufficient_privilege; end if;
   if p_action='semester_print' and (p_data->>'year' is null or nullif(p_data->>'semester','') is null) then raise exception '출력할 학기를 선택해 주세요.'; end if;
   with visible as (
     select r.* from public.portal_education_reviews r where r.project_id=p_project
      and (case when p_action='semester_print' then r.kind='evaluation' and r.finalized and r.body->>'year'=p_data->>'year'
       and r.body->>'semester'=p_data->>'semester' and portal_private.journal_assigned(p_project,r.learner_id,actor)
       and (learner is null or r.learner_id=learner) else r.id=p_id end)
   ), audit as (
     insert into public.portal_education_review_events(review_id,actor,event) select v.id,actor,p_action from visible v
   )
   select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'kind',v.kind,'learnerId',v.learner_id,'planId',v.plan_id,'programId',v.program_id,'program',(select g.data->>'title' from public.portal_operations_records g where g.project_id=v.project_id and g.entity='program' and g.id=v.program_id),'revision',v.revision,
     'finalized',v.finalized,'body',v.body,'snapshot',v.plan_snapshot,'name',l.data->>'name','number',l.data->>'institutionNumber',
     'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),
     'linkedRecord',case when v.kind='follow' then (
       select jsonb_build_object('date',j.body->>'date','label',j.body->>'type') from public.portal_counseling_journals j
       where j.id::text=v.body->>'journalId' and j.learner_id=v.learner_id and j.project_id=v.project_id
     ) when v.kind='lifecycle' then (
       select jsonb_build_object('date',r.body->>'date','label',r.body->>'type') from public.portal_education_reviews r
       where r.id::text=v.body->>'lastEvaluation' and r.learner_id=v.learner_id and r.project_id=v.project_id
     ) end,
     'history',case when p_action='open' then coalesce((select jsonb_agg(jsonb_build_object('at',e.at,'previous',e.previous,'event',e.event) order by e.id desc)
       from public.portal_education_review_events e where e.review_id=v.id and e.event in ('edit','finalize')),'[]') else '[]' end
   ) order by l.data->>'name',v.updated_at desc),'[]') into result
   from visible v join public.portal_operations_records l on l.project_id=v.project_id and l.entity='learner' and l.id=v.learner_id
   left join auth.users u on u.id=v.author;
   return case when p_action='semester_print' then result else result->0 end;
 end if;

 return jsonb_build_object('teacher',teacher,'canEdit',teacher or staff.can_edit,'canFollow',not teacher and staff.can_deep_assess,'canPrint',print_ok,
  'staffName',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=actor),
  'learners',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.data->>'name','number',l.data->>'institutionNumber') order by l.data->>'name')
   from public.portal_operations_records l where l.project_id=p_project and l.entity='learner' and (learner is null or l.id=learner)
     and case when teacher then exists(select 1 from public.portal_operations_records e where e.project_id=p_project and e.entity='enrollment' and e.data->>'learnerId'=l.id::text
        and portal_private.behavior_class_access(p_project,actor,l.id,(e.data->>'programId')::uuid,true)) else portal_private.journal_assigned(p_project,l.id,actor) end),'[]'),
  'programs',coalesce((select jsonb_agg(distinct jsonb_build_object('learnerId',e.data->>'learnerId','id',g.id,'name',g.data->>'title'))
    from public.portal_operations_records e join public.portal_operations_records g on g.project_id=e.project_id and g.entity='program' and g.id::text=e.data->>'programId'
    where e.project_id=p_project and e.entity='enrollment' and e.data->>'status'='active' and (learner is null or e.data->>'learnerId'=learner::text)
     and case when teacher then portal_private.behavior_class_access(p_project,actor,(e.data->>'learnerId')::uuid,g.id,true)
       else coalesce(portal_private.access_can(p_project,'enrollments','read'),false) and portal_private.journal_assigned(p_project,(e.data->>'learnerId')::uuid,actor) end),'[]'),
  'plans',case when teacher then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'learnerId',g.learner_id,'semester',g.semester,
    'revision',g.revision,'situation',g.situation,'goals',g.goals,'from',g.starts_on,'to',g.ends_on) order by g.starts_on desc)
    from public.portal_education_support_plans g where g.project_id=p_project and (learner is null or g.learner_id=learner)
    and portal_private.journal_assigned(p_project,g.learner_id,actor)),'[]') end,
  'rows',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.id,'learnerId',r.learner_id,'kind',r.kind,'finalized',r.finalized,'planId',r.plan_id,
    'date',r.body->>'date','year',r.body->>'year','semester',r.body->>'semester','type',r.body->>'type','next',r.body->>'next','state',r.body->>'followState','needsFollow',r.body->>'needsFollow')) order by r.body->>'date' desc,r.updated_at desc)
    from public.portal_education_reviews r where r.project_id=p_project and (learner is null or r.learner_id=learner)
      and case when teacher then r.kind='teaching' and r.author=actor and portal_private.behavior_class_access(p_project,actor,r.learner_id,r.program_id,true)
        else portal_private.journal_assigned(p_project,r.learner_id,actor) and (r.kind<>'follow' or staff.can_deep_assess) end),'[]'));
end;
$$;
revoke all on function public.portal_education_review_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_education_review_manage(uuid,text,uuid,jsonb) to authenticated;
