import { expect, test, type Page } from "@playwright/test";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { parseOpsCommand, sourcePrograms } from "../../src/operations-model";
import type { OpsCommand, OpsEntity, OpsLearner, OpsReceipt, OpsRecord, OpsSnapshot } from "../../src/operations-types";

const origin = "https://gbqmrsyjxdoyusfcjlna.supabase.co";
const actors = { a: "81000000-0000-4000-8000-000000000001", b: "81000000-0000-4000-8000-000000000002" };
const projects = { a: "82000000-0000-4000-8000-000000000001", other: "82000000-0000-4000-8000-000000000002", b: "82000000-0000-4000-8000-000000000003" };
const firstProgramId = "83000000-0000-4000-8000-000000000001";
const arrayName: Record<OpsEntity, "programs" | "learners" | "enrollments" | "items" | "purchases" | "movements"> = { program: "programs", learner: "learners", enrollment: "enrollments", item: "items", purchase: "purchases", movement: "movements" };
type Actor = keyof typeof actors;
function fixtureUser(actor: Actor) { return { id: actors[actor], aud: "authenticated", role: "authenticated", email: `${actor}@example.invalid`, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" }; }
function fixtureSession(actor: Actor) { return { access_token: `${btoa("{}")}.${btoa(JSON.stringify({ sub: actors[actor], exp: Math.floor(Date.now() / 1000) + 3600 }))}.fixture`, refresh_token: `operations-fixture-${actor}`, token_type: "bearer", expires_in: 3600, user: fixtureUser(actor) }; }
function emptySnapshot(projectId: string, seeded = false): OpsSnapshot {
  return { contractVersion: "operations-ledger-1", projectId, role: "operator", programs: seeded ? sourcePrograms().map((data, index) => ({ id: `83000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, revision: 1, data, updatedAt: "2026-11-11T00:00:00Z", updatedBy: actors.a })) : [], learners: [], enrollments: [], items: [], purchases: [], movements: [] };
}

/** Every remote request is intercepted. Only provided nonpersonal programme metadata is reused. */
async function mockOperations(page: Page) {
  let active: Actor = "a", denied = false;
  const snapshots = new Map<string, OpsSnapshot>([[projects.a, emptySnapshot(projects.a, true)], [projects.other, emptySnapshot(projects.other)], [projects.b, emptySnapshot(projects.b)]]);
  const unexpected: string[] = [], calls: { projectId: string; requestId: string; command: OpsCommand }[] = [];
  const receipts = new Map<string, { signature: string; receipt: OpsReceipt }>();
  await page.route(`${origin}/**`, async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const ok = (data: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/v1/token") { active = String(request.postDataJSON().email).startsWith("b@") ? "b" : "a"; return ok(fixtureSession(active)); }
    if (path === "/auth/v1/user") return ok(fixtureUser(active));
    if (path === "/auth/v1/logout") return route.fulfill({ status: 204 });
    if (path === "/rest/v1/portal_memberships") return ok((active === "a" ? [projects.a, projects.other] : [projects.b]).map(project_id => ({ project_id, role: "coordinator" })));
    if (path === "/rest/v1/portal_projects") {
      const ids = (url.searchParams.get("id") || "").slice(4, -1).split(",");
      return ok([{ id: projects.a, name: "SYNTHETIC_EDUCATION_PROJECT" }, { id: projects.other, name: "SYNTHETIC_SECOND_PROJECT" }, { id: projects.b, name: "SYNTHETIC_OTHER_ACTOR_PROJECT" }].filter(row => ids.includes(row.id)));
    }
    if (path === "/rest/v1/portal_phases") return ok([{ name: "개발", sort_order: 1 }]);
    if (["portal_tasks", "portal_feedback", "portal_decisions", "portal_reviews", "portal_replies"].some(table => path === `/rest/v1/${table}`)) return ok([]);
    if (path === "/rest/v1/rpc/portal_operations_read" || path === "/rest/v1/rpc/portal_operations_command") {
      const body = request.postDataJSON(), projectId = String(body.p_project_id), actor = String(body.p_expected_actor_id);
      if (denied || actor !== actors[active] || !(active === "a" ? [projects.a, projects.other] : [projects.b]).includes(projectId)) return ok({ code: "42501", message: "synthetic operating access denied" }, 403);
      const snapshot = snapshots.get(projectId)!;
      if (path.endsWith("portal_operations_read")) return ok(structuredClone(snapshot));
      const requestId = String(body.p_request_id), command = parseOpsCommand(body.p_command), signature = JSON.stringify({ projectId, actor, command });
      calls.push({ projectId, requestId, command: structuredClone(command) });
      if (receipts.has(requestId)) return receipts.get(requestId)!.signature === signature ? ok(receipts.get(requestId)!.receipt) : ok({ code: "40001", message: "synthetic replay mismatch" }, 409);
      if (command.type !== "save") return ok({ code: "22023", message: "synthetic import not part of this fixture" }, 400);
      const key = arrayName[command.entity], rows = snapshot[key] as OpsRecord[], old = rows.find(row => row.id === command.id);
      if ((old?.revision || 0) !== command.expectedRevision) return ok({ code: "40001", message: "synthetic revision conflict" }, 409);
      const data = structuredClone(command.data);
      if (command.entity === "learner" && !(data as OpsLearner).institutionNumber) (data as OpsLearner).institutionNumber = `HSL-${command.id.slice(0, 8).toUpperCase()}`;
      const next = { id: command.id, revision: command.expectedRevision + 1, data, updatedAt: "2026-11-11T00:01:00Z", updatedBy: actors[active] };
      (snapshot as unknown as Record<string, unknown>)[key] = [next, ...rows.filter(row => row.id !== command.id)];
      const receipt: OpsReceipt = { contractVersion: "operations-ledger-1", requestId, id: command.id, revision: next.revision, importedCount: 0 };
      receipts.set(requestId, { signature, receipt }); return ok(receipt);
    }
    unexpected.push(`${request.method()} ${path}`); return route.abort();
  });
  return { snapshots, calls, unexpected, deny() { denied = true; } };
}
async function login(page: Page, actor: Actor = "a") {
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill(`${actor}@example.invalid`);
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-test-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.locator("#project-select")).toBeVisible();
  await chooseProject(page, actor === "a" ? projects.a : projects.b);
}
async function readyPrograms(page: Page) { await expect(page.locator("#operations-education [data-oe-program]:not([data-source-preview])")).toHaveCount(37); }
const firstProgram = (page: Page) => page.locator(`[data-oe-program="${firstProgramId}"]`);

for (const mobile of [false, true]) {
  test(`actual education route edits persist across reload and share enrollment totals with the timetable (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperations(page); await page.goto("/?view=account"); await login(page); await goTo(page, "교육과정"); await readyPrograms(page);
    await firstProgram(page).getByRole("button", { name: "수정", exact: true }).click();
    await page.locator('#oe-edit-form [name="title"]').fill("SYNTHETIC_ROUTE_EDIT");
    await page.locator('#oe-edit-form [name="room"]').fill("SYNTHETIC_ROUTE_ROOM");
    await page.locator('#oe-edit-form [name="capacity"]').fill("4");
    await page.getByRole("button", { name: "수정 저장", exact: true }).click();
    await expect(firstProgram(page)).toContainText("SYNTHETIC_ROUTE_EDIT");
    await page.reload(); await chooseProject(page, projects.a); await goTo(page, "교육과정"); await readyPrograms(page); await expect(firstProgram(page)).toContainText("SYNTHETIC_ROUTE_EDIT");
    await goTo(page, "교육생"); await expect(page.locator("#oe-new")).toBeEnabled(); await page.locator("#oe-new").click();
    await page.locator('#oe-edit-form [name="name"]').fill("SYNTHETIC_ROUTE_LEARNER");
    await page.getByRole("button", { name: "등록 저장", exact: true }).click(); await expect(page.locator("[data-oe-learner]")).toHaveCount(1);
    const learnerId = await page.locator("[data-oe-learner]").getAttribute("data-oe-learner");
    await goTo(page, "수강배정"); await expect(page.locator("#oe-new")).toBeEnabled(); await page.locator("#oe-new").click();
    await page.locator('#oe-edit-form [name="learnerId"]').selectOption(learnerId!);
    await page.locator('#oe-edit-form [name="programId"]').selectOption(firstProgramId);
    await page.getByRole("button", { name: "등록 저장", exact: true }).click(); await expect(page.locator("[data-oe-enrollment]")).toContainText("SYNTHETIC_ROUTE_LEARNER");
    await goTo(page, "시간표"); await expect(firstProgram(page)).toContainText("SYNTHETIC_ROUTE_ROOM"); await expect(firstProgram(page)).toContainText("1 / 4");
    expect(api.calls.filter(call => call.command.type === "save").map(call => call.command.type === "save" && call.command.entity)).toEqual(["program", "learner", "enrollment"]);
    expect(api.calls[0].command).toMatchObject({ expectedRevision: 1 }); expect(api.unexpected).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  });

  test(`actual project and identity switches clear private education drafts (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperations(page); await page.goto("/?view=account"); await login(page); await goTo(page, "교육생"); await expect(page.locator("#oe-new")).toBeEnabled();
    await page.locator("#oe-new").click(); await page.locator('#oe-edit-form [name="name"]').fill("SYNTHETIC_SAVED_LEARNER");
    await page.getByRole("button", { name: "등록 저장", exact: true }).click(); await expect(page.locator("[data-oe-learner]")).toHaveCount(1);
    await page.locator("[data-oe-learner]").getByRole("button", { name: "수정", exact: true }).click(); await page.locator('#oe-edit-form [name="name"]').fill("SYNTHETIC_UNSAVED_PRIVATE_DRAFT");
    await chooseProject(page, projects.other); await goTo(page, "교육생"); await expect(page.locator("#oe-new")).toBeEnabled();
    await expect(page.locator("[data-oe-learner]")).toHaveCount(0); await expect(page.locator("#oe-edit-form")).toHaveCount(0); await expect(page.locator("#main")).not.toContainText("SYNTHETIC_UNSAVED_PRIVATE_DRAFT");
    await chooseProject(page, projects.a); await goTo(page, "교육생"); await expect(page.locator("[data-oe-learner]")).toContainText("SYNTHETIC_SAVED_LEARNER"); await expect(page.locator("#oe-edit-form")).toHaveCount(0);
    await page.locator("#oe-new").click(); await page.locator('#oe-edit-form [name="name"]').fill("SYNTHETIC_OTHER_PRIVATE_DRAFT");
    await revealAccount(page); await page.getByRole("button", { name: "로그아웃", exact: true }).click(); await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
    await login(page, "b"); await goTo(page, "교육생"); await expect(page.locator("#oe-new")).toBeEnabled(); await expect(page.locator("[data-oe-learner]")).toHaveCount(0); await expect(page.locator("#oe-edit-form")).toHaveCount(0);
    await expect(page.locator("#main")).not.toContainText("SYNTHETIC_OTHER_PRIVATE_DRAFT"); expect(api.unexpected).toEqual([]);
  });

  test(`actual anonymous education repaint keeps login navigation and removes the redundant sidebar label (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperations(page); await page.goto("/?view=curriculum");
    await expect(page.locator("[data-source-preview=true]")).toHaveCount(37); await expect(page.locator(".admin-workspace-label")).toHaveCount(0);
    await page.locator("#oe-search").fill("바리 스타"); await expect(page.locator("[data-oe-program]")).toHaveCount(1);
    await page.locator('#operations-education [data-go="내 계정"]').click(); await expect(page).toHaveURL(/view=account/); await expect(page.locator("#login-form")).toBeVisible();
    expect(api.unexpected).toEqual([]);
  });

  test(`actual operating-access revocation hides names and discards pending drafts (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperations(page); await page.goto("/?view=account"); await login(page); await goTo(page, "교육생"); await expect(page.locator("#oe-new")).toBeEnabled();
    await page.locator("#oe-new").click(); await page.locator('#oe-edit-form [name="name"]').fill("SYNTHETIC_ACCESS_REVOKED_DRAFT"); api.deny(); await page.locator("#oe-refresh").click();
    await expect(page.locator("#oe-edit-form")).toHaveCount(0); await expect(page.locator("#operations-education")).not.toContainText("SYNTHETIC_ACCESS_REVOKED_DRAFT");
    await expect(page.locator("#oe-new")).toHaveCount(0); await expect(page.locator("#operations-education")).toContainText("운영담당자 권한"); expect(api.unexpected).toEqual([]);
  });
}
