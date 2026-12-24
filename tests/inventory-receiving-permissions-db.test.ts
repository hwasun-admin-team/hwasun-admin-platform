import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AccessAccount, AccessPermissions } from "../src/account-access-types";
import { parseAccessAdmin } from "../src/account-access-model";
import { buildAccessPresetPermissions } from "../src/account-access-presets";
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
    "verified_signup_queue", "private_instructor_birth_dates", "staff_duty_assignments",
    "role_page_access", "personal_page_permissions", "individual_page_exceptions", "role_page_exceptions",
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
  await db.exec(readFileSync("supabase/migrations/20261215040035_inventory_shared_shortage_alerts.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215040506_inventory_item_trash.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215083249_inventory_alert_trash.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261214053607_access_alert_delivery.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261214055417_record_access_request.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261214061330_access_request_verified_entry.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215051040_access_alert_admin_status.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261215051130_access_alert_mail_check.sql", "utf8"));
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

it("lets an administrator move an approved instructor to education and administration without granting stock receipts", async () => {
  const userId = randomUUID(), instructorId = randomUUID(), learnerId = randomUUID();
  const name = "Synthetic team transfer", phone = "010-0000-1010";
  const profile = {schemaVersion:1, institutionCode:"hwasun", kind:"instructor", name, phone};
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)", [
    userId, "transfer@example.invalid", JSON.stringify({onboarding_profile:profile}),
  ]);
  const birthDate = "1975-02-21", guardianPhone = "010-0000-1212";
  const details = {name,phone,email:"",gender:"",birthDate,address:"",status:"active",guardianName:"",guardianPhone:"",
    guardianRelationship:"",specialty:"",qualifications:"",engagementType:"external",startDate:"",endDate:"",notes:"",extraValues:{}};
  for (const kind of ["learner","instructor"]) {
    const student = kind === "learner";
    await asActor(admin, "select public.portal_people_command($1,$2,$3,$4) result", [project,admin,randomUUID(),JSON.stringify({
      type:"savePerson",id:student ? learnerId : instructorId,kind,expectedRevision:0,expectedBaseRevision:student ? 0 : null,
      data:student ? {...details,name:"Synthetic learner",phone:"",birthDate:"",guardianPhone,engagementType:"unspecified"} : details,
    })]);
  }
  for (const visibility of ["team","private"]) {
    await asActor(admin,"select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",[project,admin,randomUUID(),{
      op:"create",title:`Synthetic ${visibility} task`,assigneeId:approvedEducation,dueOn:null,visibility,
    }]);
  }
  const people = () => asActor(userId,"select public.portal_people_read($1,$2) result",[project,userId]);
  const duties = (scope = "mine") => asActor(userId,"select public.portal_staff_duty_list_v1($1,$2,$3) result",[project,userId,scope]);
  const {requests} = await asActor<{requests:{id:string;revision:number;userId:string}[]}>(admin,
    "select public.portal_account_admin($1,$2,true,true,true) result", [project,admin]);
  const request = requests.find(row => row.userId === userId)!;
  expect(request).toMatchObject({signupKind:"instructor",source:"verified_signup",candidateIds:[instructorId]});
  await accountCommand({type:"approveSignup",requestId:request.id,expectedRevision:request.revision,preset:"instructor",
    instructorId,expectedInstructorRevision:1,expectedAccountRevision:0});
  expect((await pages(userId)).role).toBe("instructor");
  const original = await managedAccount(userId);
  expect(original).toMatchObject({kind:"instructor",instructorId,status:"active",revision:1});
  await expect(people()).rejects.toMatchObject({code:"42501"});
  await expect(duties()).rejects.toMatchObject({code:"42501"});

  const educationRights = buildAccessPresetPermissions("education","staff","none");
  const convert = {type:"saveAccount",userId,name,kind:"staff",status:"active",instructorId:null,
    expectedRevision:original.revision,permissions:educationRights};
  await expect(accountCommand(convert,userId)).rejects.toMatchObject({code:"42501"});
  await expect(accountCommand({...convert,instructorId})).rejects.toMatchObject({code:"23514"});
  await accountCommand(convert);
  expect(await accountEntry(userId,true)).toMatchObject({projects:[{mode:"staff",instructorId:null,
    accountRevision:2,canManage:false,permissions:educationRights}]});
  expect((await pages(userId)).role).toBe("education");
  const educationDirectory = JSON.stringify(await people());
  expect(educationDirectory).toContain(guardianPhone);
  expect(educationDirectory).not.toContain(birthDate);
  expect(await duties()).toMatchObject({actorTeam:"교육팀",canManage:false,tasks:[{title:"Synthetic team task"}]});
  await expect(duties("institution")).rejects.toMatchObject({code:"42501"});
  await expect(asActor(userId,"select public.portal_teacher_programs($1,$2) result",[project,userId]))
    .rejects.toMatchObject({code:"42501"});

  const adminRights = buildAccessPresetPermissions("admin","staff","none");
  await expect(accountCommand({...convert,permissions:adminRights})).rejects.toMatchObject({code:"40001"});
  await accountCommand({...convert,expectedRevision:2,permissions:adminRights});
  expect((await pages(userId)).role).toBe("admin");
  const administrationDirectory = JSON.stringify(await people());
  expect(administrationDirectory).not.toContain(guardianPhone);
  expect(administrationDirectory).not.toContain(learnerId);
  expect(administrationDirectory).not.toContain(birthDate);
  expect(await duties()).toMatchObject({actorTeam:"행정팀",canManage:false,tasks:[]});
  await expect(duties("institution")).rejects.toMatchObject({code:"42501"});
  expect(await accountEntry(userId,true)).toMatchObject({projects:[{mode:"staff",accountRevision:3,
    canManage:false,permissions:adminRights}]});
  await expect(accountCommand({...convert,expectedRevision:3},userId)).rejects.toMatchObject({code:"42501"});
  expect(await managedAccount(userId)).toMatchObject({kind:"staff",instructorId:null,revision:3,permissions:adminRights,
    inventoryReceiveEligible:false,inventoryReceiveEffective:false});
  await expect(inventorySnapshot(userId)).rejects.toMatchObject({code:"42501"});
  await expect(accountCommand({...convert,expectedRevision:3,kind:"instructor",instructorId,permissions:original.permissions}))
    .rejects.toMatchObject({code:"23514"});
  expect((await db.query("select signup_kind,status from public.portal_access_link_requests where id=$1",[request.id])).rows)
    .toEqual([{signup_kind:"instructor",status:"approved"}]);
  expect((await db.query("select revision from public.portal_people_records where project_id=$1 and id=$2",[project,instructorId])).rows)
    .toEqual([{revision:1}]);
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

