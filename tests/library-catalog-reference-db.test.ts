import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const source = randomUUID(), sandbox = randomUUID(), unrelated = randomUUID();
const tester = randomUUID(), peer = randomUUID(), owner = randomUUID();
const borrower = randomUUID(), practiceBook = randomUUID(), unrelatedBook = randomUUID();
const previousCatalog = randomUUID(), previousOriginal = randomUUID(), previousCopy = randomUUID();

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
    "library_edit_barcode",
    "library_copy_workflow", "library_shelf_audit", "library_copy_number_review", "library_circulation_lookup",
    "library_copy_recheck", "library_shelf_audit_continuity", "library_rental_terms", "library_copy_display_numbers",
    "library_number_slots",
    "library_registration_review",
    "library_title_search",
    "library_imported_book_archive",
    "library_kdc_choice",
    "library_reading_reviews",
    "library_book_ratings",
  ]);
  for (const file of readdirSync(directory).sort()) {
    if (dependencies.delete(file.slice(15, -4))) {
      if (file.endsWith("_library_number_slots.sql")) {
        await db.query("insert into public.portal_projects(id,name) values ($1,'Existing catalog')", [previousCatalog]);
        await db.query(`insert into portal_private.library_books(project_id,id,serial,title,copy_base_serial,copy_index,deleted_at)
          values ($1,$2,1,'Existing original',null,null,null),($1,$3,2,'Existing copy',1,1,null),
                 ($1,gen_random_uuid(),3,'Withdrawn book',null,null,now())`, [previousCatalog,previousOriginal,previousCopy]);
      }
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

it("backfills existing printed numbers and vacancies within the migration transaction", async () => {
  const { rows } = await db.query(`select book_number, book_id from portal_private.library_number_slots
    where project_id=$1 order by base_number,suffix`, [previousCatalog]);
  expect(rows).toEqual([
    {book_number:"1",book_id:previousOriginal}, {book_number:"1-1",book_id:previousCopy}, {book_number:"3",book_id:null},
  ]);
});

async function asActor<T>(id: string, query: string, args: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id]);
    return (await tx.query<{ result: T }>(query, args)).rows[0].result;
  });
}

it("ranks physical copies and binds anonymous feedback to the exact, replayable return", async () => {
  const project = randomUUID(), manager = randomUUID(), reader = randomUUID(), learner = randomUUID();
  const [reviewed, steady, popular, idle, voided] = Array.from({ length: 5 }, () => randomUUID());
  await db.query("insert into public.portal_projects(id,name) values ($1,'Reading fixture')", [project]);
  await db.query(`insert into auth.users(id,email,email_confirmed_at) values
    ($1,'reading-staff@fixture.invalid',now()),($2,'reading-reader@fixture.invalid',now())`, [manager,reader]);
  await db.query(`insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by)
    values ($1,'READING-TEST','Reading fixture',true,1,$2)`, [project,manager]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    select $1,u.id,'PRIVATE-STAFF','staff','active',
      jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}',
        jsonb_build_object('read',true,'write',u.writer,'delete',u.writer)),'{learners,read}',to_jsonb(u.writer)),1,$2
      from (values($2::uuid,true),($3::uuid,false)) u(id,writer)`, [project,manager,reader]);
  await db.query(`insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
    values ($1,'learner',$2,'{"name":"PRIVATE-LEARNER","status":"active"}',1,$3)`, [project,learner,manager]);
  await db.query(`insert into portal_private.library_books(project_id,id,serial,title,barcode,verified_at,classification_code)
    select $1,u.id,u.serial,'Shared title','TEST-'||u.serial,now(),case when u.serial=2 then 101 else 100 end
      from (values($2::uuid,1),($3::uuid,2),($4::uuid,3),($5::uuid,4),($6::uuid,5)) u(id,serial)`,
    [project,reviewed,steady,popular,idle,voided]);
  const command = (input: object, request = randomUUID()) => asActor(manager,
    "select public.portal_library_command_v1($1,$2,$3,$4) result",[project,manager,request,JSON.stringify(input)]);
  const loan = (id: string, revision: number) => command({
    op:"loan",id,revision,bookSelection:"serial",borrowerId:learner,approverName:"PRIVATE-APPROVER",
  });
  const submit = (input: object, request = randomUUID(), actor: string = manager) => asActor(actor,
    "select public.portal_library_return_review_v1($1,$2,$3,$4) result",[project,actor,request,JSON.stringify(input)]);
  type Stats = { id: string; loanCount: number; reviewCount: number; recommendCount: number };
  const read = <T = unknown>(query: object, actor: string = reader, expected: string = actor) => asActor<T>(actor,
    "select public.portal_library_reading_v1($1,$2,$3) result",[project,expected,JSON.stringify(query)]);
  const rank = (params: object) => read<{books: Stats[]; total: number; counts: {recommended: number}}>(
    {kind:"ranking",sort:"recommendations",...params});
  const summary = (id: string) => read({kind:"reviews",id});
  const loanId = async (id: string) => (await db.query<{id: string}>(
    "select id from portal_private.library_loans where project_id=$1 and book_id=$2 and returned_at is null",
    [project,id])).rows[0].id;

  await expect(read({kind:"ranking"},tester)).rejects.toMatchObject({code:"42501"});
  await expect(read({kind:"ranking"},reader,manager)).rejects.toMatchObject({code:"42501"});
  await expect(summary(unrelatedBook)).rejects.toMatchObject({code:"22023"});
  await expect(asActor(reader,"select * from portal_private.library_return_reviews",[])).rejects.toMatchObject({code:"42501"});
  for (const q of [{kind:"ranking",limit:101},{kind:"ranking",offset:-1},{kind:"ranking",sort:"invalid"},
                   {kind:"reviews",id:reviewed,actor:manager}]) {
    await expect(read(q)).rejects.toMatchObject({code:"22023"});
  }
  expect((await rank({})).books.map(book => book.id)).toEqual([steady,reviewed,popular,idle,voided]);
  await loan(reviewed,1);
  const firstLoan = await loanId(reviewed);
  const returned = {op:"return",id:reviewed,revision:2,bookSelection:"serial"};
  const request = randomUUID(), withReview = {...returned,review:"  다시 읽고 싶은 책  ",recommend:true};
  await expect(submit(withReview,request,reader)).rejects.toMatchObject({code:"42501"});
  for (const bad of [{review:"한".repeat(201)},{review:123},{recommend:"true"},{review:"010-0000-0000"},
                     {review:"test@fixture.invalid"},{op:"loan"}]) {
    await expect(submit({...returned,...bad},request)).rejects.toMatchObject({code:"22023"});
  }
  expect(await loanId(reviewed)).toBe(firstLoan);
  expect(await submit(withReview,request)).toEqual({id:reviewed});
  expect(await submit(withReview,request)).toEqual({id:reviewed});
  await expect(submit({...withReview,recommend:false},request)).rejects.toMatchObject({code:"40001"});
  await expect(submit({...withReview,review:"Changed"},request)).rejects.toMatchObject({code:"40001"});
  expect(await summary(reviewed)).toEqual({id:reviewed,loanCount:1,recommendCount:1,reviewCount:1,
    reviews:[{review:"다시 읽고 싶은 책",recommend:true}]});

  await command({op:"correct_return",id:reviewed,revision:3,loanId:firstLoan,reason:"Wrong return"});
  expect(await submit(withReview,request)).toEqual({id:reviewed});
  expect(await summary(reviewed)).toMatchObject({recommendCount:0,reviewCount:0,reviews:[]});
  await submit({...returned,revision:4,recommend:true});
  expect(await summary(reviewed)).toEqual({id:reviewed,loanCount:1,recommendCount:1,reviewCount:0,reviews:[]});

  await loan(voided,1);
  await command({op:"correct_loan",id:voided,revision:2,loanId:await loanId(voided),reason:"Loan never occurred"});
  expect(await summary(voided)).toMatchObject({loanCount:0});
  await loan(popular,1);
  const regularRequest = randomUUID(), regularReturn = {...returned,id:popular};
  await command(regularReturn,regularRequest);
  await loan(popular,3);
  await expect(submit({...regularReturn,review:"Late"},regularRequest)).rejects.toMatchObject({code:"40001"});
  await submit({...regularReturn,revision:4,review:"한".repeat(200)});
  expect(await summary(popular)).toEqual({id:popular,loanCount:2,recommendCount:0,reviewCount:1,
    reviews:[{review:"한".repeat(200),recommend:false}]});

  const results = await rank({});
  expect(results.books.map(book => book.id)).toEqual([reviewed,steady,popular,idle,voided]);
  expect(results.books[0]).toMatchObject({loanCount:1,recommendCount:1,reviewCount:0});
  expect(results.total).toBe(5);
  expect(results.counts).toMatchObject({all:5,available:5,recommended:3});
  for (const secret of ["PRIVATE-",manager,learner,firstLoan,request,project,"한".repeat(200)]) {
    expect(JSON.stringify(results)).not.toContain(secret);
  }
  expect((await rank({offset:1,limit:1})).books.map(book => book.id)).toEqual([steady]);
  expect((await rank({sort:"loans"})).books.map(book => book.id)).toEqual([popular,reviewed,steady,idle,voided]);
  expect((await rank({sort:"loans",search:"TEST-4"})).books.map(book => book.id)).toEqual([idle]);
  expect(await rank({status:"loaned"})).toMatchObject({total:0,books:[],counts:{all:5,recommended:3}});
  const edit = {op:"edit", id:idle, revision:1, title:"Shared title", author:"", publisher:"", note:"", recommendationLevel:2};
  await expect(asActor(reader, "select public.portal_library_command_v1($1,$2,$3,$4) result",
    [project,reader,randomUUID(),JSON.stringify(edit)])).rejects.toMatchObject({code:"42501"});
  await command(edit);
  const promoted = await rank({});
  expect(promoted.books.map(book => book.id)).toEqual([idle,reviewed,steady,popular,voided]);
  expect(promoted.books[0]).toMatchObject({recommendationLevel:2,loanCount:0,recommendCount:0});
  expect(promoted.counts.recommended).toBe(4);
  expect((await rank({offset:1,limit:1})).books.map(book => book.id)).toEqual([reviewed]);
  expect((await rank({sort:"loans"})).books.map(book => book.id)).toEqual([popular,reviewed,steady,idle,voided]);
  await command({...edit, id:steady, recommendationLevel:0});
  expect(await rank({})).toMatchObject({counts:{recommended:3},
    books:[{id:idle},{id:reviewed},{id:popular},{id:steady,classificationCode:101,recommendationLevel:0},{id:voided}]});
  await command({...edit, revision:2, recommendationLevel:1});
  await command({op:"delete",id:reviewed,revision:5});
  expect((await rank({})).books.map(book => book.id)).toEqual([idle,popular,steady,voided]);
  await expect(summary(reviewed)).rejects.toMatchObject({code:"22023"});
});

it("archives an imported book only with write and delete permission after return", async () => {
  const project = randomUUID(), original = randomUUID(), sibling = randomUUID(), learner = randomUUID(), loan = randomUUID();
  const manager = randomUUID(), writer = randomUUID(), reader = randomUUID();
  await db.transaction(async tx => {
    await tx.query("insert into public.portal_projects(id,name) values ($1,'Synthetic archive institution')", [project]);
    await tx.query(`insert into auth.users(id,email,email_confirmed_at) values
      ($1,'archive-manager@fixture.invalid',now()),($2,'archive-writer@fixture.invalid',now()),
      ($3,'archive-reader@fixture.invalid',now())`, [manager,writer,reader]);
    await tx.query(`insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by)
      values ($1,'ARCHIVE-TEST','Synthetic archive institution',true,1,$2)`, [project,manager]);
    await tx.query(`insert into public.portal_access_accounts
        (project_id,user_id,name,kind,status,permissions,revision,updated_by)
      select $1,actor,'Synthetic archive staff','staff','active',
        jsonb_set(portal_private.access_none(),'{inventory}',
          jsonb_build_object('read',true,'write',can_write,'delete',can_delete)),1,$2
      from (values ($2::uuid,true,true),($3::uuid,true,false),($4::uuid,false,true)) p(actor,can_write,can_delete)`,
    [project,manager,writer,reader]);
    await tx.query(`insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
      values ($1,'learner',$2,'{"name":"Synthetic borrower","status":"active"}',1,$3)`, [project,learner,manager]);
    await tx.query(`insert into portal_private.library_books
        (project_id,id,serial,title,barcode,verified_at,copy_base_serial,copy_index)
      values ($1,$2,493,'Synthetic imported book','SYNTHETIC-CODE',now(),null,null),
             ($1,$3,494,'Synthetic sibling book','SYNTHETIC-CODE',now(),493,1)`, [project,original,sibling]);
    await tx.query("insert into portal_private.library_loans(project_id,id,book_id,borrower_id) values ($1,$2,$3,$4)",
      [project,loan,original,learner]);
  });

  const read = (query: object) => asActor(manager,
    "select public.portal_library_read_v1($1,$2,$3) result", [project,manager,JSON.stringify(query)]);
  const detail = () => read({kind:"book",id:original});
  const slot = () => read({kind:"numberSlot",bookNumber:"493"});
  const command = (input: object, actor = manager, request = randomUUID(), scope = project) => asActor(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [scope,actor,request,JSON.stringify(input)]);
  const archive = {op:"delete",id:original,revision:1};
  await expect(command(archive,writer)).rejects.toMatchObject({code:"42501",message:"library_delete_permission_required"});
  await expect(command(archive,reader)).rejects.toMatchObject({code:"42501"});
  await expect(command(archive,manager,randomUUID(),unrelated)).rejects.toMatchObject({code:"42501"});
  await expect(command(archive)).rejects.toMatchObject({code:"23514",message:"library_book_on_loan"});
  expect(await detail()).toMatchObject({book:{id:original,revision:1,manuallyAdded:false,loaned:true}});
  expect(await slot()).toMatchObject({occupant:{id:original,revision:1}});

  await command({op:"return",id:original,revision:1});
  const history = () => db.query("select id,book_id,returned_at from portal_private.library_loans where project_id=$1 and id=$2",
    [project,loan]);
  const returned = (await history()).rows;
  expect(returned).toEqual([{id:loan,book_id:original,returned_at:expect.any(Date)}]);
  await expect(command(archive)).rejects.toMatchObject({code:"40001",message:"library_revision_conflict"});
  const request = randomUUID(), current = {...archive,revision:2};
  expect(await command(current,manager,request)).toEqual({id:original});
  expect(await command(current,manager,request)).toEqual({id:original});
  await expect(detail()).rejects.toMatchObject({code:"22023",message:"library_book_unavailable"});
  await expect(read({kind:"serial",serial:493})).rejects.toMatchObject({code:"22023",message:"library_book_unavailable"});
  await expect(read({kind:"number",bookNumber:"493"})).rejects.toMatchObject({code:"22023",message:"library_book_unavailable"});
  expect(await slot()).toEqual({bookNumber:"493",occupant:null});
  expect(await read({kind:"vacantNumbers",offset:0,limit:10})).toEqual({numbers:["493"],total:1});
  expect(await read({kind:"number",bookNumber:"493-1"})).toMatchObject({book:{id:sibling,verified:true,loaned:false}});

  expect((await db.query(`select id,serial,barcode,revision,deleted_at
    from portal_private.library_books where project_id=$1 and id=$2`, [project,original])).rows)
    .toEqual([{id:original,serial:493,barcode:"SYNTHETIC-CODE",revision:3,deleted_at:expect.any(Date)}]);
  expect((await history()).rows).toEqual(returned);
  expect((await db.query("select operation,book_id from portal_private.library_requests where project_id=$1 and request_id=$2",
    [project,request])).rows).toEqual([{operation:"delete",book_id:original}]);
});

it("finds eligible copies across the whole institution by exact number, title and Hangul initials", async () => {
  const reader = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'title-search@fixture.invalid',now())",[reader]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    values ($1,$2,'Synthetic title lookup','staff','active',jsonb_set(portal_private.access_none(),'{inventory,read}','true'),1,$3)`,
    [source,reader,owner]);
  await db.query(`update portal_private.library_books set title='해상왕 장보고', note='PRIVATE-SEARCH-NOTE'
     where project_id=$1 and serial between 190 and 205`,[source]);
  await db.query("update portal_private.library_books set title='장보고 비공개 책' where project_id=$1",[unrelated]);
  const search = (term: string, offset=0, project=source, expected=reader) =>
    asActor<{total:number; books:{serial:number;id:string;title:string}[]}>(reader,
      "select public.portal_library_title_search_v1($1,$2,$3,$4,8) result",[project,expected,term,offset]);
  try {
    await db.query(`update portal_private.library_books set verified_at=now(),
      copy_condition=case serial when 190 then 'damaged' else 'missing' end where project_id=$1 and serial in (190,191)`,[source]);
    const first = await search("ㅈㅂㄱ"), second = await search("장보고",8);
    expect(first.total).toBe(15);
    expect(first.books.map(book => book.serial)).toEqual([190,191,192,193,194,195,196,197]);
    expect(first.books.slice(0,3)).toMatchObject([{verified:true,condition:"damaged"}, {verified:true,condition:"missing"}, {verified:false,condition:"ok"}]);
    expect(second.books.map(book => book.serial)).toEqual([198,199,200,201,202,203,204]);
    expect(new Set([...first.books,...second.books].map(book=>book.id)).size).toBe(15);
    expect(await search("ᄌᄇᄀ")).toEqual(first);
    expect(JSON.stringify(first)).not.toContain("PRIVATE-SEARCH-NOTE");
    expect(await search("000190")).toMatchObject({total:1,books:[{serial:190}]});
    expect(await search("일치하지 않는 제목")).toEqual({total:0,books:[]});
    await expect(search("장보고",0,unrelated)).rejects.toMatchObject({code:"42501"});
    await expect(search("장보고",0,source,owner)).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("update portal_private.library_books set verified_at=null,copy_condition='ok' where project_id=$1 and serial in (190,191)",[source]);
    await db.query(`update portal_private.library_books set title='Synthetic title '||serial,note='PRIVATE-NOTE'
      where project_id=$1 and serial between 190 and 205`,[source]);
    await db.query("update portal_private.library_books set title='Other title' where id=$1",[unrelatedBook]);
  }
});

