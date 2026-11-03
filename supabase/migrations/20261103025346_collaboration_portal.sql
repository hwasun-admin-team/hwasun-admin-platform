-- Target ONLY: hwasun-admin-dev / gbqmrsyjxdoyusfcjlna.
-- No users, memberships, credentials or operational records are provisioned.
create schema if not exists portal_private;
revoke all on schema portal_private from public, anon, authenticated;
grant usage on schema portal_private to authenticated;
grant usage on schema public to authenticated;

create table public.portal_projects (
 id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 1 and 100)
);
create table public.portal_memberships (
 project_id uuid not null references public.portal_projects(id),
 user_id uuid not null references auth.users(id),
 role text not null check(role in ('coordinator','developer','reviewer')),
 primary key(project_id,user_id)
);
create index portal_memberships_user_idx on public.portal_memberships(user_id,project_id);
create table public.portal_phases (
 project_id uuid not null references public.portal_projects(id),
 name text not null check(length(name) between 1 and 100), sort_order integer not null,
 primary key(project_id,name)
);
create table public.portal_tasks (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.portal_projects(id),
 title text not null check(length(trim(title)) between 1 and 100), phase text not null,
 owner text not null check(length(trim(owner)) between 1 and 50),
 status text not null default '접수' check(status in ('접수','검토','개발','검수','완료')),
 blocked text not null default '' check(length(blocked)<=200), revision integer not null default 1,
 foreign key(project_id,phase) references public.portal_phases(project_id,name)
);
create index portal_tasks_phase_idx on public.portal_tasks(project_id,phase);
create table public.portal_preview_targets (
 project_id uuid not null references public.portal_projects(id), page text not null, version text not null, target text not null,
 label text not null, primary key(project_id,page,version,target)
);
create table public.portal_feedback (
 id uuid primary key, project_id uuid not null references public.portal_projects(id),
 author_id uuid not null default auth.uid() references auth.users(id),
 page text not null, version text not null, target text not null,
 description text not null check(length(trim(description)) between 1 and 1000),
 kind text not null check(kind in ('제안','오류','검수')),
 status text not null default '접수' check(status in ('접수','검토','개발','검수','완료')),
 revision integer not null default 1, created_at timestamptz not null default now(),
 foreign key(project_id,page,version,target) references public.portal_preview_targets(project_id,page,version,target),
 unique(project_id,id)
);
create index portal_feedback_target_idx on public.portal_feedback(project_id,page,version,target);
create index portal_feedback_author_idx on public.portal_feedback(author_id);
create unique index portal_feedback_duplicate_idx on public.portal_feedback(project_id,author_id,page,version,target,kind,md5(trim(description)));
create table public.portal_reviews (
 id uuid primary key, project_id uuid not null references public.portal_projects(id),
 feedback_id uuid not null, reviewer_id uuid not null default auth.uid() references auth.users(id),
 page text not null, version text not null, target text not null,
 result text not null check(result in ('통과','수정 필요')), created_at timestamptz not null default now(),
 foreign key(project_id,feedback_id) references public.portal_feedback(project_id,id),
 foreign key(project_id,page,version,target) references public.portal_preview_targets(project_id,page,version,target)
);
create index portal_reviews_feedback_idx on public.portal_reviews(project_id,feedback_id);
create index portal_reviews_reviewer_idx on public.portal_reviews(reviewer_id);
create index portal_reviews_target_idx on public.portal_reviews(project_id,page,version,target);
create table public.portal_replies (
 id uuid primary key, project_id uuid not null references public.portal_projects(id), feedback_id uuid not null,
 author_id uuid not null default auth.uid() references auth.users(id),
 body text not null check(length(trim(body)) between 1 and 1000), created_at timestamptz not null default now(),
 foreign key(project_id,feedback_id) references public.portal_feedback(project_id,id)
);
create index portal_replies_feedback_idx on public.portal_replies(project_id,feedback_id);
create index portal_replies_author_idx on public.portal_replies(author_id);
create table public.portal_decisions (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.portal_projects(id),
 title text not null check(length(trim(title)) between 1 and 100), detail text not null,
 resolved boolean not null default false, revision integer not null default 1
);
create index portal_decisions_project_idx on public.portal_decisions(project_id);

-- Invoker only: membership SELECT is limited to the caller's own row.
create function portal_private.has_role(p_project uuid, p_roles text[])
returns boolean language sql stable security invoker set search_path = '' as $$
 select exists(select 1 from public.portal_memberships m where m.project_id=p_project
 and m.user_id=(select auth.uid()) and m.role=any(p_roles));
$$;
revoke all on function portal_private.has_role(uuid,text[]) from public,anon,authenticated;
grant execute on function portal_private.has_role(uuid,text[]) to authenticated;

create function portal_private.bump_revision() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
 if new.revision <> old.revision then raise exception 'revision is server managed'; end if;
 new.revision := old.revision+1;
 return new;
end;
$$;
revoke all on function portal_private.bump_revision() from public,anon,authenticated;
create trigger portal_tasks_revision before update on public.portal_tasks for each row execute function portal_private.bump_revision();
create trigger portal_feedback_revision before update on public.portal_feedback for each row execute function portal_private.bump_revision();
create trigger portal_decisions_revision before update on public.portal_decisions for each row execute function portal_private.bump_revision();

