begin;

-- Feedback belongs to one completed return, not permanently to the loan.
-- A correction clears returned_at; a later return gets its own timestamp.
create table portal_private.library_return_reviews (
  project_id uuid not null,
  loan_id uuid not null,
  returned_at timestamptz not null,
  actor_id uuid not null,
  request_id uuid not null,
  review text not null check (length(review) <= 200),
  recommend boolean not null,
  primary key (project_id, loan_id, returned_at),
  unique (project_id, actor_id, request_id),
  foreign key (project_id, loan_id) references portal_private.library_loans(project_id,id),
  foreign key (project_id, actor_id, request_id)
    references portal_private.library_requests(project_id,actor_id,request_id),
  check (review <> '' or recommend)
);
alter table portal_private.library_return_reviews enable row level security;
revoke all on portal_private.library_return_reviews from public, anon, authenticated, service_role;
grant select, insert on portal_private.library_return_reviews to portal_foundation_executor;
create policy library_return_reviews_read on portal_private.library_return_reviews
  for select to portal_foundation_executor using (true);
create policy library_return_reviews_insert on portal_private.library_return_reviews
  for insert to portal_foundation_executor with check (true);
create index library_voided_loans on portal_private.library_copy_events(project_id,loan_id)
  where action='correct_loan';

-- Only the private executor can read this projection. No borrower, staff,
-- receipt or loan identities enter either aggregation.
create view portal_private.library_reading_loans with (security_invoker=true) as
  select l.project_id, l.book_id, l.returned_at, nullif(r.review,'') as review, r.recommend
    from portal_private.library_loans l
    left join portal_private.library_return_reviews r
      on r.project_id=l.project_id and r.loan_id=l.id and r.returned_at=l.returned_at
   where not exists (select from portal_private.library_copy_events e
                      where e.project_id=l.project_id and e.loan_id=l.id and e.action='correct_loan');
