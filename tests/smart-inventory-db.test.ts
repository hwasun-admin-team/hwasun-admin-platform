import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseInventorySnapshot } from "../src/smart-inventory-model";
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
  const corrections = readdirSync("supabase/migrations").filter(n => n.endsWith("_inventory_transaction_line_corrections.sql"));
  expect(corrections).toHaveLength(1);
  await db.exec(readFileSync(`supabase/migrations/${corrections[0]}`,"utf8"));
  await db.exec("reset role");
},30000);
afterAll(async()=>{await db?.close();});

it("uses verified scoped accounts, fixed RPC grants, and RLS-only revision invalidation",async()=>{
 expect((await read(staff)).permissions).toEqual({read:true,write:true,recipients:true});
 expect((await read(readonly)).permissions).toEqual({read:true,write:false,recipients:false});
 await expect(read(outsider)).rejects.toMatchObject({code:"42501"});
 await expect(read(owner,project,staff)).rejects.toMatchObject({code:"42501"});
 await expect(command({type:"saveItem",id:randomUUID(),expectedRevision:0,data:item(),category:""},readonly)).rejects.toMatchObject({code:"42501"});
 for(const table of ["portal_operations_records","portal_inventory_recipient_qr","portal_inventory_requests","portal_inventory_audit"]){
  await expect(actor(staff,`select * from public.${table}`)).rejects.toMatchObject({code:"42501"});
 }
 await expect(actor(staff,"select portal_private.inventory_bump($1)",[project])).rejects.toMatchObject({code:"42501"});
 const grant=(await db.query<{anon:boolean;service:boolean;invoker:boolean;bypass:boolean}>(`select has_function_privilege('anon','public.portal_inventory_read_v1(uuid,uuid)','execute') anon,has_function_privilege('service_role','public.portal_inventory_command_v1(uuid,uuid,uuid,jsonb)','execute') service,not prosecdef invoker,(select rolbypassrls from pg_roles where rolname='portal_foundation_executor') bypass from pg_proc where oid='public.portal_inventory_read_v1(uuid,uuid)'::regprocedure`)).rows[0];
 expect(grant).toEqual({anon:false,service:false,invoker:true,bypass:false});
 const receipt=await receive();expect(await stock(receipt.itemId)).toBe(5);
 const revision=(await read(staff)).revision;expect(revision).toBeGreaterThan(0);
 expect((await actor(staff,"select project_id from public.portal_inventory_revisions")).rows).toEqual([{project_id:project}]);
 expect((await actor(outsider,"select project_id from public.portal_inventory_revisions")).rows).toEqual([]);
 await expect(actor(staff,"update public.portal_inventory_revisions set revision=0")).rejects.toMatchObject({code:"42501"});
 await db.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1",[staff]);
 try{await expect(read(staff)).rejects.toMatchObject({code:"42501"});expect((await actor(staff,"select * from public.portal_inventory_revisions")).rows).toEqual([]);}
 finally{await db.query("update auth.users set banned_until=null where id=$1",[staff]);}
});

it("atomically receives duplicate item lines at distinct real prices and preserves unknown cost",async()=>{
 const itemId=randomUUID(),id=randomUUID(),request=randomUUID();
 const value={type:"receive",id,date:"2026-11-12",vendor:"Synthetic",documentType:"receipt",evidenceId:null,reference:"R-1",notes:"",lines:[
  {itemId,expectedItemRevision:0,item:item(),category:"사무용품",quantity:2,unitPrice:100},
  {itemId,expectedItemRevision:0,item:item(),category:"사무용품",quantity:3,unitPrice:150},
  {itemId,expectedItemRevision:0,item:item(),category:"사무용품",quantity:1,unitPrice:null},
 ]};
 const result=await command(value,staff,request);expect(result).toMatchObject({entity:"purchase",id,revision:1});
 expect(await command(value,staff,request)).toEqual(result);expect(await stock(itemId)).toBe(6);
 const snapshot=await read();expect(snapshot.operations.items.find(i=>i.id===itemId)?.revision).toBe(1);
 const tx=snapshot.transactions.find(t=>t.record.id===id);expect(tx).toMatchObject({entity:"purchase",voided:false,priceKnown:[true,true,false]});
 expect(tx?.record.data).toMatchObject({lines:[{itemId,quantity:2,unitPrice:100},{itemId,quantity:3,unitPrice:150},{itemId,quantity:1,unitPrice:0}]});
 expect(snapshot.events.filter(e=>e.requestId===request)).toHaveLength(2);
 expect(snapshot.itemMetadata.find(m=>m.itemId===itemId)?.category).toBe("사무용품");
 await expect(command({...value,vendor:"Changed"},staff,request)).rejects.toMatchObject({code:"40001"});
 await expect(command(value,owner,request)).rejects.toMatchObject({code:"40001"});
 await expect(command(value,owner,request,other)).rejects.toMatchObject({code:"40001"});
});

