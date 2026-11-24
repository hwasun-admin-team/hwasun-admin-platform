begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant usage, create on schema public, portal_private to portal_foundation_executor;

-- A catalog number identifies one physical copy. Different copies can carry the
-- same publisher barcode; the library's own project/copy QR disambiguates them.
create table portal_private.library_books (
  project_id uuid not null references public.portal_projects(id),
  id uuid not null default gen_random_uuid(),
  serial integer not null check (serial > 0),
  title text not null check (length(title) between 1 and 300 and btrim(title) <> ''),
  author text not null default '' check (length(author) <= 200),
  publisher text not null default '' check (length(publisher) <= 200),
  note text not null default '' check (length(note) <= 1000),
  barcode text check (length(barcode) between 1 and 160 and btrim(barcode) <> '' and barcode !~ '[[:cntrl:]]'),
  verified_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  primary key (project_id, id),
  unique (project_id, serial),
  check ((verified_at is null) = (barcode is null))
);
create index library_books_barcode on portal_private.library_books (project_id, barcode) where barcode is not null;

create table portal_private.library_loans (
  project_id uuid not null,
  id uuid not null default gen_random_uuid(),
  book_id uuid not null,
  borrower_id uuid not null,
  borrower_entity text not null default 'learner' check (borrower_entity = 'learner'),
  loaned_at timestamptz not null default clock_timestamp(),
  returned_at timestamptz check (returned_at >= loaned_at),
  primary key (project_id, id),
  foreign key (project_id, book_id) references portal_private.library_books (project_id, id),
  foreign key (project_id, borrower_entity, borrower_id) references public.portal_operations_records (project_id, entity, id)
);
create unique index library_one_open_loan on portal_private.library_loans (project_id, book_id) where returned_at is null;
create index library_copy_loan_history on portal_private.library_loans (project_id, book_id, loaned_at desc, id);
create index library_borrower_reference on portal_private.library_loans (project_id, borrower_entity, borrower_id);

-- Store the fingerprint instead of persisting a reusable recipient card token.
create table portal_private.library_requests (
  project_id uuid not null,
  actor_id uuid not null references auth.users(id),
  request_id uuid not null,
  operation text not null check (operation in ('create','verify','unverify','edit','loan','return')),
  command_hash bytea not null,
  book_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (project_id, actor_id, request_id),
  foreign key (project_id, book_id) references portal_private.library_books (project_id, id)
);
create index library_requests_actor on portal_private.library_requests (actor_id);
create index library_requests_book on portal_private.library_requests (project_id, book_id, created_at desc);

do $acl$
declare relation regclass;
begin
  foreach relation in array array['portal_private.library_books'::regclass,
      'portal_private.library_loans'::regclass, 'portal_private.library_requests'::regclass] loop
    execute format('alter table %s enable row level security', relation);
    execute format('revoke all on table %s from public, anon, authenticated, service_role', relation);
    execute format('grant select, insert on table %s to portal_foundation_executor', relation);
    execute format('create policy library_executor on %s to portal_foundation_executor using (true) with check (true)', relation);
  end loop;
end;
$acl$;
grant update (title, author, publisher, note, barcode, verified_at, revision) on portal_private.library_books to portal_foundation_executor;
grant update (returned_at) on portal_private.library_loans to portal_foundation_executor;

create view portal_private.library_catalog with (security_invoker = true) as
  select b.project_id, b.id, b.serial, b.title, b.author, b.publisher, b.note, b.barcode,
         b.verified_at is not null as verified, l.id is not null as loaned, b.revision
    from portal_private.library_books b
    left join portal_private.library_loans l on l.project_id = b.project_id and l.book_id = b.id and l.returned_at is null;
revoke all on portal_private.library_catalog from public, anon, authenticated, service_role;
grant select on portal_private.library_catalog to portal_foundation_executor;

set local role portal_foundation_executor;

