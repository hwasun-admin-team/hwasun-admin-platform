import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseInventoryCommand, parseInventorySnapshot, parseInventoryFieldSnapshot, parseInventoryCodeResolve, parseInventoryReceipt } from "../src/smart-inventory-model";
import type { InventoryCommand, InventoryReceipt, InventorySnapshot, InventoryResolve } from "../src/smart-inventory-types";
import type { OpsItem, OpsLearner, OpsMovement } from "../src/operations-types";

let db: PGlite;
const historicNumbering = [
  {id:"73000000-0000-4000-8000-000000000001", at:"2025-12-31T14:59:00Z", code:"25120001"},
  {id:"73000000-0000-4000-8000-000000000002", at:"2025-12-31T15:01:00Z", code:"26010001"},
  {id:"73000000-0000-4000-8000-000000000003", at:"2025-12-31T15:01:00Z", code:"26010002"},
  {id:"73000000-0000-4000-8000-000000000004", at:"2026-02-01T00:00:00Z", code:"26020003"},
  {id:"73000000-0000-4000-8000-000000000005", at:"2026-03-01T00:00:00Z", code:"26030004"},
];
const project="71000000-0000-4000-8000-000000000001", other="71000000-0000-4000-8000-000000000002";
const owner="72000000-0000-4000-8000-000000000001", staff="72000000-0000-4000-8000-000000000002", readonly="72000000-0000-4000-8000-000000000003", outsider="72000000-0000-4000-8000-000000000004";
async function actor<T>(user:string,sql:string,args:unknown[]=[]){
 await db.exec("set role authenticated");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
 try{return await db.query<T>(sql,args);}finally{await db.exec("reset role");}
}
async function command(value: InventoryCommand|unknown,user=owner,id:string=randomUUID(),pid=project,expected=user):Promise<InventoryReceipt>{
 return (await actor<{result:InventoryReceipt}>(user,"select public.portal_inventory_command_v1($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result",[pid,expected,id,JSON.stringify(value)])).rows[0].result;
}
async function read(user=owner,pid=project,expected=user):Promise<InventorySnapshot>{
 return (await actor<{result:InventorySnapshot}>(user,"select public.portal_inventory_read_v1($1::uuid,$2::uuid) result",[pid,expected])).rows[0].result;
}
async function resolve(kind:"item"|"recipient",value:string,user=owner,pid=project):Promise<InventoryResolve>{
 return (await actor<{result:InventoryResolve}>(user,"select public.portal_inventory_resolve_v1($1::uuid,$2::uuid,$3,$4::uuid) result",[pid,user,kind,value])).rows[0].result;
}
const item=(overrides:Partial<OpsItem>={}):OpsItem=>({name:"Synthetic stock",spec:"A4",unit:"개",kind:"consumable",location:"Synthetic shelf",minimumQuantity:2,active:true,notes:"",...overrides});
const learner=(overrides:Partial<OpsLearner>={}):OpsLearner=>({institutionNumber:"",name:"Synthetic learner",phone:"010-1234-5678",guardianName:"Synthetic guardian",guardianPhone:"010-9876-5432",status:"active",notes:"Private notes",...overrides});
async function baseSave(entity:string,id:string,data:unknown,expectedRevision=0){
 return actor(owner,"select public.portal_operations_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb)",[project,owner,randomUUID(),JSON.stringify({type:"save",entity,id,expectedRevision,data})]);
}
async function receive(quantity=5,options:{id?:string;itemId?:string;data?:OpsItem|null;revision?:number;price?:number|null;category?:string}={}){
 const itemId=options.itemId??randomUUID(),id=options.id??randomUUID();
 const result=await command({type:"receive",id,date:"2026-11-12",vendor:"Synthetic vendor",documentType:"manual",evidenceId:null,reference:"",notes:"",lines:[{itemId,expectedItemRevision:options.revision??0,item:options.data===undefined?item():options.data,category:options.category??"소모품",quantity,unitPrice:options.price===undefined?100:options.price}]});
 return {itemId,id,result};
}
async function recipient(){const id=randomUUID();await baseSave("learner",id,learner());const result=await command({type:"issueRecipientQr",learnerId:id,expectedRevision:0});return {id,token:result.qrToken!};}
async function dispatch(itemId:string,token:string,quantity=1,expectedItemRevision=1){
 const id=randomUUID();await command({type:"dispatch",id,date:"2026-11-12",itemId,expectedItemRevision,recipientToken:token,quantity,reason:"Synthetic dispatch"});return id;
}
async function stock(itemId:string){const r=await resolve("item",itemId);if(r.kind!=="item")throw Error("expected item");return r.stock;}
async function counts(){return (await db.query<{records:number;requests:number;audits:number}>("select (select count(*)::int from public.portal_operations_records) records,(select count(*)::int from public.portal_inventory_requests) requests,(select count(*)::int from public.portal_inventory_audit) audits")).rows[0];}