it("shares shortage preferences with inventory staff without exposing them to receipt-only staff", async () => {
  const entry = {...newItem(),category:"소모품"};
  await inventoryCommand(admin,entry);
  const read = async (actor: string) => parseInventoryFieldSnapshot(await asActor(actor,
    "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true,true,true,true,true) result",
    [project,actor]), {projectId:project,userId:actor});
  const write = (actor: string, excluded: boolean, expectedInventoryRevision: number) => asActor(actor,
    "select public.portal_inventory_shortage_alert_command_v1($1,$2,$3,$4) result",
    [project,actor,randomUUID(),JSON.stringify({type:"setShortageAlert",id:entry.id,excluded,expectedInventoryRevision})]);
  const initial = await read(admin);
  await write(admin,true,initial.revision);
  const shared = await read(approvedAdministration);
  expect(shared).toMatchObject({shortageAlertExclusions:[entry.id],dispatchBatch:true,revision:initial.revision+1});
  expect(shared.shortageAlertTrash).toEqual([{itemId:entry.id,expiresAt:expect.any(String)}]);
  const scoped = await read(approvedEducation);
  expect(scoped.permissions).toMatchObject({read:false,write:false,receive:true});
  expect(scoped.shortageAlertExclusions ?? []).toEqual([]);
  expect(scoped.shortageAlertTrash).toEqual([]);
  await expect(write(approvedEducation,false,shared.revision)).rejects.toMatchObject({code:"42501"});
  await expect(read(unrelatedStaff)).rejects.toMatchObject({code:"42501"});
  await write(approvedAdministration,false,shared.revision);
  expect((await read(admin)).shortageAlertExclusions).toEqual([]);
});

