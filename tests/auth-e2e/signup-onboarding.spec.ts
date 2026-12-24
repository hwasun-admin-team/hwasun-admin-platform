import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { rememberedEmailKey } from "../../src/login-preferences";

// Only synthetic applicants and unsigned tokens are used. All HTTPS traffic is
// fulfilled locally or aborted, including unknown Auth and business-data paths.
const authOrigin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const actorId = "72000000-0000-4000-8000-000000000001";
const signupPassword = "eight!8?";
const profile = { schemaVersion: 1, name: "합성 가입자", phone: "01000000000", kind: "instructor" };
type SignupKind = "instructor" | "staff" | "volunteer";

function syntheticUser(metadata: Record<string, unknown> = {}) {
  return { id: actorId, aud: "authenticated", role: "authenticated", email: "onboarding@example.invalid", app_metadata: {}, user_metadata: metadata, created_at: "2026-01-01T00:00:00Z", email_confirmed_at: "2026-01-01T00:00:00Z" };
}
function syntheticSession(metadata: Record<string, unknown> = {}) {
  return {
    access_token: `${btoa("{}")}.${btoa(JSON.stringify({ sub: actorId, exp: Math.floor(Date.now() / 1000) + 3600 }))}.synthetic`,
    refresh_token: "synthetic-onboarding-refresh", token_type: "bearer", expires_in: 3600, user: syntheticUser(metadata),
  };
}
async function mockOnboarding(context: BrowserContext, options: { autoConfirm?: boolean; metadata?: Record<string, unknown>; signupError?: { code: string; status: number } } = {}) {
  const signups: Record<string, unknown>[] = [], blocked: string[] = [], reads: string[] = [];
  let metadata = options.metadata ?? {}, holdMembership = false, holdProof = false;
  let membershipStarted = () => {}, releaseMembership = () => {}, proofStarted = () => {}, releaseProof = () => {};
  context.on("close", () => { releaseMembership(); releaseProof(); });
  await context.route("https://**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const ok = (body: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (url.origin !== authOrigin) { blocked.push(url.origin); return route.abort(); }
    if (url.pathname === "/auth/v1/signup" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>; signups.push(body);
      metadata = body.data as Record<string, unknown> ?? {};
      if (options.signupError) return route.fulfill({ status: options.signupError.status, contentType: "application/json", body: JSON.stringify({ error_code: options.signupError.code, message: "synthetic-private-error-detail" }) });
      return ok(options.autoConfirm ? syntheticSession(metadata) : { ...syntheticUser(metadata), identities: [] });
    }
    if (url.pathname === "/auth/v1/token" && request.method() === "POST") return ok(syntheticSession(metadata));
    if (url.pathname === "/auth/v1/user" && request.method() === "GET") {
      if (holdProof) { holdProof = false; proofStarted(); await new Promise<void>(resolve => { releaseProof = resolve; }); }
      return ok(syntheticUser(metadata));
    }
    if (url.pathname === "/auth/v1/logout") return route.fulfill({ status: 204 });
    if (url.pathname === "/rest/v1/portal_memberships") {
      reads.push(url.pathname);
      if (holdMembership) {
        holdMembership = false; membershipStarted();
        await new Promise<void>(resolve => { releaseMembership = resolve; });
      }
      return ok([]);
    }
    if (url.pathname === "/rest/v1/rpc/portal_access_request_registered") return ok(false);
    if (url.pathname === "/rest/v1/rpc/portal_account_entry") {
      reads.push(url.pathname);
      return ok({ contractVersion: "account-access-1", actorId, institutions: [], projects: [], requests: [] });
    }
    blocked.push(`${request.method()} ${url.pathname}`); return route.abort();
  });
  return { signups, blocked, reads,
    holdNextMembership() { holdMembership = true; return new Promise<void>(resolve => { membershipStarted = resolve; }); },
    releaseMembership: () => releaseMembership(),
    holdNextProof() { holdProof = true; return new Promise<void>(resolve => { proofStarted = resolve; }); },
    releaseProof: () => releaseProof(),
  };
}
async function fillSignup(page: Page, kind: SignupKind | null = "instructor") {
  await page.locator("#signup-form [name=signupName]").fill(profile.name);
  await page.locator("#signup-form [name=signupPhone]").fill("010-0000-0000");
  if (kind) await page.locator(`#signup-form [name=signupKind][value=${kind}]`).check();
  await page.locator("#signup-form [name=email]").fill("onboarding@example.invalid");
  await page.locator("#auth-password").fill(signupPassword);
  await page.locator("#signup-form [name=confirm]").fill(signupPassword);
}
async function submitSignup(page: Page) {
  await page.locator("#signup-form button[type=submit]").click();
}
async function loginPending(page: Page) {
  await page.goto("/?view=account", { waitUntil: "networkidle" });
  await page.locator("#login-form [name=email]").fill("onboarding@example.invalid");
  await page.locator("#auth-password").fill("synthetic-existing-input");
  await page.locator("#login-form button[type=submit]").click();
  await expect(page.locator("#pending-observer-page")).toBeVisible();
}

