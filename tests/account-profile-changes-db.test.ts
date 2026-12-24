import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

const pending = randomUUID(), outsider = randomUUID();
type History = { actorId: string; projectId: string; hasMore: boolean; changes: {
  id: string; userId: string; label: string; field: string; previous: string | null; current: string | null;
}[] };
const read = (scope = project, actor = admin, expected = actor, before: string | null = null, field: string | null = null, search: string | null = null) =>
  asActor<History>(actor, "select public.portal_account_profile_history($1,$2,$3,$4,$5) result", [scope, expected, before, field, search]);

beforeAll(async () => {
  await openAccountLinkDatabase(["account_profile_changes"]);
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values ($1,'sample@example.invalid',now(),$2),($3,'other@example.invalid',now(),'{}')", [
    pending, JSON.stringify({ onboarding_profile: { schemaVersion: 1, institutionCode: "hwasun", kind: "staff", name: "합성 신청자", phone: "01000000000" } }), outsider,
  ]);
}, 90000);
afterAll(async () => db?.close());

it("records only completed changes for linked accounts in the correct institution", async () => {
  await db.query("update auth.users set email_change='next@example.invalid', raw_user_meta_data=raw_user_meta_data || '{\"extra\":true}' where id=$1", [pending]);
  await db.query("update auth.users set encrypted_password='unlinked' where id=$1", [outsider]);
  expect((await read()).changes).toHaveLength(0);
  await db.query("update auth.users set raw_user_meta_data=raw_user_meta_data || '{\"display_name\":\"합성 계정\"}', encrypted_password='never-copy-this', email='next@example.invalid' where id=$1", [pending]);
  const history = await read();
  expect(history).toMatchObject({ actorId: admin, projectId: project, hasMore: false });
  expect(history.changes).toHaveLength(3);
  expect(history.changes.every(row => row.userId === pending && row.label === "합성 신청자")).toBe(true);
  expect(history.changes.find(row => row.field === "password")).toMatchObject({ previous: null, current: null });
  expect(history.changes.find(row => row.field === "display_name")).toMatchObject({ previous: null, current: "합성 계정" });
  expect(history.changes.find(row => row.field === "email")).toMatchObject({ previous: "s***@e***", current: "n***@e***" });
  expect(JSON.stringify((await db.query("select * from portal_private.account_profile_changes")).rows)).not.toMatch(/never-copy-this|sample@|next@|01000000000|unlinked/);
  expect((await read(other)).changes).toHaveLength(0);
  await db.query("update public.portal_access_link_requests set status='cancelled' where user_id=$1", [pending]);
  await db.query("update auth.users set encrypted_password='after-cancel' where id=$1", [pending]);
  expect((await read()).changes).toHaveLength(3);
});

it("denies cross-account and cross-project reads, direct table access and forged writes", async () => {
  await expect(read(project, pending)).rejects.toMatchObject({ code: "42501" });
  await expect(read(project, admin, outsider)).rejects.toMatchObject({ code: "42501" });
  await expect(read(randomUUID())).rejects.toMatchObject({ code: "42501" });
  await expect(asActor(admin, "select count(*) result from portal_private.account_profile_changes", [])).rejects.toMatchObject({ code: "42501" });
  await expect(asActor(admin, "delete from portal_private.account_profile_changes returning id result", [])).rejects.toMatchObject({ code: "42501" });
  await expect(asActor(admin, "insert into portal_private.account_profile_changes(project_id,user_id,account_label,field) values ($1,$2,'fake','password') returning id result", [project, admin])).rejects.toMatchObject({ code: "42501" });
  expect((await db.query("select has_function_privilege('anon','public.portal_account_profile_history(uuid,uuid,bigint,text,text)','execute') as permitted")).rows).toEqual([{ permitted:false }]);
});

it("paginates actual direct membership changes and limits search to the institution", async () => {
  for (let i=0; i<31; i++) await db.query("update auth.users set raw_user_meta_data=$2 where id=$1", [admin, JSON.stringify({ display_name: "검토 " + i })]);
  const first = await read(other, admin, admin, null, "display_name", admin);
  expect(first.changes).toHaveLength(30);
  expect(first.hasMore).toBe(true);
  const second = await read(other, admin, admin, first.changes[29].id, "display_name", admin);
  expect(second.hasMore).toBe(false);
  expect(second.changes.map(c=>c.current)).toEqual(["검토 0"]);
  expect((await read(other, admin, admin, null, "email")).changes).toHaveLength(0);
  await expect(read(other, admin, admin, null, "unknown")).rejects.toMatchObject({ code: "22023" });
});