it("review-number batch reads only requested live copies once with no circulation detail", async () => {
  const actor = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'number-review@fixture.invalid',now())", [actor]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    values ($1,$2,'Synthetic review account','staff','active',
      jsonb_set(portal_private.access_none(),'{inventory,read}','true'),1,$3)`, [source, actor, owner]);
  const query = "select public.portal_library_copy_number_review_v1($1,$2,$3::int[]) result";
  const run = (serials: (number | null)[], project = source, claimedActor = actor) =>
    asActor(actor, query, [project, claimedActor, serials]);
  expect(await run([205,204,1,2,1,999])).toEqual({ copies: [
    { serial: 1, title: "Synthetic title 1", barcode: "CODE-SHARED", verified: true },
    { serial: 2, title: "Synthetic title 2", barcode: "CODE-SHARED", verified: true },
    { serial: 204, title: "Synthetic title 204", barcode: null, verified: false },
  ] });
  expect(await run(Array.from({ length:1000 },(_,index)=>index+1000))).toEqual({ copies: [] });
  for (const bad of [[], [null], [0], Array.from({ length:1001 },()=>1)]) {
    await expect(run(bad)).rejects.toMatchObject({ code:"22023" });
  }
  await expect(run([1], unrelated)).rejects.toMatchObject({code:"42501"});
  await expect(run([1], source, peer)).rejects.toMatchObject({code:"42501"});
  await db.query("update public.portal_access_accounts set status='revoked' where project_id=$1 and user_id=$2", [source, actor]);
  await expect(run([1])).rejects.toMatchObject({code:"42501"});
});

const reference = <T>(query: object) => asActor<T>(tester,
  "select public.portal_library_reference_v1($1,$2,$3) result", [sandbox, tester, JSON.stringify(query)]);

async function classifiedLibrary(code: string) {
  const project = randomUUID(), practice = randomUUID(), viewer = randomUUID();
  await db.query("insert into public.portal_projects(id,name) values ($1,'KDC library'),($2,'KDC practice')", [project, practice]);
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [viewer,viewer+"@fixture.invalid"]);
  await db.query(`insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by)
    values($1,$3,'KDC library',true,1,$2)`, [project, owner, code]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    values($1,$2,'Synthetic librarian','staff','active',jsonb_set(portal_private.access_none(),'{inventory}',
      '{"read":true,"write":true,"delete":false}'),1,$2)`, [project, owner]);
  await db.query("insert into portal_private.inventory_tester_projects values ($1,'KDC practice')", [practice]);
  await db.query("insert into portal_private.inventory_tester_accounts(user_id,project_id) values ($1,$2)", [viewer, practice]);
  await db.query(`insert into portal_private.library_catalog_reference_grants(user_id,sandbox_project_id,source_project_id)
    values ($1,$2,$3)`, [viewer, practice, project]);

  const write = (cmd: object, request = randomUUID(), actor = owner) => asActor<{id: string}>(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [project, actor, request, JSON.stringify(cmd)]);
  const read = (q: object) => asActor(owner, "select public.portal_library_read_v1($1,$2,$3) result",
    [project, owner, JSON.stringify(q)]);
  const referenceQuery = (q: object, actor = viewer) => asActor(actor,
    "select public.portal_library_reference_v1($1,$2,$3) result", [practice, actor, JSON.stringify(q)]);
  const create = {op:"create", title:"Synthetic subject", barcode:randomUUID(), allowShared:false};
  return {project, viewer, write, read, referenceQuery, create};
}

