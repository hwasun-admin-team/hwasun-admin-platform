import { chooseProject, goTo, openWorkspacePicker, revealAccount } from "../ui-navigation";
import { replyRolePageRead, isStageHelpSummaryPath, replyEmptyStageHelpSummary } from "../role-page-fixture";
import { test, expect, type Page } from "@playwright/test";
import { accessCategories, type AccessAdmin, type AccessEntry, type AccessPermissions } from "../../src/account-access-types";
const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const ids = {
  a: "00000000-0000-4000-8000-000000000001",
  b: "00000000-0000-4000-8000-000000000002",
  n: "00000000-0000-4000-8000-000000000003",
};
const projects = {
  a: { one: "10000000-0000-4000-8000-000000000001", two: "10000000-0000-4000-8000-000000000002" },
  b: { one: "20000000-0000-4000-8000-000000000001", two: "20000000-0000-4000-8000-000000000002" },
};
function user(name: keyof typeof ids) {
  return {
    id: ids[name],
    aud: "authenticated",
    role: "authenticated",
    email: `${name}@example.invalid`,
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  };
}
// Synthetic unsigned fixtures, intercepted in-browser; never accepted by a live service.
function session(name: keyof typeof ids) {
  return {
    access_token: `${btoa("{}")}.${btoa(JSON.stringify({ sub: ids[name], exp: Math.floor(Date.now() / 1000) + 3600 }))}.fixture`,
    refresh_token: `fixture-${name}`,
    token_type: "bearer",
    expires_in: 3600,
    user: user(name),
  };
}
async function mock(
  page: Page,
  membershipFailure?: "service" | "network",
  reviewScenario = false,
) {
  let active: keyof typeof ids = "a",
    failLogout = false,
    hold = false,
    release = () => {};
  const unexpected: string[] = [];
  let verifiedSignup = false;
  const reviews: Record<string, unknown>[] = [];
  const reviewRequests: string[] = [];
  let loseReviewResponse = false;
  let failReviewReload = false;

  await page.route(`${origin}/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const ok = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    if (path === "/auth/v1/token") {
      const body = route.request().postDataJSON();
      if (body.email === "unconfirmed@example.invalid")
        return ok(
          { error_code: "email_not_confirmed", message: "Email not confirmed" },
          400,
        );
      if (body.email === "bad@example.invalid")
        return ok(
          {
            error: "invalid_grant",
            error_description: "Invalid login credentials",
          },
          400,
        );
      active = body.email.startsWith("b@")
        ? "b"
        : body.email.startsWith("n@")
          ? "n"
          : "a";
      return ok(session(active));
    }
    if (path === "/auth/v1/user") return ok(user(active));
    // A first project selection now opens its dashboard. These legacy
    // collaboration memberships have no data grant for its ledger widgets.
    if (path === "/rest/v1/rpc/portal_operations_read" || path === "/rest/v1/rpc/portal_leave_read_v4") {
      const body = route.request().postDataJSON();
      const bearer = route.request().headers().authorization?.replace(/^Bearer /i, "") ?? "";
      expect(route.request().method()).toBe("POST");
      expect(active).not.toBe("n");
      expect(JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString()).sub).toBe(ids[active]);
      expect(body.p_expected_actor_id).toBe(ids[active]);
      expect(active !== "n" && Object.values(projects[active]).includes(body.p_project_id)).toBe(true);
      return ok({ code: "42501", message: "No ledger grant" }, 403);
    }
    if (path === "/rest/v1/rpc/portal_role_page_read_v5" || isStageHelpSummaryPath(path)) {
      const projectId = route.request().postDataJSON().p_project_id;
      if (active === "n" || !Object.values(projects[active]).includes(projectId)) {
        return ok({ code: "42501", message: "Project membership required" }, 403);
      }
      if (isStageHelpSummaryPath(path)) return replyEmptyStageHelpSummary(route, ids[active], projectId);
      return replyRolePageRead(route, { actorId: ids[active], projectId, allowedPages: ["tasks", "roadmap", "feedback", "handoff", "dashboard-staff", "dashboard-director", "dashboard-instructor"], legacyWorkspace: true });
    }
    if (path === "/rest/v1/rpc/portal_access_request_registered") return route.fulfill({ json: false });
    if (path === "/rest/v1/rpc/portal_account_entry") {
      const body = route.request().postDataJSON();
      const headers = route.request().headers();
      const token = headers.authorization?.replace(/^Bearer /i, "");
      // A refresh can clear the session before an in-flight RPC acquires a token.
      if (!token || token === headers.apikey) {
        return ok({ code: "42501", message: "Authentication required" }, 401);
      }
      expect(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub).toBe(ids[active]);
      expect(body).toEqual({ p_expected_actor_id: ids[active], p_include_signups: true, p_include_receiving: true });
      if (active === "n" && verifiedSignup) {
        return ok({
          contractVersion: "account-access-1", actorId: ids.n, projects: [],
          institutions: [{ projectId: projects.a.one, code: "hwasun", label: "합성 교육원" }],
          requests: [{
            id: "30000000-0000-4000-8000-000000000001", projectId: projects.a.one,
            name: "합성 가입자", phone: "01000000000", signupKind: "instructor", source: "verified_signup",
            status: "pending", revision: 1, createdAt: "2026-01-01T00:00:00Z",
          }],
        } satisfies AccessEntry);
      }
      // Legacy collaboration membership does not grant a managed business account.
      return ok({ contractVersion: "account-access-1", actorId: ids[active], institutions: [], projects: [], requests: [] });
    }
    if (path === "/auth/v1/logout")
      return failLogout
        ? ok({ message: "offline fixture" }, 500)
        : route.fulfill({ status: 204 });
    if (
      path === "/rest/v1/portal_memberships" &&
      membershipFailure === "network"
    )
      return route.abort("failed");
    if (
      path === "/rest/v1/portal_memberships" &&
      membershipFailure === "service"
    )
      return ok({ code: "XX000", message: "internal-query-detail" }, 400);
    if (path === "/rest/v1/portal_memberships")
      return ok(
        active === "n"
          ? []
          : [
              { project_id: projects[active].one, role: "developer" },
              { project_id: projects[active].two, role: "reviewer" },
            ],
      );
    if (path === "/rest/v1/portal_projects") {
      // Match the repository's PostgREST id=in.(membership IDs) filter.
      const requestedIds = (url.searchParams.get("id") || "").slice(4, -1).split(",");
      if (active === "n") return ok([]);
      return ok([
        { id: projects[active].one, name: `${active.toUpperCase()} 첫 프로젝트` },
        { id: projects[active].two, name: `${active.toUpperCase()} 둘째 프로젝트` },
      ].filter(project => requestedIds.includes(project.id)));
    }
    if (path === "/rest/v1/portal_tasks") {
      const captured = active,
        project = url.searchParams.get("project_id")?.replace("eq.", "");
      if (hold)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return ok([
        {
          id: `${captured}-task`,
          title: `${captured}-${captured !== "n" && projects[captured].one === project ? "one" : "two"} 전용 작업`,
          phase: "개발",
          owner: ids[captured],
          status: "접수",
          blocked: "",
          revision: 1,
        },
      ]);
    }
    if (path === "/rest/v1/portal_phases")
      return ok([{ name: "개발", sort_order: 1 }]);
    if (reviewScenario && path === "/rest/v1/portal_feedback")
      return ok([
        {
          id: "feedback-fixture",
          project_id: projects.a.one,
          author_id: ids.a,
          page: "lesson",
          version: "sample-0.2",
          target: "lesson-summary",
          description: "반복 검수 가상 의견",
          kind: "제안",
          status: "검수",
          revision: 1,
          created_at: "2026-01-01T00:00:00Z",
        },
      ]);
    if (reviewScenario && path === "/rest/v1/portal_reviews") {
      if (route.request().method() === "POST") {
        const row = route.request().postDataJSON();
        reviewRequests.push(row.id);
        if (reviews.some((r) => r.id === row.id))
          return ok({ code: "23505", message: "duplicate fixture" }, 409);
        reviews.push({
          ...row,
          reviewer_id: ids.a,
          created_at: new Date(
            Date.UTC(2026, 0, 1, 0, 0, reviews.length + 1),
          ).toISOString(),
        });
        if (loseReviewResponse) {
          loseReviewResponse = false;
          return route.abort("failed");
        }
        return ok({ id: row.id }, 201);
      }
      if (failReviewReload) {
        failReviewReload = false;
        return ok({ code: "XX000", message: "fixture reload failed" }, 400);
      }
      if (url.searchParams.has("id"))
        return ok(
          reviews.find(
            (r) => r.id === url.searchParams.get("id")!.replace("eq.", ""),
          ),
        );
      return ok(reviews);
    }
    if (
      [
        "/rest/v1/portal_feedback",
        "/rest/v1/portal_decisions",
        "/rest/v1/portal_reviews",
        "/rest/v1/portal_replies",
      ].includes(path)
    )
      return ok([]);
    unexpected.push(path);
    return route.abort();
  });
  return {
    unexpected,
    verifySignup: () => { verifiedSignup = true; },
    reviews,
    reviewRequests,
    failReviewReload: () => {
      failReviewReload = true;
    },
    loseReviewResponse: () => {
      loseReviewResponse = true;
    },
    failMembership: () => {
      membershipFailure = "service";
    },
    recoverMembership: () => {
      membershipFailure = undefined;
    },
    failLogout: () => {
      failLogout = true;
    },
    hold: () => {
      hold = true;
    },
    release: () => {
      hold = false;
      release();
    },
  };
}
async function login(page: Page, email: string) {
  const form = page.locator("#login-form");
  await form.getByLabel("이메일", { exact: true }).fill(email);
  await form.getByLabel("비밀번호", { exact: true }).fill("synthetic-test-input");
  await form.getByRole("button", { name: "로그인", exact: true }).click();
  if (email !== "bad@example.invalid") {
    await expect(page.locator(".entry-projects #reload-data, #pending-observer-page, .admin-shell").first()).toBeVisible({ timeout: 15000 });
  }
}

async function expectNoBusinessUI(page: Page) {
  await expect(page.locator([
    ".admin-shell", ".admin-sidebar", ".admin-topbar", ".admin-breadcrumb", ".admin-mobile-nav",
    ".admin-mobile-picker", "#workspace-route", "#admin-menu-search", ".demo-banner", ".admin-dashboard",
    ".sync-strip", ".admin-role-tabs", ".work", "#sj-program", "[data-demo-select]",
  ].join(", "))).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/출시 전 둘러보기|업무 화면 미리보기|로그아웃했습니다\./);
}

async function expectGuestLogin(page: Page) {
  await expect(page.locator("#login-form")).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get("view") === "account");
  await expect(page.locator("#show-login")).toBeVisible();
  await expect(page.locator("#show-signup")).toBeVisible();
  await expect(page.locator("#remember-email")).toBeVisible();
  await expect(page.locator("#project-select, #signup-form, #pending-observer-page, #account-entry-workspace")).toHaveCount(0);
  await expectNoBusinessUI(page);
}

async function expectTimeline(page: Page) {
  const steps = page.locator(".access-entry-guide li");
  await expect(steps).toHaveCount(3);
  await expect(steps).toContainText(["계정 만들기", "이메일 인증 필수", "권한 요청"]);
  await expect(steps.nth(1)).toContainText("계정인증");
  for (const step of await steps.all()) await expect(step).toBeVisible();
}

async function expectRestrictedAccount(page: Page, state: "unlinked" | "pending" = "unlinked") {
  const pending = page.locator("#pending-observer-page");
  await expect(pending).toBeVisible();
  await expect(pending).toContainText("교육원");
  await expect(pending).toContainText("권한");
  await expect(page.locator("#login-form, .admin-dashboard, .admin-sidebar, .work, #workspace-route, #admin-menu-search, .demo-banner")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/업무 화면 미리보기|출시 전 둘러보기|권한을 기다리는 동안 둘러보세요/);
  await expect(page).toHaveURL(url => url.searchParams.get("view") === "account");
  await expect(pending.locator(".ac-tabs [role=tab]")).toHaveText(["권한 연결 신청", "계정 정보 및 보안"]);
  await expect(pending.locator("#ac-tab-link")).toHaveAttribute("aria-selected", "true");
  await expect(pending.locator("#account-entry-workspace")).toBeVisible();
  await expect(pending.locator(".ac-role")).toHaveText(state === "pending" ? "승인 대기" : "권한 미연결");
  await expect(pending.locator("#project-select, .auth-panel, #ac-tab-pages, #account-access-workspace")).toHaveCount(0);
  await expect(pending.locator("#ae-lookup")).toHaveCount(state === "pending" ? 1 : 0);
  await expect(pending.locator("#request-access")).toHaveCount(state === "pending" ? 1 : 0);
  await expect(page.locator("#portal-logout")).toBeEnabled();
}

for (const scenario of [
  { name: "director", assignment: { role: "director" }, role: "director", label: "원장", heading: "오늘의 기관 운영" },
  { name: "education staff", assignment: { role: "staff", staff_focus: "education" }, role: "staff", label: "직원", heading: "오늘의 교육 업무" },
  { name: "finance staff", assignment: { role: "staff", staff_focus: "finance" }, role: "staff", label: "직원", heading: "오늘의 행정·회계 업무" },
  { name: "instructor", assignment: { role: "instructor" }, role: "instructor", label: "외부강사", heading: "오늘 내 수업" },
] as const) {
  test(`mock verified ${scenario.name} login selects its home and denies other role URLs`, async ({ page }) => {
    const api = await mock(page);
    // These developer memberships have a dashboard presentation role but no ledger grants.
    for (const rpc of ["portal_operations_read", "portal_leave_read_v4"]) {
      await page.route(`${origin}/rest/v1/rpc/${rpc}`, route => {
        expect(route.request().method()).toBe("POST");
        expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: ids.a, p_project_id: projects.a.one });
        return route.fulfill({ status: 403, json: { code: "42501", message: "No ledger grant" } });
      });
    }
    let verifiedUserReads = 0;
    // The token fixture still has empty app_metadata. Only the intercepted
    // getUser response supplies this synthetic, project-scoped business role.
    await page.route(`${origin}/auth/v1/user**`, route => {
      verifiedUserReads++;
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ...user("a"),
          app_metadata: { hwasun_admin_roles: { [projects.a.one]: scenario.assignment } },
        }),
      });
    });
    // One existing fixture project allows the normal automatic selection path;
    // its independent development membership remains developer in all cases.
    await page.route(`${origin}/rest/v1/portal_memberships**`, route => route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([{ project_id: projects.a.one, role: "developer" }]),
    }));
    await page.goto("/?view=account");
    await login(page, "a@example.invalid");
    await expect(page).toHaveURL(new RegExp(`view=dashboard-${scenario.role}(?:&|$)`));
    await expect(page.locator(".admin-dashboard")).toHaveAttribute("data-business-role", scenario.role);
    await expect(page.getByRole("heading", { level: 1, name: scenario.heading, exact: true })).toBeVisible();
    await expect(page.locator(".account-state")).toHaveText(`${scenario.label} 업무`);
    await expect(page.locator(".admin-role-tabs")).toHaveCount(0);
    await expect(page.locator("#admin-staff-focus")).toHaveCount(0);
    await expect(page.locator(".admin-data-caption")).toHaveCount(0);
    expect(verifiedUserReads).toBeGreaterThan(0);

    for (const other of ["director", "staff", "instructor"]) {
      if (other === scenario.role) continue;
      await page.goto(`/?view=dashboard-${other}`);
      const denial = page.locator(".admin-access-notice");
      await expect(denial).toBeVisible();
      await expect(denial).toContainText(`현재 확인된 ${scenario.label} 업무 범위`);
      await expect(page.locator(".admin-dashboard")).toHaveCount(0);
      await expect(page.locator(".admin-role-tabs")).toHaveCount(0);
      await denial.getByRole("button", { name: "내 업무 홈", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`view=dashboard-${scenario.role}(?:&|$)`));
      await expect(page.getByRole("heading", { level: 1, name: scenario.heading, exact: true })).toBeVisible();
    }

    await revealAccount(page);
    await expect(page.locator(".ac-hero .ac-role")).toHaveText("개발 담당자");
    await expect(page.locator(".ac-hero [data-ac-email]")).toHaveText("a@example.invalid");
    await expect(page.locator(".auth-panel, #project-select, #account-connection-number")).toHaveCount(0);
    expect(api.unexpected).toEqual([]);
  });
}

test("mock login errors, membership-based project switching, logout and account isolation", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "bad@example.invalid");
  await expect(page.locator("#notice")).toContainText("로그인하지 못했습니다");
  await expect(page.getByLabel("비밀번호", { exact: true })).toHaveValue("");
  await login(page, "a@example.invalid");
  await expect(page.getByLabel("프로젝트 선택")).toBeVisible();
  await chooseProject(page, projects.a.one);
  await goTo(page, "작업 보드");
  await expect(
    page.getByRole("heading", { name: "a-one 전용 작업" }),
  ).toBeVisible();
  await chooseProject(page, projects.a.two);
  await expect(
    page.getByRole("heading", { name: "a-two 전용 작업" }),
  ).toBeVisible();
  await expect(page.getByText("a-one 전용 작업")).toHaveCount(0);
  await revealAccount(page);
  await page.getByRole("button", { name: "로그아웃 (상단 메뉴)", exact: true }).click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  await expect(page.getByText("a-two 전용 작업")).toHaveCount(0);
  await login(page, "b@example.invalid");
  await expect(page.getByLabel("프로젝트 선택")).toBeVisible();
  await expect(
    page.getByLabel("프로젝트 선택").locator("option"),
  ).not.toContainText(["A 첫 프로젝트"]);
  await chooseProject(page, projects.b.one);
  await goTo(page, "작업 보드");
  await expect(
    page.getByRole("heading", { name: "b-one 전용 작업" }),
  ).toBeVisible();
  await expect(page.getByText("a-two 전용 작업")).toHaveCount(0);
  expect(api.unexpected).toEqual([]);
});
test("mock nonmember account remains signed in with clear denial and logout", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "n@example.invalid");
  await expectRestrictedAccount(page);
  await page.goto("/?view=dashboard-director");
  await expectRestrictedAccount(page);
  await expect(page.locator('#auth-guidance-dialog[data-stage="request-needed"]')).toBeVisible();
  await page.locator("#auth-guidance-close").click();
  await page.locator("#portal-logout").click();
  await expectGuestLogin(page);
  expect(api.unexpected).toEqual([]);
});
test("mock late query cannot restore old user data after logout", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "작업 보드");
  await expect(page.getByText("a-one 전용 작업")).toBeVisible();
  api.hold();
  await page.locator("#reload-data,#refresh-shared").click();
  await revealAccount(page);
  await page.getByRole("button", { name: "로그아웃 (상단 메뉴)", exact: true }).click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  api.release();
  await page.waitForTimeout(200);
  await expect(page.getByText("a-one 전용 작업")).toHaveCount(0);
  await expect(page.getByLabel("이메일", { exact: true })).toBeVisible();
});
test("mock logout failure clears rendered data and offers retry", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "작업 보드");
  await expect(page.getByText("a-one 전용 작업")).toBeVisible();
  api.failLogout();
  await revealAccount(page);
  await page.getByRole("button", { name: "로그아웃 (상단 메뉴)", exact: true }).click();
  await expect(page.locator("#notice")).toContainText("로그아웃 요청에 실패");
  await expect(page.getByText("a-one 전용 작업")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "로그아웃", exact: true }),
  ).toBeEnabled();
});

test("mock session ended in another tab removes the first tab data", async ({
  page,
  context,
}) => {
  await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "작업 보드");
  await expect(page.getByText("a-one 전용 작업")).toBeVisible();
  const second = await context.newPage();
  await mock(second);
  await second.goto("/?view=account");
  await second.getByRole("button", { name: /^로그아웃(?: \(상단 메뉴\))?$/ }).click();
  await expectGuestLogin(page);
  await expect(page.getByText("a-one 전용 작업")).toHaveCount(0);
  await second.close();
});

for (const failure of ["service", "network"] as const)
  test(`mock membership ${failure} failure is not a nonmember result and can recover`, async ({
    page,
  }) => {
    const api = await mock(page, failure);
    await page.goto("/?view=account");
    await login(page, "a@example.invalid");
    await expect(page.locator("#notice")).toContainText(
      "회원 정보 연결에 실패",
      { timeout: 15000 },
    );
    await expect(page.locator("#notice")).not.toContainText(
      "참여 승인 대기",
    );
    await expect(page.locator("body")).not.toContainText(
      "internal-query-detail",
    );
    await expect(page.locator("#pending-observer-page, .admin-shell")).toHaveCount(0);
    await expect(page.locator("#reload-data")).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "로그아웃", exact: true }),
    ).toBeEnabled();
    await expect(page.locator(".work")).toHaveCount(0);
    api.recoverMembership();
    await page.locator("#reload-data").click();
    await expect(page.locator("#project-select option")).toHaveCount(3);
    await expectNoBusinessUI(page);
    expect(api.unexpected).toEqual([]);
    // The dashboard may request its ledger only after a verified project selection.
    // The fixture developer can open the task board but has no ledger grant.
    await page.route(origin + "/rest/v1/rpc/portal_operations_read", route => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: ids.a, p_project_id: projects.a.one });
      return route.fulfill({ status: 403, json: { code: "42501", message: "No ledger grant" } });
    });
    await page.locator("#project-select").selectOption(projects.a.one);
    await expect(page.locator(".admin-shell")).toBeVisible();
    await revealAccount(page);
    await expect(page.locator("#project-select")).toHaveValue(projects.a.one);
    await expect(page.locator("#account-entry-workspace #ae-refresh")).toBeEnabled();
    await goTo(page, "작업 보드");
    await expect(page.getByText("a-one 전용 작업")).toBeVisible();
    expect(api.unexpected).toEqual([]);
  });

test("mock reviews append after confirmed success but reuse UUID for an uncertain retry", async ({
  page,
}) => {
  const api = await mock(page, undefined, true);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "제안·검수");
  const card = page.locator("article").filter({
    has: page.getByRole("heading", { name: "반복 검수 가상 의견" }),
  });
  for (const result of ["통과", "수정 필요", "통과"]) {
    await card
      .getByRole("button", { name: `현재 버전 재확인: ${result}`, exact: true })
      .click();
    await expect(
      card.getByText(`검수 결과: ${result} · sample-0.2`, { exact: true }),
    ).toBeVisible();
  }
  expect(api.reviews.map((r) => r.result)).toEqual([
    "통과",
    "수정 필요",
    "통과",
  ]);
  expect(new Set(api.reviews.map((r) => r.id)).size).toBe(3);
  await card
    .getByRole("button", { name: "현재 버전 재확인: 수정 필요", exact: true })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(
    card.getByText("검수 결과: 수정 필요 · sample-0.2", { exact: true }),
  ).toBeVisible();
  expect(api.reviews).toHaveLength(4);
  expect(api.reviewRequests).toHaveLength(4);
  api.loseReviewResponse();
  await card
    .getByRole("button", { name: "현재 버전 재확인: 통과", exact: true })
    .click();
  await expect(page.locator("#notice")).toContainText("공용 저장 실패");
  expect(api.reviews).toHaveLength(5);
  await card
    .getByRole("button", { name: "현재 버전 재확인: 통과", exact: true })
    .click();
  await expect(
    card.getByText("검수 결과: 통과 · sample-0.2", { exact: true }),
  ).toBeVisible();
  expect(api.reviews).toHaveLength(5);
  expect(api.reviewRequests[4]).toBe(api.reviewRequests[5]);
  await card
    .getByRole("button", { name: "현재 버전 재확인: 통과", exact: true })
    .click();
  await expect(card.getByText("검수 이력:", { exact: false })).toHaveCount(6);
  expect(api.reviews).toHaveLength(6);
  expect(api.reviewRequests[6]).not.toBe(api.reviewRequests[5]);
  api.failReviewReload();
  await card
    .getByRole("button", { name: "현재 버전 재확인: 수정 필요", exact: true })
    .click();
  await expect(page.locator("#notice")).toContainText(
    "저장은 성공했지만 다시 조회하지 못했습니다",
  );
  expect(api.reviews).toHaveLength(7);
  await expect(page.locator("#reload-data")).toBeFocused();
  await expect(page.locator("#pending-observer-page, .admin-shell")).toHaveCount(0);
  await page.locator("#reload-data").click();
  await expect(page.locator("#refresh-shared")).toBeEnabled();
  await expect(page).toHaveURL(/view=feedback/);
  await expect(card.getByText("검수 이력:", { exact: false })).toHaveCount(7);
  await card
    .getByRole("button", { name: "현재 버전 재확인: 수정 필요", exact: true })
    .click();
  await expect(card.getByText("검수 이력:", { exact: false })).toHaveCount(8);
  await expect(
    card.getByText("검수 결과: 수정 필요 · sample-0.2", { exact: true }),
  ).toBeVisible();
  expect(api.reviews).toHaveLength(8);
  expect(api.reviews[7].result).toBe("수정 필요");
  expect(api.reviewRequests[8]).not.toBe(api.reviewRequests[7]);
});

for (const mobile of [false, true]) {
  test(`signup mock validation, duplicate click, confirmation and pending membership (${mobile ? "mobile" : "desktop"})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mock(page);
    let requests = 0;
    let outcome = "service";
    await page.route(`${origin}/auth/v1/signup**`, async (route) => {
      requests++;
      const body = route.request().postDataJSON();
      expect(body.data ?? {}).toEqual({ onboarding_profile: { schemaVersion: 1, name: "합성 가입자", phone: "01000000000", kind: "instructor", institutionCode: "hwasun" } });
      expect(
        new URL(route.request().url()).searchParams.get("redirect_to"),
      ).toBe(new URL("/", page.url()).href);
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (outcome === "network") return route.abort();
      return route.fulfill({
        status: outcome === "success" ? 200 : outcome === "limit" ? 429 : 400,
        contentType: "application/json",
        body: JSON.stringify(
          outcome === "success"
            ? user("n")
            : {
                error_code:
                  outcome === "smtp"
                    ? "email_address_not_authorized"
                    : "fixture_failure",
                message: "internal-detail-do-not-render",
              },
        ),
      });
    });
    await page.goto("/?view=account");
    await page.locator("#show-signup").click();
    await expect(page.locator("#signup-form")).toBeVisible();
    await expectTimeline(page);
    await expectNoBusinessUI(page);
    await expect(page.locator("#signup-form").getByRole("link", { name: "개인정보 처리 안내", exact: true })).toHaveCount(0);
    await expect(page.locator(".admin-footer").getByRole("link", { name: "개인정보 처리 안내", exact: true })).toHaveAttribute("aria-haspopup", "dialog");
    await expect(page.locator(".confirmation-resend, #resend-confirmation")).toHaveCount(0);
    const fill = async (confirm = "test-password-123") => {
      await page.locator("#signup-form [name=signupName]").fill("합성 가입자");
      await page.locator("#signup-form [name=signupPhone]").fill("010-0000-0000");
      await page.locator("#signup-form [name=signupKind][value=instructor]").check();
      await page
        .getByLabel("이메일", { exact: true })
        .fill("n@example.invalid");
      await page
        .getByLabel("비밀번호", { exact: true })
        .fill("test-password-123");
      await page.getByLabel("비밀번호 확인", { exact: true }).fill(confirm);
    };
    await fill("mismatch");
    await page.getByRole("button", { name: "가입 요청", exact: true }).click();
    await expect(page.locator("#signup-validation-dialog")).toBeVisible();
    await expect(page.locator("#signup-validation-message")).toContainText("비밀번호가 일치하지 않습니다");
    expect(requests).toBe(0);
    await page.locator("#signup-validation-close").click();
    for (const failure of ["service", "smtp", "limit", "network"]) {
      outcome = failure;
      await fill();
      await page
        .getByRole("button", { name: "가입 요청", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "가입 요청", exact: true }),
      ).toBeEnabled();
      await expect(page.locator("#notice")).toContainText(
        failure === "smtp"
          ? "메일 발송 설정"
          : failure === "limit"
            ? "요청이 많습니다"
            : failure === "network"
              ? "응답을 확인하지 못했습니다"
              : "완료하지 못했습니다",
      );
      await expect(page.locator("body")).not.toContainText(
        "internal-detail-do-not-render",
      );
      await expect(page.getByLabel("비밀번호", { exact: true })).toHaveValue("");
      await expect(page.getByLabel("비밀번호 확인", { exact: true })).toHaveValue("");
      await expect(page.locator("#signup-name")).toHaveValue("합성 가입자");
      await expect(page.locator("#signup-phone")).toHaveValue("010-0000-0000");
      await expect(page.locator('#signup-form [name="signupKind"][value="instructor"]')).toBeChecked();
    }
    outcome = "success";
    await fill();
    await expect(page.locator("#workspace-route")).toHaveCount(0);
    const before = requests;
    await page.locator("#signup-form").evaluate((form) => {
      form.dispatchEvent(new Event("submit", { cancelable: true }));
      form.dispatchEvent(new Event("submit", { cancelable: true }));
    });
    await expect(page.locator("#auth-guidance-dialog")).toHaveAttribute("data-stage", "signup-sent");
    expect(requests).toBe(before + 1);
    await expectGuestLogin(page);
    await expect(page.locator("#auth-guidance-title")).toHaveText("가입 메일을 확인해 주세요");
    await expect(page.locator("#auth-guidance-dialog")).toContainText("계정인증");
    await expect(page.locator("#auth-guidance-dialog")).toContainText("스팸함");
    await expect(page.locator("#auth-guidance-help")).toHaveText("재발송 방법 보기");
    await expect(page.locator(".access-entry-story .access-entry-guide + .confirmation-resend #resend-confirmation")).toHaveText("인증 메일 다시받기");
    await expect(page.locator("#resend-confirmation")).toBeDisabled();
    await page.locator("#auth-guidance-close").click();
    await expect(page.locator("#auth-guidance-dialog")).toHaveCount(0);
    await expect(page.locator("#login-form [name=email]")).toBeFocused();
    // Unconfirmed login then confirmed nonmember login; all Auth responses are mocked.
    await page
      .getByLabel("이메일", { exact: true })
      .fill("unconfirmed@example.invalid");
    await page
      .getByLabel("비밀번호", { exact: true })
      .fill("test-password-123");
    await page.locator("#login-form button[type=submit]").click();
    await expect(page.locator("#notice")).toContainText(/이메일 (인증|확인)이 필요/);
    await expect(page.locator("#auth-guidance-dialog")).toHaveAttribute("data-stage", "verify-required");
    await page.locator("#auth-guidance-close").click();
    await expect(page.locator("#auth-guidance-dialog")).toHaveCount(0);
    await expect(page.locator("#auth-password")).toBeFocused();
    api.verifySignup();
    await page.getByLabel("이메일", { exact: true }).fill("n@example.invalid");
    await page
      .getByLabel("비밀번호", { exact: true })
      .fill("test-password-123");
    await page.locator("#login-form button[type=submit]").click();
    await expectRestrictedAccount(page, "pending");
    await expect(page.getByRole("button", { name: "관리자 승인 기다리기" })).toBeVisible();
    await expect(page.getByRole("button", { name: "권한 연결 신청", exact: true })).toBeEnabled();
    await expect(page.locator(".ae-facts")).toContainText("합성 가입자");
    await expect(page.locator(".ae-facts")).toContainText("01000000000");
    await expect(page.locator("#ae-name, #ae-phone, #ae-kind")).toHaveCount(0);
    await expect(page.locator("#auth-guidance-dialog, #project-select")).toHaveCount(0);
    await page.route(origin + "/rest/v1/rpc/portal_record_access_request", async route => {
      expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: ids.n });
      return route.fulfill({ json: "registered" });
    });
    const alerts: unknown[] = [];
    await page.route(origin + "/functions/v1/access-alert", async route => {
      expect(route.request().method()).toBe("POST");
      const bearer = route.request().headers().authorization?.split(" ")[1] ?? "";
      expect(JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString()).sub).toBe(ids.n);
      alerts.push(route.request().postDataJSON());
      if (alerts.length === 1) return route.fulfill({ status: 503, json: { error: "synthetic-private-detail" } });
      return route.fulfill({ json: { status: "sent" } });
    });
    const requestAccess = page.locator("#request-access");
    await requestAccess.click();
    await expect.poll(() => alerts.length).toBe(1);
    await expect(page.locator("#access-alert-result")).toContainText("권한 요청이 접수됐습니다");
    await expect(page.locator("body")).not.toContainText("synthetic-private-detail");
    await expect(requestAccess).toHaveText("승인 대기 중");
    await requestAccess.evaluate(button => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(page.locator("#access-alert-result")).toContainText("다시 신청하지 않아도 됩니다");
    await expect(requestAccess).toBeDisabled();
    expect(alerts).toEqual([{ expectedActor: ids.n }]);
    await expectRestrictedAccount(page, "pending");
    await page.locator("#portal-logout").click();
    await expectGuestLogin(page);
    await expect(page.locator("#access-alert-result")).toHaveCount(0);
    expect(api.unexpected).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.locator("#show-signup").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#signup-name")).toBeFocused();
    await page.locator("#show-login").click();
    await expect(page.getByLabel("이메일", { exact: true })).toBeFocused();
  });
}