create function portal_private.library_read(project uuid, actor uuid, q jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' set row_security = on as $read$
declare
  kind text := q->>'kind';
  term text := lower(btrim(coalesce(q->>'search','')));
  status text := coalesce(q->>'status','all');
  page_offset integer;
  page_limit integer;
  book_id uuid;
  show_names boolean;
  payload jsonb;
  counts jsonb;
begin
  perform portal_private.inventory_lock(project, actor, false);
  if jsonb_typeof(q) is distinct from 'object' or kind is null
      or kind not in ('list','book','barcode','labels','borrowers') or length(term) > 300 then
    raise exception using errcode = '22023', message = 'library_invalid_query';
  end if;
  if not portal_private.ops_integer(coalesce(q->'offset','0'::jsonb),0,2147483647)
      or not portal_private.ops_integer(coalesce(q->'limit','25'::jsonb),1,100) then
    raise exception using errcode = '22023', message = 'library_invalid_page';
  end if;
  page_offset := coalesce((q->>'offset')::integer, 0);
  page_limit := coalesce((q->>'limit')::integer, 25);

  if kind = 'list' then
    if status not in ('all','verified','unverified','available','loaned') then
      raise exception using errcode = '22023', message = 'library_invalid_status';
    end if;
    select jsonb_build_object('all',count(*),'unverified',count(*) filter (where not verified),
        'available',count(*) filter (where verified and not loaned),'loaned',count(*) filter (where loaned))
      into counts from portal_private.library_catalog where project_id = project;

    with matches as materialized (
      select c.id, c.serial from portal_private.library_catalog c where c.project_id = project
        and (status = 'all' or (status = 'verified' and c.verified) or (status = 'unverified' and not c.verified)
          or (status = 'available' and c.verified and not c.loaned) or (status = 'loaned' and c.loaned))
        and (term = '' or c.serial::text = term or strpos(lower(c.title),term) > 0
          or strpos(lower(c.author),term) > 0 or strpos(lower(c.publisher),term) > 0 or strpos(lower(c.barcode),term) > 0)
    ), page as (
      select m.id from matches m order by m.serial limit page_limit offset page_offset
    )
    select jsonb_build_object('counts',counts,'total',(select count(*) from matches),
      'books',coalesce(jsonb_agg(to_jsonb(c) - 'project_id' order by c.serial),'[]'::jsonb)) into payload
      from page join portal_private.library_catalog c on c.project_id = project and c.id = page.id;

  elsif kind = 'barcode' then
    if portal_private.ops_text(q->'barcode',160,true) is not true then
      raise exception using errcode = '22023', message = 'library_invalid_barcode';
    end if;
    with matches as materialized (
      select * from portal_private.library_catalog c where c.project_id = project and c.barcode = btrim(q->>'barcode')
    ), page as (select * from matches order by serial limit page_limit offset page_offset)
    select jsonb_build_object('books',coalesce(jsonb_agg(to_jsonb(page) - 'project_id' order by page.serial),'[]'::jsonb),
      'total',(select count(*) from matches)) into payload from page;

  elsif kind = 'labels' then
    if jsonb_typeof(q->'ids') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'library_invalid_labels';
    end if;
    if jsonb_array_length(q->'ids') not between 1 and 100
        or exists (select from jsonb_array_elements(q->'ids') i where portal_private.ops_uuid(i) is not true)
        or (select count(distinct i) from jsonb_array_elements(q->'ids') i) <> jsonb_array_length(q->'ids') then
      raise exception using errcode = '22023', message = 'library_invalid_labels';
    end if;
    select jsonb_build_object('books',coalesce(jsonb_agg(to_jsonb(c) - 'project_id' order by i.ord),'[]'::jsonb)) into payload
      from jsonb_array_elements_text(q->'ids') with ordinality i(id,ord)
      join portal_private.library_catalog c on c.project_id = project and c.id = i.id::uuid and c.verified;
    if jsonb_array_length(payload->'books') <> jsonb_array_length(q->'ids') then
      raise exception using errcode = '23514', message = 'library_labels_unavailable';
    end if;

  elsif kind = 'book' then
    if portal_private.ops_uuid(q->'id') is not true then
      raise exception using errcode = '22023', message = 'library_book_unavailable';
    end if;
    book_id := (q->>'id')::uuid;
    select jsonb_build_object('book',to_jsonb(c) - 'project_id') into payload
      from portal_private.library_catalog c where c.project_id = project and c.id = book_id;
    if not found then raise exception using errcode = '22023', message = 'library_book_unavailable'; end if;
    show_names := portal_private.access_can(project,'learners','read');
    return payload || jsonb_build_object('history',(
      select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'borrowerName',
          case when show_names and not portal_private.access_person_deleted(project,h.borrower_id)
               then coalesce(l.data->>'name','') else '' end,
          'loanedAt',h.loaned_at,'returnedAt',h.returned_at) order by h.loaned_at desc,h.id),'[]'::jsonb)
        from (select r.* from portal_private.library_loans r where r.project_id = project and r.book_id = (q->>'id')::uuid
              order by r.loaned_at desc,r.id limit 30) h
        left join public.portal_operations_records l on show_names and l.project_id = project and l.entity = 'learner' and l.id = h.borrower_id));

  else
    if not portal_private.access_can(project,'learners','read') then
      raise exception using errcode = '42501', message = 'library_borrower_permission_required';
    end if;
    with matches as materialized (
      select r.id, r.data->>'name' as name, coalesce(r.data->>'institutionNumber','') as "institutionNumber"
        from public.portal_operations_records r where r.project_id = project and r.entity = 'learner'
         and r.data->>'status' = 'active' and not portal_private.access_person_deleted(project,r.id)
         and (term = '' or strpos(lower(r.data->>'name'),term) > 0 or strpos(lower(r.data->>'institutionNumber'),term) > 0)
    ), page as (select * from matches order by name,id limit page_limit offset page_offset)
    select jsonb_build_object('borrowers',coalesce(jsonb_agg(to_jsonb(page) order by name,id),'[]'::jsonb),
        'total',(select count(*) from matches)) into payload from page;
  end if;
  return payload;
