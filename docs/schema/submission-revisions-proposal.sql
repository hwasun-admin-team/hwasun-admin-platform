-- LOCAL REVIEW DRAFT ONLY. Requires workstream-access-proposal.sql.
-- No UI uses these tables. Do not apply remotely without reviewed migration.
begin;
create table public.portal_work_documents (
 project_id uuid not null,
 id uuid not null default gen_random_uuid(),
 workstream_id uuid not null,
 kind text not null check(kind in ('guideline','submission')),
 created_by uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(project_id,id),
 foreign key(project_id,workstream_id) references public.portal_workstreams(project_id,id)
);
create table public.portal_document_revisions (
 project_id uuid not null,
 document_id uuid not null,
 revision integer not null check(revision>0),
 title text not null check(length(trim(title)) between 1 and 120),
 body text not null check(length(trim(body)) between 1 and 10000),
 test_summary text not null default '' check(length(test_summary)<=2000),
 source_commit text check(source_commit is null or source_commit ~ '^[0-9a-f]{40}$'),
 author_id uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(project_id,document_id,revision),
 foreign key(project_id,document_id) references public.portal_work_documents(project_id,id)
);
create table public.portal_document_reviews (
 project_id uuid not null,
 id uuid not null default gen_random_uuid(),
 document_id uuid not null,
 document_revision integer not null,
 outcome text not null check(outcome in ('comment','changes_requested','accepted')),
 body text not null check(length(trim(body)) between 1 and 2000),
 reviewer_id uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(project_id,id),
 foreign key(project_id,document_id,document_revision) references public.portal_document_revisions(project_id,document_id,revision)
);
create index portal_documents_area_idx on public.portal_work_documents(project_id,workstream_id);
create index portal_document_reviews_revision_idx on public.portal_document_reviews(project_id,document_id,document_revision);
alter table public.portal_work_documents enable row level security;
alter table public.portal_document_revisions enable row level security;
alter table public.portal_document_reviews enable row level security;
revoke all on public.portal_work_documents,public.portal_document_revisions,public.portal_document_reviews from public,anon,authenticated;
grant select on public.portal_work_documents,public.portal_document_revisions,public.portal_document_reviews to authenticated;
grant insert(project_id,id,workstream_id,kind) on public.portal_work_documents to authenticated;
grant insert(project_id,document_id,revision,title,body,test_summary,source_commit) on public.portal_document_revisions to authenticated;
grant insert(project_id,id,document_id,document_revision,outcome,body) on public.portal_document_reviews to authenticated;
-- No update/delete grant or policy: old revisions/reviews remain immutable.
create policy document_read on public.portal_work_documents for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy revision_read on public.portal_document_revisions for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy document_review_read on public.portal_document_reviews for select to authenticated using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy document_create on public.portal_work_documents for insert to authenticated with check(
 created_by=(select auth.uid()) and (
 portal_private.has_role(project_id,array['coordinator']) or
 (kind='submission' and portal_private.can_edit_assigned_task(project_id,workstream_id,(select auth.uid())))
 ));
create policy revision_create on public.portal_document_revisions for insert to authenticated with check(
 author_id=(select auth.uid()) and exists(
 select 1 from public.portal_work_documents d where d.project_id=portal_document_revisions.project_id and d.id=document_id
 and (portal_private.has_role(d.project_id,array['coordinator']) or
 (d.kind='submission' and d.created_by=(select auth.uid()) and portal_private.can_edit_assigned_task(d.project_id,d.workstream_id,(select auth.uid()))))
 ));
create policy document_review_create on public.portal_document_reviews for insert to authenticated with check(
 reviewer_id=(select auth.uid()) and (
 portal_private.has_role(project_id,array['coordinator']) or
 (outcome in ('comment','changes_requested') and portal_private.has_role(project_id,array['reviewer'])) or
 (outcome='comment' and portal_private.has_role(project_id,array['developer']))
 ));
-- Client proposes the next ordinal as its expected version. The unique key is
-- the final atomic CAS boundary. Two competing same-next-version inserts cannot
-- both succeed, even when their earlier reads observed the same head.
create function portal_private.guard_document_revision() returns trigger language plpgsql security invoker set search_path='' as $$
declare expected integer;
begin
 select coalesce(max(r.revision),0)+1 into expected from public.portal_document_revisions r where r.project_id=new.project_id and r.document_id=new.document_id;
 if new.revision <> expected then raise exception 'revision conflict: reload the latest document'; end if;
 return new;
end $$;
revoke all on function portal_private.guard_document_revision() from public,anon,authenticated;
create trigger document_revision_guard before insert on public.portal_document_revisions for each row execute function portal_private.guard_document_revision();
commit;