test("mock expired stored session cannot restore private data when refresh fails", async ({
  page,
}) => {
  await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "작업 보드");
  await expect(
    page.getByRole("heading", { name: "a-one 전용 작업" }),
  ).toBeVisible();
  let refreshCalls = 0;
  await page.route(`${origin}/auth/v1/token**`, async (route) => {
    if (
      new URL(route.request().url()).searchParams.get("grant_type") !==
      "refresh_token"
    )
      return route.fallback();
    refreshCalls++;
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        error_code: "refresh_token_not_found",
        message: "private-refresh-detail",
      }),
    });
  });
  await page.evaluate(() => {
    const key = "sb-gbqmrsyjxdoyusfcjlna-auth-token";
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.expires_at = Math.floor(Date.now() / 1000) - 60;
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await expectGuestLogin(page);
  expect(refreshCalls).toBeGreaterThan(0);
  await expect(page.locator("body")).not.toContainText("a-one 전용 작업");
  await expect(page.locator("body")).not.toContainText(
    "private-refresh-detail",
  );
  await expect(page.locator("#project-select")).toHaveCount(0);
  await login(page, "b@example.invalid");
  await chooseProject(page, projects.b.one);
  await goTo(page, "작업 보드");
  await goTo(page, "작업 보드");
  await expect(
    page.getByRole("heading", { name: "b-one 전용 작업" }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("a-one 전용 작업");
});

async function expectConfirmationRecovery(page: Page, signedIn = false) {
  const recovery = page.locator("#confirmation-recovery");
  await expect(recovery).toBeVisible();
  await expect(recovery.getByRole("heading", { level: 1 })).toBeVisible();
  const causes = recovery.locator("#recovery-causes li");
  await expect(causes).toHaveCount(3);
  for (const cause of await causes.all()) await expect(cause).toBeVisible();
  await expect(recovery.locator("#recovery-login")).toHaveAccessibleName("먼저 로그인하기");
  await expect(recovery.locator("#recovery-resend")).toHaveAccessibleName("인증 메일 다시받기");
  if (signedIn) {
    await expect(recovery.locator("#recovery-current")).toHaveAccessibleName("현재 계정으로 계속하기");
  } else {
    await expect(page.locator("#recovery-current")).toHaveCount(0);
  }
  await expect(page.locator([
    "#auth-guidance-dialog", "#login-form", "#signup-form", ".auth-panel", "#project-select",
    "#account-entry-workspace", "#account-password-workspace", "#account-connection-number",
    "#pending-observer-page", ".account-nav", ".signup-own-profile",
  ].join(", "))).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/인증이 완료되었습니다|인증되었습니다|가입이 완료되었습니다|승인되었습니다/);
  await expectNoBusinessUI(page);
}

for (const outcome of ["expired", "missing-verifier", "success", "redirect-error"]) {
  test(`mock PKCE callback ${outcome} sanitizes URL and preserves ordinary state`, async ({
    page,
  }) => {
    const api = await mock(page);
    if (outcome !== "missing-verifier" && outcome !== "redirect-error") {
      await page.addInitScript(() =>
        localStorage.setItem(
          "sb-gbqmrsyjxdoyusfcjlna-auth-token-code-verifier",
          JSON.stringify("synthetic-verifier"),
        ),
      );
    }
    let exchanges = 0;
    await page.route(`${origin}/auth/v1/token**`, async (route) => {
      if (
        new URL(route.request().url()).searchParams.get("grant_type") !== "pkce"
      )
        return route.fallback();
      exchanges++;
      expect(route.request().postDataJSON()).toMatchObject({ auth_code: "synthetic-code", code_verifier: "synthetic-verifier" });
      await route.fulfill({
        status: outcome === "success" ? 200 : 400,
        contentType: "application/json",
        body: JSON.stringify(
          outcome === "success"
            ? session("a")
            : {
                error_code: "flow_state_expired",
                message: "callback-private-detail",
              },
        ),
      });
    });
    await page.goto(
      outcome === "redirect-error"
        ? "/?view=review#error=access_denied&error_description=fixture-private&section=help"
        : "/?view=review&code=synthetic-code#help",
    );
    if (outcome === "success") {
      await expect(page.locator("#project-select")).toBeEnabled();
      await expect(page.locator("#project-select option")).toHaveCount(3);
      await expect(page.locator("#confirmation-recovery")).toHaveCount(0);
      await expectNoBusinessUI(page);
      expect(exchanges).toBe(1);
    } else {
      await expectConfirmationRecovery(page);
      expect(exchanges).toBe(outcome === "expired" ? 1 : 0);
      const title = page.locator("#confirmation-recovery").getByRole("heading", { level: 1 });
      await expect(title).toContainText(outcome === "redirect-error"
        ? /인증 링크.*확인할 수 없/
        : /자동 로그인.*완료하지 못|인증 링크.*사용할 수 없/);
      if (outcome === "missing-verifier") {
        await expect(title).toContainText(/자동 로그인.*완료하지 못/);
        await expect(page.locator("#recovery-causes")).toContainText(/다른 (브라우저|기기)|가입한 브라우저/);
      }
    }
    await expect
      .poll(() => new URL(page.url()).searchParams.has("code"))
      .toBe(false);
    const destination = new URL(page.url());
    expect(destination.search).toBe("?view=review");
    expect(destination.hash).toBe(outcome === "redirect-error" ? "#section=help" : "#help");
    const secrets = /fixture-private|synthetic-code|access_denied|callback-private-detail|flow_state_expired/;
    expect(destination.href).not.toMatch(secrets);
    expect(await page.locator("body").innerHTML()).not.toMatch(secrets);
    expect(await page.evaluate(() => JSON.stringify([history.state, localStorage, sessionStorage]))).not.toMatch(secrets);
    if (outcome !== "success") {
      await page.locator("#recovery-login").click();
      await expect(page.locator("#confirmation-recovery")).toHaveCount(0);
      await expect(page.locator("#login-form [name=email]")).toBeFocused();
      await expectNoBusinessUI(page);
    }
    expect(api.unexpected).toEqual([]);
  });
}

for (const action of ["current", "login", "resend"] as const) {
  test(`a failed verification with a saved session waits for explicit recovery via ${action}`, async ({ page }) => {
    const api = await mock(page);
    await page.goto("/?view=account");
    await login(page, "a@example.invalid");
    await expect(page.locator("#project-select option")).toHaveCount(3);
    await page.evaluate(() => localStorage.setItem(
      "sb-gbqmrsyjxdoyusfcjlna-auth-token-code-verifier", JSON.stringify("synthetic-existing-session-verifier"),
    ));
    await page.goto("about:blank");
    // Detect even a briefly mounted old account during SDK initialization.
    await page.addInitScript(() => {
      const privateSelector = ".admin-shell, #project-select, #account-entry-workspace, #account-connection-number, #account-password-workspace, #pending-observer-page";
      new MutationObserver(records => {
        for (const record of records) for (const node of Array.from(record.addedNodes)) {
          if (node instanceof Element && (node.matches(privateSelector) || node.querySelector(privateSelector))) {
            document.documentElement.dataset.exposedAccount = "true";
          }
        }
      }).observe(document, { childList: true, subtree: true });
    });
    const logouts: (string | null)[] = [], dataRequests: string[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.origin !== origin) return;
      if (url.pathname === "/auth/v1/logout") logouts.push(url.searchParams.get("scope"));
      if (/^\/(rest|storage|functions)\//.test(url.pathname)) dataRequests.push(url.pathname);
    });
    let exchanges = 0;
    await page.route(origin + "/auth/v1/token**", async route => {
      if (new URL(route.request().url()).searchParams.get("grant_type") !== "pkce") return route.fallback();
      exchanges++;
      expect(route.request().postDataJSON()).toMatchObject({ auth_code: "synthetic-reused-code", code_verifier: "synthetic-existing-session-verifier" });
      return route.fulfill({ status: 400, json: { error_code: "bad_code_verifier", message: "synthetic-private-error" } });
    });
    await page.goto("/?view=account&code=synthetic-reused-code");
    await expectConfirmationRecovery(page, true);
    await expect(page.locator("#recovery-title")).toContainText("자동 로그인");
    expect(exchanges).toBe(1);
    await expect(page.locator("html")).not.toHaveAttribute("data-exposed-account", "true");
    await expect(page.locator("body")).not.toContainText(/A 첫 프로젝트|A 둘째 프로젝트|a@example\.invalid|synthetic-reused-code|synthetic-private-error/);
    expect(new URL(page.url()).search).toBe("?view=account");
    expect(dataRequests).toEqual([]);
    expect(logouts).toEqual([]);

    await page.locator("#recovery-" + action).click();
    if (action === "current") {
      await expect(page.locator("#project-select")).toBeEnabled();
      await expect(page.locator("#project-select option")).toHaveCount(3);
      await expect(page.locator("#project-select")).toContainText("A 첫 프로젝트");
      expect(dataRequests).toContain("/rest/v1/portal_memberships");
      expect(logouts).toEqual([]);
    } else {
      const confirm = page.getByRole("button", { name: "로그아웃하고 계속", exact: true });
      await expect(confirm).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(confirm).toBeHidden();
      await expect(page.locator("#recovery-current")).toBeVisible();
      await page.locator("#recovery-" + action).click();
      expect(logouts).toEqual([]);
      await expect(page.locator("#project-select, #login-form, .admin-shell")).toHaveCount(0);
      await confirm.click();
      await expect(page.locator("#login-form [name=email]")).toBeFocused();
      expect(logouts).toEqual(["local"]);
      await expectNoBusinessUI(page);
      expect(dataRequests).toEqual([]);
    }
    await expect(page.locator("#confirmation-recovery")).toHaveCount(0);
    expect(exchanges).toBe(1);
    expect(api.unexpected).toEqual([]);
  });
}

