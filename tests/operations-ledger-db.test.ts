import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { OpsCommand, OpsEntity, OpsEntityMap, OpsSnapshot, OpsReceipt } from "../src/operations-types";

let db: PGlite;
const project="71000000-0000-4000-8000-000000000001", other="71000000-0000-4000-8000-000000000002";
const owner="72000000-0000-4000-8000-000000000001",writer="72000000-0000-4000-8000-000000000002",teacher="72000000-0000-4000-8000-000000000003",outsider="72000000-0000-4000-8000-000000000004";
async function actor<T>(user:string,sql:string,args:unknown[]=[]){
 await db.exec("set role authenticated");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
 try{return await db.query<T>(sql,args);}finally{await db.exec("reset role");}
}
async function command(value:unknown,user=writer,id:string=randomUUID(),pid=project,expected=user):Promise<OpsReceipt>{
 return (await actor<{result:OpsReceipt}>(user,"select public.portal_operations_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result",[pid,expected,id,JSON.stringify(value)])).rows[0].result;
}
async function read(user=writer,pid=project,expected=user):Promise<OpsSnapshot>{
 return (await actor<{result:OpsSnapshot}>(user,"select public.portal_operations_read($1::uuid,$2::uuid) result",[pid,expected])).rows[0].result;
}
const program=(overrides:Partial<OpsEntityMap["program"]>={}):OpsEntityMap["program"]=>({sourceId:null,title:"Synthetic program",category:"",academicYear:2026,semester:2,weekday:1,startTime:"10:00",endTime:"11:00",room:"",active:true,scheduleMode:"weekly",sessionDates:[],capacity:null,instructorName:"",notes:"",...overrides});
const learner=(overrides:Partial<OpsEntityMap["learner"]>={}):OpsEntityMap["learner"]=>({institutionNumber:"",name:"Synthetic learner",phone:"",guardianName:"",guardianPhone:"",status:"active",notes:"",...overrides});
const item=(overrides:Partial<OpsEntityMap["item"]>={}):OpsEntityMap["item"]=>({name:"Synthetic stock",spec:"",unit:"개",kind:"consumable",location:"",minimumQuantity:0,active:true,notes:"",...overrides});
const purchase=(itemId:string,quantity=5,overrides:Partial<OpsEntityMap["purchase"]>={}):OpsEntityMap["purchase"]=>({date:"2026-11-11",vendor:"",documentType:"manual",evidenceId:null,reference:"",lines:[{itemId,quantity,unitPrice:100}],notes:"",...overrides});
const movement=(itemId:string,learnerId:string,quantity=1,kind:"issue"|"return"|"adjust"="issue"):OpsEntityMap["movement"]=>({date:"2026-11-11",itemId,learnerId,kind,quantity,reason:"Synthetic software verification"});
async function save<K extends OpsEntity>(entity:K,data:OpsEntityMap[K],id:string=randomUUID(),expectedRevision=0,user=writer,pid=project){
 await command({type:"save",entity,id,expectedRevision,data},user,randomUUID(),pid);return id;
}
async function row<K extends OpsEntity>(entity:K,id:string){const s=await read();return (s[({program:"programs",learner:"learners",enrollment:"enrollments",item:"items",purchase:"purchases",movement:"movements"} as const)[entity]] as unknown as {id:string;revision:number;data:OpsEntityMap[K]}[]).find(r=>r.id===id)!;}
async function enrollment(programId:string,learnerId:string,status:"active"|"waitlisted"|"withdrawn"="active",id:string=randomUUID(),revision=0){return save("enrollment",{programId,learnerId,assignedFrom:"",assignedTo:"",status,notes:""},id,revision);}

beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create role ops_fixture_migrator nologin nosuperuser createrole noinherit nobypassrls;
 grant create on database postgres to ops_fixture_migrator;alter schema public owner to ops_fixture_migrator;
 create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant usage on schema auth to ops_fixture_migrator with grant option;
 grant references on auth.users to ops_fixture_migrator;
 create schema storage authorization ops_fixture_migrator;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));
 alter table storage.buckets owner to ops_fixture_migrator;alter table storage.objects owner to ops_fixture_migrator;
 alter table storage.objects enable row level security;
 grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;
 set createrole_self_grant='';set role ops_fixture_migrator;
 create schema portal_private;grant usage on schema public,portal_private to authenticated;
 create table public.portal_projects(id uuid primary key,name text);
 create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));
 alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;
 create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));
 alter default privileges in schema public,portal_private grant execute on functions to service_role;`);
 const base=readdirSync("supabase/migrations").filter(n=>/^\d{14}_protected_foundation_library.sql$/.test(n));expect(base).toHaveLength(1);
 await db.exec(readFileSync("supabase/migrations/"+base[0],"utf8"));
 const canonical=readdirSync("supabase/migrations").filter(n=>/^\d{14}_operations_ledger.sql$/.test(n));
 const draft=canonical.length===0&&process.env.OPS_LEDGER_DRAFT_TEST==="1"&&!process.env.CI&&!process.env.GITHUB_ACTIONS;
 expect(canonical.length===1||draft,"Canonical operations migration required unless explicit local OPS_LEDGER_DRAFT_TEST=1").toBe(true);
 await db.exec(readFileSync(draft?"supabase/operations_ledger.draft.sql":"supabase/migrations/"+canonical[0],"utf8"));
 await db.exec("reset role");
 await db.exec(`insert into auth.users(id) values('${owner}'),('${writer}'),('${teacher}'),('${outsider}');
 insert into public.portal_projects values('${project}','Synthetic one'),('${other}','Synthetic two');
 insert into public.portal_memberships values('${project}','${owner}','coordinator'),('${project}','${writer}','developer'),('${project}','${teacher}','reviewer'),('${other}','${owner}','coordinator');
 insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}'),('${project}','${writer}',false,'${owner}'),('${other}','${owner}',true,'${owner}');`);
},20000);
beforeEach(async()=>{await db.exec("delete from public.portal_operations_audit;delete from public.portal_operations_requests;delete from public.portal_operations_records;");});
afterAll(async()=>{await db?.close();});

it("checks actual operator membership and actor, denies raw tables and helper grants",async()=>{
 await expect(read(teacher)).rejects.toMatchObject({code:"42501"});await expect(read(outsider)).rejects.toMatchObject({code:"42501"});
 await expect(read(writer,project,owner)).rejects.toMatchObject({code:"42501"});
 await expect(actor(writer,"select * from public.portal_operations_records")).rejects.toMatchObject({code:"42501"});
 await expect(actor(writer,"select portal_private.ops_stock_valid($1::uuid)",[project])).rejects.toMatchObject({code:"42501"});
 const privileges=(await db.query<{anon:boolean;service:boolean;authenticated:boolean;direct:boolean;bypass:boolean}>(`select has_function_privilege('anon','public.portal_operations_command(uuid,uuid,uuid,jsonb)','execute') anon,has_function_privilege('service_role','public.portal_operations_read(uuid,uuid)','execute') service,has_function_privilege('authenticated','public.portal_operations_read(uuid,uuid)','execute') authenticated,has_table_privilege('authenticated','public.portal_operations_audit','select') direct,(select rolbypassrls from pg_roles where rolname='portal_foundation_executor') bypass`)).rows[0];
 expect(privileges).toEqual({anon:false,service:false,authenticated:true,direct:false,bypass:false});
 expect((await read()).programs).toEqual([]);
});

it("imports preserved source IDs once without overwriting edited programs or merging same names",async()=>{
 const data=[program({sourceId:"program-synthetic-a"}),program({sourceId:"program-synthetic-b",weekday:2})];
 expect((await command({type:"importPrograms",programs:data})).importedCount).toBe(2);
 const first=(await read()).programs[0];await save("program",{...first.data,title:"Operator revised"},first.id,1);
 expect((await command({type:"importPrograms",programs:data})).importedCount).toBe(0);
 expect((await read()).programs.find(p=>p.id===first.id)?.data.title).toBe("Operator revised");
 await expect(command({type:"importPrograms",programs:[...data,data[0]]})).rejects.toMatchObject({code:"22023"});
 expect((await read()).programs).toHaveLength(2);
 await expect(save("program",{...first.data,sourceId:"replacement"},first.id,2)).rejects.toMatchObject({code:"23514"});
});

