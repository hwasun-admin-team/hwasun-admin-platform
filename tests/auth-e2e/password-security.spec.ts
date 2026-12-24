import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";

// Synthetic, unsigned fixtures. Every HTTPS request is intercepted; no live Auth
// service, user account, password, or email/SMS delivery is used by these tests.
const authOrigin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const actorIds = {
  a: "71000000-0000-4000-8000-000000000001",
  b: "71000000-0000-4000-8000-000000000002",
};
type Actor = keyof typeof actorIds;
type Outcome = { code?: string; status?: number; network?: boolean; message?: string };
type Change = { actorId: string; body: Record<string, unknown> };
const firstPassword = "six!6?";
const secondPassword = "other!8?";

function syntheticUser(actor: Actor) {
  return {
    id: actorIds[actor], aud: "authenticated", role: "authenticated",
    email: `password-${actor}@example.invalid`, app_metadata: {}, user_metadata: {},
    created_at: "2026-01-01T00:00:00Z", email_confirmed_at: "2026-01-01T00:00:00Z",
  };
}
function syntheticSession(actor: Actor) {
  const payload = { sub: actorIds[actor], exp: Math.floor(Date.now() / 1000) + 3600 };
  return {
    access_token: `${btoa("{}")}.${btoa(JSON.stringify(payload))}.synthetic`,
    refresh_token: `synthetic-password-${actor}`, token_type: "bearer", expires_in: 3600,
    user: syntheticUser(actor),
  };
}
function actorFrom(route: Route): Actor | null {
  const header = route.request().headers().authorization?.replace(/^Bearer /i, "");
  if (!header) return null;
  try {
    const id = JSON.parse(Buffer.from(header.split(".")[1], "base64url").toString()).sub;
    return id === actorIds.a ? "a" : id === actorIds.b ? "b" : null;
  } catch { return null; }
}

async function mockPasswordAuth(context: BrowserContext) {
  const changes: Change[] = [], signups: Record<string, unknown>[] = [], unexpected: string[] = [];
  const outcomes: Outcome[] = [];
  let codeRequests = 0, holdProof = false, holdWrite = false;
  let proofStarted = () => {}, writeStarted = () => {}, releaseProof = () => {}, releaseWrite = () => {};
  await context.route("https://**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const ok = (value: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
    if (url.origin !== authOrigin) { unexpected.push(url.origin); await route.abort(); return; }
    const actor = actorFrom(route);
    if (url.pathname === "/auth/v1/token") {
      const body = request.postDataJSON();
      const selected: Actor = body.email === "password-b@example.invalid" ? "b" : body.refresh_token === "synthetic-password-b" ? "b" : "a";
      return ok(syntheticSession(selected));
    }
    if (url.pathname === "/auth/v1/signup") {
      signups.push(request.postDataJSON());
      return ok({ ...syntheticUser("a"), email: "password-new@example.invalid", identities: [] });
    }
    if (url.pathname === "/auth/v1/user" && request.method() === "GET") {
      if (holdProof) {
        holdProof = false; proofStarted();
        await new Promise<void>(resolve => { releaseProof = resolve; });
      }
      if (!actor) return ok({ error_code: "bad_jwt", message: "Synthetic missing session" }, 401);
      return ok(syntheticUser(actor));
    }
    if (url.pathname === "/auth/v1/user" && request.method() === "PUT") {
      const body = request.postDataJSON() as Record<string, unknown>;
      changes.push({ actorId: actor ? actorIds[actor] : "", body });
      const outcome = outcomes.shift() ?? {};
      if (holdWrite) {
        holdWrite = false; writeStarted();
        await new Promise<void>(resolve => { releaseWrite = resolve; });
      }
      if (outcome.network) { await route.abort("failed"); return; }
      if (outcome.code || outcome.status && outcome.status >= 400) {
        return ok({ code: outcome.code ?? "synthetic_failure", message: outcome.message ?? "untrusted-synthetic-server-detail" }, outcome.status ?? 400);
      }
      if (!actor) return ok({ error_code: "bad_jwt" }, 401);
      try { return await ok(syntheticUser(actor)); } catch { /* A deliberately aborted stale request need not be fulfilled. */ }
      return;
    }
    if (url.pathname === "/auth/v1/reauthenticate") {
      expect(request.method()).toBe("GET"); codeRequests++;
      return ok({});
    }
    if (url.pathname === "/auth/v1/logout") return route.fulfill({ status: 204 });
    if (url.pathname === "/rest/v1/rpc/portal_account_entry") {
      return ok({ contractVersion: "account-access-1", actorId: actor ? actorIds[actor] : actorIds.a, institutions: [], projects: [], requests: [] });
    }
    if (url.pathname === "/rest/v1/portal_memberships") return ok([]);
    unexpected.push(`${request.method()} ${url.pathname}`); await route.abort("failed");
  });
  return {
    changes, signups, unexpected, queue: (...values: Outcome[]) => outcomes.push(...values),
    get codeRequests() { return codeRequests; },
    holdNextProof() { holdProof = true; return new Promise<void>(resolve => { proofStarted = resolve; }); },
    holdNextWrite() { holdWrite = true; return new Promise<void>(resolve => { writeStarted = resolve; }); },
    releaseProof: () => releaseProof(), releaseWrite: () => releaseWrite(),
  };
}

