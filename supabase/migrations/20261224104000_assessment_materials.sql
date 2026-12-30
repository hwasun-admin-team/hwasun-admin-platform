create table public.portal_assessment_material_policy (
 project_id uuid primary key references public.portal_projects(id),
 retention_days integer not null check(retention_days between 1 and 36500),
 bases text[] not null check(cardinality(bases)>0),
 extra_formats boolean not null default false
);
create table public.portal_assessment_material_grants (
 project_id uuid not null references public.portal_projects(id),
 staff_id uuid not null references auth.users(id),
 can_edit boolean not null default false,
 can_original boolean not null default false,
 can_download boolean not null default false,
 can_print boolean not null default false,
 can_approve boolean not null default false,
 primary key(project_id,staff_id)
);
create table public.portal_assessment_material_types (
 project_id uuid not null references public.portal_projects(id),
 id text not null,
 name text not null check(length(btrim(name)) between 1 and 100),
 primary key(project_id,id),
 unique(project_id,name)
);
create table public.portal_assessment_materials (
 id uuid primary key,
 project_id uuid not null references public.portal_projects(id),
 learner_id uuid,
 author uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 revision integer not null default 1,
 retention_until date not null,
 body jsonb not null,
 approved_note text,
 archived_at timestamptz,
 purge_started_at timestamptz,
 purged_at timestamptz
);
create index assessment_materials_learner on public.portal_assessment_materials(project_id,learner_id,created_at desc);
create table public.portal_assessment_material_files (
 id uuid primary key,
 material_id uuid not null references public.portal_assessment_materials(id),
 path text not null unique,
 name text not null,
 mime text not null,
 bytes bigint not null check(bytes between 1 and 20971520),
 uploader uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 committed_at timestamptz,
 replaces uuid references public.portal_assessment_material_files(id),
 superseded_at timestamptz,
 note text not null default ''
);
create index assessment_material_files_parent on public.portal_assessment_material_files(material_id);
create table public.portal_assessment_material_links (
 material_id uuid not null references public.portal_assessment_materials(id),
 source_kind text not null,
 source_id uuid not null,
 primary key(material_id,source_kind,source_id)
);
create table public.portal_assessment_material_events (
 id bigint generated always as identity primary key,
 project_id uuid not null references public.portal_projects(id),
 material_id uuid references public.portal_assessment_materials(id),
 actor uuid not null references auth.users(id),
 action text not null,
 at timestamptz not null default now(),
 detail jsonb
);
create index assessment_material_events_parent on public.portal_assessment_material_events(material_id,id desc);
do $$ declare tbl text; begin
 foreach tbl in array array['portal_assessment_material_policy','portal_assessment_material_grants','portal_assessment_material_types','portal_assessment_materials','portal_assessment_material_files','portal_assessment_material_events','portal_assessment_material_links'] loop
  execute format('alter table public.%I enable row level security',tbl);
  execute format('revoke all on public.%I from public,anon,authenticated',tbl);
 end loop;
end $$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('hwasun-assessment-materials','hwasun-assessment-materials',false,20971520,array[
'application/pdf','application/x-hwp','application/vnd.hancom.hwpx','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','image/webp']);