it("rolls back every new item, receipt, audit and request on invalid receipt or stale repeated item",async()=>{
 const start=await counts(),itemId=randomUUID();
 await expect(command({type:"receive",id:randomUUID(),date:"2026-11-12",vendor:"",documentType:"manual",evidenceId:randomUUID(),reference:"",notes:"",lines:[{itemId,expectedItemRevision:0,item:item(),category:"",quantity:1,unitPrice:null}]})).rejects.toMatchObject({code:"23514"});
 expect(await counts()).toEqual(start);
 const existing=await receive();const before=await counts();
 await expect(command({type:"receive",id:randomUUID(),date:"2026-11-12",vendor:"",documentType:"manual",evidenceId:null,reference:"",notes:"",lines:[
  {itemId:randomUUID(),expectedItemRevision:0,item:item(),category:"",quantity:2,unitPrice:1},
  {itemId:existing.itemId,expectedItemRevision:2,item:null,category:"",quantity:2,unitPrice:1},
 ]})).rejects.toMatchObject({code:"40001"});expect(await counts()).toEqual(before);
});

it("resolves only current project QR tokens and rotates/revokes them with CAS",async()=>{
 const person=await recipient();const first=await resolve("recipient",person.token);expect(first).toMatchObject({kind:"recipient",recipient:{id:person.id,qrToken:person.token,qrRevision:1}});
 await expect(resolve("recipient",person.token,readonly)).rejects.toMatchObject({code:"42501"});
 await expect(resolve("recipient",person.token,owner,other)).rejects.toMatchObject({code:"22023"});
 const rotated=await command({type:"issueRecipientQr",learnerId:person.id,expectedRevision:1});expect(rotated.qrToken).not.toBe(person.token);expect(rotated.revision).toBe(2);
 await expect(resolve("recipient",person.token)).rejects.toMatchObject({code:"22023"});
 await expect(command({type:"revokeRecipientQr",learnerId:person.id,expectedRevision:1})).rejects.toMatchObject({code:"40001"});
 const revoked=await command({type:"revokeRecipientQr",learnerId:person.id,expectedRevision:2});expect(revoked).toMatchObject({revision:3,qrToken:null});
 await expect(resolve("recipient",rotated.qrToken!)).rejects.toMatchObject({code:"22023"});
});

it("dispatches exactly once, prevents overdraw, and rejects stale item scans",async()=>{
 const receipt=await receive(3),person=await recipient(),id=randomUUID(),request=randomUUID();
 const value={type:"dispatch",id,date:"2026-11-12",itemId:receipt.itemId,expectedItemRevision:1,recipientToken:person.token,quantity:2,reason:"Synthetic dispatch"};
 const result=await command(value,staff,request);expect(result).toMatchObject({entity:"movement",id,revision:1});expect(await stock(receipt.itemId)).toBe(1);
 expect(await command(value,staff,request)).toEqual(result);expect(await stock(receipt.itemId)).toBe(1);
 const before=await counts();await expect(dispatch(receipt.itemId,person.token,2)).rejects.toMatchObject({code:"23514"});expect(await counts()).toEqual(before);
 await command({type:"saveItem",id:receipt.itemId,expectedRevision:1,data:item({location:"New shelf"}),category:"소모품"});
 await expect(dispatch(receipt.itemId,person.token,1)).rejects.toMatchObject({code:"40001"});expect(await stock(receipt.itemId)).toBe(1);
 await dispatch(receipt.itemId,person.token,1,2);expect(await stock(receipt.itemId)).toBe(0);
});

