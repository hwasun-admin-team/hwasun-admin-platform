-- LOCAL REVIEW DRAFT ONLY. Requires both earlier proposal files.
-- Separate isolated role, no login, no BYPASSRLS, no schema creation rights.
-- This is not an authorized remote migration or a completed submission product.
begin;
create role portal_submission_writer nologin noinherit;
grant usage on schema public,portal_private,auth to portal_submission_writer;
grant execute on function auth.uid() to portal_submission_writer;
grant execute on function portal_private.has_role(uuid,text[]) to portal_submission_writer;
grant execute on function portal_private.can_edit_assigned_task(uuid,uuid,uuid) to portal_submission_writer;
grant select on public.portal_memberships,public.portal_workstreams,public.portal_workstream_assignments,public.portal_work_documents,public.portal_document_revisions to portal_submission_writer;
grant insert on public.portal_work_documents,public.portal_document_revisions to portal_submission_writer;
-- Row locking needs UPDATE privilege. No public function actually updates this
-- immutable shell. The role cannot log in and is not granted to client roles.
grant update(id) on public.portal_work_documents to portal_submission_writer;
create policy rpc_membership_self on public.portal_memberships for select to portal_submission_writer using(user_id=(select auth.uid()));
create policy rpc_assignment_self on public.portal_workstream_assignments for select to portal_submission_writer using(user_id=(select auth.uid()));
create policy rpc_workstream_read on public.portal_workstreams for select to portal_submission_writer using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy rpc_document_read on public.portal_work_documents for select to portal_submission_writer using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy rpc_revision_read on public.portal_document_revisions for select to portal_submission_writer using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy rpc_document_create on public.portal_work_documents for insert to portal_submission_writer with check(created_by=(select auth.uid()) and (portal_private.has_role(project_id,array['coordinator']) or (kind='submission' and portal_private.can_edit_assigned_task(project_id,workstream_id,(select auth.uid())))));
create policy rpc_document_lock on public.portal_work_documents for update to portal_submission_writer using(portal_private.has_role(project_id,array['coordinator']) or (created_by=(select auth.uid()) and kind='submission' and portal_private.can_edit_assigned_task(project_id,workstream_id,(select auth.uid())))) with check(created_by=(select auth.uid()) or portal_private.has_role(project_id,array['coordinator']));
create policy rpc_revision_create on public.portal_document_revisions for insert to portal_submission_writer with check(author_id=(select auth.uid()) and exists(select 1 from public.portal_work_documents d where d.project_id=portal_document_revisions.project_id and d.id=document_id and (portal_private.has_role(d.project_id,array['coordinator']) or (d.created_by=(select auth.uid()) and d.kind='submission' and portal_private.can_edit_assigned_task(d.project_id,d.workstream_id,(select auth.uid()))))));

create table portal_private.submission_receipts (
 project_id uuid not null references public.portal_projects(id),
 actor_id uuid not null references auth.users(id),
 operation text not null check(operation='write_document'),
 request_id uuid not null,
 payload_hash text not null check(length(payload_hash)=64),
 result jsonb not null,
 created_at timestamptz not null default now(),
 primary key(project_id,actor_id,operation,request_id)
);
alter table portal_private.submission_receipts enable row level security;
revoke all on portal_private.submission_receipts from public,anon,authenticated;
grant select,insert on portal_private.submission_receipts to portal_submission_writer;
create policy receipt_read on portal_private.submission_receipts for select to portal_submission_writer using(actor_id=(select auth.uid()) and portal_private.has_role(project_id,array['coordinator','developer']));
create policy receipt_create on portal_private.submission_receipts for insert to portal_submission_writer with check(actor_id=(select auth.uid()) and portal_private.has_role(project_id,array['coordinator','developer']));

-- Revoke column-level grants too: table-only REVOKE is not enough.
revoke insert(project_id,id,workstream_id,kind) on public.portal_work_documents from authenticated;
revoke insert(project_id,document_id,revision,title,body,test_summary,source_commit) on public.portal_document_revisions from authenticated;
revoke insert on public.portal_work_documents,public.portal_document_revisions from authenticated;

