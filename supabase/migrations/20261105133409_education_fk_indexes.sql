-- Add support for actor references and exact content-version audit lookups.
-- The journals (project_id,session_id) primary key already selects at most one
-- head for its three version FKs, so avoid three redundant prefix indexes.
create index portal_education_sessions_creator_idx
  on public.portal_education_sessions(created_by);
create index portal_education_versions_creator_idx
  on public.portal_education_versions(created_by);
create index portal_education_events_actor_idx
  on public.portal_education_events(actor_id);
create index portal_education_receipts_actor_idx
  on public.portal_education_receipts(actor_id);
create index portal_education_events_content_idx
  on public.portal_education_events(project_id,session_id,content_version);