it("corrects quantities and cancels without deleting history or allowing repeated cancellation",async()=>{
 const receipt=await receive(10),person=await recipient(),movementId=await dispatch(receipt.itemId,person.token,4);
 await command({type:"correctQuantity",entity:"movement",id:movementId,expectedRevision:1,lineIndex:null,quantity:2,reason:"수량 오입력"});expect(await stock(receipt.itemId)).toBe(8);
 await expect(command({type:"correctQuantity",entity:"movement",id:movementId,expectedRevision:1,lineIndex:null,quantity:1,reason:"stale"})).rejects.toMatchObject({code:"40001"});
 const before=await counts();await expect(command({type:"cancel",entity:"purchase",id:receipt.id,expectedRevision:1,reason:"Already distributed"})).rejects.toMatchObject({code:"23514"});expect(await counts()).toEqual(before);
 await command({type:"cancel",entity:"movement",id:movementId,expectedRevision:2,reason:"배부 취소"});expect(await stock(receipt.itemId)).toBe(10);
 await expect(command({type:"cancel",entity:"movement",id:movementId,expectedRevision:3,reason:"Duplicate"})).rejects.toMatchObject({code:"40001"});
 await command({type:"correctQuantity",entity:"purchase",id:receipt.id,expectedRevision:1,lineIndex:0,quantity:7,reason:"입고 수량 정정"});expect(await stock(receipt.itemId)).toBe(7);
 await command({type:"cancel",entity:"purchase",id:receipt.id,expectedRevision:2,reason:"입고 취소"});expect(await stock(receipt.itemId)).toBe(0);
 const snapshot=await read();expect(snapshot.transactions.find(t=>t.record.id===movementId)).toMatchObject({voided:true,record:{revision:3,data:{quantity:2}}});
 expect(snapshot.transactions.find(t=>t.record.id===receipt.id)).toMatchObject({voided:true,record:{revision:3}});
 const legacy=(await actor<{result:{purchases:{id:string}[];movements:{id:string}[]}}>(owner,"select public.portal_operations_read($1::uuid,$2::uuid) result",[project,owner])).rows[0].result;
 expect(legacy.purchases.some(p=>p.id===receipt.id)).toBe(false);expect(legacy.movements.some(m=>m.id===movementId)).toBe(false);
 expect(snapshot.events.filter(e=>e.id===movementId).map(e=>e.action)).toEqual(expect.arrayContaining(["dispatch","correctQuantity","cancel"]));
 await expect(actor(owner,"delete from public.portal_inventory_audit")).rejects.toMatchObject({code:"42501"});
});

it("preserves shared loan balances for correction, cancellation and old operations writers",async()=>{
 const receipt=await receive(4,{data:item({kind:"loan"})}),person=await recipient();const issueId=await dispatch(receipt.itemId,person.token,2);
 const returnId=randomUUID(),data:OpsMovement={date:"2026-11-12",itemId:receipt.itemId,learnerId:person.id,kind:"return",quantity:1,reason:"Synthetic return"};
 await command({type:"saveMovement",id:returnId,expectedRevision:0,data});expect(await stock(receipt.itemId)).toBe(3);
 await expect(command({type:"cancel",entity:"movement",id:issueId,expectedRevision:1,reason:"Would orphan return"})).rejects.toMatchObject({code:"23514"});
 await expect(command({type:"correctQuantity",entity:"movement",id:issueId,expectedRevision:1,lineIndex:null,quantity:0,reason:"Invalid"})).rejects.toMatchObject({code:"22023"});
 await expect(baseSave("movement",randomUUID(),{...data,quantity:3})).rejects.toMatchObject({code:"23514"});
 await command({type:"cancel",entity:"movement",id:returnId,expectedRevision:1,reason:"Return cancelled"});
 await command({type:"cancel",entity:"movement",id:issueId,expectedRevision:1,reason:"Issue cancelled"});expect(await stock(receipt.itemId)).toBe(4);
});

it("permanently invalidates tokens on inactive or deleted recipients and permits historic void only",async()=>{
 const receipt=await receive(3),person=await recipient(),movementId=await dispatch(receipt.itemId,person.token);
 const original=(await db.query<{data:OpsLearner}>("select data from public.portal_operations_records where project_id=$1 and entity='learner' and id=$2",[project,person.id])).rows[0].data;
 await baseSave("learner",person.id,{...original,status:"inactive"},1);
 await expect(resolve("recipient",person.token)).rejects.toMatchObject({code:"22023"});
 await baseSave("learner",person.id,{...original,status:"active"},2);
 await expect(resolve("recipient",person.token)).rejects.toMatchObject({code:"22023"});
 const issued=await command({type:"issueRecipientQr",learnerId:person.id,expectedRevision:2});expect(issued.revision).toBe(3);
 await actor(owner,"select public.portal_people_lifecycle_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb)",[project,owner,randomUUID(),JSON.stringify({type:"delete",id:person.id,kind:"learner",expectedRevision:0,expectedPersonRevision:0,expectedBaseRevision:3,reason:"Synthetic deletion"})]);
 await expect(resolve("recipient",issued.qrToken!)).rejects.toMatchObject({code:"22023"});
 await expect(dispatch(receipt.itemId,issued.qrToken!,1)).rejects.toMatchObject({code:"23514"});
 await expect(baseSave("movement",movementId,{date:"2026-11-12",itemId:receipt.itemId,learnerId:person.id,kind:"issue",quantity:2,reason:"Cannot edit deleted recipient"},1)).rejects.toMatchObject({code:"23514"});
 await command({type:"cancel",entity:"movement",id:movementId,expectedRevision:1,reason:"배부 취소"});expect(await stock(receipt.itemId)).toBe(3);
 const events=(await read()).events.filter(e=>e.id===person.id);expect(events.map(e=>e.action)).toEqual(expect.arrayContaining(["recipientUnavailable"]));
});