async function loginPending(page: Page, actor: Actor = "a") {
  await page.goto("/?view=account", { waitUntil: "networkidle" });
  await page.locator("#login-form [name=email]").fill(`password-${actor}@example.invalid`);
  expect(await page.locator("#auth-password").getAttribute("minlength")).toBeNull();
  await page.locator("#auth-password").fill("old!");
  await page.locator("#login-form button[type=submit]").click();
  await expect(page.locator("#pending-observer-page")).toBeVisible();
  await expect(page.locator("[data-ac-email]")).toHaveText(syntheticUser(actor).email);
  await expect(page.locator("#portal-logout")).toBeEnabled();
  await expect(page.locator("#project-select, .admin-shell")).toHaveCount(0);
}
async function openChange(page: Page) {
  await page.locator("#ac-tab-profile").click();
  const host = page.locator("#account-password-workspace");
  await expect(host).toBeVisible();
  const summary = host.locator("summary");
  if (await summary.count() && await host.locator("details").getAttribute("open") === null) await summary.click();
  await expect(page.locator("#ap-password-form")).toBeVisible();
}
async function fillNew(page: Page, password = firstPassword, confirmation = password) {
  await page.locator("#ap-new-password").fill(password);
  await page.locator("#ap-confirm-password").fill(confirmation);
}
async function allSecretsEmpty(page: Page) {
  for (const id of ["ap-new-password", "ap-confirm-password", "ap-current-password", "ap-nonce"]) {
    const field = page.locator(`#${id}`); if (await field.count()) await expect(field).toHaveValue("");
  }
}

test("signup accepts exactly six characters while shorter or mismatching inputs never call Auth", async ({ page, context }) => {
  const api = await mockPasswordAuth(context);
  await page.goto("/?view=signup", { waitUntil: "networkidle" });
  await expect(page.locator("#signup-form")).toBeVisible();
  await expect(page.locator("#auth-password")).toHaveAttribute("minlength", "6");
  await expect(page.locator("#signup-password-help")).toContainText("6자");
  await page.locator("#signup-form [name=signupName]").fill("합성 가입자");
  await page.locator("#signup-form [name=signupPhone]").fill("010-0000-0000");
  await page.locator("#signup-form [name=signupKind][value=instructor]").check();
  await page.locator("#signup-form [name=email]").fill("password-new@example.invalid");
  for (const [password, confirm] of [["short", "short"], [firstPassword, secondPassword]]) {
    await page.locator("#auth-password").fill(password);
    await page.locator("#signup-form [name=confirm]").fill(confirm);
    await page.locator("#signup-form").dispatchEvent("submit");
    await expect(page.locator("#signup-validation-dialog")).toBeVisible();
    await expect(page.locator("#signup-validation-message")).toContainText(password.length < 6 ? "6자" : "일치하지 않습니다");
    expect(api.signups).toHaveLength(0);
    await page.locator("#signup-validation-close").click();
    await expect(page.locator("#signup-validation-dialog")).toHaveCount(0);
    await expect(page.locator(password.length < 6 ? "#auth-password" : "#signup-form [name=confirm]")).toBeFocused();
  }
  await page.locator("#auth-password").fill(firstPassword);
  await page.locator("#signup-form [name=confirm]").fill(firstPassword);
  await expect(page.locator("#auth-password")).toHaveValue(firstPassword);
  await expect(page.locator("#signup-form [name=confirm]")).toHaveValue(firstPassword);
  await page.locator("#signup-form button[type=submit]").click();
  await expect.poll(() => api.signups.length).toBe(1);
  expect(api.signups[0].password).toBe(firstPassword);
  expect(api.unexpected).toEqual([]);
});

