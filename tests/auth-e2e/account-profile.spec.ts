import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

test("account settings keep signup identity intact, confirm edits, recover a draft and wait for email verification", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 840 });
  await rolePageRouteService("staff").attach(page);
  const updates: Record<string, unknown>[] = [];
  const profile = { name: "합성 신청자", phone: "01000000000", kind: "staff", schemaVersion: 1 };
  const user = {
    id: ids.staff, email: "staff@example.invalid", email_confirmed_at: "2026-12-01T00:00:00Z", new_email: "",
    user_metadata: { onboarding_profile: profile, display_name: "" },
  };
  await page.route("**/auth/v1/user*", async route => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: user });
    if (request.method() !== "PUT") return route.abort();
    const body = request.postDataJSON();
    updates.push(body);
    if (updates.length === 1) return route.fulfill({ status: 429, json: { message: "private raw details" } });
    if (body.data) {
      expect(Object.keys(body.data)).toEqual(["display_name"]);
      user.user_metadata.display_name = body.data.display_name;
    }
    if (body.email) {
      expect(body.code_challenge_method).toBe("s256");
      expect(body.code_challenge).toBeTruthy();
      user.new_email = body.email;
    }
    return route.fulfill({ json: user });
  });
  await loginAccessActor(page, "staff");
  await expect(page.locator("[data-ac-verified]")).toBeVisible();
  await expect(page.locator("[data-ac-name]")).toHaveText(profile.name);
  await page.locator("#ap-edit-displayName").click();
  const input = page.locator("#ap-edit-input");
  await expect(page.locator("#ap-review")).toBeDisabled();
  const name = "다른 이름 <b>문자</b> " + "길게입력한한글".repeat(8);
  await input.fill(name);
  await input.press("Enter");
  await expect(page.locator(".ap-confirm")).not.toBeVisible();
  await page.locator("#ac-tab-link").click();
  await page.locator("#ac-tab-profile").click();
  await expect(input).toHaveValue(name);
  await page.locator("#ap-review").click();
  await expect(page.locator(".ap-confirm")).toContainText(name);
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue(name);
  await expect(page.locator("#ap-review")).toBeFocused();
  expect(updates).toHaveLength(0);
  await page.locator("#ap-review").click();
  await page.locator("#ap-confirm").click();
  await expect(page.locator("#ap-profile-status")).toContainText("잠시 후");
  await expect(input).toHaveValue(name);
  await expect(input).toBeFocused();
  await page.locator("#ap-review").click();
  await page.locator("#ap-confirm").click();
  await expect(page.locator("[data-ac-name]")).toHaveText(name);
  await expect(page.locator("[data-ac-name] b")).toHaveCount(0);
  await page.locator("#ap-edit-email").click();
  await input.fill("incomplete");
  await page.locator("#ap-review").click();
  await expect(page.locator("#ap-profile-status")).toContainText("올바른");
  await input.fill("newmail@example.invalid");
  await page.locator("#ap-review").click();
  await page.locator("#ap-confirm").click();
  await expect(page.locator(".ap-profile")).toContainText("변경 확인 대기");
  await expect(page.locator("[data-ac-email]")).toHaveText("staff@example.invalid");
  expect(updates).toHaveLength(3);
  expect(JSON.stringify(updates)).not.toMatch(/onboarding_profile|01000000000/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  user.email = user.new_email; user.new_email = "";
  await page.locator(".ap-reload").click();
  await expect(page.locator("[data-ac-email]")).toHaveText("newmail@example.invalid");
});

test("administrator history loads on demand and a denied refresh clears prior records", async ({page}) => {
  await rolePageRouteService("staff").attach(page);
  const queries: Record<string, unknown>[] = [];
  await page.route("**/rpc/portal_account_profile_history", async route => {
    const body = route.request().postDataJSON();
    queries.push(body);
    expect(body).toMatchObject({ p_expected_actor_id: ids.operator, p_project_id: ids.project });
    if (queries.length > 1) return route.fulfill({ status: 403, json: { code: "42501" } });
    return route.fulfill({ json: { actorId: ids.operator, projectId: ids.project, hasMore: false, changes: [
      { id: "1", userId: ids.staff, label: "합성 계정 <b>이름</b>", field: "password", previous: null, current: null, changedAt: "2026-12-15T00:00:00Z" },
    ] } });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "사용자·권한");
  await expect(page.locator("#aa-tab-history")).toBeVisible();
  expect(queries).toHaveLength(0);
  await page.locator("#aa-tab-history").click();
  const history = page.locator("#account-change-history");
  await expect(history.locator("tbody")).toContainText("비밀번호 변경 완료");
  await expect(history.locator("tbody")).toContainText("합성 계정 <b>이름</b>");
  await expect(history.locator("tbody b")).toHaveCount(0);
  await history.locator("select").selectOption("password");
  await expect(history.locator(".ach-status")).toContainText("전체 관리자");
  await expect(history).not.toContainText("합성 계정");
  expect(queries.at(-1)).toMatchObject({ p_field: "password" });
});
