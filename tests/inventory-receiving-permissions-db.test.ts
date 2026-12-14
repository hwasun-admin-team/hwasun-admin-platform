import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AccessAccount, AccessPermissions } from "../src/account-access-types";
import { parseInventoryFieldSnapshot } from "../src/smart-inventory-model";

let db: PGlite;
const project = randomUUID(), other = randomUUID();
const admin = randomUUID(), education = randomUUID(), administration = randomUUID();
const volunteer = randomUUID(), trainee = randomUUID(), instructor = randomUUID(), pending = randomUUID();
const unrelatedStaff = randomUUID(), legacyStaff = randomUUID(), unverifiedStaff = randomUUID();
const approvedEducation = randomUUID(), approvedAdministration = randomUUID();
const historicalRemoval = randomUUID(), historicalDenial = randomUUID(), suspendedStaff = randomUUID(), revokedStaff = randomUUID();
const allActors = [admin, education, administration, volunteer, trainee, instructor, pending, unrelatedStaff, legacyStaff, unverifiedStaff,
  approvedEducation, approvedAdministration, historicalRemoval, historicalDenial, suspendedStaff, revokedStaff];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create role receiving_migrator nologin nosuperuser createrole noinherit nobypassrls;
    grant create on database postgres to receiving_migrator;
    alter schema public owner to receiving_migrator;
    create schema auth authorization receiving_migrator;
    create schema storage authorization receiving_migrator;
    set session authorization receiving_migrator;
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
  const migrations = new Set([
    "collaboration_portal", "actual_document_library", "protected_foundation_library", "foundation_member_enrollment",
    "operations_ledger", "leave_service", "leave_hourly_approvals", "people_directory", "people_api_timeout",
    "account_access", "people_lifecycle", "account_auth_lookup", "hr_leave_travel", "operator_appointments",
    "operator_leave_actor_compatibility", "smart_inventory", "smart_inventory_void_freeze", "staff_directory", "staff_account_link", "leave_directory_applicant",
    "verified_signup_queue", "role_page_access", "personal_page_permissions", "individual_page_exceptions", "role_page_exceptions",
    "role_page_blocks", "personal_only_page_policy", "inventory_field_operations", "inventory_catalog_quarterly",
    "inventory_item_numbers_reorders", "inventory_order_receipt_guard", "inventory_order_closures", "inventory_transaction_line_corrections",
    "inventory_category_group_moves", "inventory_stock_expiries", "inventory_audit_methods", "inventory_dispatch_review",
    "inventory_project_read_plans", "inventory_quick_receive_names", "inventory_item_purposes", "inventory_dispatch_roster",
    "inventory_quick_item_rename", "library_circulation", "library_barcode_scope", "library_shelf_walk",
    "inventory_tester_scope", "inventory_tester_recipients", "inventory_receiving_permission",
  ]);
  for (const file of readdirSync("supabase/migrations").sort()) {
    if (!migrations.delete(file.slice(15, -4))) continue;
    if (file.endsWith("_operator_appointments.sql")) {
      await db.query("insert into auth.users (id,email,email_confirmed_at) values ($1,'synthetic-admin@example.invalid',now())", [admin]);
      await db.query("insert into public.portal_projects values ($1,'Synthetic institution'),($2,'Other institution')", [project, other]);
      await db.query("insert into public.portal_memberships (project_id,user_id,role) values ($1,$3,'coordinator'),($2,$3,'coordinator')", [project, other, admin]);
      await db.query("insert into public.portal_foundation_operators(project_id,user_id,can_approve,granted_by) values ($1,$3,true,$3),($2,$3,true,$3)", [project, other, admin]);
      await db.query("insert into public.portal_hr_roles (project_id,user_id,hr,admin) values ($1,$2,true,true)", [project,admin]);
    }
    if (file.endsWith("_inventory_receiving_permission.sql")) {
      await db.exec("set session authorization postgres");
      for (const [index, actor] of allActors.entries()) {
        if (actor === admin) continue;
        await db.query(`insert into auth.users(id,email,email_confirmed_at)
          values ($1::uuid,$2,case when $1::uuid<>$3::uuid then now() end)`, [actor, `synthetic-receiving-${index}@example.invalid`, unverifiedStaff]);
      }
      for (const [scope, code] of [[project, "hwasun"], [other, "synthetic-other"]]) {
        await accountCommand({type:"configureInstitution",expectedRevision:0,code,label:"Synthetic institution",enabled:true},admin,scope);
      }
      await approve(approvedEducation, "education");
      await approve(approvedAdministration, "admin");
      await approve(historicalDenial, "education");
      await approve(suspendedStaff, "education");
      await approve(revokedStaff, "admin");
      await db.exec("set session authorization receiving_migrator");
    }
    try { await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8")); }
    catch (error) { throw new Error(`Test database migration failed: ${file}`, { cause: error }); }
  }
  expect([...migrations]).toEqual([]);
  await db.exec("set session authorization postgres");
  await approve(historicalRemoval, "education");
  const previouslyGranted = await managedAccount(historicalRemoval, false);
  expect(previouslyGranted.permissions.inventory.receive).toBe(true);
  await saveAccount(previouslyGranted, withoutOverride(previouslyGranted.permissions));
  const history = await db.query(`select revision,data#>'{permissions,inventory,receive}' as receive from public.portal_access_audit
    where project_id=$1 and entity='account' and id=$2 order by revision`, [project,historicalRemoval]);
  expect(history.rows).toEqual([{revision:1,receive:true},{revision:2,receive:null}]);
  const denied = await managedAccount(historicalDenial, false);
  await saveAccount(denied, {...denied.permissions,inventory:{...denied.permissions.inventory,receive:false}});
  const suspended = await managedAccount(suspendedStaff, false);
  await saveAccount(suspended, suspended.permissions, {status:"suspended"});
  await accountCommand({type:"unlinkAccount",userId:revokedStaff,expectedRevision:1});

  await expect(inventorySnapshot(approvedEducation)).rejects.toMatchObject({code:"42501"});
  await db.exec("set session authorization receiving_migrator");
  const teamDefault = readdirSync("supabase/migrations").find(name => name.endsWith("_inventory_team_receiving_default.sql"));
  expect(teamDefault).toBeDefined();
  await db.exec(readFileSync(`supabase/migrations/${teamDefault}`, "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261214053922_inventory_dispatch_batch.sql", "utf8"));
  await db.exec("set session authorization postgres");
}, 90000);
afterAll(async () => db?.close());

