import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { mockVerifiedAccessQueue, verifiedRequestId, verifiedSignupPassword, verifiedSignupProfile } from "../verified-access-queue-route-fixture";

// Each workflow changes authenticated accounts and revisits the real root app.
test.setTimeout(60000);

async function closeGuidance(page: Page, stage: string) {
  const dialog = page.locator(`#auth-guidance-dialog[data-stage="${stage}"]`);
  await expect(dialog).toBeVisible();
  await dialog.locator("#auth-guidance-close").click();
  await expect(dialog).not.toBeVisible();
}
async function signOut(page: Page) {
  await page.locator('.account-nav [data-go="내 계정"]').click();
  await expect(page.locator("#logout")).toBeEnabled();
  await page.locator("#logout").click();
  await expect(page.locator("#login-form")).toBeVisible();
}

for (const mobile of [false, true]) {
  const viewport = mobile ? "mobile" : "desktop";
  test(`signup verification and explicit operator approval unlock only the selected staff scope (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockVerifiedAccessQueue(page), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/");
    await page.locator('.account-nav [data-go="내 계정"]').click();
    await expect(page).toHaveURL(/[?&]view=account(?:[&#]|$)/);
    await page.locator("#show-signup").click();
    await expect(page).toHaveURL(/[?&]view=signup(?:[&#]|$)/);
    const form = page.locator("#signup-form");
    await form.locator('[name="signupName"]').fill(verifiedSignupProfile.name);
    await form.locator('[name="signupPhone"]').fill("010-0000-0002");
    await form.locator('[name="signupKind"][value="staff"]').check();
    await form.locator('[name="email"]').fill("applicant@example.invalid");
    await form.locator('[name="password"]').fill(verifiedSignupPassword);
    await form.locator('[name="confirm"]').fill(verifiedSignupPassword);
    await form.locator('button[type="submit"]').click();
    await closeGuidance(page, "signup-sent");
    expect(api.signups).toHaveLength(1);
    expect(api.signups[0].data).toEqual({ onboarding_profile: verifiedSignupProfile });
    expect(api.signups[0]).not.toHaveProperty("app_metadata");
    expect(api.accounts.has(ids.applicant)).toBe(false);

    await page.locator('.account-nav [data-go="내 계정"]').click();
    await page.locator('#login-form [name="email"]').fill("applicant@example.invalid");
    await page.locator('#login-form [name="password"]').fill(verifiedSignupPassword);
    await page.locator('#login-form button[type="submit"]').click();
    await closeGuidance(page, "verify-required");
    expect(api.authCalls).toContain("login-unverified");
    expect(api.calls).toEqual([]);
    expect(api.accounts.has(ids.applicant)).toBe(false);

    // A generated callback URL exercises the SDK's real PKCE verifier exchange.
    const link = api.verificationLink();
    expect(new URL(link).pathname).toBe("/");
    await page.goto(link);
    await closeGuidance(page, "approval-pending");
    await expect.poll(() => new URL(page.url()).searchParams.has("code")).toBe(false);
    expect(api.authCalls).toContain("verify");
    expect(api.authCalls).not.toContain("login-verified");
    expect(api.isVerified()).toBe(true);
    expect(api.accounts.has(ids.applicant)).toBe(false);
    await page.goto("/?view=education-students");
    await closeGuidance(page, "approval-pending");
    await expect(page.locator("#pending-observer-page")).toBeVisible();
    await expect(page.locator("#people-workspace, #operations-education, #operations-inventory")).toHaveCount(0);
    expect(api.calls.filter(call => call.actor === ids.applicant && ["peopleRead", "operationsRead", "inventoryRead"].includes(call.kind))).toEqual([]);

    await signOut(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    const queue = page.locator("#aa-verified-queue"), row = queue.locator("[data-aa-verified-row]").filter({ hasText: verifiedSignupProfile.name });
    await expect(row).toContainText("applicant@example.invalid");
    await expect(page.locator(`[data-aa-request="${ids.request}"]`)).toContainText("SYNTHETIC_NEW_INSTRUCTOR");
    const approve = row.getByRole("button", { name: "직원 승인", exact: true });
    await expect(approve).toBeDisabled();
    await row.getByRole("radio", { name: "교육팀", exact: true }).check();
    await expect(row).toContainText("교육과정");
    await approve.click();
    await expect(row).toHaveCount(0);
    expect(api.accounts.get(ids.applicant)).toMatchObject({ kind: "staff", status: "active", instructorId: null });
    expect(api.accounts.get(ids.applicant)?.permissions.learners.read).toBe(true);
    expect(api.accounts.get(ids.applicant)?.permissions.inventory.write).toBe(false);
    expect(api.signupCommands).toHaveLength(1);
    expect(api.signupCommands[0]).toMatchObject({ actorId: ids.operator, projectId: ids.project,
      command: { type: "approveSignup", requestId: verifiedRequestId, expectedRevision: 1, preset: "education", expectedAccountRevision: 0,
        instructorId: null, expectedInstructorRevision: null } });
    await expect(page.locator(`[data-aa-request="${ids.request}"]`)).toContainText("SYNTHETIC_NEW_INSTRUCTOR");

    await signOut(page);
    await loginAccessActor(page, "applicant");
    await goTo(page, "교육생");
    await expect(page.locator(`[data-pw-person="${ids.learner}"]`)).toContainText("SYNTHETIC_ASSIGNED_LEARNER");
    await expect(page.locator("#auth-guidance-dialog")).not.toBeVisible();
    expect(errors).toEqual([]); expect(api.blocked).toEqual([]); expect(api.unexpected).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });

  for (const kind of ["instructor", "volunteer"] as const) test(`verified ${kind} approval keeps its own limited programme scope (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockVerifiedAccessQueue(page), profile = api.seedVerified(kind);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    const row = page.locator(`[data-aa-verified-row="${verifiedRequestId}"]`);
    await expect(row).toContainText(profile.name);
    const approve = row.getByRole("button", { name: kind === "instructor" ? "강사 연결 승인" : "교육과정 조회만 승인", exact: true });
    if (kind === "instructor") {
      await expect(approve).toBeDisabled();
      await row.getByRole("checkbox", { name: "신청자와 강사 명부의 이름·전화번호 확인", exact: true }).check();
    }
    await approve.click();
    await expect(row).toHaveCount(0);
    expect(api.signupCommands).toHaveLength(1);
    expect(api.signupCommands[0].command).toMatchObject({ type: "approveSignup", requestId: verifiedRequestId, preset: kind,
      expectedRevision: 1, expectedAccountRevision: 0, instructorId: kind === "instructor" ? ids.candidate : null,
      expectedInstructorRevision: kind === "instructor" ? 1 : null });
    const account = api.accounts.get(ids.applicant)!;
    expect(account.permissions.inventory.read).toBe(false);
    expect(Object.values(account.permissions).some(value => value.write || value.delete)).toBe(false);
    await signOut(page);
    await loginAccessActor(page, "applicant");
    if (kind === "instructor") {
      await goTo(page, "외부강사 대시보드");
      await expect(page.locator(`[data-tp-program="${ids.otherProgram}"]`)).toContainText("SYNTHETIC_OTHER_PROGRAM");
      await expect(page.locator(`[data-tp-program="${ids.program}"]`)).toHaveCount(0);
      await expect(page.locator("#teacher-programs-workspace")).not.toContainText("SYNTHETIC_PRIVATE_GUARDIAN");
    } else {
      await expect(page.locator(".account-state")).toHaveText("자원봉사자 업무");
      await expect(page.locator(".admin-view-state")).toContainText("자원봉사자 업무");
      await expect(page.locator(".aa-projects")).toContainText("자원봉사자 · 교육과정 조회");
      await goTo(page, "교육과정");
      await expect(page.locator("#operations-education")).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
      expect(Object.entries(account.permissions).filter(([, value]) => value.read).map(([category]) => category)).toEqual(["programs"]);
      await page.reload();
      await expect(page.locator(".account-state")).toHaveText("자원봉사자 업무");
      await expect(page.locator(".admin-view-state")).toContainText("자원봉사자 업무");
      await expect(page.locator("#operations-education")).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
      await page.goto("/?view=education-students");
      await expect(page.locator("#people-workspace, [data-pw-person]")).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText("SYNTHETIC_ASSIGNED_LEARNER");
    }
    expect(api.blocked).toEqual([]); expect(api.unexpected).toEqual([]);
  });

  for (const state of ["revoked", "foreign"] as const) test(`verified ${state} metadata cannot create a fresh local pending approval or reveal private data (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockVerifiedAccessQueue(page);
    api.seedVerified("staff", state);
    await loginAccessActor(page, "applicant");
    await expect(page.locator('#auth-guidance-dialog[data-stage="approval-pending"]')).toHaveCount(0);
    await page.goto("/?view=education-students");
    await closeGuidance(page, "request-needed");
    await expect(page.locator("#pending-observer-page")).toBeVisible();
    await expect(page.locator("#people-workspace, #operations-education, [data-pw-person]")).toHaveCount(0);
    const ownEntries = api.entryResponses.filter(value => value.actorId === ids.applicant);
    expect(ownEntries.length).toBeGreaterThan(0);
    expect(ownEntries.every(value => value.projects.length === 0 && !value.requests.some(row => row.status === "pending"))).toBe(true);
    expect(api.calls.filter(call => call.actor === ids.applicant && ["peopleRead", "operationsRead", "inventoryRead"].includes(call.kind))).toEqual([]);
    await signOut(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    await expect(page.locator(`[data-aa-verified-row="${verifiedRequestId}"]`)).toHaveCount(0);
    if (state === "revoked") {
      await expect(page.locator(`[data-aa-account="${ids.applicant}"]`)).toContainText("연결 해제");
      expect(api.accounts.get(ids.applicant)?.status).toBe("revoked");
    } else expect(api.accounts.has(ids.applicant)).toBe(false);
    expect(api.signupCommands).toEqual([]); expect(api.blocked).toEqual([]); expect(api.unexpected).toEqual([]);
  });

  test(`a failed plain verification callback requests login without claiming verification or opening data (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockVerifiedAccessQueue(page); api.failVerification();
    await page.addInitScript(() => localStorage.setItem("sb-gbqmrsyjxdoyusfcjlna-auth-token-code-verifier", JSON.stringify("synthetic-expired-verifier")));
    await page.goto("/?code=synthetic-expired-code");
    await closeGuidance(page, "verification-link");
    await expect(page.locator("#login-form")).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.has("code")).toBe(false);
    await expect(page.locator("#people-workspace, #operations-education, #account-access-workspace")).toHaveCount(0);
    expect(api.authCalls).toEqual(["verify-failed"]);
    expect(api.isVerified()).toBe(false); expect(api.signupCommands).toEqual([]);
    expect(api.calls).toEqual([]); expect(api.blocked).toEqual([]); expect(api.unexpected).toEqual([]);
  });
}