revoke all on portal_private.library_reading_loans from public, anon, authenticated, service_role;
grant select on portal_private.library_reading_loans to portal_foundation_executor;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.library_return_review(project uuid, actor uuid, request uuid, cmd jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $return_review$
declare
  body text;
  recommended boolean;
  replay boolean;
  active_loan uuid;
  receipt jsonb;
  prior portal_private.library_return_reviews%rowtype;
begin
  -- Use the ordinary return's actor, project and write lock before reading a
  -- receipt or finding the open physical copy. The existing command remains
  -- responsible for revision checks and all circulation state changes.
  perform portal_private.inventory_lock(project,actor,true);
  if jsonb_typeof(cmd) is distinct from 'object' or cmd->>'op' is distinct from 'return'
     or portal_private.ops_uuid(cmd->'id') is not true then
    raise exception using errcode='22023', message='library_invalid_command';
  end if;
  if (cmd ? 'review' and jsonb_typeof(cmd->'review') <> 'string')
     or (cmd ? 'recommend' and jsonb_typeof(cmd->'recommend') <> 'boolean') then
    raise exception using errcode='22023', message='library_invalid_review';
  end if;
  body := regexp_replace(coalesce(cmd->>'review',''),'^[[:space:]]+|[[:space:]]+$','','g');
  recommended := coalesce((cmd->>'recommend')::boolean, false);
  if length(body) > 200 or translate(body,E'\n\r\t','') ~ '[[:cntrl:]]'
     or body ~ '[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+'
     or body ~ '(^|[^0-9])(0[0-9]{1,3}[ .-]?[0-9]{3,4}[ .-]?[0-9]{4}|[0-9]{6}[ -]?[1-8][0-9]{6})([^0-9]|$)' then
    raise exception using errcode='22023', message='library_invalid_review';
  end if;
  replay := exists(select from portal_private.library_requests r
                    where r.project_id=project and r.actor_id=actor and r.request_id=request);
  if not replay then
    select l.id into active_loan from portal_private.library_loans l
      where l.project_id=project and l.book_id=(cmd->>'id')::uuid and l.returned_at is null;
  end if;
  receipt := portal_private.library_command(project,actor,request,cmd - 'review' - 'recommend');
  if replay then
    -- Never attach a second submission to a newly opened loan, even if the
    -- original request used the old return endpoint without feedback.
    select * into prior from portal_private.library_return_reviews r
      where r.project_id=project and r.actor_id=actor and r.request_id=request;
    if coalesce(prior.review,'') <> body or coalesce(prior.recommend,false) <> recommended then
      raise exception using errcode='40001', message='library_request_conflict';
    end if;
  elsif body <> '' or recommended then
    insert into portal_private.library_return_reviews(project_id,loan_id,returned_at,actor_id,request_id,review,recommend)
      select project,l.id,l.returned_at,actor,request,body,recommended from portal_private.library_loans l
       where l.project_id=project and l.id=active_loan and l.returned_at is not null;
    if not found then
      raise exception using errcode='40001', message='library_revision_conflict';
    end if;
  end if;
  return receipt;
end;
$return_review$;

create function portal_private.library_reading(project uuid, actor uuid, q jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $reading$
declare
  kind text := q->>'kind';
  ordering text := coalesce(q->>'sort','loans');
  wanted text := coalesce(q->>'status','all');
  term text := lower(btrim(coalesce(q->>'search','')));
  page_limit integer;
  page_offset integer;
  copy_id uuid;
  result jsonb;
begin
  perform portal_private.inventory_lock(project,actor,false);
  if jsonb_typeof(q) is distinct from 'object' or kind is null or kind not in ('ranking','reviews')
     or portal_private.ops_integer(coalesce(q->'offset','0'::jsonb),0,2147483647) is not true
     or portal_private.ops_integer(coalesce(q->'limit','20'::jsonb),1,100) is not true then
    raise exception using errcode='22023', message='library_invalid_catalog_query';
  end if;
  page_limit := coalesce((q->>'limit')::integer,20);
  page_offset := coalesce((q->>'offset')::integer,0);

  if kind='reviews' then
    if portal_private.ops_uuid(q->'id') is not true or q - array['kind','id','limit','offset'] <> '{}'::jsonb then
      raise exception using errcode='22023', message='library_invalid_catalog_query';
    end if;
    copy_id := (q->>'id')::uuid;
    if not exists (select from portal_private.library_books b
                    where b.project_id=project and b.id=copy_id and b.deleted_at is null) then
      raise exception using errcode='22023', message='library_book_unavailable';
    end if;
    with readings as materialized (
      select r.review,r.recommend,r.returned_at from portal_private.library_reading_loans r
       where r.project_id=project and r.book_id=copy_id
    ), page as (
      select * from readings where review is not null order by returned_at desc,review,recommend
       limit page_limit offset page_offset
    )
    select jsonb_build_object(
      'id',copy_id, 'loanCount',count(*), 'reviewCount',count(review), 'recommendCount',count(*) filter(where recommend),
      'reviews',(select coalesce(jsonb_agg(jsonb_build_object('review',p.review,'recommend',p.recommend)
                        order by p.returned_at desc,p.review,p.recommend),'[]'::jsonb) from page p)
    ) into result from readings;
    return result;
  end if;

  if q - array['kind','sort','search','status','needsInfo','limit','offset'] <> '{}'::jsonb
     or ordering not in ('loans','recommendations') or length(term)>300
     or wanted not in ('all','verified','unverified','available','loaned','recheck','location-needed')
     or (q ? 'search' and jsonb_typeof(q->'search') <> 'string')
     or (q ? 'sort' and jsonb_typeof(q->'sort') <> 'string')
     or (q ? 'status' and jsonb_typeof(q->'status') <> 'string')
     or (q ? 'needsInfo' and jsonb_typeof(q->'needsInfo') <> 'boolean') then
    raise exception using errcode='22023', message='library_invalid_catalog_query';
  end if;
  -- Rank the whole authorized catalog before limiting. Counts describe the
  -- whole ledger, including when the requested slice is empty.
  with readings as (
    select r.book_id,count(*) as loans,count(r.review) as reviews,count(*) filter(where r.recommend) as recommendations
      from portal_private.library_reading_loans r where r.project_id=project group by r.book_id
  ), catalogue as materialized (
    select c.id,c.verified,c.loaned,c."condition",c."needsInfo",c."recheckReason" is not null as recheck,
           (c."storageLocation"='' or c."condition"='missing') as location_needed,
           (c.verified and not c.loaned and c."condition"='ok') as available,
           (coalesce(c."classificationCode" % 10 = 1,false) or coalesce(r.recommendations,0)>0) as featured,
           coalesce(r.loans,0) as loans,coalesce(r.reviews,0) as reviews,coalesce(r.recommendations,0) as recommendations,
           portal_private.library_number_parts(coalesce(c."bookNumber",c.serial::text)) as display_order,
           (term='' or coalesce(c."bookNumber",c.serial::text)=term or c."kdcClassification"=term
             or strpos(lower(c.title),term)>0 or strpos(lower(c.author),term)>0 or strpos(lower(c.publisher),term)>0
             or strpos(lower(c.barcode),term)>0 or lower(c.isbn)=regexp_replace(term,'[ -]','','g')) as matches_search
      from portal_private.library_catalog c left join readings r on r.book_id=c.id where c.project_id=project
  ), matches as materialized (
    select *, ordering='recommendations' and featured as priority
      from catalogue
     where matches_search
       and ("needsInfo" or not coalesce((q->>'needsInfo')::boolean,false))
       and (wanted='all' or (wanted='verified' and verified) or (wanted='unverified' and not verified)
         or (wanted='available' and available) or (wanted='loaned' and loaned)
         or (wanted='recheck' and recheck) or (wanted='location-needed' and location_needed))
  ), page as (
    select * from matches order by priority desc,loans desc,recommendations desc,display_order,id
      limit page_limit offset page_offset
  )
  select jsonb_build_object(
    'counts',(select jsonb_build_object('all',count(*),'unverified',count(*) filter(where not verified),
      'available',count(*) filter(where available),'loaned',count(*) filter(where loaned),
      'locationNeeded',count(*) filter(where location_needed),'recheck',count(*) filter(where recheck),
      'needsInfo',count(*) filter(where "needsInfo"),'recommended',count(*) filter(where featured or loans>0)) from catalogue),
    'total',(select count(*) from matches),
    'books',(select coalesce(jsonb_agg((to_jsonb(c) - 'project_id') || jsonb_build_object(
        'loanCount',p.loans,'reviewCount',p.reviews,'recommendCount',p.recommendations)
        order by p.priority desc,p.loans desc,p.recommendations desc,p.display_order,p.id),'[]'::jsonb)
      from page p join portal_private.library_catalog c on c.project_id=project and c.id=p.id)
  ) into result;
  return result;
end;
$reading$;

create function public.portal_library_return_review_v1(p_project_id uuid, p_expected_actor_id uuid, p_request_id uuid, p_command jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.library_return_review(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;
create function public.portal_library_reading_v1(p_project_id uuid, p_expected_actor_id uuid, p_query jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.library_reading(p_project_id,p_expected_actor_id,p_query);
$$;
revoke all on function portal_private.library_return_review(uuid,uuid,uuid,jsonb),portal_private.library_reading(uuid,uuid,jsonb),
  public.portal_library_return_review_v1(uuid,uuid,uuid,jsonb),public.portal_library_reading_v1(uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function portal_private.library_return_review(uuid,uuid,uuid,jsonb),portal_private.library_reading(uuid,uuid,jsonb),
  public.portal_library_return_review_v1(uuid,uuid,uuid,jsonb),public.portal_library_reading_v1(uuid,uuid,jsonb)
  to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;
