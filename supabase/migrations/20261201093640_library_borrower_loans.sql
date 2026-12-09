begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.library_borrower_loans(
  p_project uuid, p_actor uuid, p_borrower uuid, p_loan uuid
) returns jsonb
language plpgsql stable security definer set search_path = '' set row_security = on as $summary$
declare
  selected_borrower uuid := p_borrower;
  borrower jsonb;
  result jsonb;
begin
  -- Keep authorization, lookup and aggregates in one statement snapshot.
  -- inventory_lock seeds practice recipients; this reader only reads the
  -- existing roster using the same verified inventory and recipient rights.
  if p_actor is null or p_actor is distinct from portal_private.foundation_actor()
     or not portal_private.inventory_can_read(p_project)
     or not portal_private.inventory_recipient_access(p_project) then
    raise exception using errcode='42501', message='library_borrower_permission_required';
  end if;
  if num_nonnulls(p_borrower,p_loan) <> 1 then
    raise exception using errcode='22023', message='library_invalid_borrower_query';
  end if;

  -- A receipt opened from a book must still refer to that specific open
  -- checkout, including when the book has since been loaned to someone else.
  if p_loan is not null then
    select l.borrower_id into selected_borrower from portal_private.library_loans l
      where l.project_id=p_project and l.id=p_loan and l.returned_at is null;
  end if;
  -- Existing book receipts remain available if a borrower leaves the active
  -- roster while still holding a copy. A roster selection must be active.
  select jsonb_build_object('id',r.id,'name',r.data->>'name','institutionNumber',coalesce(r.data->>'institutionNumber',''))
    into borrower from public.portal_operations_records r
    where r.project_id=p_project and r.entity='learner' and r.id=selected_borrower
      and (p_loan is not null or r.data->>'status'='active')
      and not portal_private.access_person_deleted(p_project,r.id)
      and (not portal_private.inventory_tester(p_project) or portal_private.inventory_fixture_matches(p_project,r.id,r.data));
  if not found then
    raise exception using errcode='23514', message='library_borrower_unavailable';
  end if;

  -- Returned copies can be archived or renumbered. Count their valid loan
  -- records directly; only a current loan needs live title/number data.
  with valid as (
    select l.id,l.book_id,l.loaned_at,l.returned_at,l.due_date,l.extended_at
      from portal_private.library_loans l
     where l.project_id=p_project and l.borrower_entity='learner' and l.borrower_id=selected_borrower
       and not exists (select from portal_private.library_copy_events e
                        where e.project_id=l.project_id and e.book_id=l.book_id and e.loan_id=l.id and e.action='correct_loan')
  ), numbered as (
    select l.*,coalesce(c."bookNumber",c.serial::text) as book_number,c.title from valid l
      left join portal_private.library_catalog c on l.returned_at is null and c.project_id=p_project and c.id=l.book_id
     where l.returned_at is not null or c.id is not null
  )
  select jsonb_build_object('borrower',borrower,'counts',jsonb_build_object(
      'total',count(*),'returned',count(*) filter (where n.returned_at is not null),'current',count(*) filter (where n.returned_at is null)),
    'loans',coalesce(jsonb_agg(jsonb_build_object(
      'loanId',n.id,'bookId',n.book_id,'bookNumber',n.book_number,'title',n.title,'loanedAt',n.loaned_at,
      'dueDate',coalesce(n.due_date,(n.loaned_at at time zone 'Asia/Seoul')::date+7),'extendedAt',n.extended_at
    ) order by n.loaned_at,portal_private.library_number_parts(n.book_number),n.id) filter (where n.returned_at is null),'[]'::jsonb))
    into result from numbered n;
  if p_loan is not null and not (result->'loans' @> jsonb_build_array(jsonb_build_object('loanId',p_loan))) then
    raise exception using errcode='23514', message='library_borrower_unavailable';
  end if;
  return result;
end;
$summary$;

create function public.portal_library_borrower_loans_v1(p_project_id uuid, p_expected_actor_id uuid,
  p_borrower_id uuid default null, p_loan_id uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select portal_private.library_borrower_loans(p_project_id,p_expected_actor_id,p_borrower_id,p_loan_id)
$$;

revoke all on function portal_private.library_borrower_loans(uuid,uuid,uuid,uuid),
  public.portal_library_borrower_loans_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_borrower_loans(uuid,uuid,uuid,uuid),
  public.portal_library_borrower_loans_v1(uuid,uuid,uuid,uuid) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;