it("returns no program, enrollment, contact or guardian data and hides recipient identities from inventory-only readers",async()=>{
 const person=await recipient();const full=parseInventorySnapshot(await read(),{userId:owner,projectId:project});expect(full.operations.programs).toEqual([]);expect(full.operations.enrollments).toEqual([]);
 const visible=full.operations.learners.find(l=>l.id===person.id)!;expect(visible.data).toMatchObject({name:"Synthetic learner",phone:"",guardianName:"",guardianPhone:"",notes:""});
 const redacted=parseInventorySnapshot(await read(readonly),{userId:readonly,projectId:project});expect(redacted.recipients).toEqual([]);
 for(const l of redacted.operations.learners)expect(l.data).toMatchObject({name:"수령인",institutionNumber:"",phone:"",guardianName:"",guardianPhone:"",notes:""});
 const serialized=JSON.stringify(redacted);expect(serialized).not.toContain("010-1234-5678");expect(serialized).not.toContain(person.token);
 const previous=await read(staff);expect(previous.permissions.write).toBe(true);
 await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,write}','false') where project_id=$1 and user_id=$2",[project,staff]);
 try{expect((await read(staff)).permissions).toMatchObject({write:false,recipients:false});await expect(command({type:"issueRecipientQr",learnerId:person.id,expectedRevision:1},staff)).rejects.toMatchObject({code:"42501"});}
 finally{await db.query("update public.portal_access_accounts set permissions=jsonb_set(permissions,'{inventory,write}','true') where project_id=$1 and user_id=$2",[project,staff]);}
});

it("keeps cancelled bodies immutable through legacy writers and reconciles actual legacy price edits",async()=>{
 const receipt=await receive(2,{price:null});
 const original=(await read()).transactions.find(t=>t.record.id===receipt.id)!;if(original.entity!=="purchase")throw Error("expected purchase");
 expect(original.priceKnown).toEqual([false]);
 await baseSave("purchase",receipt.id,{...original.record.data,lines:[{itemId:receipt.itemId,quantity:3,unitPrice:0}]},1);
 expect((await read()).transactions.find(t=>t.record.id===receipt.id)).toMatchObject({priceKnown:[false],record:{revision:2}});
 await baseSave("purchase",receipt.id,{...original.record.data,lines:[{itemId:receipt.itemId,quantity:3,unitPrice:120}]},2);
 expect((await read()).transactions.find(t=>t.record.id===receipt.id)).toMatchObject({priceKnown:[true],record:{revision:3}});
 await command({type:"cancel",entity:"purchase",id:receipt.id,expectedRevision:3,reason:"Synthetic void"});
 const before=await counts();await expect(baseSave("purchase",receipt.id,{...original.record.data,notes:"Cannot rewrite cancelled history"},4)).rejects.toMatchObject({code:"23514"});expect(await counts()).toEqual(before);
 expect((await read()).transactions.find(t=>t.record.id===receipt.id)).toMatchObject({voided:true,record:{revision:4,data:{notes:""}}});
 await expect(baseSave("purchase",receipt.id,{...original.record.data,lines:[{itemId:receipt.itemId,quantity:3,unitPrice:120}]},4)).rejects.toMatchObject({code:"23514"});
});