end;
$read$;

create function portal_private.library_command(project uuid, actor uuid, request uuid, cmd jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' set row_security = on as $write$
declare
  operation text := cmd->>'op';
  fingerprint bytea;
  prior portal_private.library_requests%rowtype;
  copy portal_private.library_books%rowtype;
  result_id uuid;
  recipient uuid;
  code text;
  required_keys text[];
begin
  -- Acquires the same project/authority lock used by recipient edits and QR
  -- revocation. Concurrent readers see a complete committed library operation.
  perform portal_private.inventory_lock(project, actor, true, coalesce(operation = 'loan',false));
  if request is null or jsonb_typeof(cmd) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'library_invalid_command';
  end if;
  case operation
    when 'create' then required_keys := array['op','title','barcode'];
    when 'verify' then required_keys := array['op','id','revision','barcode'];
    when 'unverify' then required_keys := array['op','id','revision'];
    when 'edit' then required_keys := array['op','id','revision','title','author','publisher','note'];
    when 'return' then required_keys := array['op','id','revision'];
    when 'loan' then
      required_keys := array['op','id','revision',case when cmd ? 'borrowerId' then 'borrowerId' else 'recipientToken' end];
    else raise exception using errcode = '22023', message = 'library_invalid_command';
  end case;
  if operation in ('create','verify') and cmd ? 'allowShared' then
    required_keys := array_append(required_keys,'allowShared');
    if jsonb_typeof(cmd->'allowShared') <> 'boolean' then
      raise exception using errcode = '22023', message = 'library_invalid_shared_flag';
    end if;
  end if;
  if not portal_private.ops_keys(cmd,required_keys)
      or (operation <> 'create' and (portal_private.ops_uuid(cmd->'id') is not true
        or not portal_private.ops_integer(cmd->'revision',1,2147483647)))
      or (operation in ('create','edit') and (portal_private.ops_text(cmd->'title',300,true) is not true
        or (cmd->>'title') ~ '[[:cntrl:]]|^[[:space:]]*$'))
      or (operation = 'edit' and not coalesce(portal_private.ops_text(cmd->'author',200) and
        portal_private.ops_text(cmd->'publisher',200) and portal_private.ops_text(cmd->'note',1000),false))
      or (operation in ('create','verify') and (portal_private.ops_text(cmd->'barcode',160,true) is not true
        or (cmd->>'barcode') ~ '[[:cntrl:]]|^[[:space:]]*$'))
      or (operation = 'loan' and portal_private.ops_uuid(coalesce(cmd->'borrowerId',cmd->'recipientToken')) is not true) then
    raise exception using errcode = '22023', message = 'library_invalid_command';
  end if;

  fingerprint := sha256(convert_to(cmd::text,'UTF8'));
  select * into prior from portal_private.library_requests r
    where r.project_id = project and r.actor_id = actor and r.request_id = request;
  if found then
    if prior.command_hash <> fingerprint then
      raise exception using errcode = '40001', message = 'library_request_conflict';
    end if;
    return jsonb_build_object('id',prior.book_id);
  end if;

  if operation <> 'create' then
    select * into copy from portal_private.library_books b
      where b.project_id = project and b.id = (cmd->>'id')::uuid for update;
    if not found then raise exception using errcode = '22023', message = 'library_book_unavailable'; end if;
    if copy.revision <> (cmd->>'revision')::integer then
      raise exception using errcode = '40001', message = 'library_revision_conflict';
    end if;
    result_id := copy.id;
  end if;
  if operation in ('create','verify') then
    code := btrim(cmd->>'barcode');
    if operation = 'verify' and copy.verified_at is not null then
      raise exception using errcode = '23514', message = 'library_book_already_verified';
    end if;
    if not coalesce((cmd->>'allowShared')::boolean,false) and exists (
      select from portal_private.library_books b where b.project_id = project and b.barcode = code
    ) then raise exception using errcode = '23514', message = 'library_shared_barcode'; end if;
  end if;

  case operation
    when 'create' then
      insert into portal_private.library_books(project_id,serial,title,barcode,verified_at)
        values (project,(select coalesce(max(b.serial),0)+1 from portal_private.library_books b where b.project_id = project),
                btrim(cmd->>'title'),code,clock_timestamp())
        returning id into result_id;
    when 'verify' then
      update portal_private.library_books set barcode = code, verified_at = clock_timestamp(), revision = revision+1
        where project_id = project and id = copy.id;
    when 'unverify' then
      if copy.verified_at is null then raise exception using errcode = '23514', message = 'library_book_unverified'; end if;
      if exists (select from portal_private.library_loans r where r.project_id = project and r.book_id = copy.id and r.returned_at is null) then
        raise exception using errcode = '23514', message = 'library_book_on_loan';
      end if;
      update portal_private.library_books set barcode = null, verified_at = null, revision = revision+1
        where project_id = project and id = copy.id;
    when 'edit' then
      update portal_private.library_books set title = btrim(cmd->>'title'), author = btrim(cmd->>'author'),
          publisher = btrim(cmd->>'publisher'), note = btrim(cmd->>'note'), revision = revision+1
        where project_id = project and id = copy.id;
    when 'loan' then
      if copy.verified_at is null then raise exception using errcode = '23514', message = 'library_book_unverified'; end if;
      if exists (select from portal_private.library_loans r where r.project_id = project and r.book_id = copy.id and r.returned_at is null) then
        raise exception using errcode = '23514', message = 'library_book_on_loan';
      end if;
      if cmd ? 'borrowerId' then recipient := (cmd->>'borrowerId')::uuid;
      else
        select learner_id into recipient from public.portal_inventory_recipient_qr
          where project_id = project and token = (cmd->>'recipientToken')::uuid and active;
      end if;
      if recipient is null or portal_private.inventory_recipient(project,recipient) is null then
        raise exception using errcode = '23514', message = 'library_borrower_unavailable';
      end if;
      insert into portal_private.library_loans(project_id,book_id,borrower_id) values (project,copy.id,recipient);
      update portal_private.library_books set revision = revision+1 where project_id = project and id = copy.id;
    when 'return' then
      update portal_private.library_loans set returned_at = clock_timestamp()
        where project_id = project and book_id = copy.id and returned_at is null;
      if not found then raise exception using errcode = '23514', message = 'library_no_open_loan'; end if;
      update portal_private.library_books set revision = revision+1 where project_id = project and id = copy.id;
  end case;
  insert into portal_private.library_requests(project_id,actor_id,request_id,operation,command_hash,book_id)
    values (project,actor,request,operation,fingerprint,result_id);
  return jsonb_build_object('id',result_id);
end;
$write$;

create function public.portal_library_read_v1(p_project_id uuid, p_expected_actor_id uuid, p_query jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_read(p_project_id,p_expected_actor_id,p_query);
$$;
create function public.portal_library_command_v1(p_project_id uuid, p_expected_actor_id uuid, p_request_id uuid, p_command jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_command(p_project_id,p_expected_actor_id,p_request_id,p_command);
$$;

revoke all on function portal_private.library_read(uuid,uuid,jsonb), portal_private.library_command(uuid,uuid,uuid,jsonb),
  public.portal_library_read_v1(uuid,uuid,jsonb), public.portal_library_command_v1(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.library_read(uuid,uuid,jsonb), portal_private.library_command(uuid,uuid,uuid,jsonb),
  public.portal_library_read_v1(uuid,uuid,jsonb), public.portal_library_command_v1(uuid,uuid,uuid,jsonb) to authenticated;

reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