async function asActor<T>(actor: string, query: string, args: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
    return (await tx.query<{ result: T }>(query, args)).rows[0].result;
  });
}
const accountCommand = (command: object, actor: string = admin, scope: string | null = project) => asActor<{ id: string; revision: number }>(actor,
  "select public.portal_account_command($1,$2,$3,$4) result", [scope, actor, randomUUID(), JSON.stringify(command)]);
const accountEntry = (actor: string, receiving: boolean) => asActor(actor,
  "select public.portal_account_entry($1,true,$2) result", [actor, receiving]);
const staffCommand = (command: object) => asActor(admin,
  "select public.portal_staff_directory_command($1,$2,$3,$4) result", [project, admin, randomUUID(), JSON.stringify(command)]);
const inventoryCommand = (actor: string, command: object, request = randomUUID(), scope = project, dated = false) => asActor(actor,
  `select public.${dated ? "portal_inventory_expiry_command_v1" : "portal_inventory_command_v1"}($1,$2,$3,$4) result`,
  [scope, actor, request, JSON.stringify(command)]);
const inventorySnapshot = (actor: string, scope = project) => asActor(actor,
  "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true) result", [scope, actor]);
const inventoryTeamSnapshot = (actor: string) => asActor(actor,
  "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true) result", [project, actor]);
const pages = (actor: string, scope = project) => asActor<{ allowedPages: string[]; role: string }>(actor,
  "select public.portal_role_page_read_v5($1,$2) result", [scope, actor]);
const item = {name:"Synthetic paper",spec:"A4",unit:"권",kind:"consumable",location:"Synthetic shelf",minimumQuantity:0,active:true,notes:""};
const category = "합성 문구";
const newItem = () => ({type:"saveItem",id:randomUUID(),expectedRevision:0,data:item,category});
const receive = (itemId: string, fresh = true, dated = false) => ({type:"receive",id:randomUUID(),date:"2026-12-11",vendor:"Synthetic vendor",
  documentType:"manual",evidenceId:null,reference:"",notes:"",lines:[{itemId,expectedItemRevision:fresh ? 0 : 1,item:fresh ? item : null,
    category,quantity:2,unitPrice:100,...(dated ? {expiresOn:"2027-12-11"} : {})}]});