it("CAS, exact-body replay and immutable audit preserve prior program versions",async()=>{
 const id=randomUUID(),request=randomUUID();const value={type:"save",entity:"program",id,expectedRevision:0,data:program()} satisfies OpsCommand;
 const receipt=await command(value,writer,request);expect(receipt.revision).toBe(1);
 await save("program",program({title:"Revised"}),id,1);
 expect(await command(value,writer,request)).toEqual(receipt);
 await expect(command({...value,data:program({title:"Changed request"})},writer,request)).rejects.toMatchObject({code:"40001"});
 await expect(command(value,owner,request)).rejects.toMatchObject({code:"40001"});
 await expect(save("program",program({title:"Stale"}),id,1)).rejects.toMatchObject({code:"40001"});
 const audit=(await db.query<{revision:number;title:string}>("select revision,data->>'title' title from public.portal_operations_audit where id=$1 order by revision",[id])).rows;
 expect(audit).toEqual([{revision:1,title:"Synthetic program"},{revision:2,title:"Revised"}]);
 await expect(actor(writer,"update public.portal_operations_audit set data='{}'::jsonb")).rejects.toMatchObject({code:"42501"});
});

it("assigns immutable institution IDs without treating identical names as the same person",async()=>{
 const a=await save("learner",learner()),b=await save("learner",learner());
 const saved=await row("learner",a),second=await row("learner",b);
 expect(saved.data.institutionNumber).toMatch(/^HSL-[a-f0-9]{32}$/);
 expect(second.data.institutionNumber).not.toBe(saved.data.institutionNumber);
 await expect(save("learner",learner({institutionNumber:"client-assigned"}))).rejects.toMatchObject({code:"23514"});
 await expect(save("learner",{...saved.data,institutionNumber:second.data.institutionNumber},a,1)).rejects.toMatchObject({code:"23514"});
 await save("learner",{...saved.data,phone:"010-synthetic",name:"Changed synthetic"},a,1);
 expect((await row("learner",a)).data.name).toBe("Changed synthetic");
});

it("validates references and capacity without fake completion calculations",async()=>{
 const p=await save("program",program({capacity:1})),a=await save("learner",learner()),b=await save("learner",learner());
 const assigned=await enrollment(p,a);await expect(enrollment(p,b)).rejects.toMatchObject({code:"23514"});
 await expect(enrollment(p,a)).rejects.toMatchObject({code:"23514"});
 await enrollment(p,b,"waitlisted");
 await enrollment(p,a,"withdrawn",assigned,1);await enrollment(p,b);
 const changed=await row("program",p);
 await expect(save("program",{...changed.data,active:false},p,1).then(()=>enrollment(p,a))).rejects.toMatchObject({code:"23514"});
 await expect(enrollment(randomUUID(),a)).rejects.toMatchObject({code:"23514"});
 const foreign=await save("program",program(),randomUUID(),0,owner,other);
 await expect(enrollment(foreign,a)).rejects.toMatchObject({code:"23514"});
 await expect(command({type:"save",entity:"enrollment",id:randomUUID(),expectedRevision:0,data:{programId:p,learnerId:a,assignedFrom:"",assignedTo:"",status:"completed",notes:""}})).rejects.toMatchObject({code:"22023"});
});

it("receipt edits and issues recompute stock atomically and retain original audit amounts",async()=>{
 const stock=await save("item",item()),person=await save("learner",learner()),paid=await save("purchase",purchase(stock,5));
 await save("movement",movement(stock,person,3));
 await expect(save("purchase",purchase(stock,2),paid,1)).rejects.toMatchObject({code:"23514"});
 expect((await row("purchase",paid)).revision).toBe(1);
 await save("purchase",purchase(stock,5,{vendor:"Corrected vendor"}),paid,1);
 await expect(save("movement",movement(stock,person,3))).rejects.toMatchObject({code:"23514"});
 await expect(save("movement",{...movement(stock,person),learnerId:null})).rejects.toMatchObject({code:"22023"});
 await expect(save("purchase",purchase(stock,2,{evidenceId:randomUUID()}))).rejects.toMatchObject({code:"23514"});
 expect((await db.query<{count:number}>("select count(*)::integer count from public.portal_operations_audit where id=$1",[paid])).rows[0].count).toBe(2);
});

