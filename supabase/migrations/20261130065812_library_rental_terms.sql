begin;

-- Old loans retain their original selection metadata. Their initial return
-- date is derived from the recorded checkout when displayed or extended.
alter table portal_private.library_loans
  add column due_date date,
  add column rental_kind text,
  add column approver_name text,
  add column loaned_by uuid references auth.users(id),
  add column extended_at timestamptz,
  add column extended_by uuid references auth.users(id),
  add column extended_by_name text,
  add constraint library_loan_rental_approval check (
    (rental_kind is null and loaned_by is null and approver_name is null)
    or (rental_kind is not null and loaned_by is not null and due_date is not null and (
      (rental_kind='qr' and approver_name is null)
      or (rental_kind='manual' and approver_name is not null and approver_name = btrim(approver_name)
        and length(approver_name) between 1 and 120 and approver_name !~ '[[:cntrl:]]|^[[:space:]]*$')
    ))
  ),
  add constraint library_loan_extension_record check (
    (extended_at is null and extended_by is null and extended_by_name is null)
    or (extended_at is not null and extended_at >= loaned_at and extended_by is not null and due_date is not null)
  ),
  add constraint library_loan_due_period check (
    due_date is null or due_date=(loaned_at at time zone 'Asia/Seoul')::date
      + case when extended_at is null then 7 else 14 end
  );
alter table portal_private.library_requests drop constraint library_requests_operation_check;
alter table portal_private.library_requests add constraint library_requests_operation_check
  check (operation in ('create','verify','unverify','edit','loan','return','delete','condition',
    'correct_loan','correct_return','recheck','renew'));

grant update (due_date,extended_at,extended_by,extended_by_name) on portal_private.library_loans to portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Extend the existing project's permission check, book revision, and request
-- replay under its write lock. Match every anchor before changing the RPCs.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$  required_keys text[];$before$,
      $after$  required_keys text[];
  rented_at timestamptz;
  manual_rental boolean;$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$coalesce(operation = 'loan',false)$before$,
      $after$coalesce(operation in ('loan','renew'),false)$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$    when 'return' then required_keys := array['op','id','revision'];$before$,
      $after$    when 'return' then required_keys := array['op','id','revision'];
    when 'renew' then required_keys := array['op','id','revision','loanId'];$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$  if not portal_private.ops_keys(cmd,required_keys)$before$,
      $after$  if operation='loan' and cmd ? 'approverName' then
    required_keys := array_append(required_keys,'approverName');
  end if;
  if operation='renew' and portal_private.ops_uuid(cmd->'loanId') is not true then
    raise exception using errcode='22023', message='library_invalid_command';
  end if;
  if not portal_private.ops_keys(cmd,required_keys)$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$      insert into portal_private.library_loans(project_id,book_id,borrower_id,book_selection)
        values (project,copy.id,recipient,cmd->>'bookSelection');$before$,
      $after$      manual_rental := cmd->>'bookSelection' is distinct from 'qr' or cmd ? 'borrowerId';
      if manual_rental and (not (cmd ? 'approverName') or coalesce(cmd->>'approverName','') ~ '^[[:space:]]*$') then
        raise exception using errcode='22023', message='library_manual_approver_required';
      end if;
      if cmd ? 'approverName' and (not manual_rental
          or portal_private.ops_text(cmd->'approverName',120,true) is not true
          or cmd->>'approverName' ~ '[[:cntrl:]]') then
        raise exception using errcode='22023', message='library_invalid_approver_name';
      end if;
      rented_at := clock_timestamp();
      insert into portal_private.library_loans(project_id,book_id,borrower_id,book_selection,loaned_at,
          due_date,rental_kind,approver_name,loaned_by)
        values(project,copy.id,recipient,cmd->>'bookSelection',rented_at,
          (rented_at at time zone 'Asia/Seoul')::date+7,
          case when manual_rental then 'manual' else 'qr' end,btrim(cmd->>'approverName'),actor);$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)',
      $before$    when 'return' then
      update portal_private.library_loans$before$,
      $after$    when 'renew' then
      select l.* into loan_entry from portal_private.library_loans l
        where l.project_id=project and l.book_id=copy.id and l.id=(cmd->>'loanId')::uuid and l.returned_at is null;
      if not found then
        raise exception using errcode='40001', message='library_renew_target_changed';
      end if;
      if loan_entry.extended_at is not null then
        raise exception using errcode='23514', message='library_loan_already_extended';
      end if;
      update portal_private.library_loans l set
        due_date=coalesce(l.due_date,(l.loaned_at at time zone 'Asia/Seoul')::date+7)+7,
        extended_at=clock_timestamp(),extended_by=actor,extended_by_name=portal_private.library_audit_actor_name(project,actor)
        where l.project_id=project and l.id=loan_entry.id;
      update portal_private.library_books set revision=revision+1 where project_id=project and id=copy.id;
    when 'return' then
      update portal_private.library_loans$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)',
      $before$'bookSelection',h.book_selection,'returnSelection',h.return_selection,$before$,
      $after$'bookSelection',h.book_selection,'returnSelection',h.return_selection,
          'rentalKind',h.rental_kind,
          'dueDate',coalesce(h.due_date,(h.loaned_at at time zone 'Asia/Seoul')::date+7),
          'approverName',case when show_names then h.approver_name end,
          'extendedAt',h.extended_at,
          'extendedByName',case when show_names then h.extended_by_name end,$after$),
    ('portal_private.library_circulation_lookup(uuid,uuid,uuid)',
      $before$and r.operation in ('loan','return','correct_loan','correct_return');$before$,
      $after$and r.operation in ('loan','return','correct_loan','correct_return','renew');$after$)
  ) as patches(signature,anchor,replacement)
  loop
    definition := pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(definition,change.anchor)) <> 2 then
      raise exception 'Unexpected library rental definition for %',change.signature;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
notify pgrst,'reload schema';
commit;
