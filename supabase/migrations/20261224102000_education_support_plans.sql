create table public.portal_education_support_plans (
 id uuid primary key,
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 staff_id uuid not null references auth.users(id),
 semester text not null,
 starts_on date not null,
 ends_on date not null,
 review_on date,
 situation text not null,
 goals jsonb not null,
 revision integer not null default 1,
 updated_at timestamptz not null default now()
);
create index education_support_plans_learner on public.portal_education_support_plans(project_id,learner_id,starts_on desc);
create table public.portal_education_support_events (
 id bigint generated always as identity primary key,
 plan_id uuid not null references public.portal_education_support_plans(id),
 actor uuid not null references auth.users(id),
 at timestamptz not null default now(),
 action text not null,
 data jsonb
);
create index education_support_events_plan on public.portal_education_support_events(plan_id,id desc);
create table public.portal_education_support_links (
 plan_id uuid references public.portal_education_support_plans(id),
 goal_id uuid not null,
 goal_title text not null,
 journal_id uuid references public.portal_counseling_journals(id),
 observation_id uuid references public.portal_behavior_observations(id),
 linked_at timestamptz not null default now(),
 linked_by uuid not null references auth.users(id),
 check (num_nonnulls(journal_id,observation_id)=1),
 unique (plan_id,goal_id,journal_id),
 unique (plan_id,goal_id,observation_id)
);
alter table public.portal_education_support_plans enable row level security;
alter table public.portal_education_support_events enable row level security;
alter table public.portal_education_support_links enable row level security;
revoke all on public.portal_education_support_plans,public.portal_education_support_events,public.portal_education_support_links from public,anon,authenticated;

create function public.portal_education_support_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 grant_row public.portal_counseling_staff;
 plan public.portal_education_support_plans;
 learner uuid:=nullif(p_data->>'learnerId','')::uuid;
 assigned uuid;
 goal uuid;
 source_id uuid;
 title text;
 kind text;
 starts date;
 ends date;
 review date;
 area_names constant text[]:=array['교육 참여 및 규칙적인 생활','일상생활 및 자기관리','정서적 안정','사회적 관계','의사소통 및 자기결정','기초문해 및 수리','디지털 활용','신체활동 및 건강','문화 및 여가','직업역량 및 지역사회 참여','기타 개별 목표'];
 outcomes constant text[]:=array['긍정적인 변화가 확인됨','현재 상태를 안정적으로 유지함','지속적인 지원이 필요함','지원방법 조정이 필요함','목표 변경이 필요함','현재 평가하기 어려움'];
