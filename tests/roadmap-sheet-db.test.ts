import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { admin, asActor, db, openAccountLinkDatabase, other, project } from "./account-link-db-fixture";

const developer = randomUUID(), reviewer = randomUUID(), peer = randomUUID(), unverified = randomUUID();
const employee = randomUUID(), suspended = randomUUID(), outsider = randomUUID(), redacted = randomUUID();
const category = { id: "education", title: "교육 운영" };
const item = { id: "first", categoryId: category.id, title: "강의 자료", idea: "지난 자료 확인\n개선점 기록",
  team: "교육팀", assigneeId: "", dueOn: "2028-02-29", priority: "우선", status: "구상" };
const document = { categories: [category], items: [item, { ...item, id: randomUUID(), assigneeId: employee }] };
type Snapshot = { revision: number; document: typeof document | null; canEdit: boolean; people: { id: string; name: string; team: string }[] };
const read = (actor: string, scope = project, expected = actor) =>
  asActor<Snapshot>(actor, "select public.portal_roadmap_sheet_v1($1,$2) result", [scope, expected]);
const save = (actor: string, revision: number | null, payload: unknown, scope = project) =>
  asActor<Snapshot>(actor, "select public.portal_roadmap_sheet_v1($1,$2,$3,$4) result",
    [scope, actor, revision, payload === null ? null : JSON.stringify(payload)]);
const denied = { code: "42501" }, stale = { code: "40001" }, invalid = { code: "22023" };

beforeAll(async () => {
  await openAccountLinkDatabase(["project_update_history", "roadmap_sheet"]);
  for (const actor of [developer, reviewer, peer, unverified, employee, suspended, outsider, redacted]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1::uuid,$2,case when $1::uuid<>$3 then now() end)",
      [actor, actor + "@example.invalid", unverified]);
  }
  await db.query(`insert into public.portal_memberships values ($1,$2,'developer'),($1,$3,'reviewer'),
    ($1,$4,'reviewer'),($1,$5,'developer'),($6,$7,'reviewer')`, [project, developer, reviewer, peer, unverified, other, outsider]);
  await db.query(`insert into public.portal_role_page_settings(project_id,policies,revision,updated_by)
    values($1,'{"operator":["roadmap"]}',1,$3),($2,'{"operator":["roadmap"]}',1,$3)`, [project, other, admin]);
  await db.query(`insert into public.portal_access_accounts(project_id,user_id,name,kind,status,permissions,revision,updated_by)
    values($1,$2,'담당 직원','staff','active',portal_private.access_signup_permissions('education'),1,$5),
          ($1,$3,'퇴직 직원','staff','suspended',portal_private.access_signup_permissions('admin'),1,$5),
          ($1,$4,'private@example.invalid','staff','active',portal_private.access_signup_permissions('admin'),1,$5)`,
    [project, employee, suspended, redacted, admin]);
}, 90_000);
beforeEach(async () => {
  await db.exec("delete from portal_private.roadmap_sheets");
  await db.query("update public.portal_role_page_settings set blocked_pages='{}' where project_id=$1", [project]);
});
afterAll(async () => { await db?.close(); });

it("starts empty, limits directory fields and scope, and permits only editors to publish", async () => {
  const initial = await read(admin);
  expect(initial).toMatchObject({ revision: 0, document: null, canEdit: true });
  expect(initial.people.map(p => p.id).sort()).toEqual([admin, developer, reviewer, peer, employee, redacted].sort());
  expect(initial.people).toContainEqual({ id: employee, name: "담당 직원", team: "교육팀" });
  expect(initial.people).toContainEqual({ id: redacted, name: "직원", team: "행정팀" });
  expect(JSON.stringify(initial)).not.toContain("@");
  expect(await read(reviewer)).toEqual({ revision: 0, document: null, canEdit: false,
    people: [{ id: reviewer, name: "검토 참여자", team: "" }] });
  await expect(save(reviewer, 0, document)).rejects.toMatchObject(denied);
  expect(await save(developer, 0, document)).toEqual({ ...initial, revision: 1, document });
  await expect(save(admin, 0, document)).rejects.toMatchObject(stale);
  expect((await read(reviewer)).people.map(p => p.id).sort()).toEqual([employee, reviewer].sort());
  expect((await read(admin, other)).document).toBeNull();
});

it("checks the complete stored document for a single self-claim or release and resolves competing edits by revision", async () => {
  const third = { ...item, id: "third", team: "", dueOn: "", priority: "나중", status: "진행" };
  const board = { ...document, items: [...document.items, third] };
  await save(admin, 0, board);
  const assign = (id: string) => ({ ...board, items: [...document.items, { ...third, assigneeId: id }] });
  const mine = assign(reviewer);
  for (const proposed of [
    board, assign(peer), { ...mine, items: [{ ...item, assigneeId: reviewer }, ...mine.items.slice(1)] },
    { ...mine, categories: [{ ...category, title: "분야 변경" }] }, { ...mine, extra: 1 },
    { ...mine, items: [...mine.items].reverse() }, { ...mine, items: mine.items.slice(1) },
    { ...mine, items: [...mine.items, { ...item, id: "new" }] },
    { ...mine, items: [...document.items, { ...mine.items[2], status: "완료" }] },
    { ...board, items: [item, { ...board.items[1], assigneeId: "" }, third] },
  ]) await expect(save(reviewer, 1, proposed)).rejects.toMatchObject(denied);
  expect(await save(reviewer, 1, mine)).toMatchObject({ canEdit: false, revision: 2, document: mine });
  await expect(save(peer, 1, assign(peer))).rejects.toMatchObject(stale);
  await expect(save(admin, 1, board)).rejects.toMatchObject(stale);
  await expect(save(peer, 2, board)).rejects.toMatchObject(denied);
  await expect(save(peer, 2, assign(peer))).rejects.toMatchObject(denied);
  expect((await read(developer)).document).toEqual(mine);
  expect(await save(reviewer, 2, board)).toMatchObject({ revision: 3, document: board });
  expect(await save(peer, 3, assign(peer))).toMatchObject({ revision: 4, document: assign(peer) });
});