async function signup(actor: string, kind = "staff", code = "hwasun") {
  return accountCommand({type:"requestSignup",institutionCode:code,name:"Synthetic applicant",phone:"010-0000-0000",kind}, actor, null);
}
async function approve(actor: string, preset: "education" | "admin" | "volunteer", scope = project, code = "hwasun") {
  const request = await signup(actor, preset === "volunteer" ? "volunteer" : "staff", code);
  const command = {type:"approveSignup",requestId:request.id,expectedRevision:request.revision,preset,instructorId:null,
    expectedInstructorRevision:null,expectedAccountRevision:0};
  await accountCommand(command, admin, scope);
}

async function managedAccount(user: string, teamDefault = true) {
  const result = await asActor<{ accounts: AccessAccount[] }>(admin,
    `select public.portal_account_admin($1,$2,true,true${teamDefault ? ",true" : ""}) result`,[project,admin]);
  const account = result.accounts.find(row => row.userId===user);
  if (!account) throw new Error("Missing synthetic managed account");
  return account;
}

function saveAccount(account: AccessAccount, permissions: AccessPermissions, extras: Record<string, unknown> = {}) {
  return accountCommand({type:"saveAccount",userId:account.userId,expectedRevision:account.revision,name:account.name,
    kind:account.kind,status:account.status,instructorId:account.instructorId,permissions,...extras});
}

function withoutOverride(permissions: AccessPermissions) {
  const { receive: _, ...inventory } = permissions.inventory;
  return {...permissions,inventory};
}

it("inherits narrow receipt access for already approved staff without modifying their revisions or legacy grants", async () => {
  const education = await managedAccount(approvedEducation), administration = await managedAccount(approvedAdministration);
  expect(education).toMatchObject({revision:1,inventoryReceiveDefault:true,inventoryReceiveEffective:true});
  expect(education.permissions.inventory).toEqual({read:false,write:false,delete:false});
  expect((await managedAccount(approvedEducation,false)).permissions.inventory).not.toHaveProperty("receive");
  expect(administration).toMatchObject({revision:1,inventoryReceiveDefault:true,inventoryReceiveEffective:true});
  expect(administration.permissions.inventory).toEqual({read:true,write:true,delete:false});
  expect((await pages(approvedEducation)).allowedPages).toContain("operations-inventory");
  expect(await inventorySnapshot(approvedEducation)).toMatchObject({permissions:{read:false,write:false,recipients:false,receive:true}});
  expect(await inventorySnapshot(approvedAdministration)).toMatchObject({permissions:{read:true,write:true,receive:true}});
  const receipt = receive(randomUUID());
  expect(await inventoryCommand(approvedEducation, receipt)).toMatchObject({id:receipt.id,revision:1});
  await expect(inventoryCommand(approvedEducation, {type:"issueRecipientQr"})).rejects.toMatchObject({code:"42501"});
  for (const actor of [historicalRemoval, historicalDenial, suspendedStaff, revokedStaff]) {
    await expect(inventoryTeamSnapshot(actor)).rejects.toMatchObject({code:"42501"});
    await expect(inventoryCommand(actor, receive(randomUUID()))).rejects.toMatchObject({code:"42501"});
  }
  for (const actor of [historicalRemoval, historicalDenial]) {
    const account = await managedAccount(actor);
    expect(account).toMatchObject({inventoryReceiveDefault:true,inventoryReceiveEffective:false,permissions:{inventory:{receive:false}}});
    expect((await pages(actor)).allowedPages).not.toContain("operations-inventory");
  }
  const cleared = await managedAccount(historicalRemoval);
  await saveAccount(cleared, withoutOverride(cleared.permissions), {inheritInventoryReceiving:true});
  const restored = await managedAccount(historicalRemoval);
  expect(restored.permissions.inventory).not.toHaveProperty("receive");
  expect(restored).toMatchObject({inventoryReceiveDefault:true,inventoryReceiveEffective:true});
  await saveAccount(restored, restored.permissions, {name:"Updated synthetic account"});
  expect(await inventorySnapshot(historicalRemoval)).toMatchObject({permissions:{receive:true}});
});

