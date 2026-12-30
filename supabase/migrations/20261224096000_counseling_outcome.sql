create table public.portal_counseling_outcomes (
 counseling_id uuid primary key references public.portal_initial_counseling(id),
 sections jsonb not null default '{}',
 revision integer not null default 0,
 status text not null default '임시저장' check(status in ('임시저장','추가 사정 필요','상담 완료','담당자 검토 완료')),
 completed_at timestamptz,
 approved_at timestamptz,
 approved_by uuid references auth.users(id),
 approved_learner uuid,
 approved_summary jsonb
);
alter table public.portal_counseling_outcomes enable row level security;
revoke all on public.portal_counseling_outcomes from public,anon,authenticated;

create function public.portal_counseling_outcome_manage(p_project uuid,p_id uuid,p_action text,p_data jsonb default '{}')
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
       when 'summary' then array['strengths','communication','methods','learning','mobility','safety','calm','facilities','goals']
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
revoke all on function public.portal_counseling_outcome_manage(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.portal_counseling_outcome_manage(uuid,uuid,text,jsonb) to authenticated;

create function public.portal_teacher_support_summaries(p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare staff uuid:=auth.uid(); roster jsonb;
begin
 if not coalesce(portal_private.access_instructor_active(p_project),false) then raise exception '강사 접근 권한이 없습니다.' using errcode='42501'; end if;
 roster:=portal_private.access_teacher_programs(p_project,staff);
 insert into public.portal_initial_counseling_audit(project_id,actor,action) values(p_project,staff,'teacher_summary_read');
 return coalesce((select jsonb_agg(to_jsonb(s)) from (
   select distinct on (f.approved_learner) f.approved_learner as id,learner->>'name' as name,f.approved_summary as summary
   from jsonb_array_elements(roster->'programs') program cross join lateral jsonb_array_elements(program->'learners') learner
   join public.portal_counseling_outcomes f on f.approved_learner::text=learner->>'id'
   join public.portal_initial_counseling c on c.id=f.counseling_id
   join public.portal_waitlist_applications w on w.id=c.waitlist_id and w.project_id=p_project
   where learner->>'enrollmentStatus'='active' and f.approved_at is not null and f.status='담당자 검토 완료'
     and portal_private.consent_state(p_project,w.id)->'privacy'->>'accepted'='true'
   order by f.approved_learner,f.approved_at desc,f.counseling_id) s),'[]');
end;
$$;
revoke all on function public.portal_teacher_support_summaries(uuid) from public,anon;
grant execute on function public.portal_teacher_support_summaries(uuid) to authenticated;
