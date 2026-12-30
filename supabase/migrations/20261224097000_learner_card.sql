create table public.portal_learner_card_staff (
 project_id uuid not null references public.portal_projects(id),
 user_id uuid not null references auth.users(id),
 private_read boolean not null default false,
 can_edit boolean not null default false,
 can_register boolean not null default false,
 can_print boolean not null default false,
 primary key(project_id,user_id)
);
create table public.portal_learner_card_policy (
 project_id uuid primary key references public.portal_projects(id),
 academic_year integer not null check(academic_year between 1900 and 2200),
 semester integer not null check(semester in (1,2)),
 require_sensitive boolean not null default false,
 status_map jsonb not null default '{}',
 approved_by uuid not null references auth.users(id),
 approved_at timestamptz not null default now()
);
create table public.portal_learner_registrations (
 waitlist_id uuid primary key references public.portal_waitlist_applications(id),
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 registered_at timestamptz not null default clock_timestamp(),
 academic_year integer not null,
 semester integer not null,
 staff_id uuid not null references auth.users(id),
 confirmed_by uuid not null references auth.users(id),
 checklist jsonb not null
);
create index learner_registration_identity on public.portal_learner_registrations(project_id,learner_id,registered_at desc);
create table public.portal_learner_card_updates (
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 revision integer not null,
 data jsonb not null default '{}',
 primary key(project_id,learner_id)
);
create table public.portal_learner_card_events (
 id bigint generated always as identity primary key,
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid,
 actor uuid not null references auth.users(id),
 action text not null,
 data jsonb not null default '{}',
 at timestamptz not null default clock_timestamp()
);
create table public.portal_learner_card_notices (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid not null,
 kind text not null,
 message text not null,
 starts_on date not null,
 ends_on date not null,
 author uuid not null references auth.users(id),
 modified_at timestamptz not null default clock_timestamp(),
 check(ends_on>=starts_on)
);
create table public.portal_learner_card_notice_checks (
 notice_id uuid not null references public.portal_learner_card_notices(id),
 staff_id uuid not null references auth.users(id),
 checked_at timestamptz not null default clock_timestamp(),
 primary key(notice_id,staff_id)
);
alter table public.portal_learner_card_notices enable row level security;
alter table public.portal_learner_card_notice_checks enable row level security;
revoke all on public.portal_learner_card_notices,public.portal_learner_card_notice_checks from public,anon,authenticated;
create index learner_notice_lookup on public.portal_learner_card_notices(project_id,learner_id,starts_on,ends_on);
create index learner_card_events_lookup on public.portal_learner_card_events(project_id,learner_id,at desc);
alter table public.portal_learner_card_staff enable row level security;
alter table public.portal_learner_card_policy enable row level security;
alter table public.portal_learner_registrations enable row level security;
alter table public.portal_learner_card_updates enable row level security;
alter table public.portal_learner_card_events enable row level security;
revoke all on public.portal_learner_card_staff,public.portal_learner_card_policy,public.portal_learner_registrations,public.portal_learner_card_updates,public.portal_learner_card_events from public,anon,authenticated;