beforeAll(async()=>{
 db=new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create role ops_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to ops_fixture_migrator;
    alter schema public owner to ops_fixture_migrator;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false);
    alter table auth.users enable row level security;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    grant usage on schema auth to ops_fixture_migrator with grant option;
    alter table auth.users owner to ops_fixture_migrator;
    grant references on auth.users to ops_fixture_migrator;
    grant select(id,email,email_confirmed_at,deleted_at,banned_until,is_anonymous) on auth.users to ops_fixture_migrator with grant option;
    create schema storage authorization ops_fixture_migrator;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
    alter table storage.buckets owner to ops_fixture_migrator;
    alter table storage.objects owner to ops_fixture_migrator;
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select,insert,update,delete on storage.objects to authenticated;
    set createrole_self_grant=''; set role ops_fixture_migrator;
    create schema portal_private;
    grant usage on schema public,portal_private to authenticated;
    create table public.portal_projects(id uuid primary key,name text);
    create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
    alter table public.portal_memberships enable row level security;
    grant select on public.portal_memberships to authenticated;
    create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
    alter default privileges in schema public,portal_private grant execute on functions to service_role;
  `);
  for(const suffix of ["protected_foundation_library","foundation_member_enrollment","actual_document_library","operations_ledger","leave_service","leave_hourly_approvals","people_directory","people_api_timeout","account_access","people_lifecycle","account_auth_lookup","hr_leave_travel"]){
    const names=readdirSync("supabase/migrations").filter(n=>n.endsWith(`_${suffix}.sql`));expect(names).toHaveLength(1);await db.exec(readFileSync(`supabase/migrations/${names[0]}`,"utf8"));
  }
  await db.exec("reset role");
  await db.exec(`insert into auth.users(id,email,email_confirmed_at) values('${owner}','owner@fixture.invalid',now()),('${staff}','staff@fixture.invalid',now()),('${readonly}','read@fixture.invalid',now()),('${outsider}','outsider@fixture.invalid',now());
  insert into public.portal_projects values('${project}','Synthetic inventory'),('${other}','Synthetic other');
  insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${other}','${owner}','coordinator');
  insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${other}','${owner}',true,'${owner}');
  insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values
  ('${project}','${staff}','Synthetic staff','staff','active',null,jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}', '{"read":true,"write":true,"delete":false}'),'{learners,read}','true'),1,'${owner}'),
  ('${project}','${readonly}','Synthetic reader','staff','active',null,jsonb_set(portal_private.access_none(),'{inventory,read}','true'),1,'${owner}');`);
  await db.exec("set role ops_fixture_migrator");
  // Read the canonical operator history after upstream integration; the optional
  // path is solely for local comparison with independently applied migrations.
  for(const suffix of ["operator_appointments","operator_leave_actor_compatibility"]){
   const names=readdirSync("supabase/migrations").filter(n=>n.endsWith(`_${suffix}.sql`));
   if(names.length===1)await db.exec(readFileSync(`supabase/migrations/${names[0]}`,"utf8"));
   else if(process.env.INVENTORY_OPERATOR_MIGRATION_DIR){const name=readdirSync(process.env.INVENTORY_OPERATOR_MIGRATION_DIR).find(n=>n.endsWith(`_${suffix}.sql`));if(!name)throw Error(`Missing ${suffix}`);await db.exec(readFileSync(`${process.env.INVENTORY_OPERATOR_MIGRATION_DIR}/${name}`,"utf8"));}
  }
  await db.exec(readFileSync("supabase/migrations/20261112074037_smart_inventory.sql","utf8"));
  const freeze=readdirSync("supabase/migrations").filter(n=>n.endsWith("_smart_inventory_void_freeze.sql"));expect(freeze).toHaveLength(1);await db.exec(readFileSync(`supabase/migrations/${freeze[0]}`,"utf8"));
  await db.exec(readFileSync("supabase/migrations/20261112235811_inventory_field_operations.sql","utf8"));
  const catalogMigration = readdirSync("supabase/migrations").filter(name => name.endsWith("_inventory_catalog_quarterly.sql"));
  expect(catalogMigration).toHaveLength(1);
  await db.exec(readFileSync(`supabase/migrations/${catalogMigration[0]}`, "utf8"));
  await db.exec("reset role");
  // Simulate a pre-migration ledger, including two equal timestamps and a row
  // from a legacy import without an authenticated creation record.
  for (const historic of [...historicNumbering].reverse()) {
    await baseSave("item", historic.id, item({name:"합성 과거 물품 "+historic.id.slice(-1)}));
    if (historic===historicNumbering[4]) {
      await baseSave("item",historic.id,item({name:"합성 이력 일부 누락"}),1);
      await db.query("update public.portal_operations_audit set created_at=$3 where project_id=$1 and entity='item' and id=$2 and revision=2",[project,historic.id,historic.at]);
    }
    if (historic===historicNumbering[3] || historic===historicNumbering[4]) {
      await db.query("delete from public.portal_operations_audit where project_id=$1 and entity='item' and id=$2 and revision=1",[project,historic.id]);
      if (historic===historicNumbering[3]) await db.query("update public.portal_operations_records set updated_at=$3 where project_id=$1 and entity='item' and id=$2",[project,historic.id,historic.at]);
    } else {
      await db.query("update public.portal_operations_audit set created_at=$3 where project_id=$1 and entity='item' and id=$2 and revision=1",[project,historic.id,historic.at]);
    }
  }
  await db.exec("set role ops_fixture_migrator");
  const numberingMigration = readdirSync("supabase/migrations").filter(name => name.endsWith("_inventory_item_numbers_reorders.sql"));
  expect(numberingMigration).toHaveLength(1);
  await db.exec(readFileSync(`supabase/migrations/${numberingMigration[0]}`, "utf8"));
  for (const suffix of ["inventory_order_receipt_guard", "inventory_order_closures", "inventory_transaction_line_corrections", "inventory_category_group_moves", "inventory_stock_expiries", "inventory_audit_methods", "inventory_dispatch_review", "inventory_project_read_plans"]) {
    const paths = readdirSync("supabase/migrations").filter(name => name.endsWith("_" + suffix + ".sql"));
    expect(paths).toHaveLength(1);
    await db.exec(readFileSync(`supabase/migrations/${paths[0]}`, "utf8"));
  }
  await db.exec("reset role");
  legacyQuick.lines[0].item.name = "미확인 품목 · " + legacyQuick.lines[0].code;
  legacyReceipt = await field(legacyQuick, staff, legacyRequest);
  await db.exec("set role ops_fixture_migrator");
  await db.exec(readFileSync("supabase/migrations/20261124005639_inventory_quick_receive_names.sql","utf8"));
  await db.exec("reset role");
  prePurposeRegular = (await receive()).itemId;
  const previousRestock = quick(["PURPOSE-EXISTING"]);
  await field({...previousRestock, lines:[{...previousRestock.lines[0], itemId:prePurposeRegular, item:null, expectedItemRevision:1}]});
  await db.exec("set role ops_fixture_migrator");
  const purposeMigration = readdirSync("supabase/migrations").filter(name => name.endsWith("_inventory_item_purposes.sql"));
  expect(purposeMigration).toHaveLength(1);
  await db.exec(readFileSync("supabase/migrations/" + purposeMigration[0],"utf8"));
  const rosterMigration = readdirSync("supabase/migrations").filter(name => name.endsWith("_inventory_dispatch_roster.sql"));
  expect(rosterMigration).toHaveLength(1);
  await db.exec(readFileSync("supabase/migrations/" + rosterMigration[0], "utf8"));
  const renameMigration = readdirSync("supabase/migrations").filter(name => name.endsWith("_inventory_quick_item_rename.sql"));
  expect(renameMigration).toHaveLength(1);
  await db.exec(readFileSync("supabase/migrations/" + renameMigration[0], "utf8"));
  // This legacy fixture predates the two receiving projections. Their real migrations and
  // access checks run with the full account schema in inventory-receiving-permissions-db.
  await db.exec(`create function public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
    returns jsonb language sql volatile security invoker set search_path='' as $$
      select public.portal_inventory_field_read_v1($1,$2,$3,$4,$5,$6,$7,$8,$9);
    $$;`);
  await db.exec(readFileSync("supabase/migrations/20261214053922_inventory_dispatch_batch.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215040035_inventory_shared_shortage_alerts.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215040506_inventory_item_trash.sql", "utf8"));
  await db.exec("reset role");
  const legacyId = historicNumbering[0].id;
  const previous = await setShortageAlert({ type: "setShortageAlert", id: legacyId, excluded: true,
    expectedInventoryRevision: (await shortageProjection(owner)).revision }, owner);
  await db.query("update public.portal_inventory_catalog_audit set created_at=clock_timestamp()-interval '24 hours' where request_id=$1", [previous.requestId]);
  await setShortageAlert({type:"setShortageAlert", id:prePurposeRegular, excluded:true, expectedInventoryRevision:previous.revision}, owner);
  await db.exec(readFileSync("supabase/migrations/20261215083249_inventory_alert_trash.sql", "utf8"));
  await db.exec("reset role");
  const migrated = await alertTrashProjection();
  expect(migrated.shortageAlertExclusions).toEqual([legacyId]);
  expect(migrated.shortageAlertTrash).toEqual([{ itemId: legacyId, expiresAt: expect.any(String) }]);
  const remaining = Date.parse(migrated.shortageAlertTrash![0].expiresAt) - Date.now();
  expect(remaining).toBeGreaterThan(47 * 3600000);
  expect(remaining).toBeLessThanOrEqual(48 * 3600000 + 1000);
  await setShortageAlert({ type: "setShortageAlert", id: legacyId, excluded: false,
    expectedInventoryRevision: migrated.revision }, owner);
},90000);
afterAll(async()=>{await db?.close();});


async function field(value: unknown,user=owner,id:string=randomUUID(),pid=project,expected=user):Promise<any>{
 return (await actor<{result:any}>(user,"select public.portal_inventory_field_command_v1($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result",[pid,expected,id,JSON.stringify(value)])).rows[0].result;
}
async function fieldRead(user=owner,pid=project,expected=user):Promise<any>{
 return (await actor<{result:any}>(user,"select public.portal_inventory_field_read_v1($1::uuid,$2::uuid) result",[pid,expected])).rows[0].result;
}
async function codeResolve(code:string,user=owner,pid=project,expected=user):Promise<any>{
 return (await actor<{result:any}>(user,"select public.portal_inventory_code_resolve_v1($1::uuid,$2::uuid,$3) result",[pid,expected,code])).rows[0].result;
}
const labelCommand=(itemId:string,value:string|null=null,kind="qr",options:{id?:string;revision?:number;itemRevision?:number}={})=>({type:"saveLabel",id:options.id??randomUUID(),itemId,expectedRevision:options.revision??0,expectedItemRevision:options.itemRevision??1,kind,value});
const quick=(codes:string[],options:{itemIds?:string[];quantity?:number}={})=>({type:"quickReceive",id:randomUUID(),date:"2026-11-13",notes:"Synthetic quick intake",lines:codes.map((code,i)=>({itemId:options.itemIds?.[i]??randomUUID(),expectedItemRevision:0,item:item({name:`Synthetic ${i}`,spec:""}),category:"기타",quantity:options.quantity??1,unitPrice:null,code,kind:"barcode"}))});
const legacyQuick = quick(["QUICK-V62"]), legacyRequest = randomUUID();
let legacyReceipt: InventoryReceipt;
let prePurposeRegular: string;
async function expiryWrite(value: unknown, id: string=randomUUID(), user=owner, pid=project) {
  const result = await actor<{result: InventoryReceipt}>(user,
    "select public.portal_inventory_expiry_command_v1($1,$2,$3,$4) result", [pid,user,id,JSON.stringify(value)]);
  return result.rows[0].result;
}
async function fieldCounts(){return (await db.query<any>("select (select count(*)::int from public.portal_inventory_labels) labels,(select count(*)::int from public.portal_inventory_label_codes) codes,(select count(*)::int from public.portal_inventory_inspections) inspections,(select count(*)::int from public.portal_inventory_field_audit) audit")).rows[0];}

it("keeps field RPCs invoker-only with current authenticated project rights and private tables",async()=>{
 expect((await fieldRead(readonly)).permissions.write).toBe(false);
 await expect(fieldRead(outsider)).rejects.toMatchObject({code:"42501"});
 await expect(fieldRead(owner,project,staff)).rejects.toMatchObject({code:"42501"});
 await expect(codeResolve("SYNTHETIC",outsider)).rejects.toMatchObject({code:"42501"});
 for(const name of ["labels","label_codes","inspections","field_audit"]){await expect(actor(owner,`select * from public.portal_inventory_${name}`)).rejects.toMatchObject({code:"42501"});}
 for(const fn of ["portal_inventory_field_read_v1(uuid,uuid)","portal_inventory_field_command_v1(uuid,uuid,uuid,jsonb)","portal_inventory_code_resolve_v1(uuid,uuid,text)"]){
  const grant=(await db.query<any>("select not prosecdef invoker,proowner::regrole::text owner,has_function_privilege('anon',oid,'execute') anon,has_function_privilege('service_role',oid,'execute') service from pg_proc where oid=$1::regprocedure",["public."+fn])).rows[0];
  expect(grant).toEqual({invoker:true,owner:"portal_foundation_executor",anon:false,service:false});
 }
 await expect(actor(owner,"select portal_private.inventory_field_code('abc')")).rejects.toMatchObject({code:"42501"});
 const old=await read();expect(old).not.toHaveProperty("labels");expect(old).not.toHaveProperty("inspections");
});

it("records a server-clock presence check once without changing any stock or ledger rows",async()=>{
 const {itemId}=await receive(3),request=randomUUID(),cmd={type:"inspect",id:randomUUID(),itemId,expectedItemRevision:1};
 const ledger=(await read()).operations??await read();const before=(await fieldCounts()).inspections;
 const receipt=await field(cmd,staff,request);expect(receipt).toMatchObject({entity:"inspection",id:cmd.id,revision:1,requestId:request});
 expect(await field(cmd,staff,request)).toEqual(receipt);expect((await fieldCounts()).inspections).toBe(before+1);
 expect(await stock(itemId)).toBe(3);
 const row=(await fieldRead(staff)).inspections.find((r:any)=>r.itemId===itemId);expect(new Date(row.lastCheckedAt).getTime()).toBeGreaterThan(Date.now()-60_000);
 const after=(await read()).operations??await read();expect(after.items).toEqual(ledger.items);expect(after.purchases).toEqual(ledger.purchases);expect(after.movements).toEqual(ledger.movements);
 await expect(field({...cmd,expectedItemRevision:2},staff,request)).rejects.toMatchObject({code:"40001"});
 await expect(field({...cmd,id:randomUUID(),checkedAt:"1900-01-01"})).rejects.toMatchObject({code:"22023"});
 await expect(field({...cmd,id:randomUUID()},readonly)).rejects.toMatchObject({code:"42501"});
 await baseSave("item",itemId,item({active:false}),1);
 await expect(field({...cmd,id:randomUUID(),expectedItemRevision:2})).rejects.toMatchObject({code:"23514"});
});

it("preserves barcode leading zeroes and case while replacing labels permanently retires old codes",async()=>{
 const a=await receive(2),b=await receive(1),cmd=labelCommand(a.itemId,"000AbC-01","barcode");
 await field(cmd);let s=await fieldRead();let row=s.labels.find((r:any)=>r.id===cmd.id);expect(row.value).toBe("000AbC-01");
 expect(await codeResolve("000AbC-01")).toMatchObject({kind:"item",code:"000AbC-01",item:{id:a.itemId},stock:2});
 expect(await codeResolve("000abc-01")).toMatchObject({kind:"unregistered",code:"000abc-01"});
 await expect(field(labelCommand(b.itemId,"000AbC-01","barcode"))).rejects.toMatchObject({code:"40001"});
 await field({...cmd,expectedRevision:1,value:"NEW-ALIAS-01"});
 await expect(codeResolve("000AbC-01")).rejects.toMatchObject({code:"22023"});
 await expect(field(labelCommand(b.itemId,"000AbC-01","barcode"))).rejects.toMatchObject({code:"40001"});
 await expect(field({...cmd,expectedRevision:2})).rejects.toMatchObject({code:"40001"});
 await field({...cmd,expectedRevision:2,value:"NEW-ALIAS-01",kind:"qr"});
 row=(await fieldRead()).labels.find((r:any)=>r.id===cmd.id);expect(row).toMatchObject({revision:3,kind:"qr",value:"NEW-ALIAS-01"});
 expect(await codeResolve(`hwasun:inventory:v1:item:${project}:${a.itemId}`)).toMatchObject({kind:"item",item:{id:a.itemId}});
 expect(await codeResolve(`hwasun:item:${a.itemId}`)).toMatchObject({kind:"item",item:{id:a.itemId}});
});

it("generates opaque project QR and internal barcodes, rejects reserved reassignment and wrong-scope scans",async()=>{
 const a=await receive(),b=await receive();const q=labelCommand(a.itemId);await field(q);
 const qr=(await fieldRead()).labels.find((r:any)=>r.id===q.id);
 expect(qr.value).toMatch(new RegExp(`^hwasun:inventory:v1:label:${project}:[a-f0-9-]{36}$`));expect(qr.value).not.toContain("Synthetic");
 expect(await codeResolve(qr.value)).toMatchObject({kind:"item",item:{id:a.itemId},code:qr.value});
 await expect(codeResolve(qr.value,owner,other)).rejects.toMatchObject({code:"22023"});
 await expect(field(labelCommand(b.itemId,qr.value))).rejects.toMatchObject({code:"22023"});
 const bar=labelCommand(a.itemId,null,"barcode");await field(bar);
 const barcode=(await fieldRead()).labels.find((r:any)=>r.id===bar.id).value;expect(barcode).toMatch(/^HWI1-[a-f0-9]{32}$/);
 expect(await codeResolve(barcode)).toMatchObject({kind:"item",item:{id:a.itemId}});
 for(const invalid of [`hwasun:learner:v1:${randomUUID()}`,`hwasun:inventory:v1:recipient:${project}:${randomUUID()}`,`HWI1-${randomUUID().replaceAll("-","")}`,`hwasun:inventory:v1:item:${other}:${a.itemId}`])await expect(codeResolve(invalid)).rejects.toMatchObject({code:"22023"});
 expect(await codeResolve("0000000000001")).toMatchObject({kind:"unregistered",code:"0000000000001"});
});

it("revokes once with CAS and never reactivates or reassigns retired printed codes",async()=>{
 const a=await receive(),cmd=labelCommand(a.itemId,"RETIRED-FIELD","barcode");await field(cmd);
 const revoke={type:"revokeLabel",id:cmd.id,expectedRevision:1},request=randomUUID(),receipt=await field(revoke,owner,request);
 expect(await field(revoke,owner,request)).toEqual(receipt);expect((await fieldRead()).labels.find((r:any)=>r.id===cmd.id)).toMatchObject({active:false,revision:2});
 await expect(field(revoke)).rejects.toMatchObject({code:"40001"});await expect(codeResolve("RETIRED-FIELD")).rejects.toMatchObject({code:"22023"});
 await expect(field({...cmd,expectedRevision:2})).rejects.toMatchObject({code:"40001"});await expect(field(labelCommand(a.itemId,"RETIRED-FIELD","barcode"))).rejects.toMatchObject({code:"40001"});
});

it("atomically receives reviewed unknown codes with unknown prices and exact request replay",async()=>{
 const cmd=quick(["000QUICK-A","000QUICK-B"],{quantity:2}),request=randomUUID(),before=await fieldCounts();
 const receipt=await field(cmd,staff,request);expect(receipt).toMatchObject({entity:"purchase",id:cmd.id,revision:1});expect(await field(cmd,staff,request)).toEqual(receipt);
 const snapshot=await fieldRead(staff),purchase=snapshot.transactions.find((t:any)=>t.record.id===cmd.id);expect(purchase.priceKnown).toEqual([false,false]);
 for(const line of cmd.lines){expect(await stock(line.itemId)).toBe(2);expect(await codeResolve(line.code)).toMatchObject({kind:"item",item:{id:line.itemId}});}
 expect((await fieldCounts()).labels).toBe(before.labels+2);
 expect(snapshot.labels.filter((l:any)=>cmd.lines.some(x=>x.itemId===l.itemId))).toHaveLength(2);
 const cancel=await command({type:"cancel",entity:"purchase",id:cmd.id,expectedRevision:1,reason:"Synthetic intake correction"});expect(cancel.revision).toBe(2);
 expect(await stock(cmd.lines[0].itemId)).toBe(0);expect(await codeResolve(cmd.lines[0].code)).toMatchObject({kind:"item",stock:0});
});

it("keeps committed legacy receipts replayable and requires product names on new scanned items", async () => {
  expect(await field(legacyQuick, staff, legacyRequest)).toEqual(legacyReceipt);
  const before = await counts(), beforeLabels = await fieldCounts();
  const intake = quick(["QUICK-NAME-A", "QUICK-NAME-B"]);
  const code = intake.lines[1].code;
  for (const name of ["\u3000\t", code, "미확인 품명", "미확인 품목 · " + code]) {
    intake.lines[1].item.name = name;
    const dated = { ...intake, lines: intake.lines.map(line => ({ ...line, expiresOn: "2027-01-08" })) };
    await expect(field(intake)).rejects.toMatchObject({ code:"22023" });
    await expect(expiryWrite(dated)).rejects.toMatchObject({ code:"22023" });
  }
  expect(await counts()).toEqual(before);
  expect(await fieldCounts()).toEqual(beforeLabels);
  expect(await codeResolve(intake.lines[0].code)).toMatchObject({ kind:"unregistered" });

  intake.lines[1].item.name = "흰 우유 200mL";
  const datedLine = { ...intake.lines[1], expiresOn:"2027-01-08" };
  const reviewed = { ...intake, lines:[intake.lines[0], datedLine] };
  const request = randomUUID(), receipt = await expiryWrite(reviewed, request);
  expect(await expiryWrite(reviewed, request)).toEqual(receipt);
  await expect(expiryWrite({ ...reviewed, lines:[intake.lines[0], { ...datedLine, expiresOn:"2027-01-09" }] }, request)).rejects.toMatchObject({ code:"40001" });
  const restock = { ...datedLine, item:null, expectedItemRevision:1 };
  const { expiresOn: _date, ...undated } = restock;
  await field({ ...intake, id:randomUUID(), lines:[undated] });
  expect(await codeResolve(code)).toMatchObject({ item:{ data:{ name:datedLine.item.name } }, stock:2 });
  const { rows } = await actor<{result: InventorySnapshot}>(staff,
    "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true) result", [project,staff]);
  expect(rows[0].result.stockExpiries?.filter(row => row.itemId === datedLine.itemId)).toEqual([
    { itemId:datedLine.itemId, purchaseId:reviewed.id, lineIndex:1, expiresOn:datedLine.expiresOn },
  ]);
});

it("saves only reviewed name changes in a mixed quick receipt, guarding the scanned version and replaying once", async () => {
  const original = quick(["EDIT-EXISTING-ONE", "EDIT-EXISTING-TWO"]);
  const originalReceipt = await field(original);
  const newLine = quick(["EDIT-FRESH"]).lines[0];
  const [first, second] = original.lines.map(line => ({...line, item:null, expectedItemRevision:1}));
  const request = randomUUID();
  const changed = {...second, correctedName:"수정한 물품명", expiresOn:"2027-06-30", quantity:3};
  const receipt = {...original, id:randomUUID(), lines:[first, changed, newLine]};
  const before = await counts(), beforeLabels = await fieldCounts();
  for (const correctedName of ["", "　", second.code, "미확인 품명", "🙂".repeat(101), null]) {
    await expect(expiryWrite({...receipt, lines:[first, {...changed,correctedName}, newLine]})).rejects.toMatchObject({code:"22023"});
  }
  await expect(field({...receipt, lines:[{...newLine, correctedName:"잘못 지정한 이름"}]})).rejects.toMatchObject({code:"22023"});
  await expect(field({...receipt, lines:[{...first, code:"EDIT-UNBOUND", correctedName:"다른 물품"}]})).rejects.toMatchObject({code:"22023"});
  await expect(expiryWrite({...receipt, lines:[first, {...changed, expectedItemRevision:3}, newLine]})).rejects.toMatchObject({code:"40001"});
  expect(await counts()).toEqual(before);
  expect(await fieldCounts()).toEqual(beforeLabels);
  expect(await codeResolve(newLine.code)).toMatchObject({kind:"unregistered"});
  const committed = await expiryWrite(receipt,request);
  expect(await expiryWrite(receipt,request)).toEqual(committed);
  await expect(expiryWrite({...receipt, lines:[first,{...changed,correctedName:"다른 이름"},newLine]},request)).rejects.toMatchObject({code:"40001"});
  expect(await codeResolve(first.code)).toMatchObject({item:{id:first.itemId,revision:1,data:original.lines[0].item},stock:2});
  expect(await codeResolve(second.code)).toMatchObject({item:{id:second.itemId,revision:2,data:{...original.lines[1].item,name:changed.correctedName}},stock:4});
  expect(await codeResolve(newLine.code)).toMatchObject({item:{id:newLine.itemId,revision:1},stock:1});
  expect((await fieldCounts()).labels).toBe(beforeLabels.labels+1);
  const dates = await db.query<{expiry:string}>("select inventory_expiries->>'1' expiry from public.portal_operations_records where project_id=$1 and entity='purchase' and id=$2", [project, receipt.id]);
  expect(dates.rows).toEqual([{expiry:changed.expiresOn}]);
  const origin = await db.query<{quick_purchase_id:string}>("select quick_purchase_id from public.portal_inventory_item_purposes where project_id=$1 and item_id=$2", [project,second.itemId]);
  expect(origin.rows).toEqual([{quick_purchase_id:originalReceipt.id}]);
  await expect(field({...receipt,id:randomUUID(),lines:[{...second,correctedName:"이전 버전"}]})).rejects.toMatchObject({code:"40001"});
  expect(await codeResolve(second.code)).toMatchObject({item:{revision:2,data:{name:changed.correctedName}},stock:4});
});

it("rejects duplicate, retired, mismatched and stale quick-intake codes with no partial rows",async()=>{
 const before=await counts(),fieldBefore=await fieldCounts(),duplicate=quick(["SAME-QUICK","SAME-QUICK"]);
 await expect(field(duplicate)).rejects.toMatchObject({code:"22023"});expect(await counts()).toEqual(before);expect(await fieldCounts()).toEqual(fieldBefore);
 const a=await receive(),b=await receive();await field(labelCommand(a.itemId,"KNOWN-QUICK","barcode"));
 const mismatch=quick(["KNOWN-QUICK"],{itemIds:[b.itemId]});mismatch.lines[0].item=null as any;mismatch.lines[0].expectedItemRevision=1;
 await expect(field(mismatch)).rejects.toMatchObject({code:"40001"});
 const canonical=quick([`hwasun:inventory:v1:item:${project}:${a.itemId}`],{itemIds:[a.itemId]});canonical.lines[0].kind="qr";canonical.lines[0].item=null as any;canonical.lines[0].expectedItemRevision=1;
 const nullKindBefore=await counts();await expect(field({...canonical,lines:[{...canonical.lines[0],kind:null}]})).rejects.toMatchObject({code:"22023"});expect(await counts()).toEqual(nullKindBefore);
 const labelsBefore=(await fieldCounts()).labels;await field(canonical);expect(await stock(a.itemId)).toBe(6);expect((await fieldCounts()).labels).toBe(labelsBefore);
 const invalid=quick(["VALID-ATOMIC","INVALID\nCODE"]),recordsBefore=await counts();await expect(field(invalid)).rejects.toMatchObject({code:"22023"});expect(await counts()).toEqual(recordsBefore);expect(await codeResolve("VALID-ATOMIC")).toMatchObject({kind:"unregistered"});
});

it("revalidates current scope and write rights even when replaying a previously committed field request",async()=>{
 const {itemId}=await receive(),cmd={type:"inspect",id:randomUUID(),itemId,expectedItemRevision:1},request=randomUUID();await field(cmd,staff,request);
 await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,write}','false') where project_id=$1 and user_id=$2",[project,staff]);
 try{await expect(field(cmd,staff,request)).rejects.toMatchObject({code:"42501"});}
 finally{await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,write}','true') where project_id=$1 and user_id=$2",[project,staff]);}
 await expect(field(cmd,owner,request)).rejects.toMatchObject({code:"40001"});await expect(field(cmd,owner,randomUUID(),other)).rejects.toMatchObject({code:"40001"});
});


it("rejects boundary Unicode whitespace and overlong UTF-16 code strings before any label is stored",async()=>{
 const {itemId}=await receive(),before=await fieldCounts();
 for(const value of ["\u00a0","\ufeffABC","ABC\u1680","\u2000ABC","ABC\u2028","\u2029ABC","ABC\u202f","\u205fABC","ABC\u3000","🙂".repeat(257)]){
  await expect(field(labelCommand(itemId,value))).rejects.toMatchObject({code:"22023"});
 }
 expect(await fieldCounts()).toEqual(before);
 const accepted=labelCommand(itemId," A\u00a0B ");await field(accepted);
 expect((await fieldRead()).labels.find((l:any)=>l.id===accepted.id).value).toBe("A\u00a0B");
 const boundary=labelCommand(itemId,"🙂".repeat(256));await field(boundary);
 expect((await fieldRead()).labels.find((l:any)=>l.id===boundary.id).value.length).toBe(512);
});


it("matches the strict client parsers for SQL field snapshots, label receipts and raw-code echoes",async()=>{
 const scope={userId:staff,projectId:project};
 const raw=await fieldRead(staff);expect(parseInventoryFieldSnapshot(raw,scope)).toEqual(raw);
 const redacted=await fieldRead(readonly);expect(parseInventoryFieldSnapshot(redacted,{userId:readonly,projectId:project})).toEqual(redacted);
 const {itemId}=await receive(),cmd=labelCommand(itemId,"CLIENT-CONTRACT-CODE","barcode"),request=randomUUID();
 const receipt=await field(cmd,staff,request);expect(parseInventoryReceipt(receipt,scope,request,cmd as any)).toEqual(receipt);
 const found=await codeResolve("CLIENT-CONTRACT-CODE",staff);expect(parseInventoryCodeResolve(found,scope,"CLIENT-CONTRACT-CODE")).toEqual(found);
 const unknown=await codeResolve("UNREGISTERED-CLIENT-CONTRACT",staff);expect(parseInventoryCodeResolve(unknown,scope,"UNREGISTERED-CLIENT-CONTRACT")).toEqual(unknown);
});

type CatalogKind = "category" | "location";
type CatalogAudit = {
  id: string; itemId: string; year: number; quarter: number; actorId: string; at: string;
  bookQuantity: number; countedQuantity: number; previousLocation: string; location: string; reason: string;
};
type CatalogSnapshot = InventorySnapshot & {
  groups: { id: string; kind: CatalogKind; value: string; revision: number }[];
  quarterlyAudits: CatalogAudit[];
  itemRegistrations: {itemId:string; registeredAt:string|null}[];
  itemNumbers: {itemId:string; serial:number; productCode:string}[];
  reorderIntents: {itemId:string; status:string; note:string; actorId:string; at:string; revision:number}[];
};
async function catalog(user = owner, pid = project, expected = user) {
  const result = await actor<{result: CatalogSnapshot}>(user,
    "select public.portal_inventory_field_read_v1($1::uuid,$2::uuid,true) result", [pid, expected]);
  const snapshot=result.rows[0].result;
  expect(parseInventoryFieldSnapshot(snapshot,{userId:expected,projectId:pid})).toEqual(snapshot);
  return snapshot;
}
function catalogItem(snapshot: CatalogSnapshot, id: string) {
  const record = snapshot.operations.items.find(row => row.id === id);
  const metadata = snapshot.itemMetadata.find(row => row.itemId === id);
  if (!record || !metadata) throw new Error("Synthetic catalog item is missing");
  return { revision: record.revision, name: record.data.name, category: metadata.category, location: record.data.location };
}
async function currentAudit(itemId: string, countedQuantity: number, location: string, reason: string) {
  const period = (await db.query<{year:number; quarter:number}>(
    "select extract(year from now() at time zone 'Asia/Seoul')::int as year, extract(quarter from now() at time zone 'Asia/Seoul')::int as quarter")).rows[0];
  const snapshot = await catalog();
  return { type: "quarterAudit", id: randomUUID(), itemId, ...period, bookQuantity: await stock(itemId),
    countedQuantity, location, reason, expectedItemRevision: catalogItem(snapshot, itemId).revision, expectedInventoryRevision: snapshot.revision };
}

it("persists unused category and location groups with project-scoped, authorized, replayable commands", async () => {
  const before = await catalog();
  const legacy = await fieldRead();
  expect(legacy).not.toHaveProperty("groups");
  expect(legacy).not.toHaveProperty("quarterlyAudits");
  const emptyGroup = {type:"createGroup", id:randomUUID(), kind:"category", value:"빈 교육 > 준비물", expectedInventoryRevision:before.revision};
  await expect(field(emptyGroup, readonly)).rejects.toMatchObject({code:"42501"});
  await expect(field(emptyGroup, outsider)).rejects.toMatchObject({code:"42501"});
  await expect(field(emptyGroup, staff, randomUUID(), other)).rejects.toMatchObject({code:"42501"});
  await expect(catalog(staff, other)).rejects.toMatchObject({code:"42501"});
  await expect(catalog(owner, project, staff)).rejects.toMatchObject({code:"42501"});
  const request = randomUUID();
  const receipt = await field(emptyGroup, staff, request);
  expect(receipt).toMatchObject({id:emptyGroup.id, requestId:request, entity:"group", revision:1});
  expect(await field(emptyGroup, staff, request)).toEqual(receipt);
  const next = await catalog(readonly);
  expect(next.groups.filter(row => row.value===emptyGroup.value)).toHaveLength(1);
  expect(next.operations.items).toEqual(before.operations.items);
  await expect(field({...emptyGroup, value:"다른 > 분류"}, staff, request)).rejects.toMatchObject({code:"40001"});
  await expect(field({...emptyGroup, id:randomUUID(), value:"다른 > 분류"}, staff)).rejects.toMatchObject({code:"40001"});
  const location = {type:"createGroup", id:randomUUID(), kind:"location", value:"사용 전 합성 보관함", expectedInventoryRevision:next.revision};
  await field(location, staff);
  expect((await catalog()).groups).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:"location", value:location.value}), expect.objectContaining({kind:"category", value:emptyGroup.value})]));
  expect((await catalog(owner, other)).groups).toEqual([]);
});

it("renames a full category subtree including filtered-out items and empty descendants but keeps other parents intact", async () => {
  const prefix = "합성 운영 > 사무";
  const destination = "합성 운영 > 행정";
  const first = await receive(2, {category:prefix+" > 복사용지", data:item({name:"화면 검색 업무"})});
  const second = await receive(3, {category:prefix+" > 파일", data:item({name:"검색 밖의 자료"})});
  const otherParent = await receive(4, {category:"합성 교육 > 사무 > 파일"});
  const similar = await receive(1, {category:"합성 운영 > 사무실 > 비품"});
  await field({type:"createGroup", id:randomUUID(), kind:"category", value:prefix+" > 비어있는 목", expectedInventoryRevision:(await catalog()).revision});
  const before=await catalog();
  const rename={type:"renameGroup", id:randomUUID(), kind:"category", level:"hang", value:prefix, newValue:destination, expectedInventoryRevision:before.revision};
  await field(rename, staff);
  const after=await catalog();
  expect(catalogItem(after, first.itemId)).toMatchObject({category:destination+" > 복사용지", revision:2});
  expect(catalogItem(after, second.itemId)).toMatchObject({category:destination+" > 파일", revision:2});
  expect(catalogItem(after, otherParent.itemId)).toEqual(catalogItem(before, otherParent.itemId));
  expect(catalogItem(after, similar.itemId)).toEqual(catalogItem(before, similar.itemId));
  expect(after.groups.some(row=>row.kind==="category" && row.value===destination+" > 비어있는 목")).toBe(true);
  expect(after.groups.some(row=>row.kind==="category" && row.value.startsWith(prefix+" >"))).toBe(false);
  expect(await stock(first.itemId)).toBe(2);
  expect(await stock(second.itemId)).toBe(3);
});

it("renames an unspecified category or storage location while preserving named peers and the legacy leaf", async () => {
  const target = await receive(2, {category:"합성 단일 분류", data:item({location:""})});
  const named = await receive(1, {category:"기존 관 > 항 > 목", data:item({location:"기존 합성함"})});
  const before=await catalog();
  await field({type:"renameGroup", id:randomUUID(), kind:"category", value:"", newValue:"합성 새 관 >", level:"gwan", expectedInventoryRevision:before.revision},staff);
  const renamed = await catalog();
  expect(catalogItem(renamed,target.itemId).category).toBe("합성 새 관 >  > 합성 단일 분류");
  await field({type:"renameGroup", id:randomUUID(), kind:"location", value:"", newValue:"배정된 합성함", level:null, expectedInventoryRevision:renamed.revision},staff);
  const after = await catalog();
  expect(catalogItem(after,target.itemId).location).toBe("배정된 합성함");
  expect(catalogItem(after,named.itemId)).toEqual(catalogItem(before,named.itemId));
});

it("rolls back a partially stale batch, confines the move to its listed item IDs, and accepts only one replay", async () => {
  const first=await receive(1), second=await receive(2), untouched=await receive(3);
  const before=await catalog();
  const move={type:"moveItems", id:randomUUID(), kind:"location", value:"합성 이동함", expectedInventoryRevision:before.revision,
    items:[first,second].map(({itemId})=>({itemId,expectedItemRevision:catalogItem(before,itemId).revision}))};
  await expect(field({...move,items:[move.items[0],{...move.items[1],expectedItemRevision:99}]},staff)).rejects.toMatchObject({code:"40001"});
  await expect(field(move,readonly)).rejects.toMatchObject({code:"42501"});
  const rejected=await catalog();
  expect(rejected.revision).toBe(before.revision);
  expect(rejected.operations.items).toEqual(before.operations.items);
  const request=randomUUID(), receipt=await field(move,staff,request);
  expect(receipt).toMatchObject({entity:"bulkMove",id:move.id,requestId:request});
  expect(await field(move,staff,request)).toEqual(receipt);
  const after=await catalog();
  for(const {itemId} of [first,second]) expect(catalogItem(after,itemId)).toMatchObject({revision:2,location:move.value});
  expect(catalogItem(after,untouched.itemId)).toEqual(catalogItem(before,untouched.itemId));
  expect(await stock(second.itemId)).toBe(2);
  const otherCatalog=await catalog(owner,other);
  const otherAttempt = {...move,id:randomUUID(),expectedInventoryRevision:otherCatalog.revision,
    items:[{itemId:first.itemId,expectedItemRevision:catalogItem(after,first.itemId).revision}]};
  await expect(field(otherAttempt,owner,randomUUID(),other)).rejects.toThrow();
  expect(await catalog(owner,other)).toEqual(otherCatalog);
  expect(catalogItem(await catalog(),first.itemId)).toEqual(catalogItem(after,first.itemId));
  const categoryMove = {...move,id:randomUUID(),kind:"category",value:"합성 이동 > 사무 > 상자",expectedInventoryRevision:after.revision,
    items:[first,second].map(({itemId})=>({itemId,expectedItemRevision:catalogItem(after,itemId).revision}))};
  await field(categoryMove,staff);
  const final=await catalog();
  for(const {itemId} of [first,second]) expect(catalogItem(final,itemId)).toMatchObject({location:move.value,category:categoryMove.value});
  expect(final.groups).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:"location",value:move.value}),expect.objectContaining({kind:"location",value:catalogItem(before,first.itemId).location}),
    expect.objectContaining({kind:"category",value:categoryMove.value})]));
  expect(catalogItem(final,untouched.itemId)).toEqual(catalogItem(before,untouched.itemId));
});

it("records the server inspector, reconciles to zero then upward, and keeps every quarterly recount without duplicate movements", async () => {
  const current=await receive(5,{data:item({location:"기존 합성 선반"})});
  const scan = { auditScope:"quarter", method:"scan", presenceOnly:false, code:"hwasun:inventory:v1:item:" + project + ":" + current.itemId };
  const initial={...await currentAudit(current.itemId,0,"합성 선반 A","합성 부족 확인"),...scan};
  await expect(field({...initial,year:initial.year-1},staff)).rejects.toMatchObject({code:"22023"});
  await expect(field({...initial,reason:""},staff)).rejects.toMatchObject({code:"22023"});
  await expect(field({...initial,actorId:owner},staff)).rejects.toMatchObject({code:"22023"});
  await expect(field({...initial,bookQuantity:initial.bookQuantity+1},staff)).rejects.toMatchObject({code:"40001"});
  await expect(field({...initial,expectedItemRevision:initial.expectedItemRevision+1},staff)).rejects.toMatchObject({code:"40001"});
  await expect(field(initial,readonly)).rejects.toMatchObject({code:"42501"});
  await expect(field(initial,staff,randomUUID(),other)).rejects.toMatchObject({code:"42501"});
  const request=randomUUID(), receipt=await field(initial,staff,request);
  expect(receipt).toMatchObject({entity:"quarterlyAudit",id:initial.id,requestId:request});
  const changed=await catalog();
  expect(await stock(current.itemId)).toBe(0);
  expect(catalogItem(changed,current.itemId).location).toBe(initial.location);
  const zero=changed.quarterlyAudits.find(row=>row.id===initial.id)!;
  expect(zero).toMatchObject({itemId:current.itemId,year:initial.year,quarter:initial.quarter,bookQuantity:5,countedQuantity:0,
    previousLocation:"기존 합성 선반",location:initial.location,reason:initial.reason,actorId:staff});
  expect(Number.isFinite(Date.parse(zero.at))).toBe(true);
  expect(await field(initial,staff,request)).toEqual(receipt);
  expect(await catalog()).toEqual(changed);
  const add={...await currentAudit(current.itemId,3,"합성 선반 B","합성 재확인으로 증가"),...scan};
  await field(add,staff);
  expect(await stock(current.itemId)).toBe(3);
  const matched=await currentAudit(current.itemId,3,"합성 선반 C","합성 위치만 변경");
  const beforeMatch=await catalog();
  await field(matched,owner);
  const final=await catalog();
  expect(await stock(current.itemId)).toBe(3);
  expect(final.operations.movements).toEqual(beforeMatch.operations.movements);
  expect(final.groups).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:"location",value:add.location}),expect.objectContaining({kind:"location",value:matched.location})]));
  expect(catalogItem(final,current.itemId).location).toBe(matched.location);
  const records=final.quarterlyAudits.filter(row=>row.itemId===current.itemId);
  expect(records).toHaveLength(3);
  expect(records).toEqual(expect.arrayContaining([zero,expect.objectContaining({id:add.id,bookQuantity:0,countedQuantity:3,previousLocation:initial.location}),
    expect.objectContaining({id:matched.id,bookQuantity:3,countedQuantity:3,actorId:owner,previousLocation:add.location})]));
  expect((await catalog(owner,other)).quarterlyAudits).toEqual([]);
});

it("backfills permanent product numbers by original registration and Seoul calendar year, with stable ID tie breaks", async () => {
  const snapshot=await catalog();
  const ordered=historicNumbering.map((historic,index)=>{
    const registered=snapshot.itemRegistrations.find(row=>row.itemId===historic.id);
    if(index>=3) expect(registered?.registeredAt).toBeNull();
    else expect(Date.parse(registered!.registeredAt!)).toBe(Date.parse(historic.at));
    const number=snapshot.itemNumbers.find(row=>row.itemId===historic.id);
    expect(number).toMatchObject({itemId:historic.id,productCode:historic.code,serial:index+1});
    return number!;
  });
  await baseSave("item",ordered[0].itemId,item({name:"합성 이름 정정"}),catalogItem(snapshot,ordered[0].itemId).revision);
  const changed=await catalog();
  for(const number of ordered) expect(changed.itemNumbers.find(row=>row.itemId===number.itemId)).toEqual(number);
  expect(changed.itemRegistrations.find(row=>row.itemId===ordered[0].itemId)).toEqual(snapshot.itemRegistrations.find(row=>row.itemId===ordered[0].itemId));
  const codes=(await db.query<{code:string}>(
    "select portal_private.inventory_product_code('2027-02-01'::date,n) code from unnest(array[1,9999,10000,19998,19999]::bigint[]) n")).rows;
  expect(codes.map(row=>row.code)).toEqual(["27020001","27029999","27020001a","27029999a","27020001b"]);
  await expect(actor(staff,"select * from public.portal_inventory_item_numbers")).rejects.toMatchObject({code:"42501"});
  expect((await catalog(owner,other)).itemNumbers).toEqual([]);
});

it("shares a write-authorized reorder decision by item revision, preserves stock, and replays one request exactly once", async () => {
  const {itemId}=await receive(4);
  const start=await catalog();
  const intent={type:"saveReorderIntent",id:itemId,expectedRevision:0,status:"planned",note:"합성 다음 달 주문"};
  await expect(field(intent,readonly)).rejects.toMatchObject({code:"42501"});
  await expect(field(intent,staff,randomUUID(),other)).rejects.toMatchObject({code:"42501"});
  await expect(field({...intent,actorId:owner},staff)).rejects.toMatchObject({code:"22023"});
  const request=randomUUID(), receipt=await field(intent,staff,request);
  expect(receipt).toMatchObject({entity:"reorderIntent",id:itemId,revision:1,requestId:request});
  const first=await catalog(readonly);
  expect(first.reorderIntents.find(row=>row.itemId===itemId)).toMatchObject({status:"planned",note:intent.note,actorId:staff,revision:1});
  expect(await field(intent,staff,request)).toEqual(receipt);
  expect((await catalog(readonly)).reorderIntents).toEqual(first.reorderIntents);
  await expect(field({...intent,status:"hold"},staff,request)).rejects.toMatchObject({code:"40001"});
  await expect(field({...intent,status:"hold"},staff)).rejects.toMatchObject({code:"40001"});
  await field({...intent,status:"hold",expectedRevision:1,note:"합성 보류"},owner);
  await field({...intent,status:"ordered",expectedRevision:2,note:"합성 주문 확인"},staff);
  const final=await catalog();
  expect(final.reorderIntents.filter(row=>row.itemId===itemId)).toHaveLength(1);
  expect(final.reorderIntents.find(row=>row.itemId===itemId)).toMatchObject({status:"ordered",note:"합성 주문 확인",actorId:staff,revision:3});
  expect(await stock(itemId)).toBe(4);
  expect(final.operations.movements).toEqual(start.operations.movements);
  expect(final.itemNumbers.find(row=>row.itemId===itemId)).toEqual(start.itemNumbers.find(row=>row.itemId===itemId));
  expect((await catalog(owner,other)).reorderIntents).toEqual([]);
});

it("atomically archives unreceived terms and preserves the closed order across its successor", async () => {
  const orderId = randomUUID(), itemId = randomUUID(), anotherItem = randomUUID();
  await baseSave("item", itemId, item({ name: "합성 포장물" }));
  await baseSave("item", anotherItem, item({ name: "합성 용기" }));
  const terms = { id: orderId, itemId, vendor: "합성 거래처", orderedOn: "2026-11-20", dueOn: "", quantity: 3, memo: "합성 발주" };
  const encode = (data: typeof terms) => "HEDU-PO/1 " + JSON.stringify(data);
  const save = (expectedRevision: number, note: string, status = "ordered", id = itemId) =>
    ({ type: "saveReorderIntent", id, expectedRevision, note, status });
  const archive = (receivedQuantity: number) => "HEDU-POX1 " + JSON.stringify({ id: orderId, reason: "공급 중단", receivedQuantity });
  const closures = async (user = owner, pid = project) => (await actor<{result: InventorySnapshot}>(user,
    "select public.portal_inventory_field_read_v1($1::uuid,$2::uuid,true,true) result", [pid,user])).rows[0].result;
  await field(save(0, encode(terms)));
  await expect(field(save(0,encode({ ...terms, itemId: anotherItem }),"ordered",anotherItem))).rejects.toThrow();
  const successor = encode({ ...terms, id: randomUUID() });
  await expect(field(save(1,successor))).rejects.toThrow();
  await expect(field(save(1,"다른 업무 메모","hold"))).rejects.toThrow();
  await expect(field(save(1,archive(1),"hold"))).rejects.toThrow();
  await expect(field(save(1,archive(0),"hold"),readonly)).rejects.toThrow();
  expect((await closures()).closedOrders).toEqual([]);
  const request = randomUUID(), close = save(1,archive(0),"hold");
  const receipt = await field(close,staff,request);
  expect(await field(close,staff,request)).toEqual(receipt);
  await expect(field(close)).rejects.toThrow();
  await expect(field(save(2,encode(terms)))).rejects.toThrow();
  await field(save(2,successor));
  const result = await closures(readonly);
  const parsed = parseInventoryFieldSnapshot(result,{userId:readonly,projectId:project});
  const closed = parsed.closedOrders!.find(row => row.orderId===orderId)!;
  expect(closed).toMatchObject({itemId,orderNote:encode(terms),reason:"공급 중단",actorId:staff,receivedQuantity:0});
  expect(Number.isFinite(Date.parse(closed.closedAt))).toBe(true);
  expect(result.reorderIntents?.find(row=>row.itemId===itemId)?.note).toBe(successor);
  expect(await catalog()).not.toHaveProperty("closedOrders");
  expect((await closures(owner,other)).closedOrders).toEqual([]);
  await expect(closures(outsider)).rejects.toThrow();
  await expect(actor(owner,"select order_id from public.portal_inventory_closed_orders")).rejects.toThrow();
  for(const bad of [{...closed, itemId:anotherItem}, {...closed, receivedQuantity:3},{...closed,orderId:"wrong"}]) {
    expect(() => parseInventoryFieldSnapshot({...result,closedOrders:[bad]},{userId:readonly,projectId:project})).toThrow();
  }
});

it("moves category subtrees, including empty groups, atomically within the authorized project", async () => {
  const from = "원본 관 > 서류", to = "목적 관 > 서류";
  const first = await receive(3, { category: from + " > 종이" });
  const sister = await receive(5, { category: "원본 관 > 서류철 > 보관" });
  async function group(value: string, pid = project) {
    const cmd = { type: "createGroup", id: randomUUID(), kind: "category", value, expectedInventoryRevision: (await catalog(owner, pid)).revision };
    await field(cmd, owner, randomUUID(), pid);
    return cmd.id;
  }
  const empty = await group(from + " > 빈 목");
  await group("목적 관 >");
  await group(from + " > 다른 테넌트", other);
  const old = await catalog();
  const cmd = { type: "moveCategoryGroup", id: randomUUID(), level: "hang", value: from, newValue: to, expectedInventoryRevision: old.revision };
  const request = randomUUID();
  expect(parseInventoryCommand(cmd)).toEqual(cmd);
  for (const patch of [{ level: "gwan" }, { newValue: from }, { newValue: to + " > 목" }, { newValue: "목적 관 > 변경" },
    { newValue: "목적 관›서류" }, { value: " > 서류 > 셋 > 넷" }]) {
    expect(() => parseInventoryCommand({ ...cmd, ...patch })).toThrow();
    await expect(field({ ...cmd, ...patch })).rejects.toMatchObject({ code: "22023" });
  }
  await expect(field(cmd, readonly)).rejects.toMatchObject({ code: "42501" });
  await expect(field(cmd, outsider)).rejects.toMatchObject({ code: "42501" });
  await expect(field(cmd, staff, request, project, owner)).rejects.toMatchObject({ code: "42501" });
  await expect(field({ ...cmd, newValue: "사라진 관 > 서류" })).rejects.toMatchObject({ code: "22023" });
  expect((await catalog()).revision).toBe(old.revision);
  const result = await field(cmd, staff, request);
  expect(parseInventoryReceipt(result, { projectId: project, userId: staff }, request, parseInventoryCommand(cmd))).toEqual(result);
  const moved = await catalog();
  expect(moved.groups).toContainEqual(expect.objectContaining({ id: empty, value: to + " > 빈 목", revision: 2 }));
  expect(moved.groups.some(row => row.value === to)).toBe(true);
  expect(moved.groups.some(row => row.value.startsWith(from + " >"))).toBe(false);
  expect(catalogItem(moved, first.itemId).category).toBe(to + " > 종이");
  expect(catalogItem(moved, sister.itemId)).toEqual(catalogItem(old, sister.itemId));
  expect(await stock(first.itemId)).toBe(3);
  expect((await catalog(owner, other)).groups.some(row => row.value === from + " > 다른 테넌트")).toBe(true);
  expect(await field(cmd, staff, request)).toEqual(result);
  await expect(field({ ...cmd, id: randomUUID() }, staff, request)).rejects.toMatchObject({ code: "40001" });
  await expect(field(cmd, owner, request, other)).rejects.toMatchObject({ code: "40001" });
  await expect(field({ ...cmd, id: randomUUID() }, staff)).rejects.toMatchObject({ code: "40001" });
  expect((await catalog()).revision).toBe(moved.revision);
  const otherLeaf = "원본 관 > 서류철 > 빈 목";
  await group(otherLeaf);
  const leafMove = { ...cmd, id: randomUUID(), level: "mok", value: to + " > 빈 목", newValue: otherLeaf, expectedInventoryRevision: (await catalog()).revision };
  await expect(field(leafMove)).rejects.toMatchObject({ code: "40001" });
  const emptyDestination = await group("독립 관 > 비어있는 항");
  await field({ ...leafMove, newValue: "독립 관 > 비어있는 항 > 빈 목", expectedInventoryRevision: (await catalog()).revision });
  const end = await catalog();
  expect(end.groups).toContainEqual(expect.objectContaining({ id: empty, value: "독립 관 > 비어있는 항 > 빈 목", revision: 3 }));
  expect(end.groups).toContainEqual(expect.objectContaining({ id: emptyDestination, value: "독립 관 > 비어있는 항" }));
}, 60000);

it("rolls back the entire group move on an overlong descendant and only advertises it to new readers", async () => {
  const existing = await receive(1, { category: "한 > 새 항 > 짧음" });
  const longParent = "새".repeat(57), longLeaf = "목".repeat(30);
  const empty = { type: "createGroup", id: randomUUID(), kind: "category", value: "한 > 새 항 > " + longLeaf, expectedInventoryRevision: (await catalog()).revision };
  await field(empty);
  await field({ ...empty, id: randomUUID(), value: longParent + " >", expectedInventoryRevision: (await catalog()).revision });
  const before = await catalog();
  const cmd = { type: "moveCategoryGroup", id: randomUUID(), level: "hang", value: "한 > 새 항", newValue: longParent + " > 새 항", expectedInventoryRevision: before.revision };
  await expect(field(cmd)).rejects.toMatchObject({ code: "22023" });
  expect(await catalog()).toEqual(before);
  expect(catalogItem(before, existing.itemId).category).toBe("한 > 새 항 > 짧음");
  expect(before).not.toHaveProperty("canMoveCategoryGroup");
  expect(before).not.toHaveProperty("lineCorrections");
  const select = "select public.portal_inventory_field_read_v1($1::uuid,$2::uuid,true,true,true) result";
  const advertised = (await actor<{result: InventorySnapshot}>(owner, select, [project, owner])).rows[0].result;
  expect(parseInventoryFieldSnapshot(advertised, { projectId: project, userId: owner })).toMatchObject({canMoveCategoryGroup:true,lineCorrections:true});
  await expect(actor(outsider, select, [project, outsider])).rejects.toMatchObject({ code: "42501" });
  for (const signature of ["public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean)",
      "portal_private.inventory_move_category_group(uuid,uuid,uuid,jsonb)", "portal_private.inventory_reparent_path(text,text[],integer)"]) {
    const role = await db.query<{ anon: boolean; service: boolean; authenticated: boolean }>(
      "select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('service_role',$1,'execute') service,has_function_privilege('authenticated',$1,'execute') authenticated",
      [signature]);
    expect(role.rows[0]).toEqual({ anon: false, service: false, authenticated: !signature.includes("reparent_path") });
  }
}, 60000);

it("keeps optional dates on separate receipt rows, protects edits and clears dates when a receipt item is replaced", async () => {
  async function expiryRead(user=owner, pid=project) {
    const result = await actor<{result: InventorySnapshot}>(user,
      "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true) result", [pid,user]);
    return result.rows[0].result;
  }
  const legacy = await receive(2);
  const purchase = randomUUID(), request = randomUUID();
  const line = {itemId:legacy.itemId,expectedItemRevision:1,item:null,category:"소모품",quantity:4,unitPrice:800,expiresOn:"2027-02-28"};
  const intake = {type:"receive",id:purchase,date:"2026-11-23",vendor:"",documentType:"manual",evidenceId:null,reference:"",notes:"",lines:[line]};
  const receipt = await expiryWrite(intake, request);
  expect(receipt.id).toBe(purchase);
  expect(await expiryWrite(intake,request)).toEqual(receipt);
  expect(await stock(legacy.itemId)).toBe(6);
  await expect(expiryWrite({...intake,lines:[{...line,expiresOn:"2027-03-01"}]},request)).rejects.toMatchObject({code:"40001"});
  await expect(expiryWrite({...intake,id:randomUUID(),lines:[{...line,expiresOn:"2027-02-29"}]})).rejects.toMatchObject({code:"22023"});
  expect(await stock(legacy.itemId)).toBe(6);
  const before = await expiryRead();
  const expected = {itemId:legacy.itemId,purchaseId:purchase,lineIndex:0,expiresOn:line.expiresOn};
  expect(parseInventoryFieldSnapshot(before, {projectId:project,userId:owner}).stockExpiries).toContainEqual(expected);
  expect((await read()).stockExpiries).toBeUndefined();
  const edit = {type:"saveStockExpiry",id:legacy.itemId,purchaseId:legacy.id,lineIndex:0,expiresOn:"2026-12-05",expectedInventoryRevision:before.revision};
  const editRequest = randomUUID();
  await expect(expiryWrite(edit,randomUUID(),readonly)).rejects.toMatchObject({code:"42501"});
  await expect(expiryRead(outsider)).rejects.toMatchObject({code:"42501"});
  await expect(expiryWrite({...edit,purchaseId:randomUUID()})).rejects.toMatchObject({code:"40001"});
  const saved = await expiryWrite(edit,editRequest);
  expect(saved.revision).toBe(before.revision+1);
  expect(await expiryWrite(edit,editRequest)).toEqual(saved);
  await expect(expiryWrite(edit)).rejects.toMatchObject({code:"40001"});
  expect((await expiryRead()).stockExpiries).toEqual(expect.arrayContaining([
    expected,{...expected,purchaseId:legacy.id,expiresOn:edit.expiresOn}]));
  await expiryWrite({...edit,expiresOn:null,expectedInventoryRevision:saved.revision});
  const after = await expiryRead();
  expect(after.stockExpiries).toContainEqual(expected);
  expect(after.stockExpiries?.some(row=>row.purchaseId===legacy.id)).toBe(false);
  await expiryWrite({...edit,purchaseId:null,lineIndex:null,expectedInventoryRevision:after.revision});
  expect((await expiryRead()).stockExpiries).toContainEqual({...expected,purchaseId:null,lineIndex:null,expiresOn:edit.expiresOn});

  const substitute = await receive(1);
  const correction = {type:"correctTransactionLine",entity:"purchase",id:purchase,expectedRevision:1,
    lineIndex:0,itemId:substitute.itemId,quantity:4,unitPrice:800,reason:"품목 확인"};
  await command(correction);
  await command({...correction,expectedRevision:2,itemId:legacy.itemId});
  expect((await expiryRead()).stockExpiries?.some(row=>row.purchaseId===purchase)).toBe(false);

  const quick = {type:"quickReceive",id:randomUUID(),date:intake.date,notes:"",lines:[{...line,kind:"barcode",code:"EXPIRY-QUICK-1"}]};
  const quickReceipt = await expiryWrite(quick);
  expect((await expiryRead()).stockExpiries).toContainEqual({...expected,purchaseId:quickReceipt.id});
  await command({type:"cancel",entity:"purchase",id:quickReceipt.id,expectedRevision:1,reason:"영수증 취소"});
  expect((await expiryRead()).stockExpiries?.some(row=>row.purchaseId===quick.id)).toBe(false);
});

it("binds scan presence to an active project label; keeps annual, interim and manual confirmations distinct", async () => {
  const {itemId} = await receive(4, {data:item({location:"합성 선반 A"})});
  const label = randomUUID(), code = "FIELD-" + label;
  await field({type:"saveLabel",id:label,itemId,expectedRevision:0,expectedItemRevision:1,kind:"barcode",value:code});
  const readAudits = async (user: string) => {
    const {rows} = await actor<{result: InventorySnapshot}>(user,
      "select public.portal_inventory_field_read_v1($1::uuid,$2::uuid,true,true,true,true,true) result", [project,user]);
    return parseInventoryFieldSnapshot(rows[0].result,{projectId:project,userId:user});
  };
  expect((await readAudits(staff)).auditPolicy).toEqual({manualApproval:false});
  expect((await readAudits(owner)).auditPolicy).toEqual({manualApproval:true});
  const base = await currentAudit(itemId,4,"합성 선반 B","실제 선반 변경");
  const scan = {...base,auditScope:"annual",method:"scan",code,presenceOnly:true};
  const manual = {...base,auditScope:"annual",method:"manual",presenceOnly:false};
  await expect(field(manual,staff)).rejects.toMatchObject({code:"42501"});
  await expect(field(base,staff)).rejects.toMatchObject({code:"42501"});
  await expect(field(scan,readonly)).rejects.toMatchObject({code:"42501"});
  await expect(field({...scan,code:"unknown"},staff)).rejects.toMatchObject({code:"22023"});
  const second = await receive(1);
  await expect(field({...scan,code:"hwasun:inventory:v1:item:"+project+":"+second.itemId},staff)).rejects.toMatchObject({code:"22023"});
  await expect(field({...scan,countedQuantity:5},staff)).rejects.toMatchObject({code:"22023"});
  await expect(field({...scan,auditScope:"unregistered cycle"},staff)).rejects.toMatchObject({code:"22023"});
  await expect(actor(staff, "select portal_private.inventory_catalog_apply($1,$2,$3,$4)", [project,staff,randomUUID(),base])).rejects.toMatchObject({code:"42501"});
  const freshScan = {...scan,expectedInventoryRevision:(await catalog()).revision}, requestId=randomUUID();
  const receipt = await field(freshScan,staff,requestId);
  const first = await readAudits(staff);
  expect(await stock(itemId)).toBe(4);
  expect(first.operations.items.find(r=>r.id===itemId)?.data.location).toBe("합성 선반 B");
  expect(first.quarterlyAudits?.find(r=>r.id===base.id)).toMatchObject({method:"scan",presenceOnly:true,auditScope:"annual",actorId:staff,previousLocation:"합성 선반 A",location:"합성 선반 B"});
  expect(await field(freshScan,staff,requestId)).toEqual(receipt);
  expect((await readAudits(staff)).revision).toBe(first.revision);
  await expect(field({...freshScan,auditScope:"spot"},staff,requestId)).rejects.toMatchObject({code:"40001"});
  await field({type:"revokeLabel",id:label,expectedRevision:1});
  const afterRetirement = await currentAudit(itemId,4,"합성 선반 B","");
  await expect(field({...afterRetirement,method:"scan",code,presenceOnly:true,auditScope:"semester"},staff)).rejects.toMatchObject({code:"22023"});
  for (const auditScope of ["quarter","semester","spot","spot","annual"]) {
    await field({...await currentAudit(itemId,4,"합성 선반 B",""),auditScope,method:"manual",presenceOnly:false},owner);
  }
  const all = (await readAudits(owner)).quarterlyAudits!.filter(row=>row.itemId===itemId);
  expect(all.filter(row=>row.auditScope==="annual").map(row=>row.method).sort()).toEqual(["manual","scan"]);
  expect(all.filter(row=>row.auditScope==="spot")).toHaveLength(2);
  expect(all.filter(row=>row.method==="manual").every(row=>row.actorId===owner && row.presenceOnly===false)).toBe(true);
  const legacy = (await catalog()).quarterlyAudits.find(row=>row.id===scan.id)!;
  expect(legacy).not.toHaveProperty("method");
  expect(await stock(itemId)).toBe(4);
});

it("dispatches once to an active roster recipient without issuing a QR and rechecks access on replay", async () => {
  const { itemId } = await receive(3);
  const recipientId = randomUUID(), foreignId = randomUUID(), request = randomUUID();
  await baseSave("learner", recipientId, learner());
  await actor(owner, "select public.portal_operations_command($1,$2,$3,$4)", [other,owner,randomUUID(),
    JSON.stringify({ type: "save", entity: "learner", id: foreignId, expectedRevision: 0, data: learner() })]);
  const selected = (await read(staff)).recipients.find(row => row.id === recipientId)!;
  expect(selected.qrToken).toBeNull();
  const movement = { type: "dispatch", id: randomUUID(), date: "2026-11-24", itemId, expectedItemRevision: 1, recipientId, quantity: 1, reason: "명단에서 선택" };
  const receipt = await command(movement,staff,request);
  expect(receipt).toMatchObject({ entity: "movement", id: movement.id, requestId: request });
  expect((await read(staff)).operations.movements.find(row => row.id === movement.id)?.data.learnerId).toBe(recipientId);
  expect((await actor<{result:{movementId:string}}>(staff,"select public.portal_inventory_dispatch_lookup_v1($1,$2,$3) result",[project,staff,request])).rows[0].result.movementId).toBe(movement.id);
  await expect(command({...movement, recipientId:foreignId},staff,request)).rejects.toMatchObject({code:"40001"});
  await expect(command({...movement, id:randomUUID(), recipientId:foreignId},staff)).rejects.toMatchObject({code:"23514"});
  await expect(command({...movement, id:randomUUID(), recipientToken:randomUUID()},staff)).rejects.toMatchObject({code:"22023"});
  await expect(command({...movement, id:randomUUID(), expectedItemRevision:2},staff)).rejects.toMatchObject({code:"40001"});
  await expect(command({...movement, id:randomUUID(), quantity:4},staff)).rejects.toMatchObject({code:"23514"});
  await baseSave("learner",recipientId,learner({ institutionNumber:selected.institutionNumber, status:"inactive" }),1);
  await expect(command({...movement, id:randomUUID()},staff)).rejects.toMatchObject({code:"23514"});
  expect(await command(movement,staff,request)).toEqual(receipt);
  await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{learners,read}','false') where project_id=$1 and user_id=$2",[project,staff]);
  try {
    await expect(command(movement,staff,request)).rejects.toMatchObject({code:"42501"});
  } finally {
    await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{learners,read}','true') where project_id=$1 and user_id=$2",[project,staff]);
  }
  expect(await stock(itemId)).toBe(2);
  expect((await db.query("select 1 from public.portal_inventory_recipient_qr where project_id=$1 and learner_id=$2",[project,recipientId])).rows).toHaveLength(0);
});

type DispatchBatchReceipt=Omit<InventoryReceipt,"entity"> & {entity:"dispatchBatch";movementIds:string[]};
const batchLine=(itemId:string,recipientId:string,quantity:number)=>({id:randomUUID(),itemId,recipientId,quantity,expectedItemRevision:1});
const batchCommand=(lines:ReturnType<typeof batchLine>[])=>({type:"dispatchBatch",id:randomUUID(),date:"2026-11-24",reason:"합성 대장 배부",lines});
const writeBatch=async(value:ReturnType<typeof batchCommand>,request:string=randomUUID(),user=staff,expected=user)=>
  (await actor<{result:DispatchBatchReceipt}>(user,"select public.portal_inventory_dispatch_batch_command_v1($1,$2,$3,$4) result",
    [project,expected,request,JSON.stringify(value)])).rows[0].result;

it("dispatches several ledger items to the same or different recipients in one idempotent batch", async () => {
  const first=(await receive(5)).itemId, second=(await receive(3)).itemId;
  const one=randomUUID(), two=randomUUID(), request=randomUUID();
  await baseSave("learner",one,learner());
  await baseSave("learner",two,learner());
  const batch=batchCommand([batchLine(first,one,2),batchLine(second,one,3),batchLine(first,two,1)]);
  const baseline=await counts();
  const expected={contractVersion:"smart-inventory-1",projectId:project,actorId:staff,requestId:request,
    entity:"dispatchBatch",id:batch.id,revision:1,qrToken:null,movementIds:batch.lines.map(line=>line.id)};
  expect(await writeBatch(batch,request)).toEqual(expected);
  expect(await writeBatch(batch,request)).toEqual(expected);
  await expect(writeBatch({...batch,reason:"변경된 요청"},request)).rejects.toMatchObject({code:"40001"});
  expect(await counts()).toEqual({records:baseline.records+3,requests:baseline.requests+4,audits:baseline.audits+3});
  expect(await stock(first)).toBe(2);
  expect(await stock(second)).toBe(0);

  const snapshot=await read(staff);
  expect(snapshot.recipients.filter(row=>row.id===one||row.id===two).map(row=>row.qrToken)).toEqual([null,null]);
  for(const line of batch.lines) {
    expect(snapshot.operations.movements.find(row=>row.id===line.id)?.data)
      .toMatchObject({itemId:line.itemId,learnerId:line.recipientId,quantity:line.quantity,kind:"issue"});
  }
  const lookup=async(user:string)=>(await actor<{result:unknown}>(user,
    "select public.portal_inventory_dispatch_lookup_v1($1,$2,$3) result",[project,user,request])).rows[0].result;
  expect(await lookup(staff)).toEqual({projectId:project,actorId:staff,requestId:request,movementId:batch.lines[0].id});
  expect(await lookup(owner)).toEqual({projectId:project,actorId:owner,requestId:request,movementId:null});
  await expect(writeBatch(batch,request,readonly)).rejects.toMatchObject({code:"42501"});
  await expect(writeBatch(batch,request,staff,owner)).rejects.toMatchObject({code:"42501"});
  await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{learners,read}','false') where project_id=$1 and user_id=$2",[project,staff]);
  try { await expect(writeBatch(batch,request)).rejects.toMatchObject({code:"42501"}); }
  finally { await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{learners,read}','true') where project_id=$1 and user_id=$2",[project,staff]); }
});

it("rolls back earlier ledger dispatch lines when a later line exceeds total stock or conflicts", async () => {
  const {itemId}=await receive(3);
  const one=randomUUID(), two=randomUUID(), request=randomUUID();
  await baseSave("learner",one,learner());
  await baseSave("learner",two,learner());
  const batch=batchCommand([batchLine(itemId,one,2),batchLine(itemId,two,2)]), baseline=await counts();
  await expect(writeBatch(batch,request)).rejects.toMatchObject({code:"23514",detail:"inventory dispatch batch line 2"});
  expect(await counts()).toEqual(baseline);
  expect(await stock(itemId)).toBe(3);
  const updated={...batch,lines:[batch.lines[0],{...batch.lines[1],quantity:1,expectedItemRevision:2}]};
  await expect(writeBatch(updated,request)).rejects.toMatchObject({code:"40001",detail:"inventory dispatch batch line 2"});
  expect(await counts()).toEqual(baseline);
  await expect(writeBatch({...updated,lines:[batch.lines[0],batch.lines[0]]},request))
    .rejects.toMatchObject({code:"22023",detail:"inventory dispatch batch line 2"});
  expect(await counts()).toEqual(baseline);
  await writeBatch({...updated,lines:[batch.lines[0],{...batch.lines[1],quantity:1}]},request);
  expect(await stock(itemId)).toBe(0);
});

it("exposes ledger batching only to the opted-in inventory reader", async () => {
  const readSql="select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true";
  const previous=await actor<{result:Record<string,unknown>}>(staff,readSql+") result",[project,staff]);
  const current=await actor<{result:Record<string,unknown>}>(staff,readSql+",true) result",[project,staff]);
  const disabled=await actor<{result:Record<string,unknown>}>(staff,readSql+",false) result",[project,staff]);
  expect(previous.rows[0].result).not.toHaveProperty("dispatchBatch");
  expect(current.rows[0].result).toEqual({...previous.rows[0].result,dispatchBatch:true});
  expect(disabled.rows[0].result).toEqual(previous.rows[0].result);
  const grant=await db.query<{invoker:boolean;anon:boolean;service:boolean}>(
    "select not prosecdef invoker,has_function_privilege('anon',oid,'execute') anon,has_function_privilege('service_role',oid,'execute') service from pg_proc where oid=$1::regprocedure",
    ["public.portal_inventory_dispatch_batch_command_v1(uuid,uuid,uuid,jsonb)"]);
  expect(grant.rows[0]).toEqual({invoker:true,anon:false,service:false});
});

it("returns only the caller's scoped dispatch reference and display labels of visible inventory actors", {timeout: 30000}, async () => {
  const {itemId,result:purchaseReceipt}=await receive(8), card=await recipient(), movement=randomUUID(), request=randomUUID();
  const dispatch={type:"dispatch",id:movement,date:"2026-11-13",itemId,expectedItemRevision:1,recipientToken:card.token,quantity:1,reason:"합성 배부"};
  const lookup=async(user:string,ref:string,pid=project,claim=user)=>
    (await actor<{result:unknown}>(user,"select public.portal_inventory_dispatch_lookup_v1($1,$2,$3) result",[pid,claim,ref])).rows[0].result;
  const expectedResult={projectId:project,actorId:staff,requestId:request,movementId:movement};
  await command(dispatch,staff,request);
  expect(await lookup(staff,request)).toEqual(expectedResult);
  expect(await lookup(staff,request)).toEqual(expectedResult);
  expect(await stock(itemId)).toBe(7);
  expect(await lookup(owner,request)).toEqual({...expectedResult,actorId:owner,movementId:null});
  expect(await lookup(owner,request,other)).toEqual({...expectedResult,projectId:other,actorId:owner,movementId:null});
  expect(await lookup(staff,randomUUID())).toMatchObject({movementId:null});
  expect(await lookup(owner,purchaseReceipt.requestId)).toMatchObject({movementId:null});
  await expect(lookup(readonly,request)).rejects.toMatchObject({code:"42501"});
  await expect(lookup(staff,request,other)).rejects.toMatchObject({code:"42501"});
  await expect(lookup(owner,request,project,staff)).rejects.toMatchObject({code:"42501"});
  const labels=async(user:string,pid=project)=>
    parseInventoryFieldSnapshot((await actor<{result:unknown}>(user,"select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true) result",[pid,user])).rows[0].result,{projectId:pid,userId:user}).actorLabels!;
  expect(await labels(owner)).toContainEqual({actorId:staff,name:"Synthetic staff",role:"직원"});
  expect((await labels(owner)).some(label=>label.actorId===readonly||label.actorId===outsider)).toBe(false);
  expect(await labels(owner,other)).toEqual([]);
  await db.query("update public.portal_access_accounts set name='synthetic-contact@example.invalid' where project_id=$1 and user_id=$2",[project,staff]);
  try { expect(await labels(owner)).toContainEqual({actorId:staff,name:null,role:"직원"}); }
  finally { await db.query("update public.portal_access_accounts set name='Synthetic staff' where project_id=$1 and user_id=$2",[project,staff]); }
  await db.query("update public.portal_access_accounts set status='suspended' where project_id=$1 and user_id=$2",[project,staff]);
  try { await expect(lookup(staff,request)).rejects.toMatchObject({code:"42501"}); }
  finally { await db.query("update public.portal_access_accounts set status='active' where project_id=$1 and user_id=$2",[project,staff]); }
  const acl=(await db.query<{allowed:boolean}>("select has_function_privilege('anon','public.portal_inventory_dispatch_lookup_v1(uuid,uuid,uuid)','EXECUTE') allowed")).rows[0];
  expect(acl.allowed).toBe(false);
});

it("separates project purposes from spending categories and formalizes only items first created by quick intake", async () => {
  type Projection = {
    revision:number;
    purposeGroups:{id:string;name:string}[];
    itemPurposes:{itemId:string;purposeId:string|null;quickPurchaseId:string|null;formalizedAt:string|null}[];
  };
  async function projection(user=owner, pid=project) {
    const records = await actor<{result:Projection}>(user,
      "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true) result", [pid,user]);
    parseInventoryFieldSnapshot(records.rows[0].result, {projectId:pid,userId:user});
    return records.rows[0].result;
  }
  async function write(value:unknown, user=staff, request:string=randomUUID(), pid=project) {
    const records = await actor<{result:InventoryReceipt}>(user,
      "select public.portal_inventory_purpose_command_v1($1,$2,$3,$4) result", [pid,user,request,JSON.stringify(value)]);
    return records.rows[0].result;
  }
  const original = await projection(readonly);
  expect(original.itemPurposes).toContainEqual({
    itemId:legacyQuick.lines[0].itemId,purposeId:null,quickPurchaseId:legacyQuick.id,formalizedAt:null,
  });
  expect(original.itemPurposes.some(row => row.itemId===prePurposeRegular)).toBe(false);
  expect(await fieldRead()).not.toHaveProperty("itemPurposes");
  await expect(projection(outsider)).rejects.toMatchObject({code:"42501"});
  for(const suffix of ["item_purposes","purpose_groups"]) {
    await expect(actor(staff, "select * from public.portal_inventory_" + suffix)).rejects.toMatchObject({code:"42501"});
  }
  const create = {type:"createPurposeGroup",id:randomUUID(),name:"보석십자수",expectedInventoryRevision:original.revision};
  const request = randomUUID();
  await expect(write(create,readonly)).rejects.toMatchObject({code:"42501"});
  for (const name of ["\t", "교구\u0085목록", " 보석십자수", "기타 (용도 지정 없음)", "a".repeat(81)]) {
    await expect(write({...create,name})).rejects.toMatchObject({code:"22023"});
  }
  const created = await write(create,staff,request);
  expect(created).toMatchObject({id:create.id,entity:"group",revision:original.revision+1});
  expect(await write(create,staff,request)).toEqual(created);
  await expect(write({...create,name:"교구"},staff,request)).rejects.toMatchObject({code:"40001"});
  const empty = await projection();
  expect(empty.purposeGroups).toContainEqual({id:create.id,name:"보석십자수"});
  expect(empty.itemPurposes.some(row => row.purposeId===create.id)).toBe(false);
  expect((await projection(owner,other)).purposeGroups).toEqual([]);
  await expect(write({...create,id:randomUUID(),expectedInventoryRevision:empty.revision})).rejects.toMatchObject({code:"40001"});

  const intake = quick(["PURPOSE-NEW-DATED"]);
  const line = {...intake.lines[0],expiresOn:"2027-03-06"};
  await expiryWrite({...intake,lines:[line]});
  const before = await projection();
  const itemBefore = await codeResolve(line.code);
  const lotBefore = (await actor<{result:InventorySnapshot}>(owner,
    "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true) result",[project,owner])).rows[0].result.stockExpiries;
  expect(before.itemPurposes.filter(row => row.itemId===line.itemId)).toEqual([
    {itemId:line.itemId,purposeId:null,quickPurchaseId:intake.id,formalizedAt:null},
  ]);
  const assign = {type:"assignItemPurpose",id:randomUUID(),purposeId:create.id,itemIds:[line.itemId,prePurposeRegular],expectedInventoryRevision:before.revision};
  await expect(write({...assign,itemIds:[line.itemId,randomUUID()]})).rejects.toMatchObject({code:"40001"});
  await expect(write({...assign,itemIds:[line.itemId,line.itemId]})).rejects.toMatchObject({code:"22023"});
  await expect(write({...assign,purposeId:randomUUID()})).rejects.toMatchObject({code:"40001"});
  expect(await projection()).toEqual(before);
  const assigned = await write(assign);
  const members = await projection();
  expect(assigned).toMatchObject({entity:"bulkMove",revision:before.revision+1});
  expect(members.itemPurposes.filter(row=>row.purposeId===create.id).map(row=>row.itemId).sort()).toEqual([...assign.itemIds].sort());
  expect(members.itemPurposes.find(row=>row.itemId===prePurposeRegular)?.quickPurchaseId).toBeNull();
  const promote = {type:"formalizeQuickItem",id:line.itemId,expectedInventoryRevision:members.revision};
  await expect(write({...promote,expectedInventoryRevision:before.revision})).rejects.toMatchObject({code:"40001"});
  await expect(write({...promote,id:prePurposeRegular})).rejects.toMatchObject({code:"40001"});
  const promoteRequest=randomUUID(),receipt=await write(promote,staff,promoteRequest);
  expect(receipt).toMatchObject({id:line.itemId,entity:"item",revision:members.revision+1});
  expect(await write(promote,staff,promoteRequest)).toEqual(receipt);
  const next=await projection();
  const promoted = next.itemPurposes.find(row=>row.itemId===line.itemId)!;
  expect(promoted).toMatchObject({purposeId:create.id,quickPurchaseId:intake.id,formalizedAt:expect.any(String)});
  await expect(write({...promote,expectedInventoryRevision:next.revision})).rejects.toMatchObject({code:"40001"});
  expect(await codeResolve(line.code)).toEqual(itemBefore);
  const lotAfter=(await actor<{result:InventorySnapshot}>(owner,
    "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true) result",[project,owner])).rows[0].result.stockExpiries;
  expect(lotAfter).toEqual(lotBefore);
  await field({...intake,id:randomUUID(),lines:[{...intake.lines[0],item:null,expectedItemRevision:1}]});
  expect((await projection()).itemPurposes.find(row=>row.itemId===line.itemId)).toEqual(promoted);
  await write({...assign,id:randomUUID(),purposeId:null,expectedInventoryRevision:(await projection()).revision});
  const cleared=await projection();
  expect(cleared.itemPurposes.find(row=>row.itemId===line.itemId)).toEqual({...promoted,purposeId:null});
  expect(cleared.itemPurposes.some(row=>row.itemId===prePurposeRegular)).toBe(false);
});

const shortageProjection = async (user: string, pid = project, enabled = true) => {
  const query = "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true,true,$3) result";
  const { rows } = await actor<{result: unknown}>(user, query, [pid,user,enabled]);
  return parseInventoryFieldSnapshot(rows[0].result, {projectId:pid,userId:user});
};
const setShortageAlert = async (value: object, user = staff, request: string = randomUUID(), pid = project, expected = user) =>
  (await actor<{result:InventoryReceipt}>(user, "select public.portal_inventory_shortage_alert_command_v1($1,$2,$3,$4) result",
    [pid,expected,request,JSON.stringify(value)])).rows[0].result;

async function alertTrashProjection(user = owner, pid = project, enabled = true) {
  const query = "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true,true,true,true,$3) result";
  const { rows } = await actor<{ result: unknown }>(user, query, [pid, user, enabled]);
  return parseInventoryFieldSnapshot(rows[0].result, { projectId: pid, userId: user });
}

it("shares shortage exclusions with readers and restores them without changing inventory or replaying old edits", {timeout:30000}, async () => {
  const {itemId} = await receive(1), request = randomUUID();
  const before = await shortageProjection(readonly), baseline = await counts();
  expect(before.permissions).toMatchObject({read:true,write:false});
  expect(before.shortageAlertExclusions).toEqual([]);
  const hide = {type:"setShortageAlert" as const,id:itemId,excluded:true,expectedInventoryRevision:before.revision};
  const receipt = await setShortageAlert(hide,staff,request);
  expect(receipt).toEqual({contractVersion:"smart-inventory-1",projectId:project,actorId:staff,requestId:request,
    entity:"shortageAlert",id:itemId,revision:before.revision+1,qrToken:null});
  expect(parseInventoryReceipt(receipt,{projectId:project,userId:staff},request,parseInventoryCommand(hide))).toEqual(receipt);
  expect(await setShortageAlert(hide,staff,request)).toEqual(receipt);
  await expect(setShortageAlert({...hide,excluded:false},staff,request)).rejects.toMatchObject({code:"40001"});
  await expect(setShortageAlert(hide,owner,request)).rejects.toMatchObject({code:"40001"});
  await expect(setShortageAlert(hide,readonly,request)).rejects.toMatchObject({code:"42501"});
  const hidden = await shortageProjection(readonly);
  expect(hidden).toEqual({...before,revision:receipt.revision,shortageAlertExclusions:[itemId]});
  const saved = await alertTrashProjection(readonly);
  expect(saved.shortageAlertTrash).toEqual([{ itemId, expiresAt: expect.any(String) }]);
  expect((await alertTrashProjection(owner, other)).shortageAlertTrash).toEqual([]);
  expect((await alertTrashProjection(owner, project, false)).shortageAlertTrash).toEqual([]);
  expect(await setShortageAlert(hide, staff, request)).toEqual(receipt);
  expect((await alertTrashProjection(staff)).shortageAlertTrash).toEqual(saved.shortageAlertTrash);
  expect((await shortageProjection(owner)).shortageAlertExclusions).toEqual([itemId]);
  expect((await shortageProjection(owner,other)).shortageAlertExclusions).toEqual([]);
  expect((await shortageProjection(owner,project,false)).shortageAlertExclusions ?? []).toEqual([]);
  const legacy = await actor<{result:unknown}>(owner,
    "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true,true) result",[project,owner]);
  expect(legacy.rows[0].result).not.toHaveProperty("shortageAlertExclusions");

  await expect(setShortageAlert({...hide,excluded:false},owner)).rejects.toMatchObject({code:"40001"});
  const restore = {...hide,excluded:false,expectedInventoryRevision:hidden.revision};
  await expect(setShortageAlert(restore,readonly)).rejects.toMatchObject({code:"42501"});
  expect(await setShortageAlert(restore,owner)).toMatchObject({id:itemId,entity:"shortageAlert",revision:hidden.revision+1});
  expect(await setShortageAlert(hide,staff,request)).toEqual(receipt);
  expect(await shortageProjection(readonly)).toEqual({...before,revision:before.revision+2});
  expect((await shortageProjection(staff)).shortageAlertExclusions).toEqual([]);
  expect((await alertTrashProjection()).shortageAlertTrash).toEqual([]);
  expect(await stock(itemId)).toBe(1);
  expect(await counts()).toEqual({...baseline,requests:baseline.requests+2});
});

it("expires alert recovery independently of cleanup, preserves stock and re-arms only after the shortage ends", {timeout:30000}, async () => {
  const { itemId } = await receive(1, {data: item({minimumQuantity: 3})});
  const fresh = (await receive(1)).itemId;
  const before = await alertTrashProjection();
  const hide = { type: "setShortageAlert", id: itemId, excluded: true, expectedInventoryRevision: before.revision };
  const receipt = await setShortageAlert(hide);
  await setShortageAlert({ ...hide, id: fresh, expectedInventoryRevision: receipt.revision });
  const pending = await alertTrashProjection();
  const window = await db.query(`select deleted_at+interval '72 hours'=$3::timestamptz as exact
    from portal_private.inventory_alert_trash where project_id=$1 and item_id=$2`,
    [project, itemId, pending.shortageAlertTrash!.find(entry => entry.itemId === itemId)!.expiresAt]);
  expect(window.rows).toEqual([{exact:true}]);
  await db.query("update portal_private.inventory_alert_trash set deleted_at=clock_timestamp()-interval '72 hours' where project_id=$1 and item_id=$2", [project,itemId]);
  const expired = await alertTrashProjection();
  expect(expired).toEqual({...pending, shortageAlertTrash:pending.shortageAlertTrash!.filter(entry=>entry.itemId===fresh)});
  const restore = { ...hide, excluded: false, expectedInventoryRevision: expired.revision };
  await expect(setShortageAlert(restore)).rejects.toMatchObject({ code: "40001", message: "inventory alert trash expired" });
  await expect(actor(owner, "select portal_private.inventory_alert_trash_purge()")).rejects.toMatchObject({ code: "42501" });
  await expect(actor(owner, "select * from portal_private.inventory_alert_trash")).rejects.toMatchObject({ code: "42501" });
  await db.exec("select portal_private.inventory_alert_trash_purge()");
  expect((await db.query("select item_id from portal_private.inventory_alert_trash where project_id=$1",[project])).rows).toEqual([{item_id:fresh}]);
  expect(await alertTrashProjection()).toEqual(expired);
  await expect(setShortageAlert(restore)).rejects.toMatchObject({ code: "40001" });
  expect(await stock(itemId)).toBe(1);
  expect(expired.operations).toEqual(before.operations);
  expect(expired.transactions).toEqual(before.transactions);
  await receive(1, {itemId, data:null, revision:1});
  expect((await alertTrashProjection()).shortageAlertExclusions).toContain(itemId);
  await receive(1, {itemId, data:null, revision:1});
  const sufficient = await alertTrashProjection();
  expect(sufficient.shortageAlertExclusions).not.toContain(itemId);
  await expect(setShortageAlert({...hide,expectedInventoryRevision:sufficient.revision})).rejects.toMatchObject({code:"40001"});
  await dispatch(itemId, (await recipient()).token);
  const next = await alertTrashProjection();
  expect(next.shortageAlertExclusions).not.toContain(itemId);
  const again = await setShortageAlert({...hide, expectedInventoryRevision:next.revision});
  expect((await alertTrashProjection()).shortageAlertTrash).toContainEqual({itemId,expiresAt:expect.any(String)});
  await setShortageAlert({...restore, expectedInventoryRevision:again.revision});
  await receive(1, {itemId:fresh, data:null, revision:1});
  expect((await alertTrashProjection()).shortageAlertTrash).toEqual([]);
  expect((await alertTrashProjection()).shortageAlertExclusions).toEqual([]);
});

it("rejects forged actors, foreign items and malformed shortage preferences before writing", async () => {
  const {itemId,id:purchaseId} = await receive(1);
  const before = await shortageProjection(staff), elsewhere = await shortageProjection(owner,other), baseline = await counts();
  const hide = {type:"setShortageAlert",id:itemId,excluded:true,expectedInventoryRevision:before.revision};
  await expect(shortageProjection(outsider)).rejects.toMatchObject({code:"42501"});
  await expect(setShortageAlert(hide,outsider)).rejects.toMatchObject({code:"42501"});
  await expect(setShortageAlert(hide,staff,randomUUID(),project,owner)).rejects.toMatchObject({code:"42501"});
  await expect(setShortageAlert({...hide,expectedInventoryRevision:elsewhere.revision},owner,randomUUID(),other)).rejects.toThrow();
  await expect(setShortageAlert({...hide,id:purchaseId})).rejects.toThrow();
  for (const invalid of [{excluded:"true"},{excluded:null},{excluded:undefined},{actorId:owner},{expectedInventoryRevision:-1}]) {
    await expect(setShortageAlert({...hide,...invalid})).rejects.toMatchObject({code:"22023"});
  }
  expect(await counts()).toEqual(baseline);
  expect(await shortageProjection(staff)).toEqual(before);
  expect(await shortageProjection(owner,other)).toEqual(elsewhere);
  await expect(actor(owner,"select * from public.portal_inventory_shortage_alerts")).rejects.toMatchObject({code:"42501"});
  const grants = await db.query(`select not prosecdef as invoker, has_function_privilege('anon',oid,'execute') as anon,
    has_function_privilege('service_role',oid,'execute') as service from pg_proc where oid in (
      'public.portal_inventory_shortage_alert_command_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
      'public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)'::regprocedure)`);
  expect(grants.rows).toEqual(Array(2).fill({invoker:true,anon:false,service:false}));
});

async function trashProjection(user = owner, pid = project, enabled = true) {
  const query = "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true,true,true,$3) result";
  const { rows } = await actor<{result:unknown}>(user, query, [pid,user,enabled]);
  return parseInventoryFieldSnapshot(rows[0].result, {projectId:pid,userId:user});
}
const changeTrash = async (value: object, user = owner, request: string = randomUUID(), pid = project, expected = user) =>
  (await actor<{result:InventoryReceipt}>(user, "select public.portal_inventory_trash_command_v1($1,$2,$3,$4) result",
    [pid,expected,request,JSON.stringify(value)])).rows[0].result;
const trashCommand = (itemIds: string[], expectedInventoryRevision: number, type: "trashItems" | "restoreItems" = "trashItems") =>
  ({type,id:itemIds[0],itemIds,expectedInventoryRevision});

it("shares a trash batch across accounts, restores original item states and preserves the receipt and issue ledger", {timeout:30000}, async () => {
  const {itemId} = await receive(4), archived = randomUUID(), request = randomUUID();
  await dispatch(itemId,(await recipient()).token);
  await baseSave("item",archived,item({name:"Synthetic inactive item",active:false}));
  const before = await trashProjection(), ids = [itemId,archived];
  expect(before.canTrashItems).toBe(true);
  const remove = trashCommand(ids,before.revision);
  const receipt = await changeTrash(remove,owner,request);
  expect(receipt).toEqual({contractVersion:"smart-inventory-1",projectId:project,actorId:owner,requestId:request,
    entity:"itemTrash",id:itemId,revision:1,qrToken:null});
  expect(parseInventoryReceipt(receipt,{projectId:project,userId:owner},request,parseInventoryCommand(remove))).toEqual(receipt);
  const hidden = await trashProjection(staff);
  expect(hidden).toMatchObject({permissions:{read:true,write:true},canTrashItems:false});
  for (const id of ids) {
    expect(hidden.operations.items.find(row=>row.id===id)?.data.active).toBe(false);
    const expires = hidden.itemTrash!.find(row=>row.itemId===id)!.expiresAt;
    const deadline = await db.query<{ms:string; recentlyDeleted:boolean}>(`select extract(epoch from deleted_at + interval '72 hours') * 1000 as ms,
      deleted_at between clock_timestamp() - interval '1 minute' and clock_timestamp() as "recentlyDeleted"
      from public.portal_inventory_item_trash where project_id=$1 and item_id=$2`,[project,id]);
    expect(deadline.rows[0].recentlyDeleted).toBe(true);
    expect(Math.abs(Date.parse(expires!) - Number(deadline.rows[0].ms))).toBeLessThanOrEqual(1);
  }
  expect(await trashProjection(readonly)).toMatchObject({itemTrash:hidden.itemTrash,canTrashItems:false});
  expect((await trashProjection(owner,other)).itemTrash).toEqual([]);
  expect(await trashProjection(owner,project,false)).toMatchObject({itemTrash:[],canTrashItems:false});
  expect(await shortageProjection(owner)).not.toHaveProperty("itemTrash");
  expect(await changeTrash(remove,owner,request)).toEqual(receipt);
  await expect(changeTrash({...remove,itemIds:[itemId]},owner,request)).rejects.toMatchObject({code:"40001"});
  await expect(changeTrash(trashCommand(ids,before.revision,"restoreItems"))).rejects.toMatchObject({code:"40001"});
  expect((await trashProjection()).revision).toBe(hidden.revision);
  const restore = trashCommand(ids,hidden.revision,"restoreItems");
  await expect(changeTrash(restore,staff)).rejects.toMatchObject({code:"42501"});
  const restored = await changeTrash(restore);
  expect(restored).toMatchObject({entity:"itemTrash",id:itemId,revision:1});
  expect(await changeTrash(remove,owner,request)).toEqual(receipt);
  const after = await trashProjection();
  expect(after.itemTrash).toEqual(before.itemTrash);
  for (const id of ids) expect(after.operations.items.find(row=>row.id===id)?.data)
    .toEqual(before.operations.items.find(row=>row.id===id)?.data);
  expect(after.operations.purchases).toEqual(before.operations.purchases);
  expect(after.operations.movements).toEqual(before.operations.movements);
  expect(after.itemNumbers).toEqual(before.itemNumbers);
  expect(await stock(itemId)).toBe(3);
});

it("expires trash at 72 hours without a client visit and rejects partial recovery or legacy reactivation", async () => {
  const {itemId:fresh} = await receive(2), {itemId:expired} = await receive(3);
  const before = await trashProjection();
  await changeTrash(trashCommand([fresh,expired],before.revision));
  const pending = await trashProjection();
  const restore = trashCommand([fresh,expired],pending.revision,"restoreItems");
  // Move only the fixture clock for one row, retaining the exact revision from before expiry.
  await db.query("update public.portal_inventory_item_trash set deleted_at=clock_timestamp()-interval '72 hours' where project_id=$1 and item_id=$2",
    [project,expired]);
  await expect(changeTrash(restore)).rejects.toMatchObject({code:"40001"});
  const after = await trashProjection();
  expect(after.itemTrash).toContainEqual({itemId:expired,expiresAt:null});
  expect(after.itemTrash!.find(row=>row.itemId===fresh)).toEqual(pending.itemTrash!.find(row=>row.itemId===fresh));
  expect(after.revision).toBe(pending.revision);
  expect(after.operations.purchases).toEqual(before.operations.purchases);
  const expiredItem = after.operations.items.find(row=>row.id===expired)!;
  expect(expiredItem.data.active).toBe(false);
  await expect(baseSave("item",expired,{...expiredItem.data,active:true},expiredItem.revision)).rejects.toMatchObject({code:"23514"});
  await expect(changeTrash(trashCommand([expired],after.revision,"restoreItems"))).rejects.toMatchObject({code:"40001"});
  await changeTrash(trashCommand([fresh],after.revision,"restoreItems"));
  const final = await trashProjection();
  expect(final.operations.items.find(row=>row.id===fresh)?.data.active).toBe(true);
  expect(final.operations.items.find(row=>row.id===expired)?.data.active).toBe(false);
});

it("rejects invalid, unauthorized and cross-project trash requests without changing any member of the batch", async () => {
  const {itemId,id:purchaseId} = await receive(2);
  const before = await trashProjection(), elsewhere = await trashProjection(owner,other), baseline = await counts();
  const remove = trashCommand([itemId],before.revision);
  await expect(trashProjection(outsider)).rejects.toMatchObject({code:"42501"});
  await expect(changeTrash(remove,staff)).rejects.toMatchObject({code:"42501"});
  await expect(changeTrash(remove,readonly)).rejects.toMatchObject({code:"42501"});
  await expect(changeTrash(remove,outsider)).rejects.toMatchObject({code:"42501"});
  await expect(changeTrash(remove,owner,randomUUID(),project,staff)).rejects.toMatchObject({code:"42501"});
  await expect(changeTrash(trashCommand([itemId],elsewhere.revision),owner,randomUUID(),other)).rejects.toThrow();
  await expect(changeTrash(trashCommand([itemId,purchaseId],before.revision))).rejects.toThrow();
  for (const invalid of [{itemIds:[]},{itemIds:[itemId,itemId]},{itemIds:[itemId,"bad-id"]},{id:purchaseId},
    {itemIds:[itemId,...Array.from({length:500},()=>randomUUID())]},{deletedAt:"2026-12-15"},{expectedInventoryRevision:-1}]) {
    await expect(changeTrash({...remove,...invalid})).rejects.toMatchObject({code:"22023"});
  }
  expect(await counts()).toEqual(baseline);
  expect(await trashProjection()).toEqual(before);
  expect(await trashProjection(owner,other)).toEqual(elsewhere);
  await expect(actor(owner,"select * from public.portal_inventory_item_trash")).rejects.toMatchObject({code:"42501"});
  const grants = await db.query(`select not prosecdef as invoker, has_function_privilege('anon',oid,'execute') as anon,
    has_function_privilege('service_role',oid,'execute') as service from pg_proc where oid in (
      'public.portal_inventory_trash_command_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
      'public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)'::regprocedure)`);
  expect(grants.rows).toEqual(Array(2).fill({invoker:true,anon:false,service:false}));
});

it("keeps the whole trash batch intact when a loan or purchase order is outstanding", async () => {
  const {itemId:free} = await receive(2), {itemId:loan} = await receive(3,{data:item({kind:"loan"})});
  await dispatch(loan,(await recipient()).token);
  const {itemId} = await receive(1);
  const terms = {id:randomUUID(),itemId,vendor:"합성 거래처",orderedOn:"2026-11-20",dueOn:"",quantity:3,memo:"합성 발주"};
  await field({type:"saveReorderIntent",id:itemId,expectedRevision:0,status:"ordered",note:"HEDU-PO/1 " + JSON.stringify(terms)});
  const before = await trashProjection();
  for (const blocked of [loan,itemId]) {
    await expect(changeTrash(trashCommand([free,blocked],before.revision))).rejects.toMatchObject({code:"23514"});
  }
  expect(await trashProjection()).toEqual(before);
});