it("accepts the supported maximum lengths and counts, Unicode, line breaks and empty fields", async () => {
  const categories = Array.from({ length: 60 }, (_, i) => ({ id: String(i).padStart(64, "x"), title: String(i).padStart(100, "가") }));
  const items = Array.from({ length: 250 }, (_, i) => ({ ...item, id: String(i).padStart(64, "y"),
    categoryId: categories[i % categories.length].id, title: "나".repeat(140), idea: "가\n나".repeat(200),
    team: "팀".repeat(30), dueOn: "", priority: "일반", status: "완료" }));
  const maximum = { categories, items };
  expect((await save(admin, 0, maximum)).document).toEqual(maximum);
  await expect(save(admin, 1, { ...maximum, categories: [...categories, category] })).rejects.toMatchObject(invalid);
  await expect(save(admin, 1, { ...maximum, items: [...items, { ...item, categoryId: categories[0].id }] })).rejects.toMatchObject(invalid);
  const empty = { categories: [category], items: [] };
  expect(await save(developer, 1, empty)).toMatchObject({ revision: 2, document: empty });
});

it("rejects invalid shapes, types, text, IDs, references, foreign or inactive staff and impossible dates atomically", async () => {
  const before = await save(admin, 0, document);
  const changes = [
    { id: "UPPER" }, { id: "x".repeat(65) }, { id: 1 }, { id: "" }, { categoryId: "missing" },
    { title: " " }, { title: "제목\n두 줄" }, { title: "가".repeat(141) }, { title: null },
    { idea: 1 }, { idea: "x".repeat(601) }, { team: "팀 " }, { team: "팀".repeat(31) }, { team: [] },
    { assigneeId: "not-a-uuid" }, { assigneeId: outsider }, { assigneeId: suspended }, { assigneeId: unverified },
    { assigneeId: null }, { priority: "긴급" }, { status: "취소" }, { dueOn: "2027-02-29" }, { dueOn: "2027-1-01" },
    { dueOn: "2027-01-01T00:00:00Z" }, { dueOn: "1899-12-31" }, { dueOn: "2201-01-01" },
    { extra: "x" }, { idea: undefined },
  ];
  for (const candidate of [
    {}, [], { ...document, extra: false }, { ...document, categories: null }, { ...document, items: {} },
    { categories: [], items: [] }, { ...document, categories: [category, { ...category, id: "dup" }] },
    { ...document, categories: [category, { ...category, title: "다른 분야" }] }, { ...document, items: [item, item] },
    { ...document, items: [null] }, { ...document, categories: [1] },
    { categories: [{ ...category, title: "가".repeat(101) }], items: [] }, { categories: [{ id: 1, title: "분야" }], items: [] },
    ...changes.map(change => ({ ...document, items: [document.items[1], { ...item, ...change }] })),
  ]) await expect(save(developer, 1, candidate)).rejects.toMatchObject(invalid);
  await expect(save(admin, null, document)).rejects.toMatchObject(invalid);
  await expect(save(admin, 1, null)).rejects.toMatchObject(invalid);
  await expect(save(admin, -1, document)).rejects.toMatchObject(invalid);
  expect(await read(admin)).toEqual(before);
});

it("verifies membership, actor, role page blocks and access changes on every operation", async () => {
  await save(admin, 0, document);
  for (const actor of [unverified, employee, outsider, suspended]) {
    await expect(read(actor)).rejects.toMatchObject(denied);
    await expect(save(actor, 1, document)).rejects.toMatchObject(denied);
  }
  await expect(read(reviewer, project, admin)).rejects.toMatchObject(denied);
  await expect(read(developer, other)).rejects.toMatchObject(denied);
  await db.query(`update public.portal_role_page_settings set blocked_pages='{"staff":["roadmap"]}' where project_id=$1`, [project]);
  await expect(read(reviewer)).rejects.toMatchObject(denied);
  await expect(save(developer, 1, document)).rejects.toMatchObject(denied);
  expect(await read(admin)).toMatchObject({ canEdit: true, revision: 1, document });
});

it("exposes no direct storage or validator privileges and restricts the public RPC to authenticated sessions", async () => {
  for (const role of ["anon", "authenticated", "service_role"]) {
    const { rows } = await db.query(`select
      has_table_privilege($1,'portal_private.roadmap_sheets','select,insert,update,delete') as direct,
      has_function_privilege($1,'portal_private.roadmap_sheet_valid(jsonb,jsonb)','execute') as validator,
      has_function_privilege($1,'portal_private.roadmap_self_assignment(jsonb,jsonb,uuid)','execute') as assignment,
      has_function_privilege($1,'public.portal_roadmap_sheet_v1(uuid,uuid,integer,jsonb)','execute') as rpc`, [role]);
    expect(rows).toEqual([{ direct: false, validator: false, assignment: false, rpc: role === "authenticated" }]);
  }
});
