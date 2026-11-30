begin;

alter table portal_private.library_books
  add column storage_location text not null default '' check (length(storage_location) <= 120 and storage_location !~ '[[:cntrl:]]'),
  add column isbn text check (isbn ~ '^([0-9]{9}[0-9X]|(978|979)[0-9]{10})$'),
  add column copy_condition text not null default 'ok' check (copy_condition in ('ok','missing','damaged'));

alter table portal_private.library_loans drop constraint library_loans_book_selection_check;
alter table portal_private.library_loans
  add constraint library_loans_book_selection_check check (book_selection in ('qr','ledger','serial')),
  add column return_selection text check (return_selection in ('qr','serial'));
alter table portal_private.library_requests drop constraint library_requests_operation_check;
alter table portal_private.library_requests add constraint library_requests_operation_check
  check (operation in ('create','verify','unverify','edit','loan','return','delete','condition','correct_loan','correct_return'));

create table portal_private.library_copy_events (
  project_id uuid not null,
  id uuid default gen_random_uuid() not null,
  book_id uuid not null,
  loan_id uuid,
  actor_id uuid not null references auth.users(id),
  occurred_at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('condition','correct_loan','correct_return')),
  reason text not null check (length(btrim(reason)) between 1 and 300 and reason !~ '[[:cntrl:]]'),
  prior_condition text check (prior_condition in ('ok','missing','damaged')),
  next_condition text check (next_condition in ('ok','missing','damaged')),
  prior_returned_at timestamptz,
  prior_return_selection text check (prior_return_selection in ('qr','serial')),
  primary key (project_id,id),
  foreign key (project_id,book_id) references portal_private.library_books(project_id,id),
  foreign key (project_id,loan_id) references portal_private.library_loans(project_id,id),
  check ((action = 'condition') = (loan_id is null))
);
create index library_copy_events_by_book on portal_private.library_copy_events(project_id,book_id,occurred_at desc,id);
alter table portal_private.library_copy_events enable row level security;
revoke all on portal_private.library_copy_events from public, anon, authenticated, service_role;
grant select,insert on portal_private.library_copy_events to portal_foundation_executor;
create policy library_copy_events_executor on portal_private.library_copy_events
  to portal_foundation_executor using (true) with check (true);

grant update (storage_location,isbn,copy_condition) on portal_private.library_books to portal_foundation_executor;
grant update (return_selection) on portal_private.library_loans to portal_foundation_executor;

create or replace view portal_private.library_catalog with (security_invoker = true) as
  select b.project_id, b.id, b.serial, b.title, b.author, b.publisher, b.note, b.barcode,
         b.verified_at is not null as verified, l.id is not null as loaned, b.revision,
         meta.missing as "needsInfo", meta.missing and origin.added as quick, origin.added as "manuallyAdded",
         b.classification_code as "classificationCode", b.storage_location as "storageLocation", b.isbn,
         b.copy_condition as "condition"
    from portal_private.library_books b
    cross join lateral (values (b.author ~ '^[[:space:]]*$' or b.publisher ~ '^[[:space:]]*$')) meta(missing)
    cross join lateral (select exists (
      select from portal_private.library_requests r
       where r.project_id = b.project_id and r.book_id = b.id and r.operation = 'create'
    ) as added) origin
    left join portal_private.library_loans l on l.project_id = b.project_id and l.book_id = b.id and l.returned_at is null
   where b.deleted_at is null;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

