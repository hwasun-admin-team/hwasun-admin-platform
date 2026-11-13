import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseInventorySnapshot, parseInventoryFieldSnapshot, parseInventoryCodeResolve, parseInventoryReceipt } from "../src/smart-inventory-model";
import type { InventoryCommand, InventoryReceipt, InventorySnapshot, InventoryResolve } from "../src/smart-inventory-types";
import type { OpsItem, OpsLearner, OpsMovement } from "../src/operations-types";

let db: PGlite;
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
async function receive(quantity=5,options:{id?:string;itemId?:string;data?:OpsItem|null;revision?:number;price?:number|null}={}){
 const itemId=options.itemId??randomUUID(),id=options.id??randomUUID();
 const result=await command({type:"receive",id,date:"2026-11-12",vendor:"Synthetic vendor",documentType:"manual",evidenceId:null,reference:"",notes:"",lines:[{itemId,expectedItemRevision:options.revision??0,item:options.data===undefined?item():options.data,category:"소모품",quantity,unitPrice:options.price===undefined?100:options.price}]});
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
  await db.exec("reset role");
},30000);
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
