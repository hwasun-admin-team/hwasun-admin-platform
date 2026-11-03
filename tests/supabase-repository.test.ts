import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  configuredClient,
  SupabaseRepository,
} from "../src/supabase-repository";
import { seed } from "../src/model";
function transport(responses: unknown[]) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const client = {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: "user-A" } },
        error: null,
      })),
    },
    from: (table: string) => {
      const result = responses.shift();
      const chain: Record<string, unknown> = {
        then: (resolve: (r: unknown) => unknown) =>
          Promise.resolve(result).then(resolve),
      };
      for (const method of ["select", "eq", "in", "single", "insert", "update"])
        chain[method] = (...args: unknown[]) => {
          calls.push({ table, method, args });
          return chain;
        };
      return chain;
    },
  } as unknown as SupabaseClient;
  const repository = new SupabaseRepository(client);
  repository.projectId = "project";
  repository.userId = "user-A";
  return { repository, client, calls };
}
it("rejects wrong project or non-publishable credential before any request", () => {
  expect(() =>
    configuredClient("https://other.supabase.co", "sb_publishable_test"),
  ).toThrow();
  expect(() =>
    configuredClient(
      "https://gbqmrsyjxdoyusfcjlna.supabase.co",
      "not-a-publishable-key",
    ),
  ).toThrow();
});
it("updates only entity fields using project, id and expected revision", async () => {
  const { repository, calls } = transport([
    { data: [{ id: "task" }], error: null },
  ]);
  const { id: _, ...patch } = seed.tasks[0];
  await repository.execute({ type: "task", id: "task", revision: 7, patch });
  expect(calls.find((c) => c.method === "update")?.args).toEqual([patch]);
  expect(calls.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([
    ["project_id", "project"],
    ["id", "task"],
    ["revision", 7],
  ]);
});
it("zero-row conflict and denied update are failures, not successes", async () => {
  for (const result of [
    { data: [], error: null },
    { data: null, error: { code: "42501" } },
  ]) {
    const { repository } = transport([result]);
    await expect(
      repository.execute({
        type: "status",
        id: "f",
        revision: 1,
        status: "완료",
      }),
    ).rejects.toThrow();
  }
});
it("retry preserves request UUID and recognizes identical committed row", async () => {
  const item = { ...seed.feedback[0], id: "request-id" };
  const row = {
    id: item.id,
    project_id: "project",
    page: item.page,
    version: item.version,
    target: item.target,
    description: item.description,
    kind: item.kind,
  };
  const { repository, calls } = transport([
    { error: { code: "23505" } },
    { data: row, error: null },
  ]);
  await expect(
    repository.execute({ type: "feedback", item }),
  ).resolves.toBeUndefined();
  expect(calls.find((c) => c.method === "insert")?.args).toEqual([row]);
  expect("author_id" in row).toBe(false);
});
it("duplicate UUID with different contents is not accepted", async () => {
  const { repository } = transport([
    { error: { code: "23505" } },
    { data: { id: "request-id", description: "different" }, error: null },
  ]);
  await expect(
    repository.execute({
      type: "feedback",
      item: { ...seed.feedback[0], id: "request-id" },
    }),
  ).rejects.toThrow("이미 등록");
});
it("no login or membership never returns demo seed as shared data", async () => {
  const { repository, client } = transport([{ data: [], error: null }]);
  await expect(repository.load()).rejects.toThrow("회원 권한");
  vi.mocked(client.auth.getUser).mockResolvedValueOnce({
    data: { user: null },
    error: null,
  } as never);
  await expect(repository.load()).rejects.toThrow("로그인");
});

it("multiple memberships require selection and all entity queries use selected project", async () => {
  const membership = {
    data: [
      { project_id: "p1", role: "developer" },
      { project_id: "p2", role: "reviewer" },
    ],
    error: null,
  };
  const projects = {
    data: [
      { id: "p1", name: "첫 프로젝트" },
      { id: "p2", name: "둘째 프로젝트" },
    ],
    error: null,
  };
  const responses: unknown[] = [membership, projects];
  const { repository, calls } = transport(responses);
  await expect(repository.load()).rejects.toThrow("프로젝트를 선택");
  expect(() => repository.selectProject("unauthorized")).toThrow("허용되지");
  repository.selectProject("p2");
  responses.push(
    membership,
    projects,
    ...Array.from({ length: 6 }, () => ({ data: [], error: null })),
  );
  await expect(repository.load()).resolves.toMatchObject({
    tasks: [],
    feedback: [],
  });
  expect(repository.role).toBe("reviewer");
  expect(repository.projectId).toBe("p2");
  expect(
    calls
      .filter((c) => c.method === "eq" && c.args[0] === "project_id")
      .every((c) => c.args[1] === "p2"),
  ).toBe(true);
});
it("session invalidation discards delayed identity lookup", async () => {
  const { repository, client } = transport([]);
  let resolve: (value: unknown) => void = () => {};
  vi.mocked(client.auth.getUser).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r as never;
      }) as never,
  );
  const pending = repository.load();
  repository.invalidate();
  resolve({ data: { user: { id: "user-A" } }, error: null });
  await expect(pending).rejects.toThrow("이전 요청을 폐기");
  expect(repository.userId).toBe("");
  expect(repository.projectId).toBe("");
  expect(repository.projects).toEqual([]);
});

it("membership query failures are retryable connection errors, never nonmembership or raw details", async () => {
  for (const response of [
    { data: null, error: { code: "503", message: "internal-query-detail" } },
    { data: null, error: null },
  ]) {
    const { repository } = transport([response]);
    repository.projects = [{ id: "stale", name: "stale", role: "developer" }];
    const error = await repository.load().catch((error) => error as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("연결에 실패");
    expect((error as Error).message).not.toContain("회원 권한이 없습니다");
    expect((error as Error).message).not.toContain("internal-query-detail");
    expect(repository.projects).toEqual([]);
    expect(repository.projectId).toBe("");
    expect(repository.role).toBe("");
  }
});
it("thrown membership transport errors are sanitized and allow retry", async () => {
  const { repository, client } = transport([]);
  const original = client.from.bind(client);
  client.from = (() => {
    throw new Error("internal-query-detail");
  }) as never;
  await expect(repository.load()).rejects.toThrow("연결에 실패");
  client.from = original;
});
it("uses only getUser email for self display and clears it on invalidation", async () => {
  const { repository, client } = transport([{ data: [], error: null }]);
  vi.mocked(client.auth.getUser).mockResolvedValue({
    data: {
      user: {
        id: "user-A",
        email: "self@example.invalid",
        user_metadata: { email: "other@example.invalid" },
        app_metadata: {},
        aud: "authenticated",
        created_at: "2026-01-01T00:00:00Z",
      },
    },
    error: null,
  } as Awaited<ReturnType<typeof client.auth.getUser>>);
  await expect(repository.load()).rejects.toThrow();
  expect(repository.userEmail).toBe("self@example.invalid");
  repository.invalidate();
  expect(repository.userEmail).toBe("");
  expect(repository.userId).toBe("");
});