it("keeps ordinary inventory edits when an existing writer's receiving permission is explicitly denied", async () => {
  const record = await managedAccount(approvedAdministration), initial = newItem();
  await inventoryCommand(approvedAdministration, initial);
  const receipt = receive(initial.id,false), request = randomUUID();
  expect(await inventoryCommand(approvedAdministration, receipt, request)).toMatchObject({id:receipt.id});
  await saveAccount(record, {...record.permissions,inventory:{...record.permissions.inventory,receive:false}});
  const denied = await managedAccount(approvedAdministration);
  expect(denied).toMatchObject({inventoryReceiveDefault:true,inventoryReceiveEffective:false,permissions:{inventory:{write:true,receive:false}}});
  expect(await inventoryTeamSnapshot(approvedAdministration)).toMatchObject({permissions:{read:true,write:true,receive:false}});
  expect(parseInventoryFieldSnapshot(await inventoryTeamSnapshot(approvedAdministration),{userId:approvedAdministration,projectId:project})
    .permissions.receive).toBe(false);
  expect((await inventorySnapshot(approvedAdministration) as {permissions: object}).permissions).not.toHaveProperty("receive");
  await expect(inventoryCommand(approvedAdministration, receipt, request)).rejects.toMatchObject({code:"42501"});
  await expect(inventoryCommand(approvedAdministration, receive(randomUUID(),true,true),randomUUID(),project,true)).rejects.toMatchObject({code:"42501"});
  await expect(inventoryCommand(approvedAdministration, newItem())).rejects.toMatchObject({code:"42501"});
  await expect(asActor(approvedAdministration,"select public.portal_inventory_field_command_v1($1,$2,$3,$4) result",
    [project,approvedAdministration,randomUUID(),JSON.stringify({type:"quickReceive"})])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(approvedAdministration,"select public.portal_operations_command($1,$2,$3,$4) result", [project,approvedAdministration,randomUUID(),
    JSON.stringify({type:"save",entity:"item",id:randomUUID(),expectedRevision:0,data:item})])).rejects.toMatchObject({code:"42501"});
  const purchase = {date:"2026-12-11",vendor:"Synthetic vendor",documentType:"manual",evidenceId:null,reference:"",notes:"",
    lines:[{itemId:initial.id,quantity:1,unitPrice:100}]};
  await expect(asActor(approvedAdministration,"select public.portal_operations_command($1,$2,$3,$4) result", [project,approvedAdministration,randomUUID(),
    JSON.stringify({type:"save",entity:"purchase",id:randomUUID(),expectedRevision:0,data:purchase})])).rejects.toMatchObject({code:"42501"});
  const updated = {...initial,expectedRevision:1,data:{...item,location:"Updated synthetic shelf"}};
  expect(await inventoryCommand(approvedAdministration, updated)).toMatchObject({id:initial.id,revision:2});
  const operatorReceipt = receive(randomUUID());
  expect(await inventoryCommand(admin, operatorReceipt)).toMatchObject({id:operatorReceipt.id});
  await saveAccount(denied, withoutOverride(denied.permissions), {name:"Updated synthetic writer"});
  expect(await inventoryTeamSnapshot(approvedAdministration)).toMatchObject({permissions:{write:true,receive:false}});
  const afterSave = await managedAccount(approvedAdministration);
  await saveAccount(afterSave, withoutOverride(afterSave.permissions), {inheritInventoryReceiving:true});
  expect(await inventoryTeamSnapshot(approvedAdministration)).toMatchObject({permissions:{write:true,receive:true}});
});

