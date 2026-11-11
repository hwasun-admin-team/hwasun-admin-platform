import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
// PGlite cold startup can exceed5 seconds when SQL fixtures run in parallel.
// Isolated synthetic schema. This does not inspect or change hosted Auth.
const template = [
  ...readFileSync("docs/membership-operations.md", "utf8").replace(/\r\n/g, "\n").matchAll(
    /```sql\n([\s\S]*?)```/g,
  ),
][1][1];
const user = "00000000-0000-4000-8000-000000000001";
const project = "00000000-0000-4000-8000-000000000002";
function prepared() {
  return template
    .replace("approved_user uuid := null", `approved_user uuid := '${user}'`)
    .replace(
      "approved_project uuid := null",
      `approved_project uuid := '${project}'`,
    )
    .replace(
      "approved_project_name text := null",
      "approved_project_name text := 'fixture'",
    );
}
async function fixture() {
  const db = new PGlite();
  await db.exec(
    `create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz,deleted_at timestamptz,is_anonymous boolean); create table public.portal_projects(id uuid primary key,name text); create table public.portal_memberships(project_id uuid references portal_projects,user_id uuid references auth.users,role text,primary key(project_id,user_id)); insert into auth.users values('${user}',now(),null,null,false); insert into portal_projects values('${project}','fixture');`,
  );
  return db;
}
it("draft role SQL defaults to rollback and does not overwrite existing membership", async () => {
  const db = await fixture();
  try {
    await db.exec(prepared());
    expect(
      (await db.query("select * from portal_memberships")).rows,
    ).toHaveLength(0);
    // Commit here is only against disposable in-memory fixtures.
    await db.exec(
      prepared().replace("rollback; -- COMMIT", "commit; -- COMMIT"),
    );
    await expect(db.exec(prepared())).rejects.toThrow(
      "Membership already exists",
    );
    await db.exec("rollback");
    expect(
      (await db.query("select role from portal_memberships")).rows,
    ).toEqual([{ role: "reviewer" }]);
  } finally {
    await db.close();
  }
}, 15000);
it("draft role SQL rejects absent input, inactive users and mismatched project", async () => {
  const db = await fixture();
  try {
    await expect(db.exec(template)).rejects.toThrow("Exact approved");
    await db.exec("rollback");
    for (const patch of [
      "email_confirmed_at=null",
      "deleted_at=now()",
      "banned_until=now()+interval '1 day'",
      "is_anonymous=true",
    ]) {
      await db.exec(
        `update auth.users set email_confirmed_at=now(),deleted_at=null,banned_until=null,is_anonymous=false; update auth.users set ${patch}`,
      );
      await expect(db.exec(prepared())).rejects.toThrow(
        "Confirmed active nonanonymous user required",
      );
      await db.exec("rollback");
    }
    await db.exec("update auth.users set is_anonymous=false");
    await expect(
      db.exec(prepared().replace("'fixture'", "'wrong-project'")),
    ).rejects.toThrow("Approved project mismatch");
    await db.exec("rollback");
    expect(
      (await db.query("select * from portal_memberships")).rows,
    ).toHaveLength(0);
  } finally {
    await db.close();
  }
}, 15000);