it("preserves repeated receipt items with different integer prices and sums quantities without rounding",async()=>{
 const stock=await save("item",item()),person=await save("learner",learner());
 const paid=await save("purchase",purchase(stock,1,{lines:[{itemId:stock,quantity:1,unitPrice:100},{itemId:stock,quantity:1,unitPrice:101}]}));
 let stored=(await row("purchase",paid)).data;
 expect(stored.lines.reduce((sum,line)=>sum+line.quantity*line.unitPrice,0)).toBe(201);
 expect(stored.lines.reduce((sum,line)=>sum+line.quantity,0)).toBe(2);
 await save("movement",movement(stock,person,2));
 await expect(save("movement",movement(stock,person,1))).rejects.toMatchObject({code:"23514"});
 await expect(save("purchase",purchase(stock,1),paid,1)).rejects.toMatchObject({code:"23514"});
 await save("purchase",purchase(stock,1,{lines:[{itemId:stock,quantity:1,unitPrice:100},{itemId:stock,quantity:1,unitPrice:109}]}),paid,1);
 stored=(await row("purchase",paid)).data;
 expect(stored.lines.reduce((sum,line)=>sum+line.quantity*line.unitPrice,0)).toBe(209);
 const original=(await db.query<{data:{lines:{unitPrice:number}[]}}>("select data from public.portal_operations_audit where id=$1 and revision=1",[paid])).rows[0].data;
 expect(original.lines.map(line=>line.unitPrice)).toEqual([100,101]);
});

it("loan returns cannot exceed learner borrowing and cannot be disguised by changing item kind",async()=>{
 const stock=await save("item",item({kind:"loan"})),a=await save("learner",learner()),b=await save("learner",learner());
 await save("purchase",purchase(stock,5));const issue=await save("movement",movement(stock,a,2));
 await expect(save("movement",movement(stock,b,1,"return"))).rejects.toMatchObject({code:"23514"});
 await save("movement",movement(stock,a,1,"return"));
 await expect(save("movement",movement(stock,a,2,"return"))).rejects.toMatchObject({code:"23514"});
 await expect(save("movement",movement(stock,a,1),issue,1).then(()=>save("movement",movement(stock,a,1,"return")))).rejects.toMatchObject({code:"23514"});
 await expect(save("item",item({kind:"consumable"}),stock,1)).rejects.toMatchObject({code:"23514"});
});

it("allows returns and historical receipt corrections after a learner or item is made inactive",async()=>{
 const stock=await save("item",item({kind:"loan"})),person=await save("learner",learner());
 const paid=await save("purchase",purchase(stock,3));await save("movement",movement(stock,person,1));
 const pupil=await row("learner",person);await save("learner",{...pupil.data,status:"inactive"},person,1);
 await save("item",item({kind:"loan",active:false}),stock,1);
 await save("movement",movement(stock,person,1,"return"));
 await save("purchase",purchase(stock,3,{vendor:"Historical correction"}),paid,1);
 await expect(save("movement",movement(stock,person,1))).rejects.toMatchObject({code:"23514"});
 expect((await row("purchase",paid)).data.vendor).toBe("Historical correction");
});

it("rejects malformed/null/extra fields, dates, unsafe currency and ungrounded adjustments",async()=>{
 for(const data of [program({capacity:0}),program({sessionDates:["2026-02-30"],scheduleMode:"specific_dates"}),{...program(),active:null},{...program(),claimedAdmin:true},program({startTime:"24:00"})]){
  await expect(command({type:"save",entity:"program",id:randomUUID(),expectedRevision:0,data})).rejects.toMatchObject({code:"22023"});
 }
 const stock=await save("item",item()),a=await save("learner",learner());
 await expect(save("purchase",purchase(stock,1000000,{lines:[{itemId:stock,quantity:1000000,unitPrice:10000000000}]}))).rejects.toMatchObject({code:"22023"});
 await expect(save("movement",{...movement(stock,a,1,"adjust"),reason:""})).rejects.toMatchObject({code:"22023"});
 await expect(save("movement",movement(stock,a,-1,"adjust"))).rejects.toMatchObject({code:"23514"});
 expect((await read()).movements).toEqual([]);
});

it("checks authority before replaying a formerly acknowledged request",async()=>{
 const id=randomUUID(),request=randomUUID(),value={type:"save",entity:"program",id,expectedRevision:0,data:program()};
 await command(value,writer,request);
 await db.query("delete from public.portal_foundation_operators where project_id=$1 and user_id=$2",[project,writer]);
 try{await expect(command(value,writer,request)).rejects.toMatchObject({code:"42501"});await expect(read()).rejects.toMatchObject({code:"42501"});}
 finally{await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values($1,$2,false,$3)",[project,writer,owner]);}
});