for (const outcome of [
  "revoked",
  "expired",
  "network",
  "conflict",
  "project-denied",
  "recheck-network",
  "after-write",
  "revoked-current",
]) {
  test(`mock failed write ${outcome} revalidates access without treating network/CAS as revocation`, async ({
    page,
  }) => {
    await mock(page, undefined, true);
    await page.goto("/?view=account");
    await login(page, "a@example.invalid");
    await chooseProject(page, projects.a.one);
    await goTo(page, "제안·검수");
    await expect(
      page.getByRole("heading", { name: "반복 검수 가상 의견" }),
    ).toBeVisible();
    if (outcome === "revoked")
      await page.route(`${origin}/rest/v1/portal_memberships**`, (route) =>
        route.fulfill({ json: [] }),
      );
    if (outcome === "expired")
      await page.route(`${origin}/auth/v1/user`, (route) =>
        route.fulfill({
          status: 401,
          json: { error_code: "bad_jwt", message: "private-auth-detail" },
        }),
      );
    if (outcome === "revoked-current")
      await page.route(`${origin}/rest/v1/portal_memberships**`, (route) =>
        route.fulfill({ json: [{ project_id: projects.a.two, role: "developer" }] }),
      );
    if (outcome === "project-denied")
      await page.route(`${origin}/rest/v1/portal_projects**`, (route) =>
        route.fulfill({ status: 403, json: { code: "42501" } }),
      );
    let recheckRecovered = false;
    if (outcome === "recheck-network")
      await page.route(`${origin}/rest/v1/portal_memberships**`, (route) =>
        recheckRecovered
          ? route.fallback()
          : route.fulfill({ status: 400, json: { code: "XX000" } }),
      );
    let posted = false;
    if (outcome === "after-write")
      await page.route(`${origin}/rest/v1/portal_memberships**`, (route) =>
        posted ? route.fulfill({ json: [] }) : route.fallback(),
      );
    if (outcome === "conflict") {
      await page.route(`${origin}/rest/v1/portal_feedback**`, (route) =>
        route.request().method() === "PATCH"
          ? route.fulfill({ json: [] })
          : route.fallback(),
      );
      await page.locator('[data-feedback-status="feedback-fixture"]').selectOption("개발");
      await expect(page.locator("#notice")).toContainText(
        "다른 사람이 수정했거나",
      );
    } else {
      await page.route(`${origin}/rest/v1/portal_reviews**`, (route) =>
        route.request().method() === "POST"
          ? outcome === "after-write"
            ? ((posted = true), route.fallback())
            : outcome === "network"
              ? route.abort()
              : route.fulfill({
                  status: 403,
                  json: { code: "42501", message: "private-policy-detail" },
                })
          : route.fallback(),
      );
      await page
        .getByRole("button", { name: "현재 버전 재확인: 통과", exact: true })
        .click();
      if (["revoked", "after-write"].includes(outcome)) {
        await expectRestrictedAccount(page);
      } else await expect(page.locator("#notice")).toContainText(
        outcome === "expired"
            ? "다시 로그인"
            : outcome === "revoked-current"
              ? "현재 프로젝트의 참여 권한이 없습니다"
              : outcome === "project-denied"
                ? "프로젝트 접근 권한"
                : outcome === "recheck-network"
                  ? "저장 권한을 다시 확인하지 못했습니다"
                  : "공용 저장 실패",
      );
    }
    await expect(
      page.getByRole("heading", { name: "반복 검수 가상 의견" }),
    ).toHaveCount(
      ["network", "conflict"].includes(outcome) ? 1 : 0,
    );
    await expect(page.locator("body")).not.toContainText(
      "private-policy-detail",
    );
    if (outcome === "recheck-network") {
      await expect(page.getByRole("button", {
        name: "현재 버전 재확인: 통과", exact: true,
      })).toHaveCount(0);
      await expect(page.locator("#notice")).not.toContainText("참여 승인 대기");
      recheckRecovered = true;
      await expect(page.locator(".admin-shell, #pending-observer-page")).toHaveCount(0);
      await page.locator("#reload-data").click();
      await expect(page.locator("#refresh-shared")).toBeEnabled();
      await expect(page).toHaveURL(/view=feedback/);
      await expect(page.getByRole("heading", {
        name: "반복 검수 가상 의견", exact: true,
      })).toBeVisible();
    }
  });
}