-- Own membership only; no client write grant or write policy, including coordinators.
alter table public.portal_memberships enable row level security;
revoke all on public.portal_memberships from public,anon,authenticated;
grant select on public.portal_memberships to authenticated;
create policy membership_self on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));

alter table public.portal_projects enable row level security;
revoke all on public.portal_projects from public,anon,authenticated;
grant select on public.portal_projects to authenticated;
create policy member_read on public.portal_projects for select to authenticated using(portal_private.has_role(id,array['coordinator','developer','reviewer']));

alter table public.portal_phases enable row level security;
revoke all on public.portal_phases from public,anon,authenticated;
grant select on public.portal_phases to authenticated;
create policy member_read on public.portal_phases for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));

alter table public.portal_tasks enable row level security;
revoke all on public.portal_tasks from public,anon,authenticated;
grant select on public.portal_tasks to authenticated;
create policy member_read on public.portal_tasks for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));

alter table public.portal_preview_targets enable row level security;
revoke all on public.portal_preview_targets from public,anon,authenticated;
grant select on public.portal_preview_targets to authenticated;
create policy member_read on public.portal_preview_targets for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));

alter table public.portal_feedback enable row level security;
revoke all on public.portal_feedback from public,anon,authenticated;
grant select on public.portal_feedback to authenticated;
create policy member_read on public.portal_feedback for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));

alter table public.portal_reviews enable row level security;
revoke all on public.portal_reviews from public,anon,authenticated;
grant select on public.portal_reviews to authenticated;
create policy member_read on public.portal_reviews for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));

alter table public.portal_replies enable row level security;
revoke all on public.portal_replies from public,anon,authenticated;
grant select on public.portal_replies to authenticated;
create policy member_read on public.portal_replies for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));

alter table public.portal_decisions enable row level security;
revoke all on public.portal_decisions from public,anon,authenticated;
grant select on public.portal_decisions to authenticated;
create policy member_read on public.portal_decisions for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));

grant update(title,phase,owner,status,blocked) on public.portal_tasks to authenticated;
create policy task_edit on public.portal_tasks for update to authenticated
 using(portal_private.has_role(project_id,array['coordinator','developer']))
 with check(portal_private.has_role(project_id,array['coordinator','developer']));
grant insert(id,project_id,page,version,target,description,kind) on public.portal_feedback to authenticated;
create policy feedback_create on public.portal_feedback for insert to authenticated
 with check(author_id=(select auth.uid()) and portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
grant update(status) on public.portal_feedback to authenticated;
create policy feedback_process on public.portal_feedback for update to authenticated
 using(portal_private.has_role(project_id,array['coordinator','developer']))
 with check(portal_private.has_role(project_id,array['coordinator','developer']));
grant insert(id,project_id,feedback_id,page,version,target,result) on public.portal_reviews to authenticated;
create policy review_create on public.portal_reviews for insert to authenticated
 with check(reviewer_id=(select auth.uid()) and portal_private.has_role(project_id,array['coordinator','developer','reviewer'])
 and exists(select 1 from public.portal_feedback f where f.project_id=portal_reviews.project_id and f.id=portal_reviews.feedback_id and f.page=portal_reviews.page and f.target=portal_reviews.target));
grant insert(id,project_id,feedback_id,body) on public.portal_replies to authenticated;
create policy reply_create on public.portal_replies for insert to authenticated
 with check(author_id=(select auth.uid()) and portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
grant update(resolved) on public.portal_decisions to authenticated;
create policy decision_edit on public.portal_decisions for update to authenticated
 using(portal_private.has_role(project_id,array['coordinator']))
 with check(portal_private.has_role(project_id,array['coordinator']));
-- No DELETE / TRUNCATE / membership writes / public RPCs / security-definer functions / views.
-- Dummy project only. IDs are resolved from INSERT RETURNING, never copied between databases.
do $$
declare p uuid;
begin
 insert into public.portal_projects(name) values('화순 공동제작 개발 검증') returning id into p;
 insert into public.portal_phases(project_id,name,sort_order) values
 (p,'01 공동제작 기반',1),(p,'02 공동 저장',2),(p,'03 행정 업무',3),(p,'04 물품 관리',4);
 insert into public.portal_tasks(project_id,title,phase,owner) values
 (p,'공용 저장 검증','02 공동 저장','미배정'),(p,'교육일지 샘플 확인','01 공동제작 기반','미배정');
 insert into public.portal_decisions(project_id,title,detail) values(p,'검증 계정 및 역할 확인','실사용자 초대 없이 승인된 테스트 범위를 정합니다.');
 insert into public.portal_preview_targets(project_id,page,version,target,label)
 select p,'lesson',v,t,l from (values('sample-0.1'),('sample-0.2')) ver(v)
 cross join (values('lesson-summary','수업 기본정보'),('lesson-activity','활동 내용'),('lesson-observation','관찰 기록')) target(t,l);
end;
$$;
