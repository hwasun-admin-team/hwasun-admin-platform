import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const project = randomUUID(), other = randomUUID(), practice = randomUUID();
const admin = randomUUID(), otherAdmin = randomUUID(), staff = randomUUID(), tester = randomUUID(), operator = randomUUID();
const person = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12,"0");
const book = (n: number) => "00000000-0000-4000-9000-" + String(n).padStart(12,"0");
const loan = (n: number) => "00000000-0000-4000-a000-" + String(n).padStart(12,"0");
const asOf = "2024-02-29";
const readers = {kind:"readers", asOf};
const loans = {kind:"loans", asOf, borrowerId:person(1)};
const report = (q: unknown, actor = admin, scope = project, expected: string = actor) =>
  db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
    return (await tx.query<{result: unknown}>("select public.portal_library_reader_report_v1($1,$2,$3) result",
      [scope,expected,JSON.stringify(q)])).rows[0].result;
  });

// Real migration chain, including managed permissions and a non-superuser installer.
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
    "library_book_ratings", "library_reader_report",
  ]);

  for (const file of readdirSync(directory).sort()) {
    if (!dependencies.delete(file.slice(15,-4))) continue;
    if (file.endsWith("_operator_appointments.sql")) {
      for (const id of [admin,otherAdmin,operator,staff,tester]) {
        await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [id,id+"@fixture.invalid"]);
      }
      await db.query("insert into public.portal_projects values ($1,'Reader report'),($2,'Other institution'),($3,'Practice')",
        [project,other,practice]);
      await db.query(`insert into public.portal_memberships(project_id,user_id,role) values
        ($1,$2,'coordinator'),($3,$4,'coordinator'),($1,$5,'developer')`,[project,admin,other,otherAdmin,operator]);
      await db.query(`insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values
        ($1,$2,true,$2),($3,$4,true,$4),($1,$5,false,$2)`,[project,admin,other,otherAdmin,operator]);
    }
    try { await db.exec(readFileSync(directory+"/"+file, "utf8")); }
    catch (error) { throw new Error("Reader report migration failed: "+file, {cause:error}); }
  }
  expect([...dependencies]).toEqual([]);
  await db.exec("set session authorization postgres");
  await db.query(`insert into public.portal_access_institutions(project_id,code,label,enabled,revision,updated_by)
    values ($1,'READERS','Reader report',true,1,$2),($3,'OTHERS','Other institution',true,1,$4)`,[project,admin,other,otherAdmin]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    values ($1,$2,'PRIVATE-STAFF','staff','active',jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}',
      '{"read":true,"write":true,"delete":true}'),'{learners,read}','true'),1,$3)`,[project,staff,admin]);
  await db.query("insert into portal_private.inventory_tester_projects values ($1,'Practice')",[practice]);
  await db.query("insert into portal_private.inventory_tester_accounts(user_id,project_id) values ($1,$2)",[tester,practice]);
  await db.query(`insert into portal_private.library_catalog_reference_grants(user_id,sandbox_project_id,source_project_id)
    values ($1,$2,$3)`,[tester,practice,project]);

  const people = ["김하늘","김하늘","김하늘","PRIVATE-DELETED","PRIVATE-INACTIVE","나비","무대여"];
  for (const [i,name] of people.entries()) {
    await db.query(`insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
      values ($1,'learner',$2,$3,1,$4)`, [project,person(i+1),JSON.stringify({name, status:i===4?"inactive":"active",
        phone:"PRIVATE-PHONE",institutionNumber:"PRIVATE-NUMBER-"+i,birthDate:"PRIVATE-BIRTH"}),admin]);
  }
  await db.query(`insert into public.portal_people_lifecycle(project_id,id,kind,revision,deleted,previous_status,reason,changed_by)
    values ($1,$2,'learner',1,true,'active','PRIVATE-REASON',$3)`,[project,person(4),admin]);
  await db.query(`insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
    values ($1,'learner',$2,'{"name":"OTHER-PERSON","status":"active"}',1,$3)`,[other,person(1),otherAdmin]);
  await db.query(`insert into portal_private.library_books(project_id,id,serial,title,author,kdc_classification,note,
    copy_base_serial,copy_index,deleted_at) values
    ($1,$2,1,'도서 A','작가 A','004','PRIVATE-NOTE',null,null,null),
    ($1,$3,2,'도서 B','작가 B','group:0','',null,null,null),
    ($1,$4,3,'도서 C','작가 C','other:과학 탐구','',1,1,null),
    ($1,$5,4,'폐기 도서','','005','',null,null,now()),
    ($6,$2,1,'OTHER-TITLE','','004','',null,null,null)`,[project,book(1),book(2),book(3),book(4),other]);

  // Dates below are Seoul wall-clock times. Loan 5 was extended after the report cutoff.
  const lend = async (id:number, reader:number, copy:number, start:string, end:string,
    scope = project) => db.query(`insert into portal_private.library_loans
      (project_id,id,book_id,borrower_id,loaned_at,returned_at)
      values ($1,$2,$3,$4,$5::timestamp at time zone 'Asia/Seoul',$6::timestamp at time zone 'Asia/Seoul')`,
      [scope,loan(id),book(copy),person(reader),start,end]);
  await lend(1,1,1,"2023-02-28 23:59:59","2023-03-01 00:00:00");
  await lend(2,1,1,"2023-03-01 00:00:01","2023-03-02");
  await lend(3,1,2,"2024-02-01","2024-03-01");
  await lend(4,1,1,"2024-02-29","2024-02-29 23:59:59");
  await lend(5,1,3,"2024-02-29 23:59:59.999999","2024-03-03");
  await lend(6,1,1,"2024-03-01","2024-03-02");
  await lend(7,1,4,"2024-02-29 22:00","2024-02-29 22:01");
  await lend(8,2,4,"2024-02-02","2024-02-03");
  await lend(9,3,2,"2023-01-01","2023-01-02");
  await lend(10,4,1,"2024-01-01","2024-01-02");
  await lend(11,5,1,"2024-01-03","2024-01-04");
  await lend(12,6,1,"2024-02-03","2024-02-05");
  await lend(13,6,3,"2024-02-03","2024-02-04");
  // Another project has matching physical, reader and loan IDs.
  await lend(4,1,1,"2024-02-12","2024-02-13",other);
  await db.query(`update portal_private.library_loans set due_date='2024-03-14',extended_at='2024-03-01 00:00+09',
    extended_by=$1,extended_by_name='PRIVATE-EXTENSION' where project_id=$2 and id=$3`,[admin,project,loan(5)]);
  await db.query(`insert into portal_private.library_copy_events(project_id,book_id,loan_id,actor_id,action,reason)
    values ($1,$2,$3,$4,'correct_loan','PRIVATE-REASON')`, [project,book(4),loan(7),admin]);
  for (const [id,body,corrected] of [[1,"",false],[2,"  \t ",false],[3,"PRIVATE-OLD",true],
    [4,"PRIVATE-REVIEW",false],[5,"PRIVATE-LATER",false]] as const) {
    const request = randomUUID();
    await db.query(`insert into portal_private.library_requests(project_id,actor_id,request_id,operation,command_hash,book_id)
      select project_id,$2,$3,'return','x',book_id from portal_private.library_loans where project_id=$1 and id=$4`,
      [project,admin,request,loan(id)]);
    await db.query(`insert into portal_private.library_return_reviews(project_id,loan_id,returned_at,actor_id,request_id,review,recommend)
      select project_id,id,case when $6 then '2024-02-15 11:00+09'::timestamptz else returned_at end,$2,$3,$5,true
        from portal_private.library_loans where project_id=$1 and id=$4`,[project,admin,request,loan(id),body,corrected]);
  }
},45000);

afterAll(async () => db?.close());

it("limits the institution report to current administrators with library access", async () => {
  for (const query of [readers,loans]) {
    for (const actor of [staff,tester,operator,otherAdmin]) {
      await expect(report(query,actor)).rejects.toMatchObject({code:"42501"});
    }
    await expect(report(query,tester,practice)).rejects.toMatchObject({code:"42501"});
    await expect(report(query,admin,other)).rejects.toMatchObject({code:"42501"});
    await expect(report(query,admin,project,otherAdmin)).rejects.toMatchObject({code:"42501"});
  }
  await expect(report(readers)).resolves.toMatchObject({total:4});
  await db.query(`insert into public.portal_role_page_settings(project_id,policies,revision,updated_by,blocked_pages)
    values ($1,'{}',1,$2,'{"operator":["operations-inventory"]}')`,[project,admin]);
  try {
    await expect(report(readers)).rejects.toMatchObject({code:"42501"});
    await expect(report(loans)).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("delete from public.portal_role_page_settings where project_id=$1",[project]);
  }
});

const firstReader = {
  borrowerId:person(1), name:"김하늘 (1)", loanCount:5, activeCount:2, returnedCount:3, reviewCount:1,
  firstLoanDate:"2023-02-28", lastLoanDate:"2024-02-29", annualLoans:4, latestTitle:"도서 C",
};

it("uses Seoul dates, an independent trailing year and totals over the entire filtered population", async () => {
  await expect(report({...readers,limit:1})).resolves.toEqual({
    total:4,totalLoans:9,totalActive:2,totalReviews:1,readers:[firstReader],
  });
  await expect(report({...readers,from:asOf})).resolves.toEqual({
    total:1,totalLoans:2,totalActive:1,totalReviews:1,readers:[{
      ...firstReader,loanCount:2,activeCount:1,returnedCount:1,firstLoanDate:asOf,
    }],
  });
  await expect(report({...readers,from:"2024-02-01",search:"하늘",offset:1,limit:1})).resolves.toEqual({
    total:2,totalLoans:4,totalActive:2,totalReviews:1,readers:[{
      borrowerId:person(2),name:"김하늘 (2)",loanCount:1,activeCount:0,returnedCount:1,reviewCount:0,
      firstLoanDate:"2024-02-02",lastLoanDate:"2024-02-02",annualLoans:1,latestTitle:"폐기 도서",
    }],
  });
  await expect(report({...readers,search:"김하늘 (3)"})).resolves.toMatchObject({
    total:1,readers:[{borrowerId:person(3),name:"김하늘 (3)",annualLoans:0}],
  });
  await expect(report({...readers,offset:100})).resolves.toEqual({
    total:4,totalLoans:9,totalActive:2,totalReviews:1,readers:[],
  });
  await expect(report({...readers,search:"무대여"})).resolves.toEqual({
    total:0,totalLoans:0,totalActive:0,totalReviews:0,readers:[],
  });
});

it("shows the current physical copy and only a nonblank review for the as-of return", async () => {
  const latest = {
    loanId:loan(5),bookId:book(3),bookNumber:"1-1",title:"도서 C",author:"작가 C",kdcClassification:"other:과학 탐구",
    loanedAt:"2024-02-29T14:59:59.999999+00:00",returnedAt:null,dueDate:"2024-03-07",hasReview:false,
  };
  await expect(report({...loans,from:asOf})).resolves.toEqual({total:2,loans:[latest,{
    loanId:loan(4),bookId:book(1),bookNumber:"1",title:"도서 A",author:"작가 A",kdcClassification:"004",
    loanedAt:"2024-02-28T15:00:00+00:00",returnedAt:"2024-02-29T14:59:59+00:00",dueDate:"2024-03-07",hasReview:true,
  }]});
  await expect(report({...loans,asOf:"2024-03-03",offset:1,limit:1})).resolves.toEqual({total:6,
    loans:[{...latest,returnedAt:"2024-03-02T15:00:00+00:00",dueDate:"2024-03-14",hasReview:true}]});
  await expect(report({...loans,offset:2})).resolves.toMatchObject({total:5,loans:[
    {loanId:loan(3),kdcClassification:"group:0",returnedAt:null,hasReview:false},
    {loanId:loan(2),hasReview:false},{loanId:loan(1),hasReview:false},
  ]});
  await expect(report({...loans,asOf:"2024-03-03",offset:3,limit:1})).resolves.toMatchObject({
    loans:[{loanId:loan(3),hasReview:false}],
  });
  await expect(report({...loans,borrowerId:person(2)})).resolves.toMatchObject({
    total:1,loans:[{bookNumber:null,title:"폐기 도서"}],
  });
});

it("breaks timestamp ties identically for latest title and detail pages", async () => {
  await expect(report({...readers,search:"나비"})).resolves.toMatchObject({readers:[{latestTitle:"도서 C"}]});
  const page = {...loans,borrowerId:person(6),limit:1};
  await expect(report(page)).resolves.toMatchObject({total:2,loans:[{loanId:loan(13),title:"도서 C"}]});
  await expect(report({...page,offset:1})).resolves.toMatchObject({total:2,loans:[{loanId:loan(12),title:"도서 A"}]});
  await expect(report({...page,offset:2})).resolves.toEqual({total:2,loans:[]});
});

it("keeps separate institutions isolated even for equal UUIDs and conceals removed people", async () => {
  for (const id of [4,5,7,999]) {
    await expect(report({...loans,borrowerId:person(id)})).resolves.toEqual({total:0,loans:[]});
  }
  await expect(report(readers,otherAdmin,other)).resolves.toMatchObject({
    total:1,totalReviews:0,readers:[{name:"OTHER-PERSON",latestTitle:"OTHER-TITLE"}],
  });
  await expect(report(loans,otherAdmin,other)).resolves.toMatchObject({total:1,loans:[{title:"OTHER-TITLE",hasReview:false}]});
  const output = JSON.stringify([await report(readers),await report({...loans,asOf:"2024-03-04"})]);
  for (const privateValue of ["PRIVATE-","OTHER-",project,admin,person(4),person(5),person(7),loan(7)]) {
    expect(output).not.toContain(privateValue);
  }
});

it("rejects invalid ranges, mixed scopes, unsafe page sizes and extra fields", async () => {
  for (const q of [null,[],{}, {kind:"readers"},{...readers,kind:"unknown"},{...readers,from:null},
    {...readers,asOf:"2199-01-01"},{...readers,asOf:"2023-02-29"},{...readers,from:"2024-03-01"},
    {...readers,from:"2024-2-01"},{...readers,search:true},{...readers,search:"가".repeat(101)},
    {...readers,borrowerId:person(1)},{...readers,project:other},{...readers,includeReview:true},
    {...loans,search:"김"},{...loans,borrowerId:"x"},{...loans,borrowerId:null},
    {...loans,limit:101},{...loans,limit:0},{...readers,limit:0.5},{...readers,offset:-1}]) {
    await expect(report(q)).rejects.toMatchObject({code:"22023",message:"library_invalid_reader_report"});
  }
  await expect(report({...readers,limit:100})).resolves.toMatchObject({total:4});
  await expect(report({...loans,limit:100})).resolves.toMatchObject({total:5});
});

it("restores installation privileges and exposes no direct tables or anonymous execute grants", async () => {
  const acl = await db.query(`select
    pg_has_role('catalog_migrator','portal_foundation_executor','SET') as can_switch,
    has_schema_privilege('portal_foundation_executor','portal_private','CREATE') as can_create_private,
    has_schema_privilege('portal_foundation_executor','public','CREATE') as can_create_public,
    has_table_privilege('authenticated','portal_private.library_loans','SELECT') as client_table,
    has_table_privilege('authenticated','portal_private.library_return_reviews','SELECT') as client_review`);
  expect(acl.rows).toEqual([{can_switch:false,can_create_private:false,can_create_public:false,
    client_table:false,client_review:false}]);
  for (const role of ["anon","service_role"]) {
    for (const fn of ["portal_private.library_reader_report","public.portal_library_reader_report_v1"]) {
      const result = await db.query("select has_function_privilege($1,$2,'EXECUTE') as allowed",[role,fn+"(uuid,uuid,jsonb)"]);
      expect(result.rows).toEqual([{allowed:false}]);
    }
  }
});

it("pages through over 100 names and loans without omissions or repeated rows", async () => {
  // Keep the synthetic bulk records after all other report cutoffs.
  await db.query(`insert into public.portal_operations_records(project_id,entity,id,data,revision,updated_by)
    select $1,'learner',('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
      '{"name":"대여자","status":"active"}',1,$2 from generate_series(101,203) n`,[project,admin]);
  await db.query(`insert into portal_private.library_loans(project_id,book_id,borrower_id,loaned_at,returned_at)
    select $1,$2,('00000000-0000-4000-8000-' || lpad(least(203,n)::text,12,'0'))::uuid,
      t,t+interval '1 minute' from generate_series(101,304) n
      cross join lateral (select '2024-08-15 00:00+09'::timestamptz+n*interval '3 minutes' t) s`,[project,book(1)]);
  const period = {from:"2024-08-15",asOf:"2024-08-15",limit:100};
  const list = (offset:number) => report({...readers,...period,offset}) as Promise<{
    total:number; totalLoans:number; readers:{borrowerId:string}[];
  }>;
  const detail = (offset:number) => report({...loans,...period,offset,borrowerId:person(203)}) as Promise<{
    total:number; loans:{loanId:string}[];
  }>;
  const first = await list(0), last = await list(100);
  expect(first).toMatchObject({total:103,totalLoans:204});
  expect(last).toMatchObject({total:103,totalLoans:204});
  expect(first.readers.length).toBe(100);
  expect(last.readers.length).toBe(3);
  expect(new Set([...first.readers,...last.readers].map(row => row.borrowerId)).size).toBe(103);
  const head = await detail(0), tail = await detail(100);
  expect(head.total).toBe(102);
  expect(head.loans.length).toBe(100);
  expect(tail.loans.length).toBe(2);
  expect(new Set([...head.loans,...tail.loans].map(row => row.loanId)).size).toBe(102);
});