test("task CAS conflict preserves draft until explicit latest-version review and retry", async ({
  page,
}) => {
  await mock(page);
  let server = {
    id: "a-task",
    title: "최초 작업",
    owner: "최초 담당자",
    blocked: "",
    phase: "개발",
    status: "접수",
    revision: 1,
  };
  const revisions: string[] = [];
  await page.route(`${origin}/rest/v1/portal_tasks**`, async (route) => {
    if (route.request().method() === "PATCH") {
      const revision = new URL(route.request().url()).searchParams.get(
        "revision",
      )!;
      revisions.push(revision);
      if (revisions.length === 1)
        server = {
          ...server,
          title: "다른 사람이 바꾼 제목",
          owner: "서버 담당자",
          blocked: "서버 사안",
          revision: 2,
        };
      if (revision !== `eq.${server.revision}`)
        return route.fulfill({ json: [] });
      server = {
        ...server,
        ...route.request().postDataJSON(),
        revision: server.revision + 1,
      };
      return route.fulfill({ json: [{ id: server.id }] });
    }
    return route.fulfill({ json: [server] });
  });
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "로드맵");
  await page.locator("[data-open-task='a-task']").click();
  const form = page.locator("form[data-task='a-task']");
  await form.getByLabel("작업명", { exact: true }).fill("내 초안 제목");
  await form.getByLabel("담당자", { exact: true }).fill("내 초안 담당자");
  await form.getByLabel("막힌 사안", { exact: true }).fill("내 초안 사안");
  await form.getByRole("button", { name: "계획 저장", exact: true }).click();
  await expect(
    form.getByRole("button", { name: "최신값 확인", exact: true }),
  ).toBeVisible();
  await expect(form.getByLabel("작업명", { exact: true })).toHaveValue(
    "내 초안 제목",
  );
  await expect(form.getByLabel("담당자", { exact: true })).toHaveValue(
    "내 초안 담당자",
  );
  await expect(form.getByLabel("막힌 사안", { exact: true })).toHaveValue(
    "내 초안 사안",
  );
  await expect(
    form.getByRole("button", {
      name: "확인한 최신 버전으로 초안 저장",
      exact: true,
    }),
  ).toBeDisabled();
  expect(server.revision).toBe(2);
  // An ordinary second submit must still use the original revision, never auto-overwrite.
  const previousConflict = await form.locator(".task-conflict").elementHandle();
  await form.getByRole("button", { name: "계획 저장", exact: true }).click();
  await expect.poll(() => revisions.length).toBe(2);
  expect(revisions).toEqual(["eq.1", "eq.1"]);
  await expect
    .poll(() => previousConflict!.evaluate((node) => node.isConnected))
    .toBe(false);
  await form.getByRole("button", { name: "최신값 확인", exact: true }).click();
  await expect(
    form.getByText("작업명: 다른 사람이 바꾼 제목", { exact: true }),
  ).toBeVisible();
  await expect(
    form.getByText("담당자: 서버 담당자", { exact: true }),
  ).toBeVisible();
  await expect(
    form.getByText("막힌 사안: 서버 사안", { exact: true }),
  ).toBeVisible();
  await expect(form.getByLabel("작업명", { exact: true })).toHaveValue(
    "내 초안 제목",
  );
  expect(revisions).toHaveLength(2);
  await form
    .getByRole("button", {
      name: "확인한 최신 버전으로 초안 저장",
      exact: true,
    })
    .click();
  await expect(page.locator("#notice")).toContainText(
    "저장하고 다시 조회했습니다",
  );
  expect(revisions).toEqual(["eq.1", "eq.1", "eq.2"]);
  expect(server).toMatchObject({
    title: "내 초안 제목",
    owner: "내 초안 담당자",
    blocked: "내 초안 사안",
    revision: 3,
  });
  await expect(form.locator(".task-conflict")).toHaveCount(0);
});