test("a saved login email stays out of signup opened from the login screen or a direct link", async ({ page, context }) => {
  const api = await mockOnboarding(context);
  const savedEmail = "saved-login@example.invalid";
  await page.goto("/?view=account");
  await page.evaluate(({ key, email }) => localStorage.setItem(key, email), { key: rememberedEmailKey, email: savedEmail });
  await page.reload();
  await expect(page.locator("#login-form [name=email]")).toHaveValue(savedEmail);
  await expect(page.locator("#remember-email")).toBeChecked();
  await page.locator("#show-signup").click();
  const form = page.locator("#signup-form");
  await expect(form.locator("[name=email]")).toHaveValue("");
  await expect(form.locator(".signup-institution")).toHaveCount(0);
  await form.locator("[name=email]").fill("applicant@example.invalid");
  await page.goto("/?view=signup");
  await expect(form.locator("[name=email]")).toHaveValue("");
  await expect(form.locator(".signup-institution")).toHaveCount(0);
  await page.locator("#show-login").click();
  await expect(page.locator("#login-form [name=email]")).toHaveValue(savedEmail);
  expect(await page.evaluate(key => localStorage.getItem(key), rememberedEmailKey)).toBe(savedEmail);
  expect(api.signups).toHaveLength(0);
  expect(api.reads).toEqual([]);
  expect(api.blocked).toEqual([]);
});

for (const invalid of [
  { title: "missing name", field: "signupName", value: "   ", text: "이름" },
  { title: "missing phone", field: "signupPhone", value: "", text: "전화" },
  { title: "invalid full phone", field: "signupPhone", value: "010-ABC", text: "전화" },
  { title: "missing category", field: "signupKind", value: null, text: "선택" },
  { title: "invalid email", field: "email", value: "invalid-email", text: "이메일" },
  { title: "short password", field: "password", value: "short", text: "6자" },
]) test(`signup ${invalid.title} opens a focused error dialog without sending a request`, async ({ page, context }) => {
  const api = await mockOnboarding(context);
  await page.goto("/?view=signup", { waitUntil: "networkidle" });
  await expect(page.locator("#signup-form")).toHaveAttribute("novalidate", "");
  await fillSignup(page, invalid.field === "signupKind" ? null : "instructor");
  if (invalid.value !== null) await page.locator(`#signup-form [name=${invalid.field}]`).fill(invalid.value);
  await submitSignup(page);
  const dialog = page.locator("#signup-validation-dialog");
  await expect(dialog).toHaveAttribute("role", "alertdialog"); await expect(dialog).toBeVisible();
  await expect(page.locator("#signup-validation-message")).toContainText(invalid.text);
  expect(api.signups).toHaveLength(0);
  await page.locator("#signup-validation-close").click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(`#signup-form [name=${invalid.field}]`).first()).toBeFocused();
  expect(api.blocked).toEqual([]);
});

