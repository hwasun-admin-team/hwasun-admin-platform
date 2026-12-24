import { expect, test, type Page } from "@playwright/test";
import type { OpsSnapshot } from "../../src/operations-types";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

const firstProgram = "41000000-0000-4000-8000-000000000001";
const secondProgram = "41000000-0000-4000-8000-000000000002";
const content = (page: Page) => page.locator("[data-sj-field=content]").first();
const photos = (page: Page) => page.locator(".sj-preview-viewport .sj-photo img");

async function journalService(page: Page) {
  const documents = await mockDocuments(page, "coordinator");
  // Regression coverage for the pre-migration layout preview only.
  await page.route(educationOrigin + "/rest/v1/rpc/portal_journal_snapshot", route =>
    route.fulfill({ status: 404, json: { code: "PGRST202" } }));
  const reads: { projectId: string; actorId: string }[] = [];
  let holdNext = false, denyNext = false, release: (() => void) | undefined;
  let holdEntry = false;
  const entryReleases: (() => void)[] = [];
  const actor = (token: string | undefined) => {
    expect(token).toBeTruthy();
    return JSON.parse(Buffer.from(token!.replace(/^Bearer /i, "").split(".")[1], "base64url").toString()).sub;
  };
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_account_entry`, async route => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    expect(actor(request.headers().authorization)).toBe(actors.a);
    expect(request.postDataJSON()).toEqual({ p_expected_actor_id: actors.a, p_include_signups: true, p_include_receiving: true });
    if (holdEntry) await new Promise<void>(resolve => { entryReleases.push(resolve); });
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({
      contractVersion: "account-access-1", actorId: actors.a, institutions: [], projects: [], requests: [],
    }) });
  });
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_operations_read`, async route => {
    const request = route.request(), body = request.postDataJSON();
    expect(request.method()).toBe("POST");
    expect(actor(request.headers().authorization)).toBe(actors.a);
    expect([projects.first, projects.second]).toContain(body.p_project_id);
    expect(body).toEqual({ p_project_id: body.p_project_id, p_expected_actor_id: actors.a });
    reads.push({ projectId: body.p_project_id, actorId: actors.a });
    if (denyNext) {
      denyNext = false;
      return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({
        code: "42501", message: "SYNTHETIC_OPERATIONS_ACCESS_REVOKED",
      }) });
    }
    const snapshot: OpsSnapshot = {
      contractVersion: "operations-ledger-1", projectId: body.p_project_id, role: "operator",
      programs: [{
        id: body.p_project_id === projects.first ? firstProgram : secondProgram,
        revision: 1, updatedBy: actors.a, updatedAt: "2026-11-12T00:00:00.000Z",
        data: {
          sourceId: null, title: body.p_project_id === projects.first ? "SYNTHETIC_FIRST_PROGRAM" : "SYNTHETIC_SECOND_PROGRAM",
          category: "기초문해", academicYear: 2026, semester: 2, weekday: 1,
          startTime: "10:00", endTime: "10:40", room: "강의실 1", active: true,
          scheduleMode: "weekly", sessionDates: [], capacity: 7,
          instructorName: "SYNTHETIC_INSTRUCTOR", notes: "",
        },
      }],
      learners: [], enrollments: [], items: [], purchases: [], movements: [],
    };
    if (holdNext) {
      holdNext = false;
      await new Promise<void>(resolve => { release = resolve; });
    }
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(snapshot) });
  });
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_people_read`, async route => {
    const request = route.request(), body = request.postDataJSON();
    expect(request.method()).toBe("POST");
    expect(actor(request.headers().authorization)).toBe(actors.a);
    expect([projects.first, projects.second]).toContain(body.p_project_id);
    expect(body).toEqual({ p_project_id: body.p_project_id, p_expected_actor_id: actors.a });
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({
      contractVersion: "people-directory-1", projectId: body.p_project_id,
      people: [], fields: [], assignments: [], imports: [],
    }) });
  });
  return {
    documents, reads,
    holdNextRead() { holdNext = true; },
    denyNextRead() { denyNext = true; },
    hasHeldRead() { return !!release; },
    releaseRead() { release?.(); release = undefined; },
    holdEntryReads() { holdEntry = true; },
    hasHeldEntryRead() { return entryReleases.length > 0; },
    releaseEntryReads() { holdEntry = false; for (const resolve of entryReleases.splice(0)) resolve(); },
  };
}

async function login(page: Page) {
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-document-fixture-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await chooseProject(page, projects.first);
  await expect(page.locator("#ae-refresh")).toBeEnabled();
  await goTo(page, "교육일지 작업실");
  await expect(page.locator(`#sj-program option[value="${firstProgram}"]`)).toHaveCount(1);
}