it("does not expose item trash or restoration rights to receipt-only staff", async () => {
  const entry = newItem();
  await inventoryCommand(admin,entry);
  const read = async (actor: string) => parseInventoryFieldSnapshot(await asActor(actor,
    "select public.portal_inventory_field_read_v1($1,$2,true,true,true,true,true,true,true,true,true,true,true,true) result",
    [project,actor]),{projectId:project,userId:actor});
  const write = (actor: string, type: string, expectedInventoryRevision: number) => asActor(actor,
    "select public.portal_inventory_trash_command_v1($1,$2,$3,$4) result",
    [project,actor,randomUUID(),JSON.stringify({type,id:entry.id,itemIds:[entry.id],expectedInventoryRevision})]);
  const before = await read(admin);
  expect(before.canTrashItems).toBe(true);
  await expect(write(approvedEducation,"trashItems",before.revision)).rejects.toMatchObject({code:"42501"});
  await expect(write(approvedAdministration,"trashItems",before.revision)).rejects.toMatchObject({code:"42501"});
  await write(admin,"trashItems",before.revision);
  const shared = await read(approvedAdministration);
  expect(shared.itemTrash).toContainEqual({itemId:entry.id,expiresAt:expect.any(String)});
  expect(shared.canTrashItems).toBe(false);
  const scoped = await read(approvedEducation);
  expect(scoped.permissions).toMatchObject({read:false,write:false,receive:true});
  expect(scoped).toMatchObject({itemTrash:[],canTrashItems:false});
  await expect(write(approvedEducation,"restoreItems",shared.revision)).rejects.toMatchObject({code:"42501"});
  await expect(read(unrelatedStaff)).rejects.toMatchObject({code:"42501"});
  await write(admin,"restoreItems",shared.revision);
  expect((await read(admin)).itemTrash).toEqual(before.itemTrash);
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

it("keeps learner details, staff duties and account management out of individual volunteer page grants", async () => {
  const userId = randomUUID(), learnerId = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'page-only@example.invalid',now())",[userId]);
  await approve(userId,"volunteer",other,"synthetic-other");
  await asActor(admin,"select public.portal_people_command($1,$2,$3,$4) result",[other,admin,randomUUID(),{
    type:"savePerson",id:learnerId,kind:"learner",expectedRevision:0,expectedBaseRevision:0,
    data:{name:"Synthetic protected learner",phone:"010-0000-1111",email:"",gender:"",birthDate:"1999-01-01",
      address:"Synthetic private address",status:"active",guardianName:"Synthetic guardian",guardianPhone:"010-0000-2222",
      guardianRelationship:"",specialty:"",qualifications:"",engagementType:"unspecified",startDate:"",endDate:"",
      notes:"Synthetic private notes",extraValues:{}},
  }]);
  const extraPages = ["education-students","settings-access"];
  await asActor(admin,"select public.portal_role_page_command_v5($1,$2,$3,$4) result",[other,admin,randomUUID(),{
    type:"savePersonPages",userId,extraPages,expectedRevision:0,expectedAccountRevision:1,
  }]);
  const selection = await pages(userId,other);
  expect(selection.role).toBe("volunteer");
  expect(selection.allowedPages).toEqual(expect.arrayContaining(extraPages));
  const directory = (actor: string) => asActor(actor,"select public.portal_people_read($1,$2) result",[other,actor]);
  expect(JSON.stringify(await directory(admin))).toContain(learnerId);
  expect(await directory(userId)).toMatchObject({people:[],assignments:[],imports:[]});
  const ledger = await asActor(userId,"select public.portal_operations_read($1,$2) result",[other,userId]);
  expect(ledger).toMatchObject({learners:[],enrollments:[]});
  expect(JSON.stringify(ledger)).not.toContain(learnerId);
  await expect(asActor(userId,"select public.portal_staff_duty_list_v1($1,$2,'mine') result",[other,userId]))
    .rejects.toMatchObject({code:"42501"});
  await expect(asActor(userId,"select public.portal_account_admin($1,$2,true,true,true) result",[other,userId]))
    .rejects.toMatchObject({code:"42501"});
});

it("projects alert status only to the existing project admin queue, without disclosing attempt details", async () => {
  const applicant = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'synthetic-queue@example.invalid',now())",[applicant]);
  const request = await signup(applicant);
  const queue = (actor = admin,scope = project,expected = actor,enabled = true) => asActor<unknown>(actor,
    "select public.portal_account_admin($1,$2,true,true,true,$3) result",[scope,expected,enabled]);
  const adminRequest = async () => parseAccessAdmin(await queue(),project,true).requests.find(row=>row.id===request.id)!;
  const legacy = await asActor<unknown>(admin,"select public.portal_account_admin($1,$2,true,true,true) result",[project,admin]);
  expect(await queue(admin,project,admin,false)).toEqual(legacy);
  const original = parseAccessAdmin(legacy,project,true).requests.find(row=>row.id===request.id);
  expect(original).toMatchObject({status:"pending"});
  expect(original).not.toHaveProperty("alertStatus");
  expect(await adminRequest()).toEqual({...original,alertStatus:"unrequested"});
  await expect(queue(approvedAdministration)).rejects.toMatchObject({code:"42501"});
  await expect(queue(applicant)).rejects.toMatchObject({code:"42501"});
  await expect(queue(admin,project,applicant)).rejects.toMatchObject({code:"42501"});
  await expect(asActor(admin,"select actor_id result from public.portal_access_alerts",[])).rejects.toMatchObject({code:"42501"});
  const attempt = randomUUID();
  await db.query(`insert into public.portal_access_alerts(actor_id,request_id,attempt_id,attempted_at) values($1,$2,$3,'-infinity')`,
    [applicant,request.id,attempt]);
  expect(await adminRequest()).toEqual({...original,alertStatus:"pending"});
  expect(JSON.stringify(await queue(admin,other))).not.toContain(request.id);
  await db.query("update public.portal_access_alerts set attempted_at=now()-interval '10 minutes' where actor_id=$1",[applicant]);
  expect(await adminRequest()).toEqual({...original,alertStatus:"unconfirmed"});
  await db.query("update public.portal_access_alerts set failed_at=now() where actor_id=$1",[applicant]);
  expect(await adminRequest()).toEqual({...original,alertStatus:"failed"});
  await db.query("update public.portal_access_alerts set attempt_id=gen_random_uuid(),attempted_at=now() where actor_id=$1",[applicant]);
  expect(await adminRequest()).toEqual({...original,alertStatus:"pending"});
  await db.query("update public.portal_access_alerts set sent_at=now() where actor_id=$1",[applicant]);
  expect(await adminRequest()).toEqual({...original,alertStatus:"sent"});
  expect(JSON.stringify(await queue())).not.toContain(attempt);
  expect(JSON.stringify(await accountEntry(applicant,true))).not.toContain("alertStatus");
  await accountCommand({type:"cancelRequest",id:request.id,expectedRevision:request.revision},applicant,null);
  expect(await adminRequest()).not.toHaveProperty("alertStatus");
  const grants = await db.query(`select not prosecdef as invoker,has_function_privilege('anon',oid,'execute') as anon,
    has_function_privilege('service_role',oid,'execute') as service from pg_proc
    where oid='public.portal_account_admin(uuid,uuid,boolean,boolean,boolean,boolean)'::regprocedure`);
  expect(grants.rows).toEqual([{invoker:true,anon:false,service:false}]);
});