it("applies receiving-only defaults through verified education and administration signup approvals", async () => {
  await approve(education, "education");
  await approve(administration, "admin");
  await approve(volunteer, "volunteer");
  await approve(unrelatedStaff, "education", other, "synthetic-other");
  await signup(pending);
  const instructorRequest = await signup(instructor, "instructor"), instructorId = randomUUID();
  await asActor(admin, "select public.portal_people_command($1,$2,$3,$4) result", [project, admin, randomUUID(),JSON.stringify({
    type:"savePerson",id:instructorId,kind:"instructor",expectedRevision:0,expectedBaseRevision:null,
    data:{name:"Synthetic applicant",phone:"010-0000-0000",email:"",gender:"",birthDate:"",address:"",status:"active",
      guardianName:"",guardianPhone:"",guardianRelationship:"",specialty:"",qualifications:"",engagementType:"unspecified",
      startDate:"",endDate:"",notes:"",extraValues:{}},
  })]);
  await accountCommand({type:"approveSignup",requestId:instructorRequest.id,expectedRevision:instructorRequest.revision,
    preset:"instructor",instructorId,expectedInstructorRevision:1,expectedAccountRevision:0});
  for (const actor of [education, administration]) {
    const base = {read:false,write:false,delete:false};
    expect(await accountEntry(actor, false)).toMatchObject({projects:[{permissions:{inventory:base}}]});
    expect(await accountEntry(actor, false)).not.toMatchObject({projects:[{permissions:{inventory:{receive:true}}}]});
    expect(await accountEntry(actor, true)).toMatchObject({projects:[{permissions:{inventory:{...base,receive:true}}}]});
    expect((await pages(actor)).allowedPages).toContain("operations-inventory");
    expect(parseInventoryFieldSnapshot(await inventorySnapshot(actor), {userId:actor, projectId:project})).toMatchObject({
      permissions:{read:false,write:false,recipients:false,receive:true},
      operations:{learners:[],purchases:[],movements:[]},recipients:[],transactions:[],labels:[],events:[],
    });
  }
  expect((await pages(education)).role).toBe("education");
  expect((await pages(administration)).role).toBe("admin");
  expect((await pages(volunteer)).allowedPages).not.toContain("operations-inventory");
  expect((await pages(unrelatedStaff, other)).allowedPages).not.toContain("operations-inventory");
  expect(await inventorySnapshot(admin)).toMatchObject({permissions:{read:true,write:true,recipients:true}});
  for (const actor of [volunteer, trainee, instructor, pending, unrelatedStaff, unverifiedStaff]) {
    await expect(inventorySnapshot(actor)).rejects.toMatchObject({code:"42501"});
    await expect(inventoryCommand(actor, receive(randomUUID()))).rejects.toMatchObject({code:"42501"});
  }
  await expect(inventorySnapshot(education, other)).rejects.toMatchObject({code:"42501"});
  await expect(inventorySnapshot(unrelatedStaff, other)).rejects.toMatchObject({code:"42501"});
});

it("keeps the receiving projection and permissions intact when opting in to ledger dispatch", async () => {
  const read = (actor: string, enabled: boolean) => asActor(actor,
    "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true,$3) result", [project,actor,enabled]);
  for (const actor of [admin, approvedEducation, approvedAdministration]) {
    const original = await inventoryTeamSnapshot(actor) as object;
    expect(original).not.toHaveProperty("dispatchBatch");
    expect(await read(actor, false)).toEqual(original);
    const extended = await read(actor, true);
    expect(extended).toEqual({...original,dispatchBatch:true});
    expect(parseInventoryFieldSnapshot(extended,{userId:actor,projectId:project})).toMatchObject({dispatchBatch:true});
  }
  await expect(read(unrelatedStaff, true)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(approvedEducation,"select public.portal_inventory_dispatch_batch_command_v1($1,$2,$3,$4) result",
    [project,approvedEducation,randomUUID(),JSON.stringify({type:"dispatchBatch"})])).rejects.toMatchObject({code:"42501"});
});