create function portal_private.assessment_staff(p_project uuid,p_staff uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce(portal_private.access_verified(p_staff),false) and not coalesce(portal_private.access_instructor_active(p_project),false)
 and (coalesce(portal_private.access_admin(p_project),false) or coalesce(portal_private.access_staff_active(p_project),false))
 and coalesce(portal_private.access_can(p_project,'learners','read'),false)
$$;
revoke all on function portal_private.assessment_staff(uuid,uuid) from public,anon,authenticated;

create function portal_private.assessment_upload_allowed(p_path text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.portal_assessment_material_files f
   join public.portal_assessment_materials m on m.id=f.material_id
   join public.portal_assessment_material_grants g on g.project_id=m.project_id and g.staff_id=auth.uid()
   where f.path=p_path and f.uploader=auth.uid() and f.committed_at is null and f.created_at>now()-interval '1 hour'
    and m.archived_at is null and m.purge_started_at is null and m.purged_at is null and m.retention_until>=(now() at time zone 'Asia/Seoul')::date
    and g.can_edit and g.can_original and portal_private.assessment_staff(m.project_id,auth.uid())
    and portal_private.journal_assigned(m.project_id,m.learner_id,auth.uid()))
$$;
revoke all on function portal_private.assessment_upload_allowed(text) from public,anon;
grant execute on function portal_private.assessment_upload_allowed(text) to authenticated;
create policy assessment_object_insert on storage.objects for insert to authenticated
 with check(bucket_id='hwasun-assessment-materials' and owner_id=auth.uid()::text and portal_private.assessment_upload_allowed(name));
create policy assessment_insert_guard on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'hwasun-assessment-materials' or (owner_id=auth.uid()::text and portal_private.assessment_upload_allowed(name)));
create policy assessment_no_user_read on storage.objects as restrictive for select to authenticated using(bucket_id<>'hwasun-assessment-materials');
create policy assessment_no_user_update on storage.objects as restrictive for update to authenticated using(bucket_id<>'hwasun-assessment-materials') with check(bucket_id<>'hwasun-assessment-materials');
create policy assessment_no_user_delete on storage.objects as restrictive for delete to authenticated using(bucket_id<>'hwasun-assessment-materials');
create policy assessment_no_anon on storage.objects as restrictive for all to anon using(bucket_id<>'hwasun-assessment-materials') with check(bucket_id<>'hwasun-assessment-materials');