it("round-trips KDC codes and provisional main classes without changing legacy shelf metadata", async () => {
  const {viewer, write, read, referenceQuery, create} = await classifiedLibrary("KDC-TEST");
  for (const invalid of [4, "4", "００４", "0040", "004 ", "group:10", "group:", "기타1"]) {
    await expect(write({...create, kdcClassification:invalid})).rejects.toMatchObject({code:"22023"});
  }
  const req = randomUUID(), initial = {...create, kdcClassification:"004"};
  const {id} = await write(initial, req);
  await expect(write(initial, req)).resolves.toEqual({id});
  await expect(write({...initial, kdcClassification:"group:0"}, req)).rejects.toMatchObject({code:"40001"});
  await expect(read({kind:"book", id})).resolves.toMatchObject({book:{id, kdcClassification:"004", quick:true}});
  const edit = {op:"edit", id, revision:1, title:create.title, author:"", publisher:"", note:""};
  await expect(write({...edit, kdcClassification:"group:0"}, randomUUID(), viewer)).rejects.toMatchObject({code:"42501"});
  await write({...edit, kdcClassification:"group:0", classificationCode:301});
  await expect(write({...edit, kdcClassification:"004"})).rejects.toMatchObject({code:"40001"});
  await write({...edit, revision:2, author:"Updated"});
  const copy = await write({op:"copy", id, revision:3, count:1});
  await expect(read({kind:"book", id:copy.id})).resolves.toMatchObject({
    book:{id:copy.id, classificationCode:301, recommendationLevel:1, kdcClassification:"group:0"},
  });
  await expect(referenceQuery({kind:"list", search:"group:0"})).resolves.toMatchObject({total:2});
  await expect(referenceQuery({kind:"book", id})).resolves.toMatchObject({book:{id, kdcClassification:"group:0", note:""}});
  await expect(referenceQuery({kind:"book", id}, peer)).rejects.toMatchObject({code:"42501"});
  await write({...edit, id:copy.id, revision:1, kdcClassification:null});
  await expect(read({kind:"book", id:copy.id})).resolves.toMatchObject({book:{classificationCode:301, kdcClassification:null}});
  await expect(read({kind:"labels", ids:[id]})).resolves.toMatchObject({books:[{id, kdcClassification:"group:0"}]});
  const oldClient = await write({...create, barcode:randomUUID()});
  await expect(read({kind:"book", id:oldClient.id})).resolves.toMatchObject({book:{kdcClassification:null, recommendationLevel:0}});
});

it("keeps staff ratings independent of quick entries, shelf codes, old clients and reader votes", async () => {
  const {write, read, create} = await classifiedLibrary("RATING-TEST");
  await expect(write({...create, recommendationLevel:2})).rejects.toMatchObject({code:"22023"});
  const {id} = await write(create);
  const edit = {op:"edit", id, revision:1, title:create.title, author:"", publisher:"", note:""};
  for (const invalid of [null, true, "1", 0.5, -1, 3, {}, []]) {
    await expect(write({...edit, recommendationLevel:invalid})).rejects.toMatchObject({code:"22023", message:"library_invalid_classification"});
  }
  const req = randomUUID(), promote = {...edit, recommendationLevel:2};
  await write(promote, req);
  await expect(write(promote, req)).resolves.toEqual({id});
  await expect(write({...promote, recommendationLevel:1}, req)).rejects.toMatchObject({code:"40001"});
  await expect(write(promote)).rejects.toMatchObject({code:"40001"});
  await write({...edit, revision:2});
  await expect(read({kind:"book", id})).resolves.toMatchObject({
    book:{id, revision:3, quick:true, classificationCode:null, recommendationLevel:2},
  });
  const copy = await write({op:"copy", id, revision:3, count:1});
  await expect(read({kind:"labels", ids:[id]})).resolves.toMatchObject({books:[{id, recommendationLevel:2}]});
  await expect(read({kind:"book", id:copy.id})).resolves.toMatchObject({book:{recommendationLevel:2}});
  await write({...edit, id:copy.id, classificationCode:301, recommendationLevel:0});
  await expect(read({kind:"book", id:copy.id})).resolves.toMatchObject({book:{classificationCode:301, recommendationLevel:0}});
  await expect(read({kind:"book", id})).resolves.toMatchObject({book:{recommendationLevel:2}});
  await expect(db.query("update portal_private.library_books set recommendation_level=3 where id=$1", [id]))
    .rejects.toMatchObject({code:"23514"});
});

it("validates, copies and searches custom subjects only within the operational library", async () => {
  const {project, write, read, referenceQuery, create} = await classifiedLibrary("SUBJECT-TEST");
  for (const invalid of ["", " ", " 과학", "과학 ", "가\n나", "\u00a0가", "가\u3000", "가\u007f나", "가\u0085나", "가".repeat(41)]) {
    await expect(write({...create, kdcClassification:"other:"+invalid})).rejects.toMatchObject({
      code:"22023", message:"library_invalid_classification",
    });
  }
  const {id} = await write({...create, kdcClassification:"other:"+"가".repeat(40)});
  const kdcClassification = "other:한글 ABC 도서", search = "글 ab";
  const edit = {op:"edit", id, revision:1, title:create.title, author:"", publisher:"", note:"", kdcClassification};
  await write(edit);
  const copy = await write({op:"copy", id, revision:2, count:1});
  const matches = {total:2, books:[{id, kdcClassification},{id:copy.id, kdcClassification}]};
  await expect(read({kind:"list", search})).resolves.toMatchObject(matches);
  await expect(asActor(owner,"select public.portal_library_catalog_v1($1,$2,$3) result",
    [project,owner,JSON.stringify({search})])).resolves.toMatchObject(matches);
  await expect(asActor(owner,"select public.portal_library_reading_v1($1,$2,$3) result",
    [project,owner,JSON.stringify({kind:"ranking",search})])).resolves.toMatchObject(matches);
  await expect(referenceQuery({kind:"list", search:kdcClassification})).resolves.toMatchObject({total:0});
  await expect(referenceQuery({kind:"book", id})).resolves.toMatchObject({book:{id, kdcClassification:null}});
  await write({...edit, id:copy.id, kdcClassification:null});
  await expect(read({kind:"list", search})).resolves.toMatchObject({total:1, books:[{id}]});
  await expect(db.query("update portal_private.library_books set kdc_classification='other: ' where id=$1",[id]))
    .rejects.toMatchObject({code:"23514"});
});