it("applies a roster batch once after both receiving migrations with no direct table grants", async () => {
  const itemId = randomUUID(), recipientId = randomUUID(), movementId = randomUUID(), request = randomUUID();
  await inventoryCommand(admin, receive(itemId));
  await asActor(admin, "select public.portal_operations_command($1,$2,$3,$4) result", [project,admin,randomUUID(),JSON.stringify({
    type:"save", entity:"learner", id:recipientId, expectedRevision:0, data:{institutionNumber:"", name:"Synthetic learner",
      phone:"010-1234-5678", guardianName:"", guardianPhone:"", status:"active", notes:""},
  })]);
  const batch = { type:"dispatchBatch", id:randomUUID(), date:"2026-12-14", reason:"대장 배부",
    lines:[{id:movementId,itemId,recipientId,expectedItemRevision:1,quantity:1}] };
  const write = (actor: string) => asActor(actor,"select public.portal_inventory_dispatch_batch_command_v1($1,$2,$3,$4) result",
    [project,actor,request,JSON.stringify(batch)]);
  const stored = await write(admin);
  expect(stored).toMatchObject({entity:"dispatchBatch",id:batch.id,movementIds:[movementId]});
  expect(await write(admin)).toEqual(stored);
  await expect(write(approvedEducation)).rejects.toMatchObject({code:"42501"});
  expect(await asActor(admin,"select public.portal_inventory_resolve_v1($1,$2,'item',$3) result",[project,admin,itemId])).toMatchObject({stock:1});
  const permissions = await db.query(`select has_function_privilege('authenticated',oid,'execute') as allowed,
    has_function_privilege('anon',oid,'execute') as anon,has_function_privilege('service_role',oid,'execute') as service
    from pg_proc where oid in ('portal_private.inventory_dispatch_batch(uuid,uuid,uuid,jsonb)'::regprocedure,
      'public.portal_inventory_dispatch_batch_command_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
      'public.portal_inventory_field_read_v1(uuid,uuid,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean)'::regprocedure)`);
  expect(permissions.rows).toEqual(Array(3).fill({allowed:true,anon:false,service:false}));
  const table = await db.query("select has_table_privilege('authenticated','public.portal_inventory_requests','insert') as direct");
  expect(table.rows).toEqual([{direct:false}]);
});

it("keeps stock unchanged until confirmation and admits one ledger receipt per request while rejecting unrelated writes", async () => {
  const startingItem = newItem();
  await inventoryCommand(education, startingItem);
  const getStock = () => asActor<{ stock: number }>(admin,
    "select public.portal_inventory_resolve_v1($1,$2,'item',$3) result", [project, admin, startingItem.id]);
  const receipt = receive(startingItem.id, false, true), request = randomUUID();
  expect(await getStock()).toMatchObject({stock:0});
  const scope = {userId:administration,projectId:project};
  expect(parseInventoryFieldSnapshot(await inventoryTeamSnapshot(administration),scope)).toMatchObject({
    operations:{items:expect.arrayContaining([{id:startingItem.id,revision:1,data:expect.objectContaining({name:item.name}),
      updatedAt:expect.any(String),updatedBy:education}])},
    itemRegistrations:expect.arrayContaining([{itemId:startingItem.id,registeredAt:null}]),
  });
  const legacySnapshot = parseInventoryFieldSnapshot(await inventorySnapshot(administration),scope);
  expect(legacySnapshot.operations.items.some(record=>record.id===startingItem.id)).toBe(true);
  expect(legacySnapshot).not.toHaveProperty("itemRegistrations");
  expect(await getStock()).toMatchObject({stock:0});
  const first = await inventoryCommand(administration, receipt, request, project, true);
  expect(await inventoryCommand(administration, receipt, request, project, true)).toEqual(first);
  expect(await getStock()).toMatchObject({stock:2});
  const second = receive(randomUUID());
  expect(await inventoryCommand(education, second)).toMatchObject({id:second.id,revision:1});
  const third = receive(randomUUID());
  expect(await inventoryCommand(admin, third)).toMatchObject({id:third.id,revision:1});

  await expect(inventoryCommand(education, {...startingItem,expectedRevision:1})).rejects.toMatchObject({code:"42501"});
  const changedCategory = receive(startingItem.id, false);
  changedCategory.lines[0].category = "Changed category";
  await expect(inventoryCommand(education, changedCategory)).rejects.toMatchObject({code:"42501"});
  await expect(inventoryCommand(education, {...receive(startingItem.id,false),notes:'HEDU-PO/1 {}'})).rejects.toMatchObject({code:"42501"});
  for (const type of ["dispatch","issueRecipientQr","revokeRecipientQr","saveMovement","voidTransaction","correctTransactionLine"])
    await expect(inventoryCommand(education, {type})).rejects.toMatchObject({code:"42501"});
  await expect(asActor(education,"select public.portal_inventory_read_v1($1,$2) result",[project,education])).rejects.toMatchObject({code:"42501"});
  await expect(asActor(education,"select public.portal_operations_command($1,$2,$3,$4) result", [project,education,randomUUID(),
    JSON.stringify({type:"save",entity:"item",id:randomUUID(),expectedRevision:0,data:item})])).rejects.toMatchObject({code:"42501"});
  expect(await getStock()).toMatchObject({stock:2});
});