for (const issue of [
  { title: "empty", value: "", message: "비밀번호 확인란에 같은 비밀번호를 입력해 주세요." },
  { title: "mismatching", value: "other!8?", message: "비밀번호가 일치하지 않습니다. 다시 입력해 주세요." },
]) test(`signup lets users correct the ${issue.title} confirmation without retyping the original password`, async ({ page, context }) => {
  const api = await mockOnboarding(context);
  await page.goto("/?view=signup");
  await fillSignup(page);
  const password = page.locator("#auth-password");
  const confirmation = page.locator("#signup-form [name=confirm]");
  const dialog = page.locator("#signup-validation-dialog");
  await confirmation.fill(issue.value);
  await submitSignup(page);
  await expect(dialog).toHaveAttribute("role", "alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#signup-validation-message")).toHaveText(issue.message);
  expect(api.signups).toHaveLength(0);
  if (issue.value) await page.keyboard.press("Escape");
  else await dialog.locator("#signup-validation-close").click();
  await expect(dialog).not.toBeVisible();
  await expect(confirmation).toBeFocused();
  await expect(confirmation).toHaveAttribute("aria-invalid", "true");
  await expect(confirmation).toHaveValue("");
  await expect(password).toHaveValue(signupPassword);
  await expect(password).not.toHaveAttribute("aria-invalid", "true");
  await confirmation.fill(signupPassword);
  await expect(confirmation).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#notice")).toHaveText("");
  expect(api.signups).toHaveLength(0);
  await submitSignup(page);
  await expect(page.locator('#auth-guidance-dialog[data-stage="signup-sent"]')).toBeVisible();
  expect(api.signups).toHaveLength(1);
  expect(api.signups[0].password).toBe(signupPassword);
  await page.locator("#auth-guidance-close").click();
  await expect(page.locator("#login-form [name=email]")).toBeFocused();
  expect(api.reads).toEqual([]);
  expect(api.blocked).toEqual([]);
});

for (const kind of ["instructor", "staff", "volunteer"] as const) {
  test(`signup ${kind} sends normalized application metadata without granting an account role`, async ({ page, context }) => {
    const api = await mockOnboarding(context);
    await page.goto("/?view=signup", { waitUntil: "networkidle" }); await fillSignup(page, kind);
    await submitSignup(page); await expect.poll(() => api.signups.length).toBe(1);
    expect(api.signups[0].data).toEqual({ onboarding_profile: { ...profile, kind, institutionCode: "hwasun" } });
    expect(api.signups[0]).not.toHaveProperty("app_metadata");
    await expect(page.locator("#login-form")).toBeVisible();
    await expect(page.locator("#notice")).toContainText("메일");
    await expect(page.locator("#pending-observer-page")).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.stringify({ local: Object.entries(localStorage), session: Object.entries(sessionStorage) }));
    expect(saved).not.toContain(profile.name); expect(saved).not.toContain(profile.phone); expect(saved).not.toContain(signupPassword);
    expect(api.blocked).toEqual([]); expect(api.reads).toEqual([]);
  });
}