it("leaves no migration role, schema creation or direct client writes for staff ratings", async () => {
  const result = await db.query(`select
    pg_has_role('catalog_migrator','portal_foundation_executor','SET') as can_switch,
    has_schema_privilege('portal_foundation_executor','portal_private','CREATE') as can_create,
    has_column_privilege('authenticated','portal_private.library_books','recommendation_level','UPDATE') as can_write`);
  expect(result.rows).toEqual([{can_switch:false,can_create:false,can_write:false}]);
});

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
  await db.query(`update portal_private.library_number_slots set base_number=1,suffix=1
    where project_id=$1 and book_id=$2`, [source,copy.id]);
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
    expect(await inspect(raw)).toEqual({id:copy.id,title:copy.title,serial:3,bookNumber:"1-1",alreadyVerified:false});
    expect(await inspect(raw)).toEqual({id:copy.id,title:copy.title,serial:3,bookNumber:"1-1",alreadyVerified:true});
    const found = await reference<{ total: number; books: object[] }>({kind:"list",search:"1-1"});
    expect(found).toMatchObject({ total:1, books:[{id:copy.id,serial:3,bookNumber:"1-1",verified:true}] });
    expect(await reference({kind:"book",id:copy.id})).toMatchObject({book:{id:copy.id,bookNumber:"1-1",verified:true,barcode:null,revision:2}});
    const audit = await db.query("select actor_id,operation from portal_private.library_requests where project_id=$1 and book_id=$2",[source,copy.id]);
    expect(audit.rows).toEqual([{actor_id:tester,operation:"verify"}]);
    const results = await reference<{books: {id: string}[]}>({kind:"list",status:"unverified",search:"Synthetic title 3"});
    expect(results.books.map(book=>book.id)).not.toContain(copy.id);
    const { rows:[existing] } = await db.query<{ id: string }>(
      "select id from portal_private.library_books where project_id=$1 and serial=1", [source]);
    expect(await inspect(qr(source,existing.id))).toEqual({id:existing.id,title:"Synthetic title 1",serial:1,alreadyVerified:true});
    expect(await reference({kind:"book",id:existing.id})).toMatchObject({book:{verified:true,barcode:"CODE-SHARED",revision:1,loaned:true}});
  } finally {
    await db.query("update portal_private.library_catalog_reference_grants set can_inspect=false where user_id=$1", [tester]);
    await db.query(`update portal_private.library_number_slots set base_number=3,suffix=0
      where project_id=$1 and book_id=$2`, [source,copy.id]);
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
  const loan = { op: "loan", id: copy.id, revision: copy.revision, borrowerId: borrower, approverName: "Synthetic approver" };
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

it("swaps display slots atomically, reserves vacancies and keeps physical records attached", async () => {
  const project = randomUUID(), staff = randomUUID(), readOnly = randomUUID(), learner = randomUUID();
  await db.query("insert into public.portal_projects values ($1,'Synthetic numbered shelf')", [project]);
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'slot-editor@fixture.invalid',now()),($2,'slot-reader@fixture.invalid',now())", [staff,readOnly]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    select $1,p,'Synthetic numbering staff','staff','active',
      jsonb_set(portal_private.access_none(),'{inventory}',jsonb_build_object('read',true,'write',p=$2,'delete',p=$2)),1,$2
      from unnest(array[$2::uuid,$3::uuid]) p`, [project,staff,readOnly]);
  const command = (cmd: object, request=randomUUID(), actor=staff) => asActor<{id:string}>(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [project,actor,request,JSON.stringify(cmd)]);
  const read = <T>(q: object, actor=staff, scope=project) => asActor<T>(actor,
    "select public.portal_library_read_v1($1,$2,$3) result", [scope,actor,JSON.stringify(q)]);
  const number = (bookNumber: string) => read<{book:{id:string; serial:number; revision:number; bookNumber:string|null}}>({kind:"number",bookNumber});
  const slot = (bookNumber: string) => read<{occupant:{id:string; title:string; revision:number}|null}>({kind:"numberSlot",bookNumber},readOnly);
  const move = (id: string, revision: number, bookNumber: string, expectedOccupant: {id:string; revision:number}|null) =>
    ({op:"edit",id,revision,title:"Updated title",author:"Writer",publisher:"Press",note:"",numberChange:{bookNumber,expectedOccupant}});
  const create = (title: string) => command({op:"create",title,barcode:randomUUID(),allowShared:false});

  const a=await create("First"), b=await create("Second"), c=await create("Third");
  // Multiple physical copies consume immutable serials but not ordinary display numbers.
  const earlyCopy=await command({op:"copy",id:c.id,revision:1,count:3});
  expect((await number("3-1")).book.id).toBe(earlyCopy.id);
  await db.query(`insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
    values($1,'learner',$2,'{"name":"Synthetic reader"}',1,$3)`,[project,learner,staff]);
  await db.query("insert into portal_private.library_loans(project_id,book_id,borrower_id) values($1,$2,$3)",[project,a.id,learner]);
  expect(await slot("2")).toEqual({bookNumber:"2",occupant:{id:b.id,title:"Second",revision:1}});
  const exchange=move(a.id,1,"2",{id:b.id,revision:1}), request=randomUUID();
  await expect(command(exchange,request,readOnly)).rejects.toMatchObject({code:"42501"});
  await expect(command(move(a.id,1,"2",null))).rejects.toMatchObject({code:"40001"});
  await expect(command(move(a.id,1,"2",{id:b.id,revision:9}))).rejects.toMatchObject({code:"40001"});
  expect(await command(exchange,request)).toEqual(a);
  expect(await command(exchange,request)).toEqual(a);
  await expect(command({...exchange,title:"Different payload"},request)).rejects.toMatchObject({code:"40001"});
  expect(await number("2")).toMatchObject({book:{...a,serial:1,bookNumber:"2",loaned:true,revision:2},history:[{returnedAt:null}]});
  expect(await number("1")).toMatchObject({book:{...b,serial:2,bookNumber:"1",loaned:false,revision:2}});
  const review = await asActor<{copies:{serial:number;title:string;barcode:string}[]}>(readOnly,
    "select public.portal_library_copy_number_review_v1($1,$2,$3::int[]) result", [project,readOnly,[1,2,1,4]]);
  expect(review.copies).toMatchObject([{serial:1,title:"Second"},{serial:2,title:"Updated title"}]);
  const {rows: barcodes}=await db.query<{barcode:string}>(`select barcode from portal_private.library_books where project_id=$1
    and id=any($2::uuid[]) order by serial desc`,[project,[b.id,a.id]]);
  expect(review.copies.map(row=>row.barcode)).toEqual(barcodes.map(row=>row.barcode));
  await expect(read({kind:"serial",serial:1})).rejects.toMatchObject({message:"library_book_unavailable"});
  await expect(read({kind:"numberSlot",bookNumber:"2"},readOnly,unrelated)).rejects.toMatchObject({code:"42501"});
  for (const invalid of ["0","01","1-0","2147483648","2-2147483648"]) {
    await expect(slot(invalid)).rejects.toMatchObject({code:"22023"});
  }
  for (const unused of ["1000000000","2-1000000000","2147483647","2-2147483647"]) {
    await expect(slot(unused)).rejects.toMatchObject({code:"22023",message:"library_new_number_limit"});
    await expect(command(move(a.id,2,unused,null))).rejects.toMatchObject({code:"22023",message:"library_new_number_limit"});
  }
  expect(await slot("999999999-999999999")).toMatchObject({occupant:null});

  await command({op:"delete",id:b.id,revision:2});
  expect(await slot("1")).toEqual({bookNumber:"1",occupant:null});
  expect(await read({kind:"vacantNumbers",offset:0,limit:4})).toEqual({numbers:["1"],total:1});
  const d=await create("Fourth");
  expect(await number("4")).toMatchObject({book:{...d,serial:7,bookNumber:"4"}});
  await command(move(c.id,1,"1",null));
  expect(await slot("3")).toMatchObject({occupant:null});
  await command(move(d.id,1,"10000",null));
  const e=await create("Fifth");
  expect(await number("10001")).toMatchObject({book:{...e,serial:8,bookNumber:"10001"}});
  expect(await read({kind:"vacantNumbers",offset:1,limit:1})).toEqual({numbers:["4"],total:2});
  const copy=await command({op:"copy",id:a.id,revision:2,count:1});
  expect((await number("2-1")).book.id).toBe(copy.id);
  await command(move(e.id,1,"2-1",{id:copy.id,revision:1}));
  expect((await number("10001")).book.id).toBe(copy.id);
  expect((await number("2-1")).book.id).toBe(e.id);
  const ordered = await asActor<{books:{id:string}[]}>(staff,
    "select public.portal_library_catalog_v1($1,$2,$3) result", [project,staff,JSON.stringify({sort:"serial"})]);
  const ordinaryAndSwapped = new Set([c.id,a.id,e.id,d.id,copy.id]);
  expect(ordered.books.map(row=>row.id).filter(id=>ordinaryAndSwapped.has(id))).toEqual([c.id,a.id,e.id,d.id,copy.id]);

  const shiftedCopy=await command({op:"copy",id:c.id,revision:2,count:1});
  expect((await number("1-1")).book.id).toBe(shiftedCopy.id);
  await command({op:"delete",id:c.id,revision:2});
  const orphanCopy=await command({op:"copy",id:shiftedCopy.id,revision:1,count:1});
  expect((await number("1-2")).book.id).toBe(orphanCopy.id);
  for (const explicitSerial of [80,65]) {
    await db.query("insert into portal_private.library_books(project_id,serial,title) values($1,$2,'Imported copy')",[project,explicitSerial]);
    expect(await number(String(explicitSerial))).toMatchObject({book:{serial:explicitSerial,bookNumber:null}});
  }
  // Numbers already issued by a historical import remain valid even above the manual ceiling.
  await db.query(`insert into portal_private.library_number_slots(project_id,base_number,suffix)
    values($1,2147483647,0),($1,7,2147483647)`,[project]);
  expect(await slot("2147483647")).toMatchObject({occupant:null});
  await command(move(e.id,2,"2147483647",null));
  expect(await slot("2147483647")).toMatchObject({occupant:{id:e.id,revision:3}});
  await command(move(d.id,2,"2147483647",{id:e.id,revision:3}));
  expect((await number("2147483647")).book.id).toBe(d.id);
  expect(await slot("7-2147483647")).toMatchObject({occupant:null});
  await command(move(e.id,4,"7-2147483647",null));
  expect((await number("7-2147483647")).book.id).toBe(e.id);
  await expect(asActor(readOnly,"select count(*) result from portal_private.library_number_slots",[])).rejects.toMatchObject({code:"42501"});
});

it("keeps physical copies separate across ISBN reuse, serial circulation and audited corrections", async () => {
  const staff = randomUUID(), reader = randomUUID();
  await db.query(`insert into auth.users(id,email,email_confirmed_at)
    values ($1,'workflow-staff@fixture.invalid',now()),($2,'workflow-reader@fixture.invalid',now())`, [staff,reader]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
    select $1,p,'Synthetic workflow staff','staff','active',null,
      jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}',jsonb_build_object('read',true,'write',p=$2,'delete',false)),
        '{learners,read}',to_jsonb(p=$2)),1,$2 from unnest(array[$2::uuid,$3::uuid]) p`, [source,staff,reader]);
  await db.query(`update public.portal_operations_records set data=data||'{"status":"active"}'::jsonb
    where project_id=$1 and entity='learner' and id=$2`,[source,borrower]);
  const command = (op: object, request = randomUUID(), actor = staff) => asActor<{ id: string }>(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [source,actor,request,JSON.stringify(op)]);
  const read = <T>(query: object, actor = staff) => asActor<T>(actor,
    "select public.portal_library_read_v1($1,$2,$3) result",[source,actor,JSON.stringify(query)]);
  const catalog = (query: object) => asActor<{books: { id: string }[] }>(staff,
    "select public.portal_library_catalog_v1($1,$2,$3) result",[source,staff,JSON.stringify(query)]);
  type Detail = { book: { id: string; revision: number; serial: number; loaned: boolean };
    history: { id: string; borrowerName: string; returnedAt: string | null; returnSelection?: string; cancelled?: boolean }[];
    events: { action: string; actorId: string; when: string; reason: string; priorReturnedAt: string | null }[] };
  const detail = (id: string, actor = staff) => read<Detail>({kind:"book",id},actor);
  const title = "Test edition with three physical copies", edition = "9780140328721", code = "TEST-PHYSICAL-123";
  const create = {op:"create",title,barcode:code,allowShared:false,isbn:edition,storageLocation:"A-01",
    author:" Synthetic author ",publisher:"Synthetic publisher"};
  await expect(command({ ...create, author: "x".repeat(201) })).rejects.toMatchObject({ code:"22023" });
  const { id: base } = await command(create);
  const baseBook = (await detail(base)).book;
  const copyRequest = randomUUID(), copyCommand = {op:"copy",id:base,revision:baseBook.revision,count:2};
  const { id: first } = await command(copyCommand,copyRequest);
  expect(await command(copyCommand,copyRequest)).toEqual({ id:first });
  const isbnResults = await catalog({search:"978-0-14-032872-1"});
  expect(isbnResults.books).toHaveLength(3);
  expect(isbnResults.books).toMatchObject([
    {id:base, title, serial:baseBook.serial, bookNumber:null, isbn:edition, verified:true, storageLocation:"A-01",
      author:"Synthetic author",publisher:"Synthetic publisher"},
    {id:first,title, serial:baseBook.serial+1, bookNumber:`${baseBook.serial}-1`, isbn:edition, verified:false, storageLocation:"",
      author:"Synthetic author",publisher:"Synthetic publisher"},
    {title,serial:baseBook.serial+2,bookNumber:`${baseBook.serial}-2`,isbn:edition,verified:false,storageLocation:""},
  ]);
  expect((await catalog({status:"location-needed",search:title})).books).toHaveLength(2);
  expect((await read<Detail>({kind:"serial",serial:baseBook.serial})).book.id).toBe(base);
  expect((await read<Detail>({kind:"serial",serial:baseBook.serial+1})).book.id).toBe(first);
  expect((await read<Detail>({kind:"number",bookNumber:`${baseBook.serial}-1`})).book.id).toBe(first);
  expect((await catalog({search:String(baseBook.serial)})).books.map(book => book.id)).toEqual(isbnResults.books.map(book => book.id));
  expect((await catalog({search:`${baseBook.serial}-2`})).books).toMatchObject([{id:isbnResults.books[2].id}]);
  await command({op:"verify",id:first,revision:1,barcode:code,allowShared:true});

  const selected = await read<{books: { id: string; serial: number; bookNumber: string }[]}>({kind:"labels",ids:[first]});
  expect(selected.books).toMatchObject([{id:first,title,serial:baseBook.serial+1,bookNumber:`${baseBook.serial}-1`}]);
  expect(await read({kind:"labels",ids:[first]})).toEqual(selected);
  expect((await catalog({search:title})).books).toHaveLength(3);
  const { encodeLibraryQR, parseLibraryQR } = await import("../src/library-field");
  const { generateLibraryLabelSheets } = await import("../src/inventory-label-pdf");
  const { createCanvas } = await import("@napi-rs/canvas");
  const { BrowserQRCodeReader } = await import("@zxing/browser");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const file = await generateLibraryLabelSheets(selected.books.map(row => ({
    title, serial:row.serial, bookNumber:row.bookNumber, payload:encodeLibraryQR(source,row.id),
  })), {
    fontBytes:new Uint8Array(readFileSync("src/assets/inventory/NotoSansKR-Regular.ttf")),
    institutionLogoBytes:new Uint8Array(readFileSync("src/assets/institution-logo.png")),
  });
  const document = getDocument({data:new Uint8Array(file), disableFontFace:true, useSystemFonts:false});
  try {
    const pdf = await document.promise;
    expect(pdf.numPages).toBe(1);
    const page = await pdf.getPage(1), viewport = page.getViewport({scale:300/72});
    expect(page.view[2] * 25.4 / 72).toBeCloseTo(210,2);
    expect(page.view[3] * 25.4 / 72).toBeCloseTo(297,2);
    const paper = createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
    await page.render({viewport,canvas:paper as unknown as HTMLCanvasElement,
      canvasContext:paper.getContext("2d") as unknown as CanvasRenderingContext2D}).promise;
    // Crop the first printed label as the user would when cutting it from A4.
    const mm = (length: number) => Math.round(length * 300 / 25.4);
    const label = createCanvas(mm(95),mm(54));
    label.getContext("2d").drawImage(paper,-mm(10),-mm(13));
    const decode = (frame: typeof label) => new BrowserQRCodeReader().decodeFromCanvas(frame as unknown as HTMLCanvasElement).getText();
    let scanned: string;
    try {
      scanned = decode(label);
    } catch (error) {
      if (!(error instanceof Error) || !["NotFoundException", "ChecksumException", "FormatException"].includes(error.name)) throw error;
      // A camera can see the complete printed label at a smaller scale.
      const smaller = createCanvas(Math.round(label.width / 2), Math.round(label.height / 2));
      smaller.getContext("2d").drawImage(label, 0, 0, smaller.width, smaller.height);
      scanned = decode(smaller);
    }
    expect(parseLibraryQR(scanned,source)).toBe(first);
    expect(await detail(parseLibraryQR(scanned,source))).toMatchObject({book:{serial:baseBook.serial+1,id:first}});
  } finally { await document.destroy(); }
  const artifact = process.env.HWASUN_LIBRARY_PILOT_PDF;
  if (artifact) writeFileSync(artifact,file);

  const loan = { op:"loan", id:first, revision:2, borrowerId:borrower, bookSelection:"serial", approverName:"Synthetic approver" };
  const request = randomUUID();
  await expect(command(loan,randomUUID(),reader)).rejects.toMatchObject({ code:"42501" });
  expect(await command(loan,request)).toEqual({id:first});
  expect(await command(loan,request)).toEqual({id:first});
  await expect(command(loan)).rejects.toMatchObject({ code:"40001" });
  const active = await detail(first);
  expect(active.history).toHaveLength(1);
  expect(active.history[0]).toMatchObject({bookSelection:"serial",returnedAt:null});
  expect((await detail(base)).book.loaned).toBe(false);
  expect(await detail(first,reader)).toMatchObject({history:[{borrowerName:""}],events:[]});

  await command({op:"return",id:first,revision:3,bookSelection:"serial"});
  const returned = await detail(first);
  expect(returned.history[0]).toMatchObject({returnSelection:"serial",returnedAt:expect.any(String)});
  await command({op:"correct_return",id:first,revision:4,loanId:active.history[0].id,reason:"Checked wrong copy"});
  const reinstated = await detail(first);
  expect(reinstated.book.loaned).toBe(true);
  expect(reinstated.events[0]).toMatchObject({action:"correct_return",actorId:staff,when:expect.any(String),reason:"Checked wrong copy",
    priorReturnedAt:returned.history[0].returnedAt});
  const correction = {op:"correct_loan",id:first,revision:5,loanId:active.history[0].id,reason:"Loan never occurred"};
  const correctionRequest = randomUUID();
  await command(correction,correctionRequest);
  expect(await command(correction,correctionRequest)).toEqual({id:first});
  const corrected = await detail(first);
  expect(corrected.book.loaned).toBe(false);
  expect(corrected.history).toMatchObject([{id:active.history[0].id,cancelled:true}]);
  expect(corrected.events).toHaveLength(2);
  await command({op:"condition",id:first,revision:6,condition:"damaged",reason:"Torn pages"});
  await expect(command({...loan,revision:7})).rejects.toMatchObject({code:"23514",message:"library_condition_blocks_loan"});
  expect((await detail(first)).events[0]).toMatchObject({action:"condition",actorId:staff,reason:"Torn pages"});
  const { id: separate } = await command({...create,barcode:"UNRELATED-COPY-EDITION"});
  const { id: third } = await command({op:"copy",id:first,revision:7,count:1});
  expect((await catalog({search:title})).books.map(book => book.id))
    .toEqual([base,first,isbnResults.books[2].id,third,separate]);
  expect((await read<Detail>({kind:"number",bookNumber:`${baseBook.serial}-3`})).book.id).toBe(third);
  await db.query("update portal_private.library_books set deleted_at=now() where project_id=$1 and id=$2",[source,third]);
  const { id: fourth } = await command({op:"copy",id:base,revision:baseBook.revision,count:1});
  expect((await read<Detail>({kind:"number",bookNumber:`${baseBook.serial}-4`})).book.id).toBe(fourth);
  await expect(read({kind:"number",bookNumber:`${baseBook.serial}-3`})).rejects.toMatchObject({message:"library_book_unavailable"});
  await db.query("update public.portal_access_accounts set status='revoked' where project_id=$1 and user_id=$2",[source,staff]);
  await expect(detail(first)).rejects.toMatchObject({ code:"42501" });
  const { rows: [saved] } = await db.query<{ count: number }>("select count(*)::integer count from portal_private.library_copy_events where project_id=$1 and book_id=$2",
    [source,first]);
  expect(saved.count).toBe(3);
});

