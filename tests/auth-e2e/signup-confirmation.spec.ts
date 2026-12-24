import { expect, test, type Page } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { mockVerifiedAccessQueue, verifiedSignupProfile } from "../verified-access-queue-route-fixture";

const auth = "https://gbqmrsyjxdoyusfcjlna.supabase.co/auth/v1";
const hidden = "#account-connection-number,#account-entry-workspace,#account-password-workspace,.signup-own-profile,#pending-observer-page,#operations-inventory,#people-workspace,#common-staff-duty-workspace";
const inbox = "applicant@example.invalid";

const signupHash = "pkce_" + "a".repeat(56);
const sessionKey = "sb-gbqmrsyjxdoyusfcjlna-auth-token";
async function mockSignupConfirmation(page: Page, expired = false) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const user = {
    id: "91000000-0000-4000-8000-000000000091", email: "another@example.invalid",
    aud: "authenticated", role: "authenticated", email_confirmed_at: new Date().toISOString(),
    app_metadata: { provider: "email" }, user_metadata: {}, created_at: new Date().toISOString(),
  };
  const token = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({ sub: user.id, iat: now, exp: now + 3600, role: user.role }), "c2ln",
  ].join(".");
  const calls: string[] = [];
  await page.route(auth + "/verify**", async route => {
    calls.push("verify");
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ token_hash: signupHash, type: "email", gotrue_meta_security: {} });
    expect(route.request().headers().referer).toBeUndefined();
    expect(await page.evaluate(() => location.pathname + location.search + location.hash)).toBe("/?view=account");
    if (expired) return route.fulfill({ status: 403, json: { error_code: "otp_expired", message: "PRIVATE_RESPONSE" } });
    return route.fulfill({ json: {
      access_token: token, token_type: "bearer", expires_in: 3600, expires_at: now + 3600,
      refresh_token: "temporary-refresh-value", user,
    } });
  });
  await page.route(auth + "/logout**", async route => {
    calls.push("signout");
    expect(route.request().headers().authorization).toBe("Bearer " + token);
    expect(new URL(route.request().url()).searchParams.get("scope")).toBe("local");
    return route.fulfill({ status: 204 });
  });
  return { calls, token, user };
}

for (const signedIn of [false, true]) {
  test("cross-device email confirmation preserves " + (signedIn ? "an existing account" : "a signed-out browser"), async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const api = await mockVerifiedAccessQueue(page);
    let previous: string | null = null;
    if (signedIn) {
      api.seedVerified("staff");
      await page.goto("/?view=account");
      await page.locator("#login-form [name=email]").fill(inbox);
      await page.locator("#auth-password").fill("synthetic-only-password");
      await page.locator("#login-form button[type=submit]").click();
      await expect(page.locator("#request-access")).toBeVisible();
      previous = await page.evaluate(key => localStorage.getItem(key), sessionKey);
      expect(previous).toBeTruthy();
      await page.goto("about:blank");
    }
    const before = api.entryResponses.length;
    const { calls, token, user } = await mockSignupConfirmation(page);
    await page.goto("/#confirm_signup=" + signupHash);
    const result = page.locator("#confirmation-recovery[data-confirmed]");
    await expect(result).toBeVisible();
    await expect(result.locator("#recovery-title")).toHaveText("이메일 인증이 완료되었습니다");
    await expect(page.locator(hidden + ",#login-form,#recovery-resend")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const state = await page.evaluate(() => JSON.stringify([location.href, history.state, localStorage, sessionStorage, document.body.innerHTML]));
    for (const secret of [token, user.email, signupHash, "temporary-refresh-value"]) expect(state).not.toContain(secret);
    await page.locator("#recovery-login").click();
    if (signedIn) {
      await expect(page.locator("#recovery-switch")).toBeVisible();
      await page.locator('#recovery-switch button[value="cancel"]').click();
      await expect(page.locator("#recovery-current")).toBeVisible();
    } else {
      await expect(page.locator("#login-form [name=email]")).toBeFocused();
    }
    expect(await page.evaluate(key => localStorage.getItem(key), sessionKey)).toBe(previous);
    expect(calls).toEqual(["verify", "signout"]);
    expect(api.entryResponses).toHaveLength(before);
    expect(api.authCalls).toEqual(signedIn ? ["login-verified"] : []);
    expect(api.unexpected).toEqual([]);
  });
}

