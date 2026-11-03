-- REVIEW PROPOSAL ONLY. Not a migration and never applied to the remote project.
-- Requires existing collaboration_portal baseline. Apply once, transactionally,
-- only after reviewed approval + integration client/rollout tests.
-- No seeded users, member labels, owner-name inference, or real learner records.
begin;
create table public.portal_workstreams (
 project_id uuid not null references public.portal_projects(id),
 id uuid not null default gen_random_uuid(),
 parent_id uuid,
 title text not null check(length(trim(title)) between 1 and 100),
 purpose text not null default '' check(length(purpose)<=1000),
 stage text not null default 'planned' check(stage in ('planned','active','paused','archived')),
 revision integer not null default 1,
 primary key(project_id,id),
 foreign key(project_id,parent_id) references public.portal_workstreams(project_id,id),
 check(id is distinct from parent_id)
);
create index portal_workstreams_parent_idx on public.portal_workstreams(project_id,parent_id);
create table public.portal_workstream_assignments (
 project_id uuid not null,
 workstream_id uuid not null,
 user_id uuid not null,
 active boolean not null default true,
 primary key(project_id,workstream_id,user_id),
 foreign key(project_id,workstream_id) references public.portal_workstreams(project_id,id),
 foreign key(project_id,user_id) references public.portal_memberships(project_id,user_id) on delete cascade
);
create index portal_assignments_user_idx on public.portal_workstream_assignments(user_id,project_id,workstream_id);
-- Existing display-only owner strings remain untouched. NULL means unassigned.
alter table public.portal_tasks add column workstream_id uuid;
alter table public.portal_tasks add column assignee_user_id uuid;
alter table public.portal_tasks add constraint task_workstream_fk foreign key(project_id,workstream_id) references public.portal_workstreams(project_id,id);
alter table public.portal_tasks add constraint task_assignee_member_fk foreign key(project_id,assignee_user_id) references public.portal_memberships(project_id,user_id) on delete set null (assignee_user_id);
alter table public.portal_tasks add constraint task_assignee_requires_area check(assignee_user_id is null or workstream_id is not null);
create index portal_tasks_workstream_idx on public.portal_tasks(project_id,workstream_id);

alter table public.portal_workstreams enable row level security;
alter table public.portal_workstream_assignments enable row level security;
revoke all on public.portal_workstreams,public.portal_workstream_assignments from public,anon,authenticated;
grant select on public.portal_workstreams,public.portal_workstream_assignments to authenticated;
grant insert(project_id,id,parent_id,title,purpose,stage),update(parent_id,title,purpose,stage) on public.portal_workstreams to authenticated;
grant insert(project_id,workstream_id,user_id,active),update(active) on public.portal_workstream_assignments to authenticated;
create policy workstream_read on public.portal_workstreams for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy workstream_create on public.portal_workstreams for insert to authenticated with check(portal_private.has_role(project_id,array['coordinator']));
create policy workstream_edit on public.portal_workstreams for update to authenticated using(portal_private.has_role(project_id,array['coordinator'])) with check(portal_private.has_role(project_id,array['coordinator']));
-- UUID directory is deliberately restricted: own assignments or coordinator.
-- Does not disclose another person's email or grant auth.users access.
create policy assignment_read on public.portal_workstream_assignments for select to authenticated using(user_id=(select auth.uid()) or portal_private.has_role(project_id,array['coordinator']));
create policy assignment_create on public.portal_workstream_assignments for insert to authenticated with check(portal_private.has_role(project_id,array['coordinator']));
create policy assignment_edit on public.portal_workstream_assignments for update to authenticated using(portal_private.has_role(project_id,array['coordinator'])) with check(portal_private.has_role(project_id,array['coordinator']));
create trigger workstream_revision before update on public.portal_workstreams for each row execute function portal_private.bump_revision();

-- No SECURITY DEFINER. An advisory transaction lock serializes tree edits by
-- project. Reject snapshot isolation: waiting on a lock cannot refresh a
-- REPEATABLE READ/SERIALIZABLE snapshot. READ COMMITTED still requires real
-- multi-session validation of the trigger query after lock acquisition.
-- This still needs multi-session PostgreSQL concurrency validation before rollout.
create function portal_private.guard_workstream_tree() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
  raise exception 'tree changes require READ COMMITTED isolation';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.project_id::text,0));
 if new.parent_id is not null and exists (
  with recursive ancestors(id,parent_id) as (
   select w.id,w.parent_id from public.portal_workstreams w where w.project_id=new.project_id and w.id=new.parent_id
   union
   select w.id,w.parent_id from public.portal_workstreams w join ancestors a on w.id=a.parent_id where w.project_id=new.project_id
  ) select 1 from ancestors where id=new.id
 ) then raise exception 'workstream tree cycle'; end if;
 return new;
end $$;
revoke all on function portal_private.guard_workstream_tree() from public,anon,authenticated;
create trigger workstream_tree_guard before insert or update on public.portal_workstreams for each row execute function portal_private.guard_workstream_tree();

create function portal_private.can_edit_assigned_task(p_project uuid,p_area uuid,p_assignee uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select portal_private.has_role(p_project,array['developer']) and p_assignee=(select auth.uid()) and exists(
 select 1 from public.portal_workstream_assignments a where a.project_id=p_project and a.workstream_id=p_area and a.user_id=(select auth.uid()) and a.active);
$$;
revoke all on function portal_private.can_edit_assigned_task(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function portal_private.can_edit_assigned_task(uuid,uuid,uuid) to authenticated;
-- CRITICAL: replace broad permissive policy, do not OR a narrower one into it.
drop policy task_edit on public.portal_tasks;
create policy task_edit on public.portal_tasks for update to authenticated
 using(portal_private.has_role(project_id,array['coordinator']) or portal_private.can_edit_assigned_task(project_id,workstream_id,assignee_user_id))
 with check(portal_private.has_role(project_id,array['coordinator']) or portal_private.can_edit_assigned_task(project_id,workstream_id,assignee_user_id));
grant update(workstream_id,assignee_user_id) on public.portal_tasks to authenticated;
create function portal_private.guard_task_assignment() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if (new.workstream_id is distinct from old.workstream_id or (new.assignee_user_id is not null and new.assignee_user_id is distinct from old.assignee_user_id))
 and not portal_private.has_role(new.project_id,array['coordinator'])
 then raise exception 'only project coordinator changes task assignment'; end if;
 return new;
end $$;
revoke all on function portal_private.guard_task_assignment() from public,anon,authenticated;
create trigger task_assignment_guard before update on public.portal_tasks for each row execute function portal_private.guard_task_assignment();
commit;