create function public.portal_write_document(
 p_project uuid,p_area uuid,p_document uuid,p_kind text,p_expected_revision integer,
 p_title text,p_body text,p_test_summary text,p_source_commit text,p_request uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 permitted boolean;
 payload text;
 receipt portal_private.submission_receipts%rowtype;
 doc public.portal_work_documents%rowtype;
 head integer;
 result jsonb;
begin
 if actor is null then raise exception 'authentication required'; end if;
 if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then raise exception 'document writes require READ COMMITTED isolation'; end if;
 if p_project is null or p_area is null or p_document is null or p_request is null or p_expected_revision is null or p_expected_revision<0 or p_kind not in ('guideline','submission') or p_kind is null then raise exception 'invalid document request'; end if;
 -- Current membership and assignment are checked before inspecting any receipt.
 permitted:=portal_private.has_role(p_project,array['coordinator']) or (p_kind='submission' and portal_private.can_edit_assigned_task(p_project,p_area,actor));
 if not coalesce(permitted,false) then raise exception 'current project role or assignment does not permit this request'; end if;
 if not exists(select 1 from public.portal_workstreams where project_id=p_project and id=p_area) then raise exception 'workstream not available'; end if;
 payload:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('project',p_project,'area',p_area,'document',p_document,'kind',p_kind,'expected_revision',p_expected_revision,'title',p_title,'body',p_body,'test_summary',coalesce(p_test_summary,''),'source_commit',p_source_commit)::text,'UTF8')),'hex');
 -- Serialize only this actor's logical request. Hash collisions merely wait.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project::text||actor::text||'write_document'||p_request::text,0));
 -- Lock waits can outlive an assignment. Never replay using pre-wait authority.
 permitted:=portal_private.has_role(p_project,array['coordinator']) or (p_kind='submission' and portal_private.can_edit_assigned_task(p_project,p_area,actor));
 if not coalesce(permitted,false) then raise exception 'current project role or assignment no longer permits this request'; end if;
 select * into receipt from portal_private.submission_receipts where project_id=p_project and actor_id=actor and operation='write_document' and request_id=p_request;
 if found then
  if receipt.payload_hash<>payload then raise exception 'request ID reused with different payload'; end if;
  return receipt.result;
 end if;
 select * into doc from public.portal_work_documents where project_id=p_project and id=p_document for update;
 if found then
  if doc.workstream_id<>p_area or doc.kind<>p_kind then raise exception 'document identity mismatch'; end if;
  if doc.created_by<>actor and not portal_private.has_role(p_project,array['coordinator']) then raise exception 'document belongs to another author'; end if;
 else
  if p_expected_revision<>0 then raise exception 'document missing or revision conflict'; end if;
  insert into public.portal_work_documents(project_id,id,workstream_id,kind,created_by) values(p_project,p_document,p_area,p_kind,actor);
 end if;
 select coalesce(max(revision),0) into head from public.portal_document_revisions where project_id=p_project and document_id=p_document;
 if head<>p_expected_revision then raise exception 'revision conflict: reload latest before resubmission'; end if;
 insert into public.portal_document_revisions(project_id,document_id,revision,title,body,test_summary,source_commit,author_id) values(p_project,p_document,head+1,p_title,p_body,coalesce(p_test_summary,''),p_source_commit,actor);
 result:=pg_catalog.jsonb_build_object('document_id',p_document,'revision',head+1);
 insert into portal_private.submission_receipts(project_id,actor_id,operation,request_id,payload_hash,result) values(p_project,actor,'write_document',p_request,payload,result);
 return result;
end $$;
alter function public.portal_write_document(uuid,uuid,uuid,text,integer,text,text,text,text,uuid) owner to portal_submission_writer;
revoke all on function public.portal_write_document(uuid,uuid,uuid,text,integer,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.portal_write_document(uuid,uuid,uuid,text,integer,text,text,text,text,uuid) to authenticated;
commit;