test("an unapproved applicant sees the limited account page and self-declared roles never unlock business data", async ({ page, context }) => {
  const api = await mockOnboarding(context, { metadata: { onboarding_profile: { ...profile, kind: "staff" }, role: "director", hwasun_admin_roles: { synthetic: { role: "director" } } } });
  await loginPending(page);
  await expect(page.locator("#pending-observer-page")).toContainText("승인");
  await expect(page.locator(".admin-dashboard")).toHaveCount(0);
  for (const view of ["operations-inventory", "dashboard-director", "education-students", "people-staff"]) {
    await page.goto(`/?view=${view}`, { waitUntil: "networkidle" });
    await expect(page.locator("#pending-observer-page")).toBeVisible();
    await expect(page.locator(".admin-dashboard")).toHaveCount(0);
    await expect(page.locator("#auth-guidance-dialog")).toHaveAttribute("data-stage", "request-needed");
    await page.locator("#auth-guidance-close").click();
  }
  await expect(page).toHaveURL(/view=account/);
  await expect(page.locator("#account-connection-number")).toHaveCount(0);
  await page.locator("#ac-tab-profile").click();
  await expect(page.locator("#account-password-workspace")).toBeVisible();
  await expect(page.locator("#project-select")).toHaveCount(0);
  expect(api.signups).toHaveLength(0); expect(api.blocked).toEqual([]);
  expect(api.reads.every(path => path === "/rest/v1/portal_memberships" || path === "/rest/v1/rpc/portal_account_entry")).toBe(true);
});

test("an unexpected auto-confirm signup still enters the unapproved observer page", async ({ page, context }) => {
  const api = await mockOnboarding(context, { autoConfirm: true });
  await page.goto("/?view=signup", { waitUntil: "networkidle" }); await fillSignup(page, "staff"); await submitSignup(page);
  await expect(page.locator("#pending-observer-page")).toBeVisible();
  await expect(page.locator(".admin-dashboard")).toHaveCount(0);
  expect(api.signups).toHaveLength(1); expect(api.blocked).toEqual([]);
});