it("reserves an isolated mail check only for the verified institution admin, at most once per minute", async () => {
  const reserve = (actor = admin, scope = project, expected = actor) => asActor<string>(actor,
    "select public.portal_reserve_access_alert_check($1,$2) result", [scope,expected]);
  const counts = async () => (await db.query(`select (select count(*) from public.portal_access_alerts) alerts,
    (select count(*) from public.portal_access_link_requests) requests,
    (select count(*) from public.portal_access_accounts) accounts`)).rows;
  const before = await counts();
  for (const actor of [approvedEducation,approvedAdministration,unrelatedStaff,unverifiedStaff]) {
    expect(await reserve(actor)).toBe("denied");
  }
  expect(await reserve(admin,other)).toBe("denied");
  expect(await reserve(admin,project,approvedAdministration)).toBe("denied");
  expect(await reserve(approvedAdministration,project,admin)).toBe("denied");
  expect(await reserve()).toBe("claimed");
  expect(await reserve()).toBe("busy");
  await expect(asActor(admin,"select project_id result from portal_private.access_alert_checks",[]))
    .rejects.toMatchObject({code:"42501"});
  await db.query("update portal_private.access_alert_checks set attempted_at=now()-interval '1 minute' where project_id=$1",[project]);
  expect(await reserve()).toBe("claimed");
  expect(await reserve()).toBe("busy");
  expect(await counts()).toEqual(before);
  const grants = await db.query(`select not prosecdef as invoker,has_function_privilege('anon',oid,'execute') as anon,
    has_function_privilege('service_role',oid,'execute') as service from pg_proc
    where oid='public.portal_reserve_access_alert_check(uuid,uuid)'::regprocedure`);
  expect(grants.rows).toEqual([{invoker:true,anon:false,service:false}]);
});

