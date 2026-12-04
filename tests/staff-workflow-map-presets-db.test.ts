import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { workflowProcedures } from "../src/staff-workflow-model";
import {
  asActor,
  colleague,
  db,
  manager,
  openWorkflowMapDatabase,
  owner,
  project,
} from "./staff-workflow-db-fixture";

type Preset = {
  id: string;
  title: string;
  revision: number;
  nodeIds: string[];
  items: { nodeId: string; title: string }[];
  expectedDuties: Record<string, number>;
  unavailableCount: number;
};
const list = async (actor: string) =>
  (
    await asActor<{ presets: Preset[] }>(
      actor,
      "select public.portal_staff_workflow_map_presets_v1($1,$2) result",
      [project, actor],
    )
  ).presets;
const save = (
  actor: string,
  id: string,
  revision: number,
  patch: Record<string, unknown>,
  request: string = randomUUID(),
) =>
  asActor<{ id: string }>(
    actor,
    "select public.portal_staff_workflow_map_preset_save_v1($1,$2,$3,$4,$5,$6) result",
    [project, actor, request, id, revision, patch],
  );
const duty = async (title: string, visibility = "team") =>
  (
    await asActor<{ id: string }>(
      owner,
      "select public.portal_staff_duty_command_v1($1,$2,$3,$4) result",
      [
        project,
        owner,
        randomUUID(),
        {
          op: "create",
          title,
          assigneeId: owner,
          visibility,
          dueOn: "2026-12-04",
          structure: {
            section: "예산·회계",
            workType: null,
            checklist: [{ title: "첫 번째 증빙 확인", workType: null }],
          },
        },
      ],
    )
  ).id;
const node = (id: string) => "duty:" + id;
const presetWith = (title: string, nodeIds: string[]) => ({ title, nodeIds });

beforeAll(async () => {
  await openWorkflowMapDatabase();
  for (const name of [
    "20261203060500_staff_duty_coassignees",
    "20261203071000_staff_workflow_whiteboard",
    "20261203071001_staff_workflow_related_bands",
    "20261204002542_staff_map_personal_presets",
  ]) {
    await db.exec(readFileSync("supabase/migrations/" + name + ".sql", "utf8"));
  }
}, 45000);
afterAll(() => db.close());

it("stores an ordered private set and applies create, rename, change and archive once per request", async () => {
  const one = node(await duty("증빙 취합")),
    two = node(await duty("보완 요청"));
  const id = randomUUID(),
    request = randomUUID(),
    patch = presetWith("  월말 점검  ", [two, one]);
  expect(await save(colleague, id, 0, patch, request)).toEqual({ id });
  const created = (await list(colleague)).find((row) => row.id === id);
  expect(created).toEqual({
    id,
    title: "월말 점검",
    nodeIds: [two, one],
    revision: 1,
    unavailableCount: 0,
    expectedDuties: {},
    items: [
      { nodeId: two, title: "보완 요청" },
      { nodeId: one, title: "증빙 취합" },
    ],
  });
  await save(colleague, id, 1, { title: "이번 달 마감" });
  expect(await save(colleague, id, 0, patch, request)).toEqual({ id });
  await expect(
    save(colleague, id, 0, { ...patch, title: "키 충돌" }, request),
  ).rejects.toThrow("staff_workflow_request_conflict");
  await expect(save(colleague, id, 1, { nodeIds: [one] })).rejects.toThrow(
    "staff_workflow_revision_conflict",
  );
  await save(colleague, id, 2, { nodeIds: [one] });
  expect((await list(colleague)).find((row) => row.id === id)).toMatchObject({
    title: "이번 달 마감",
    nodeIds: [one],
    revision: 3,
  });
  const archiveKey = randomUUID();
  await save(colleague, id, 3, { archive: true }, archiveKey);
  expect(await save(colleague, id, 3, { archive: true }, archiveKey)).toEqual({
    id,
  });
  expect((await list(colleague)).some((row) => row.id === id)).toBe(false);
  await expect(save(colleague, id, 0, patch)).rejects.toMatchObject({
    code: "42501",
  });
  const history = await db.query<{
    revision: number;
    has_members: boolean;
    archived: boolean;
  }>(
    `
    select revision,members is not null has_members,archived from portal_private.staff_map_preset_revisions
    where project_id=$1 and actor_id=$2 and preset_id=$3 order by revision`,
    [project, colleague, id],
  );
  expect(history.rows).toEqual([
    { revision: 1, has_members: true, archived: false },
    { revision: 2, has_members: false, archived: false },
    { revision: 3, has_members: true, archived: false },
    { revision: 4, has_members: false, archived: true },
  ]);
});

