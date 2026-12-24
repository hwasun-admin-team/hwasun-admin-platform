import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

beforeAll(() => openAccountLinkDatabase([
  "account_auto_link", "account_page_requests", "account_profile_changes", "account_review_overview",
]), 90000);
afterAll(async () => db?.close());

type Overview = {
  actorId: string; projectId: string; asOf: string; signups: number; links: number;
  changes: number; pages: number; autoLinks: number;
  activity: { id: string; name: string; userId: string; kind: string; at: string }[];
};
const read = (scope = project, actor = admin, expected = actor) => asActor<Overview>(actor,
  "select public.portal_account_review_overview($1,$2) result", [scope, expected]);
const account = (actor: string, scope: string | null, command: object) => asActor<{ id: string; revision: number }>(actor,
  "select public.portal_account_command($1,$2,$3,$4) result", [scope, actor, randomUUID(), JSON.stringify(command)]);
const pages = (actor: string, action = "read", id: string | null = null, page: string | null = null) =>
  asActor<{ choices: string[] }>(actor, "select public.portal_account_page_requests($1,$2,$3,$4,$5) result", [other, actor, action, id, page]);
const auto = (actor: string, token: string | null = null) => asActor<{ status: string; confirmation: string }>(actor,
  "select public.portal_account_auto_link($1,$2) result", [actor, token]);

let serial = 0;
async function applicant(kind?: string, institutionCode = "hwasun") {
  const user = randomUUID(), email = user + "@example.invalid", name = "합성 지원자 " + ++serial;
  const phone = "010-1234-" + String(serial).padStart(4, "0");
  const profile = { schemaVersion: 1, kind, name, phone, institutionCode };
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values ($1,$2,now(),$3)",
    [user, email, JSON.stringify(kind ? { onboarding_profile: profile } : {})]);
  return { user, email, name, phone };
}

async function staffMember(scope: string) {
  const { user, name, phone } = await applicant();
  const institutionCode = scope === project ? "hwasun" : "synthetic-other";
  const row = await account(user, null, { type: "requestSignup", kind: "staff", institutionCode, name, phone });
  await account(admin, scope, { type: "approveSignup", requestId: row.id, expectedRevision: row.revision, preset: "education",
    instructorId: null, expectedInstructorRevision: null, expectedAccountRevision: 0 });
  return user;
}

it("enforces project administration and denies the same JWT immediately after revocation", async () => {
  const user = await staffMember(project);
  const operator = (command: object) => asActor<{ revision: number }>(admin, "select public.portal_operator_command($1,$2,$3,$4) result",
    [project, admin, randomUUID(), JSON.stringify({ userId: user, reason: "계정 검토 권한 확인", ...command })]);
  const denied = { code: "42501" };
  await expect(read(project, user)).rejects.toMatchObject(denied);
  await expect(read(project, user, admin)).rejects.toMatchObject(denied);
  await expect(read(project, admin, user)).rejects.toMatchObject(denied);
  const appointment = await operator({ type: "appointOperator", expectedAccountRevision: 1, expectedOperatorRevision: 0 });
  expect(await read(project, user)).toMatchObject({ actorId: user, projectId: project });
  await expect(read(other, user)).rejects.toMatchObject(denied);
  await operator({ type: "revokeOperator", expectedRevision: appointment.revision });
  await expect(read(project, user)).rejects.toMatchObject(denied);
  for (const role of ["anon", "service_role"]) {
    expect((await db.query("select has_function_privilege($1,'public.portal_account_review_overview(uuid,uuid)','execute') allowed",
      [role])).rows).toEqual([{ allowed: false }]);
  }
});

it("separates quick signups, legacy instructor links, pending pages and manual approvals", async () => {
  expect(await read(other)).toEqual({ actorId: admin, projectId: other, asOf: expect.any(String),
    signups: 0, links: 0, pages: 0, changes: 0, autoLinks: 0, activity: [] });
  const member = await staffMember(other);
  const pendingId = randomUUID();
  await pages(member, "request", pendingId, (await pages(member)).choices[0]);
  await applicant("instructor", "synthetic-other");
  await applicant("volunteer", "synthetic-other");
  const institutionCode = "synthetic-other";
  for (const type of ["requestSignup", "requestLink"]) {
    const { user, name, phone } = await applicant();
    await account(user, null, { type, institutionCode, name, phone, ...(type === "requestSignup" ? { kind: "staff" } : {}) });
  }
  expect(await read(other)).toMatchObject({ signups: 3, links: 1, pages: 1, changes: 0, autoLinks: 0, activity: [] });
  expect(await read()).toMatchObject({ signups: 0, links: 0, pages: 0 });
  await pages(admin, "reject", pendingId);
  expect((await read(other)).pages).toBe(0);
});

it("uses only approval snapshots, limits activity separately from seven-day counts and omits contact details", async () => {
  const history = [];
  for (let i = 0; i < 31; i++) {
    const kind = i === 30 ? "staff" : "instructor";
    const { user, name, phone, email } = await applicant(kind);
    const id = randomUUID(), employeeNumber = id.toUpperCase();
    const data = { name, phone, email, status: "active" };
    if (kind === "staff") {
      await db.query(`insert into public.portal_staff_directory_records(project_id,id,employee_number,data,updated_by)
        values ($1,$2,$3,$4,$5)`, [project, id, employeeNumber, JSON.stringify({ ...data, employeeNumber,
        hireDate: null, position: "", department: "교육팀", notes: "" }), admin]);
    } else {
      await db.query(`insert into public.portal_people_records(project_id,id,kind,data,revision,updated_by)
        values ($1,$2,'instructor',$3,1,$4)`, [project, id, JSON.stringify({ ...data, engagementType: "external" }), admin]);
    }
    const preview = await auto(user);
    expect((await auto(user, preview.confirmation)).status).toEqual("linked");
    const request = (await db.query<{id: string}>("select id from public.portal_access_link_requests where user_id=$1", [user])).rows[0];
    history.unshift({ id: request.id, name, userId: user, kind, at: expect.any(String) });
  }
  const latest = history[0].userId;
  await db.query("update public.portal_access_accounts set name='다른 이름' where user_id=$1", [latest]);
  await db.query(`update auth.users set raw_user_meta_data=raw_user_meta_data || '{"display_name":"새 계정명"}',
    encrypted_password='synthetic' where id=$1`, [latest]);
  const overview = await read();
  expect(overview).toMatchObject({ changes: 2, autoLinks: 31, signups: 0 });
  expect(overview.activity).toEqual(history.slice(0, 30));
  expect(Date.parse(overview.asOf)).toBeGreaterThanOrEqual(Date.parse(overview.activity[0].at));
  expect(await read(other)).toMatchObject({ changes: 0, autoLinks: 0, activity: [] });

  await db.query("update portal_private.account_profile_changes set changed_at=now()-interval '8 days' where user_id=$1 and field='password'", [latest]);
  await db.query("update public.portal_access_audit set created_at=created_at-interval '8 days' where project_id=$1 and entity='signupApproval'", [project]);
  const older = await read();
  expect(older).toMatchObject({ changes: 1, autoLinks: 0 });
  expect(older.activity).toEqual(history.slice(0, 30));
}, 30000);
