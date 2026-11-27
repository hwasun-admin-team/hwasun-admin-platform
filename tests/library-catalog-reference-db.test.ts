import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const source = randomUUID(), sandbox = randomUUID(), unrelated = randomUUID();
const tester = randomUUID(), peer = randomUUID(), owner = randomUUID();
const borrower = randomUUID(), practiceBook = randomUUID(), unrelatedBook = randomUUID();

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create role catalog_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to catalog_migrator;
    alter schema public owner to catalog_migrator;
    create schema auth authorization catalog_migrator;
    create schema storage authorization catalog_migrator;
    set session authorization catalog_migrator;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,
      banned_until timestamptz,is_anonymous boolean default false,raw_user_meta_data jsonb default '{}');
    alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,storage to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),
      name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.objects enable row level security;
    grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant='';
    alter default privileges in schema public grant execute on functions to service_role;
  `);
  const directory = "supabase/migrations";
  const dependencies = new Set([
    "collaboration_portal", "actual_document_library", "protected_foundation_library", "foundation_member_enrollment",
    "operations_ledger", "leave_service", "leave_hourly_approvals", "people_directory", "people_api_timeout",
    "account_access", "people_lifecycle", "account_auth_lookup", "hr_leave_travel",
    "operator_appointments", "operator_leave_actor_compatibility", "smart_inventory", "smart_inventory_void_freeze",
    "staff_directory", "staff_account_link", "leave_directory_applicant", "verified_signup_queue",
    "role_page_access", "personal_page_permissions", "individual_page_exceptions", "role_page_exceptions", "role_page_blocks",
    "inventory_field_operations", "inventory_catalog_quarterly", "inventory_item_numbers_reorders",
    "inventory_order_receipt_guard", "inventory_order_closures", "inventory_transaction_line_corrections",
    "inventory_category_group_moves", "inventory_stock_expiries", "inventory_audit_methods", "inventory_dispatch_review",
    "inventory_project_read_plans", "inventory_quick_receive_names", "inventory_item_purposes", "inventory_dispatch_roster",
    "inventory_quick_item_rename", "library_circulation", "library_barcode_scope", "library_shelf_walk",
    "library_catalog_sort_info", "library_added_book_delete", "inventory_tester_scope", "inventory_tester_recipients",
    "library_catalog_reference", "library_catalog_qr_inspection", "library_loan_book_selection", "library_book_classification",
  ]);
  for (const file of readdirSync(directory).sort()) {
    if (dependencies.delete(file.slice(15, -4))) {
      try { await db.exec(readFileSync(`${directory}/${file}`, "utf8")); }
      catch (error) { throw new Error(`Test database migration failed: ${file}`, { cause: error }); }
    }
  }
  expect([...dependencies]).toEqual([]);
  await db.exec("set session authorization postgres");
  await db.exec(`
    insert into auth.users(id,email,email_confirmed_at) values
      ('${owner}','staff@fixture.invalid',now()),('${tester}','catalog@fixture.invalid',now()),('${peer}','practice@fixture.invalid',now());
    insert into public.portal_projects values ('${source}','Synthetic institution'),('${sandbox}','Practice'),('${unrelated}','Other institution');
    insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by)
      values ('${source}','SYNTHETIC','Synthetic institution',true,1,'${owner}');
    insert into portal_private.inventory_tester_projects values ('${sandbox}','Practice');
    insert into portal_private.inventory_tester_accounts(user_id,project_id) values ('${tester}','${sandbox}'),('${peer}','${sandbox}');
    insert into portal_private.library_catalog_reference_grants(user_id,sandbox_project_id,source_project_id)
      values ('${tester}','${sandbox}','${source}');
    insert into portal_private.library_books(project_id,serial,title,author,publisher,note,barcode,verified_at,deleted_at)
      select '${source}',n,'Synthetic title ' || n,case when n=1 then '' else 'Synthetic author' end,'Synthetic publisher',
        'PRIVATE-NOTE',case when n in (1,2) then 'CODE-SHARED' end,case when n in (1,2) then now() end,
        case when n=205 then now() end from generate_series(1,205) n;
    insert into portal_private.library_books(project_id,id,serial,title) values
      ('${sandbox}','${practiceBook}',1,'Sandbox title'),('${unrelated}','${unrelatedBook}',1,'Other title');
    insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
      values ('${source}','learner','${borrower}','{"name":"PRIVATE-BORROWER"}',1,'${owner}');
    insert into portal_private.library_loans(project_id,book_id,borrower_id)
      select project_id,id,'${borrower}' from portal_private.library_books where project_id='${source}' and serial=1;
  `);
}, 45000);

afterAll(async () => db?.close());

async function asActor<T>(id: string, query: string, args: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
    return (await tx.query<{ result: T }>(query, args)).rows[0].result;
  });
}

const reference = <T>(query: object) => asActor<T>(tester,
  "select public.portal_library_reference_v1($1,$2,$3) result", [sandbox, tester, JSON.stringify(query)]);

it("walks every active source copy under the real tester role in a read-only transaction", async () => {
  await db.transaction(async tx => {
    await tx.exec("set transaction isolation level repeatable read, read only");
    await tx.query(`select set_config('catalog_check.sandbox_id',$1,true),set_config('catalog_check.source_id',$2,true),
      set_config('catalog_check.tester_email','catalog@fixture.invalid',true),
      set_config('catalog_check.peer_email','practice@fixture.invalid',true)`, [sandbox, source]);
    await tx.exec(readFileSync("tests/library-catalog-reference-read.sql", "utf8"));
    const { rows } = await tx.query<{ result: object }>("select current_setting('catalog_check.result')::jsonb result");
    expect(rows[0].result).toMatchObject({ source_copies: 204, unique_projected_copies: 204, nonempty_pages: 3 });
  });
});

it("filters the source catalogue, retains status and shared barcodes, and omits private loan and note fields", async () => {
  type Page = { total: number; counts: Record<string,number>; books: { id: string; serial: number }[] };
  const found = await reference<Page>({ kind: "list", search: "code-shared", sort: "status" });
  expect(found.total).toBe(2);
  expect(found.books.map(book => book.serial)).toEqual([2,1]);
  expect(found.counts).toEqual({ all: 204, unverified: 202, available: 1, loaned: 1, needsInfo: 1 });
  const loaned = await reference<Page>({ kind: "list", status: "loaned", needsInfo: true });
  expect(loaned.books).toMatchObject([{ serial: 1, loaned: true, needsInfo: true, note: "" }]);
  expect(await reference({ kind: "book", id: loaned.books[0].id })).toEqual({ book: loaned.books[0], history: [] });
  for (const term of ["PRIVATE-NOTE", "PRIVATE-BORROWER", "Sandbox title", "Other title", "Synthetic title 205"]) {
    expect((await reference<Page>({ kind: "list", search: term })).total).toBe(0);
  }
  for (const id of [practiceBook, unrelatedBook]) {
    await expect(reference({ kind: "book", id })).rejects.toMatchObject({ code: "22023", message: "library_book_unavailable" });
  }
  for (const query of [{ limit: 101 }, { offset: -1 }, { search: {} }, { sort: "loaned" }, { needsInfo: "yes" }]) {
    await expect(reference({ kind: "list", ...query })).rejects.toMatchObject({ code: "22023" });
  }
});

it("retains the second tester's practice inventory and allows a practice copy to be created there", async () => {
  const query = "select public.portal_library_catalog_v1($1,$2,'{}') result";
  const list = await asActor<{ books: { id: string }[] }>(peer, query, [sandbox, peer]);
  expect(list.books.map(book => book.id)).toEqual([practiceBook]);
  const create = { op: "create", title: "Practice creation", barcode: "PRACTICE-ONLY" };
  await asActor(peer, "select public.portal_library_command_v1($1,$2,$3,$4) result", [sandbox, peer, randomUUID(), JSON.stringify(create)]);
  expect((await asActor<{ total: number }>(peer, query, [sandbox, peer])).total).toBe(2);
  expect((await reference<{ total: number }>({ kind: "list", search: "PRACTICE-ONLY" })).total).toBe(0);
});

it("confirms only a granted shelf's scanned copy, retains its first audit and publishes its new status", async () => {
  const { rows: [copy] } = await db.query<{ id: string; title: string }>(
    "select id,title from portal_private.library_books where project_id=$1 and serial=3", [source]);
  const qr = (project: string, id: string) => `hwasun:library:v1:book:${project}:${id}`;
  const inspect = (raw: string, actor=tester, expected=actor, project=sandbox) => asActor(actor,
    "select public.portal_library_inspect_qr_v1($1,$2,$3) result", [project, expected, raw]);
  const discovery = (actor: string) => asActor(actor, "select public.portal_library_catalog_source_v1($1,$2) result", [sandbox, actor]);
  const raw = qr(source,copy.id);
  expect(await discovery(tester)).toEqual({ enabled:true, canInspect:false, inspectionProjectId:null });
  expect(await discovery(peer)).toEqual({ enabled:false, canInspect:false, inspectionProjectId:null });
  await expect(inspect(raw)).rejects.toMatchObject({code:"42501"});
  await db.query("update portal_private.library_catalog_reference_grants set can_inspect=true where user_id=$1", [tester]);
  try {
    expect(await discovery(tester)).toEqual({ enabled:true, canInspect:true, inspectionProjectId:source });
    for (const scan of [qr(unrelated,copy.id),qr(source,"wrong-id"),"9780000000002",qr(source,copy.id)+":extra"]) {
      await expect(inspect(scan)).rejects.toMatchObject({code:"22023",message:"library_invalid_inspection_qr"});
    }
    const { rows: [deleted] } = await db.query<{ id: string }>(
      "select id from portal_private.library_books where project_id=$1 and deleted_at is not null", [source]);
    for (const id of [deleted.id,unrelatedBook,practiceBook]) {
      await expect(inspect(qr(source,id))).rejects.toMatchObject({code:"22023",message:"library_book_unavailable"});
    }
    for (const [actor, expected, project] of [[peer,peer,sandbox],[tester,peer,sandbox],[tester,tester,source]] as const) {
      await expect(inspect(raw,actor,expected,project)).rejects.toMatchObject({code:"42501"});
    }
    expect(await inspect(raw)).toEqual({id:copy.id,title:copy.title,serial:3,alreadyVerified:false});
    expect(await inspect(raw)).toEqual({id:copy.id,title:copy.title,serial:3,alreadyVerified:true});
    expect(await reference({kind:"book",id:copy.id})).toMatchObject({book:{id:copy.id,verified:true,barcode:null,revision:2}});
    const audit = await db.query("select actor_id,operation from portal_private.library_requests where project_id=$1 and book_id=$2",[source,copy.id]);
    expect(audit.rows).toEqual([{actor_id:tester,operation:"verify"}]);
    const results = await reference<{books: {id: string}[]}>({kind:"list",status:"unverified",search:"Synthetic title 3"});
    expect(results.books.map(book=>book.id)).not.toContain(copy.id);
    const { rows:[existing] } = await db.query<{ id: string }>(
      "select id from portal_private.library_books where project_id=$1 and serial=1", [source]);
    expect(await inspect(qr(source,existing.id))).toMatchObject({alreadyVerified:true});
    expect(await reference({kind:"book",id:existing.id})).toMatchObject({book:{verified:true,barcode:"CODE-SHARED",revision:1,loaned:true}});
  } finally {
    await db.query("update portal_private.library_catalog_reference_grants set can_inspect=false where user_id=$1", [tester]);
  }
  await expect(inspect(raw)).rejects.toMatchObject({code:"42501"});
});

it("stores direct and QR selections on normal loan history without widening loan authorization", async () => {
  const { rows: [copy] } = await db.query<{ id: string; revision: number }>(
    "select id,revision from portal_private.library_books where project_id=$1 and serial=2", [source]);
  await db.query(`update public.portal_operations_records set data=data||'{"status":"active"}'::jsonb
    where project_id=$1 and entity='learner' and id=$2`, [source, borrower]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
    values($1,$2,'Synthetic circulation staff','staff','active',null,
      jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}','{"read":true,"write":true,"delete":false}'),'{learners,read}','true'),1,$2)`, [source, owner]);
  const command = (op: object, request = randomUUID(), actor = owner) => asActor(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [source, actor, request, JSON.stringify(op)]);
  const detail = () => asActor<{ history: { bookSelection: string | null; returnedAt: string | null }[] }>(owner,
    "select public.portal_library_read_v1($1,$2,$3) result", [source, owner, JSON.stringify({ kind: "book", id: copy.id })]);
  const loan = { op: "loan", id: copy.id, revision: copy.revision, borrowerId: borrower };
  await expect(command({ ...loan, bookSelection: "ledger" }, randomUUID(), peer)).rejects.toMatchObject({ code: "42501" });
  await expect(command({ ...loan, bookSelection: "other" })).rejects.toMatchObject({ code: "22023" });
  const request = randomUUID();
  const direct = { ...loan, bookSelection: "ledger" };
  expect(await command(direct, request)).toEqual({ id: copy.id });
  expect(await command(direct, request)).toEqual({ id: copy.id });
  await expect(command({ ...loan, bookSelection: "qr" }, request)).rejects.toMatchObject({ code: "40001" });
  expect((await detail()).history).toMatchObject([{ bookSelection: "ledger", returnedAt: null }]);
  await command({ op: "return", id: copy.id, revision: copy.revision + 1 });
  await command({ ...loan, revision: copy.revision + 2, bookSelection: "qr" });
  await command({ op: "return", id: copy.id, revision: copy.revision + 3 });
  await command({ ...loan, revision: copy.revision + 4 });
  const { history } = await detail();
  expect(history.map(row => row.bookSelection)).toEqual([null, "qr", "ledger"]);
  expect(history.slice(1).every(row => row.returnedAt)).toBe(true);
});