it("returns one of two same-title books while leaving the other loan active", async () => {
  const staff = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'partial-return@fixture.invalid',now())",[staff]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
    values ($1,$2,'Synthetic operator','staff','active',null,
      jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}','{"read":true,"write":true,"delete":false}'),
        '{learners,read}','true'),1,$2)`,[source,staff]);
  await db.query(`update public.portal_operations_records set data=data||'{"status":"active"}'::jsonb
    where project_id=$1 and entity='learner' and id=$2`,[source,borrower]);
  const command = (cmd: object, request = randomUUID()) => asActor<{ id: string }>(staff,
    "select public.portal_library_command_v1($1,$2,$3,$4) result",[source,staff,request,JSON.stringify(cmd)]);
  const loanedCopies = [];
  for (const suffix of ["A","B"]) {
    const { id } = await command({op:"create",title:"Synthetic same-title loan",barcode:"COPY-"+suffix,allowShared:false});
    await command({op:"loan",id,revision:1,borrowerId:borrower,bookSelection:"qr",approverName:"Synthetic approver"});
    loanedCopies.push(id);
  }
  const returned = {op:"return",id:loanedCopies[0],revision:2,bookSelection:"serial"};
  const request = randomUUID();
  await command(returned,request);
  expect(await command(returned,request)).toEqual({id:loanedCopies[0]});
  for (const [index,id] of loanedCopies.entries()) {
    const detail = await asActor(staff,"select public.portal_library_read_v1($1,$2,$3) result",
      [source,staff,JSON.stringify({kind:"book",id})]);
    expect(detail).toMatchObject({book:{id,loaned:index===1},
      history:[{returnedAt:index===0 ? expect.any(String) : null,returnSelection:index===0 ? "serial" : null}]});
  }
});

it("rechecks ambiguous circulation without exposing another operator's receipt", async () => {
  const staff = randomUUID(), colleague = randomUUID(), reader = randomUUID();
  await db.query(`insert into auth.users(id,email,email_confirmed_at) values
    ($1,'receipt-staff@fixture.invalid',now()),($2,'receipt-colleague@fixture.invalid',now()),($3,'receipt-reader@fixture.invalid',now())`,
    [staff,colleague,reader]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    select $1,u.id,'Receipt fixture','staff','active',
      jsonb_set(jsonb_set(portal_private.access_none(),'{inventory,read}','true'),
        '{inventory,write}',to_jsonb(u.id <> $4)),1,$2
    from (values ($2::uuid),($3::uuid),($4::uuid)) u(id)`,[source,staff,colleague,reader]);
  await db.query(`update public.portal_access_accounts set permissions=jsonb_set(permissions,'{learners,read}','true')
    where project_id=$1 and user_id=$2`,[source,staff]);
  await db.query(`update public.portal_operations_records set data=data||'{"status":"active"}'::jsonb
    where project_id=$1 and entity='learner' and id=$2`,[source,borrower]);

  const lookupSql = "select public.portal_library_circulation_lookup_v1($1,$2,$3) result";
  const lookup = (request: string | null, actor = staff, expectedActor = actor, project = source) =>
    asActor(actor,lookupSql,[project,expectedActor,request]);
  const command = (cmd: object, request: string) => asActor<{ id: string }>(staff,
    "select public.portal_library_command_v1($1,$2,$3,$4) result",[source,staff,request,JSON.stringify(cmd)]);
  const createId = randomUUID(), loanId = randomUUID(), returnId = randomUUID();
  const receipt = (request: string, id: string | null, operation: string | null, actor = staff) =>
    ({projectId:source,actorId:actor,requestId:request,id,operation});

  expect(await lookup(loanId)).toEqual(receipt(loanId,null,null));
  const { id } = await command({op:"create",title:"Receipt fixture",barcode:"RECEIPT-FIXTURE",allowShared:false},createId);
  expect(await lookup(createId)).toEqual(receipt(createId,null,null));
  await command({op:"loan",id,revision:1,borrowerId:borrower,bookSelection:"serial",approverName:"Synthetic approver"},loanId);
  expect(await lookup(loanId)).toEqual(receipt(loanId,id,"loan"));
  expect(await lookup(loanId,colleague)).toEqual(receipt(loanId,null,null,colleague));
  await expect(lookup(loanId,colleague,staff)).rejects.toMatchObject({code:"42501"});
  await expect(lookup(loanId,staff,staff,unrelated)).rejects.toMatchObject({code:"42501"});
  await expect(lookup(loanId,reader)).rejects.toMatchObject({code:"42501"});
  await expect(lookup(null)).rejects.toMatchObject({code:"22023"});
  await expect(db.transaction(async tx => {
    await tx.exec("set local role anon");
    return tx.query(lookupSql,[source,staff,loanId]);
  })).rejects.toMatchObject({code:"42501"});

  await command({op:"return",id,revision:2,bookSelection:"serial"},returnId);
  expect(await lookup(returnId)).toEqual(receipt(returnId,id,"return"));
  expect(await lookup(loanId)).toEqual(receipt(loanId,id,"loan"));
  await db.query("update public.portal_access_accounts set status='revoked' where project_id=$1 and user_id=$2",[source,staff]);
  await expect(lookup(returnId)).rejects.toMatchObject({code:"42501"});
});

