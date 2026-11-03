-- LOCAL REVIEW DRAFT ONLY. Apply only in isolated test fixtures after prior drafts.
-- No active client integration; no remote migration authorization implied.
begin;
alter table public.portal_document_revisions add column guideline_document_id uuid;
alter table public.portal_document_revisions add column guideline_revision integer;
alter table public.portal_document_revisions add constraint guideline_pair check((guideline_document_id is null)=(guideline_revision is null));
alter table public.portal_document_revisions add constraint guideline_version_fk foreign key(project_id,guideline_document_id,guideline_revision) references public.portal_document_revisions(project_id,document_id,revision);
-- Old rows are not guessed/backfilled. New submissions must have an exact guide.
create function portal_private.guard_guideline_baseline() returns trigger language plpgsql security invoker set search_path='' as $$
declare doc public.portal_work_documents%rowtype;
begin
 select * into doc from public.portal_work_documents where project_id=new.project_id and id=new.document_id;
 if not found then raise exception 'document unavailable'; end if;
 if doc.kind='submission' then
  if new.guideline_document_id is null or new.guideline_revision is null then raise exception 'exact guideline revision required'; end if;
  if not exists(select 1 from public.portal_work_documents g where g.project_id=new.project_id and g.id=new.guideline_document_id and g.kind='guideline' and g.workstream_id=doc.workstream_id) then raise exception 'guideline must belong to the same project and workstream'; end if;
 else
  if new.guideline_document_id is not null or new.guideline_revision is not null then raise exception 'guidelines cannot reference a submission baseline'; end if;
 end if;
 return new;
end $$;
revoke all on function portal_private.guard_guideline_baseline() from public,anon,authenticated;
create trigger guideline_baseline_guard before insert on public.portal_document_revisions for each row execute function portal_private.guard_guideline_baseline();
alter table portal_private.submission_receipts drop constraint submission_receipts_operation_check;
alter table portal_private.submission_receipts add constraint submission_receipts_operation_check check(operation in ('write_document','write_document_v2','review_document'));
-- New operation name avoids reinterpreting old request hashes under a changed API.
revoke execute on function public.portal_write_document(uuid,uuid,uuid,text,integer,text,text,text,text,uuid) from authenticated;
create function public.portal_write_document_v2(
 p_project uuid,p_area uuid,p_document uuid,p_kind text,p_expected_revision integer,
 p_title text,p_body text,p_test_summary text,p_source_commit text,p_guideline_document uuid,p_guideline_revision integer,p_request uuid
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
 payload:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('project',p_project,'area',p_area,'document',p_document,'kind',p_kind,'expected_revision',p_expected_revision,'title',p_title,'body',p_body,'test_summary',coalesce(p_test_summary,''),'source_commit',p_source_commit,'guideline_document',p_guideline_document,'guideline_revision',p_guideline_revision)::text,'UTF8')),'hex');
 -- Serialize only this actor's logical request. Hash collisions merely wait.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project::text||actor::text||'write_document_v2'||p_request::text,0));
 -- Lock waits can outlive an assignment. Never replay using pre-wait authority.
 permitted:=portal_private.has_role(p_project,array['coordinator']) or (p_kind='submission' and portal_private.can_edit_assigned_task(p_project,p_area,actor));
 if not coalesce(permitted,false) then raise exception 'current project role or assignment no longer permits this request'; end if;
 select * into receipt from portal_private.submission_receipts where project_id=p_project and actor_id=actor and operation='write_document_v2' and request_id=p_request;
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
 insert into public.portal_document_revisions(project_id,document_id,revision,title,body,test_summary,source_commit,guideline_document_id,guideline_revision,author_id) values(p_project,p_document,head+1,p_title,p_body,coalesce(p_test_summary,''),p_source_commit,p_guideline_document,p_guideline_revision,actor);
 result:=pg_catalog.jsonb_build_object('document_id',p_document,'revision',head+1);
 insert into portal_private.submission_receipts(project_id,actor_id,operation,request_id,payload_hash,result) values(p_project,actor,'write_document_v2',p_request,payload,result);
 return result;