async function addPhoto(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2; canvas.height = 2;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#526170"; context.fillRect(0, 0, 2, 2);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator('[data-sj-photo-input="0:0"]').setInputFiles({
    name: "synthetic-plain-pixels.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64"),
  });
  await expect(photos(page)).toHaveCount(1);
}

for (const mobile of [false, true]) {
  test(`operations denial purges journal drafts while its screen is unmounted (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await journalService(page);
    await page.goto("/?view=account");
    await login(page);
    await page.locator("#sj-program").selectOption(firstProgram);
    await content(page).fill("SYNTHETIC_DETACHED_PRIVATE_JOURNAL");
    await addPhoto(page);
    const oldPhoto = await photos(page).getAttribute("src");
    expect(oldPhoto).toMatch(/^blob:/);
    await goTo(page, "교육과정");
    await expect(page.locator("#structured-journal")).toHaveCount(0);
    await expect(page.locator(`[data-oe-program="${firstProgram}"]`)).toHaveCount(1);
    await expect(page.locator("#oe-refresh")).toBeEnabled();
    api.denyNextRead();
    const denied = page.waitForResponse(response =>
      response.url() === `${educationOrigin}/rest/v1/rpc/portal_operations_read` && response.status() === 403);
    await page.locator("#oe-refresh").click();
    await denied;
    // The journal is not mounted here: revocation must still release its photo.
    await expect.poll(() => page.evaluate(async url => {
      try { return (await fetch(url!)).ok; } catch { return false; }
    }, oldPhoto)).toBe(false);
    await expect(page.locator("#oe-refresh")).toBeEnabled();
    await page.locator("#oe-refresh").click();
    await expect(page.locator(`[data-oe-program="${firstProgram}"]`)).toHaveCount(1);
    await expect(page.locator("#oe-refresh")).toBeEnabled();
    await goTo(page, "교육일지 작업실");
    await expect(page.locator(`#sj-program option[value="${firstProgram}"]`)).toHaveCount(1);
    await page.locator("#sj-program").selectOption(firstProgram);
    await expect(content(page)).toHaveValue("");
    await expect(photos(page)).toHaveCount(0);
    expect(api.documents.commands).toEqual([]);
    expect(api.documents.objects.size).toBe(0);
    expect(api.documents.unexpected).toEqual([]);
    expect(api.documents.portal.unexpected).toEqual([]);
  });

  test(`operations-only denial purges journal drafts before same-scope access returns (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await journalService(page);
    await page.goto("/?view=account");
    await login(page);
    await page.locator("#sj-program").selectOption(firstProgram);
    await content(page).fill("SYNTHETIC_JOURNAL_REVOKED_PRIVATE_DRAFT");
    await addPhoto(page);
    const oldPhoto = await photos(page).getAttribute("src");
    expect(oldPhoto).toMatch(/^blob:/);

    await revealAccount(page);
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    api.denyNextRead();
    await page.locator("#reload-data").click();
    await expect(page.locator("#reload-data")).toBeEnabled();
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    const denied = page.waitForResponse(response =>
      response.url() === `${educationOrigin}/rest/v1/rpc/portal_operations_read` && response.status() === 403);
    await goTo(page, "교육일지 작업실");
    await denied;
    await expect(content(page)).toHaveCount(0);
    await expect(photos(page)).toHaveCount(0);
    await expect(page.locator(`#sj-program option[value="${firstProgram}"]`)).toHaveCount(0);
    // Revocation discards the in-memory photo as well as removing it from DOM.
    await expect.poll(() => page.evaluate(async url => {
      try { return (await fetch(url!)).ok; } catch { return false; }
    }, oldPhoto)).toBe(false);

    await revealAccount(page);
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    await page.locator("#reload-data").click();
    await expect(page.locator("#reload-data")).toBeEnabled();
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    await goTo(page, "교육일지 작업실");
    await expect(page.locator(`#sj-program option[value="${firstProgram}"]`)).toHaveCount(1);
    await page.locator("#sj-program").selectOption(firstProgram);
    await expect(content(page)).toHaveValue("");
    await expect(photos(page)).toHaveCount(0);
    expect(api.documents.commands).toEqual([]);
    expect(api.documents.objects.size).toBe(0);
    expect(api.documents.unexpected).toEqual([]);
    expect(api.documents.portal.unexpected).toEqual([]);
  });

  test(`same-scope journal refresh hides then restores drafts, while project and logout discard them (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await journalService(page), errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/?view=account");
    await login(page);
    await page.locator("#sj-program").selectOption(firstProgram);
    await content(page).fill("SYNTHETIC_PRIVATE_JOURNAL_DRAFT");
    await addPhoto(page);
    const originalPhoto = await photos(page).getAttribute("src");
    expect(originalPhoto).toMatch(/^blob:/);

    // The account refresh suspends program access. Returning to the journal
    // while that same scope is pending must quarantine, rather than discard, it.
    await revealAccount(page);
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    api.holdNextRead();
    await page.locator("#reload-data").click();
    await expect(page.locator("#reload-data")).toBeEnabled();
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    await goTo(page, "교육일지 작업실");
    await expect.poll(() => api.hasHeldRead()).toBe(true);
    await expect(content(page)).toHaveCount(0);
    await expect(photos(page)).toHaveCount(0);
    await expect(page.locator("#structured-journal")).not.toContainText("SYNTHETIC_PRIVATE_JOURNAL_DRAFT");
    api.releaseRead();
    await expect(content(page)).toHaveValue("SYNTHETIC_PRIVATE_JOURNAL_DRAFT");
    await expect(photos(page)).toHaveCount(1);
    await expect(photos(page)).toHaveAttribute("src", originalPhoto!);

    await chooseProject(page, projects.second);
    await expect(page.locator(`#sj-program option[value="${secondProgram}"]`)).toHaveCount(1);
    await expect(page.locator("#sj-program")).toHaveValue(secondProgram);
    await expect(photos(page)).toHaveCount(0);
    // Global project loading can finish while the separately requested account
    // connection is still busy. Back is rejected until that entry check finishes.
    await revealAccount(page);
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    api.holdEntryReads();
    let selectionFinished = false;
    const returning = chooseProject(page, projects.first).then(() => { selectionFinished = true; });
    await expect.poll(() => api.hasHeldEntryRead()).toBe(true);
    await expect(page.locator("#reload-data")).toBeEnabled();
    await expect(page.locator("#ae-refresh")).toBeDisabled();
    // Exercise the guard itself: a premature user Back stays on the account
    // screen. The helper must await readiness before attempting its own Back.
    await page.goBack();
    await expect(page.locator("#ae-notice")).toContainText("진행 중인 요청을 확인한 뒤");
    await expect(page).toHaveURL(/view=account(?:&|$)/);
    expect(selectionFinished).toBe(false);
    api.releaseEntryReads();
    await returning;
    await page.goBack();
    await expect(page).toHaveURL(/view=education-journal(?:&|$)/);
    await expect(page.locator(`#sj-program option[value="${firstProgram}"]`)).toHaveCount(1);
    await page.locator("#sj-program").selectOption(firstProgram);
    await expect(content(page)).toHaveValue("");
    await expect(photos(page)).toHaveCount(0);

    await content(page).fill("SYNTHETIC_DRAFT_BEFORE_LOGOUT");
    await addPhoto(page);
    await revealAccount(page);
    await page.locator("#portal-logout").click();
    await expect(page.locator("#login-form")).toBeVisible();
    await login(page);
    await page.locator("#sj-program").selectOption(firstProgram);
    await expect(content(page)).toHaveValue("");
    await expect(photos(page)).toHaveCount(0);
    expect(api.reads.length).toBeGreaterThanOrEqual(4);
    expect(api.documents.commands).toEqual([]);
    expect(api.documents.objects.size).toBe(0);
    expect(api.documents.unexpected).toEqual([]);
    expect(api.documents.portal.unexpected).toEqual([]);
    expect(errors).toEqual([]);
  });
}