create function public.portal_assessment_material_manage(p_project uuid,p_action text,p_id uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 admin boolean:=coalesce(portal_private.access_admin(p_project),false);
 grant_row public.portal_assessment_material_grants;
 settings public.portal_assessment_material_policy;
 material public.portal_assessment_materials;
 file_record public.portal_assessment_material_files;
 learner uuid:=nullif(p_data->>'learnerId','')::uuid;
 requested_source_id uuid:=nullif(p_data->>'sourceId','')::uuid;
 related_learner uuid;
 requested_source_kind text:=p_data->>'sourceKind';
 body_data jsonb;
 file_id uuid;
 replacement uuid;
 filename text;
 mime_type text;
 size_bytes bigint;
 path_name text;
 results jsonb;
 material_types constant text[]:=array['심리검사','종합심리평가','인지 및 학습능력 평가','성격 및 정서 관련 검사','사회적응 및 일상생활 평가','직업 흥미 및 적성검사','교육 관련 평가자료','의료기관 소견서','외부기관 상담 및 지원자료','기타 참고자료'];
begin
 if not portal_private.assessment_staff(p_project,actor) then raise insufficient_privilege; end if;
 if p_action is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>70000 then raise exception '자료 요청을 확인해 주세요.'; end if;
 select * into settings from public.portal_assessment_material_policy x where x.project_id=p_project;
 if p_action in ('configure','grant','type','admin') then
   if not admin then raise insufficient_privilege; end if;
   if p_action='configure' then
     if jsonb_typeof(p_data->'bases') is distinct from 'array' then raise exception '승인한 적법 근거를 입력해 주세요.'; end if;
     insert into public.portal_assessment_material_policy(project_id,retention_days,bases,extra_formats) values(
       p_project,(p_data->>'days')::int,array(select distinct btrim(v) from jsonb_array_elements_text(p_data->'bases') x(v) where length(btrim(v)) between 1 and 160),
       coalesce(p_data->'extraFormats'='true',false)) on conflict(project_id) do update set retention_days=excluded.retention_days,bases=excluded.bases,extra_formats=excluded.extra_formats;
   elsif p_action='grant' then
     if not exists(select 1 from public.portal_counseling_staff s where s.project_id=p_project and s.user_id=p_id) then raise exception '상담 담당 직원 계정을 선택해 주세요.'; end if;
     insert into public.portal_assessment_material_grants(project_id,staff_id,can_edit,can_original,can_download,can_print,can_approve) values(p_project,p_id,
       coalesce(p_data->'edit'='true',false),coalesce(p_data->'original'='true',false),coalesce(p_data->'download'='true',false),
       coalesce(p_data->'print'='true',false),coalesce(p_data->'approve'='true',false))
     on conflict(project_id,staff_id) do update set can_edit=excluded.can_edit,can_original=excluded.can_original,can_download=excluded.can_download,can_print=excluded.can_print,can_approve=excluded.can_approve;
   elsif p_action='type' then
     if p_data ? 'builtin' and not coalesce(p_data->>'builtin'=any(material_types),false) then raise exception '자료 유형을 확인해 주세요.'; end if;
     insert into public.portal_assessment_material_types(project_id,id,name) values(p_project,coalesce(p_data->>'builtin',p_id::text),btrim(p_data->>'name'))
      on conflict(project_id,id) do update set name=excluded.name;
   end if;
   if p_action<>'admin' then
     insert into public.portal_assessment_material_events(project_id,actor,action,detail) values(p_project,actor,p_action,jsonb_build_object('target',p_id,'configuration',p_data));
     return '{}'::jsonb;
   end if;
   return jsonb_build_object('policy',to_jsonb(settings),'employees',coalesce((
    select jsonb_agg(jsonb_build_object('id',u.id,'name',coalesce(u.raw_user_meta_data->>'display_name',u.email),'grant',to_jsonb(g)) order by u.email)
    from public.portal_counseling_staff s join auth.users u on u.id=s.user_id left join public.portal_assessment_material_grants g on g.project_id=s.project_id and g.staff_id=u.id
    where s.project_id=p_project),'[]'));
 end if;
 select * into grant_row from public.portal_assessment_material_grants g where g.project_id=p_project and g.staff_id=actor;
 if not found and p_action<>'list' then raise insufficient_privilege; end if;
 if requested_source_kind is not null then
   case requested_source_kind
     when 'initial' then select n.learner_id into related_learner from public.portal_learner_registrations n join public.portal_initial_counseling c on c.waitlist_id=n.waitlist_id
       where c.id=requested_source_id and n.project_id=p_project and c.created_by=actor
        and portal_private.consent_state(p_project,n.waitlist_id)->'privacy'->>'accepted'='true';
     when 'journal' then select j.learner_id into related_learner from public.portal_counseling_journals j where j.id=requested_source_id and j.project_id=p_project;
     when 'plan' then select p.learner_id into related_learner from public.portal_education_support_plans p where p.id=requested_source_id and p.project_id=p_project;
     when 'review' then select r.learner_id into related_learner from public.portal_education_reviews r where r.id=requested_source_id and r.project_id=p_project and r.kind in ('evaluation','follow','lifecycle')
       and (r.kind<>'follow' or exists(select 1 from public.portal_counseling_staff s where s.project_id=p_project and s.user_id=actor and s.can_deep_assess));
     else raise insufficient_privilege;
   end case;
   if related_learner is null or (learner is not null and learner<>related_learner) then raise insufficient_privilege; end if;
   learner:=related_learner;
 end if;
 if p_action='list' and grant_row.staff_id is null then
   if not admin then raise insufficient_privilege; end if;
 end if;
 if p_action in ('open','save','prepare','commit','file_note','file','archive','restore','purge_start','approve','withdraw','link','print_one','print_notes') then
   if p_id is null then raise insufficient_privilege; end if;
   select * into material from public.portal_assessment_materials m where m.id=p_id and m.project_id=p_project for update;
   if not found and p_action<>'save' then raise insufficient_privilege; end if;
   if material.id is not null and learner is not null and material.learner_id is distinct from learner then raise insufficient_privilege; end if;
   learner:=coalesce(material.learner_id,learner);
   if learner is null or material.purged_at is not null then raise insufficient_privilege; end if;
   if (material.purge_started_at is not null or material.retention_until<(now() at time zone 'Asia/Seoul')::date) and p_action not in ('open','purge_start','archive') then raise insufficient_privilege; end if;
   if material.archived_at is not null and p_action not in ('open','restore','purge_start') then raise insufficient_privilege; end if;
 end if;
 if learner is not null and not coalesce(portal_private.journal_assigned(p_project,learner,actor),false) then raise insufficient_privilege; end if;
 if p_action in ('save','prepare','commit','file_note','archive','restore','link') and not grant_row.can_edit then raise insufficient_privilege; end if;
 if p_action in ('prepare','commit','file','file_note','purge_start') and not grant_row.can_original then raise insufficient_privilege; end if;
 if p_action in ('print_list','print_one','print_notes') and not grant_row.can_print then raise insufficient_privilege; end if;
 if p_action='save' then
   if settings.project_id is null then raise exception '관리자가 자료 처리 근거와 보유기간을 승인해야 합니다.'; end if;
   if p_data->>'revision' is distinct from coalesce(material.revision,0)::text then raise exception '다른 직원이 수정했습니다. 자료를 다시 열어 주세요.'; end if;
   body_data:=p_data->'body';
   if jsonb_typeof(body_data) is distinct from 'object' or exists(select 1 from jsonb_each(body_data) e where
      case when e.key='uses' then jsonb_typeof(e.value)<>'array'
           or not ('["교육지원계획 수립 시 참고","교육프로그램 선택 시 참고","의사소통 지원 시 참고","학습방법 조정 시 참고","교육환경 조정 시 참고","상담 및 사정 시 참고","건강 및 안전지원 시 참고","외부 전문기관 연계 검토","단순 참고자료","기타"]'::jsonb @> e.value)
       else e.key not in ('type','name','date','agency','examiner','provider','purpose','basis','note','expert','strengths','considerations','methods','checks','status','comparison')
         or jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>3500 end)
     then raise exception '자료 입력 항목을 확인해 주세요.'; end if;
   if nullif(btrim(body_data->>'name'),'') is null or nullif(btrim(body_data->>'purpose'),'') is null or not coalesce(body_data->>'basis'=any(settings.bases),false)
    or not coalesce(body_data->>'status'=any(array['미확인','확인 완료','전문가 확인 필요']),false) then raise exception '자료명, 처리 목적, 적법 근거 및 확인 상태를 확인해 주세요.'; end if;
   if not coalesce(body_data->>'type'=any(material_types),false) and not exists(select 1 from public.portal_assessment_material_types t where t.project_id=p_project and t.id::text=body_data->>'type') then raise exception '자료 유형을 확인해 주세요.'; end if;
   perform nullif(body_data->>'date','')::date;
   if not grant_row.can_original and body_data ? 'expert' then raise insufficient_privilege; end if;
   if material.id is null then
     insert into public.portal_assessment_materials(id,project_id,learner_id,author,retention_until,body)
      values(p_id,p_project,learner,actor,(now() at time zone 'Asia/Seoul')::date+settings.retention_days,body_data);
   else
     if not grant_row.can_original and material.body ? 'expert' then body_data:=body_data||jsonb_build_object('expert',material.body->'expert'); end if;
     update public.portal_assessment_materials set body=body_data,revision=revision+1,approved_note=null where id=p_id;
   end if;
   insert into public.portal_assessment_material_events(project_id,material_id,actor,action,detail)
    values(p_project,p_id,actor,case when material.id is null then 'create' else 'edit' end,material.body);
   return jsonb_build_object('id',p_id);
 end if;
 if p_action in ('prepare','commit','file_note','file') then
   file_id:=(p_data->>'fileId')::uuid;
   if file_id is null then raise insufficient_privilege; end if;
   if p_action='prepare' then
     filename:=p_data->>'name';mime_type:=p_data->>'mime';size_bytes:=(p_data->>'bytes')::bigint;
     replacement:=nullif(p_data->>'replaces','')::uuid;
     if settings.project_id is null or filename is null or length(filename)>200 or filename ~ '[/\\[:cntrl:]]' or size_bytes not between 1 and 20971520
       or not coalesce(case lower(substring(filename from '[^.]+$'))
        when 'pdf' then mime_type='application/pdf' when 'hwp' then mime_type='application/x-hwp'
        when 'hwpx' then mime_type='application/vnd.hancom.hwpx' when 'doc' then settings.extra_formats and mime_type='application/msword'
        when 'docx' then settings.extra_formats and mime_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        when 'png' then settings.extra_formats and mime_type='image/png' when 'jpeg' then settings.extra_formats and mime_type='image/jpeg'
        when 'jpg' then settings.extra_formats and mime_type='image/jpeg' when 'webp' then settings.extra_formats and mime_type='image/webp' else false end,false)
       then raise exception '승인된 파일 형식과 파일당 20 MB 제한을 확인해 주세요.'; end if;
     if replacement is not null and not exists(select 1 from public.portal_assessment_material_files f where f.id=replacement and f.material_id=p_id and f.committed_at is not null and f.superseded_at is null)
       then raise exception '교체할 첨부파일을 다시 선택해 주세요.'; end if;
     path_name:=p_project::text||'/'||p_id::text||'/'||file_id::text;
     insert into public.portal_assessment_material_files(id,material_id,path,name,mime,bytes,uploader,replaces,note)
      values(file_id,p_id,path_name,filename,mime_type,size_bytes,actor,replacement,left(coalesce(p_data->>'note',''),1000));
     return jsonb_build_object('path',path_name);
   end if;
   select * into file_record from public.portal_assessment_material_files f where f.material_id=p_id and f.id=file_id for update;
   if not found then raise insufficient_privilege; end if;
   if p_action='commit' then
     if file_record.uploader<>actor then raise insufficient_privilege; end if;
     if file_record.committed_at is not null then return '{}'::jsonb; end if;
     if not exists(select 1 from storage.objects o where o.bucket_id='hwasun-assessment-materials' and o.name=file_record.path
        and o.owner_id=actor::text and o.metadata->>'size'=file_record.bytes::text and o.metadata->>'mimetype'=file_record.mime)
       then raise exception '파일 업로드를 확인할 수 없습니다.'; end if;
     if file_record.replaces is not null then
       update public.portal_assessment_material_files set superseded_at=now() where id=file_record.replaces and superseded_at is null;
       if not found then raise exception '다른 직원이 이 파일을 먼저 교체했습니다.'; end if;
     end if;
     update public.portal_assessment_material_files set committed_at=now() where id=file_id;
     update public.portal_assessment_materials set approved_note=null,revision=revision+1 where id=p_id;
   elsif file_record.committed_at is null then raise insufficient_privilege;
   elsif p_action='file_note' then
     update public.portal_assessment_material_files set note=left(coalesce(p_data->>'note',''),1000) where id=file_id;
   elsif not grant_row.can_download
     or (p_data->>'mode'='preview' and file_record.mime not in ('application/pdf','image/png','image/jpeg','image/webp'))
     or not coalesce(p_data->>'mode' in ('download','preview'),false) then raise insufficient_privilege;
   end if;
   insert into public.portal_assessment_material_events(project_id,material_id,actor,action,detail) values(p_project,p_id,actor,
      case when p_action='file' then p_data->>'mode' else p_action end,jsonb_build_object('file',file_id,'priorNote',case when p_action='file_note' then file_record.note end));
   return case when p_action='file' then jsonb_build_object('path',file_record.path,'mime',file_record.mime,'name',file_record.name) else '{}' end;
 end if;
 if p_action in ('archive','restore','approve','withdraw','link','purge_start') then
   if p_action='archive' then
     if material.archived_at is not null then raise insufficient_privilege; end if;
     update public.portal_assessment_materials set archived_at=now(),approved_note=null,revision=revision+1 where id=p_id;
   elsif p_action='restore' then
     update public.portal_assessment_materials set archived_at=null,revision=revision+1 where id=p_id;
   elsif p_action='purge_start' then
     if not admin or material.archived_at is null or material.retention_until>=(now() at time zone 'Asia/Seoul')::date then raise insufficient_privilege; end if;
     update public.portal_assessment_materials set purge_started_at=coalesce(purge_started_at,now()) where id=p_id;
     insert into public.portal_assessment_material_events(project_id,material_id,actor,action) values(p_project,p_id,actor,'purge_start');
     return coalesce((select jsonb_agg(f.path) from public.portal_assessment_material_files f where f.material_id=p_id),'[]');
   elsif p_action='link' then
     if requested_source_kind is null then raise insufficient_privilege; end if;
     insert into public.portal_assessment_material_links values(p_id,requested_source_kind,requested_source_id) on conflict do nothing;
   else
     if not grant_row.can_approve then raise insufficient_privilege; end if;
     if p_data->>'revision' is distinct from material.revision::text then raise exception '자료가 변경됐습니다. 다시 열어 확인해 주세요.'; end if;
     if p_action='approve' and (material.body->>'status' is distinct from '확인 완료' or nullif(btrim(p_data->>'summary'),'') is null or length(p_data->>'summary')>1200
       or not coalesce((select portal_private.consent_state(p_project,r.waitlist_id)->'privacy'->>'accepted'='true' from public.portal_learner_registrations r
        where r.project_id=p_project and r.learner_id=learner order by r.registered_at desc,r.waitlist_id limit 1),false)) then raise exception '자료 확인 완료와 개인정보 동의를 확인한 뒤 공유할 교육지원 문장을 입력해 주세요.'; end if;
     update public.portal_assessment_materials set approved_note=case when p_action='approve' then btrim(p_data->>'summary') end,revision=revision+1 where id=p_id;
   end if;
   insert into public.portal_assessment_material_events(project_id,material_id,actor,action,detail) values(p_project,p_id,actor,p_action,
     jsonb_build_object('kind',requested_source_kind,'source',requested_source_id,'previousApproved',material.approved_note));
   return '{}'::jsonb;
 end if;
 if p_action in ('open','print_one','print_notes') then
   insert into public.portal_assessment_material_events(project_id,material_id,actor,action) values(p_project,p_id,actor,p_action);
   return jsonb_build_object('id',p_id,'learnerId',learner,'createdAt',material.created_at,'retentionUntil',material.retention_until,'revision',material.revision,
     'archived',material.archived_at is not null,'expired',material.retention_until<(now() at time zone 'Asia/Seoul')::date,'approved',material.approved_note,
     'body',case when material.archived_at is not null or material.retention_until<(now() at time zone 'Asia/Seoul')::date then jsonb_build_object('name',material.body->>'name','type',material.body->>'type')
       when p_action='print_notes' then material.body-array['expert','provider','examiner','basis','note','comparison']
       when grant_row.can_original and p_action='open' then material.body else material.body-'expert' end,
     'files',case when grant_row.can_original and p_action='open' and material.archived_at is null and material.retention_until>=(now() at time zone 'Asia/Seoul')::date then coalesce((
       select jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime,'date',f.committed_at,'note',f.note,'superseded',f.superseded_at is not null) order by f.committed_at desc)
       from public.portal_assessment_material_files f where f.material_id=p_id and f.committed_at is not null),'[]') else '[]' end,
     'history',case when p_action='open' then coalesce((select jsonb_agg(jsonb_build_object('at',e.at,'action',e.action,'staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),
        'previous',case when e.action='edit' and material.archived_at is null and material.retention_until>=(now() at time zone 'Asia/Seoul')::date then
         case when grant_row.can_original then e.detail else e.detail-'expert' end end) order by e.id desc)
       from public.portal_assessment_material_events e left join auth.users u on u.id=e.actor where e.material_id=p_id),'[]') else '[]' end);
 end if;
 if p_action not in ('list','related','print_list') then raise insufficient_privilege; end if;
 if p_action in ('related','print_list') and learner is null then raise insufficient_privilege; end if;
 if p_action='related' and requested_source_kind is null then raise insufficient_privilege; end if;
 insert into public.portal_assessment_material_events(project_id,actor,action,detail) values(p_project,actor,p_action,jsonb_build_object('learner',learner));
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'learnerId',m.learner_id,'learner',l.data->>'name','type',m.body->>'type','name',m.body->>'name',
    'date',m.body->>'date','createdAt',m.created_at,'agency',m.body->>'agency','status',m.body->>'status','archived',m.archived_at is not null,
    'expired',m.retention_until<(now() at time zone 'Asia/Seoul')::date,'comparison',m.body->>'comparison','staff',coalesce(u.raw_user_meta_data->>'display_name',u.email),
    'linked',exists(select 1 from public.portal_assessment_material_links x where x.material_id=m.id and x.source_kind=requested_source_kind and x.source_id=requested_source_id),
    'notes',case when p_action='related' then m.body-array['expert','provider','examiner','basis','note','comparison'] end) order by m.created_at desc),'[]') into results
 from public.portal_assessment_materials m join public.portal_operations_records l on l.project_id=m.project_id and l.entity='learner' and l.id=m.learner_id
 left join auth.users u on u.id=m.author
 where grant_row.staff_id is not null and m.project_id=p_project and m.purged_at is null and (learner is null or learner=m.learner_id)
  and portal_private.journal_assigned(p_project,m.learner_id,actor)
  and (p_action='list' or (m.archived_at is null and m.retention_until>=(now() at time zone 'Asia/Seoul')::date));
 if p_action<>'list' then return results; end if;
 return jsonb_build_object('rows',results,'admin',admin,'configured',settings.project_id is not null,'canEdit',grant_row.can_edit,'canOriginal',grant_row.can_original,'canDownload',grant_row.can_download,
  'canPrint',grant_row.can_print,'canApprove',grant_row.can_approve,'extraFormats',settings.extra_formats,'bases',coalesce(to_jsonb(settings.bases),'[]'),
  'types',(select jsonb_agg(x order by x->>'name') from (select jsonb_build_object('id',t,'name',coalesce(y.name,t),'builtin',true) x from unnest(material_types) t
      left join public.portal_assessment_material_types y on y.project_id=p_project and y.id=t
    union all select jsonb_build_object('id',id,'name',name) from public.portal_assessment_material_types where project_id=p_project and not (id=any(material_types))) a),
  'learners',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.data->>'name') order by l.data->>'name')
    from public.portal_operations_records l where grant_row.staff_id is not null and l.project_id=p_project and l.entity='learner' and (learner is null or l.id=learner)
     and portal_private.journal_assigned(p_project,l.id,actor)),'[]'));