test("a signed-out visitor has no password change form", async ({ page, context }) => {
  const api = await mockPasswordAuth(context);
  await page.goto("/?view=account", { waitUntil: "networkidle" });
  await expect(page.locator("#login-form")).toBeVisible();
  await expect(page.locator("#account-password-workspace")).toHaveCount(0);
  expect(api.changes).toHaveLength(0); expect(api.codeRequests).toBe(0);
});

test("an authenticated pending account changes its own password and clears every secret without storing it", async ({ page, context }) => {
  const api = await mockPasswordAuth(context);
  await loginPending(page); await openChange(page);
  await expect(page.locator("#ap-new-password")).toHaveAttribute("type", "password");
  await expect(page.locator("#ap-new-password")).toHaveAttribute("autocomplete", "new-password");
  await expect(page.locator("#ap-confirm-password")).toHaveAttribute("autocomplete", "new-password");
  await expect(page.locator("#ap-new-password")).toHaveAttribute("minlength", "6");
  await expect(page.locator("#ap-confirm-password")).toHaveAttribute("minlength", "6");
  await expect(page.locator("#ap-password-help")).toContainText("6자");
  await fillNew(page, "short"); await page.locator("#ap-password-form").dispatchEvent("submit");
  await expect(page.locator("#ap-password-notice")).toContainText("6자"); expect(api.changes).toHaveLength(0);
  await fillNew(page, firstPassword, secondPassword); await page.locator("#ap-password-form").dispatchEvent("submit");
  await expect(page.locator("#ap-password-notice")).toContainText("확인"); expect(api.changes).toHaveLength(0);
  await fillNew(page); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-password-notice")).toContainText("변경했습니다");
  expect(api.changes).toEqual([{ actorId: actorIds.a, body: { password: firstPassword } }]);
  await allSecretsEmpty(page);
  const saved = await page.evaluate(() => JSON.stringify({ local: Object.entries(localStorage), session: Object.entries(sessionStorage) }));
  expect(saved).not.toContain(firstPassword); expect(saved).not.toContain(secondPassword);
  expect(api.codeRequests).toBe(0); expect(api.unexpected).toEqual([]);
});

test("current-password policy is disclosed only when requested and permits a shorter existing password", async ({ page, context }) => {
  const api = await mockPasswordAuth(context); api.queue({ code: "current_password_required" }, { code: "current_password_invalid" }, {});
  await loginPending(page); await openChange(page); await fillNew(page); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-current-password")).toBeVisible(); await allSecretsEmpty(page);
  await expect(page.locator("#ap-current-password")).toBeFocused();
  await expect(page.locator("#ap-current-password")).toHaveAttribute("autocomplete", "current-password");
  expect(await page.locator("#ap-current-password").getAttribute("minlength")).toBeNull();
  await fillNew(page); await page.locator("#ap-current-password").fill("wrong!"); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-password-notice")).toContainText("현재 비밀번호"); await allSecretsEmpty(page);
  await fillNew(page); await page.locator("#ap-current-password").fill("old!"); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-password-notice")).toContainText("변경했습니다");
  expect(api.changes.at(-1)?.body).toEqual({ password: firstPassword, current_password: "old!" });
  expect(api.codeRequests).toBe(0); expect(api.unexpected).toEqual([]);
});

test("reauthentication sends a code only after the explicit button and submits the nonce with fresh password inputs", async ({ page, context }) => {
  const api = await mockPasswordAuth(context); api.queue({ code: "reauthentication_needed" }, { code: "reauthentication_not_valid" }, {});
  await loginPending(page); await openChange(page); await fillNew(page); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-nonce")).toBeVisible(); expect(api.codeRequests).toBe(0); await allSecretsEmpty(page);
  await expect(page.locator("#ap-nonce")).toBeFocused();
  await page.locator("#ap-send-code").click(); await expect.poll(() => api.codeRequests).toBe(1);
  await expect(page.locator("#ap-nonce")).toBeFocused();
  await fillNew(page); await page.locator("#ap-nonce").fill("111111"); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-password-notice")).toContainText("인증 코드"); expect(api.codeRequests).toBe(1); await allSecretsEmpty(page);
  await page.locator("#ap-send-code").click(); await expect.poll(() => api.codeRequests).toBe(2);
  await fillNew(page); await page.locator("#ap-nonce").fill("222222"); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-password-notice")).toContainText("변경했습니다");
  expect(api.changes.at(-1)?.body).toEqual({ password: firstPassword, nonce: "222222" });
  await allSecretsEmpty(page); expect(api.unexpected).toEqual([]);
});

