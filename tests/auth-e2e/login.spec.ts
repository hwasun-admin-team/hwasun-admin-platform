import { test, expect, type Page } from "@playwright/test";
const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const ids = {
  a: "00000000-0000-4000-8000-000000000001",
  b: "00000000-0000-4000-8000-000000000002",
  n: "00000000-0000-4000-8000-000000000003",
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
async function mock(page: Page) {
  let active: keyof typeof ids = "a",
    failLogout = false,
    hold = false,
    release = () => {};
  const unexpected: string[] = [];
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
    if (path === "/auth/v1/logout")
      return failLogout
        ? ok({ message: "offline fixture" }, 500)
        : route.fulfill({ status: 204 });
    if (path === "/rest/v1/portal_memberships")
      return ok(
        active === "n"
          ? []
          : [
              { project_id: `${active}-one`, role: "developer" },
              { project_id: `${active}-two`, role: "reviewer" },
            ],
      );
    if (path === "/rest/v1/portal_projects")
      return ok([
        { id: `${active}-one`, name: `${active.toUpperCase()} 첫 프로젝트` },
        { id: `${active}-two`, name: `${active.toUpperCase()} 둘째 프로젝트` },
      ]);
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
          title: `${project} 전용 작업`,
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
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page
    .getByLabel("비밀번호", { exact: true })
    .fill("synthetic-test-input");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
}
test("mock login errors, membership-based project switching, logout and account isolation", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/");
  await login(page, "bad@example.invalid");
  await expect(page.getByRole("status")).toContainText("로그인하지 못했습니다");
  await expect(page.getByLabel("비밀번호", { exact: true })).toHaveValue("");
  await login(page, "a@example.invalid");
  await expect(page.getByLabel("프로젝트 선택")).toBeVisible();
  await page.getByLabel("프로젝트 선택").selectOption("a-one");
  await page.getByRole("button", { name: "작업 보드", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "a-one 전용 작업" }),
  ).toBeVisible();
  await page.getByLabel("프로젝트 선택").selectOption("a-two");
  await expect(
    page.getByRole("heading", { name: "a-two 전용 작업" }),
  ).toBeVisible();
  await expect(page.getByText("a-one 전용 작업")).toHaveCount(0);
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  await expect(page.getByText("a-two 전용 작업")).toHaveCount(0);
  await login(page, "b@example.invalid");
  await expect(page.getByLabel("프로젝트 선택")).toBeVisible();
  await expect(
    page.getByLabel("프로젝트 선택").locator("option"),
  ).not.toContainText(["A 첫 프로젝트"]);
  await page.getByLabel("프로젝트 선택").selectOption("b-one");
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
  await page.goto("/");
  await login(page, "n@example.invalid");
  await expect(page.getByRole("status")).toContainText("회원 권한이 없습니다");
  await expect(
    page.getByRole("button", { name: "로그아웃", exact: true }),
  ).toBeEnabled();
  await expect(page.locator(".work")).toHaveCount(0);
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  expect(api.unexpected).toEqual([]);
});
test("mock late query cannot restore old user data after logout", async ({
  page,
}) => {
  const api = await mock(page);
  await page.goto("/");
  await login(page, "a@example.invalid");
  await page.getByLabel("프로젝트 선택").selectOption("a-one");
  await page.getByRole("button", { name: "작업 보드", exact: true }).click();
  await expect(page.getByText("a-one 전용 작업")).toBeVisible();
  api.hold();
  await page.getByRole("button", { name: "공용 자료 다시 불러오기" }).click();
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
  await page.goto("/");
  await login(page, "a@example.invalid");
  await page.getByLabel("프로젝트 선택").selectOption("a-one");
  await page.getByRole("button", { name: "작업 보드", exact: true }).click();
  await expect(page.getByText("a-one 전용 작업")).toBeVisible();
  api.failLogout();
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("로그아웃 요청에 실패");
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
  await page.goto("/");
  await login(page, "a@example.invalid");
  await page.getByLabel("프로젝트 선택").selectOption("a-one");
  await page.getByRole("button", { name: "작업 보드", exact: true }).click();
  await expect(page.getByText("a-one 전용 작업")).toBeVisible();
  const second = await context.newPage();
  await mock(second);
  await second.goto("/");
  await second.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  await expect(page.getByText("a-one 전용 작업")).toHaveCount(0);
  await second.close();
});