begin
 if not coalesce(portal_private.access_verified(actor),false) or coalesce(portal_private.access_instructor_active(p_project),false)
   or not (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false))
   or not coalesce(portal_private.access_can(p_project,'learners','read'),false) then raise insufficient_privilege; end if;
 select * into grant_row from public.portal_counseling_staff g where g.project_id=p_project and g.user_id=actor;
 if not found then raise insufficient_privilege; end if;
 if p_action is null or p_action not in ('list','choices','reference','open','save','link','progress','print')
    or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>160000 then raise exception '교육지원계획 요청을 확인해 주세요.'; end if;
 if p_action in ('open','save','link','progress','print') then
   if p_id is null then raise exception '계획을 선택해 주세요.'; end if;
   select * into plan from public.portal_education_support_plans p where p.project_id=p_project and p.id=p_id for update;
   if not found and p_action<>'save' then raise insufficient_privilege; end if;
   if plan.id is not null and learner is not null and learner<>plan.learner_id then raise insufficient_privilege; end if;
   learner:=coalesce(plan.learner_id,learner);
 end if;
 if (learner is null and p_action<>'list') or (learner is not null and not coalesce(portal_private.journal_assigned(p_project,learner,actor),false)) then raise insufficient_privilege; end if;
 if p_action in ('save','progress','link') and not grant_row.can_edit then raise insufficient_privilege; end if;
 if p_action='print' and not exists(select 1 from public.portal_waitlist_staff g where g.project_id=p_project and g.user_id=actor and g.can_print and g.private_read) then raise insufficient_privilege; end if;

 if p_action='save' then
   if p_data->>'revision' is distinct from coalesce(plan.revision,0)::text then raise exception '다른 직원이 수정했습니다. 계획을 다시 열어 주세요.'; end if;
   assigned:=coalesce(nullif(p_data->>'staffId','')::uuid,actor);
   if not coalesce(portal_private.journal_assigned(p_project,learner,assigned),false)
      or not exists(select 1 from public.portal_counseling_staff g where g.project_id=p_project and g.user_id=assigned)
      then raise exception '담당 학습자에 배정된 직원을 선택해 주세요.'; end if;
   starts:=nullif(p_data->>'start','')::date;
   ends:=nullif(p_data->>'end','')::date;
   review:=nullif(p_data->>'review','')::date;
   if starts is null or ends is null or starts>ends or nullif(btrim(p_data->>'semester'),'') is null or length(p_data->>'semester')>80
      or nullif(btrim(p_data->>'situation'),'') is null or length(p_data->>'situation')>2000 then raise exception '학기, 적용 기간과 현재 상황을 확인해 주세요.'; end if;
   if jsonb_typeof(p_data->'goals') is distinct from 'array' then raise exception '목표를 추가해 주세요.'; end if;
   if jsonb_array_length(p_data->'goals')=0 or exists(
      select 1 from jsonb_array_elements(p_data->'goals') g where
        jsonb_typeof(g) is distinct from 'object' or not coalesce(g->>'area'=any(area_names),false)
        or nullif(btrim(g->>'title'),'') is null or length(g->>'title')>500
        or nullif(btrim(g->>'support'),'') is null or length(g->>'support')>1000
        or not coalesce(g->>'id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',false)
   ) or (select count(distinct g->>'id') from jsonb_array_elements(p_data->'goals') g)<>jsonb_array_length(p_data->'goals')
   then raise exception '각 목표의 영역, 목표 문장과 지원방법을 확인해 주세요.'; end if;
   if plan.id is null then
     insert into public.portal_education_support_plans(id,project_id,learner_id,staff_id,semester,starts_on,ends_on,review_on,situation,goals)
      values(p_id,p_project,learner,assigned,btrim(p_data->>'semester'),starts,ends,review,btrim(p_data->>'situation'),p_data->'goals');
     insert into public.portal_education_support_events(plan_id,actor,action) values(p_id,actor,'create');
   else
     insert into public.portal_education_support_events(plan_id,actor,action,data)
       values(p_id,actor,'edit',jsonb_build_object('before',to_jsonb(plan),'previousStaff',(select coalesce(raw_user_meta_data->>'display_name',email) from auth.users where id=plan.staff_id)));
     update public.portal_education_support_plans p set staff_id=assigned,semester=btrim(p_data->>'semester'),starts_on=starts,ends_on=ends,review_on=review,
       situation=btrim(p_data->>'situation'),goals=p_data->'goals',revision=p.revision+1,updated_at=clock_timestamp() where p.id=p_id;
   end if;
   return jsonb_build_object('id',p_id);
 end if;
 if p_action='link' then
   goal:=(p_data->>'goalId')::uuid;
   select g->>'title' into title from jsonb_array_elements(plan.goals) g where g->>'id'=goal::text;
   if not found then raise exception '현재 계획의 목표를 선택해 주세요.'; end if;
   kind:=p_data->>'kind';
   source_id:=(p_data->>'sourceId')::uuid;
   if kind='journal' and exists(select 1 from public.portal_counseling_journals j where j.id=source_id and j.learner_id=learner and j.project_id=p_project) then
     insert into public.portal_education_support_links(plan_id,goal_id,goal_title,journal_id,linked_by) values(p_id,goal,title,source_id,actor) on conflict do nothing;
   elsif kind='observation' and exists(select 1 from public.portal_behavior_observations o where o.id=source_id and o.learner_id=learner and o.project_id=p_project) then
     insert into public.portal_education_support_links(plan_id,goal_id,goal_title,observation_id,linked_by) values(p_id,goal,title,source_id,actor) on conflict do nothing;
   else raise insufficient_privilege; end if;
   return '{}'::jsonb;
 end if;
 if p_action='progress' then
   if not coalesce(p_data->>'outcome'=any(outcomes),false) or length(coalesce(p_data->>'note',''))>1500 or length(coalesce(p_data->>'direction',''))>1500
    or nullif(p_data->>'date','') is null then raise exception '경과 점검일과 평가를 확인해 주세요.'; end if;
   insert into public.portal_education_support_events(plan_id,actor,action,data) values(p_id,actor,'progress',
      jsonb_build_object('date',(p_data->>'date')::date,'outcome',p_data->>'outcome','note',p_data->>'note','direction',p_data->>'direction'));
   return '{}'::jsonb;
 end if;
 if p_action='list' then
   return jsonb_build_object('canEdit',grant_row.can_edit,'canPrint',exists(select 1 from public.portal_waitlist_staff g where g.project_id=p_project and g.user_id=actor and g.can_print and g.private_read),
    'learners',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.data->>'name') order by l.data->>'name') from public.portal_operations_records l
      where l.project_id=p_project and l.entity='learner' and (learner is null or l.id=learner) and portal_private.journal_assigned(p_project,l.id,actor)),'[]'),
    'plans',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'learnerId',p.learner_id,'name',l.data->>'name','semester',p.semester,'start',p.starts_on,'end',p.ends_on,'review',p.review_on) order by p.starts_on desc,p.updated_at desc)
      from public.portal_education_support_plans p join public.portal_operations_records l on l.project_id=p.project_id and l.entity='learner' and l.id=p.learner_id
      where p.project_id=p_project and (learner is null or p.learner_id=learner) and portal_private.journal_assigned(p_project,p.learner_id,actor)),'[]'));
 end if;
 if p_action='choices' then
   return jsonb_build_object('canEdit',grant_row.can_edit,'goals',coalesce((
     select jsonb_agg(jsonb_build_object('planId',p.id,'semester',p.semester,'goalId',g->>'id','title',g->>'title') order by p.starts_on desc,p.updated_at desc,g->>'title')
     from public.portal_education_support_plans p cross join lateral jsonb_array_elements(p.goals) g where p.project_id=p_project and p.learner_id=learner),'[]'),
     'links',coalesce((select jsonb_agg(jsonb_build_object('planId',x.plan_id,'goalId',x.goal_id,'title',x.goal_title,'semester',p.semester) order by x.linked_at desc)
      from public.portal_education_support_links x join public.portal_education_support_plans p on p.id=x.plan_id
      where p.project_id=p_project and p.learner_id=learner and ((p_data->>'kind'='journal' and x.journal_id::text=p_data->>'sourceId') or
        (p_data->>'kind'='observation' and x.observation_id::text=p_data->>'sourceId'))),'[]'));
 end if;
 if p_action='reference' then
    return jsonb_build_object('staff',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',coalesce(u.raw_user_meta_data->>'display_name',u.email)))
      from public.portal_counseling_staff g join auth.users u on u.id=g.user_id where g.project_id=p_project and portal_private.journal_assigned(p_project,learner,u.id)),'[]'),
      'initial',coalesce((select jsonb_strip_nulls(jsonb_build_object(
        'strengths',coalesce(nullif(f.sections->'synthesis'->>'strengths',''),nullif(c.sections->'professional'->>'strengths',''),c.sections->'strengths'->>'goodAt'),
        'interests',coalesce(nullif(to_jsonb(c.sections->'professional'->>'interests'),'""'::jsonb),c.sections->'strengths'->'interests'),
        'needs',coalesce(nullif(f.sections->'synthesis'->>'needs',''),nullif(f.sections->'goals'->>'learner',''),c.sections->'motivation'->>'learn'),
        'daily',case when grant_row.can_deep_assess and cs->'sensitive'->'choices'->>'daily'='yes' then coalesce(d.sections->'daily'->>'dailySupport',f.sections->'synthesis'->>'current') end,
        'social',case when grant_row.can_deep_assess and cs->'sensitive'->'choices'->>'emotional'='yes' then f.sections->'synthesis'->>'emotional' end,
        'support',coalesce(nullif(f.sections->'synthesis'->>'methods',''),nullif(f.sections->'synthesis'->>'support',''),f.sections->'goals'->>'support')
      )) from public.portal_learner_registrations n
      join public.portal_initial_counseling c on c.waitlist_id=n.waitlist_id and c.created_by=actor
      left join public.portal_counseling_outcomes f on f.counseling_id=c.id
      left join public.portal_counseling_deep_assessments d on d.counseling_id=c.id
      cross join lateral portal_private.consent_state(p_project,n.waitlist_id) cs
      where n.project_id=p_project and n.learner_id=learner and cs->'privacy'->>'accepted'='true' order by c.created_at desc limit 1),'{}'),
      'journals',coalesce((select jsonb_agg(jsonb_build_object('id',j.id,'date',j.body->>'date','label',j.body->>'type') order by j.body->>'date' desc)
        from public.portal_counseling_journals j where j.project_id=p_project and j.learner_id=learner),'[]'),
      'observations',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'date',o.observed_on,'label',o.body->>'mode') order by o.observed_on desc)
        from public.portal_behavior_observations o where o.project_id=p_project and o.learner_id=learner),'[]'));
 end if;
 insert into public.portal_education_support_events(plan_id,actor,action) values(p_id,actor,p_action);
 return jsonb_build_object('plan',to_jsonb(plan),
   'name',(select l.data->>'name' from public.portal_operations_records l where l.project_id=p_project and l.entity='learner' and l.id=learner),
   'staff',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=plan.staff_id),
   'progress',coalesce((select jsonb_agg(e.data||jsonb_build_object('id',e.id,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email)) order by e.data->>'date' desc,e.id desc)
     from public.portal_education_support_events e join auth.users u on u.id=e.actor where e.plan_id=p_id and e.action='progress'),'[]'),
   'history',case when p_action='open' then coalesce((select jsonb_agg(e.data||jsonb_build_object('at',e.at,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email)) order by e.id desc)
     from public.portal_education_support_events e join auth.users u on u.id=e.actor where e.plan_id=p_id and e.action='edit'),'[]') else '[]'::jsonb end,
   'links',case when p_action='open' then coalesce((select jsonb_agg(jsonb_build_object('date',coalesce(j.body->>'date',o.observed_on::text),'goal',x.goal_title,
      'label',case when j.id is not null then '상담일지' else '행동관찰일지' end,'details',coalesce(j.body->'results',o.body->'reaction','[]'))
      order by x.linked_at desc)
      from public.portal_education_support_links x left join public.portal_counseling_journals j on j.id=x.journal_id
      left join public.portal_behavior_observations o on o.id=x.observation_id where x.plan_id=p_id),'[]') else '[]'::jsonb end,
   'attendance',case when p_action='open' and coalesce(portal_private.access_can(p_project,'enrollments','read'),false) then coalesce((
     select jsonb_agg(jsonb_build_object('date',a.session_date,'program',p.data->>'title','mark',a.marks->>e.id::text) order by a.session_date desc)
     from public.portal_attendance_sessions a join public.portal_operations_records e on e.project_id=a.project_id and e.entity='enrollment' and e.data->>'programId'=a.program_id::text
     join public.portal_operations_records p on p.project_id=a.project_id and p.entity='program' and p.id=a.program_id
     where a.project_id=p_project and a.confirmed and a.session_date between plan.starts_on and plan.ends_on
       and e.data->>'learnerId'=learner::text and a.marks ? e.id::text),'[]') else null end);
end;
$$;
revoke all on function public.portal_education_support_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_education_support_manage(uuid,text,uuid,jsonb) to authenticated;
