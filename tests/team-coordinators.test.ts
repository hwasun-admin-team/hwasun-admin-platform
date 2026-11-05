import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Disposable synthetic Auth schema only. No hosted Auth, actual accounts or RLS calls.
const sql = readFileSync("scripts/grant-team-coordinators.sql", "utf8")
  .replaceAll("qba36300@gmail.com", "partner-a@example.invalid")
  .replaceAll("wwemy28@gmail.com", "partner-b@example.invalid")
  .replaceAll("89dfa6ca-8ac7-4c87-a4ed-c09e608462fd", "00000000-0000-4000-8000-000000000010")
  .replaceAll("화순 공동제작 개발 검증", "synthetic target project");
const committed = sql.replace("\nrollback; -- 실제 적용", "\ncommit; -- 실제 적용");
const target = "00000000-0000-4000-8000-000000000010";
const other = "00000000-0000-4000-8000-000000000011";
const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
const owner = "00000000-0000-4000-8000-000000000003";
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz,
      banned_until timestamptz, deleted_at timestamptz, is_anonymous boolean);
    create table public.portal_projects(id uuid primary key, name text);
    create table public.portal_memberships(project_id uuid references portal_projects,
      user_id uuid references auth.users, role text check(role in ('coordinator','developer','reviewer')),
      primary key(project_id,user_id));
    insert into auth.users values
      ('${a}','partner-a@example.invalid',now(),null,null,false),
      ('${b}','partner-b@example.invalid',now(),null,null,false),
      ('${owner}','owner@example.invalid',now(),null,null,false);
    insert into portal_projects values
      ('${target}','synthetic target project'), ('${other}','other project');
    insert into portal_memberships values
      ('${target}','${a}','developer'), ('${target}','${owner}','coordinator'),
      ('${other}','${a}','reviewer');
  `);
  return db;
}
async function memberships(db: PGlite) {
  return (await db.query("select project_id, user_id, role from portal_memberships order by project_id,user_id")).rows;
}
it("approved coordinator grant defaults to rollback with existing roles preserved", async () => {
  const db = await fixture();
  try {
    const before = await memberships(db);
    expect(sql).toMatch(/\nrollback;/);
    await db.exec(sql);
    expect(await memberships(db)).toEqual(before);
  } finally { await db.close(); }
}, 15000);

it("committed grant promotes both peers idempotently and preserves owner and other projects", async () => {
  const db = await fixture();
  try {
    await db.exec(committed);
    const expected = [
      { project_id: target, user_id: a, role: "coordinator" },
      { project_id: target, user_id: b, role: "coordinator" },
      { project_id: target, user_id: owner, role: "coordinator" },
      { project_id: other, user_id: a, role: "reviewer" },
    ];
    expect(await memberships(db)).toEqual(expected);
    await db.exec(committed);
    expect(await memberships(db)).toEqual(expected);
  } finally { await db.close(); }
}, 15000);

it("missing or duplicate identities abort both grants without partial promotion", async () => {
  const db = await fixture();
  try {
    const before = await memberships(db);
    await db.exec(`delete from auth.users where id='${b}'`);
    await expect(db.exec(committed)).rejects.toThrow("Exactly one registered Auth identity");
    await db.exec("rollback");
    expect(await memberships(db)).toEqual(before);
    await db.exec(`insert into auth.users values('${b}','PARTNER-A@EXAMPLE.INVALID',now(),null,null,false)`);
    await expect(db.exec(committed)).rejects.toThrow("Exactly one registered Auth identity");
    await db.exec("rollback");
    expect(await memberships(db)).toEqual(before);
  } finally { await db.close(); }
}, 15000);

it("unconfirmed, deleted, banned and anonymous accounts or project mismatch abort the grant", async () => {
  const db = await fixture();
  try {
    const before = await memberships(db);
    for (const invalid of [
      "email_confirmed_at=null", "deleted_at=now()", "banned_until=now()+interval '1 day'",
      "is_anonymous=true", "is_anonymous=null",
    ]) {
      await db.exec(`update auth.users set email_confirmed_at=now(),deleted_at=null,banned_until=null,is_anonymous=false;
        update auth.users set ${invalid} where id='${b}'`);
      await expect(db.exec(committed)).rejects.toThrow("Confirmed active nonanonymous users");
      await db.exec("rollback");
      expect(await memberships(db)).toEqual(before);
    }
    await db.exec("update auth.users set is_anonymous=false");
    await db.exec(`update portal_projects set name='wrong project' where id='${target}'`);
    await expect(db.exec(committed)).rejects.toThrow("Approved project ID/name mismatch");
    await db.exec("rollback");
    expect(await memberships(db)).toEqual(before);
  } finally { await db.close(); }
}, 20000);
