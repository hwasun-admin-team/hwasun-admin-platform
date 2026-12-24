begin;

grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Personal borrowing history is narrower than the catalog and the anonymous
-- ranking. Keep the caller, project and current page policy checks in the DB.
create function portal_private.library_reader_report(project uuid, actor uuid, q jsonb)
returns jsonb language plpgsql volatile security definer
set search_path='' set row_security=on set timezone='UTC' as $report$
declare
  kind text := q->>'kind';
  term text := lower(btrim(coalesce(q->>'search','')));
  reader_id uuid;
  as_of date;
  first_day date;
  annual_start date;
  cutoff timestamptz;
  page_limit integer;
  page_offset integer;
  result jsonb;
begin
  perform portal_private.inventory_lock(project,actor,false);
  if portal_private.access_admin(project) is not true
     or portal_private.access_can(project,'learners','read') is not true
     or portal_private.inventory_tester(project) is not false then
    raise exception using errcode='42501',message='library_reader_report_denied';
  end if;
  -- Library shares the inventory page policy, including role-level blocks.
  if (portal_private.role_page_read_v5(project,actor,5)->'allowedPages' ? 'operations-inventory') is not true then
    raise exception using errcode='42501',message='library_reader_report_denied';
  end if;

  if jsonb_typeof(q) is distinct from 'object' or kind is null or kind not in ('readers','loans')
     or portal_private.ops_date(q->'asOf') is not true
     or (q ? 'from' and portal_private.ops_date(q->'from') is not true)
     or portal_private.ops_integer(coalesce(q->'offset','0'::jsonb),0,2147483647) is not true
     or portal_private.ops_integer(coalesce(q->'limit','30'::jsonb),1,100) is not true then
    raise exception using errcode='22023',message='library_invalid_reader_report';
  end if;
  if kind='readers' then
    if q - array['kind','asOf','from','offset','limit','search'] <> '{}'::jsonb
       or (q ? 'search' and (jsonb_typeof(q->'search') <> 'string' or length(q->>'search')>100)) then
      raise exception using errcode='22023',message='library_invalid_reader_report';
    end if;
  else
    if q - array['kind','asOf','from','offset','limit','borrowerId'] <> '{}'::jsonb
       or portal_private.ops_uuid(q->'borrowerId') is not true then
      raise exception using errcode='22023',message='library_invalid_reader_report';
    end if;
    reader_id := (q->>'borrowerId')::uuid;
  end if;
  page_limit := coalesce((q->>'limit')::numeric::integer,30);
  page_offset := coalesce((q->>'offset')::numeric::integer,0);
  as_of := (q->>'asOf')::date;
  first_day := coalesce((q->>'from')::date,'-infinity'::date);
  if as_of > (statement_timestamp() at time zone 'Asia/Seoul')::date or first_day>as_of then
    raise exception using errcode='22023',message='library_invalid_reader_report';
  end if;
  annual_start := (as_of - interval '1 year')::date;
  cutoff := (as_of+1)::timestamp at time zone 'Asia/Seoul';

  -- A corrected loan never counts. Feedback is tied to this exact return,
  -- so a retracted return or a recommendation alone never implies a review.
  with history as materialized (
    select l.id,l.book_id,l.borrower_id,btrim(person.data->>'name') as reader_name,
           l.loaned_at,(l.loaned_at at time zone 'Asia/Seoul')::date as loan_date,
           case when l.returned_at<cutoff then l.returned_at end as returned_at,
           case when l.extended_at>=cutoff then l.due_date-7
                else coalesce(l.due_date,(l.loaned_at at time zone 'Asia/Seoul')::date+7) end as due_date,
           exists(select from portal_private.library_return_reviews r
                   where r.project_id=project and r.loan_id=l.id and r.returned_at=l.returned_at
                     and r.returned_at<cutoff
                     and r.review ~ U&'[^[:space:]\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]') as has_review
      from portal_private.library_loans l
      join public.portal_operations_records person
        on person.project_id=l.project_id and person.entity='learner' and person.id=l.borrower_id
     where l.project_id=project and l.loaned_at<cutoff
       and (reader_id is null or l.borrower_id=reader_id)
       and person.data->>'status'='active' and not portal_private.access_person_deleted(project,person.id)
       and not exists(select from portal_private.library_copy_events e
                       where e.project_id=project and e.loan_id=l.id and e.action='correct_loan')
  ), readers as (
    -- Disambiguate within the as-of borrower population before filtering
    -- or paging. Do not use birth dates, contact details or learner numbers.
    select borrower_id,
           case when count(*) over (partition by reader_name)>1
                then reader_name || ' (' || row_number() over (partition by reader_name order by borrower_id) || ')'
                else reader_name end as name,
           count(*) filter(where loan_date>=first_day) as loans,
           count(*) filter(where loan_date>=first_day and returned_at is null) as active,
           count(*) filter(where loan_date>=first_day and has_review) as reviews,
           min(loan_date) filter(where loan_date>=first_day) as first_loan,
           max(loan_date) as last_loan,
           count(*) filter(where loan_date>annual_start) as annual,
           (array_agg(book_id order by loaned_at desc,id desc))[1] as latest_book
      from history group by borrower_id,reader_name
  ), matches as materialized (
    select * from readers where loans>0 and (term='' or strpos(lower(name),term)>0)
  ), reader_page as (
    select * from matches order by loans desc,last_loan desc,name,borrower_id limit page_limit offset page_offset
  ), loan_page as (
    select * from history where loan_date>=first_day order by loaned_at desc,id desc limit page_limit offset page_offset
  )
  select case when kind='readers' then
    (select jsonb_build_object(
      'total',count(*),'totalLoans',coalesce(sum(loans),0),'totalActive',coalesce(sum(active),0),
      'totalReviews',coalesce(sum(reviews),0),
      'readers',(select coalesce(jsonb_agg(jsonb_build_object(
        'borrowerId',p.borrower_id,'name',p.name,'loanCount',p.loans,'activeCount',p.active,
        'returnedCount',p.loans-p.active,'reviewCount',p.reviews,'firstLoanDate',p.first_loan,
        'lastLoanDate',p.last_loan,'annualLoans',p.annual,'latestTitle',b.title)
        order by p.loans desc,p.last_loan desc,p.name,p.borrower_id),'[]'::jsonb)
        from reader_page p join portal_private.library_books b on b.project_id=project and b.id=p.latest_book)
    ) from matches)
  else
    jsonb_build_object(
      'total',(select count(*) from history where loan_date>=first_day),
      'loans',(select coalesce(jsonb_agg(jsonb_build_object(
        'loanId',p.id,'bookId',b.id,'bookNumber',s.book_number,'title',b.title,'author',b.author,
        'kdcClassification',b.kdc_classification,'loanedAt',p.loaned_at,'returnedAt',p.returned_at,
        'dueDate',p.due_date,'hasReview',p.has_review) order by p.loaned_at desc,p.id desc),'[]'::jsonb)
        from loan_page p join portal_private.library_books b on b.project_id=project and b.id=p.book_id
        -- An archived book's number can now belong to a different copy.
        left join portal_private.library_number_slots s on s.project_id=project and s.book_id=b.id)
    )
  end into result;
  return result;
end;
$report$;

create function public.portal_library_reader_report_v1(p_project_id uuid,p_expected_actor_id uuid,p_query jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select portal_private.library_reader_report(p_project_id,p_expected_actor_id,p_query);
$$;
revoke all on function portal_private.library_reader_report(uuid,uuid,jsonb),
  public.portal_library_reader_report_v1(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_reader_report(uuid,uuid,jsonb),
  public.portal_library_reader_report_v1(uuid,uuid,jsonb) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst, 'reload schema';
commit;