test("guest requests for demo approvals and tasks cannot open or change project data", async ({ page }) => {
  await mock(page);
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith(origin) && ["POST", "PATCH", "PUT", "DELETE"].includes(request.method()))
      writes.push(request.method());
  });
  await page.goto("/?view=approval-demo");
  await expectGuestLogin(page);
  await expect(page.getByLabel("체험 화면", { exact: true })).toHaveCount(0);
  await expect(page.locator("[data-demo-status]")).toHaveCount(0);
  await page.goto("/?view=tasks");
  await expectGuestLogin(page);
  await page.goBack();
  await expectGuestLogin(page);
  expect(writes).toEqual([]);
});

test("login convenience keeps email after failure without saving password", async ({
  page,
}) => {
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        code: "invalid_credentials",
        message: "Invalid login credentials",
      }),
    }),
  );
  await page.goto("/?view=account");
  const email = page.locator("#login-form [name=email]");
  const password = page.locator("#auth-password");
  await email.fill("typed@example.invalid");
  await password.fill("fictional-wrong-password");
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await page
    .getByRole("button", { name: "비밀번호 보기", exact: true })
    .click();
  await expect(password).toHaveAttribute("type", "text");
  await page
    .getByRole("button", { name: "비밀번호 숨기기", exact: true })
    .click();
  await expect(password).toHaveAttribute("type", "password");
  await page.locator("#login-form button[type=submit]").click();
  await expect(page.locator("#notice")).toContainText("로그인하지 못했습니다");
  await expect(email).toHaveValue("typed@example.invalid");
  await expect(password).toHaveValue("");
  expect(
    await page.evaluate(() =>
      localStorage.getItem("hwasun-admin.remembered-email.v1"),
    ),
  ).toBeNull();
  await page.locator("#remember-email").check();
  await password.fill("fictional-wrong-password");
  await page.locator("#login-form button[type=submit]").click();
  await expect(password).toHaveValue("");
  await expect(page.locator("#login-form button[type=submit]")).toBeEnabled();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("hwasun-admin.remembered-email.v1"),
    ),
  ).toBe("typed@example.invalid");
  expect(
    await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ),
  ).not.toContain("fictional-wrong-password");
  expect(page.url()).not.toContain("typed@example.invalid");
  await page.reload();
  await expect(email).toHaveValue("typed@example.invalid");
  await page.locator("#remember-email").uncheck();
  await page.reload();
  await expect(email).toHaveValue("");
});