for (const [width, height] of [[320, 640], [360, 740], [390, 844], [1440, 900]]) {
  test(`multiple empty signup fields return to the first visible error in form order at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height });
    const api = await mockOnboarding(context);
    await page.goto("/");
    await page.locator("#show-signup").click();
    const form = page.locator("#signup-form");
    const dialog = page.locator("#signup-validation-dialog");
    for (const [field, hint, correction] of [
      ["signupName", "이름", profile.name],
      ["signupPhone", "전화", "010-0000-0000"],
      ["signupKind", "선택", "staff"],
      ["email", "이메일", "onboarding@example.invalid"],
      ["password", "6자", ""],
    ]) {
      await submitSignup(page);
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("#signup-validation-message")).toContainText(hint);
      if (field !== "password") await expect(dialog).not.toContainText("비밀번호");
      if (field === "signupPhone" || field === "email") await page.keyboard.press("Escape");
      else await dialog.locator("button").click();
      const input = form.locator(`[name="${field}"]`).first();
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute("aria-invalid", "true");
      // A focused control behind the sticky header is not usable.
      await expect.poll(() => input.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight &&
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
      })).toBe(true);
      if (field === "signupKind") await form.locator("[name=signupKind][value=staff]").check();
      else if (correction) await input.fill(correction);
      if (correction) await expect(form.locator('[aria-invalid="true"]')).toHaveCount(0);
    }
    await expect(form.locator("[name=signupKind]:checked")).toHaveValue("staff");
    await expect(form.locator("#signup-name")).toHaveValue(profile.name);
    await expect(form.locator("#auth-password")).toHaveValue("");
    expect(api.signups).toHaveLength(0);
    expect(api.reads).toEqual([]);
    expect(api.blocked).toEqual([]);
  });
}

for (const [width, height, percent] of [
  [320, 568, 100], [320, 640, 100], [360, 740, 100],
  [640, 320, 100], [360, 740, 125], [1440, 900, 100],
]) {
  test(`signup guidance starts at its title and returns to visible help at ${width}x${height} ${percent}%`, async ({ page, context }) => {
    await page.setViewportSize({ width, height });
    const api = await mockOnboarding(context);
    await page.goto("/");
    if (percent !== 100) await page.addStyleTag({ content: `html { font-size: ${percent}% !important }` });
    await page.locator("#show-signup").click();
    await fillSignup(page);
    await submitSignup(page);
    const dialog = page.locator('#auth-guidance-dialog[data-stage="signup-sent"]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-labelledby", "auth-guidance-title");
    const readable = (el: HTMLElement | SVGElement) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight &&
        el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    };
    const heading = dialog.getByRole("heading", { name: "가입 메일을 확인해 주세요", exact: true });
    await expect(dialog.locator("#auth-guidance-steps, ol, ul")).toHaveCount(0);
    await expect(dialog.locator("#auth-guidance-message")).toContainText("계정인증");
    await expect(dialog.locator("#auth-guidance-message")).toContainText("스팸함");
    expect(await heading.evaluate(readable)).toBe(true);
    expect(await dialog.evaluate(el => el.scrollTop)).toBe(0);
    const close = dialog.getByRole("button", { name: "로그인 화면으로" });
    if (width === 1440) await expect(close).toBeFocused();
    if (await heading.evaluate(el => el === document.activeElement)) await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "재발송 방법 보기" })).toBeFocused();
    await page.keyboard.press("Enter");
    const help = page.locator("#confirmation-help");
    await expect(help).toBeFocused();
    await expect.poll(() => help.evaluate(readable)).toBe(true);
    await expect(page.locator("#resend-confirmation")).toBeDisabled();
    expect(api.signups).toHaveLength(1);
    expect(api.reads).toEqual([]);
    expect(api.blocked).toEqual([]);
  });
}

test("mobile signup and its required-field dialog fit a narrow screen and remain keyboard accessible", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockOnboarding(context);
  await page.goto("/?view=signup", { waitUntil: "networkidle" }); await fillSignup(page, null);
  await expect(page.locator("#signup-form [name=signupKind]")).toHaveCount(3);
  await expect(page.locator("#signup-form [name=signupKind][value=staff]").locator("..")).toHaveText("직원");
  await submitSignup(page); await expect(page.locator("#signup-validation-dialog")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const box = await page.locator("#signup-validation-dialog").boundingBox();
  expect(box).not.toBeNull(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape"); await expect(page.locator("#signup-validation-dialog")).not.toBeVisible();
  await expect(page.locator("#signup-form [name=signupKind]").first()).toBeFocused();
  expect(api.signups).toHaveLength(0); expect(api.blocked).toEqual([]);
});


test("a delayed membership check never exposes a locally saved academic schedule", async ({ page, context }) => {
  const api = await mockOnboarding(context); await loginPending(page);
  const sentinel = "SYNTHETIC_PRIVATE_SCHEDULE_SENTINEL";
  await context.addInitScript(({ text }) => {
    localStorage.setItem("hwasun-academic-schedule-v1", JSON.stringify({ schema: 1, revision: 1, events: [{ id: "synthetic-private", start: "2026-01-01", end: "2026-12-31", text, color: "#213b36", category: "plan", academic: true }], notes: {}, teachingDays: {} }));
    (window as unknown as { observedPrivateSchedule: boolean }).observedPrivateSchedule = false;
    new MutationObserver(() => {
      if (document.documentElement?.textContent?.includes(text)) (window as unknown as { observedPrivateSchedule: boolean }).observedPrivateSchedule = true;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, { text: sentinel });
  const loading = api.holdNextMembership();
  await page.goto("/?view=academic-schedule", { waitUntil: "domcontentloaded" }); await loading;
  await expect(page.locator(".entry-loading")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(sentinel);
  expect(await page.evaluate(() => (window as unknown as { observedPrivateSchedule: boolean }).observedPrivateSchedule)).toBe(false);
  api.releaseMembership();
  await expect(page.locator("#pending-observer-page")).toContainText("내 계정 권한 연결");
  expect(await page.evaluate(() => (window as unknown as { observedPrivateSchedule: boolean }).observedPrivateSchedule)).toBe(false);
  expect(api.blocked).toEqual([]);
});


test("new and already registered addresses get identical guidance without opening a session", async ({ page, context }) => {
  const messages: string[] = [];
  for (const code of [undefined, "email_exists", "user_already_exists"]) {
    const api = await mockOnboarding(context, code ? { signupError: { code, status: 422 } } : {});
    await page.goto("/?view=signup");
    await fillSignup(page);
    await submitSignup(page);
    const dialog = page.locator('#auth-guidance-dialog[data-stage="signup-sent"]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#auth-guidance-steps, ol, ul")).toHaveCount(0);
    await expect(dialog).toContainText("스팸함");
    await expect(dialog).toContainText("계정인증");
    await expect(dialog).toContainText("이미 인증했다면 새 메일 없이 로그인하세요.");
    await expect(page.locator("#notice")).toContainText("받은편지함");
    await expect(page.locator("#notice")).toContainText("이미 인증했다면 새 메일 없이 로그인하세요.");
    messages.push(await dialog.innerText(), await page.locator("#notice").innerText());
    await expect(page.locator("body")).not.toContainText("synthetic-private-error-detail");
    await expect(page.locator("#auth-password")).toHaveValue("");
    await expect(page.locator("#resend-confirmation")).toBeDisabled();
    await expect(page.locator("#account-connection-number,#pending-observer-page")).toHaveCount(0);
    expect(api.signups).toHaveLength(1);
    expect(api.reads).toEqual([]);
    expect(api.blocked).toEqual([]);
  }
  expect(messages.slice(2)).toEqual([...messages.slice(0, 2), ...messages.slice(0, 2)]);
});

test("a server weak-password rejection opens a safe criteria dialog and clears the password", async ({ page, context }) => {
  const api = await mockOnboarding(context, { signupError: { code: "weak_password", status: 422 } });
  await page.goto("/?view=signup", { waitUntil: "networkidle" }); await fillSignup(page); await submitSignup(page);
  await expect(page.locator("#signup-validation-dialog")).toBeVisible();
  await expect(page.locator("#signup-validation-message")).toContainText("비밀번호 기준");
  await expect(page.locator("body")).not.toContainText("synthetic-private-error-detail");
  await expect(page.locator("#auth-password")).toHaveValue("");
  await expect(page.locator("#signup-form [name=confirm]")).toHaveValue("");
  expect(api.signups).toHaveLength(1); expect(api.blocked).toEqual([]);
  await page.locator("#signup-validation-close").click(); await expect(page.locator("#auth-password")).toBeFocused();
});

test("delayed initial Auth callbacks and identity proof keep a saved schedule out of the DOM", async ({ page, context }) => {
  const api = await mockOnboarding(context); await loginPending(page);
  // Let the signed-in document finish its own background identity checks.
  // Hold only the new schedule document's first proof, even under load.
  await page.goto("about:blank");
  // This local HTTP fixture delays SDK notifications only. Production files and
  // the deployed service are not modified; the Auth HTTP proof is also mocked.
  await context.route("http://127.0.0.1:4181/src/main.ts*", async route => {
    const response = await route.fetch(); const body = await response.text();
    const marker = "cloud.client.auth.onAuthStateChange((event, session) => {";
    expect(body).toContain(marker);
    const fixture = `const fixtureAuthEvents = []; let fixtureReleased = false;
      const fixtureOnAuth = cloud.client.auth.onAuthStateChange.bind(cloud.client.auth);
      window.releaseInitialAuthFixture = () => { fixtureReleased = true; fixtureAuthEvents.splice(0).forEach(deliver => deliver()); };
      cloud.client.auth.onAuthStateChange = callback => fixtureOnAuth((event, session) => {
        if (!fixtureReleased && (event === "INITIAL_SESSION" || event === "SIGNED_IN")) {
          window.initialAuthFixtureHeld = true; fixtureAuthEvents.push(() => callback(event, session)); return;
        }
        return callback(event, session);
      });
`;
    await route.fulfill({ response, body: body.replace(marker, fixture + marker) });
  });
  const sentinel = "SYNTHETIC_INITIAL_PRIVATE_SCHEDULE";
  await context.addInitScript(({ text }) => {
    localStorage.setItem("hwasun-academic-schedule-v1", JSON.stringify({ schema: 1, revision: 1, events: [{ id: "synthetic-initial-private", start: "2026-01-01", end: "2026-12-31", text, color: "#213b36", category: "plan", academic: true }], notes: {}, teachingDays: {} }));
    (window as unknown as { observedInitialSchedule: boolean }).observedInitialSchedule = false;
    new MutationObserver(() => {
      if (document.documentElement?.textContent?.includes(text)) (window as unknown as { observedInitialSchedule: boolean }).observedInitialSchedule = true;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, { text: sentinel });
  const proof = api.holdNextProof();
  await page.goto("/?view=academic-schedule", { waitUntil: "commit" }); await proof;
  await expect(page.locator(".entry-loading")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { initialAuthFixtureHeld: boolean }).initialAuthFixtureHeld)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { observedInitialSchedule: boolean }).observedInitialSchedule)).toBe(false);
  api.releaseProof();
  await expect(page.locator("#pending-observer-page")).toContainText("내 계정 권한 연결");
  await page.evaluate(() => (window as unknown as { releaseInitialAuthFixture: () => void }).releaseInitialAuthFixture());
  await expect(page.locator("#pending-observer-page")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { observedInitialSchedule: boolean }).observedInitialSchedule)).toBe(false);
  expect(api.blocked).toEqual([]);
});

for (const kind of ["staff", "volunteer"] as const) {
  test(`a verified ${kind} applicant can explicitly choose an institution when automatic submission was unavailable`, async ({ page, context }) => {
    const api = await mockOnboarding(context, { metadata: { onboarding_profile: { ...profile, kind } } });
    const first = "81000000-0000-4000-8000-000000000001", second = "81000000-0000-4000-8000-000000000002";
    const requestId = "82000000-0000-4000-8000-000000000001";
    let submissions = 0;
    await context.route(authOrigin + "/rest/v1/rpc/portal_account_entry", route => {
      expect(route.request().postDataJSON()).toEqual({ p_expected_actor_id: actorId, p_include_signups: true, p_include_receiving: true });
      return route.fulfill({ json: { contractVersion: "account-access-1", actorId,
        institutions: [{ projectId: first, label: "합성 기관 1", code: "first" }, { projectId: second, label: "합성 기관 2", code: "second" }],
        requests: submissions ? [{ id: requestId, projectId: second, name: profile.name, phone: profile.phone,
          status: "pending", revision: 1, createdAt: "2026-11-18T00:00:00Z", signupKind: kind, source: "manual" }] : [], projects: [] } });
    });
    await context.route(authOrigin + "/rest/v1/rpc/portal_account_command", route => {
      const body = route.request().postDataJSON();
      expect(body.p_command).toEqual({ type: "requestSignup", institutionCode: "second", name: profile.name, phone: profile.phone, kind });
      expect(body.p_expected_actor_id).toBe(actorId); submissions++;
      return route.fulfill({ json: { contractVersion: "account-access-1", requestId: body.p_request_id, id: requestId, revision: 1 } });
    });
    await loginPending(page);
    await expect(page.locator("#ac-tab-link")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#ae-name")).not.toBeEditable();
    await expect(page.locator("#ae-phone")).not.toBeEditable();
    await expect(page.locator("#ae-institution")).toHaveValue("");
    await expect(page.locator("#ae-name")).toHaveValue(profile.name);
    await expect(page.locator("#ae-phone")).toHaveValue(profile.phone);
    await page.locator("#ae-institution").selectOption("second");
    await page.locator("#ae-submit").click();
    await expect(page.locator(`[data-ae-request="${requestId}"]`)).toContainText("운영자 확인 대기");
    await expect(page.locator("#ae-link-form")).toHaveCount(0);
    expect(submissions).toBe(1); expect(api.blocked).toEqual([]);
  });
}