test("consumed signup links explain recovery and never expose provider details", async ({ page }) => {
  const api = await mockVerifiedAccessQueue(page);
  const { calls } = await mockSignupConfirmation(page, true);
  await page.goto("/#confirm_signup=" + signupHash);
  await expect(page.locator("#recovery-title")).toHaveText("인증 링크를 사용할 수 없습니다");
  await expect(page.locator("body")).not.toContainText("PRIVATE_RESPONSE");
  expect(page.url()).not.toContain(signupHash);
  await page.locator("#recovery-resend").click();
  await expect(page.locator("#resend-confirmation")).toBeVisible();
  expect(calls).toEqual(["verify"]);
  expect(api.entryResponses).toHaveLength(0);
  expect(api.unexpected).toEqual([]);
});

async function expectShield(page: Page) {
  await expect(page.locator(".logout-screen")).toBeVisible();
  await expect(page.locator(hidden)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(verifiedSignupProfile.name);
  await expect(page.locator("body")).not.toContainText(inbox);
}

for (const width of [320, 1149]) {
  test(`outlined entry steps expand individually without disturbing the form at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 909 });
    const api = await mockVerifiedAccessQueue(page);
    await page.goto("/?view=account");
    await expect(page.locator("#remember-email-help")).toHaveCount(0);
    await expect(page.locator("#resend-confirmation")).toHaveText("인증 메일 다시받기");
    const boxes = page.locator(".auth-panel, .confirmation-resend, .entry-guide-step");
    await expect(boxes).toHaveCount(5);
    for (const box of await boxes.all()) {
      await expect(box).toHaveCSS("border-bottom-width", "1px");
      await expect(box).toHaveCSS("border-left-style", "solid");
    }
    const email = page.locator("#login-form [name=email]");
    await email.fill(inbox);
    const steps = page.locator(".entry-guide-step");
    await steps.nth(0).click();
    await expect(page.locator("#entry-tip-1")).toContainText("6자 이상");
    await expect(page.locator("#entry-tip-1")).toBeVisible();
    await steps.nth(1).press("Enter");
    await expect(page.locator("#entry-tip-1")).toBeHidden();
    await expect(page.locator("#entry-tip-2")).toBeVisible();
    await expect(steps.nth(1)).toHaveAttribute("aria-expanded", "true");
    await steps.nth(2).click();
    await expect(page.locator(".entry-step-tip:visible")).toHaveCount(1);
    await steps.nth(2).press("Space");
    await expect(page.locator(".entry-step-tip:visible")).toHaveCount(0);
    await expect(email).toHaveValue(inbox);
    expect(api.signups).toEqual([]);
    expect(api.calls).toEqual([]);
  });
}

for (const width of [320, 360, 390]) {
  test(`the full login action is reachable without scrolling at ${width}x568`, async ({ page }) => {
    await page.setViewportSize({ width, height: 568 });
    const api = await mockVerifiedAccessQueue(page);
    await page.goto("/");
    const submit = page.getByRole("button", { name: "로그인", exact: true });
    await expect(submit).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(submit).toBeInViewport({ ratio: 1 });
    expect(await submit.evaluate(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return scrollY === 0 && height >= 44 && button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    await expect(page.locator("#workspace-route,#admin-sidebar,.admin-topbar")).toHaveCount(0);
    await expect(page.locator(".verify-step")).toBeVisible();
    expect(api.signups).toEqual([]);
    expect(api.calls).toEqual([]);
  });
}

for (const width of [320, 390, 1440]) {

  test(`the initial sign-in button fits and signup starts at the first field at ${width}px`, async ({ page }) => {
    const height = width === 320 ? 640 : 800;
    await page.setViewportSize({ width, height });
    const api = await mockVerifiedAccessQueue(page);
    await page.goto("/");
    const submit = page.locator("#login-form [type=submit]");
    await expect(submit).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await submit.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.top > 0 && rect.bottom <= innerHeight && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === el;
    })).toBe(true);
    await page.locator("#show-signup").click();
    await expect(page.locator("#signup-name")).toBeFocused();
    if (width < 500) {
      expect(await page.locator("#signup-name").evaluate(el => el.getBoundingClientRect().bottom < innerHeight)).toBe(true);
      await expect(page.locator("#workspace-route,#admin-sidebar,.admin-topbar")).toHaveCount(0);
    }
    await expect(page.locator("#signup-form")).toHaveCount(1);
    await expect(page.locator(".access-entry-guide li")).toHaveCount(3);
    await expect(page.locator('.signup-privacy-information, #signup-form a[href="/privacy.html"]')).toHaveCount(0);
    await expect(page.locator('.admin-footer a[href="/privacy.html"]')).toBeVisible();
    await expect(page.locator(".confirmation-resend, #confirmation-help, #resend-confirmation")).toHaveCount(0);
    expect(api.signups).toEqual([]);
    expect(api.calls).toEqual([]);
  });

  test(`confirmation resend is manual, anonymous, PKCE only and throttled at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const api = await mockVerifiedAccessQueue(page);
    const results: string[] = [];
    let count = 0;
    await page.clock.install();
    await page.route(auth + "/resend**", async route => {
      const req = route.request(), body = req.postDataJSON();
      expect(req.method()).toBe("POST");
      expect(new URL(req.url()).searchParams.get("redirect_to")).toBe(new URL("/", page.url()).href);
      expect(body).toMatchObject({ type: "signup", email: inbox, code_challenge_method: "s256" });
      expect(body.code_challenge).toBeTruthy();
      expect(Object.keys(body).sort()).toEqual(["code_challenge", "code_challenge_method", "email", "gotrue_meta_security", "type"]);
      count++;
      const status = [200, 429, 400, 200][count - 1];
      expect(status).toBeTruthy();
      await route.fulfill({ status, json: status === 200 ? {} : {
        error_code: status === 429 ? "over_email_send_rate_limit" : "user_not_found", message: "PRIVATE_RESULT",
      } });
    });
    await page.goto("/");
    await expect(page.locator("#login-form")).toBeVisible();
    const panel = page.locator(".access-entry-story .access-entry-guide + .confirmation-resend");
    await expect(page.locator(".confirmation-resend")).toHaveCount(1);
    await expect(panel).toContainText("이메일 인증하셨나요?");
    await expect(panel).toContainText("계정 만들 때 입력한 메일을 확인해 보세요.");
    await expect(panel.locator("#confirmation-help")).toBeVisible();
    await expect(panel.locator("input")).toHaveCount(0);
    const button = panel.getByRole("button", { name: "인증 메일 다시받기", exact: true });
    await expect(button).toHaveId("resend-confirmation");
    await expect(button).toHaveAttribute("aria-describedby", /\bconfirmation-help\b/);
    const email = page.locator("#login-form [name=email]");
    const feedback = panel.locator("#confirmation-result");
    await expect(button).toBeEnabled();
    expect(await button.evaluate(e => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await expect(email).toHaveValue("");
    await button.press("Enter");
    await expect(feedback).toHaveText("로그인할 때 쓰는 이메일 칸에 가입한 이메일 주소를 입력해 주세요.");
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-describedby", "confirmation-result");
    expect(count).toBe(0);
    await email.fill("missing-at");
    await expect(feedback).toBeEmpty();
    await button.click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    expect(count).toBe(0);
    await email.fill(inbox);
    await expect(email).not.toHaveAttribute("aria-invalid", "true");
    for (let i = 0; i < 4; i++) {
      if (i > 0) {
        await page.clock.fastForward(61_000);
        await expect(button).toBeEnabled();
      }
      if (i === 0) {
        await button.evaluate(b => { (b as HTMLButtonElement).click(); (b as HTMLButtonElement).click(); });
      } else await button.click();
      await expect(feedback).toContainText("스팸함");
      await expect(feedback).toBeFocused();
      await expect(button).toBeDisabled();
      await expect(page.locator("#confirmation-wait")).toContainText("초 후");
      results.push(await feedback.innerText());
      expect(count).toBe(i + 1);
      if (i === 0) {
        await page.reload();
        await expect(button).toBeDisabled();
        await expect(email).toHaveValue("");
        expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(inbox);
        await email.fill(inbox);
      }
    }
    expect(new Set(results).size).toBe(1);
    await expect(page.locator("body")).not.toContainText("PRIVATE_RESULT");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(api.authCalls).toEqual([]);
    expect(api.signups).toEqual([]);
    expect(api.calls).toEqual([]);
    expect(api.unexpected).toEqual([]);
  });

  test(`used and expired links offer safe login and a manual resend at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const api = await mockVerifiedAccessQueue(page);
    let messages = 0;
    await page.route(auth + "/resend**", async route => {
      const request = route.request();
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toMatchObject({ type: "signup", email: inbox, code_challenge_method: "s256" });
      expect(request.postDataJSON()).not.toHaveProperty("password");
      messages++;
      await route.fulfill({ json: {} });
    });
    await page.goto("/?view=account&error=access_denied&error_code=otp_expired&error_description=private-detail&token_hash=private-first&token_hash=private-second#error=access_denied&error_code=otp_expired&sb=private-session&token_hash=private-third&section=help");
    const recovery = page.locator("#confirmation-recovery");
    await expect(recovery).toBeVisible();
    await expect(recovery.getByRole("heading", { level: 1 })).toContainText(/인증 링크.*사용할 수 없/);
    await expect(recovery).toContainText(/새로 만들 필요.*없/);
    await expect(recovery).toContainText(/이미 완료됐을 수/);
    await expect(recovery).toContainText(/가장 최근 메일/);
    await expect(recovery).toContainText("계정인증");
    const causes = recovery.locator("#recovery-causes li");
    await expect(causes).toHaveCount(3);
    for (const reason of [/만료/, /이미 사용|재발송 전/, /다른 (기기|브라우저)/]) {
      await expect(causes.filter({ hasText: reason })).toBeVisible();
    }
    await expect(recovery.getByRole("link", { name: /교육원 문의/ })).toHaveAttribute("href", "tel:0613728396");
    for (const cause of await causes.all()) {
      await cause.locator("summary").press("Enter");
      await expect(cause.locator("details p")).toBeVisible();
      await expect(recovery.locator("details[open]")).toHaveCount(1);
    }
    await expect(page.locator("#auth-guidance-dialog, #login-form, #signup-form, #project-select, #recovery-current, .admin-shell")).toHaveCount(0);
    await expect(page.locator(hidden)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(new URL(page.url()).search).toBe("?view=account");
    expect(new URL(page.url()).hash).toBe("#section=help");
    const secrets = /private-(detail|session|first|second|third)|access_denied|otp_expired/;
    expect(await page.locator("body").innerHTML()).not.toMatch(secrets);
    expect(await page.evaluate(() => JSON.stringify([history.state, localStorage, sessionStorage]))).not.toMatch(secrets);
    expect(messages).toBe(0);
    await recovery.locator("#recovery-login").press("Enter");
    await expect(page.locator("#login-form [name=email]")).toBeFocused();
    await expect(recovery).toHaveCount(0);
    await expect(page.locator(hidden)).toHaveCount(0);
    // Model opening a second email link. Changing only the fragment of the
    // already loaded account page would not run the SDK callback again.
    await page.goto("about:blank");
    await page.goto("/?view=account#error_code=otp_expired");
    await expect(recovery).toBeVisible();
    await expect(recovery.locator("#recovery-resend")).toHaveAccessibleName("인증 메일 다시받기");
    await recovery.locator("#recovery-resend").click();
    const email = page.locator("#login-form [name=email]");
    await expect(email).toBeFocused();
    await expect(recovery).toHaveCount(0);
    const resend = page.locator("#resend-confirmation");
    await expect(resend).toBeEnabled();
    await expect(page.locator("#auth-password")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "계정 만들기" })).toHaveAttribute("href", "?view=signup");
    expect(messages).toBe(0);
    await email.fill(inbox);
    expect(messages).toBe(0);
    await resend.click();
    await expect(page.locator("#confirmation-result")).toContainText("스팸함");
    await expect(resend).toBeDisabled();
    expect(messages).toBe(1);
    expect(api.authCalls).toEqual([]);
    expect(api.calls).toEqual([]);
    expect(api.unexpected).toEqual([]);
  });

  test(`password recovery, invites and email changes do not offer signup-link recovery at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const api = await mockVerifiedAccessQueue(page);
    for (const type of ["recovery", "invite", "email_change"]) {
      await page.goto("/?view=account&type=" + type + "&error_code=otp_expired");
      await expect(page.locator("#notice")).toContainText("해당 절차");
      await expect(page.locator("#auth-guidance-dialog, #confirmation-recovery, #recovery-resend")).toHaveCount(0);
      expect(page.url()).not.toContain("otp_expired");
      await expect(page.locator(hidden)).toHaveCount(0);
    }
    expect(api.authCalls).toEqual([]);
    expect(api.calls).toEqual([]);
    expect(api.unexpected).toEqual([]);
  });

  test(`logout hides account immediately and retains only retry on failure and reload at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const api = await mockVerifiedAccessQueue(page);
    api.seedVerified("staff");
    let release!: () => void;
    const pause = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    await page.route(auth + "/logout**", async route => {
      expect(new URL(route.request().url()).searchParams.get("scope")).toBe("local");
      requests++;
      if (requests === 1) {
        await pause;
        return route.fulfill({ status: 409, json: { error_code: "unexpected_failure", message: "PRIVATE_LOGOUT" } });
      }
      return route.fallback();
    });
    await page.goto("/?view=account");
    await page.locator("#login-form [name=email]").fill(inbox);
    await page.locator("#auth-password").fill("synthetic-only-password");
    await page.locator("#login-form button[type=submit]").click();
    await expect(page.locator("#request-access")).toBeVisible();
    await expect(page.locator("#ac-tab-link")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("[data-ae-request]")).toBeVisible();
    await page.locator("#ac-tab-profile").click();
    await expect(page.locator("#account-password-workspace")).toBeVisible();
    const before = api.entryResponses.length;
    try {
      await page.locator("#portal-logout").click();
      await expect.poll(() => requests).toBe(1);
      await expectShield(page);
      await expect(page.locator("#portal-logout")).toBeDisabled();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expectShield(page);
    } finally { release(); }
    await expect(page.locator("#notice")).toContainText("로그아웃 요청에 실패");
    await expectShield(page);
    await expect(page.locator("body")).not.toContainText("PRIVATE_LOGOUT");
    await page.reload();
    await expectShield(page);
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await expect(page.locator("#login-form [name=email]")).toHaveValue("");
    await expect(page.locator("#auth-password")).toHaveValue("");
    await expect(page.locator(hidden)).toHaveCount(0);
    expect(api.entryResponses).toHaveLength(before);
    await page.reload();
    await expect(page.locator("#login-form")).toBeVisible();
    await loginAccessActor(page, "operator");
    await expect(page.locator(".signup-own-profile")).toHaveCount(0);
    await expect(page.locator("#account-entry-workspace")).not.toContainText(verifiedSignupProfile.name);
    expect(api.unexpected).toEqual([]);
    expect(api.signupCommands).toEqual([]);
  });
}

test("signing out from approval guidance during a background status read never suggests an unsaved edit", async ({ page }) => {
  const api = await mockVerifiedAccessQueue(page);
  api.seedVerified("staff");
  await page.goto("/?view=account");
  await page.locator("#login-form [name=email]").fill(inbox);
  await page.locator("#auth-password").fill("synthetic-only-password");
  await page.locator("#login-form button[type=submit]").click();
  await expect(page.locator("#request-access")).toBeVisible();
  await expect(page.locator("#pending-observer-page")).toBeVisible();

  const dialogs: string[] = [];
  page.on("dialog", async dialog => {
    dialogs.push(dialog.message());
    await dialog.accept();
  });
  let release!: () => void;
  const pause = new Promise<void>(resolve => { release = resolve; });
  let entryWaiting = false;
  await page.route("**/rest/v1/rpc/portal_account_entry", async route => {
    entryWaiting = true;
    await pause;
    await route.fallback();
  });
  const reads = api.entryResponses.length;
  try {
    await expect.poll(async () => {
      if (!entryWaiting) await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      return entryWaiting;
    }).toBe(true);
    await page.locator("#portal-logout").click();
    await expect(page.locator("#login-form")).toBeVisible();
  } finally { release(); }
  await expect.poll(() => api.entryResponses.length).toBeGreaterThan(reads);
  await expect(page.locator(hidden)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(verifiedSignupProfile.name);
  expect(api.signupCommands).toEqual([]);
  expect(dialogs).toEqual([]);
});