test("mock shared refresh is visible, single-flight and preserves unsaved task revision", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "로드맵");
  await expect(page.locator(".sync-strip")).toContainText(
    "실시간 자동 동기화가 아닙니다",
  );
  await goTo(page, "로드맵");
  await page.locator('[data-open-task="a-task"]').click();
  const title = page.locator('[data-task="a-task"] [name=title]');
  await title.fill("가상 새로고침 유지 초안");
  api.hold();
  await page.locator("#refresh-shared").click();
  await expect(page.locator("#refresh-shared")).toBeDisabled();
  await expect(page.locator(".sync-strip")).toContainText("확인하는 중");
  api.release();
  await expect(page.locator("#refresh-shared")).toBeEnabled();
  await expect(title).toHaveValue("가상 새로고침 유지 초안");
  await expect(page.locator("#refresh-shared")).toBeFocused();
  expect(api.unexpected).toEqual([]);
});

test("mock offline refresh quarantines drafts until same account and project revalidate", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "로드맵");
  await page.locator('[data-open-task="a-task"]').click();
  await page
    .locator('[data-task="a-task"] [name=title]')
    .fill("private unsaved offline fixture");
  api.failMembership();
  await page.locator("#refresh-shared").click();
  await expect(page.locator("#notice")).toContainText("숨겨 보관");
  await expect(page.locator('[data-task="a-task"]')).toHaveCount(0);
  await expect(page.locator("#reload-data")).toBeFocused();
  await expect(page.locator("#pending-observer-page, .admin-shell")).toHaveCount(0);
  api.recoverMembership();
  await page.locator("#reload-data").click();
  await expect(page.locator("#refresh-shared")).toBeEnabled();
  await expect(page).toHaveURL(/view=roadmap/);
  await expect(page.locator('[data-task="a-task"] [name=title]')).toHaveValue(
    "private unsaved offline fixture",
  );
  expect(api.unexpected).toEqual([]);
});

