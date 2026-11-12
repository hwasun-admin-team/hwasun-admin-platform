import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  AccessRetryable,
  AccessUnavailable,
  SupabaseRepository,
} from "../src/supabase-repository";
import { findScreen } from "../src/administration-catalog";
import {
  administrationMobileNavigation,
  administrationTabs,
  administrationVisible,
  type AdministrationContext,
} from "../src/administration-shell";
import { workspacePages } from "../src/workspace-navigation";
import { pageFromUrl } from "../src/workspace-route";

const success = (data: unknown) => ({ data, error: null });
const membership = (ids: string[], role = "reviewer") =>
  success(ids.map((project_id) => ({ project_id, role })));
const projects = (ids: string[]) =>
  success(ids.map((id) => ({ id, name: `Fixture ${id}` })));
const emptyRows = () => Array.from({ length: 6 }, () => success([]));
const serverUser = (
  assignments: Record<string, unknown>,
  id = "user-fixture",
) => ({
  id,
  app_metadata: { hwasun_admin_roles: assignments },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function transport(
  responses: unknown[],
  user: unknown,
  onTable: (table: string) => void = () => {},
) {
  const getUser = vi.fn(async () => ({ data: { user }, error: null }));
  const client = {
    auth: { getUser },
    rpc: vi.fn(async () => ({ data: null, error: { code: "42501" } })),
    from: (table: string) => {
      onTable(table);
      const response = responses.shift();
      const chain: Record<string, unknown> = {
        then: (
          resolve: (value: unknown) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => Promise.resolve(response).then(resolve, reject),
      };
      for (const method of ["select", "eq", "in"]) chain[method] = () => chain;
      return chain;
    },
  } as unknown as SupabaseClient;
  return { repository: new SupabaseRepository(client), getUser };
}

describe("business presentation claims in repository access checks", () => {
  it.each(["coordinator", "developer", "reviewer"])(
    "does not turn a successful %s membership into a business role",
    async (role) => {
      const user = {
        id: "user-fixture",
        role,
        app_metadata: {},
        user_metadata: {
          hwasun_admin_roles: { p1: { role: "director" } },
        },
      };
      const { repository } = transport(
        [membership(["p1"], role), projects(["p1"]), ...emptyRows()],
        user,
      );
      await repository.load();
      expect(repository.projectId).toBe("p1");
      expect(repository.role).toBe(role);
      expect(repository.businessAccess).toBeNull();
    },
  );

  it("does not adopt presentation claims without membership or an approved business account", async () => {
    const { repository } = transport(
      [success([])],
      serverUser({ p1: { role: "director" } }),
    );
    await expect(repository.load()).rejects.toBeInstanceOf(AccessUnavailable);
    expect(repository.businessAccess).toBeNull();
    expect(repository.projectId).toBe("");
  });

  it("clears a previously verified business role before a failed revalidation", async () => {
    const responses = [membership(["p1"]), projects(["p1"]), ...emptyRows()];
    const { repository, getUser } = transport(
      responses,
      serverUser({ p1: { role: "director" } }),
    );
    await repository.load();
    expect(repository.businessAccess).toEqual({ role: "director" });
    const lookup = deferred<Awaited<ReturnType<typeof getUser>>>();
    getUser.mockReturnValueOnce(lookup.promise);
    const pending = repository.load();
    expect(repository.businessAccess).toBeNull();
    lookup.resolve({
      data: { user: null },
      error: { status: 503, name: "AuthRetryableFetchError" },
    } as never);
    await expect(pending).rejects.toBeInstanceOf(AccessRetryable);
    expect(repository.businessAccess).toBeNull();
  });

  it("changes presentation claims only after the newly selected project loads", async () => {
    const responses: unknown[] = [
      membership(["p1", "p2"]),
      projects(["p1", "p2"]),
    ];
    const { repository } = transport(
      responses,
      serverUser({
        p1: { role: "director" },
        p2: { role: "instructor" },
      }),
    );
    await expect(repository.load()).rejects.toThrow("프로젝트를 선택");
    expect(repository.businessAccess).toBeNull();
    for (const [project, role] of [
      ["p1", "director"],
      ["p2", "instructor"],
    ]) {
      repository.selectProject(project);
      expect(repository.businessAccess).toBeNull();
      responses.push(
        membership(["p1", "p2"]),
        projects(["p1", "p2"]),
        ...emptyRows(),
      );
      await repository.load();
      expect(repository.projectId).toBe(project);
      expect(repository.businessAccess).toEqual({ role });
    }
  });

  it("cannot restore an old business role from a delayed request after sign-out", async () => {
    const dataReadStarted = deferred<void>();
    const delayedData = deferred<ReturnType<typeof success>>();
    const { repository } = transport(
      [
        membership(["p1"]),
        projects(["p1"]),
        delayedData.promise,
        ...emptyRows().slice(1),
      ],
      serverUser({ p1: { role: "director" } }),
      (table) => {
        if (table === "portal_tasks") dataReadStarted.resolve();
      },
    );
    const pending = repository.load();
    await dataReadStarted.promise;
    repository.invalidate();
    delayedData.resolve(success([]));
    await expect(pending).rejects.toThrow("이전 요청을 폐기");
    expect(repository.businessAccess).toBeNull();
    expect(repository.userId).toBe("");
    expect(repository.projectId).toBe("");
  });

  it("does not carry business claims to a different authenticated user", async () => {
    const responses: unknown[] = [
      membership(["p1"]),
      projects(["p1"]),
      ...emptyRows(),
    ];
    const { repository, getUser } = transport(
      responses,
      serverUser({ p1: { role: "director" } }),
    );
    await repository.load();
    getUser.mockResolvedValueOnce({
      data: { user: serverUser({}, "other-user-fixture") },
      error: null,
    });
    responses.push(membership(["p1"]), projects(["p1"]), ...emptyRows());
    const nextLoad = repository.load();
    expect(repository.businessAccess).toBeNull();
    await nextLoad;
    expect(repository.userId).toBe("other-user-fixture");
    expect(repository.businessAccess).toBeNull();
  });
});

describe("verified role boundaries in route presentation", () => {
  const instructor: AdministrationContext = {
    role: "instructor",
    staffFocus: "education",
    verified: true,
    developmentAccess: true,
  };

  it.each([
    "dashboard-director",
    "dashboard-staff",
    "settings-access",
    "education-students",
    "finance-budgets",
  ])(
    "does not turn the %s URL into a verified instructor entitlement",
    (view) => {
      const page = pageFromUrl(
        `https://example.invalid/?view=${view}&role=director`,
      );
      const screen = findScreen(page);
      expect(
        screen,
        `Expected a real restricted screen for ${view}`,
      ).toBeDefined();
      expect(administrationVisible(screen!, instructor)).toBe(false);
      expect(administrationTabs("외부강사 대시보드", instructor)).not.toContain(
        "admin-role-tabs",
      );
    },
  );

  it("does not reintroduce restricted business screens through development mobile navigation", () => {
    const html = administrationMobileNavigation(
      "외부강사 대시보드",
      instructor,
      workspacePages,
    );
    for (const page of [
      "원장 대시보드",
      "직원 대시보드",
      "사용자·권한",
      "교육생",
      "예산편성·변경",
    ])
      expect(html).not.toContain(`<option value="${page}"`);
    expect(html).toContain('<option value="교육일지 작업실"');
    expect(html).toContain('<option value="로드맵"');
  });
});
