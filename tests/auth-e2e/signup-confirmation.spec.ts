import { expect, test, type Page } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { mockVerifiedAccessQueue, verifiedSignupProfile } from "../verified-access-queue-route-fixture";

const auth = "https://gbqmrsyjxdoyusfcjlna.supabase.co/auth/v1";
const hidden = "#account-connection-number,#account-entry-workspace,#account-password-workspace,.signup-own-profile,#pending-observer-page,#operations-inventory,#people-workspace,#common-staff-duty-workspace";
const inbox = "applicant@example.invalid";

async function expectShield(page: Page) {
  await expect(page.locator(".logout-screen")).toBeVisible();
  await expect(page.locator(hidden)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(verifiedSignupProfile.name);
  await expect(page.locator("body")).not.toContainText(inbox);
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
    await expect(page.locator("#workspace-route")).toBeVisible();
    await expect(page.locator(".access-entry-introduction")).toBeVisible();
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
      await expect(page.locator("#workspace-route")).toBeVisible();
    }
    await expect(page.locator("#signup-form")).toHaveCount(1);
    await expect(page.locator(".access-entry-guide li")).toHaveCount(3);
    await expect(page.locator('#signup-form a[href="/privacy.html"]')).toBeVisible();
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
    await page.locator('.account-nav [data-go="내 계정"]').click();
    const button = page.getByRole("button", { name: "확인 메일 다시 받기", exact: true });
    const email = page.locator("#login-form [name=email]");
    const feedback = page.locator("#confirmation-result");
    await expect(button).toBeEnabled();
    expect(await button.evaluate(e => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await email.fill("missing-at");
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

  test(`used and expired links explain login without leaking values or claiming approval at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const api = await mockVerifiedAccessQueue(page);
    await page.goto("/?view=account&error=access_denied&error_code=otp_expired&error_description=private#error=access_denied&error_code=otp_expired&sb=private&section=help");
    const dialog = page.locator("#auth-guidance-dialog");
    await expect(dialog).toHaveAttribute("data-stage", "expired-link");
    await expect(dialog).toContainText("이미 사용");
    await expect(dialog).toContainText("만료");
    await expect(dialog).toContainText("확인 메일 다시 받기");
    expect(new URL(page.url()).search).toBe("?view=account");
    expect(new URL(page.url()).hash).toBe("#section=help");
    await expect(page.locator("body")).not.toContainText("private");
    await page.keyboard.press("Escape");
    await expect(page.locator("#login-form [name=email]")).toBeFocused();
    await expect(page.locator(hidden)).toHaveCount(0);
    // Model opening a second email link. Changing only the fragment of the
    // already loaded account page would not run the SDK callback again.
    await page.goto("about:blank");
    await page.goto("/?view=account#error_code=otp_expired");
    await page.getByRole("button", { name: "재발송 방법 보기" }).click();
    await expect(page.locator("#confirmation-help")).toBeFocused();
    await expect(page.locator("#resend-confirmation")).toBeEnabled();
    for (const type of ["recovery", "invite"]) {
      await page.goto("/?view=account&type=" + type + "&error_code=otp_expired");
      await expect(page.locator("#notice")).toContainText("해당 절차");
      await expect(dialog).toHaveCount(0);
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
    await page.locator('#auth-guidance-dialog[data-stage="approval-pending"] #auth-guidance-close').click();
    await page.locator('.account-nav [data-go="내 계정"]').click();
    await expect(page.locator("[data-ae-request]")).toBeVisible();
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
  await page.locator('#auth-guidance-dialog[data-stage="approval-pending"] #auth-guidance-close').click();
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