it("records manual approvals and one seven-day rental extension in Seoul calendar dates", async () => {
  const staff = randomUUID(), reader = randomUUID(), token = randomUUID();
  await db.query(`insert into auth.users(id,email,email_confirmed_at) values
    ($1,'rental-staff@fixture.invalid',now()),($2,'rental-reader@fixture.invalid',now())`, [staff, reader]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    select $1,actor,display_name,'staff','active',
      jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}',
        jsonb_build_object('read',true,'write',actor=$2,'delete',false)),'{learners,read}',to_jsonb(actor=$2)),1,$2
    from (values ($2::uuid,'Synthetic rental clerk'),($3::uuid,'Synthetic inventory reader')) a(actor,display_name)`,
    [source, staff, reader]);
  await db.query(`update public.portal_operations_records set data=data||'{"status":"active"}'::jsonb
    where project_id=$1 and entity='learner' and id=$2`, [source, borrower]);
  await db.query(`insert into public.portal_inventory_recipient_qr(project_id,learner_id,token,revision,active,updated_by)
    values ($1,$2,$3,1,true,$4)`, [source, borrower, token, staff]);

  const command = (op: object, request = randomUUID(), actor = staff) => asActor<{ id: string }>(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [source, actor, request, JSON.stringify(op)]);
  type History = { id: string; loanedAt: string; dueDate: string; returnedAt: string | null; rentalKind: string | null;
    approverName: string | null; extendedAt: string | null; extendedByName: string | null };
  const detail = (id: string, actor = staff) => asActor<{ book: { revision: number }; history: History[] }>(actor,
    "select public.portal_library_read_v1($1,$2,$3) result", [source, actor, JSON.stringify({ kind: "book", id })]);
  const create = async (label: string) => (await command({ op: "create", title: `Synthetic rental ${label}`,
    barcode: `RENTAL-FIXTURE-${label}`, allowShared: false })).id;
  const manual = await create("MANUAL"), qr = await create("QR"), legacy = await create("LEGACY");
  const manualLoan = { op: "loan", id: manual, revision: 1, borrowerId: borrower, bookSelection: "qr" };
  await expect(command(manualLoan)).rejects.toMatchObject({ message: "library_manual_approver_required" });
  await expect(command({ ...manualLoan, approverName: "   " })).rejects.toMatchObject({ code: "22023" });
  await expect(command({ op: "loan", id: manual, revision: 1, recipientToken: token, bookSelection: "ledger" }))
    .rejects.toMatchObject({ message: "library_manual_approver_required" });
  expect((await detail(manual)).history).toEqual([]);
  const rental = { ...manualLoan, approverName: "  Synthetic approving clerk  " }, loanRequest = randomUUID();
  expect(await command(rental, loanRequest)).toEqual({ id: manual });
  expect(await command(rental, loanRequest)).toEqual({ id: manual });
  const { history: [entry] } = await detail(manual);
  const seoulDue = (date: string, days: number) =>
    new Date(Date.parse(date) + (9 + days * 24) * 3_600_000).toISOString().slice(0, 10);
  expect(entry).toMatchObject({ rentalKind: "manual", approverName: "Synthetic approving clerk",
    dueDate: seoulDue(entry.loanedAt, 7), extendedAt: null, extendedByName: null });

  await command({ op: "loan", id: qr, revision: 1, recipientToken: token, bookSelection: "qr" });
  const { history: [qrEntry] } = await detail(qr);
  expect(qrEntry).toMatchObject({ rentalKind: "qr", approverName: null, dueDate: seoulDue(qrEntry.loanedAt, 7) });
  await db.query(`insert into portal_private.library_loans(project_id,book_id,borrower_id,loaned_at)
    values ($1,$2,$3,'2026-11-29T15:05:00Z')`, [source, legacy, borrower]);
  expect((await detail(legacy)).history).toMatchObject([{ rentalKind: null, approverName: null, dueDate: "2026-12-07" }]);

  const renewRequest = randomUUID(), renewal = { op: "renew", id: manual, revision: 2, loanId: entry.id };
  await expect(command(renewal, randomUUID(), reader)).rejects.toMatchObject({ code: "42501" });
  await expect(command({ ...renewal, loanId: qrEntry.id })).rejects.toMatchObject({ message: "library_renew_target_changed" });
  expect(await command(renewal, renewRequest)).toEqual({ id: manual });
  expect(await command(renewal, renewRequest)).toEqual({ id: manual });
  expect(await asActor(staff, "select public.portal_library_circulation_lookup_v1($1,$2,$3) result",
    [source, staff, renewRequest])).toMatchObject({ id: manual, operation: "renew" });
  const renewed = await detail(manual);
  expect(renewed.book.revision).toBe(3);
  expect(renewed.history).toMatchObject([{ ...entry, dueDate: seoulDue(entry.loanedAt, 14),
    extendedAt: expect.any(String), extendedByName: "Synthetic rental clerk" }]);
  const { rows: [actors] } = await db.query(
    "select loaned_by, extended_by from portal_private.library_loans where project_id=$1 and id=$2", [source, entry.id]);
  expect(actors).toEqual({ loaned_by: staff, extended_by: staff });
  expect((await detail(manual, reader)).history).toMatchObject([{ approverName: null, extendedByName: null }]);
  await expect(command({ ...renewal, revision: 3 })).rejects.toMatchObject({ message: "library_loan_already_extended" });
  expect(await detail(manual)).toEqual(renewed);
  expect((await detail(qr)).history).toEqual([qrEntry]);

  await command({ op: "return", id: manual, revision: 3, bookSelection: "serial" });
  expect((await detail(manual)).history).toMatchObject([{ ...renewed.history[0], returnedAt: expect.any(String), returnSelection: "serial" }]);
  await expect(command({ ...renewal, revision: 4 })).rejects.toMatchObject({ message: "library_renew_target_changed" });
});

it("restores a separate immutable shelf audit, distinguishing two copies, mismatch, and absence", async () => {
  const first = randomUUID(), second = randomUUID(), neverScanned = randomUUID(), audit = randomUUID(), subsequent = randomUUID();
  const reader = randomUUID();
  const call = <T>(action: string, auditId: string | null = null, id: string | null = null, location: string | null = null,
    project = sandbox, actor = tester) => asActor<T>(actor,
    "select public.portal_library_shelf_audit_v1($1,$2,$3,$4,$5,$6) result", [project, actor, action, auditId, id, location]);
  await db.query(`insert into portal_private.library_books(project_id,id,serial,title,storage_location)
    values ($1,$2,41,'Same title','Shelf A'),($1,$3,42,'Same title','Shelf A'),($1,$4,43,'Needs a visit','Shelf B')`,
    [sandbox, first, second, neverScanned]);
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'shelf-reader@fixture.invalid',now())", [reader]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    values ($1,$2,'Shelf reader','staff','active',jsonb_set(portal_private.access_none(),'{inventory,read}','true'),1,$3)`, [source, reader, owner]);
  await expect(call("start", audit, null, null, source)).rejects.toMatchObject({ code: "42501" });
  await expect(call("catalog", null, null, null, unrelated)).rejects.toMatchObject({ code: "42501" });
  const allowedLoanExport = await call<{ rows: unknown[] }>("loans", null, null, null, source, reader);
  expect(allowedLoanExport.rows.length).toBeGreaterThan(0);
  expect(JSON.stringify(allowedLoanExport)).not.toMatch(/borrower|PRIVATE-BORROWER|PRIVATE-NOTE/);
  await expect(call("start", audit, null, null, source, reader)).rejects.toMatchObject({ code: "42501" });

  const started = await call<{ startedAt: string; copies: unknown[] }>("start", audit);
  expect(started.copies).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: first, serial: 41, status: "unverified" }),
    expect.objectContaining({ id: second, serial: 42, status: "unverified" }),
  ]));
  expect(await call("start", audit)).toEqual(started);
  expect(await call("scan", audit, first, "Shelf A")).toMatchObject({ id: first, status: "confirmed" });
  const mismatch = await call("scan", audit, second, "Shelf B");
  expect(mismatch).toMatchObject({ id: second, observed: "Shelf B", status: "mismatch" });
  expect(await call("scan", audit, second, "Shelf A")).toEqual(mismatch);
  await expect(call("scan", audit, unrelatedBook, "Shelf B")).rejects.toMatchObject({ code: "P0002" });

  await expect(call("finish", audit)).rejects.toThrow();
  // Reproduce a historical v1 closure so its evidence and backup stay readable after upgrade.
  await db.query(`update portal_private.library_shelf_audits set closed_at=clock_timestamp(),closed_by=$3
    where project_id=$1 and id=$2`, [sandbox, audit, tester]);
  const finished = await call<{ startedAt: string; closedAt: string; copies: unknown[] }>("detail", audit);
  expect(finished.closedAt).toBeTruthy();
  expect(finished.copies).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: neverScanned, status: "unverified", observed: null }),
  ]));
  expect(await call("finish", audit)).toEqual(finished);
  await expect(call("scan", audit, neverScanned, "Shelf B")).rejects.toMatchObject({ code: "40001" });

  await db.query("update portal_private.library_books set storage_location='Shelf B',title='Changed title' where project_id=$1 and id=$2", [sandbox, second]);
  expect(await call("detail", audit)).toEqual(finished);
  expect(await call("start", subsequent)).toMatchObject({
    copies: expect.arrayContaining([expect.objectContaining({ id: second, expected: "Shelf B", title: "Changed title", status: "unverified" })]),
  });
  const catalog = await call<{ rows: { serial: number; condition: string; title: string }[] }>("catalog");
  expect(catalog.rows.find(row => row.serial === 43)?.condition).toBe("ok");
  expect(catalog.rows.find(row => row.serial === 42)?.title).toBe("Changed title");
  expect(JSON.stringify(catalog)).not.toMatch(/borrower|PRIVATE-NOTE|project_id/);
  const loanRows = "select id,book_id,loaned_at,returned_at from portal_private.library_loans where project_id=$1 order by id";
  const loans = (await db.query(loanRows, [source])).rows;

  const archive = await db.dumpDataDir();
  const restored = await PGlite.create({ loadDataDir: archive });
  try {
    const total = (await restored.query(`select
      (select count(*)::int from portal_private.library_books where project_id=$1) as copies,
      (select count(*)::int from portal_private.library_shelf_audit_copies where project_id=$1 and audit_id=$2 and observed_at is not null) as observations,
      (select closed_at is not null from portal_private.library_shelf_audits where project_id=$1 and id=$2) as closed`,
      [sandbox, audit])).rows[0];
    expect(total).toEqual({ copies: catalog.rows.length, observations: 2, closed: true });
    expect((await restored.query(loanRows, [source])).rows).toEqual(loans);

    const report = await restored.transaction(async tx => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [tester]);
      return (await tx.query<{ result: unknown }>(
        "select public.portal_library_shelf_audit_v1($1,$2,'detail',$3) result", [sandbox, tester, audit])).rows[0].result;
    });
    expect(report).toEqual(finished);
  } finally { await restored.close(); }
}, 30_000);