-- Incremental replacements preserve deployed command validation, request replay,
-- account scopes, and the library's project write lock from previous migrations.
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$  required_keys text[];$before$,
      $after$  required_keys text[];
  loan_entry portal_private.library_loans%rowtype;
  copy_offset integer;
  new_copy_id uuid;
  first_serial integer;$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$    when 'create' then required_keys := array['op','title','barcode'];$before$,
      $after$    when 'create' then required_keys := array['op','title','barcode'];
    when 'copy' then required_keys := array['op','id','revision','count'];
    when 'condition' then required_keys := array['op','id','revision','condition','reason'];
    when 'correct_loan' then required_keys := array['op','id','revision','loanId','reason'];
    when 'correct_return' then required_keys := array['op','id','revision','loanId','reason'];$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$cmd->>'bookSelection' in ('qr','ledger')$before$,
      $after$cmd->>'bookSelection' in ('qr','ledger','serial')$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$  if not portal_private.ops_keys(cmd,required_keys)$before$,
      $after$  if operation = 'return' and cmd ? 'bookSelection' then
    if coalesce(cmd->>'bookSelection','') not in ('qr','serial') then
      raise exception using errcode='22023', message='library_invalid_book_selection';
    end if;
    required_keys := array_append(required_keys,'bookSelection');
  end if;
  if operation in ('create','edit') and cmd ? 'storageLocation' then
    if portal_private.ops_text(cmd->'storageLocation',120) is not true or cmd->>'storageLocation' ~ '[[:cntrl:]]' then
      raise exception using errcode='22023', message='library_invalid_location';
    end if;
    required_keys := array_append(required_keys,'storageLocation');
  end if;
  if operation in ('create','edit') and cmd ? 'isbn' then
    if cmd->'isbn' <> 'null'::jsonb and
        (jsonb_typeof(cmd->'isbn') <> 'string' or cmd->>'isbn' !~ '^([0-9]{9}[0-9X]|(978|979)[0-9]{10})$') then
      raise exception using errcode='22023', message='library_invalid_isbn';
    end if;
    required_keys := array_append(required_keys,'isbn');
  end if;
  if (operation = 'copy' and portal_private.ops_integer(cmd->'count',1,20) is not true)
     or (operation = 'condition' and coalesce(cmd->>'condition','') not in ('ok','missing','damaged'))
     or (operation in ('correct_loan','correct_return') and portal_private.ops_uuid(cmd->'loanId') is not true)
     or (operation in ('condition','correct_loan','correct_return') and
         (portal_private.ops_text(cmd->'reason',300,true) is not true or cmd->>'reason' ~ '[[:cntrl:]]')) then
    raise exception using errcode='22023', message='library_invalid_copy_event';
  end if;
  if not portal_private.ops_keys(cmd,required_keys)$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$insert into portal_private.library_books(project_id,serial,title,barcode,verified_at)$before$,
      $after$insert into portal_private.library_books(project_id,serial,title,barcode,verified_at,storage_location,isbn)$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$btrim(cmd->>'title'),code,clock_timestamp())$before$,
      $after$btrim(cmd->>'title'),code,clock_timestamp(),coalesce(btrim(cmd->>'storageLocation'),''),cmd->>'isbn')$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$    when 'edit' then
      update portal_private.library_books set title$before$,
      $after$    when 'copy' then
      first_serial := (select coalesce(max(b.serial),0)+1 from portal_private.library_books b where b.project_id=project);
      for copy_offset in 0..(cmd->>'count')::integer-1 loop
        insert into portal_private.library_books(project_id,serial,title,author,publisher,classification_code,isbn)
          values(project,first_serial+copy_offset,copy.title,copy.author,copy.publisher,copy.classification_code,copy.isbn)
          returning id into new_copy_id;
        insert into portal_private.library_requests(project_id,actor_id,request_id,operation,command_hash,book_id)
          values(project,actor,case when copy_offset=0 then request else gen_random_uuid() end,'create',fingerprint,new_copy_id);
        if copy_offset=0 then result_id:=new_copy_id; end if;
      end loop;
      return jsonb_build_object('id',result_id);
    when 'condition' then
      if cmd->>'condition'=copy.copy_condition then
        raise exception using errcode='23514', message='library_copy_condition_unchanged';
      end if;
      insert into portal_private.library_copy_events(project_id,book_id,actor_id,action,reason,prior_condition,next_condition)
        values(project,copy.id,actor,operation,btrim(cmd->>'reason'),copy.copy_condition,cmd->>'condition');
      update portal_private.library_books set copy_condition=cmd->>'condition', revision=revision+1
        where project_id=project and id=copy.id;
    when 'correct_loan','correct_return' then
      -- Any later checkout has precedence over an older transaction.
      select * into loan_entry from portal_private.library_loans r
        where r.project_id=project and r.book_id=copy.id order by r.loaned_at desc,r.id limit 1;
      if not found or loan_entry.id<>(cmd->>'loanId')::uuid
        or (operation='correct_loan' and loan_entry.returned_at is not null)
        or (operation='correct_return' and (loan_entry.returned_at is null or exists (
          select from portal_private.library_copy_events e where e.project_id=project and e.loan_id=loan_entry.id and e.action='correct_loan'
        ))) then
        raise exception using errcode='40001', message='library_correction_target_changed';
      end if;
      insert into portal_private.library_copy_events(project_id,book_id,loan_id,actor_id,action,reason,prior_returned_at,prior_return_selection)
        values(project,copy.id,loan_entry.id,actor,operation,btrim(cmd->>'reason'),loan_entry.returned_at,loan_entry.return_selection);
      update portal_private.library_loans
        set returned_at=case when operation='correct_loan' then clock_timestamp() end, return_selection=null
        where project_id=project and id=loan_entry.id;
      update portal_private.library_books set revision=revision+1 where project_id=project and id=copy.id;
    when 'edit' then
      update portal_private.library_books set title$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$          classification_code = case when cmd ? 'classificationCode' then (cmd->>'classificationCode')::smallint else copy.classification_code end,$before$,
      $after$          classification_code = case when cmd ? 'classificationCode' then (cmd->>'classificationCode')::smallint else copy.classification_code end,
          storage_location=case when cmd ? 'storageLocation' then btrim(cmd->>'storageLocation') else copy.storage_location end,
          isbn=case when cmd ? 'isbn' then cmd->>'isbn' else copy.isbn end,$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$    when 'loan' then
      if copy.verified_at is null$before$,
      $after$    when 'loan' then
      if copy.copy_condition <> 'ok' then raise exception using errcode='23514', message='library_condition_blocks_loan'; end if;
      if copy.verified_at is null$after$),
    ('portal_private.library_command(uuid,uuid,uuid,jsonb)', $before$update portal_private.library_loans set returned_at = clock_timestamp()$before$,
      $after$update portal_private.library_loans set returned_at = clock_timestamp(), return_selection=cmd->>'bookSelection'$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$'available','loaned')$before$,
      $after$'available','loaned','location-needed')$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$select c.id, c.serial, c.verified, c.loaned, c."needsInfo",$before$,
      $after$select c.id,c.serial,c.verified,c.loaned,c."needsInfo",c."condition",
           (c."storageLocation"='' or c."condition"='missing') as location_needed,$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$or strpos(lower(c.barcode),term) > 0) as matches_search$before$,
      $after$or strpos(lower(c.barcode),term) > 0 or lower(c.isbn)=regexp_replace(term,'[ -]','','g')) as matches_search$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$(wanted_status = 'available' and verified and not loaned)$before$,
      $after$(wanted_status='available' and verified and not loaned and "condition"='ok')
         or (wanted_status='location-needed' and location_needed)$after$),
    ('portal_private.library_catalog_page(uuid,uuid,jsonb)', $before$'available',count(*) filter (where verified and not loaned),$before$,
      $after$'available',count(*) filter (where verified and not loaned and "condition"='ok'),
        'locationNeeded',count(*) filter (where location_needed),$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$('list','book','barcode','labels','borrowers')$before$,
      $after$('list','book','barcode','labels','borrowers','serial')$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$  if kind = 'list' then$before$,
      $after$  if kind='serial' then
    if not portal_private.ops_keys(q,array['kind','serial']) or portal_private.ops_integer(q->'serial',1,2147483647) is not true then
      raise exception using errcode='22023', message='library_invalid_serial';
    end if;
    select c.id into book_id from portal_private.library_catalog c
      where c.project_id=project and c.serial=(q->>'serial')::integer;
    if not found then raise exception using errcode='22023', message='library_book_unavailable'; end if;
    return portal_private.library_read(project,actor,jsonb_build_object('kind','book','id',book_id));
  elsif kind = 'list' then$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$'bookSelection',h.book_selection)$before$,
      $after$'bookSelection',h.book_selection,'returnSelection',h.return_selection,
          'cancelled',exists(select from portal_private.library_copy_events e
            where e.project_id=project and e.loan_id=h.id and e.action='correct_loan'))$after$),
    ('portal_private.library_read(uuid,uuid,jsonb)', $before$and l.id = h.borrower_id));$before$,
      $after$and l.id = h.borrower_id))
      || jsonb_build_object('events',case when portal_private.access_can(project,'inventory','write') then (
        select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'actorId',e.actor_id,'when',e.occurred_at,'action',e.action,
          'reason',e.reason,'loanId',e.loan_id,'priorReturnedAt',e.prior_returned_at) order by e.occurred_at desc,e.id),'[]'::jsonb)
          from (select * from portal_private.library_copy_events x where x.project_id=project and x.book_id=(q->>'id')::uuid
                order by x.occurred_at desc,x.id limit 30) e
      ) else '[]'::jsonb end);$after$)
  ) patches(signature,anchor,replacement)
  loop
    definition:=pg_get_functiondef(change.signature::regprocedure);
    if cardinality(string_to_array(definition,change.anchor))<>2 then
      raise exception 'unexpected library workflow definition for %',change.signature;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
