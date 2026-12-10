/** Isolated PostgreSQL 17 inventory verification with synthetic records only.
 * No external database URL or network connection is accepted by this harness.
 */
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { verifyInventoryRestore } from "./inventory-restore-drill.mjs";
import { verifyOrderReceipts } from "./inventory-order-receipts-postgres.mjs";
import { verifyLibraryCatalog, verifyLibraryCirculation } from "./library-circulation-postgres.mjs";
import { verifyAddedBookDeletion } from "./library-added-book-delete-postgres.mjs";

if (process.env.HWASUN_INVENTORY_PG_TEST !== "1") throw new Error("Explicit synthetic-only HWASUN_INVENTORY_PG_TEST=1 is required");
const container = "hwasun-inventory-pg", taskLabel = "smart-inventory-qr";
const image = "postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994";
const executor = "portal_foundation_executor", suffix = randomUUID().replaceAll("-", "");
const database = `inventory_fake_${suffix}`, runner = `inventory_migrate_${suffix}`, authOwner = `inventory_auth_${suffix}`;
const owner = "b1000000-0000-4000-8000-000000000001", manager = "b1000000-0000-4000-8000-000000000002", viewer = "b1000000-0000-4000-8000-000000000003";
const project = "b2000000-0000-4000-8000-000000000001";
const env = { ...process.env }, children = new Set();
for (const name of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[name];
function launch(args, input) {
  const child = spawn("docker", ["--host=unix:///var/run/docker.sock", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  children.add(child); const state = { child, output: "", error: "", done: null };
  child.stdout.on("data", value => state.output += value); child.stderr.on("data", value => state.error += value);
  state.done = new Promise((resolve, reject) => {
    child.on("error", error => { children.delete(child); reject(error); });
    child.on("close", code => { children.delete(child); resolve({ code, output: state.output, error: state.error }); });
  });
  if (input !== undefined) child.stdin.end(input); return state;
}
function psql(sql, db = database, user = "postgres") {
  return launch(["exec", "-e", "PGOPTIONS=-c statement_timeout=15000 -c idle_in_transaction_session_timeout=15000", "-i", container, "psql", "-X", "-qAt", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-P", "pager=off"], sql);
}
async function run(sql, db = database, user = "postgres") {
  const result = await psql(sql, db, user).done; assert.equal(result.code, 0, result.error || result.output); assert.doesNotMatch(result.error, /WARNING/); return result.output.trim();
}
const q = value => "'" + value.replaceAll("'", "''") + "'";
const auth = (actor = owner, app = "inventory-fixture") => `set role authenticated;select set_config('request.jwt.claim.sub',${q(actor)},false);set application_name=${q(app)};`;
const rpc = (name, command, request = randomUUID(), actor = owner, projectId = project) => `select public.${name}('${projectId}','${actor}','${request}',${q(JSON.stringify(command))}::jsonb);`;
const inventorySQL = (command, request = randomUUID(), actor = owner) => rpc("portal_inventory_command_v1", command, request, actor);
const fieldSQL = (command, request = randomUUID(), actor = owner) => rpc("portal_inventory_field_command_v1", command, request, actor);
const expirySQL = (command,request) => rpc("portal_inventory_expiry_command_v1",command,request);
async function executeField(command,request=randomUUID(),actor=owner){return json(await run(auth(actor)+fieldSQL(command,request,actor)));}
const opsSQL = command => rpc("portal_operations_command", command);
const json = output => JSON.parse(output.split("\n").find(line => line.startsWith("{")));
async function execute(command, request = randomUUID(), actor = owner) { return json(await run(auth(actor) + rpc("portal_inventory_command_v1", command, request, actor))); }
async function snapshot() { return json(await run(auth() + `select public.portal_inventory_read_v1('${project}','${owner}');`)); }
async function operations() { return json(await run(auth() + `select public.portal_operations_read('${project}','${owner}');`)); }
async function rejects(sql, state) { const result = await psql(sql).done; assert.equal(result.code, 3, result.output || result.error); assert.match(result.error, new RegExp(state)); return result; }
async function until(check, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error(message);
}
async function ready(connection, marker) { await until(() => connection.output.includes(marker) || connection.error, "PostgreSQL holder did not become ready"); assert.equal(connection.error, ""); }
async function waitLock(app, connection) {
  await until(async () => (await run(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name=${q(app)}`, "postgres")) === "Lock" || connection.error, "Independent inventory lock was not observed"); assert.equal(connection.error, "");
}
function migration(name, flag) {
  const matches = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(value => new RegExp("^\\d{14}_" + name + "\\.sql$").test(value));
  const draft = matches.length === 0 && !!flag && process.env[flag] === "1" && !process.env.CI && !process.env.GITHUB_ACTIONS;
  assert.ok(matches.length === 1 || draft, `Canonical ${name} migration required outside explicit local draft testing`);
  return readFileSync(draft ? new URL(`../supabase/${name}.draft.sql`, import.meta.url) : new URL("../supabase/migrations/" + matches[0], import.meta.url), "utf8");
}
const item = () => ({name:"SYNTHETIC_INVENTORY_STOCK",spec:"A4",unit:"개",kind:"consumable",location:"Synthetic shelf",minimumQuantity:0,active:true,notes:""});
const intake = (id,itemId,quantity=1) => ({type:"receive",id,date:"2026-11-12",vendor:"Synthetic vendor",documentType:"manual",evidenceId:null,reference:"",notes:"",lines:[{itemId,expectedItemRevision:0,item:item(),category:"사무용품",quantity,unitPrice:null}]});
const dispatch = (id,itemId,token,quantity=1) => ({type:"dispatch",id,date:"2026-11-12",itemId,expectedItemRevision:1,recipientToken:token,quantity,reason:"SYNTHETIC_DISPATCH"});
async function currentStock(id){return json(await run(auth()+`select public.portal_inventory_resolve_v1('${project}','${owner}','item','${id}');`)).stock;}
async function race(commandA,commandB,{requestA=randomUUID(),requestB=randomUUID(),actorB=owner,legacy=false,field=false,queuedField=field,expiry=false,error="23514",equalReceipt=true,commandSQL}={}){
 const marker="INVENTORY_READY_"+randomUUID().replaceAll("-", ""),app="inventory-wait-"+randomUUID();
 const holderSQL=commandSQL??(expiry?expirySQL:field?fieldSQL:inventorySQL);
 const holder=psql(undefined);holder.child.stdin.write("begin;"+auth(owner,app+"-holder")+holderSQL(commandA,requestA)+`select '${marker}';\n`);
 await ready(holder,marker);
 const queuedSQL=commandSQL??(expiry?expirySQL:queuedField?fieldSQL:inventorySQL);
 const queued=psql(auth(actorB,app)+(legacy?opsSQL(commandB):queuedSQL(commandB,requestB,actorB)));
 await waitLock(app,queued);holder.child.stdin.end("commit;\n");
 const [winner,loser]=await Promise.all([holder.done,queued.done]);assert.equal(winner.code,0,winner.error);
 if(error){assert.equal(loser.code,3,loser.output||loser.error);assert.match(loser.error,new RegExp(error));}else{assert.equal(loser.code,0,loser.error);if(equalReceipt)assert.deepEqual(json(winner.output),json(loser.output));}
 return {winner,loser};
}

test("PostgreSQL 17 inventory uses non-superuser migration, immutable audit and independently serialized dispatch/replay/correction/revocation",{timeout:180000},async context=>{
 const inspected=await launch(["inspect","--format","{{json .}}",container],"").done;assert.equal(inspected.code,0,inspected.error);const info=JSON.parse(inspected.output);
 assert.equal(info.Name,"/"+container);assert.equal(info.Config.Labels?.["hwasun.task"],taskLabel);assert.equal(info.Config.Image,image);
 assert.equal(info.HostConfig.NetworkMode,"none");assert.equal(Object.keys(info.HostConfig.PortBindings??{}).length,0);assert.equal(Boolean(info.HostConfig.Privileged),false);assert.equal((info.HostConfig.Binds??[]).length,0);assert.equal((info.Mounts??[]).length,0);
 for(const option of ["rw","noexec","nosuid","nodev","size=256m"])assert.ok(info.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]?.split(",").includes(option));
 assert.match(await run("show server_version","postgres"),/^17\./);
 const guard=psql(undefined,"postgres");guard.child.stdin.write("select pg_try_advisory_lock(193720714,12112027);select 'INVENTORY_GUARD_READY';\n");let createdRoles=false,createdDatabase=false;
 try{
  await ready(guard,"INVENTORY_GUARD_READY");assert.equal(guard.output.split("\n")[0],"t","Another test owns this isolated fixture");
  assert.equal(await run(`select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','${executor}','portal_document_executor','portal_leave_executor')`,"postgres"),"0");
  await run(`begin;create role anon nologin;create role authenticated nologin;create role service_role nologin;create role ${runner} login nosuperuser createrole noinherit nobypassrls;create role ${authOwner} nologin nosuperuser noinherit nobypassrls;commit;`,"postgres");createdRoles=true;
  await run(`create database ${database} owner ${runner};`,"postgres");createdDatabase=true;
  await run(`create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean not null default false,encrypted_password text);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;alter schema auth owner to ${authOwner};alter table auth.users owner to ${authOwner};alter table auth.users enable row level security;alter function auth.uid() owner to ${authOwner};grant usage on schema auth to authenticated;grant usage on schema auth to ${runner} with grant option;grant references,select on auth.users to ${runner} with grant option;create schema storage authorization ${runner};create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner_id text,metadata jsonb,unique(bucket_id,name));alter table storage.buckets owner to ${runner};alter table storage.objects owner to ${runner};alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
  await run(`create schema portal_private;grant usage on schema public,portal_private to authenticated;create table public.portal_projects(id uuid primary key,name text);create table public.portal_memberships(project_id uuid references public.portal_projects(id),user_id uuid references auth.users(id),role text,primary key(project_id,user_id));alter table public.portal_memberships enable row level security;grant select on public.portal_memberships to authenticated;create policy self_membership on public.portal_memberships for select to authenticated using(user_id=(select auth.uid()));alter default privileges in schema public,portal_private grant execute on functions to service_role;set createrole_self_grant='';${migration("protected_foundation_library")}`,database,runner);
  // This pre-existing prerequisite creates an Auth-owned policy. Install it
  // through the fixture Auth owner boundary; inventory itself never owns Auth.
  await run(migration("foundation_member_enrollment"));
  for(const name of ["actual_document_library","operations_ledger","leave_service","leave_hourly_approvals","people_directory","people_api_timeout","account_access","people_lifecycle"]){
   if(name==="leave_service"){
    // The old v1 migration runs ACL statements after transferring ownership.
    // Its known 01006/01007 warnings precede the v2 retirement; new inventory SQL
    // is still required to complete with no warnings under this same runner.
    const legacy=await psql(migration(name),database,runner).done;assert.equal(legacy.code,0,legacy.error);
    assert.doesNotMatch(legacy.error.replace(/WARNING:  0100[67]: (?:no privileges could be revoked|no privileges were granted) for "leave_[a-z_]+"\nLOCATION:  restrict_and_check_grant, aclchk.c:\d+\n/g,""),/WARNING|ERROR/);
   }else await run(migration(name),database,runner);
  }
  await run(`revoke grant option for usage on schema auth from ${runner} cascade;revoke usage on schema auth from ${executor};`);
  await run(migration("account_auth_lookup"),database,runner);await run(migration("hr_leave_travel"),database,runner);
  assert.equal(await run(`select has_schema_privilege('${executor}','auth','usage')`),"f");
  assert.equal(await run(`select has_column_privilege('${executor}','auth.users','encrypted_password','select')`),"f");
  await run(`insert into auth.users(id,email,email_confirmed_at) values('${owner}','synthetic-owner@example.invalid',statement_timestamp()),('${manager}','synthetic-manager@example.invalid',statement_timestamp()),('${viewer}','synthetic-viewer@example.invalid',statement_timestamp());insert into public.portal_projects values('${project}','SYNTHETIC_INVENTORY_PROJECT');insert into public.portal_memberships values('${project}','${owner}','coordinator');insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${project}','${owner}',true,'${owner}');insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by) values('${project}','${manager}','SYNTHETIC_INVENTORY_MANAGER','staff','active',null,jsonb_set(jsonb_set(portal_private.access_none(),'{inventory}','{"read":true,"write":true,"delete":false}'),'{learners,read}','true'),1,'${owner}');`);
  const secondProject=randomUUID();
  await run(`insert into public.portal_projects values('${secondProject}','SYNTHETIC_SECOND_WAREHOUSE');insert into public.portal_memberships values('${secondProject}','${owner}','coordinator');insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values('${secondProject}','${owner}',true,'${owner}');`);
  // Read-only compatibility fixture from independently applied operator PR SQL.
  for(const name of ["operator_appointments","operator_leave_actor_compatibility"]){
   const canonical=readdirSync(new URL("../supabase/migrations/",import.meta.url)).filter(n=>n.endsWith(`_${name}.sql`));
   if(canonical.length===1)await run(migration(name),database,runner);
   else if(process.env.INVENTORY_OPERATOR_MIGRATION_DIR){const file=readdirSync(process.env.INVENTORY_OPERATOR_MIGRATION_DIR).find(n=>n.endsWith(`_${name}.sql`));assert.ok(file,`Missing ${name}`);await run(readFileSync(`${process.env.INVENTORY_OPERATOR_MIGRATION_DIR}/${file}`,"utf8"),database,runner);}
  }
  await run("create publication supabase_realtime;",database,runner);
  const sql=migration("smart_inventory");context.diagnostic("Inventory migration SHA256: "+createHash("sha256").update(sql).digest("hex"));await run(sql,database,runner);
  const freeze=migration("smart_inventory_void_freeze");context.diagnostic("Inventory freeze migration SHA256: "+createHash("sha256").update(freeze).digest("hex"));await run(freeze,database,runner);
  const fields=migration("inventory_field_operations");context.diagnostic("Inventory field migration SHA256: "+createHash("sha256").update(fields).digest("hex"));await run(fields,database,runner);
  const quarterly=migration("inventory_catalog_quarterly");
  context.diagnostic("Inventory catalog and quarterly migration SHA256: "+createHash("sha256").update(quarterly).digest("hex"));
  await run(quarterly,database,runner);
  const numbering=migration("inventory_item_numbers_reorders");
  context.diagnostic("Inventory product numbers and reorders migration SHA256: "+createHash("sha256").update(numbering).digest("hex"));
  await run(numbering,database,runner);
  await run(migration("inventory_order_receipt_guard"),database,runner);
  await run(migration("inventory_order_closures"),database,runner);
  await run(migration("inventory_transaction_line_corrections"),database,runner);
  await run(migration("inventory_category_group_moves"),database,runner);
  await run(migration("inventory_stock_expiries"),database,runner);
  await run(migration("inventory_audit_methods"),database,runner);
  await run(migration("inventory_dispatch_review"),database,runner);
  await run(migration("inventory_project_read_plans"),database,runner);
  await run(migration("inventory_quick_receive_names"),database,runner);
  await run(migration("inventory_item_purposes"),database,runner);
  await run(migration("inventory_dispatch_roster"),database,runner);
  await run(migration("inventory_quick_item_rename"),database,runner);
  await run(migration("inventory_item_supports"),database,runner);
  await run(migration("library_circulation"),database,runner);
  await run(migration("library_barcode_scope"),database,runner);
  await run(migration("library_shelf_walk"),database,runner);
  assert.equal(await run("select string_agg(tablename,',') from pg_publication_tables where pubname='supabase_realtime'"),"portal_inventory_revisions");
  assert.equal(await run(`select rolcanlogin or rolsuper or rolbypassrls from pg_roles where rolname='${executor}'`),"f");
  assert.equal(await run(`select count(*) from pg_auth_members where roleid='${executor}'::regrole and member='${runner}'::regrole and (set_option or inherit_option)`),"0");
  const acl=JSON.parse(await run(`select json_agg(json_build_object('name',p.proname,'anon',has_function_privilege('anon',p.oid,'execute'),'service',has_function_privilege('service_role',p.oid,'execute'),'public',exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0),'grantable',has_function_privilege('authenticated',p.oid,'execute with grant option'))) from pg_proc p where left(p.proname,10)='inventory_' or p.proname in ('portal_inventory_read_v1','portal_inventory_command_v1','portal_inventory_resolve_v1','portal_inventory_field_read_v1','portal_inventory_field_command_v1','portal_inventory_code_resolve_v1','portal_inventory_expiry_command_v1','portal_inventory_item_support_read_v1','portal_inventory_item_support_command_v1')`));
  for(const fn of acl){assert.equal(fn.anon,false,fn.name);assert.equal(fn.service,false,fn.name);assert.equal(fn.public,false,fn.name);assert.equal(fn.grantable,false,fn.name);}
  await rejects(auth(viewer)+`select public.portal_inventory_read_v1('${project}','${viewer}');`,"42501");
  await rejects(auth()+`select * from public.portal_inventory_recipient_qr;`,"42501");
  const learner=randomUUID();await run(auth()+opsSQL({type:"save",entity:"learner",id:learner,expectedRevision:0,data:{institutionNumber:"",name:"SYNTHETIC_RECIPIENT",phone:"",guardianName:"",guardianPhone:"",status:"active",notes:""}}));
  const token=(await execute({type:"issueRecipientQr",learnerId:learner,expectedRevision:0})).qrToken;
  await verifyLibraryCirculation({ context, project, secondProject, owner, manager, viewer, learner, token,
    auth, rpc, q, run, json, rejects, race });
  // Upgrade with real pre-existing quick and imported copies in the synthetic catalogue.
  await run(migration("library_catalog_sort_info"),database,runner);
  await verifyLibraryCatalog({context, project, secondProject, owner, manager, viewer, learner, auth, rpc, q, run, json, rejects});
  await run(migration("library_added_book_delete"),database,runner);
  await verifyAddedBookDeletion({context,project,secondProject,owner,manager,viewer,learner,auth,rpc,q,run,json,rejects,race});

  // Two real sessions contend for one remaining unit. Observe the wait before
  // releasing the holder; a second accepted dispatch would make stock negative.
  const itemId=randomUUID(),purchaseId=randomUUID();await execute(intake(purchaseId,itemId));
  const issueId=randomUUID();await race(dispatch(issueId,itemId,token),dispatch(randomUUID(),itemId,token));assert.equal(await currentStock(itemId),0);
  assert.equal(await run(`select count(*) from public.portal_operations_records where project_id='${project}' and entity='movement' and data->>'itemId'='${itemId}'`),"1");

  // A roster selection and a QR scan share the same balance check and project lock.
  const mixedItem = randomUUID();
  await execute(intake(randomUUID(),mixedItem));
  const rosterDispatch = {type:"dispatch",id:randomUUID(),date:"2026-11-12",itemId:mixedItem,
    expectedItemRevision:1,recipientId:learner,quantity:1,reason:"SYNTHETIC_ROSTER"};
  await race(rosterDispatch,dispatch(randomUUID(),mixedItem,token));
  assert.equal(await currentStock(mixedItem),0);

  // Same request arriving on another connection returns the original receipt,
  // including unknown price metadata, without writing another intake or audit.
  const replayItem=randomUUID(),replayPurchase=randomUUID(),request=randomUUID(),same=intake(replayPurchase,replayItem,2);
  await race(same,same,{requestA:request,requestB:request,error:null});assert.equal(await currentStock(replayItem),2);
  assert.equal(await run(`select count(*) from public.portal_inventory_audit where request_id='${request}'`),"2");

  const cancel={type:"cancel",entity:"movement",id:issueId,expectedRevision:1,reason:"SYNTHETIC_CANCEL"};
  await race(cancel,cancel,{error:"40001"});assert.equal(await currentStock(itemId),1);
  assert.equal((await snapshot()).transactions.find(t=>t.record.id===issueId).voided,true);
  assert.equal((await operations()).movements.some(t=>t.id===issueId),false);
  await rejects(auth()+opsSQL({type:"save",entity:"movement",id:issueId,expectedRevision:2,data:{date:"2026-11-12",itemId,learnerId:learner,kind:"issue",quantity:1,reason:"SYNTHETIC_DISPATCH"}}),"23514");

  // Legacy operations writers take the same project lock and stock validator.
  const legacyItem=randomUUID();await execute(intake(randomUUID(),legacyItem));
  await race(dispatch(randomUUID(),legacyItem,token),{type:"save",entity:"movement",id:randomUUID(),expectedRevision:0,data:{date:"2026-11-12",itemId:legacyItem,learnerId:learner,kind:"issue",quantity:1,reason:"SYNTHETIC_LEGACY"}},{legacy:true});assert.equal(await currentStock(legacyItem),0);

  // A concurrent correction uses CAS after waiting rather than overwriting the
  // first corrected quantity with a stale view of the same receipt revision.
  const correctionA={type:"correctQuantity",entity:"purchase",id:replayPurchase,expectedRevision:1,lineIndex:0,quantity:3,reason:"SYNTHETIC_CORRECTION"};
  await race(correctionA,{...correctionA,quantity:4},{error:"40001"});assert.equal(await currentStock(replayItem),3);


  // Field actions use the same project lock as the existing inventory ledger.
  // Competing aliases cannot identify two items, including after retirement.
  const labelItemA=randomUUID(),labelItemB=randomUUID();await execute(intake(randomUUID(),labelItemA,2));await execute(intake(randomUUID(),labelItemB,2));
  const labelA={type:"saveLabel",id:randomUUID(),itemId:labelItemA,expectedRevision:0,expectedItemRevision:1,kind:"barcode",value:"000SYNTHETIC_LABEL_RACE"};
  const labelB={...labelA,id:randomUUID(),itemId:labelItemB};
  await race(labelA,labelB,{field:true,error:"40001"});
  assert.equal(await run(`select count(*) from public.portal_inventory_label_codes where project_id='${project}' and value='000SYNTHETIC_LABEL_RACE'`),"1");
  const editA={...labelA,expectedRevision:1,value:"SYNTHETIC_NEW_LABEL_A"};await race(editA,{...editA,value:"SYNTHETIC_NEW_LABEL_B"},{field:true,error:"40001"});
  await rejects(auth()+`select public.portal_inventory_code_resolve_v1('${project}','${owner}','000SYNTHETIC_LABEL_RACE');`,"22023");
  await rejects(auth()+fieldSQL({...labelB,value:"000SYNTHETIC_LABEL_RACE"}),"40001");

  // Presence checks are append-only server times, never stock adjustments.
  const inspect={type:"inspect",id:randomUUID(),itemId:labelItemA,expectedItemRevision:1},inspectRequest=randomUUID();
  await race(inspect,inspect,{field:true,requestA:inspectRequest,requestB:inspectRequest,error:null});
  assert.equal(await currentStock(labelItemA),2);
  assert.equal(await run(`select count(*) from public.portal_inventory_inspections where request_id='${inspectRequest}'`),"1");

  // Two new-item drafts claiming the same scanned code serialize; only one
  // receipt, master and binding commit. The losing draft leaves no partial row.
  const quickItemA=randomUUID(),quickItemB=randomUUID();
  const quickA={type:"quickReceive",id:randomUUID(),date:"2026-11-13",notes:"SYNTHETIC_QUICK_RACE",lines:[{itemId:quickItemA,expectedItemRevision:0,item:item(),category:"기타",quantity:1,unitPrice:null,code:"000SYNTHETIC_QUICK_RACE",kind:"barcode"}]};
  const quickB={...quickA,id:randomUUID(),lines:[{...quickA.lines[0],itemId:quickItemB}]};
  await race(quickA,quickB,{field:true,error:"40001"});assert.equal(await currentStock(quickItemA),1);
  assert.equal(await run(`select count(*) from public.portal_operations_records where project_id='${project}' and entity='item' and id='${quickItemB}'`),"0");
  assert.equal(await run(`select count(*) from public.portal_inventory_label_codes where project_id='${project}' and value='000SYNTHETIC_QUICK_RACE'`),"1");
  for(const table of ["labels","label_codes","inspections","field_audit","groups","quarterly_audits","catalog_audit","item_numbers","reorder_intents","purpose_groups","item_purposes","item_supports"])await rejects(auth()+`select * from public.portal_inventory_${table};`,"42501");
  // Two operators can review the same product name on separate devices. The
  // second stale receipt must roll back its quantity as well as its rename.
  const restockLine={...quickA.lines[0],item:null,expectedItemRevision:1,correctedName:"SYNTHETIC_REVIEWED_ONE"};
  const restock={...quickA,id:randomUUID(),lines:[restockLine]};
  const competing={...restock,id:randomUUID(),lines:[{...restockLine,correctedName:"SYNTHETIC_REVIEWED_TWO"}]};
  const renameRequest=randomUUID();
  await race(restock,competing,{field:true,requestA:renameRequest,error:"40001"});
  await executeField(restock,renameRequest);
  assert.equal(await currentStock(quickItemA),quickA.lines[0].quantity+restockLine.quantity);
  assert.equal(await run(`select data->>'name' from public.portal_operations_records where project_id='${project}' and entity='item' and id='${quickItemA}';`),restockLine.correctedName);
  const formalize = {type:"formalizeQuickItem",id:quickItemA,expectedInventoryRevision:(await snapshot()).revision};
  const purposeSQL = (value,request) => rpc("portal_inventory_purpose_command_v1",value,request);
  await race(formalize,formalize,{commandSQL:purposeSQL,error:"40001"});
  const origin = await run(`select quick_purchase_id::text from public.portal_inventory_item_purposes where project_id='${project}' and item_id='${quickItemA}' and formalized_at is not null;`);
  assert.equal(origin,quickA.id);

  // A real dispatch wins while a quarterly count waits. The stale count must
  // neither restore the dispatched unit nor record a completed inspection.
  const quarterlyItem=randomUUID();
  await execute(intake(randomUUID(),quarterlyItem,3));
  const catalog=async()=>json(await run(auth()+`select public.portal_inventory_field_read_v1('${project}','${owner}',true);`));
  const period=json(await run("select json_build_object('year',extract(year from now() at time zone 'Asia/Seoul'),'quarter',extract(quarter from now() at time zone 'Asia/Seoul'));"));
  const beforeCount=await catalog();
  const count={type:"quarterAudit",id:randomUUID(),itemId:quarterlyItem,...period,bookQuantity:3,countedQuantity:1,
    auditScope:"quarter",method:"scan",presenceOnly:false,code:"hwasun:inventory:v1:item:"+project+":"+quarterlyItem,
    location:"SYNTHETIC_AUDIT_SHELF",reason:"SYNTHETIC_RECOUNT",expectedItemRevision:1,expectedInventoryRevision:beforeCount.revision};
  await race(dispatch(randomUUID(),quarterlyItem,token),count,{queuedField:true,error:"40001"});
  assert.equal(await currentStock(quarterlyItem),2);
  const afterDispatch=await catalog();
  assert.equal(afterDispatch.quarterlyAudits.some(row=>row.id===count.id),false);
  // Once the count is refreshed, the same request on a second connection can
  // only replay its receipt. Exactly one adjustment and one audit are committed.
  const validCount={...count,id:randomUUID(),bookQuantity:2,expectedInventoryRevision:afterDispatch.revision};
  const countRequest=randomUUID();
  await race(validCount,validCount,{field:true,requestA:countRequest,requestB:countRequest,error:null});
  const afterAudit=await catalog();
  assert.equal(await currentStock(quarterlyItem),1);
  assert.equal(afterAudit.quarterlyAudits.filter(row=>row.itemId===quarterlyItem).length,1);
  assert.equal(afterAudit.operations.movements.filter(row=>row.data.itemId===quarterlyItem).length,
    afterDispatch.operations.movements.filter(row=>row.data.itemId===quarterlyItem).length+1);
  // Two independent staff edits of the same catalog snapshot cannot split a
  // selected item between competing locations.
  const movedItem=afterAudit.operations.items.find(row=>row.id===quarterlyItem);
  const move={type:"moveItems",id:randomUUID(),kind:"location",value:"SYNTHETIC_SHELF_ONE",expectedInventoryRevision:afterAudit.revision,
    items:[{itemId:quarterlyItem,expectedItemRevision:movedItem.revision}]};
  await race(move,{...move,id:randomUUID(),value:"SYNTHETIC_SHELF_TWO"},{field:true,error:"40001"});
  const afterMoves=await catalog();
  assert.equal(afterMoves.operations.items.find(row=>row.id===quarterlyItem).data.location,move.value);

  // A competing reparent of the same branch waits for the project writer,
  // then sees a revision conflict. Empty descendants keep their group IDs.
  const emptyCategory = randomUUID();
  for (const [value,id] of [["A > F > empty", emptyCategory], ["B >", randomUUID()], ["C >", randomUUID()]]) {
    await executeField({type:"createGroup",id,kind:"category",value,expectedInventoryRevision:(await catalog()).revision});
  }
  const reparent = {type:"moveCategoryGroup",id:randomUUID(),level:"hang",value:"A > F",newValue:"B > F",expectedInventoryRevision:(await catalog()).revision};
  await race(reparent,{...reparent,id:randomUUID(),newValue:"C > F"},{field:true,error:"40001"});
  assert.equal((await catalog()).groups.find(group=>group.id===emptyCategory).value,"B > F > empty");

  const datedItem=randomUUID(), datedPurchase=randomUUID(), datedIntake=intake(datedPurchase,datedItem,2), datedRequest=randomUUID();
  datedIntake.lines[0].expiresOn="2027-04-02";
  await race(datedIntake,datedIntake,{expiry:true,error:null,requestA:datedRequest,requestB:datedRequest});
  assert.equal(await currentStock(datedItem),2);
  const datedSnapshot=()=>run(auth()+`select public.portal_inventory_field_read_v1('${project}','${owner}',true,true,true,true);`).then(json);
  const datedState=await datedSnapshot();
  const dateEdit={type:"saveStockExpiry",id:datedItem,purchaseId:datedPurchase,lineIndex:0,expectedInventoryRevision:datedState.revision,expiresOn:"2027-04-03"};
  await race(dateEdit,{...dateEdit,expiresOn:null},{expiry:true,error:"40001"});
  assert.equal((await datedSnapshot()).stockExpiries.find(row=>row.purchaseId===datedPurchase).expiresOn,dateEdit.expiresOn);
  // Independent first registrations receive consecutive permanent numbers.
  const numA=randomUUID(),numB=randomUUID(),orderA=intake(randomUUID(),numA),orderB=intake(randomUUID(),numB);
  const beforeNumbers=await catalog();
  await race(orderA,orderB,{error:null,equalReceipt:false});
  const numbered=await catalog();
  const byId=id=>numbered.itemNumbers.find(row=>row.itemId===id);
  assert.equal(byId(numB).serial,byId(numA).serial+1);
  assert.notEqual(byId(numB).productCode,byId(numA).productCode);
  assert.equal(numbered.itemNumbers.length,beforeNumbers.itemNumbers.length+2);
  // Simultaneously replaying one receipt never consumes two identifiers.
  const replayNumberItem=randomUUID(),numberRequest=randomUUID(),registerOnce=intake(randomUUID(),replayNumberItem);
  await race(registerOnce,registerOnce,{error:null,requestA:numberRequest,requestB:numberRequest});
  const replayedNumbers=await catalog();
  assert.equal(replayedNumbers.itemNumbers.filter(row=>row.itemId===replayNumberItem).length,1);
  assert.equal(replayedNumbers.itemNumbers.find(row=>row.itemId===replayNumberItem).serial,byId(numB).serial+1);
  const reorder={type:"saveReorderIntent",id:numA,expectedRevision:0,status:"planned",note:"SYNTHETIC_BUY_AGAIN"};
  await race(reorder,{...reorder,status:"hold"},{field:true,error:"40001"});
  assert.equal((await catalog()).reorderIntents.find(row=>row.itemId===numA).status,"planned");
  assert.equal(await currentStock(numA),1);

  const otherProjectSQL=command=>auth()+rpc("portal_inventory_command_v1",command,randomUUID(),owner,secondProject);
  const orderCatalog=async()=>json(await run(auth()+`select public.portal_inventory_field_read_v1('${project}','${owner}',true,true);`));
  await verifyOrderReceipts({item, execute, executeField, race, currentStock, catalog:orderCatalog,
    rejectField: (command,state)=>rejects(auth()+fieldSQL(command),state),
    reject: (command,state)=>rejects(auth()+inventorySQL(command),state),
    rejectLegacy: (command,state)=>rejects(auth()+opsSQL(command),state),
    otherProjectExecute: command=>run(otherProjectSQL(command)),
    otherProjectReject: (command,state)=>rejects(otherProjectSQL(command),state)});

  const recoveryItem=randomUUID(), recoveryRequest=randomUUID(), recoveryMovement=randomUUID();
  await execute(intake(randomUUID(),recoveryItem,2));
  await execute(dispatch(recoveryMovement,recoveryItem,token),recoveryRequest);
  const lookupSQL=actor=>`select public.portal_inventory_dispatch_lookup_v1('${project}','${actor}','${recoveryRequest}');`;
  assert.deepEqual(json(await run(auth()+lookupSQL(owner))),{projectId:project,actorId:owner,requestId:recoveryRequest,movementId:recoveryMovement});
  assert.equal(json(await run(auth(manager)+lookupSQL(manager))).movementId,null);
  await verifyInventoryRestore({ database, container, project, owner, run, launch, auth, rpc, json, q, intake, execute, context });


  // Support-source marks are project-scoped catalog metadata, including on archived items.
  const supportedItem=randomUUID(), supportReader=randomUUID();
  await execute(intake(randomUUID(),supportedItem,2));
  await run(`insert into auth.users(id,email,email_confirmed_at)
    values('${supportReader}','synthetic-support-reader@example.invalid',statement_timestamp());
    insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
    values('${project}','${supportReader}','SYNTHETIC_SUPPORT_READER','staff','active',null,
      jsonb_set(portal_private.access_none(),'{inventory,read}','true'),1,'${owner}');`);
  const readSupportSQL=(actor=owner, projectId=project) =>
    `select public.portal_inventory_item_support_read_v1('${projectId}','${actor}');`;
  const readSupport=async(actor=owner,projectId=project)=>json(await run(auth(actor)+readSupportSQL(actor,projectId)));
  const supportSQL=(command,request=randomUUID(),actor=owner,projectId=project) =>
    rpc("portal_inventory_item_support_command_v1",command,request,actor,projectId);
  const supportState=await readSupport();
  assert.deepEqual(supportState,{projectId:project,actorId:owner,revision:(await snapshot()).revision,itemSupports:[]});
  const initialItem=(await snapshot()).operations.items.find(row=>row.id===supportedItem);
  const educationOffice={kind:"educationOffice"};
  const setSupport={type:"setItemSupport",id:supportedItem,expectedInventoryRevision:supportState.revision,support:educationOffice};
  const supportRequest=randomUUID();
  const {winner:savedSupport}=await race(setSupport,setSupport,{commandSQL:supportSQL,requestA:supportRequest,requestB:supportRequest,error:null});
  assert.deepEqual(json(savedSupport.output),{contractVersion:"smart-inventory-1",projectId:project,actorId:owner,
    requestId:supportRequest,entity:"item",id:supportedItem,revision:supportState.revision+1,qrToken:null});
  const markedSupport=await readSupport(supportReader);
  assert.deepEqual(markedSupport,{...supportState,actorId:supportReader,revision:supportState.revision+1,
    itemSupports:[{itemId:supportedItem,support:educationOffice}]});
  await rejects(auth(supportReader)+supportSQL({...setSupport,expectedInventoryRevision:markedSupport.revision},randomUUID(),supportReader),"42501");
  await rejects(auth(supportReader)+readSupportSQL(supportReader,secondProject),"42501");
  await rejects(auth()+readSupportSQL(supportReader),"42501");
  const separateSupport=await readSupport(owner,secondProject);
  assert.deepEqual(separateSupport.itemSupports,[]);
  await rejects(auth()+supportSQL({...setSupport,expectedInventoryRevision:separateSupport.revision},randomUUID(),owner,secondProject),"40001");

  const customSupport={kind:"other",name:"지역 복지재단"};
  const updateSupport={...setSupport,expectedInventoryRevision:markedSupport.revision,support:customSupport};
  await rejects(auth()+supportSQL({...updateSupport,expectedInventoryRevision:supportState.revision}),"40001");
  await rejects(auth()+supportSQL(updateSupport,supportRequest),"40001");
  for (const name of ["", " 둘레 공백", "연결\n기관", "교육청", "😀".repeat(41)]) {
    await rejects(auth()+supportSQL({...updateSupport,support:{kind:"other",name}}),"22023");
  }
  const customSupportRequest=randomUUID();
  await run(auth()+supportSQL(updateSupport,customSupportRequest));
  assert.deepEqual((await readSupport()).itemSupports,[{itemId:supportedItem,support:customSupport}]);
  assert.deepEqual((await snapshot()).operations.items.find(row=>row.id===supportedItem),initialItem);
  assert.equal(await currentStock(supportedItem),2);

  await execute({type:"saveItem",id:supportedItem,expectedRevision:initialItem.revision,
    data:{...item(),active:false},category:"사무용품"});
  const archivedSupport=await readSupport();
  assert.deepEqual(archivedSupport.itemSupports,[{itemId:supportedItem,support:customSupport}]);
  assert.equal(archivedSupport.revision,(await snapshot()).revision);
  await run(auth()+supportSQL({...setSupport,expectedInventoryRevision:archivedSupport.revision,support:null}));
  assert.deepEqual((await readSupport()).itemSupports,[]);
  assert.deepEqual(json(await run(auth()+supportSQL(setSupport,supportRequest))),json(savedSupport.output));
  assert.equal(await run("select count(*) from public.portal_inventory_catalog_audit where action='setItemSupport';"),"3");
  assert.deepEqual(json(await run(`select before_data from public.portal_inventory_catalog_audit
    where request_id='${customSupportRequest}'`)),{itemId:supportedItem,support:educationOffice});

  // Authorization is rechecked after waiting for a concurrent account revoke.
  const revoker=psql(undefined),app="inventory-revoked-"+suffix;
  revoker.child.stdin.write(`begin;select pg_advisory_xact_lock(hashtextextended('${project}',0));update public.portal_access_accounts set status='revoked',revision=revision+1 where project_id='${project}' and user_id='${manager}';select 'INVENTORY_REVOKE_READY';\n`);await ready(revoker,"INVENTORY_REVOKE_READY");
  const denied=psql(auth(manager,app)+inventorySQL(dispatch(randomUUID(),replayItem,token),randomUUID(),manager));await waitLock(app,denied);
  revoker.child.stdin.end("commit;\n");const [revoked,rejected]=await Promise.all([revoker.done,denied.done]);assert.equal(revoked.code,0,revoked.error);assert.equal(rejected.code,3);assert.match(rejected.error,/42501/);assert.equal(await currentStock(replayItem),3);
  await rejects(auth()+`update public.portal_inventory_audit set reason='tampered';`,"42501");
 }finally{
  for(const child of children)if(child!==guard.child&&child.exitCode===null)child.kill("SIGTERM");
  if(createdDatabase)await run(`drop database if exists ${database} with (force);`,"postgres");
  if(createdRoles)await run(`drop role if exists ${executor};drop role if exists portal_leave_executor;drop role if exists portal_document_executor;drop role if exists ${runner};drop role if exists ${authOwner};drop role if exists anon;drop role if exists authenticated;drop role if exists service_role;`,"postgres");
  guard.child.stdin.end("select pg_advisory_unlock(193720714,12112027);\n");await guard.done;
 }
});