end $$;
alter function public.portal_write_document_v2(uuid,uuid,uuid,text,integer,text,text,text,text,uuid,integer,uuid) owner to portal_submission_writer;
revoke all on function public.portal_write_document_v2(uuid,uuid,uuid,text,integer,text,text,text,text,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.portal_write_document_v2(uuid,uuid,uuid,text,integer,text,text,text,text,uuid,integer,uuid) to authenticated;
-- Review writes now use the same isolated role and enforced request receipts.
revoke insert(project_id,id,document_id,document_revision,outcome,body) on public.portal_document_reviews from authenticated;
revoke insert on public.portal_document_reviews from authenticated;
grant select,insert on public.portal_document_reviews to portal_submission_writer;
create policy rpc_review_read on public.portal_document_reviews for select to portal_submission_writer using(portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy rpc_review_create on public.portal_document_reviews for insert to portal_submission_writer with check(reviewer_id=(select auth.uid()) and (portal_private.has_role(project_id,array['coordinator']) or (outcome in ('comment','changes_requested') and portal_private.has_role(project_id,array['reviewer'])) or (outcome='comment' and portal_private.has_role(project_id,array['developer']))));
drop policy receipt_read on portal_private.submission_receipts;
drop policy receipt_create on portal_private.submission_receipts;
create policy receipt_read on portal_private.submission_receipts for select to portal_submission_writer using(actor_id=(select auth.uid()) and portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create policy receipt_create on portal_private.submission_receipts for insert to portal_submission_writer with check(actor_id=(select auth.uid()) and portal_private.has_role(project_id,array['coordinator','developer','reviewer']));
create function public.portal_review_document(p_project uuid,p_document uuid,p_revision integer,p_outcome text,p_body text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); permitted boolean; payload text; receipt portal_private.submission_receipts%rowtype; review_id uuid; result jsonb;
begin
 if actor is null then raise exception 'authentication required'; end if;
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' then raise exception 'reviews require READ COMMITTED isolation'; end if;
 if p_project is null or p_document is null or p_request is null or p_revision is null or p_revision<1 or p_outcome is null or p_outcome not in ('comment','changes_requested','accepted') then raise exception 'invalid review request'; end if;
 permitted:=portal_private.has_role(p_project,array['coordinator']) or (p_outcome in ('comment','changes_requested') and portal_private.has_role(p_project,array['reviewer'])) or (p_outcome='comment' and portal_private.has_role(p_project,array['developer']));
 if not coalesce(permitted,false) then raise exception 'current role does not permit this review'; end if;
 payload:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('project',p_project,'document',p_document,'revision',p_revision,'outcome',p_outcome,'body',p_body)::text,'UTF8')),'hex');
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project::text||actor::text||'review_document'||p_request::text,0));
 permitted:=portal_private.has_role(p_project,array['coordinator']) or (p_outcome in ('comment','changes_requested') and portal_private.has_role(p_project,array['reviewer'])) or (p_outcome='comment' and portal_private.has_role(p_project,array['developer']));
 if not coalesce(permitted,false) then raise exception 'current role no longer permits this review'; end if;
 if not exists(select 1 from public.portal_work_documents d join public.portal_document_revisions r on r.project_id=d.project_id and r.document_id=d.id where d.project_id=p_project and d.id=p_document and d.kind='submission' and r.revision=p_revision) then raise exception 'submission revision unavailable'; end if;
 select * into receipt from portal_private.submission_receipts where project_id=p_project and actor_id=actor and operation='review_document' and request_id=p_request;
 if found then
  if receipt.payload_hash<>payload then raise exception 'request ID reused with different payload'; end if;
  return receipt.result;
 end if;
 review_id:=pg_catalog.gen_random_uuid();
 insert into public.portal_document_reviews(project_id,id,document_id,document_revision,outcome,body,reviewer_id) values(p_project,review_id,p_document,p_revision,p_outcome,p_body,actor);
 result:=pg_catalog.jsonb_build_object('review_id',review_id,'document_id',p_document,'revision',p_revision,'outcome',p_outcome);
 insert into portal_private.submission_receipts(project_id,actor_id,operation,request_id,payload_hash,result) values(p_project,actor,'review_document',p_request,payload,result);
 return result;
end $$;
alter function public.portal_review_document(uuid,uuid,integer,text,text,uuid) owner to portal_submission_writer;
revoke all on function public.portal_review_document(uuid,uuid,integer,text,text,uuid) from public,anon,authenticated;
grant execute on function public.portal_review_document(uuid,uuid,integer,text,text,uuid) to authenticated;
commit;