it("saves and clears copy recheck reasons across catalogue pages without changing circulation", async () => {
  const staff = randomUUID(), reader = randomUUID();
  await db.query(`insert into auth.users(id,email,email_confirmed_at) values
    ($1,'copy-recheck-staff@fixture.invalid',now()),($2,'copy-recheck-reader@fixture.invalid',now())`, [staff, reader]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    select $1,id,'Recheck fixture','staff','active',
      jsonb_set(portal_private.access_none(),'{inventory}',jsonb_build_object('read',true,'write',id=$2,'delete',false)),1,$4
    from unnest(array[$2::uuid,$3::uuid]) id`, [source, staff, reader, owner]);

  type Copy = { id: string; serial: number; revision: number; verified: boolean; loaned: boolean };
  type Catalog = { counts: Record<string, number>; book?: Copy; books: Copy[]; total: number };
  const { rows: [first, last] } = await db.query<Copy>(
    "select id,serial,revision from portal_private.library_books where project_id=$1 and serial in (1,204) order by serial", [source]);
  const list = (query: object) => asActor<Catalog>(staff, "select public.portal_library_catalog_v1($1,$2,$3) result",
    [source, staff, JSON.stringify(query)]);
  const read = (query: object) => asActor<Catalog>(staff, "select public.portal_library_read_v1($1,$2,$3) result",
    [source, staff, JSON.stringify(query)]);
  const command = (cmd: object, req = randomUUID(), actor = staff, project = source, expectedActor = actor) =>
    asActor(actor, "select public.portal_library_command_v1($1,$2,$3,$4) result",
      [project, expectedActor, req, JSON.stringify(cmd)]);
  const selected = await read({ kind: "book", id: first.id });
  expect(selected.book).toMatchObject({ recheckReason: null, recheckNote: null, verified: true, loaned: true });
  const originalCounts = (await list({})).counts;
  const other = { op: "recheck", id: first.id, revision: first.revision, reason: "other" };
  for (const invalid of [other, { ...other, note: "   " }, { ...other, note: "x".repeat(121) },
    { ...other, note: "two\nlines" }, { ...other, reason: "bad-category" }, { ...other, reason: "title", note: "extra" }]) {
    await expect(command(invalid)).rejects.toMatchObject({ code: "22023", message: "library_invalid_recheck_reason" });
  }
  await expect(command(other, randomUUID(), reader)).rejects.toMatchObject({ code: "42501" });
  await expect(command(other, randomUUID(), staff, sandbox)).rejects.toMatchObject({ code: "42501" });
  await expect(command(other, randomUUID(), staff, source, reader)).rejects.toMatchObject({ code: "42501" });
  await expect(command({ ...other, id: unrelatedBook, reason: "title" })).rejects.toMatchObject({
    code: "22023", message: "library_book_unavailable",
  });
  const request = randomUUID();
  expect(await command({ ...other, note: "  Check the inside cover  " }, request)).toEqual({ id: first.id });
  expect(await command({ ...other, note: "  Check the inside cover  " }, request)).toEqual({ id: first.id });
  await expect(command({ ...other, note: "A different note" }, request)).rejects.toMatchObject({ code: "40001" });
  await expect(command({ ...other, reason: "title" })).rejects.toMatchObject({
    code: "40001", message: "library_revision_conflict",
  });
  await command({ op: "recheck", id: last.id, revision: last.revision, reason: "barcode" });
  expect(await list({ status: "recheck", limit: 1 })).toMatchObject({
    counts: { ...originalCounts, recheck: 2 }, total: 2, books: [{
      id: first.id, revision: first.revision + 1, verified: true, loaned: true,
      recheckReason: "other", recheckNote: "Check the inside cover",
    }],
  });
  expect(await list({ status: "recheck", offset: 1, limit: 1 })).toMatchObject({
    counts: { recheck: 2 }, total: 2, books: [{ id: last.id, verified: false, recheckReason: "barcode", recheckNote: null }],
  });
  expect(await list({ status: "recheck", search: String(last.serial) })).toMatchObject({ total: 1, books: [{ id: last.id }] });
  expect(await read({ kind: "list", status: "recheck", offset: 1, limit: 1 })).toMatchObject({
    counts: { recheck: 2 }, total: 2, books: [{ id: last.id, recheckReason: "barcode" }],
  });
  const projected = await reference<Catalog>({ kind: "book", id: first.id });
  expect(projected.book).not.toHaveProperty("recheckReason");
  expect(projected.book).not.toHaveProperty("recheckNote");
  await expect(reference({ kind: "list", status: "recheck" })).rejects.toMatchObject({ code: "22023" });

  await command({ ...other, revision: first.revision + 1, reason: null });
  await command({ op: "recheck", id: last.id, revision: last.revision + 1, reason: null });
  expect(await read({ kind: "book", id: first.id })).toMatchObject({
    book: { recheckReason: null, recheckNote: null, verified: true, loaned: true },
  });
  expect(await list({ status: "recheck" })).toMatchObject({ counts: originalCounts, total: 0, books: [] });
});

it("saves a rescanned barcode with edits without resetting the copy's verification", async () => {
  const original = randomUUID(), other = randomUUID(), unverified = randomUUID(), loaned = randomUUID();
  await db.query(`insert into portal_private.library_books(project_id,id,serial,title,barcode,verified_at)
    values ($1,$2,141,'Rescan original','OLD-LABEL','2026-11-29T08:00:00Z'),
           ($1,$3,142,'Rescan duplicate','9780306406157','2026-11-29T08:00:00Z'),
           ($1,$4,143,'Rescan unverified',null,null),
           ($1,$5,144,'Rescan loaned','LOANED-LABEL','2026-11-29T08:00:00Z')`,
    [sandbox, original, other, unverified, loaned]);
  await db.query(`insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
    values ($1,'learner',$2,'{"name":"Synthetic barcode borrower"}',1,$3)`, [sandbox, borrower, owner]);
  await db.query("insert into portal_private.library_loans(project_id,book_id,borrower_id) values ($1,$2,$3)", [sandbox, loaned, borrower]);

  const command = { op: "edit", id: original, revision: 1, barcode: "9780306406157", allowShared: false,
    title: "Updated title", author: "Updated author", publisher: "Updated publisher", note: "Brief note", isbn: "9780306406157" };
  const edit = (changes: Partial<typeof command>, request = randomUUID(), actor = tester, project = sandbox) =>
    asActor(actor, "select public.portal_library_command_v1($1,$2,$3,$4::jsonb) result",
      [project, actor, request, JSON.stringify({ ...command, ...changes })]);
  const getCopy = async (id: string) => (await db.query(`select title,barcode,isbn,revision,verified_at::text
    from portal_private.library_books where project_id=$1 and id=$2`, [sandbox, id])).rows[0];
  const before = await getCopy(original);
  await expect(edit({})).rejects.toMatchObject({ message: "library_shared_barcode" });
  await expect(edit({ barcode: "hwasun:library:v1:invalid" })).rejects.toMatchObject({ message: "library_invalid_barcode" });
  await expect(edit({ id: unverified, barcode: "NEW-LABEL" })).rejects.toMatchObject({ message: "library_book_unverified" });
  await expect(edit({ id: loaned, barcode: "NEW-LABEL" })).rejects.toMatchObject({ message: "library_book_on_loan" });
  await expect(edit({}, randomUUID(), tester, source)).rejects.toMatchObject({ code: "42501" });
  expect(await getCopy(original)).toEqual(before);
  expect(await getCopy(unverified)).toMatchObject({ barcode: null, verified_at: null, revision: 1 });
  expect(await getCopy(loaned)).toMatchObject({ barcode: "LOANED-LABEL", revision: 1 });

  const request = randomUUID();
  expect(await edit({ allowShared: true }, request)).toEqual({ id: original });
  expect(await edit({ allowShared: true }, request)).toEqual({ id: original });
  expect(await getCopy(original)).toMatchObject({ title: "Updated title", barcode: command.barcode,
    isbn: command.isbn, revision: 2, verified_at: (before as { verified_at: string }).verified_at });
  expect(await getCopy(other)).toMatchObject({ barcode: command.barcode, revision: 1 });
  await expect(edit({ allowShared: true })).rejects.toMatchObject({ message: "library_revision_conflict" });
});

it("continues a shelf audit across staff, preserving its observations and requiring operator approval", async () => {
  const project = randomUUID(), audit = randomUUID();
  const first = randomUUID(), second = randomUUID(), manager = randomUUID();
  const copy = randomUUID(), otherCopy = randomUUID(), unseen = randomUUID();
  await db.transaction(async tx => {
    await tx.query("insert into public.portal_projects(id,name) values ($1,'Synthetic shelf institution')", [project]);
    await tx.query(`insert into auth.users(id,email,email_confirmed_at) values
      ($1,'audit-first@fixture.invalid',now()),($2,'audit-second@fixture.invalid',now()),($3,'audit-manager@fixture.invalid',now())`,
      [first, second, manager]);
    await tx.query(`insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by)
      values ($1,'shelf-audit','Shelf audit institution',true,1,$2)`, [project, manager]);
    await tx.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
      select $1,actor,display_name,'staff','active',
        jsonb_set(portal_private.access_none(),'{inventory}','{"read":true,"write":true,"delete":false}'),1,$4
      from (values ($2::uuid,'First inspector'),($3::uuid,'Second inspector')) a(actor,display_name)`,
      [project, first, second, manager]);
    await tx.query(`insert into public.portal_operator_records(project_id,user_id,name,status,revision,updated_by)
      values ($1,$2,'audit-manager@fixture.invalid','active',1,$2)`, [project, manager]);
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [manager]);
    await tx.query("insert into public.portal_memberships(project_id,user_id,role) values ($1,$2,'coordinator')", [project, manager]);
    await tx.query(`insert into public.portal_hr_profiles(project_id,user_id,data) values ($1,$2,'{"name":"Shelf manager"}')`,
      [project, manager]);
    await tx.query(`insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by)
      values ($1,$2,true,$2)`, [project, manager]);
    await tx.query(`insert into portal_private.library_books
        (project_id,id,serial,title,storage_location,note,barcode,verified_at,copy_base_serial,copy_index)
      values ($1,$2,1,'Snapshot title','Shelf A','Original catalog note',null,null,null,null),
             ($1,$3,2,'Same ISBN, another copy','Shelf A','','SHARED-SHELF-ISBN',now(),1,1),
             ($1,$4,3,'Unvisited copy','Shelf B','',null,null,null,null)`, [project, copy, otherCopy, unseen]);
  });

  const call = (actor: string, action: string, book: string | null = null, location: string | null = null, payload: object = {}) =>
    asActor(actor, "select public.portal_library_shelf_audit_v2($1,$2,$3,$4,$5,$6,$7::jsonb) result",
      [project, actor, action, action === "list" ? null : audit, book, location, JSON.stringify(payload)]);
  const legacy = (action: string, book: string | null = null, location: string | null = null) => asActor(first,
    "select public.portal_library_shelf_audit_v1($1,$2,$3,$4,$5,$6) result", [project, first, action, audit, book, location]);
  const live = async (book: string) => (await db.query(`select title,storage_location,note,barcode,revision,copy_condition,
    verified_at is not null as verified from portal_private.library_books where project_id=$1 and id=$2`, [project, book])).rows[0];

  const started = await call(first, "start");
  expect(started).toMatchObject({ id: audit, startedByName: "First inspector", canApprove: false, closedAt: null,
    pausedAt: null, submittedAt: null, approvedAt: null, copies: expect.arrayContaining([
      expect.objectContaining({ id: copy, title: "Snapshot title", expected: "Shelf A", status: "unverified" }),
      expect.objectContaining({ id: otherCopy, serial: 2, bookNumber: "1-1" }),
    ]) });
  expect(await call(first, "start")).toEqual(started);
  await expect(legacy("finish")).rejects.toThrow();
  await expect(call(manager, "approve")).rejects.toThrow();
  await expect(call(tester, "detail")).rejects.toMatchObject({ code: "42501" });
  await expect(asActor(first, "select public.portal_library_shelf_audit_v2($1,$2,'detail',$3) result",
    [project, manager, audit])).rejects.toMatchObject({ code: "42501" });

  const scan = { requestId: randomUUID(), barcode: "SHARED-SHELF-ISBN", allowShared: false };
  await expect(call(first, "scan", copy, "Shelf A", scan)).rejects.toMatchObject({ message: "library_shared_barcode" });
  expect(await live(copy)).toMatchObject({ barcode: null, verified: false, revision: 1 });
  await expect(call(first, "scan", otherCopy, "Shelf A", { ...scan, barcode: "WRONG-LABEL" }))
    .rejects.toMatchObject({ code: "23514", message: "library_shelf_barcode_mismatch" });
  const confirmed = await call(first, "scan", copy, "Shelf A", { ...scan, allowShared: true });
  expect(confirmed).toMatchObject({ id: copy, serial: 1, observed: "Shelf A", observedByName: "First inspector", status: "confirmed" });
  expect(await call(first, "scan", copy, "Shelf A", { ...scan, allowShared: true })).toEqual(confirmed);
  expect(await live(copy)).toMatchObject({ barcode: scan.barcode, verified: true, revision: 2 });
  expect(await live(otherCopy)).toMatchObject({ barcode: scan.barcode, revision: 1 });

  const note = { requestId: randomUUID(), note: "Binding needs inspection" };
  await call(first, "edit", copy, null, note);
  await call(first, "edit", copy, null, note);
  await expect(call(first, "edit", copy, null, { ...note, note: "Conflicting replay" })).rejects.toMatchObject({ code: "40001" });
  const paused = await call(first, "pause", null, "Last cart");
  expect(paused).toMatchObject({ pausedAt: expect.any(String), lastLocation: "Last cart", closedAt: null });
  expect(await call(second, "list")).toMatchObject({ sessions: expect.arrayContaining([
    expect.objectContaining({ id: audit, lastLocation: "Last cart", pausedAt: expect.any(String) }),
  ]) });
  await expect(call(second, "scan", unseen, "Shelf B")).rejects.toThrow();
  await expect(call(second, "edit", copy, null, { ...note, requestId: randomUUID() })).rejects.toThrow();
  await expect(legacy("scan", unseen, "Shelf B")).rejects.toThrow();
  await expect(legacy("finish")).rejects.toThrow();
  const resumed = await call(second, "resume");
  expect(resumed).toMatchObject({ id: audit, pausedAt: null, copies: expect.arrayContaining([
    expect.objectContaining({ id: copy, note: note.note, noteByName: "First inspector", noteAt: expect.any(String) }),
  ]) });

  const cmd = { op: "edit", id: copy, revision: 2, title: "Corrected title", author: "Test author", publisher: "Test press",
    note: "Original catalog note", storageLocation: "Shelf C" };
  const edit = { requestId: randomUUID(), note: "Moved after inspection", command: cmd };
  await expect(call(second, "edit", copy, null, { ...edit, command: { ...cmd, id: otherCopy } })).rejects.toThrow();
  await expect(call(second, "edit", copy, null, { ...edit, command: { ...cmd, revision: 1 } })).rejects.toMatchObject({ code: "40001" });
  await call(second, "edit", copy, null, edit);
  await call(second, "edit", copy, null, edit);
  expect(await live(copy)).toMatchObject({ title: cmd.title, storage_location: "Shelf C", revision: 3, note: cmd.note });
  const condition = { requestId: randomUUID(), note: "", command: { op: "condition", id: copy,
    revision: 3, condition: "damaged", reason: "Synthetic binding damage" } };
  expect(await call(second, "edit", copy, null, condition)).toMatchObject({ id: copy, note: edit.note, noteByName: "Second inspector" });
  expect(await live(copy)).toMatchObject({ copy_condition: "damaged", revision: 4, note: cmd.note });
  expect(await call(second, "scan", otherCopy, "Shelf B")).toMatchObject({
    id: otherCopy, bookNumber: "1-1", status: "mismatch", observedByName: "Second inspector",
  });
  expect(await asActor(second, "select public.portal_library_shelf_audit_v2($1,$2,'catalog') result", [project,second]))
    .toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ serial: 2, bookNumber: "1-1" })]) });
  const submitted = await call(second, "submit");
  expect(submitted).toMatchObject({ submittedAt: expect.any(String), submittedByName: "Second inspector", closedAt: null,
    inspectorNames: expect.arrayContaining(["First inspector", "Second inspector"]), copies: expect.arrayContaining([
      expect.objectContaining({ id: copy, expected: "Shelf A", title: "Snapshot title", note: edit.note,
        noteByName: "Second inspector", observedByName: "First inspector" }),
      expect.objectContaining({ id: unseen, status: "unverified" }),
    ]) });
  await expect(call(first, "approve")).rejects.toMatchObject({ code: "42501" });
  await expect(call(first, "edit", copy, null, { ...note, requestId: randomUUID() })).rejects.toThrow();
  await expect(legacy("finish")).rejects.toThrow();
  expect(await call(manager, "detail")).toMatchObject({ canApprove: true, closedAt: null });
  const approved = await call(manager, "approve");
  expect(approved).toMatchObject({ closedAt: expect.any(String), approvedAt: expect.any(String), approvedByName: "Shelf manager" });
  expect(JSON.stringify(approved)).not.toContain("audit-manager@fixture.invalid");
  expect(await call(manager, "approve")).toEqual(approved);
  await expect(call(second, "scan", unseen, "Shelf B")).rejects.toThrow();
  expect(await live(unseen)).toMatchObject({ verified: false, copy_condition: "ok", revision: 1 });
  const notes = await db.query(`select actor_name,note from portal_private.library_shelf_audit_events
    where project_id=$1 and audit_id=$2 and book_id=$3 and note is not null order by recorded_at`, [project, audit, copy]);
  expect(notes.rows).toEqual([{ actor_name: "First inspector", note: note.note }, { actor_name: "Second inspector", note: edit.note }]);
  await expect(asActor(first, "select count(*) result from portal_private.library_shelf_audit_events", []))
    .rejects.toMatchObject({ code: "42501" });
}, 30_000);