it("reports a registered pending application only to its own verified actor and clears it on cancellation", async () => {
  const applicant = randomUUID(), another = randomUUID();
  for (const id of [applicant,another]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())",[id,id+"@example.invalid"]);
  }
  const request = await signup(applicant);
  await signup(another);
  const registered = (actor: string,expected = actor) => asActor<boolean>(actor,
    "select public.portal_access_request_registered($1) result",[expected]);
  expect(await registered(applicant)).toBe(false);
  // The recording RPC is covered independently in access-request-db.test.ts.
  // Seed the stored, unsent state directly without granting the migration role any additional authority.
  await db.query(`insert into public.portal_access_alerts(actor_id,request_id,attempt_id,attempted_at)
    values($1,$2,gen_random_uuid(),'-infinity')`,[applicant,request.id]);
  expect(await registered(applicant)).toBe(true);
  expect(await registered(another)).toBe(false);
  expect(await registered(another,applicant)).toBe(false);
  expect(await registered(applicant,another)).toBe(false);
  expect(await registered(admin,applicant)).toBe(false);
  expect(await registered(admin)).toBe(false);
  await db.query("update auth.users set email_confirmed_at=null where id=$1",[applicant]);
  expect(await registered(applicant)).toBe(false);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1",[applicant]);
  await db.query("update public.portal_access_alerts set failed_at=now() where actor_id=$1",[applicant]);
  expect(await registered(applicant)).toBe(true);
  await db.query("update public.portal_access_alerts set sent_at=now(),failed_at=null where actor_id=$1",[applicant]);
  expect(await registered(applicant)).toBe(true);
  await accountCommand({type:"cancelRequest",id:request.id,expectedRevision:request.revision},applicant,null);
  expect(await registered(applicant)).toBe(false);
  await signup(applicant);
  expect(await registered(applicant)).toBe(false);
  const grants = await db.query(`select not prosecdef as invoker,has_function_privilege('anon',oid,'execute') as anon,
    has_function_privilege('service_role',oid,'execute') as service from pg_proc
    where oid='public.portal_access_request_registered(uuid)'::regprocedure`);
  expect(grants.rows).toEqual([{invoker:true,anon:false,service:false}]);
});