it("rejects unverified team identity and immediately denies a role page block, suspension, or a revoked grant", async () => {
  const account = await asActor<{ accounts: {userId: string; name: string; revision: number; permissions: Record<string, object>; inventoryReceiveEligible: boolean}[] }>(admin,
    "select public.portal_account_admin($1,$2,true,true) result",[project,admin]);
  const selected = account.accounts.find(row => row.userId===education)!;
  expect(selected.inventoryReceiveEligible).toBe(true);
  const legacyPermissions = {...selected.permissions,inventory:{read:false,write:false,delete:false}};
  const save = {type:"saveAccount",userId:legacyStaff,expectedRevision:0,name:"Synthetic existing user",kind:"staff",status:"active",instructorId:null};
  await accountCommand({...save,permissions:legacyPermissions});
  await expect(accountCommand({...save,expectedRevision:1,
    permissions:{...legacyPermissions,inventory:{...legacyPermissions.inventory,receive:true}}})).rejects.toMatchObject({code:"42501"});

  const rosterId = randomUUID();
  const person = {employeeNumber:"SYNTHETIC-001",name:save.name,department:"행정팀",position:"",hireDate:null,
    email:"",phone:"",notes:"",status:"active"};
  await staffCommand({type:"saveStaff",id:rosterId,expectedRevision:0,data:person});
  await staffCommand({type:"linkStaffAccount",id:rosterId,expectedRevision:1,accountUserId:legacyStaff});
  expect(await managedAccount(legacyStaff)).toMatchObject({revision:1,inventoryReceiveDefault:true,inventoryReceiveEffective:true});
  expect(await inventorySnapshot(legacyStaff)).toMatchObject({permissions:{read:false,write:false,receive:true}});
  await staffCommand({type:"saveStaff",id:rosterId,expectedRevision:2,data:{...person,department:"다른 부서"}});
  await expect(inventorySnapshot(legacyStaff)).rejects.toMatchObject({code:"42501"});
  await expect(inventoryCommand(legacyStaff, receive(randomUUID()))).rejects.toMatchObject({code:"42501"});

  await asActor(admin, "select public.portal_role_page_command_v5($1,$2,$3,$4) result", [project,admin,randomUUID(),JSON.stringify({
    type:"saveRolePages",role:"education",expectedRevision:0,allowedPages:null,roleExceptionPages:[],blockedPages:["operations-inventory"],
  })]);
  expect((await pages(education)).allowedPages).not.toContain("operations-inventory");
  await expect(inventorySnapshot(education)).rejects.toMatchObject({code:"42501"});
  await expect(inventoryCommand(education, receive(randomUUID()))).rejects.toMatchObject({code:"42501"});

  const row = account.accounts.find(row => row.userId===administration)!;
  const general = {type:"saveAccount",userId:row.userId,expectedRevision:row.revision,name:row.name,kind:"staff",instructorId:null};
  await accountCommand({...general,status:"suspended",permissions:{...row.permissions,inventory:{...row.permissions.inventory,receive:false}}});
  await expect(inventorySnapshot(administration)).rejects.toMatchObject({code:"42501"});
  await expect(inventoryCommand(administration, receive(randomUUID()))).rejects.toMatchObject({code:"42501"});
  await accountCommand({...general,expectedRevision:row.revision+1,status:"active",
    permissions:{...row.permissions,inventory:{read:false,write:false,delete:false}}});
  expect((await pages(administration)).role).toBe("admin");
  expect((await pages(administration)).allowedPages).not.toContain("operations-inventory");
  await expect(inventorySnapshot(administration)).rejects.toMatchObject({code:"42501"});
  await expect(inventoryCommand(administration, receive(randomUUID()))).rejects.toMatchObject({code:"42501"});
});
