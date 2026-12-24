import { test, expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids, accessFixturePermissions, mockAccountAccessRoutes } from "../account-access-route-fixture";
import { mockVerifiedAccessQueue, verifiedRequestId } from "../verified-access-queue-route-fixture";
import { buildAccessPresetPermissions } from "../../src/account-access-presets";

async function login(page: Page, actor = "applicant") {
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill(actor + "@example.invalid");
  await page.locator("#auth-password").fill("synthetic-only-password");
  await page.locator("#login-form button[type=submit]").click();
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const kind of ["staff", "instructor"] as const) test("self-link only after confirmation, then verify access and enter " + kind + " dashboard", async ({page}) => {
  const width = kind === "staff" ? 320 : 1149;
  await page.setViewportSize({ width, height: 909 });
  const api = await mockVerifiedAccessQueue(page, "화순장애인평생교육원");
  const profile = api.seedVerified(kind);
  const request = api.requests.find(r => r.id === verifiedRequestId)!;
  const name = kind === "staff" ? "가나다라마바사아자차카타파하".repeat(4) : "김가람";
  profile.name = request.name = name;
  const proof = "e".repeat(64), calls: (string | null)[] = [];
  await page.route("**/rpc/portal_account_auto_link", route => {
    const args = route.request().postDataJSON();
    expect(args).toEqual({p_expected_actor_id: ids.applicant, p_confirmation: calls.length < 2 ? null : proof});
    calls.push(args.p_confirmation);
    if (args.p_confirmation === null) return route.fulfill({json:{status:"match", kind, name, confirmation:proof}});
    request.status = "approved";
    request.revision++;
    api.accounts.set(ids.applicant, {name, userId: ids.applicant, email:"applicant@example.invalid",kind, revision:1, status:"active",
      permissions:kind === "instructor" ? buildAccessPresetPermissions("instructor","instructor") : accessFixturePermissions(),
      instructorId:kind === "instructor" ? ids.candidate : null});
    return route.fulfill({json:{status:"linked",projectId:ids.project}});
  });
  await login(page);
  const lookup = page.getByRole("button", {name:"권한 연결 신청",exact:true});
  await expect(lookup).toBeEnabled();
  await expect(page).toHaveURL(/view=account/);
  await expect(page.locator("#ac-tab-link")).toHaveAttribute("aria-selected","true");
  await expect(page.locator(".ae-facts")).toContainText(profile.phone);
  await expect(page.locator("#ae-name, #ae-phone, #ae-kind, #project-select, .admin-shell, #ac-tab-pages")).toHaveCount(0);
  expect(calls).toHaveLength(0);
  expect(await fits(page)).toBe(true);
  await expect.poll(() => page.locator(".ac-landscape").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await lookup.press("Enter");
  await expect(page.locator("#ae-question")).toBeFocused();
  if (kind === "instructor") {
    await page.setViewportSize({width:390, height:844});
    expect(await fits(page)).toBe(true);
    await page.setViewportSize({width,height:909});
  }
  await expect(page.locator("#ae-question")).toHaveText((kind === "staff" ? "직원 " : "강사 ") + name + " 님이 맞습니까?");
  await expect(page.locator("body")).not.toContainText(proof);
  expect(await fits(page)).toBe(true);
  await page.locator("#ae-decline").click();
  expect(api.accounts.has(ids.applicant)).toBe(false);
  await expect(lookup).toBeFocused();
  await lookup.click();
  await page.locator("#ae-confirm").click();
  await expect(page).toHaveURL(new RegExp("view=dashboard-" + kind));
  await expect(page.locator(".admin-shell")).toBeVisible();
  expect(calls).toEqual([null,null,proof]);
  expect(api.signupCommands).toHaveLength(0);
  if (kind === "instructor") {
    await expect(page.locator(`[data-tp-program="${ids.otherProgram}"]`)).toBeVisible();
    await expect(page.locator(`[data-tp-program="${ids.program}"]`)).toHaveCount(0);
  }
  expect(api.unexpected).toEqual([]);
});

test("failed lookup, no unique match and voluntary wait never give access", async ({page}) => {
  const api = await mockVerifiedAccessQueue(page);
  api.seedVerified("instructor");
  let calls = 0, waits = 0;
  await page.route("**/rpc/portal_account_auto_link", route => {
    expect(route.request().postDataJSON().p_confirmation).toBeNull();
    return ++calls === 1 ? route.fulfill({status:503, json:{message:"raw internal error"}}) : route.fulfill({json:{status:"waiting"}});
  });
  await page.route("**/rpc/portal_record_access_request", route => {
    expect(route.request().postDataJSON()).toEqual({p_expected_actor_id:ids.applicant});
    waits++;
    return route.fulfill({json:"registered"});
  });
  await page.route("**/functions/v1/access-alert", route => route.fulfill({json:{status:"sent"}}));
  await login(page);
  await page.locator("#ae-lookup").click();
  await expect(page.locator("#ae-notice")).toContainText("다시 시도");
  await page.locator("#ae-lookup").click();
  await expect(page.locator("#ae-notice")).toContainText("자동으로 연결할 수 없습니다");
  await page.getByRole("button",{name:"관리자 승인 기다리기"}).click();
  await expect(page.locator("#request-access")).toBeDisabled();
  await expect(page.locator("#access-alert-result")).toContainText("접수됐습니다");
  await expect(page.locator(".admin-shell, #ae-confirm")).toHaveCount(0);
  expect(waits).toBe(1);
  expect(api.accounts.has(ids.applicant)).toBe(false);
  expect(api.calls.every(call => call.kind === "entry")).toBe(true);
  expect(api.unexpected).toEqual([]);
});

test("a confirmed operator starts at the dashboard and has one signed-in account banner", async ({page}) => {
  await page.setViewportSize({width:1149,height:909});
  const api = await mockAccountAccessRoutes(page);
  await page.route("**/auth/v1/user", route => route.fulfill({json: {
    id:ids.operator, email:"operator@example.invalid", email_confirmed_at:"2026-12-15T00:00:00Z",
    aud:"authenticated", app_metadata:{}, user_metadata:{display_name:"한서윤"}
  }}));
  await login(page,"operator");
  await expect(page).toHaveURL(/view=dashboard-director/);
  await page.locator('.account-nav [data-go="내 계정"]').click();
  await expect(page.locator("#ac-tab-profile")).toHaveAttribute("aria-selected","true");
  await expect(page.locator("[data-ac-email]")).toHaveText("operator@example.invalid");
  await expect(page.locator("[data-ac-name]")).toHaveText("한서윤");
  await expect(page.locator(".ac-role")).toHaveText("전체 관리자");
  await expect(page.locator(".ac-landscape")).toHaveJSProperty("complete", true);
  await expect(page.locator(".ac-session, .auth-panel, .aa-projects, #account-connection-number, .admin-breadcrumb, .account-nav [data-go='프로젝트 권한 안내']")).toHaveCount(0);
  await expect(page.locator("#app")).not.toContainText(/업무 화면으로 이동|이용 가능한 기관|본인 계정 연결과 현재 업무 권한을 확인했습니다/);
  await page.locator("#ac-tab-profile").press("ArrowRight");
  await expect(page.getByRole("heading",{name:"내 계정 권한 연결"})).toBeVisible();
  await expect(page.locator("#ae-lookup")).toHaveCount(0);
  await page.locator("#ac-tab-link").press("Home");
  await expect(page.locator("#ac-tab-profile")).toBeFocused();
  expect(await fits(page)).toBe(true);
  await page.reload();
  await expect(page.locator(".account-center")).toBeVisible();
  expect(api.unexpected).toEqual([]);
});

test("lost confirmation response requires a fresh access read before entering work", async ({page}) => {
  const api = await mockVerifiedAccessQueue(page);
  const profile = api.seedVerified("staff");
  const request = api.requests.find(row => row.id === verifiedRequestId)!;
  const proof = "c".repeat(64);
  let writes = 0;
  await page.route("**/rpc/portal_account_auto_link", route => {
    const args = route.request().postDataJSON();
    if (args.p_confirmation === null) return route.fulfill({json:{
      status:"match", kind:"staff", name:profile.name, confirmation:proof
    }});
    expect(args.p_confirmation).toBe(proof);
    writes++;
    request.status = "approved";
    request.revision++;
    api.accounts.set(ids.applicant, {name:profile.name, userId:ids.applicant, email:"applicant@example.invalid",
      kind:"staff", revision:1, status:"active", permissions:accessFixturePermissions(), instructorId:null});
    return route.fulfill({status:503, json:{message:"PRIVATE_SERVER_DETAIL"}});
  });
  await login(page);
  await page.locator("#ae-lookup").click();
  await page.locator("#ae-confirm").click();
  await expect(page.locator("#ae-notice")).toContainText("연결 결과를 확인하지 못했습니다");
  await expect(page.locator("#ae-lookup")).toBeDisabled();
  await expect(page.locator("body")).not.toContainText("PRIVATE_SERVER_DETAIL");
  await expect(page.locator(".admin-shell")).toHaveCount(0);
  await page.locator("#ae-refresh").click();
  await expect(page).toHaveURL(/view=dashboard-staff/);
  await expect(page.locator(".admin-shell")).toBeVisible();
  expect(writes).toBe(1);
  expect(api.unexpected).toEqual([]);
});