it("keeps personal membership private even from a manager and recomputes access to the underlying duties", async () => {
  const visible = await duty("계속 보이는 업무"),
    revoked = await duty("팀 공유 후 비공개");
  const id = randomUUID(),
    neverVisible = await duty("소유자 전용", "private");
  await save(
    colleague,
    id,
    0,
    presetWith("나만 쓰는 조합", [node(visible), node(revoked)]),
  );
  for (const actor of [owner, manager]) {
    expect((await list(actor)).some((row) => row.id === id)).toBe(false);
    await expect(
      save(actor, id, 1, { title: "다른 계정" }),
    ).rejects.toMatchObject({ code: "42501" });
  }
  await expect(
    asActor(
      owner,
      "select public.portal_staff_workflow_map_presets_v1($1,$2) result",
      [project, colleague],
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    asActor(
      manager,
      "select public.portal_staff_workflow_map_presets_v1($1,$2) result",
      [randomUUID(), manager],
    ),
  ).rejects.toMatchObject({ code: "42501" });
  for (const table of ["staff_map_presets", "staff_map_preset_revisions"])
    await expect(
      asActor(
        manager,
        "select count(*) result from portal_private." + table,
        [],
      ),
    ).rejects.toMatchObject({ code: "42501" });
  await db.query(
    "update portal_private.staff_duty_tasks set shared_team=null where (project_id,id)=($1,$2)",
    [project, revoked],
  );
  await save(colleague, id, 1, { title: "내 자료" });
  const current = (await list(colleague)).find((row) => row.id === id)!;
  expect(current).toMatchObject({
    revision: 2,
    nodeIds: [node(visible)],
    unavailableCount: 1,
    items: [{ nodeId: node(visible), title: "계속 보이는 업무" }],
  });
  expect(JSON.stringify(current)).not.toContain(revoked);
  await expect(
    save(colleague, id, 2, { nodeIds: [node(neverVisible)] }),
  ).rejects.toMatchObject({ code: "42501" });
  expect((await list(colleague)).find((row) => row.id === id)?.revision).toBe(
    2,
  );
});

it("rechecks positional child identity and exposes only currently matching titles and revisions", async () => {
  const key = await duty("절차"),
    child = node(key) + "/child:0",
    id = randomUUID();
  await expect(
    save(colleague, id, 0, presetWith("하위 업무", [child])),
  ).rejects.toThrow("staff_workflow_revision_conflict");
  await expect(
    save(colleague, id, 0, {
      ...presetWith("하위 업무", [child]),
      expectedDuties: { [key]: 3 },
    }),
  ).rejects.toThrow("staff_workflow_revision_conflict");
  await save(colleague, id, 0, {
    ...presetWith("하위 업무", [child]),
    expectedDuties: { [key]: 1 },
  });
  expect((await list(colleague)).find((row) => row.id === id)).toMatchObject({
    items: [{ nodeId: child, title: "첫 번째 증빙 확인" }],
    expectedDuties: { [key]: 1 },
  });
  await db.query(
    `update portal_private.staff_duty_tasks set revision=revision+1,
    structure=jsonb_set(structure,'{checklist,0,title}',to_jsonb('대체된 다른 업무'::text))
    where (project_id,id)=($1,$2)`,
    [project, key],
  );
  const stale = (await list(colleague)).find((row) => row.id === id)!;
  expect(stale).toMatchObject({
    nodeIds: [],
    items: [],
    expectedDuties: {},
    unavailableCount: 1,
  });

  const stageTask = (
    await asActor<{ id: string }>(
      owner,
      "select public.portal_staff_workflow_command_v1($1,$2,$3,$4) result",
      [
        project,
        owner,
        randomUUID(),
        {
          op: "create",
          task: {
            op: "create",
            title: "단계 계획",
            assigneeId: owner,
            visibility: "team",
            dueOn: "2026-12-15",
          },
          category: "general",
          year: 2026,
          mode: "new",
          sourceCaseId: null,
          basisVersion: workflowProcedures.general.version,
          steps: workflowProcedures.general.steps.map((s) =>
            s.key === "prepare"
              ? {
                  ...s,
                  subtasks: [
                    {
                      key: "verify",
                      title: "서류 확인",
                      done: false,
                      important: false,
                    },
                  ],
                }
              : s,
          ),
        },
      ],
    )
  ).id;
  const step = node(stageTask) + "/stage:prepare",
    dot = step + "/dot:verify";
  await save(colleague, id, 1, { nodeIds: [dot, step] });
  expect(
    (await list(colleague))
      .find((row) => row.id === id)
      ?.items.map((item) => item.nodeId),
  ).toEqual([dot, step]);
  await db.query(
    "update portal_private.staff_workflow_steps set timeline=jsonb_set(timeline,'{subtasks}','[]') where (project_id,case_id,step_key)=($1,$2,$3)",
    [project, stageTask, "prepare"],
  );
  expect((await list(colleague)).find((row) => row.id === id)).toMatchObject({
    nodeIds: [step],
    unavailableCount: 1,
  });
});

it("preserves a stable checklist identity across edits, guards changed indices, and registers extras without modifying a preset", async () => {
  const root = await duty("표준 지급 절차"),
    child = node(root) + "/child:0";
  const extra = node(await duty("이번 회차만 요청할 자료"));
  const stableChild = randomUUID(),
    presetId = randomUUID();
  await db.query(
    "update portal_private.staff_duty_tasks set board_source=$3 where (project_id,id)=($1,$2)",
    [project, root, JSON.stringify({ childItemIds: [stableChild] })],
  );
  await save(colleague, presetId, 0, {
    title: "지급 서류",
    nodeIds: [child],
    expectedDuties: { [root]: 1 },
  });
  await db.query(
    `update portal_private.staff_duty_tasks set revision=2,
    structure=jsonb_set(structure,'{checklist,0,title}',to_jsonb('지급 증빙 확인'::text))
    where (project_id,id)=($1,$2)`,
    [project, root],
  );
  const selected = (await list(colleague)).find((row) => row.id === presetId)!;
  expect(selected).toMatchObject({
    revision: 1,
    items: [{ nodeId: child, title: "지급 증빙 확인" }],
    expectedDuties: { [root]: 2 },
  });
  const registered = await asActor<{ created: { nodeId: string }[] }>(
    colleague,
    "select public.portal_staff_workflow_map_register_v1($1,$2,$3,$4,$5,$6,$7) result",
    [
      project,
      colleague,
      randomUUID(),
      [...selected.nodeIds, extra],
      "today",
      "2026-12-04",
      selected.expectedDuties,
    ],
  );
  expect(registered.created.map((item) => item.nodeId).sort()).toEqual(
    [child, extra].sort(),
  );
  expect((await list(colleague)).find((row) => row.id === presetId)).toEqual(
    selected,
  );
  await db.query(
    "update portal_private.staff_duty_tasks set revision=3,board_source=$3 where (project_id,id)=($1,$2)",
    [
      project,
      root,
      JSON.stringify({ childItemIds: [randomUUID(), stableChild] }),
    ],
  );
  expect(
    (await list(colleague)).find((row) => row.id === presetId),
  ).toMatchObject({ items: [], unavailableCount: 1 });
});

it("validates selection size, keys and command shape before changing a preset", async () => {
  const id = randomUUID(),
    member = node(await duty("유효한 카드"));
  for (const patch of [
    { title: "공백 목록", nodeIds: [] },
    { title: "중복", nodeIds: [member, member] },
    { title: " ", nodeIds: [member] },
    {
      title: "한도 초과",
      nodeIds: Array.from({ length: 101 }, () => node(randomUUID())),
    },
    { title: "업무 없음" },
    {
      title: "과도한 버전",
      nodeIds: [member],
      expectedDuties: { [randomUUID()]: 1 },
    },
    { title: "잘못된 형식", nodeIds: [{ node: member }] },
    { archive: true, title: "혼합" },
  ])
    await expect(save(owner, id, 0, patch)).rejects.toMatchObject({
      code: "22023",
    });
  expect((await list(owner)).some((row) => row.id === id)).toBe(false);
});