end;
$$;
revoke all on function public.portal_assessment_material_manage(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.portal_assessment_material_manage(uuid,text,uuid,jsonb) to authenticated;

create function public.portal_assessment_material_purge_finish(p_project uuid,p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.portal_assessment_materials m where m.project_id=p_project and m.id=p_id and m.purge_started_at is not null and m.purged_at is null and m.archived_at is not null and m.retention_until<(now() at time zone 'Asia/Seoul')::date)
  or exists(select 1 from public.portal_assessment_material_files f join storage.objects o on o.bucket_id='hwasun-assessment-materials' and o.name=f.path where f.material_id=p_id)
 then raise insufficient_privilege; end if;
 insert into public.portal_assessment_material_events(project_id,material_id,actor,action)
  select e.project_id,e.material_id,e.actor,'purge_finish' from public.portal_assessment_material_events e
   where e.project_id=p_project and e.material_id=p_id and e.action='purge_start' order by e.id desc limit 1;
 delete from public.portal_assessment_material_links where material_id=p_id;
 delete from public.portal_assessment_material_files where material_id=p_id;
 update public.portal_assessment_material_events set detail=null where material_id=p_id;
 update public.portal_assessment_materials set learner_id=null,body='{}',approved_note=null,purged_at=now() where id=p_id;
end;
$$;
revoke all on function public.portal_assessment_material_purge_finish(uuid,uuid) from public,anon,authenticated;
grant execute on function public.portal_assessment_material_purge_finish(uuid,uuid) to service_role;

create function public.portal_teacher_assessment_notes(p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare roster jsonb; actor uuid:=auth.uid();
begin
 if not coalesce(portal_private.access_instructor_active(p_project),false) then raise insufficient_privilege; end if;
 roster:=portal_private.access_teacher_programs(p_project,actor);
 insert into public.portal_assessment_material_events(project_id,actor,action) values(p_project,actor,'teacher_approved_notes');
 return coalesce((select jsonb_agg(x) from (
  select distinct jsonb_build_object('id',m.learner_id,'name',l->>'name','note',m.approved_note) x
  from jsonb_array_elements(roster->'programs') p cross join lateral jsonb_array_elements(p->'learners') l
  join public.portal_assessment_materials m on m.learner_id::text=l->>'id' and m.project_id=p_project
  where l->>'enrollmentStatus'='active' and m.approved_note is not null and m.archived_at is null and m.retention_until>=(now() at time zone 'Asia/Seoul')::date
   and coalesce((select portal_private.consent_state(p_project,r.waitlist_id)->'privacy'->>'accepted'='true' from public.portal_learner_registrations r
     where r.project_id=p_project and r.learner_id=m.learner_id order by r.registered_at desc,r.waitlist_id limit 1),false)
 ) q),'[]');
end;
$$;
revoke all on function public.portal_teacher_assessment_notes(uuid) from public,anon;
grant execute on function public.portal_teacher_assessment_notes(uuid) to authenticated;