test("mock initial delayed cloud route never displays demo tasks", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`${origin}/auth/v1/user`, async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/?view=roadmap");
  await expect(page.locator('[data-open-task="T01"]')).toHaveCount(0);
  await expect(page.locator('[data-task="T01"]')).toHaveCount(0);
  release();
  await expect(page.locator("#notice")).toContainText("프로젝트를 선택");
  expect(api.unexpected).toEqual([]);
});

for (const mobile of [false, true]) {
  test(`dedicated account routes and administrator denial (${mobile ? 'mobile' : 'desktop'})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await mock(page);
    await page.goto('/');
    await expectGuestLogin(page);
    await expect(page.getByRole("heading", { name: "교육원 행정망", exact: true })).toBeVisible();
    await page.locator('#show-signup').click();
    await expect(page).toHaveURL(/view=signup/);
    await expect(page.locator('#signup-form')).toBeVisible();
    await expectNoBusinessUI(page);
    await page.locator('#show-login').click();
    await expectGuestLogin(page);
    await page.locator('#show-signup').click();
    await expect(page).toHaveURL(/view=signup/);
    await expect(page.locator('#signup-form')).toBeVisible();
    await expect(page.locator('#signup-form select')).toHaveCount(0);
    await page.goBack();
    await expectGuestLogin(page);
    await page.goForward();
    await expect(page.locator('#signup-form')).toBeVisible();
    await expectNoBusinessUI(page);
    await page.goto('/?view=permissions');
    await expectGuestLogin(page);
    await expect(page.getByRole('heading', { name: '관리자 전용 화면' })).toHaveCount(0);
    await login(page, 'a@example.invalid');
    await chooseProject(page, projects.a.one);
    await goTo(page, '작업 보드');
    await expect(page.locator('.auth-panel')).toHaveCount(0);
    await expect(page.locator('.account-nav [data-go="프로젝트 권한 안내"]')).toHaveCount(0);
    await page.goto('/?view=permissions');
    await expect(page.locator("#project-select")).toBeEnabled();
    await expect(page.locator("#project-select option")).toHaveCount(3);
    await expectNoBusinessUI(page);
    await expect(page.locator("#account-access-workspace, #operator-access-workspace")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('verified coordinator loads checked account management for its current project only', async ({ page }) => {
  const api = await mock(page);
  const projectId = '10000000-0000-4000-8000-000000000001';
  const permissions = Object.fromEntries(accessCategories.map(category => [category, { read: true, write: true, delete: true }])) as AccessPermissions;
  const entry: AccessEntry = {
    contractVersion: 'account-access-1', actorId: ids.a, institutions: [], requests: [],
    projects: [{ id: projectId, label: 'SCOPED_OPERATOR_PROJECT', code: '', canManage: true, mode: 'operator', permissions, accountRevision: 0, instructorId: null }],
  };
  const admin: AccessAdmin = { contractVersion: 'account-access-1', projectId, institution: null, requests: [], accounts: [], instructors: [] };
  const adminReads: string[] = [], commands: unknown[] = [];
  await page.route(`${origin}/rest/v1/portal_memberships*`, route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify([{project_id:projectId,role:'coordinator'}])
  }));
  await page.route(`${origin}/rest/v1/portal_projects*`, route => {
    expect(new URL(route.request().url()).searchParams.get('id')).toBe(`in.(${projectId})`);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: projectId, name: 'SCOPED_OPERATOR_PROJECT' }]) });
  });
  await page.route(`${origin}/rest/v1/portal_tasks*`, route => route.fulfill({ contentType: 'application/json', body: '[]' }));
  await page.route(`${origin}/rest/v1/rpc/portal_role_page_read_v5`, route =>
    replyRolePageRead(route, { actorId: ids.a, projectId, role: "operator", canManage: true, legacyWorkspace: true }));
  await page.route(`${origin}/rest/v1/rpc/portal_attendance_today_count`, route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ p_project_id: projectId, p_actor_id: ids.a });
    return route.fulfill({ json: 0 });
  });
  // Foundation operator status is independently checked, not inferred from a legacy role.
  await page.route(`${origin}/rest/v1/rpc/portal_account_entry`, route => {
    expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: ids.a, p_include_signups: true, p_include_receiving: true });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(entry) });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_account_admin`, route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: projectId, p_expected_actor_id: ids.a, p_include_signups: true, p_include_receiving: true, p_include_receiving_defaults: true, p_include_access_alerts: true });
    adminReads.push(projectId);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(admin) });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_operator_admin`, route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: projectId, p_expected_actor_id: ids.a });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ contractVersion: 'operator-admin-1', projectId, operators: [{ userId: ids.a, email: 'a@example.invalid', name: 'SYNTHETIC_OPERATOR', revision: 0 }], candidates: [] }) });
  });
  for (const rpc of ['portal_operations_read', 'portal_people_read']) {
    await page.route(`${origin}/rest/v1/rpc/${rpc}`, route => {
      expect(route.request().postDataJSON()).toEqual({ p_project_id: projectId, p_expected_actor_id: ids.a });
      const snapshot = rpc === 'portal_operations_read'
        ? { contractVersion: 'operations-ledger-1', projectId, role: 'operator', programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [] }
        : { contractVersion: 'people-directory-1', projectId, people: [], fields: [], assignments: [], imports: [] };
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(snapshot) });
    });
  }
  await page.route(`${origin}/rest/v1/rpc/portal_account_command`, route => {
    commands.push(route.request().postDataJSON());
    return route.abort('failed');
  });
  await page.goto('/?view=account');
  await login(page, 'a@example.invalid');
  await expect(page).toHaveURL(/view=dashboard-director/);
  await expect(page.locator('.account-nav [data-go="프로젝트 권한 안내"]')).toHaveCount(0);
  await revealAccount(page);
  await expect(page.locator('.ac-hero .ac-role')).toHaveText('전체 관리자');
  await expect(page.locator('#project-select, .auth-panel')).toHaveCount(0);
  await goTo(page, '사용자·권한');
  await expect(page).toHaveURL(/view=settings-access/);
  await expect(page.locator('#aa-tab-people')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#aa-account-list').getByRole('heading', {name:'업무 계정',exact:true})).toBeVisible();
  await expect(page.getByRole('button', {name:'직원 계정 권한 등록',exact:true})).toBeEnabled();
  await expect(page.locator('#account-access-workspace')).toContainText('등록된 부분 업무 계정이 없습니다');
  expect(adminReads.length).toBeGreaterThan(0);
  expect(adminReads.every(id => id === projectId)).toBe(true);
  expect(commands).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

test("a page request survives a concurrent refresh of the same institution", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mock(page);
  await page.goto("/?view=account");
  await login(page, "a@example.invalid");
  await chooseProject(page, projects.a.one);
  await goTo(page, "로드맵");
  const refresh = page.locator("#refresh-shared");
  await expect(refresh).toBeEnabled();

  const policyUrl = origin + "/rest/v1/rpc/portal_role_page_read_v5";
  let releaseRead!: () => void;
  const held = new Promise<void>(resolve => { releaseRead = resolve; });
  await page.route(policyUrl, async route => {
    await held;
    await route.fallback();
  }, { times: 1 });
  try {
    const request = page.waitForRequest(policyUrl);
    await goTo(page, "예산 업무실");
    await request;
    await refresh.click();
    await expect(refresh).toBeDisabled();
  } finally {
    releaseRead();
  }
  await expect(page.getByRole("heading", { name: "예산·회계", exact: true })).toBeVisible();
  expect(api.unexpected).toEqual([]);
});

test('mobile destination survives an asynchronous shared-data rerender', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mock(page);
  await page.goto('/?view=account');
  await login(page, 'a@example.invalid');
  await chooseProject(page, projects.a.one);
  await goTo(page, '로드맵');
  await expect(page.locator('#refresh-shared')).toBeEnabled();
  api.hold();
  await page.locator('#refresh-shared').click();
  await expect(page.locator('#refresh-shared')).toBeDisabled();
  try {
    const picker = await openWorkspacePicker(page);
    await picker.selectOption('예산 업무실');
  } finally {
    api.release();
  }
  await expect(page.locator('#refresh-shared')).toBeEnabled();
  await openWorkspacePicker(page);
  await expect(page.locator('#workspace-route')).toHaveValue('예산 업무실');
  await page.locator('#workspace-go').click();
  await expect(page.getByRole('heading', { name: '예산·회계', exact: true })).toBeVisible();
  expect(api.unexpected).toEqual([]);
});

test("screen navigation input survives an authenticated project refresh without losing focus", async ({ page }) => {
  const api = await mock(page);
  await page.goto('/?view=account');
  await login(page, 'a@example.invalid');
  await chooseProject(page, projects.a.one);
  await goTo(page, '작업 보드');
  await expect(page.getByRole('heading', {name:'a-one 전용 작업'})).toBeVisible();
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === "/rest/v1/rpc/portal_role_page_read_v5" && response.ok()),
    revealAccount(page),
  ]);
  await expect(page.locator("#reload-data")).toBeEnabled();
  await expect(page.locator("#ae-refresh")).toBeEnabled();
  let release: (() => void) | undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let releaseAccount: (() => void) | undefined;
  const accountGate = new Promise<void>(resolve => { releaseAccount = resolve; });
  let held = false;
  let accountHeld = false;
  await page.route(`${origin}/rest/v1/rpc/portal_role_page_read_v5`, async route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: projects.a.one, p_expected_actor_id: ids.a });
    held = true;
    await gate;
    await route.fallback();
  });
  await page.route(`${origin}/rest/v1/rpc/portal_account_entry`, async route => {
    accountHeld = true;
    await accountGate;
    await route.fallback();
  });
  try {
    await page.locator('#reload-data').click();
    await expect.poll(() => held).toBe(true);
    const search = page.locator('#admin-menu-search');
    await search.fill('작업 보드');
    release?.();
    await expect(page.locator('#reload-data')).toBeEnabled();
    // Project reload and account-connection refresh finish independently.
    // The account workspace legitimately blocks navigation while its read is pending.
    await expect.poll(() => accountHeld).toBe(true);
    await expect(page.locator('#ae-refresh')).toBeDisabled();
    await expect(search).toHaveValue('작업 보드');
    await expect(search).toBeFocused();
    releaseAccount?.();
    await expect(page.locator('#ae-refresh')).toBeEnabled();
    await expect(page.locator('#project-select')).toHaveValue(projects.a.one);
    await expect(search).toHaveValue('작업 보드');
    await expect(search).toBeFocused();
    await expect(page.locator('#admin-search-results [data-search-page]').first()).toHaveAttribute('data-search-page', '작업 보드');
    await search.press('Enter');
    await expect(page).toHaveURL(/view=tasks$/);
    await expect(page.getByRole('heading', {name:'a-one 전용 작업'})).toBeVisible();
    expect(api.unexpected).toEqual([]);
  } finally { release?.(); releaseAccount?.(); }
});

test("guest deep links never mount internal pages or read project data, even during initialization", async ({ page }) => {
  const api = await mock(page);
  const dataReads: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin === origin && /^\/(rest|storage|functions)\//.test(url.pathname)) dataReads.push(url.pathname);
  });
  await page.addInitScript(() => {
    const selector = ".admin-shell, #admin-sidebar, .admin-dashboard, .admin-topbar, #workspace-route, #sj-program";
    new MutationObserver(records => {
      for (const record of records) for (const node of Array.from(record.addedNodes)) {
        if (node instanceof Element && (node.matches(selector) || node.querySelector(selector))) {
          document.documentElement.dataset.businessUiMounted = "yes";
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  for (const view of ["home", "dashboard-director", "education", "education-journal", "budget-workspace", "settings-access", "common-staff-duties"]) {
    await page.goto("/?view=" + view);
    await expectGuestLogin(page);
    await expect(page.locator("[data-business-ui-mounted]")).toHaveCount(0);
    await expect(page.locator(".document-raw-files, #account-access-workspace, #operator-access-workspace")).toHaveCount(0);
  }
  expect(dataReads).toEqual([]);
  expect(api.unexpected).toEqual([]);
});

for (const mobile of [false, true]) {
  test(`first page offers real sign in and keeps an unassigned account scoped (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mock(page);
    await page.goto('/');
    await expectGuestLogin(page);
    const logo = page.getByRole("img", { name: "화순장애인평생교육원", exact: true });
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1134);
    await expectTimeline(page);
    await expect(page.locator(".access-entry-guide [data-go]")).toHaveCount(0);
    if (mobile) {
      const submit = await page.locator('#login-form button[type="submit"]').boundingBox();
      expect(submit).not.toBeNull();
      expect(submit!.y + submit!.height).toBeLessThanOrEqual(844);
    }
    await login(page, "n@example.invalid");
    await expectRestrictedAccount(page);
    await page.locator("#ac-tab-link").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#ac-tab-profile")).toBeFocused();
    await expect(page.locator("#account-password-workspace")).toBeVisible();
    await expect(page.locator("#account-entry-workspace")).toBeHidden();
    await page.keyboard.press("Home");
    await expect(page.locator("#ac-tab-link")).toBeFocused();
    await expect(page.locator('#account-entry-workspace')).toBeVisible();
    await expect(page.locator('body')).toContainText('n@example.invalid');
    await expect(page.locator('.admin-dashboard, .admin-sidebar, .work, #admin-menu-search')).toHaveCount(0);
    await page.locator('#portal-logout').click();
    await expectGuestLogin(page);
    expect(api.unexpected).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  });
}
