import { chooseProject, goTo, revealAccount } from "../ui-navigation";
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
    if (path === "/rest/v1/rpc/portal_role_page_read_v5" || isStageHelpSummaryPath(path)) {
      const projectId = route.request().postDataJSON().p_project_id;
      if (active === "n" || !Object.values(projects[active]).includes(projectId)) {
        return ok({ code: "42501", message: "Project membership required" }, 403);
      }
      if (isStageHelpSummaryPath(path)) return replyEmptyStageHelpSummary(route, ids[active], projectId);
      return replyRolePageRead(route, { actorId: ids[active], projectId, allowedPages: ["tasks", "roadmap", "feedback", "handoff", "dashboard-staff", "dashboard-director", "dashboard-instructor"], legacyWorkspace: true });
    }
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
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page
    .getByLabel("비밀번호", { exact: true })
    .fill("synthetic-test-input");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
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
    // A presentation role does not enroll a development member in the institution calendar.
    await expect(page.locator("[data-shared-agenda]")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: scenario.heading, exact: true })).toBeVisible();
    await expect(page.locator(".account-state")).toHaveText(`${scenario.label} 업무`);
    await expect(page.locator(".admin-role-tabs")).toHaveCount(0);
    await expect(page.locator("#admin-staff-focus")).toHaveCount(0);
    await expect(page.locator(".admin-data-caption")).not.toContainText("업무 화면 미리보기");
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
    await expect(page.locator(".auth-panel")).toContainText("현재 프로젝트 역할: 개발 담당자");
    await expect(page.getByLabel("프로젝트 선택")).toHaveValue(projects.a.one);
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
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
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
  await expect(page.locator("#notice")).toContainText("참여 승인 대기");
  await expect(page.locator("#pending-observer-page")).toBeVisible();
  await expect(page.locator(".work")).toHaveCount(0);
  await revealAccount(page);
  await expect(
    page.getByRole("button", { name: "로그아웃", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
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
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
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
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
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
  await second.getByRole("button", { name: "로그아웃", exact: true }).click();
  await revealAccount(page);
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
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
    await expect(page.locator("#pending-observer-page")).toBeVisible();
    await revealAccount(page);
    await expect(
      page.getByRole("button", { name: "로그아웃", exact: true }),
    ).toBeEnabled();
    await expect(page.locator(".work")).toHaveCount(0);
    api.recoverMembership();
    await page.locator("#reload-data,#refresh-shared").click();
    await chooseProject(page, projects.a.one);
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
  await expect(page.locator("#notice")).toBeFocused();
  await expect(page.locator("#pending-observer-page")).toBeVisible();
  await revealAccount(page);
  await page.locator("#reload-data").click();
  await expect(page.locator("#reload-data")).toBeEnabled();
  await expect(page.locator("#account-entry-workspace #ae-refresh")).toBeEnabled();
  await goTo(page, "제안·검수");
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
    await mock(page);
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
    await page
      .getByRole("button", { name: "계정 만들기", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "행정망 계정 신청", exact: true })).toBeVisible();
    await expect(page.locator(".access-entry-signup .access-entry-guide li")).toHaveCount(3);
    await expect(page.locator("#signup-form").getByRole("link", { name: "개인정보 처리 안내", exact: true })).toHaveAttribute("aria-haspopup", "dialog");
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
    await expect(page.locator("#signup-validation-message")).toContainText("확인 입력이 같아야");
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
    if (mobile) await page.locator("#workspace-route").selectOption("예산 업무실");
    const before = requests;
    await page.locator("#signup-form").evaluate((form) => {
      form.dispatchEvent(new Event("submit", { cancelable: true }));
      form.dispatchEvent(new Event("submit", { cancelable: true }));
    });
    await expect(page.locator("#notice")).toContainText(
      "가입을 진행한 같은 브라우저에서 가장 최근에 받은 확인 메일의 링크를 열어 주세요.",
    );
    expect(requests).toBe(before + 1);
    await expect(page.locator("#login-form")).toBeVisible();
    if (mobile) await expect(page.locator("#workspace-route")).toHaveValue("내 계정");
    await expect(page.locator("#auth-guidance-dialog")).toHaveAttribute("data-stage", "signup-sent");
    await expect(page.locator("#auth-guidance-steps")).toContainText("이메일 확인하기");
    await expect(page.locator("#auth-guidance-steps")).toContainText("스팸메일함");
    await expect(page.locator("#auth-guidance-steps")).toContainText("확인 메일 다시 받기");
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
    await expect(page.locator("#notice")).toContainText("이메일 확인이 필요");
    await expect(page.locator("#auth-guidance-dialog")).toHaveAttribute("data-stage", "verify-required");
    await page.locator("#auth-guidance-close").click();
    await expect(page.locator("#auth-guidance-dialog")).toHaveCount(0);
    await expect(page.locator("#auth-password")).toBeFocused();
    await page.getByLabel("이메일", { exact: true }).fill("n@example.invalid");
    await page
      .getByLabel("비밀번호", { exact: true })
      .fill("test-password-123");
    await page.locator("#login-form button[type=submit]").click();
    await expect(page.locator("#notice")).toContainText("참여 승인 대기");
    await expect(page.locator("#pending-observer-page")).toBeVisible();
    await revealAccount(page);
    await expect(page.locator("#project-select option")).toHaveCount(1);
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await expect(page.locator("#login-form")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page
      .getByRole("button", { name: "계정 만들기", exact: true })
      .focus();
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
  await revealAccount(page);
  await expect(page.locator("#login-form")).toBeVisible();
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

for (const outcome of [
  "expired",
  "missing-verifier",
  "success",
  "redirect-error",
]) {
  test(`mock PKCE callback ${outcome} sanitizes URL and preserves ordinary state`, async ({
    page,
  }) => {
    await mock(page);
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
      await expect(page.locator(".account-nav")).toContainText("프로젝트");
      expect(exchanges).toBe(1);
    } else {
      await expect(page.locator("#notice")).toContainText(
        "자동 로그인에 실패했습니다",
      );
      await expect(page.locator("#notice")).toContainText(
        "가입한 이메일과 비밀번호로 로그인해 보세요",
      );
      await expect(page.locator(".account-nav [data-go=\"내 계정\"]")).toBeVisible();
      if (outcome === "missing-verifier") expect(exchanges).toBe(0);
    }
    await expect
      .poll(() => new URL(page.url()).searchParams.has("code"))
      .toBe(false);
    expect(new URL(page.url()).searchParams.get("view")).toBe("review");
    expect(new URL(page.url()).hash).toBe(
      outcome === "redirect-error" ? "#section=help" : "#help",
    );
    await expect(page.locator("body")).not.toContainText(
      "callback-private-detail",
    );
    await expect(page.locator("body")).not.toContainText("fixture-private");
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
      await expect(page.locator("#notice")).toContainText(
        ["revoked", "after-write"].includes(outcome)
          ? "참여 승인 대기"
          : outcome === "expired"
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
      // Accounts are a separate workspace now, rather than the old drawer.
      await revealAccount(page);
      await page.locator("#reload-data").click();
      await expect(page.locator("#reload-data")).toBeEnabled();
      await goTo(page, "제안·검수");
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

test("public fictional approvals never authenticate or write shared project data", async ({
  page,
}) => {
  await mock(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().startsWith(origin) &&
      ["POST", "PATCH", "PUT", "DELETE"].includes(request.method())
    )
      writes.push(request.method());
  });
  await page.goto("/?view=account");
  await expect(page.locator("#login-form")).toBeVisible();
  await goTo(page, "전자결재 체험");
  await page
    .getByLabel("체험 화면", { exact: true })
    .selectOption("검토자 체험");
  await page.locator('[data-demo-select="SIM-002"]').click();
  await page.getByRole("button", { name: "모의 승인", exact: true }).click();
  await expect(page.locator("[data-demo-status]")).toContainText(
    "상태: 승인 /",
  );
  await expect(page.locator("#login-form")).toHaveCount(0);
  await expect(page.locator("#project-select")).toHaveCount(0);
  await goTo(page, "작업 보드");
  await expect(page.locator(".work")).toHaveCount(0);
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
  await expect(page.locator("#notice")).toBeFocused();
  await expect(page.locator("#pending-observer-page")).toBeVisible();
  api.recoverMembership();
  await revealAccount(page);
  await page.locator("#reload-data").click();
  await expect(page.locator("#reload-data")).toBeEnabled();
  await expect(page.locator("#account-entry-workspace #ae-refresh")).toBeEnabled();
  await goTo(page, "로드맵");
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
    await expect(page.locator('#login-form')).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "교육원 행정망", exact: true })).toBeVisible();
    await page.locator('#show-signup').click();
    await expect(page).toHaveURL(/view=signup/);
    await expect(page.locator('#signup-form')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#login-form')).toBeVisible();
    await expect(page.locator('#signup-form')).toHaveCount(0);
    await page.locator('.account-nav [data-go="내 계정"]').click();
    await expect(page).toHaveURL(/view=account/);
    await expect(page.locator('#login-form')).toBeVisible();
    await page.locator('#show-signup').click();
    await expect(page).toHaveURL(/view=signup/);
    await expect(page.locator('#signup-form')).toBeVisible();
    await expect(page.locator('#signup-form select')).toHaveCount(0);
    await page.goBack();
    await expect(page.locator('#login-form')).toBeVisible();
    await page.goForward();
    await expect(page.locator('#signup-form')).toBeVisible();
    await page.goto('/?view=permissions');
    await expect(page.getByRole('heading', { name: '관리자 전용 화면' })).toBeVisible();
    await page.goto('/?view=account');
    await login(page, 'a@example.invalid');
    await chooseProject(page, projects.a.one);
    await goTo(page, '작업 보드');
    await expect(page.locator('.auth-panel')).toHaveCount(0);
    await expect(page.locator('.account-nav [data-go="프로젝트 권한 안내"]')).toHaveCount(0);
    await page.goto('/?view=permissions');
    await expect(page.locator("#pending-observer-page")).toBeVisible();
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
  // Foundation operator status is independently checked, not inferred from a legacy role.
  await page.route(`${origin}/rest/v1/rpc/portal_account_entry`, route => {
    expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: ids.a, p_include_signups: true, p_include_receiving: true });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(entry) });
  });
  await page.route(`${origin}/rest/v1/rpc/portal_account_admin`, route => {
    expect(route.request().postDataJSON()).toEqual({ p_project_id: projectId, p_expected_actor_id: ids.a, p_include_signups: true, p_include_receiving: true, p_include_receiving_defaults: true });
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
  await chooseProject(page, projectId);
  await expect(page.locator('#project-select option')).toHaveCount(2);
  await expect(page.locator(`#project-select option[value="${projects.a.two}"]`)).toHaveCount(0);
  await page.locator('.account-nav [data-go="프로젝트 권한 안내"]').click();
  await expect(page.getByRole('heading', {name:'계정 및 권한',exact:true})).toBeVisible();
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
  await page.locator('#workspace-route').selectOption('예산 업무실');
  api.release();
  await expect(page.locator('#refresh-shared')).toBeEnabled();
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
    await page.getByRole('button', {name:'공용 자료 다시 불러오기',exact:true}).click();
    await expect.poll(() => held).toBe(true);
    const search = page.locator('#admin-menu-search');
    await search.fill('작업 보드');
    release?.();
    await expect(page.getByRole('button', {name:'공용 자료 다시 불러오기',exact:true})).toBeEnabled();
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

test("anonymous visitors can read the business preview and browser workspaces without a false session-error gate", async ({ page }) => {
  await mock(page);
  await page.goto('/?view=home');
  await expect(page.locator('#login-form')).toBeVisible();
  await page.getByRole('button', { name: '출시 전 둘러보기' }).click();
  await expect(page.locator('.admin-dashboard')).toHaveAttribute('data-business-role', 'director');
  await expect(page.getByRole('heading', { name: '오늘의 기관 운영', exact: true })).toBeVisible();
  await expect(page.locator('.admin-data-caption')).toContainText('업무 화면 미리보기');
  await expect(page.locator('#notice')).toContainText('공동 보관함은 로그인 후');
  await goTo(page, '교육 업무실');
  await expect(page.getByRole('heading', { name: '교육운영', exact: true })).toBeVisible();
  await page.locator('.workflow-actions [data-go="교육일지 작업실"]').click();
  await expect(page.getByRole('heading', { name: '교육일지', exact: true })).toBeVisible();
  await expect(page.locator('#sj-program')).toBeVisible();
  await expect(page.locator('.document-raw-files')).toBeHidden();
  await expect(page.locator('.demo-banner')).toContainText('실제 문서 작업실');
  await expect(page.locator('.sync-strip')).toHaveCount(0);
  await goTo(page, '예산 작업실');
  await expect(page.getByRole('heading', { name: '예산 작업실', exact: true })).toBeVisible();
  await expect(page.locator('.demo-banner')).toContainText('공동 DB 저장이 아닙니다');
});

for (const mobile of [false, true]) {
  test(`first page offers real sign in and keeps an unassigned account scoped (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mock(page);
    await page.goto('/');
    await expect(page.locator('#login-form')).toHaveCount(1);
    await expect(page.locator('#login-form')).toBeVisible();
    await expect(page.locator('.admin-institution-logo')).toBeVisible();
    await expect.poll(() => page.locator('.admin-institution-logo').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1134);
    await page.getByText("가입과 승인 절차 보기", { exact: true }).click();
    await expect(page.locator(".access-entry-guide")).toContainText("기관 승인");
    await expect(page.locator(".access-entry-guide [data-go]")).toHaveCount(0);
    if (mobile) {
      const submit = await page.getByRole('button', { name: '로그인', exact: true }).boundingBox();
      expect(submit).not.toBeNull();
      expect(submit!.y + submit!.height).toBeLessThanOrEqual(844);
    }
    await page.getByLabel('이메일', { exact: true }).fill('n@example.invalid');
    await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-test-input');
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    await expect(page.locator('#notice')).toContainText('참여 승인 대기');
    await expect(page.locator('#login-form')).toHaveCount(0);
    await expect(page.locator('#pending-observer-page')).toBeVisible();
    await expect(page.locator('.admin-dashboard')).toHaveCount(0);
    await expect(page.locator('.account-state')).toHaveText('프로젝트 확인 필요');
    await expect(page.locator('.work')).toHaveCount(0);
    await revealAccount(page);
    await expect(page.locator('#account-entry-workspace')).toContainText('아직 연결된 업무 계정이 없습니다');
    await expect(page.locator('.access-entry-account')).toContainText('n@example.invalid');
    await page.getByRole('button', { name: '로그아웃', exact: true }).click();
    await expect(page.locator('#login-form')).toBeVisible();
    expect(api.unexpected).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  });
}