it("persists a copy's shelf classification for printing and legacy edits preserve it", async () => {
  const { rows: [copy] } = await db.query<{ id: string; serial: number; revision: number }>(
    "select id,serial,revision from portal_private.library_books where project_id=$1 and serial=2", [source]);
  const edit = { op: "edit", id:copy.id, revision:copy.revision, title:"Synthetic book", author:"A", publisher:"P", note:"" };
  const change = (op: object, actor = owner, request = randomUUID()) => asActor(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [source, actor, request, JSON.stringify(op)]);
  const labels = () => asActor(owner, "select public.portal_library_read_v1($1,$2,$3) result",
    [source, owner, JSON.stringify({ kind:"labels", ids:[copy.id] })]);
  await expect(change({ ...edit, classificationCode:301 }, peer)).rejects.toMatchObject({ code:"42501" });
  for (const value of [302, 130, 401, "301"]) {
    await expect(change({ ...edit, classificationCode:value })).rejects.toMatchObject({ code:"22023" });
  }
  const requestId = randomUUID();
  expect(await change({ ...edit, classificationCode:301 }, owner, requestId)).toEqual({ id:copy.id });
  expect(await change({ ...edit, classificationCode:301 }, owner, requestId)).toEqual({ id:copy.id });
  expect(await labels()).toMatchObject({ books:[{ id:copy.id, serial:copy.serial, classificationCode:301, revision:copy.revision+1 }] });
  await change({ ...edit, revision:copy.revision+1, author:"Legacy edit" });
  expect(await labels()).toMatchObject({ books:[{ classificationCode:301, author:"Legacy edit" }] });
  await change({ ...edit, revision:copy.revision+2, classificationCode:null });
  expect(await labels()).toMatchObject({ books:[{ classificationCode:null }] });
});