create function portal_private.learner_card_readiness(p_project uuid,p_waitlist uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('application',w.submitted_at is not null,'registration',r.submitted_at is not null and r.status<>'신청 취소',
 'documents',coalesce(r.submitted_at is not null and rp.project_id is not null
    and not exists(select 1 from unnest(rp.required_documents) d where coalesce(r.documents->d->>'state','') not in ('제출','확인')),false),
 'privacy',coalesce(c->'privacy'->>'accepted'='true',false),
 'sensitive',coalesce(not p.require_sensitive or c->'sensitive'->>'accepted'='true',false),
 'sensitiveRequired',coalesce(p.require_sensitive,false),
 'counseling',coalesce(f.completed_at is not null,false),
 'synthesis',coalesce(exists(select 1 from jsonb_each_text(f.sections->'synthesis') q where nullif(trim(q.value),'') is not null),false),
 'review',coalesce(f.status='담당자 검토 완료',false),'term',p.project_id is not null)
 from public.portal_waitlist_applications w
 left join public.portal_registration_applications r on r.waitlist_id=w.id
 left join public.portal_registration_policy rp on rp.project_id=w.project_id
 left join public.portal_learner_card_policy p on p.project_id=w.project_id
 left join lateral (select o.* from public.portal_initial_counseling n left join public.portal_counseling_outcomes o on o.counseling_id=n.id where n.waitlist_id=w.id order by n.created_at desc,n.id desc limit 1) f on true
 cross join lateral portal_private.consent_state(p_project,p_waitlist) c
 where w.project_id=p_project and w.id=p_waitlist
$$;

create function public.portal_learner_card_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid();
 access_row public.portal_learner_card_staff;
 settings public.portal_learner_card_policy;
 w public.portal_waitlist_applications;
 r public.portal_registration_applications;
 enrollment public.portal_learner_registrations;
 ledger public.portal_operations_records;
 person public.portal_people_records;
 updates public.portal_learner_card_updates;
 identity_id uuid;
 staff_id uuid;
 checklist jsonb;
 profile jsonb;
 current_data jsonb;
 edit_data jsonb;
 tab_name text;
 new_status text;
 prior_status text;
 person_origin jsonb;
 private_ok boolean;
 enroll_ok boolean;
 answer jsonb;
 notice public.portal_learner_card_notices;
 selected_notice_id uuid;
 local_day date:=(now() at time zone 'Asia/Seoul')::date;
begin
 if not coalesce(portal_private.access_verified(actor_id),false) or (coalesce(portal_private.access_instructor_active(p_project),false) and not coalesce(portal_private.access_admin(p_project),false)) or not
 (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false)) then
   raise exception '학습자 통합카드 접근 권한이 없습니다.' using errcode='42501';
 end if;
 select * into access_row from public.portal_learner_card_staff where project_id=p_project and user_id=actor_id;
 if not found or not coalesce(portal_private.access_can(p_project,'learners','read'),false) then raise exception '학습자 통합카드 조회 권한이 없습니다.' using errcode='42501'; end if;
 if coalesce(p_action,'') not in ('list','candidates','check','register','detail','edit','print','notice','ack') or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>50000 then raise exception '요청을 확인해 주세요.'; end if;
 if p_action in ('candidates','check','register') and not (access_row.can_register and access_row.private_read and coalesce(portal_private.access_can(p_project,'learners','write'),false))
 then raise exception '정식 등록 권한이 없습니다.' using errcode='42501'; end if;
 if p_action in ('edit','notice') and not (access_row.can_edit and access_row.private_read and coalesce(portal_private.access_can(p_project,'learners','write'),false))
 then raise exception '정보 수정 권한이 없습니다.' using errcode='42501'; end if;
 if p_action='print' and not (access_row.can_print and access_row.private_read) then raise exception '출력 권한이 없습니다.' using errcode='42501'; end if;
 enroll_ok:=coalesce(portal_private.access_can(p_project,'enrollments','read') and portal_private.access_can(p_project,'programs','read'),false);
 select * into settings from public.portal_learner_card_policy where project_id=p_project;
 if p_action in ('register','edit','notice') then perform portal_private.access_lock(p_project,true); end if;
 if p_action='list' then
   insert into public.portal_learner_card_events(project_id,actor,action) values(p_project,actor_id,p_action);
   return jsonb_build_object('canRegister',access_row.can_register and access_row.private_read and portal_private.access_can(p_project,'learners','write'),
   'rows',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'number',q.data->>'institutionNumber','name',q.data->>'name',
      'birthDate',case when access_row.private_read then person_data.data->>'birthDate' end,
      'disability',case when access_row.private_read and portal_private.registration_disability_allowed(p_project,reg.waitlist_id,w0.answers) then r0.answers->>'disability' end,
      'year',reg.academic_year,'semester',reg.semester,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),
      'status',coalesce(ext.data->>'status',q.data->>'status'),'recent',latest.counseled_on,'programs',courses.items)
      order by q.data->>'name',q.id)
    from public.portal_operations_records q
    left join public.portal_people_records person_data on person_data.project_id=q.project_id and person_data.id=q.id and person_data.kind='learner'
    left join public.portal_learner_card_updates ext on ext.project_id=q.project_id and ext.learner_id=q.id
    left join lateral (select x.* from public.portal_learner_registrations x where x.project_id=q.project_id and x.learner_id=q.id order by x.registered_at desc,x.waitlist_id limit 1) reg on true
    left join public.portal_waitlist_applications w0 on w0.id=reg.waitlist_id
    left join public.portal_registration_applications r0 on r0.waitlist_id=reg.waitlist_id
    left join auth.users u on u.id=coalesce((ext.data->>'staffId')::uuid,reg.staff_id)
    left join lateral (select max(c.sections->'basic'->>'date') as counseled_on from public.portal_initial_counseling c where c.waitlist_id=reg.waitlist_id) latest on true
    left join lateral (select coalesce(jsonb_agg(distinct jsonb_build_object('id',o.id,'title',o.data->>'title','day',o.data->'weekday')),'[]') items
      from public.portal_operations_records e join public.portal_operations_records o on o.project_id=e.project_id and o.entity='program' and o.id::text=e.data->>'programId'
      where enroll_ok and e.project_id=q.project_id and e.entity='enrollment' and e.data->>'learnerId'=q.id::text and e.data->>'status'='active'
        and o.data->>'active'='true' and (settings.project_id is null or (o.data->>'academicYear'=settings.academic_year::text and o.data->>'semester'=settings.semester::text))
        and (nullif(e.data->>'assignedFrom','') is null or e.data->>'assignedFrom'<=(now() at time zone 'Asia/Seoul')::date::text)
        and (nullif(e.data->>'assignedTo','') is null or e.data->>'assignedTo'>=(now() at time zone 'Asia/Seoul')::date::text)) courses on true
    where q.project_id=p_project and q.entity='learner' and not portal_private.access_person_deleted(q.project_id,q.id)),'[]'));
 end if;
 if p_action='candidates' then
   insert into public.portal_learner_card_events(project_id,actor,action) values(p_project,actor_id,p_action);
   return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',b.answers->>'name') order by a.submitted_at)
    from public.portal_waitlist_applications a join public.portal_registration_applications b on b.waitlist_id=a.id
    where a.project_id=p_project and a.submitted_at is not null and b.submitted_at is not null and b.status<>'신청 취소'
      and exists(select 1 from public.portal_initial_counseling c join public.portal_counseling_outcomes f on f.counseling_id=c.id where c.waitlist_id=a.id and f.completed_at is not null)
      and not exists(select 1 from public.portal_learner_registrations n where n.waitlist_id=a.id)),'[]');
 end if;
 if p_action in ('check','register') then
   select * into w from public.portal_waitlist_applications where project_id=p_project and id=p_id and submitted_at is not null for update;
   if not found then raise exception '신청을 찾을 수 없습니다.'; end if;
   select * into enrollment from public.portal_learner_registrations where waitlist_id=w.id;
   if found then return jsonb_build_object('learnerId',enrollment.learner_id,'registered',true); end if;
   select * into r from public.portal_registration_applications where waitlist_id=w.id and submitted_at is not null and status<>'신청 취소' for update;
   if not found then raise exception '제출된 등록원서가 필요합니다.'; end if;
   checklist:=portal_private.learner_card_readiness(p_project,w.id);
   if p_action='check' then
     insert into public.portal_learner_card_events(project_id,actor,action,data) values(p_project,actor_id,'check',jsonb_build_object('waitlistId',w.id));
     return jsonb_build_object('checklist',checklist,'year',settings.academic_year,'semester',settings.semester,'name',r.answers->>'name','defaultStaff',case when exists(select 1 from public.portal_learner_card_staff x where x.project_id=p_project and x.user_id=r.staff_id) then r.staff_id else actor_id end,
       'staffChoices',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'label',coalesce(nullif(u.raw_user_meta_data->>'display_name',''),u.email)) order by coalesce(u.raw_user_meta_data->>'display_name',u.email))
         from public.portal_learner_card_staff x join auth.users u on u.id=x.user_id where x.project_id=p_project and x.can_register),'[]'));
   end if;
   if coalesce((select e.data->>'status' from public.portal_waitlist_events e where e.application_id=w.id and e.kind in ('status','registration') order by e.id desc limit 1),'')='대기 취소' then raise exception '대기 취소된 신청입니다.'; end if;
   if checklist is null or exists(select 1 from jsonb_each_text(checklist) j where j.key<>'sensitiveRequired' and j.value is distinct from 'true')
     or not(p_data @> '{"will":"yes","support":"yes","review":"yes","identity":"yes"}') then raise exception '등록 전 확인사항을 완료해 주세요.'; end if;
   if p_data->>'year' is distinct from settings.academic_year::text or p_data->>'semester' is distinct from settings.semester::text then raise exception '승인된 등록 학기를 확인해 주세요.'; end if;
   staff_id:=coalesce(nullif(p_data->>'staffId','')::uuid,r.staff_id,actor_id);
   if staff_id<>actor_id and not exists(select 1 from public.portal_learner_card_staff s where s.project_id=p_project and s.user_id=staff_id) then raise exception '담당 직원 ID를 확인해 주세요.'; end if;
   identity_id:=nullif(p_data->>'learnerId','')::uuid;
   if identity_id is null then
     if p_data->>'mode' is distinct from 'new' then raise exception '기존 학습자 연결 여부를 확인해 주세요.'; end if;
     if exists(select 1 from public.portal_operations_records o left join public.portal_people_records pr on pr.project_id=o.project_id and pr.id=o.id
       where o.project_id=p_project and o.entity='learner' and not portal_private.access_person_deleted(o.project_id,o.id)
       and lower(trim(o.data->>'name'))=lower(trim(r.answers->>'name')) and ((nullif(regexp_replace(r.answers->>'phone','[^0-9]','','g'),'') is not null
       and regexp_replace(o.data->>'phone','[^0-9]','','g')=regexp_replace(r.answers->>'phone','[^0-9]','','g'))
       or (nullif(r.answers->>'birthDate','') is not null and pr.data->>'birthDate'=r.answers->>'birthDate'))) then
       raise exception '기존 명부에 확인할 학습자가 있습니다. 본인 확인 후 기존 ID를 연결해 주세요.';
     end if;
     identity_id:=gen_random_uuid();
     person_origin:=jsonb_build_object('name',coalesce(r.answers->>'name',''),'phone',coalesce(r.answers->>'phone',''),'email','',
      'gender',coalesce(r.answers->>'gender',''),'birthDate',coalesce(r.answers->>'birthDate',''),'address',concat_ws(' ',nullif(r.answers->>'city',''),nullif(r.answers->>'town',''),nullif(r.answers->>'address',''),nullif(r.answers->>'addressDetail','')),
      'status','active','guardianName','','guardianPhone','','guardianRelationship','','specialty','','qualifications','','engagementType','unspecified','startDate','','endDate','','notes','','extraValues','{}'::jsonb);
     perform public.portal_people_command(p_project,actor_id,gen_random_uuid(),jsonb_build_object(
        'type','savePerson','id',identity_id,'kind','learner','expectedRevision',0,'expectedBaseRevision',0,'data',person_origin));
   else
     if p_data->>'mode' is distinct from 'existing' then raise exception '기존 학습자 연결을 확인해 주세요.'; end if;
     select * into ledger from public.portal_operations_records o where o.project_id=p_project and o.entity='learner' and o.id=identity_id
       and not portal_private.access_person_deleted(o.project_id,o.id);
     if not found then raise exception '해당 기관의 기존 학습자 ID를 확인해 주세요.'; end if;
     if ledger.data->>'status'='inactive' then
       select * into person from public.portal_people_records where project_id=p_project and id=identity_id and kind='learner';
       person_origin:=(portal_private.people_person(person,ledger)->'data')||'{"status":"active"}'::jsonb;
       perform public.portal_people_command(p_project,actor_id,gen_random_uuid(),jsonb_build_object('type','savePerson','id',identity_id,'kind','learner',
          'expectedRevision',coalesce(person.revision,0),'expectedBaseRevision',ledger.revision,'data',person_origin));
       update public.portal_learner_card_updates u set revision=u.revision+1,data=u.data-'status'
       where u.project_id=p_project and u.learner_id=identity_id and u.data ? 'status';
     end if;
   end if;
   insert into public.portal_learner_registrations(waitlist_id,project_id,learner_id,academic_year,semester,staff_id,confirmed_by,checklist)
   values(w.id,p_project,identity_id,settings.academic_year,settings.semester,staff_id,actor_id,checklist||jsonb_build_object('will',true,'support',true,'finalReview',true,'identity',true));
   select e.data->>'status' into prior_status from public.portal_waitlist_events e where e.application_id=w.id and e.kind in ('status','registration') order by e.id desc limit 1;
   insert into public.portal_waitlist_events(application_id,actor,kind,data) values(w.id,actor_id,'status',
     jsonb_build_object('status','정식 등록 완료','previous',coalesce(prior_status,'대기 중'),'reason','담당 직원 최종 확인'));
   insert into public.portal_learner_card_events(project_id,learner_id,actor,action,data)
     values(p_project,identity_id,actor_id,'register',jsonb_build_object('waitlistId',w.id,'mode',p_data->>'mode','beforeStatus',ledger.data->>'status','afterStatus','active'));
   return jsonb_build_object('learnerId',identity_id,'registered',true);
 end if;
 select * into ledger from public.portal_operations_records o where o.project_id=p_project and o.entity='learner' and o.id=p_id and not portal_private.access_person_deleted(o.project_id,o.id);
 if not found then raise exception '해당 기관의 학습자를 확인해 주세요.'; end if;
 select * into person from public.portal_people_records where project_id=p_project and id=p_id and kind='learner';
 select * into enrollment from public.portal_learner_registrations n where n.project_id=p_project and n.learner_id=p_id order by n.registered_at desc,n.waitlist_id limit 1;
 select * into r from public.portal_registration_applications where waitlist_id=enrollment.waitlist_id;
 select * into w from public.portal_waitlist_applications where id=enrollment.waitlist_id and project_id=p_project;
 select * into updates from public.portal_learner_card_updates where project_id=p_project and learner_id=p_id;
 private_ok:=access_row.private_read;
 current_data:=coalesce(updates.data,'{}');
 if p_action in ('notice','ack') then
   if not private_ok then raise exception '지원 알림의 열람 권한이 없습니다.' using errcode='42501'; end if;
   selected_notice_id:=nullif(p_data->>'noticeId','')::uuid;
   if selected_notice_id is not null then
     select * into notice from public.portal_learner_card_notices n
     where n.id=selected_notice_id and n.project_id=p_project and n.learner_id=p_id for update;
     if not found then raise exception '지원 알림을 확인해 주세요.'; end if;
   end if;
   if p_action='ack' then
     if notice.id is null or local_day not between notice.starts_on and notice.ends_on then raise exception '적용 기간 중인 알림을 확인해 주세요.'; end if;
     insert into public.portal_learner_card_notice_checks(notice_id,staff_id) values(selected_notice_id,actor_id) on conflict do nothing;
     if found then insert into public.portal_learner_card_events(project_id,learner_id,actor,action,data) values(p_project,p_id,actor_id,'ack',jsonb_build_object('noticeId',selected_notice_id)); end if;
   else
     if p_data->>'kind' is null or p_data->>'kind' not in ('응급상황','음식 및 알레르기','이동 지원','의사소통 지원','보조기기','추가 상담','서류 보완','동의서 재확인','기타 교육 지원')
       or coalesce(length(trim(p_data->>'message')),0) not between 1 and 500 or p_data->>'startsOn' is null or p_data->>'endsOn' is null
       or (p_data->>'endsOn')::date < (p_data->>'startsOn')::date then raise exception '알림 종류, 내용 및 적용 기간을 확인해 주세요.'; end if;
     if notice.id is null then
       insert into public.portal_learner_card_notices(project_id,learner_id,kind,message,starts_on,ends_on,author)
       values(p_project,p_id,p_data->>'kind',trim(p_data->>'message'),(p_data->>'startsOn')::date,(p_data->>'endsOn')::date,actor_id)
       returning id into selected_notice_id;
     else
       if p_data->>'expectedModified' is distinct from to_jsonb(notice.modified_at)#>>'{}' then raise exception '알림을 다시 열어 변경 내용을 확인해 주세요.'; end if;
       update public.portal_learner_card_notices n set kind=p_data->>'kind',message=trim(p_data->>'message'),starts_on=(p_data->>'startsOn')::date,
        ends_on=(p_data->>'endsOn')::date,modified_at=clock_timestamp() where n.id=selected_notice_id;
       delete from public.portal_learner_card_notice_checks k where k.notice_id=selected_notice_id;
     end if;
     insert into public.portal_learner_card_events(project_id,learner_id,actor,action,data) values(p_project,p_id,actor_id,'notice',
       jsonb_build_object('noticeId',selected_notice_id,'before',to_jsonb(notice),'after',p_data-array['noticeId','expectedModified']));
   end if;
   return jsonb_build_object('saved',true);
 end if;
 if p_action='edit' then
   edit_data:=p_data->'changes';
   if p_data->>'revision' is distinct from coalesce(updates.revision,0)::text or
      p_data->>'personRevision' is distinct from coalesce(person.revision,0)::text or p_data->>'ledgerRevision' is distinct from ledger.revision::text or
      jsonb_typeof(edit_data) is distinct from 'object' or edit_data='{}' or
      exists(select 1 from jsonb_each(edit_data) v where v.key not in ('address','phone','emergency','supporters','staffId','status','supportNote') or
         case when v.key in ('emergency','supporters') then jsonb_typeof(v.value)<>'array' else jsonb_typeof(v.value)<>'string' or length(v.value#>>'{}')>500 end)
     then raise exception '수정 내용을 확인하고 기록을 다시 열어 주세요.'; end if;
   if edit_data ? 'phone' and coalesce(edit_data->>'phone','')<>'' and edit_data->>'phone' !~ '^[0-9 +()-]{8,20}$' then raise exception '연락처를 확인해 주세요.'; end if;
   if edit_data ? 'staffId' and (nullif(edit_data->>'staffId','') is null or not exists(select 1 from public.portal_learner_card_staff x where x.project_id=p_project and x.user_id::text=edit_data->>'staffId')) then raise exception '담당 직원 ID를 확인해 주세요.'; end if;
   if edit_data ? 'status' then
     new_status:=settings.status_map->>(edit_data->>'status');
     if coalesce(new_status,'') not in ('active','inactive') or nullif(trim(p_data->>'reason'),'') is null then raise exception '승인된 학적 상태 및 변경 사유를 확인해 주세요.'; end if;
   end if;
   if edit_data ?| array['emergency','supporters'] and (w.id is null or not exists(select 1 from public.portal_registration_policy rp where rp.project_id=p_project and trim(rp.third_party_notice)<>'')) then
     raise exception '연락인 정보 처리 기준을 확인해 주세요.';
   end if;
   if jsonb_array_length(coalesce(edit_data->'emergency','[]'))>3 or jsonb_array_length(coalesce(edit_data->'supporters','[]'))>40 or
    exists(select 1 from (
      select e,array['name','relationship','phone','live'] keys from jsonb_array_elements(coalesce(edit_data->'emergency','[]')) e
      union all select e,array['name','phone','agency','days','times','accompany','needs'] from jsonb_array_elements(coalesce(edit_data->'supporters','[]')) e
    ) contact where case when jsonb_typeof(e)<>'object' then true else exists(
      select 1 from jsonb_each(e) a where not (a.key=any(contact.keys)) or jsonb_typeof(a.value)<>'string' or length(a.value#>>'{}')>500
       or (a.key='phone' and a.value#>>'{}'<>'' and a.value#>>'{}' !~ '^[0-9 +()-]{8,20}$')) end) then raise exception '연락망 형식을 확인해 주세요.'; end if;
   if edit_data ?| array['address','phone','status'] then
     person_origin:=portal_private.people_person(person,ledger)->'data';
     profile:=person_origin||coalesce((select jsonb_object_agg(key,value) from jsonb_each(edit_data) where key in ('address','phone')),'{}');
     if new_status is not null then profile:=jsonb_set(profile,'{status}',to_jsonb(new_status)); end if;
     perform public.portal_people_command(p_project,actor_id,gen_random_uuid(),jsonb_build_object('type','savePerson','id',p_id,'kind','learner',
       'expectedRevision',coalesce(person.revision,0),'expectedBaseRevision',ledger.revision,'data',profile));
   end if;
   insert into public.portal_learner_card_updates as u(project_id,learner_id,revision,data)
     values(p_project,p_id,1,edit_data-array['address','phone']) on conflict(project_id,learner_id) do update
     set revision=u.revision+1,data=u.data||excluded.data returning * into updates;
   insert into public.portal_learner_card_events(project_id,learner_id,actor,action,data) values(p_project,p_id,actor_id,'edit',
     jsonb_build_object('before',jsonb_build_object('address',person.data->>'address','phone',coalesce(person.data->>'phone',ledger.data->>'phone'),'status',ledger.data->>'status',
       'emergency',r.answers->'emergency','supporters',r.answers->'supporters','staffId',enrollment.staff_id)||current_data,'after',edit_data,'reason',left(p_data->>'reason',500)));
   return jsonb_build_object('saved',true);
 end if;
 tab_name:=coalesce(p_data->>'tab','basic');
 if tab_name not in ('basic','documents','counseling','education','history') then raise exception '표시할 항목을 확인해 주세요.'; end if;
 insert into public.portal_learner_card_events(project_id,learner_id,actor,action,data) values(p_project,p_id,actor_id,p_action,jsonb_build_object('tab',tab_name));
 profile:=jsonb_build_object('id',p_id,'number',ledger.data->>'institutionNumber','name',ledger.data->>'name','status',coalesce(current_data->>'status',ledger.data->>'status'),
   'registeredAt',enrollment.registered_at,'year',enrollment.academic_year,'semester',enrollment.semester,'waitlistId',enrollment.waitlist_id,
   'staffId',case when private_ok then coalesce(current_data->>'staffId',enrollment.staff_id::text) end,
   'staff',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=coalesce((current_data->>'staffId')::uuid,enrollment.staff_id)),
   'revision',coalesce(updates.revision,0),'personRevision',coalesce(person.revision,0),'ledgerRevision',ledger.revision,
   'canEdit',access_row.can_edit and private_ok and portal_private.access_can(p_project,'learners','write'),'canPrint',access_row.can_print and private_ok,
   'statusOptions',coalesce(settings.status_map,'{}'),'printedBy',case when p_action='print' then (select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=actor_id) end);
 if p_action='print' and tab_name='counseling' and p_data->>'variant' is distinct from 'summary' then
   raise exception '초기상담 전문 출력은 상담 기록에서 진행해 주세요.';
 end if;
 if tab_name='basic' and private_ok then
   answer:=coalesce((select jsonb_object_agg(key,value) from jsonb_each(coalesce(r.answers,'{}')||coalesce(person.data,'{}')||jsonb_build_object('name',ledger.data->>'name','phone',ledger.data->>'phone')||current_data)
   where key in ('name','birthDate','gender','address','phone','education','school','graduation','experience','institution','emergency','service','supporters','supportNote','using','activity') or
      (key in ('disability','severity') and portal_private.registration_disability_allowed(p_project,w.id,w.answers))),'{}');
   answer:=answer||coalesce((select jsonb_build_object(
      'travel',concat_ws(' · ',nullif(d.sections->'mobility'->>'transit',''),nullif(d.sections->'mobility'->>'transitOther','')),
      'travelTime',d.sections->'mobility'->>'minutes','travelSupport',d.sections->'mobility'->>'travelHelp')
     from public.portal_initial_counseling c join public.portal_counseling_deep_assessments d on d.counseling_id=c.id
     join public.portal_counseling_staff cs on cs.project_id=p_project and cs.user_id=actor_id and cs.can_deep_assess
     where c.waitlist_id=w.id and portal_private.consent_state(p_project,w.id)->'privacy'->>'accepted'='true'
       and portal_private.consent_state(p_project,w.id)->'sensitive'->'choices'->>'mobility'='yes'
     order by c.created_at desc,c.id desc limit 1),'{}');
   return profile||jsonb_build_object('basic',answer,'notices',case when p_action='print' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'message',n.message,'startsOn',n.starts_on,'endsOn',n.ends_on,
        'modifiedAt',n.modified_at,'author',coalesce(u.raw_user_meta_data->>'display_name',u.email),'checkedAt',k.checked_at,
        'active',local_day between n.starts_on and n.ends_on) order by n.modified_at desc)
      from public.portal_learner_card_notices n left join auth.users u on u.id=n.author
      left join public.portal_learner_card_notice_checks k on k.notice_id=n.id and k.staff_id=actor_id
      where n.project_id=p_project and n.learner_id=p_id and (local_day between n.starts_on and n.ends_on or access_row.can_edit)
     ),'[]') end);
 elsif tab_name='documents' then
   return profile||jsonb_build_object('submittedAt',r.submitted_at,'applicationAt',w.submitted_at,'rules',r.answers->>'rules',
      'documents',coalesce((select jsonb_object_agg(key,jsonb_build_object('state',value->>'state','checkedAt',value->>'checkedAt')) from jsonb_each(r.documents) where private_ok or key not in ('disability','fee')),'{}'),
      'consent',case when w.id is not null then (select jsonb_object_agg(d.key,jsonb_build_object('status',d.value->>'status','createdAt',first_record.created_at,'modifiedAt',recent.created_at))
      from jsonb_each(portal_private.consent_state(p_project,w.id)) d
      left join public.portal_consent_records recent on recent.id=(d.value->>'latestId')::bigint and recent.waitlist_id=w.id
      left join lateral (select min(x.created_at) created_at from public.portal_consent_records x where x.waitlist_id=w.id and x.kind=d.key) first_record on true
      where private_ok or d.key<>'sensitive') end);
 elsif tab_name='counseling' then
   return profile||jsonb_build_object('sessions',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'date',c.sections->'basic'->>'date','type',c.sections->'basic'->>'type',
      'status',coalesce(f.status,'상담 진행 중'),'nextDate',f.sections->'result'->>'nextDate') order by c.created_at desc,c.id)
      from public.portal_initial_counseling c left join public.portal_counseling_outcomes f on f.counseling_id=c.id
      join public.portal_learner_registrations l on l.waitlist_id=c.waitlist_id where l.project_id=p_project and l.learner_id=p_id),'[]'),
      'summary',(select jsonb_build_object('values',f.approved_summary,'approvedAt',f.approved_at,'createdAt',dates.first_saved,'modifiedAt',dates.last_saved,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email))
        from public.portal_counseling_outcomes f join public.portal_initial_counseling c on c.id=f.counseling_id
        join public.portal_learner_registrations l on l.waitlist_id=c.waitlist_id left join auth.users u on u.id=f.approved_by
        left join lateral (select min(a.created_at) first_saved,max(a.created_at) last_saved from public.portal_initial_counseling_audit a
          where a.project_id=p_project and a.counseling_id=c.id and a.action='outcome_save' and a.data->>'section'='summary') dates on true
        where l.project_id=p_project and l.learner_id=p_id and f.approved_learner=p_id and f.approved_at is not null and f.status='담당자 검토 완료'
         and portal_private.consent_state(p_project,l.waitlist_id)->'privacy'->>'accepted'='true' order by f.approved_at desc limit 1));
 elsif tab_name='education' then
   return profile||jsonb_build_object('educationAllowed',enroll_ok,
    'enrollments',case when enroll_ok then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'program',o.data-array['notes','sourceId'],'from',e.data->>'assignedFrom','to',e.data->>'assignedTo','status',e.data->>'status',
      'current',e.data->>'status'='active' and o.data->>'active'='true' and (settings.project_id is null or (o.data->>'academicYear'=settings.academic_year::text and o.data->>'semester'=settings.semester::text))
        and (nullif(e.data->>'assignedFrom','') is null or e.data->>'assignedFrom'<=(now() at time zone 'Asia/Seoul')::date::text)
        and (nullif(e.data->>'assignedTo','') is null or e.data->>'assignedTo'>=(now() at time zone 'Asia/Seoul')::date::text)) order by o.data->>'academicYear' desc,o.data->>'semester' desc,o.data->>'title')
      from public.portal_operations_records e join public.portal_operations_records o on o.project_id=e.project_id and o.entity='program' and o.id::text=e.data->>'programId'
      where e.project_id=p_project and e.entity='enrollment' and e.data->>'learnerId'=p_id::text),'[]') else '[]' end,
    'attendance',case when enroll_ok and settings.project_id is not null then coalesce((select jsonb_object_agg(mark,total) from (
       select s.marks->>e.id::text as mark,count(*) total from public.portal_attendance_sessions s join public.portal_operations_records e on e.project_id=s.project_id and e.entity='enrollment' and e.data->>'programId'=s.program_id::text
       join public.portal_operations_records o on o.project_id=s.project_id and o.entity='program' and o.id=s.program_id
       where s.project_id=p_project and s.confirmed and e.data->>'learnerId'=p_id::text and s.marks ? e.id::text
         and o.data->>'academicYear'=settings.academic_year::text and o.data->>'semester'=settings.semester::text
       group by s.marks->>e.id::text) tally),'{}') end,
    'termYear',settings.academic_year,'termSemester',settings.semester);
 elsif tab_name='history' then
   return profile||jsonb_build_object('history',coalesce((select jsonb_agg(event order by occured desc) from (
    select e.at occured,jsonb_build_object('at',e.at,'type',e.action,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),
      'change',case when private_ok and e.action='edit' then e.data end) event
      from public.portal_learner_card_events e left join auth.users u on u.id=e.actor where e.project_id=p_project and e.learner_id=p_id and (e.action in ('edit','register') or (private_ok and e.action in ('notice','ack')))
    union all select s.created_at,jsonb_build_object('at',s.created_at,'type',coalesce(s.data->>'status','연락 기록'),'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),'waitlistId',n.waitlist_id)
      from public.portal_learner_registrations n join public.portal_waitlist_events s on s.application_id=n.waitlist_id left join auth.users u on u.id=s.actor
      where n.project_id=p_project and n.learner_id=p_id and s.kind in ('status','registration','contact')
    union all select c.created_at,jsonb_build_object('at',c.created_at,'type','동의서 '||case c.action when 'withdraw' then '철회' when 'change' then '변경' else '작성' end,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),'waitlistId',n.waitlist_id)
      from public.portal_learner_registrations n join public.portal_consent_records c on c.waitlist_id=n.waitlist_id left join auth.users u on u.id=c.staff_id
      where n.project_id=p_project and n.learner_id=p_id and (private_ok or c.kind<>'sensitive')
    union all select w1.submitted_at,jsonb_build_object('at',w1.submitted_at,'type','대기자 신청','waitlistId',n.waitlist_id)
      from public.portal_learner_registrations n join public.portal_waitlist_applications w1 on w1.id=n.waitlist_id where n.project_id=p_project and n.learner_id=p_id
    union all select r1.submitted_at,jsonb_build_object('at',r1.submitted_at,'type','등록원서 작성','waitlistId',n.waitlist_id,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email))
      from public.portal_learner_registrations n join public.portal_registration_applications r1 on r1.waitlist_id=n.waitlist_id left join auth.users u on u.id=r1.staff_id
      where n.project_id=p_project and n.learner_id=p_id and r1.submitted_at is not null
    union all select coalesce(f.completed_at,c.created_at),jsonb_build_object('at',coalesce(f.completed_at,c.created_at),'type',case when f.completed_at is not null then '초기상담 완료' else '상담 기록 생성' end,
      'counselingId',c.id,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email))
      from public.portal_learner_registrations n join public.portal_initial_counseling c on c.waitlist_id=n.waitlist_id
      left join public.portal_counseling_outcomes f on f.counseling_id=c.id left join auth.users u on u.id=c.created_by
      where n.project_id=p_project and n.learner_id=p_id
    union all select o.created_at,jsonb_build_object('at',o.created_at,'type',case when o.revision=1 then '수강 신청' else '수강 배정 변경' end,
       'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),'description',p.data->>'title')
      from public.portal_operations_audit o left join auth.users u on u.id=o.actor_id left join public.portal_operations_records p
      on p.project_id=o.project_id and p.entity='program' and p.id::text=o.data->>'programId'
      where enroll_ok and o.project_id=p_project and o.entity='enrollment' and o.data->>'learnerId'=p_id::text
    ) timeline),'[]'));
 end if;
 return profile;
end;
$$;
revoke all on function portal_private.learner_card_readiness(uuid,uuid) from public,anon,authenticated;
revoke all on function public.portal_learner_card_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_learner_card_manage(uuid,text,uuid,jsonb) to authenticated;