it("corrects one receipt line, preserves sibling lines, and replays a lost response without a second stock change", async () => {
 const first = await receive(4), second = await receive(4), replacement = await receive(1);
 const id = randomUUID(), request = randomUUID();
 await command({type:"receive",id,date:"2026-11-12",vendor:"Synthetic vendor",documentType:"manual",evidenceId:null,reference:"fixture",notes:"",lines:
  [first,second].map(row=>({itemId:row.itemId,expectedItemRevision:1,item:null,category:"소모품",quantity:2,unitPrice:null}))});
 const edit = {type:"correctTransactionLine",entity:"purchase",id,lineIndex:1,expectedRevision:1,itemId:replacement.itemId,quantity:3,unitPrice:0,reason:"검수 시 확인한 물품으로 정정"};
 await expect(command(edit, readonly)).rejects.toMatchObject({code:"42501"});
 await expect(command(edit, owner, randomUUID(), other)).rejects.toMatchObject({code:"40001"});
 const saved = await command(edit,owner,request);
 expect(saved).toMatchObject({id,revision:2});
 expect(await command(edit,owner,request)).toEqual(saved);
 await expect(command({...edit,reason:"다른 요청"},owner,request)).rejects.toMatchObject({code:"40001"});
 await expect(command(edit)).rejects.toMatchObject({code:"40001"});
 expect([await stock(first.itemId),await stock(second.itemId),await stock(replacement.itemId)]).toEqual([6,4,4]);
 const transaction = (await read()).transactions.find(row=>row.record.id===id);
 expect(transaction).toMatchObject({entity:"purchase",priceKnown:[false,true],record:{data:{reference:"fixture",lines:[
  {itemId:first.itemId,quantity:2,unitPrice:0},{itemId:replacement.itemId,quantity:3,unitPrice:0}]}}});
 const flags = await command({...edit,expectedRevision:2,unitPrice:null});
 expect(flags.revision).toBe(3);
 expect((await read()).transactions.find(row=>row.record.id===id)).toMatchObject({priceKnown:[false,false]});
 const audit = (await db.query<{oldItem:string;newItem:string;actor:string;reason:string}>(
  "select before_data->'data'->'lines'->1->>'itemId' as \"oldItem\",after_data->'data'->'lines'->1->>'itemId' as \"newItem\", actor_id as actor,reason from public.portal_inventory_audit where request_id=$1",[request])).rows;
 expect(audit).toEqual([{oldItem:second.itemId,newItem:replacement.itemId,actor:owner,reason:edit.reason}]);
 await command({type:"saveItem",id:second.itemId,expectedRevision:1,data:item({active:false}),category:"소모품"});
 const unchanged = await counts();
 await expect(command({...edit,expectedRevision:3,itemId:second.itemId})).rejects.toMatchObject({code:"23514"});
 await expect(command({...edit,expectedRevision:3,lineIndex:2})).rejects.toMatchObject({code:"22023"});
 await expect(command({...edit,expectedRevision:3,unitPrice:null})).rejects.toMatchObject({code:"22023"});
 expect(await counts()).toEqual(unchanged);
});

it("moves an incorrect issue to the right borrower and item while preserving subsequent returns and stock",async()=>{
 const a = await receive(3,{data:item({kind:"loan"})}), b=await receive(4,{data:item({kind:"loan"})});
 const first=await recipient(),second=await recipient(),issue=await dispatch(a.itemId,first.token,2);
 const correction={type:"correctTransactionLine",entity:"movement",id:issue,lineIndex:null,expectedRevision:1,itemId:b.itemId,quantity:3,learnerId:second.id,reason:"실제 대여자와 물품으로 정정"};
 await command(correction);
 expect([await stock(a.itemId),await stock(b.itemId)]).toEqual([3,1]);
 const returned=randomUUID();
 await command({type:"saveMovement",id:returned,expectedRevision:0,data:{date:"2026-11-12",itemId:b.itemId,learnerId:second.id,kind:"return",quantity:2,reason:"합성 반납"}});
 const before=await counts();
 for(const fields of [{learnerId:first.id},{quantity:1},{quantity:8},{learnerId:null}]) {
  await expect(command({...correction,expectedRevision:2,...fields})).rejects.toMatchObject({code:"23514"});
 }
 await expect(command({...correction,id:returned,expectedRevision:1,quantity:3,learnerId:first.id})).rejects.toMatchObject({code:"23514"});
 expect(await counts()).toEqual(before);
 expect((await read()).operations.movements.find(row=>row.id===issue)).toMatchObject({revision:2,data:{itemId:b.itemId,learnerId:second.id,kind:"issue",reason:"Synthetic dispatch",date:"2026-11-12",quantity:3}});
 await command({type:"cancel",entity:"movement",id:returned,expectedRevision:1,reason:"실제 반납 없음"});
 await expect(command({...correction,id:returned,expectedRevision:2})).rejects.toMatchObject({code:"40001"});
 const noAccessUser=randomUUID();
 await db.exec(`insert into auth.users(id,email,email_confirmed_at) values('${noAccessUser}','inventory@fixture.invalid',now());
 insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
 values('${project}','${noAccessUser}','Inventory only','staff','active',null,jsonb_set(portal_private.access_none(),'{inventory}','{"read":true,"write":true,"delete":false}'),1,'${owner}');`);
 await expect(command({...correction,expectedRevision:2,learnerId:first.id},noAccessUser)).rejects.toMatchObject({code:"42501"});
});
