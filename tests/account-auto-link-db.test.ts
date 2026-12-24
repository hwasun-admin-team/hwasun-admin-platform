import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";
import type { AccessEntry } from "../src/account-access-types";
import { emptyAccessPermissions } from "../src/account-access-model";
import { buildAccessPresetPermissions } from "../src/account-access-presets";

beforeAll(() => openAccountLinkDatabase(["account_auto_link"]), 90000);
afterAll(async () => db?.close());

let number = 0;
async function signup(kind = "instructor", institutionCode = "hwasun") {
  const user = randomUUID(), email = user + "@example.invalid";
  const name = "합성 지원자 " + ++number, phone = "010-0000-" + String(number).padStart(4, "0");
  const profile = { schemaVersion: 1, name, phone, kind, institutionCode };
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values ($1,$2,now(),$3)",
    [user, email, JSON.stringify({ onboarding_profile: profile })]);
  return { user, name, phone, email };
}
type Applicant = Awaited<ReturnType<typeof signup>>;
async function instructor({ name, phone, email }: Applicant, overrides = {}, scope = project) {
  const id = randomUUID();
  const data = { name, phone, email, status: "active", engagementType: "external", ...overrides };
  await db.query(`insert into public.portal_people_records(project_id,id,kind,data,revision,updated_by)
    values ($1,$2,'instructor',$3,1,$4)`, [scope, id, JSON.stringify(data), admin]);
  return id;
}
async function staff({ name, phone, email }: Applicant, linkedUser: string | null = null) {
  const id = randomUUID(), employeeNumber = id.toUpperCase();
  const data = { name, phone, email, employeeNumber, status: "active", hireDate: null, position: "", department: "교육팀", notes: "" };
  await db.query(`insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by,account_user_id)
    values ($1,$2,$3,$4,$5,$6)`, [project, id, employeeNumber, JSON.stringify(data), admin, linkedUser]);
  return id;
}
const link = (user: string, confirmation: string | null = null, expected = user) =>
  asActor<{ status: string; confirmation: string }>(user, "select public.portal_account_auto_link($1,$2) result", [expected, confirmation]);
const entry = (user: string) => asActor<AccessEntry>(user, "select public.portal_account_entry($1,true,true) result", [user]);
const command = (user: string, value: object, scope: string | null = project) => asActor(user,
  "select public.portal_account_command($1,$2,$3,$4) result", [scope, user, randomUUID(), JSON.stringify(value)]);
const waiting = { status: "waiting" };

