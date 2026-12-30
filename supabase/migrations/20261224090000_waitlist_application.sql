create table public.portal_waitlist_policy (
 project_id uuid primary key references public.portal_projects(id),
 version text not null check (length(trim(version)) > 0),
 privacy_notice text not null check (length(trim(privacy_notice)) > 0),
 sensitive_notice text not null check (length(trim(sensitive_notice)) > 0),
 retention_notice text not null check (length(trim(retention_notice)) > 0),
 approved_at timestamptz not null,
 enabled boolean not null default false
);
create table public.portal_waitlist_applications (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.portal_projects(id),
 actor_id uuid not null,
 request_id uuid not null,
 policy jsonb not null,
 answers jsonb not null,
 updated_at timestamptz not null default now(),
 submitted_at timestamptz,
 unique(project_id, actor_id, request_id)
);
alter table public.portal_waitlist_policy enable row level security;
alter table public.portal_waitlist_applications enable row level security;
revoke all on public.portal_waitlist_policy, public.portal_waitlist_applications from public, anon, authenticated;

create function public.portal_waitlist_apply(p_project uuid, p_request uuid, p_action text, p_version text, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor constant uuid := '00000000-0000-0000-0000-000000000000';
 current_policy public.portal_waitlist_policy;
 existing public.portal_waitlist_applications;
 received uuid;
 course jsonb;
 field text;
 allowed record;
begin
 -- The random request UUID is held only by the applicant's current form.
 -- Submission numbers are generated separately and cannot retrieve a draft.
 if p_request is null then raise exception '신청 식별자가 필요합니다.'; end if;
 select * into current_policy from public.portal_waitlist_policy where project_id=p_project and enabled;
 if not found then return jsonb_build_object('available',false); end if;
 if p_action='open' then
   select * into existing from public.portal_waitlist_applications
    where project_id=p_project and actor_id=actor and request_id=p_request and submitted_at is null
    and portal_waitlist_applications.policy=to_jsonb(current_policy);
   return jsonb_build_object('available',true,'policy',to_jsonb(current_policy)-'project_id',
    'draft',existing.answers,'programs',coalesce((
      select jsonb_agg(jsonb_build_object('id',id,'data',data - 'notes' - 'instructorName'))
      from public.portal_operations_records where project_id=p_project and entity='program' and data->>'active'='true'
    ),'[]'::jsonb));
 end if;
 if p_request is null or p_version is distinct from current_policy.version or coalesce(p_action,'') not in ('draft','submit') or
    jsonb_typeof(p_answers) is distinct from 'object' or octet_length(p_answers::text)>65536 then
   raise exception '신청 정보 또는 안내 버전을 확인해 주세요.';
 end if;
 if exists(select 1 from jsonb_each(p_answers) e where jsonb_typeof(e.value)<>'string') then
   raise exception '응답 형식을 확인해 주세요.';
 end if;
 if exists(select 1 from jsonb_each_text(p_answers) e
   where not (e.key=any(array['step','privacy','name','birth','city','town','target','phone','contact','method','writer','sensitive','disability','severity','service','visit','slots','programs','favorite','frequency','start','otherProgram','undecided','source','sourceDetail','notice','signer','signature']))
   or length(e.value)>case e.key when 'signature' then 14500 when 'programs' then 24000 else 500 end) then
   raise exception '응답 항목 또는 입력 길이를 확인해 주세요.';
 end if;
 if nullif(p_answers->>'favorite','') is not null and not coalesce(p_answers->>'favorite'=any(string_to_array(p_answers->>'programs','|')),false) then
   raise exception '가장 듣고 싶은 수업을 확인해 주세요.';
 end if;
 if p_answers->>'sensitive' is distinct from 'yes' then p_answers := p_answers - 'disability' - 'severity'; end if;
 for allowed in select * from (values
   ('target',array['본인','가족','활동지원사','기타']),
   ('writer',array['본인','가족','활동지원사','직원','기타']),
   ('method',array['전화','문자']),
   ('service',array['이용하고 있어요.','이용하지 않아요.','신청 중이에요.']),
   ('severity',array['장애의 정도가 심한 장애인','장애의 정도가 심하지 않은 장애인','확인이 필요해요.']),
   ('disability',array['지체장애','뇌병변장애','시각장애','청각장애','언어장애','지적장애','자폐성장애','정신장애','신장장애','심장장애','호흡기장애','간장애','안면장애','장루·요루장애','뇌전증장애','잘 모르겠어요.']),
   ('slots',array['월 오전','월 오후','화 오전','화 오후','수 오전','수 오후','목 오전','목 오후','금 오전','금 오후','상담 후 결정']),
   ('visit',array['혼자 방문할 수 있어요.','가족과 함께 방문할 예정이에요.','활동지원사와 함께 방문할 예정이에요.','이동이나 보행에 도움이 필요해요.','상담할 때 이야기하고 싶어요.']),
   ('frequency',array['1회','2회','3회','4회','5회','상담 후 결정']),
   ('undecided',array['잘 모르겠어요.','상담 후 결정할래요.']),
   ('source',array['가족 및 지인 소개','기존 학습자 소개','장애인 관련 기관 소개','군청 및 행정복지센터','활동지원기관','블로그 및 SNS','홍보물','기타'])
 ) as fields(key, choices) loop
   if nullif(p_answers->>allowed.key,'') is not null and (
     not (string_to_array(p_answers->>allowed.key,'|') <@ allowed.choices)
     or (allowed.key not in ('disability','slots','visit') and strpos(p_answers->>allowed.key,'|')>0)
   ) then raise exception '선택 항목을 확인해 주세요.'; end if;
 end loop;
 if p_answers->>'privacy' is distinct from 'yes' then raise exception '개인정보 안내와 동의를 확인해 주세요.'; end if;
 if p_answers->>'target'='본인' then p_answers := p_answers - 'contact'; end if;
 for course in select value from jsonb_array_elements(coalesce(to_jsonb(string_to_array(nullif(p_answers->>'programs',''), '|')), '[]'::jsonb)) loop
   if not exists(select 1 from public.portal_operations_records where project_id=p_project and entity='program'
     and data->>'active'='true' and id::text=course#>>'{}') then raise exception '선택한 수업을 다시 확인해 주세요.'; end if;
 end loop;
 if p_action='submit' then
   foreach field in array array['name','writer','target','signer','signature'] loop
     if coalesce(length(trim(p_answers->>field)),0)=0 then raise exception '필수 항목을 확인해 주세요.'; end if;
   end loop;
   if p_answers->>'notice' is distinct from 'yes' or
      p_answers->>'writer' not in ('본인','가족','활동지원사','직원','기타') or
      p_answers->>'target' not in ('본인','가족','활동지원사','기타') or
      coalesce(case when p_answers->>'target'='본인' then p_answers->>'phone' else p_answers->>'contact' end,'') !~ '^[0-9 +()-]{8,20}$' or
      p_answers->>'signature' !~ '^M[0-9]+ [0-9]+( [ML][0-9]+ [0-9]+)* L[0-9]+ [0-9]+( [ML][0-9]+ [0-9]+)*$' then
      raise exception '연락처, 유의사항과 전자서명을 확인해 주세요.';
   end if;
 end if;
 if nullif(p_answers->>'birth','') is not null then
   if p_answers->>'birth' !~ '^[0-9]{4}$' then raise exception '출생연도를 확인해 주세요.'; end if;
   if (p_answers->>'birth')::int not between 1900 and extract(year from current_date) then raise exception '출생연도를 확인해 주세요.'; end if;
 end if;
 insert into public.portal_waitlist_applications(project_id,actor_id,request_id,policy,answers,submitted_at)
 values(p_project,actor,p_request,to_jsonb(current_policy),p_answers,case when p_action='submit' then now() end)
 on conflict (project_id,actor_id,request_id) do update set
 policy=excluded.policy,answers=excluded.answers,updated_at=now(),submitted_at=excluded.submitted_at
 where portal_waitlist_applications.submitted_at is null
 returning id into received;
 if received is null then
   select id into received from public.portal_waitlist_applications
    where project_id=p_project and actor_id=actor and request_id=p_request and submitted_at is not null;
 end if;
 return jsonb_build_object('number',received);
end;
$$;
revoke all on function public.portal_waitlist_apply(uuid,uuid,text,text,jsonb) from public, anon;
grant execute on function public.portal_waitlist_apply(uuid,uuid,text,text,jsonb) to anon, authenticated;