it("keeps registration origin and missing metadata when classification or staff clear the quick badge", async () => {
  const staff = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'catalog-edit@fixture.invalid',now())", [staff]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    values($1,$2,'Catalog editor','staff','active',jsonb_set(portal_private.access_none(),'{inventory}',
      '{"read":true,"write":true,"delete":false}'),1,$2)`, [source,staff]);
  const change = (cmd: object, request = randomUUID()) => asActor<{ id: string }>(staff,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [source,staff,request,JSON.stringify(cmd)]);
  const detail = (id: string) => asActor(staff, "select public.portal_library_read_v1($1,$2,$3) result",
    [source,staff,JSON.stringify({kind:"book",id})]);
  for (const field of [{classificationCode:100}, {dismissQuick:true}]) {
    const title = "Synthetic quick registration", barcode = randomUUID();
    const {id} = await change({op:"create",title,barcode,allowShared:false});
    await expect(detail(id)).resolves.toMatchObject({book:{quick:true,needsInfo:true,manuallyAdded:true}});
    const edit = {op:"edit",id,revision:1,title,author:"",publisher:"",note:""};
    const request = randomUUID();
    await expect(change({...edit,dismissQuick:false})).rejects.toMatchObject({code:"22023"});
    await change({...edit,...field}, request);
    await change({...edit,...field}, request);
    await expect(detail(id)).resolves.toMatchObject({book:{quick:false,needsInfo:true,manuallyAdded:true,revision:2}});
    await change({...edit,revision:2,classificationCode:null});
    await expect(detail(id)).resolves.toMatchObject({book:{quick:false,needsInfo:true,manuallyAdded:true,classificationCode:null}});
  }
});

it("records one authorized manual observation without assigning a barcode and allows subsequent lending", async () => {
  const staff = randomUUID(), reader = randomUUID(), copy = randomUUID(), request = randomUUID();
  await db.query(`insert into auth.users(id,email,email_confirmed_at) values
    ($1,'observe@fixture.invalid',now()),($2,'observe-reader@fixture.invalid',now())`, [staff,reader]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    select $1,p,'Library staff','staff','active',
      jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}',jsonb_build_object('read',true,'write',p=$2,'delete',false)),
        '{learners,read}','true'),1,$2 from unnest(array[$2::uuid,$3::uuid]) p`, [source,staff,reader]);
  await db.query(`insert into portal_private.library_books(project_id,id,serial,title)
    select $1,$2,coalesce(max(serial),0)+1,'Synthetic worn label' from portal_private.library_books where project_id=$1`, [source,copy]);
  const cmd = {op:"verify_manually",id:copy,revision:1};
  const change = (actor: string, body: object, receipt = randomUUID()) => asActor(actor,
    "select public.portal_library_command_v1($1,$2,$3,$4) result", [source,actor,receipt,JSON.stringify(body)]);
  await expect(change(reader,cmd)).rejects.toMatchObject({code:"42501"});
  await expect(change(staff,{...cmd,barcode:"invented"})).rejects.toMatchObject({code:"22023"});
  await expect(change(staff,cmd,request)).resolves.toEqual({id:copy});
  await expect(change(staff,cmd,request)).resolves.toEqual({id:copy});
  await expect(change(staff,cmd)).rejects.toMatchObject({code:"40001"});
  await expect(change(staff,{...cmd,revision:2})).rejects.toMatchObject({code:"23514"});
  expect((await db.query(`select verified_at is not null as verified,barcode,revision from portal_private.library_books
    where project_id=$1 and id=$2`,[source,copy])).rows).toEqual([{verified:true,barcode:null,revision:2}]);
  expect((await db.query("select actor_id,operation from portal_private.library_requests where book_id=$1",[copy])).rows)
    .toEqual([{actor_id:staff,operation:"verify_manually"}]);
  await db.query(`update public.portal_operations_records set data=data||'{"status":"active"}' where project_id=$1 and entity='learner' and id=$2`,[source,borrower]);
  await expect(change(staff,{op:"loan",id:copy,revision:2,borrowerId:borrower,bookSelection:"ledger",approverName:"Synthetic librarian"})).resolves.toEqual({id:copy});
});
