alter table public.portal_counseling_staff add column can_deep_assess boolean not null default false;
alter table public.portal_counseling_staff add column can_read_personal_history boolean not null default false;
create table public.portal_counseling_deep_assessments (
 counseling_id uuid primary key references public.portal_initial_counseling(id),
 revision integer not null default 0,
 sections jsonb not null default '{}'
);
alter table public.portal_counseling_deep_assessments enable row level security;
revoke all on public.portal_counseling_deep_assessments from public,anon,authenticated;

create function public.portal_counseling_deep_manage(p_project uuid,p_id uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 staff uuid:=auth.uid();
 permission public.portal_counseling_staff;
 session_row public.portal_initial_counseling;
 waiting public.portal_waitlist_applications;
 reg public.portal_registration_applications;
 assessment public.portal_counseling_deep_assessments;
 consent jsonb;
 scopes jsonb;
 allowed text[];
 requested text;
 payload jsonb;
 row_data jsonb;
 graph jsonb;
 node_ids text[];
 edits jsonb;
begin
 if not coalesce(portal_private.access_verified(staff),false) or not
 (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false)) then
   raise exception '심층사정 접근 권한이 없습니다.' using errcode='42501';
 end if;
 select * into permission from public.portal_counseling_staff where project_id=p_project and user_id=staff and can_deep_assess;
 if not found then raise exception '심층사정 접근 권한이 없습니다.' using errcode='42501'; end if;
 if coalesce(p_action,'') not in ('open','save','print') then raise exception '지원하지 않는 요청입니다.'; end if;
 select c.* into session_row from public.portal_initial_counseling c join public.portal_waitlist_applications w on w.id=c.waitlist_id
   where c.id=p_id and w.project_id=p_project and w.submitted_at is not null for update of c;
 if not found then raise exception '상담기록을 찾을 수 없습니다.'; end if;
 select * into waiting from public.portal_waitlist_applications where id=session_row.waitlist_id and project_id=p_project;
 select * into reg from public.portal_registration_applications where waitlist_id=session_row.waitlist_id and submitted_at is not null and status<>'신청 취소';
 if not found then raise exception '등록원서를 확인해 주세요.'; end if;
 consent:=portal_private.consent_state(p_project,session_row.waitlist_id);
 scopes:=case when consent->'privacy'->>'accepted'='true' then consent->'sensitive'->'choices' else '{}'::jsonb end;
 allowed:=array(select key from jsonb_each_text(coalesce(scopes,'{}')) where value='yes' and key in ('disability','onset','health','medication','allergy','emergency','daily','communication','learning','emotional','emotionalDeep','mobility','counseling') and (key<>'emotionalDeep' or permission.can_read_personal_history));
 select * into assessment from public.portal_counseling_deep_assessments where counseling_id=p_id;
 if p_action='save' then
   if not permission.can_edit then raise exception '심층사정 수정 권한이 없습니다.' using errcode='42501'; end if;
   requested:=p_data->>'section';
   payload:=p_data->'values';
   if not coalesce(requested=any(allowed),false) then raise exception '해당 범위의 유효한 동의를 확인해 주세요.' using errcode='42501'; end if;
   if p_data->>'revision' is distinct from coalesce(assessment.revision,0)::text or
      jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>80000 then raise exception '입력값을 확인하거나 기록을 다시 열어 주세요.'; end if;
   if requested in ('emotional','emotionalDeep','mobility') then
     if exists(select 1 from jsonb_each(payload) entry where jsonb_typeof(entry.value)<>'string' or length(entry.value#>>'{}')>2000 or
        not(entry.key=any(case requested
        when 'emotional' then array['social','alone','newPeople','friends','socialDifficulty','enjoy','express','lowMood','anxiety','aloneRest','newPlace','change','stimuli','crowds','stress','calmActivity','calmPlace','trusted','helpfulWords','rest','avoid','statement','facts','judgment','observedAdaptation','observedInteraction','observedEmotion','observedConflict','observedHelp','observedStress','observedCalm','followup']
        when 'emotionalDeep' then array['lifeChanges','loss','isolation','relationships','distress','past','currentSupport','referral']
        else array['transit','transitOther','minutes','independent','companion','booking','travelHelp','onSiteHelp','facilities','facilitiesOther','available','unavailable','reason','supporterHours','healthBreak','frequency'] end))
        or (entry.key in ('transit','facilities') and entry.value#>>'{}'<>'' and entry.value#>>'{}' !~ '^[0-7]([|][0-7])*$'))
        then raise exception '정서 및 교육환경 사정 항목을 확인해 주세요.'; end if;
   elsif requested in ('daily','communication','learning') then
     if exists(select 1 from jsonb_each(payload) entry where
       jsonb_typeof(entry.value)<>'string' or length(entry.value#>>'{}')>2000 or
       not (case requested
         when 'daily' then entry.key='dailySupport' or entry.key ~ '^d([1-9]|1[0-2])[.](level|difficulty|support|evidence)$'
         when 'learning' then entry.key ~ '^l([1236]_[1-5]|4_[1-6]|5_[1-7])[.](level|support|evidence)$'
         else entry.key in ('methods','methodsOther','instruction','instructionOther','expression','understanding','requests','discomfort','feelings','support','preferred','strengths','staffSupport','staffInstruction','teacherNotes')
       end)
       or (entry.key like '%.level' and (entry.value#>>'{}')<>''
          and not ((entry.value#>>'{}')=any(case requested
             when 'daily' then array['스스로 가능','말이나 그림 등 안내가 있으면 가능','부분적인 직접 지원 필요','지속적인 직접 지원 필요','현재 확인되지 않음','해당 없음','응답하지 않음']
             else array['스스로 가능','안내를 받으면 가능','직접적인 지원 필요','현재 확인되지 않음','해당 없음','응답하지 않음'] end)))
       or (requested='communication' and entry.key in ('methods','instruction') and (entry.value#>>'{}')<>''
          and (entry.value#>>'{}') !~ (case when entry.key='methods' then '^[0-7]([|][0-7])*$' else '^[0-8]([|][0-8])*$' end))
     ) then raise exception '사정 기록 또는 지원 단계 입력값을 확인해 주세요.'; end if;
   elsif requested<>'counseling' then
     if exists(select 1 from jsonb_each(payload) item where jsonb_typeof(item.value)<>'string' or length(item.value#>>'{}')>2000 or not(item.key=any(case requested
       when 'disability' then array['barriers','equipment','facilities']
       when 'onset' then array['type','year','cause','beforeWork','beforeActivities','social','changes','restart','difficulty']
       when 'health' then array['condition','treatment','pain','limits','requests','help','signals','avoid','medical']
       when 'medication' then array['medication']
       when 'allergy' then array['allergy','food']
       when 'emergency' then array['seizure','response','contact']
       else array['dailySupport'] end))) then raise exception '기록 항목을 확인해 주세요.'; end if;
     if requested='onset' and payload->>'type' is distinct from '후천적' then
       payload:=payload-array['beforeWork','beforeActivities','social','changes','restart','difficulty'];
     end if;
   else
     if exists(select 1 from jsonb_each(payload) item where
       case when item.key in ('family','support','links') then jsonb_typeof(item.value)<>'array'
       else item.key not in ('household','residence','helper','supportDaily','decision','cooperation','future') or jsonb_typeof(item.value)<>'string' or length(item.value#>>'{}')>2000 end)
       then raise exception '가족 및 지지체계 항목을 확인해 주세요.'; end if;
     foreach requested in array array['family','support','links'] loop
       graph:=coalesce(payload->requested,'[]');
       if jsonb_array_length(graph)>40 then raise exception '관계도 항목은 종류별로 40개까지 저장할 수 있습니다.'; end if;
       for row_data in select value from jsonb_array_elements(graph) loop
         if jsonb_typeof(row_data)<>'object' or exists(select 1 from jsonb_each(row_data) item where jsonb_typeof(item.value)<>'string' or length(item.value#>>'{}')>500 or not(item.key=any(case requested
           when 'family' then array['id','relation','name','live','role','reachable','note','primary']
           when 'support' then array['id','kind','name','help','using','frequency','referral','bond','note']
           else array['from','to','label'] end))) then raise exception '관계도 입력값을 확인해 주세요.'; end if;
         if requested<>'links' and coalesce(row_data->>'id','') !~ '^[0-9a-f-]{36}$' then raise exception '관계도 구성원을 확인해 주세요.'; end if;
       end loop;
       if requested<>'links' and (select count(distinct item->>'id') from jsonb_array_elements(graph) item)<>jsonb_array_length(graph)
         then raise exception '중복된 관계도 구성원이 있습니다.'; end if;
     end loop;
     requested:='counseling';
     node_ids:=array['learner']||array(select item->>'id' from jsonb_array_elements(coalesce(payload->'family','[]')) item);
     if exists(select 1 from jsonb_array_elements(coalesce(payload->'links','[]')) item where
       not coalesce((item->>'from')=any(node_ids) and (item->>'to')=any(node_ids) and item->>'from'<>item->>'to',false))
       then raise exception '가족관계 연결을 확인해 주세요.'; end if;
   end if;
   edits:=jsonb_build_object(requested,payload);
   insert into public.portal_initial_counseling_audit(project_id,counseling_id,actor,action,data)
   values(p_project,p_id,staff,'deep_save',jsonb_build_object('section',requested,'before',assessment.sections->requested,'after',payload));
   insert into public.portal_counseling_deep_assessments as a(counseling_id,revision,sections) values(p_id,1,edits)
   on conflict(counseling_id) do update set revision=a.revision+1,sections=a.sections||excluded.sections returning * into assessment;
 else
   if p_action='print' and (not ('counseling'=any(allowed)) or not exists(
       select 1 from public.portal_waitlist_staff where project_id=p_project and user_id=staff and can_print))
     then raise exception '관계도 출력 권한 또는 동의를 확인해 주세요.' using errcode='42501'; end if;
   insert into public.portal_initial_counseling_audit(project_id,counseling_id,actor,action) values(p_project,p_id,staff,'deep_'||p_action);
 end if;
 if p_action='print' then allowed:=array['counseling']; end if;
 return jsonb_build_object('allowed',allowed,'revision',coalesce(assessment.revision,0),
   'sections',coalesce((select jsonb_object_agg(key,value) from jsonb_each(assessment.sections) where key=any(allowed)),'{}'),
   'canEdit',permission.can_edit,'canPrint',exists(select 1 from public.portal_waitlist_staff where project_id=p_project and user_id=staff and can_print),
   'name',reg.answers->>'name','date',session_row.sections->'basic'->>'date',
   'staff',(select coalesce(u.raw_user_meta_data->>'display_name',u.email) from auth.users u where u.id=session_row.created_by),
   'mobilityReference',case when p_action<>'print' and 'mobility'=any(allowed) then jsonb_build_object(
      'waitlistSlots',waiting.answers->>'slots','registrationSlots',reg.answers->>'slots','visit',waiting.answers->>'visit','frequency',reg.answers->>'frequency',
      'accompaniment',coalesce((select jsonb_agg(distinct s->>'accompany') from jsonb_array_elements(coalesce(reg.answers->'supporters','[]')) s where nullif(s->>'accompany','') is not null),'[]'),
      'supportTimes',coalesce((select jsonb_agg(distinct concat_ws(' ',nullif(s->>'days',''),nullif(s->>'times',''))) from jsonb_array_elements(coalesce(reg.answers->'supporters','[]')) s where nullif(s->>'days','') is not null or nullif(s->>'times','') is not null),'[]')
    ) end,
   'contacts',case when p_action='open' and 'counseling'=any(allowed) then coalesce((
     select jsonb_agg(jsonb_build_object('name',e->>'name','relation',e->>'relationship','live',e->>'live'))
     from jsonb_array_elements(coalesce(reg.answers->'emergency','[]')) e),'[]') else '[]'::jsonb end);
end;
$$;
revoke all on function public.portal_counseling_deep_manage(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.portal_counseling_deep_manage(uuid,uuid,text,jsonb) to authenticated;