for (const outcome of [
  { code: "weak_password", text: "허용하지" },
  { code: "same_password", text: "다른 새 비밀번호" },
  { code: "over_request_rate_limit", status: 429, text: "요청이 많" },
]) test(`known ${outcome.code} errors are safe and never reflect server secret text`, async ({ page, context }) => {
  const api = await mockPasswordAuth(context); api.queue({ ...outcome, message: `${firstPassword}: synthetic-reflected-secret` });
  await loginPending(page); await openChange(page); await fillNew(page); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-password-notice")).toContainText(outcome.text);
  await expect(page.locator("body")).not.toContainText("synthetic-reflected-secret");
  await allSecretsEmpty(page); expect(api.changes).toHaveLength(1); expect(api.codeRequests).toBe(0);
});

test("an uncertain password write is not retried or described as success", async ({ page, context }) => {
  const api = await mockPasswordAuth(context); api.queue({ network: true });
  await loginPending(page); await openChange(page); await fillNew(page); await page.locator("#ap-change-submit").click();
  await expect(page.locator("#ap-password-notice")).toContainText("결과를 확인하지 못");
  await expect(page.locator("#ap-password-notice")).not.toContainText("변경했습니다");
  await allSecretsEmpty(page); expect(api.changes).toHaveLength(1); expect(api.codeRequests).toBe(0);
});

test("changing accounts before verification finishes prevents the password write", async ({ page, context }) => {
  const api = await mockPasswordAuth(context);
  await loginPending(page); await openChange(page); await fillNew(page);
  const proof = api.holdNextProof(); await page.locator("#ap-change-submit").click(); await proof;
  const other = await context.newPage(); await other.goto("/?view=account", { waitUntil: "networkidle" });
  await other.locator("#portal-logout").click(); await expect(other.locator("#login-form")).toBeVisible();
  await expect(page.locator("#login-form")).toBeVisible();
  await other.locator("#login-form [name=email]").fill("password-b@example.invalid"); await other.locator("#auth-password").fill("synthetic-existing-input"); await other.locator("#login-form button[type=submit]").click();
  await expect(page.locator("[data-ac-email]")).toHaveText(syntheticUser("b").email);
  api.releaseProof(); await expect(page.locator("#portal-logout")).toBeEnabled();
  await allSecretsEmpty(page); expect(api.changes).toHaveLength(0);
  await expect(page.locator("#ap-password-notice")).not.toContainText("변경했습니다");
  await other.close();
});

test("an in-flight request stays bound to account A and never reports its result to account B", async ({ page, context }) => {
  const api = await mockPasswordAuth(context);
  await loginPending(page); await openChange(page); await fillNew(page);
  const started = api.holdNextWrite(); await page.locator("#ap-change-submit").click(); await started;
  expect(api.changes[0].actorId).toBe(actorIds.a);
  const other = await context.newPage(); await other.goto("/?view=account", { waitUntil: "networkidle" });
  await other.locator("#portal-logout").click(); await expect(other.locator("#login-form")).toBeVisible();
  await expect(page.locator("#login-form")).toBeVisible();
  await other.locator("#login-form [name=email]").fill("password-b@example.invalid"); await other.locator("#auth-password").fill("synthetic-existing-input"); await other.locator("#login-form button[type=submit]").click();
  await expect(page.locator("[data-ac-email]")).toHaveText(syntheticUser("b").email); api.releaseWrite();
  await allSecretsEmpty(page); expect(api.changes).toHaveLength(1); expect(api.changes[0].actorId).toBe(actorIds.a);
  await expect(page.locator("#ap-password-notice")).not.toContainText("변경했습니다");
  await other.close();
});

test("mobile password settings fit the viewport and hide secret input when the page becomes hidden", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockPasswordAuth(context); await loginPending(page); await openChange(page); await fillNew(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await allSecretsEmpty(page);
});
