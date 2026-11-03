import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect } from "vitest";
let db: PGlite, project: string;
const C = "00000000-0000-4000-8000-000000000001",
  A = "00000000-0000-4000-8000-000000000002",
  B = "00000000-0000-4000-8000-000000000003",
  R = "00000000-0000-4000-8000-000000000004",
  N = "00000000-0000-4000-8000-000000000005";
const AREA = "10000000-0000-4000-8000-000000000001",
  OTHER = "10000000-0000-4000-8000-000000000002",
  P2 = "20000000-0000-4000-8000-000000000001";
let task: string;
let baselineTasks: unknown[];
async function asUser(user: string, sql: string) {
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub','${user}',false)`,
  );
  try {
    return await db.query(sql);
  } finally {
    await db.exec("reset role");
  }
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    `create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`,
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261103025346_collaboration_portal.sql",
      "utf8",
    ),
  );
  project = (await db.query<{ id: string }>("select id from portal_projects"))
    .rows[0].id;
  await db.exec(
    `insert into auth.users values('${C}'),('${A}'),('${B}'),('${R}'),('${N}');insert into portal_memberships values('${project}','${C}','coordinator'),('${project}','${A}','developer'),('${project}','${B}','developer'),('${project}','${R}','reviewer');insert into portal_projects values('${P2}','다른 프로젝트');insert into portal_memberships values('${P2}','${C}','coordinator');`,
  );
  baselineTasks = (
    await db.query("select id,owner from portal_tasks order by id")
  ).rows;
  await db.exec(
    readFileSync("docs/schema/workstream-access-proposal.sql", "utf8"),
  );
  await asUser(
    C,
    `insert into portal_workstreams(project_id,id,title) values('${project}','${AREA}','전자결재'),('${project}','${OTHER}','교육기록')`,
  );
  await asUser(
    C,
    `insert into portal_workstream_assignments(project_id,workstream_id,user_id) values('${project}','${AREA}','${A}'),('${project}','${OTHER}','${B}'),('${project}','${AREA}','${R}')`,
  );
  task = (await db.query<{ id: string }>("select id from portal_tasks limit 1"))
    .rows[0].id;
  await asUser(
    C,
    `update portal_tasks set workstream_id='${AREA}',assignee_user_id='${A}' where id='${task}'`,
  );
}, 30000);
afterAll(async () => {
  await db.close();
});
it("draft only: existing tasks and original display owner survive; new RLS tables have no anonymous or definer access", async () => {
  expect(
    (await db.query("select id,owner from portal_tasks order by id")).rows,
  ).toEqual(baselineTasks);
  expect(
    (
      await db.query(
        "select relrowsecurity from pg_class where relname in ('portal_workstreams','portal_workstream_assignments')",
      )
    ).rows,
  ).toEqual([{ relrowsecurity: true }, { relrowsecurity: true }]);
  expect(
    (
      await db.query(
        "select 1 from pg_proc where pronamespace='portal_private'::regnamespace and prosecdef",
      )
    ).rows,
  ).toHaveLength(0);
  await db.exec("set role anon");
  try {
    await expect(
      db.query("select * from portal_workstreams"),
    ).rejects.toThrow();
  } finally {
    await db.exec("reset role");
  }
});
it("members see areas, nonmembers see none, another project cannot be linked", async () => {
  expect(
    (await asUser(A, "select * from portal_workstreams")).rows,
  ).toHaveLength(2);
  expect(
    (await asUser(N, "select * from portal_workstreams")).rows,
  ).toHaveLength(0);
  await expect(
    asUser(
      C,
      `insert into portal_workstreams(project_id,title,parent_id) values('${P2}','cross','${AREA}')`,
    ),
  ).rejects.toThrow("foreign key");
});
it("only coordinator assigns; FK rejects nonmember and own metadata cannot elevate", async () => {
  await expect(
    asUser(
      A,
      `insert into portal_workstream_assignments(project_id,workstream_id,user_id) values('${project}','${OTHER}','${A}')`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(
      C,
      `insert into portal_workstream_assignments(project_id,workstream_id,user_id) values('${project}','${AREA}','${N}')`,
    ),
  ).rejects.toThrow();
  expect(
    (await asUser(A, "select user_id from portal_workstream_assignments")).rows,
  ).toEqual([{ user_id: A }]);
  await asUser(
    A,
    `select set_config('request.jwt.claim.user_metadata','{"role":"coordinator"}',false)`,
  );
  await expect(
    asUser(
      A,
      `insert into portal_workstreams(project_id,title) values('${project}','forged')`,
    ),
  ).rejects.toThrow();
});
it("replaced broad task policy permits only active assigned developer; reviewer assignment does not elevate", async () => {
  expect(
    (
      await asUser(
        A,
        `update portal_tasks set blocked='내 작업' where id='${task}' returning id`,
      )
    ).rows,
  ).toHaveLength(1);
  expect(
    (
      await asUser(
        B,
        `update portal_tasks set blocked='다른 분야' where id='${task}' returning id`,
      )
    ).rows,
  ).toHaveLength(0);
  expect(
    (
      await asUser(
        R,
        `update portal_tasks set blocked='검토자' where id='${task}' returning id`,
      )
    ).rows,
  ).toHaveLength(0);
  await expect(
    asUser(
      A,
      `update portal_tasks set workstream_id='${OTHER}' where id='${task}'`,
    ),
  ).rejects.toThrow();
  await expect(
    asUser(
      A,
      `update portal_tasks set assignee_user_id='${B}' where id='${task}'`,
    ),
  ).rejects.toThrow();
});
it("developer cannot self-unassign through client UPDATE", async () => {
  await expect(
    asUser(
      A,
      `update portal_tasks set assignee_user_id=null where id='${task}'`,
    ),
  ).rejects.toThrow();
});
it("coordinator tree changes preserve acyclic structure and require current revision", async () => {
  await asUser(
    C,
    `update portal_workstreams set parent_id='${AREA}' where id='${OTHER}' and revision=1`,
  );
  await expect(
    asUser(
      C,
      `update portal_workstreams set parent_id='${OTHER}' where id='${AREA}'`,
    ),
  ).rejects.toThrow("cycle");
  expect(
    (
      await asUser(
        C,
        `update portal_workstreams set title='stale' where id='${OTHER}' and revision=1 returning id`,
      )
    ).rows,
  ).toHaveLength(0);
  await expect(
    asUser(C, `update portal_workstreams set revision=99 where id='${OTHER}'`),
  ).rejects.toThrow();
});
it("inactive area assignment immediately blocks subsequent writes, without JWT refresh", async () => {
  await asUser(
    C,
    `update portal_workstream_assignments set active=false where user_id='${A}'`,
  );
  expect(
    (
      await asUser(
        A,
        `update portal_tasks set blocked='stale JWT' where id='${task}' returning id`,
      )
    ).rows,
  ).toHaveLength(0);
  await asUser(
    C,
    `update portal_workstream_assignments set active=true where user_id='${A}'`,
  );
});
it("membership downgrade and removal immediately deny write; removal clears assignee without destroying task/area", async () => {
  await db.exec(
    `update portal_memberships set role='reviewer' where user_id='${A}'`,
  );
  expect(
    (
      await asUser(
        A,
        `update portal_tasks set blocked='downgraded' where id='${task}' returning id`,
      )
    ).rows,
  ).toHaveLength(0);
  await db.exec(`delete from portal_memberships where user_id='${A}'`);
  expect(
    (
      await db.query(
        `select assignee_user_id,workstream_id from portal_tasks where id='${task}'`,
      )
    ).rows,
  ).toEqual([{ assignee_user_id: null, workstream_id: AREA }]);
  expect((await asUser(A, "select * from portal_tasks")).rows).toHaveLength(0);
  expect(
    (
      await db.query(
        `select * from portal_workstream_assignments where user_id='${A}'`,
      )
    ).rows,
  ).toHaveLength(0);
});

it("tree writes reject stale-snapshot isolation before trusting advisory locks", async () => {
  await db.exec("begin isolation level repeatable read");
  try {
    await db.exec(
      `set local role authenticated; select set_config('request.jwt.claim.sub','${C}',true)`,
    );
    await expect(
      db.query(
        `update portal_workstreams set title='snapshot' where id='${AREA}'`,
      ),
    ).rejects.toThrow("READ COMMITTED");
  } finally {
    await db.exec("rollback");
  }
});