it("checks a single exact match without exposing records, then grants only the established instructor scope once", async () => {
  const a = await signup();
  const id = await instructor(a, { phone: a.phone.replace(/^0/, "+82 "), email: a.email.toUpperCase() });
  const preview = await link(a.user);
  expect(preview).toEqual({ status: "match", kind: "instructor", name: a.name, confirmation: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect((await entry(a.user)).projects).toEqual([]);
  expect(await link(a.user, "yes")).toEqual(waiting);
  expect(await link(a.user, preview.confirmation)).toEqual({ status: "linked", projectId: project });
  const account = await entry(a.user);
  expect(account.projects).toHaveLength(1);
  expect(account.projects[0]).toMatchObject({ mode: "instructor", instructorId: id, canManage: false,
    permissions: buildAccessPresetPermissions("instructor","instructor") });
  expect(account.requests).toMatchObject([{ status: "approved", source: "verified_signup", revision: 2 }]);
  expect(await link(a.user, preview.confirmation)).toEqual(waiting);
  expect((await db.query(`select entity from portal_access_audit where actor_id=$1
    and request_id in (select id from portal_access_commands where actor_id=$1 and command->>'type'='autoLink')
    order by entity`, [a.user])).rows).toEqual([{ entity: "account" }, { entity: "linkRequest" }, { entity: "signupApproval" }]);
  await expect(asActor(a.user, "select public.portal_account_admin($1,$2) result", [project, a.user])).rejects.toMatchObject({ code: "42501" });
});

it("uses a verified Auth phone when roster email is unavailable; self-reported phone alone never grants", async () => {
  const a = await signup();
  await instructor(a, { email: "" });
  await db.query("update auth.users set phone=$2 where id=$1", [a.user, a.phone.replace(/-/g, "").replace(/^0/, "82")]);
  expect(await link(a.user)).toEqual(waiting);
  await db.query("update auth.users set phone_confirmed_at=now() where id=$1", [a.user]);
  const preview = await link(a.user);
  expect(preview.status).toBe("match");
  await db.query("update auth.users set phone_confirmed_at=null where id=$1", [a.user]);
  expect(await link(a.user, preview.confirmation)).toEqual(waiting);
});

it("rejects shared contacts and already claimed instructor records", async () => {
  const a = await signup();
  const id = await instructor(a);
  const b = await signup();
  await instructor(b, { email: a.email });
  expect(await link(a.user)).toEqual(waiting);
  expect(await link(b.user)).toEqual(waiting);
  await db.query("update auth.users set phone=$2,phone_confirmed_at=now() where id=$1", [a.user, a.phone]);
  const preview = await link(a.user);
  expect(preview.status).toBe("match");
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,instructor_id,permissions,revision,updated_by)
    values ($1,$2,'합성 기존 계정','instructor','active',$3,portal_private.access_teacher_defaults(),1,$4)`, [project, b.user, id, admin]);
  expect(await link(a.user, preview.confirmation)).toEqual(waiting);
  expect((await entry(a.user)).projects).toEqual([]);
});

it("activates staff baseline only, without inferring HR, team, inventory receiving or admin rights", async () => {
  const a = await signup("staff");
  const id = await staff(a);
  const preview = await link(a.user);
  expect(preview).toMatchObject({ status: "match", name: a.name, kind: "staff" });
  expect(await link(a.user, preview.confirmation)).toEqual({ status: "linked", projectId: project });
  expect((await entry(a.user)).projects).toMatchObject([{ mode: "staff", instructorId: null, canManage: false,
    permissions: emptyAccessPermissions() }]);
  expect(await asActor(a.user, "select public.portal_role_page_read_v5($1,$2) result", [project, a.user])).toMatchObject({ role: "staff", canManage: false });
  await expect(asActor(a.user, "select public.portal_staff_directory_read($1,$2) result", [project, a.user])).rejects.toMatchObject({ code: "42501" });
  expect((await db.query("select account_user_id from portal_staff_directory_records where id=$1", [id])).rows).toEqual([{ account_user_id: null }]);
  // Even if the verified address is later released, the same staff row is not reusable.
  await db.query("update auth.users set email='changed@example.invalid' where id=$1", [a.user]);
  const second = randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) select $2,$3,now(),raw_user_meta_data from auth.users where id=$1",
    [a.user, second, a.email]);
  expect(await link(second)).toEqual(waiting);
});

it("rechecks row revision, applicant identity, duplicates, cancellation and concurrent administrator decisions", async () => {
  const a = await signup();
  const id = await instructor(a);
  const preview = await link(a.user);
  expect(preview.status).toBe("match");
  await db.query("update portal_people_records set revision=revision+1 where id=$1", [id]);
  expect(await link(a.user, preview.confirmation)).toEqual(waiting);
  const next = await link(a.user);
  expect(next.confirmation).not.toEqual(preview.confirmation);
  await instructor(a, { email: "" });
  expect(await link(a.user, next.confirmation)).toEqual(waiting);
  expect(await link(a.user)).toEqual(waiting);
  const b = await signup();
  await instructor(b);
  const pending = await link(b.user);
  expect(await link(b.user, preview.confirmation)).toEqual(waiting);
  const request = (await entry(b.user)).requests[0];
  await command(admin, { type: "rejectSignup", requestId: request.id, expectedRevision: 1, reason: "합성 검토" });
  expect(await link(b.user, pending.confirmation)).toEqual(waiting);
  expect((await entry(b.user)).projects).toEqual([]);
  const c = await signup();
  await instructor(c);
  const cancelled = await link(c.user);
  await command(c.user, { type: "cancelRequest", id: (await entry(c.user)).requests[0].id, expectedRevision: 1 }, null);
  expect(await link(c.user, cancelled.confirmation)).toEqual(waiting);
  await command(c.user, { type: "requestSignup", name: c.name, phone: c.phone, kind: "instructor", institutionCode: "hwasun" }, null);
  expect(await link(c.user)).toEqual(waiting);
});

it("does not substitute changed account metadata, other institutions, inactive records, linked employees or volunteers", async () => {
  const a = await signup();
  await instructor(a, {}, other);
  await instructor(a, { status: "inactive" });
  await instructor(a, { name: "다른 사람" });
  await instructor(a, { phone: "****" + a.phone.slice(-4) });
  await db.query(`update auth.users set raw_user_meta_data=jsonb_set(raw_user_meta_data,'{onboarding_profile,name}','"다른 사람"') where id=$1`, [a.user]);
  expect(await link(a.user)).toEqual(waiting);
  const b = await signup("staff");
  await staff(b, admin);
  expect(await link(b.user)).toEqual(waiting);
  const c = await signup("volunteer");
  await staff(c);
  expect(await link(c.user)).toEqual(waiting);
  const d = await signup();
  await instructor(d, { endDate: "2000-01-01" });
  expect(await link(d.user)).toEqual(waiting);
  const e = await signup();
  await instructor(e);
  await staff(e);
  expect(await link(e.user)).toEqual(waiting);
});

it("blocks stale approvals when the administrator has suspended or revoked access", async () => {
  const a = await signup("staff");
  await staff(a);
  const preview = await link(a.user);
  expect(preview.status).toBe("match");
  await command(admin, { type: "saveAccount", userId: a.user, name: a.name, expectedRevision: 0,
    kind: "staff", status: "suspended", instructorId: null, permissions: emptyAccessPermissions() });
  expect(await link(a.user, preview.confirmation)).toEqual(waiting);
  await command(admin, { type: "unlinkAccount", userId: a.user, expectedRevision: 1 });
  expect(await link(a.user)).toEqual(waiting);
  expect((await entry(a.user)).projects).toEqual([]);
});

it("locks down private lookups and requires the same active, verified actor", async () => {
  const a = await signup();
  await instructor(a);
  await expect(link(a.user, null, admin)).rejects.toMatchObject({ code: "42501" });
  await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1", [a.user]);
  await expect(link(a.user)).rejects.toMatchObject({ code: "42501" });
  await expect(asActor(a.user, "select * from public.portal_people_records", [])).rejects.toMatchObject({ code: "42501" });
  const acl = await db.query(`select has_function_privilege('anon','public.portal_account_auto_link(uuid,text)','execute') as anonymous,
    has_function_privilege('service_role','public.portal_account_auto_link(uuid,text)','execute') as service,
    has_function_privilege('authenticated','portal_private.auto_link_candidate(uuid,uuid,text,text,text,text,text)','execute') as candidate,
    has_function_privilege('authenticated','portal_private.auto_link_phone(uuid)','execute') as phone,
    has_table_privilege('portal_signup_matcher','public.portal_people_records','update') as can_write`);
  expect(acl.rows).toEqual([{ anonymous: false, service: false, candidate: false, phone: false, can_write: false }]);
});
