import { expect, test, type Page } from "@playwright/test";
import type { AccessAdmin, AccessEntry, AccessState, LifecycleSnapshot } from "../../src/account-access-types";
import type { OpsSnapshot, OpsViewState } from "../../src/operations-types";
import type { PeopleSnapshot, PeopleState } from "../../src/people-types";
import type { OrganizationWorkspace } from "../../src/organization-workspace";

const project = "a1000000-0000-4000-8000-000000000001", actor = "a2000000-0000-4000-8000-000000000001";
const instructorA = "a3000000-0000-4000-8000-000000000001", instructorB = "a3000000-0000-4000-8000-000000000002", instructorC = "a3000000-0000-4000-8000-000000000003";
const programA = "a4000000-0000-4000-8000-000000000001", programB = "a4000000-0000-4000-8000-000000000002", accountId = "a5000000-0000-4000-8000-000000000001";
const privateAge = /나이|생년월일|만\s*\d+\s*세|(?:1980|2000)-01-01/;
type Fixture = { workspace: OrganizationWorkspace; account: AccessState; people: PeopleState; operations: OpsViewState; lifecycle: { phase: "ready"; snapshot: LifecycleSnapshot; busy: boolean; message: string; mutationOutcome: "none" }; refreshes: string[]; emit(): void };
type FixtureWindow = Window & { organizationFixture: Fixture };

async function setup(page: Page) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ project, actor, instructorA, instructorB, instructorC, programA, programB, accountId }) => {
    const component = "/src/organization-workspace.ts", peopleModel = "/src/people-model.ts", accessModel = "/src/account-access-model.ts";
    const { OrganizationWorkspace } = await import(/* @vite-ignore */ component), { emptyPeopleData } = await import(/* @vite-ignore */ peopleModel), { emptyAccessPermissions } = await import(/* @vite-ignore */ accessModel);
    const all = emptyAccessPermissions(), teacher = emptyAccessPermissions();
    for (const row of Object.values(all) as { read: boolean; write: boolean; delete: boolean }[]) row.read = row.write = row.delete = true;
    teacher.programs.read = teacher.enrollments.read = teacher.documents.read = true;
    const entry: AccessEntry = { contractVersion: "account-access-1", actorId: actor, institutions: [{ projectId: project, label: "SYNTHETIC_ORGANIZATION", code: "synthetic" }], projects: [{ id: project, label: "SYNTHETIC_ORGANIZATION", code: "synthetic", canManage: true, mode: "operator", permissions: all, accountRevision: 0, instructorId: null }], requests: [] };
    const admin: AccessAdmin = { contractVersion: "account-access-1", projectId: project, institution: { code: "synthetic", label: "SYNTHETIC_ORGANIZATION", enabled: true, revision: 1 }, requests: [], accounts: [{ userId: accountId, email: "synthetic-instructor@example.invalid", name: "SYNTHETIC_LOGIN_NAME", kind: "instructor", status: "active", instructorId: instructorA, revision: 2, permissions: teacher }], instructors: [{ id: instructorA, name: "가나다 합성강사", phone: "000-0000-0000", revision: 1 }, { id: instructorB, name: "나나다 합성강사", phone: "000-0000-0001", revision: 1 }, { id: instructorC, name: "다나다 합성강사", phone: "", revision: 1 }] };
    const peopleSnapshot: PeopleSnapshot = { contractVersion: "people-directory-1", projectId: project, people: [
      ...[{ id: instructorA, name: "가나다 합성강사", birthDate: "2000-01-01" }, { id: instructorB, name: "나나다 합성강사", birthDate: "1980-01-01" }, { id: instructorC, name: "다나다 합성강사", birthDate: "" }].map(person => ({ id: person.id, kind: "instructor" as const, revision: 1, baseRevision: null, institutionNumber: null, data: { ...emptyPeopleData(), name: person.name, birthDate: person.birthDate }, source: null, updatedAt: "2026-11-12T00:00:00Z", updatedBy: actor })),
      { id: "a6000000-0000-4000-8000-000000000001", kind: "learner", revision: 1, baseRevision: 1, institutionNumber: "SYNTHETIC-HSL-001", data: { ...emptyPeopleData(), name: "SYNTHETIC_LEARNER" }, source: null, updatedAt: "2026-11-12T00:00:00Z", updatedBy: actor },
    ], fields: [], assignments: [{ programId: programA, instructorId: instructorA, revision: 2, notes: "" }], imports: [] };
    const base = { sourceId: "synthetic-source-a", title: "SYNTHETIC_PROGRAM_A", category: "SYNTHETIC", academicYear: 2026, semester: 2 as const, weekday: 1, startTime: "10:00", endTime: "11:00", room: "SYNTHETIC_ROOM", active: true, scheduleMode: "weekly" as const, sessionDates: [], capacity: null, instructorName: "가나다 합성강사", notes: "" };
    const opSnapshot: OpsSnapshot = { contractVersion: "operations-ledger-1", projectId: project, role: "operator", programs: [{ id: programA, revision: 2, data: base, updatedAt: "2026-11-12T00:00:00Z", updatedBy: actor }, { id: programB, revision: 3, data: { ...base, sourceId: "synthetic-source-b", title: "SYNTHETIC_PROGRAM_B", instructorName: "나나다 합성강사", active: false }, updatedAt: "2026-11-12T00:00:00Z", updatedBy: actor }], learners: [], enrollments: [], items: [], purchases: [], movements: [] };
    const account: AccessState = { phase: "ready", actorId: actor, entry, admin, programs: null, busy: false, message: "SYNTHETIC_VERIFIED_OPERATOR", mutationOutcome: "none" };
    const people: PeopleState = { phase: "ready", snapshot: peopleSnapshot, busy: false, message: "SYNTHETIC_PEOPLE", mutationOutcome: "none" }, operations: OpsViewState = { phase: "ready", snapshot: opSnapshot, busy: false, message: "SYNTHETIC_OPERATIONS" };
    const lifecycle: Fixture["lifecycle"] = { phase: "ready", snapshot: { contractVersion: "people-lifecycle-1", projectId: project, records: [] }, busy: false, message: "SYNTHETIC_LIFECYCLE", mutationOutcome: "none" };
    const listeners = new Set<() => void>(), refreshes: string[] = [], emit = () => listeners.forEach(listener => listener());
    const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
    const workspace = new OrganizationWorkspace({
      account: { state: () => structuredClone(account), subscribe, refresh: async () => { refreshes.push("account"); emit(); return true; }, loadAdmin: async () => true, loadPrograms: async () => true, execute: async () => false },
      people: { state: () => structuredClone(people), subscribe, refresh: async () => { refreshes.push("people"); emit(); return true; }, execute: async () => false },
      operations: { state: () => structuredClone(operations), subscribe, refresh: async () => { refreshes.push("operations"); emit(); return true; }, execute: async () => false },
      lifecycle: { state: () => structuredClone(lifecycle), subscribe, refresh: async () => { refreshes.push("lifecycle"); emit(); return true; }, execute: async () => false },
    });
    const root = document.createElement("section"); document.body.replaceChildren(root); root.innerHTML = workspace.view(); workspace.mount(root);
    (window as unknown as FixtureWindow).organizationFixture = { workspace, account, people, operations, lifecycle, refreshes, emit };
  }, { project, actor, instructorA, instructorB, instructorC, programA, programB, accountId });
}

test("organization lists and linked details keep instructor ages private while preserving name sorting and relationships", async ({ page }, testInfo) => {
  await setup(page);
  for (const role of ["교육원장", "행정팀", "교육팀", "외부강사"]) await expect(page.getByRole("heading", { name: role, exact: true })).toBeVisible();
  await expect(page.getByText("실제 부서·담당자 배치 자료 미설정")).toHaveCount(2);
  const instructors = page.getByRole("table", { name: /실제 강사 명부/ });
  await expect(instructors.getByRole("rowheader")).toHaveText(["가나다 합성강사", "나나다 합성강사", "다나다 합성강사"]);
  await expect(instructors).not.toContainText(privateAge);
  const sort = page.getByRole("combobox", { name: "강사 정렬" });
  await expect(sort.locator("option[value^='age-']")).toHaveCount(0);
  await sort.selectOption("name-desc");
  await expect(instructors.getByRole("rowheader")).toHaveText(["다나다 합성강사", "나나다 합성강사", "가나다 합성강사"]);
  await page.locator("#org-instructor-search").fill("SYNTHETIC_PROGRAM_A");
  await expect(page.locator("[data-org-instructor-row]")).toHaveCount(1);
  await page.locator(`[data-org-instructor="${instructorA}"]`).click();
  await expect(page.locator("#org-related-detail")).toContainText(instructorA); await expect(page.locator("#org-related-detail")).toContainText(accountId);
  await expect(page.locator("#org-related-detail")).not.toContainText(privateAge);
  await page.locator(`#org-related-detail [data-org-program="${programA}"]`).click();
  await expect(page.locator("#org-related-detail")).toContainText(programA); await expect(page.locator("#org-related-detail")).toContainText("SYNTHETIC_LOGIN_NAME");
  await expect(page.locator("#org-related-detail")).not.toContainText(privateAge);
  await page.locator("#org-detail-close").click();
  await page.locator(`[data-org-program="${programB}"]`).click();
  await expect(page.locator("#org-related-detail")).toContainText("명부 ID 연결 없음");
  await expect(page.locator("#org-related-detail [data-org-account]")).toHaveCount(0);
  if (testInfo.project.name === "mobile") { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: "/tmp/account-access-organization-mobile.png", fullPage: true }); }
});

test("organization data refreshes each checked source and closes after deletion or permission loss", async ({ page }) => {
  await setup(page); await page.locator("#org-refresh").click();
  await expect(page.locator(".aa-notice")).toContainText("다시 확인했습니다");
  const refreshes = await page.evaluate(() => (window as unknown as FixtureWindow).organizationFixture.refreshes);
  expect(refreshes.sort()).toEqual(["account", "lifecycle", "operations", "people"]);
  await page.locator(`[data-org-instructor="${instructorC}"]`).click(); await expect(page.locator("#org-related-detail")).toBeVisible();
  await expect(page.locator("#org-related-detail")).not.toContainText(privateAge);
  await page.evaluate(({ instructorC, actor }) => { const f = (window as unknown as FixtureWindow).organizationFixture; f.lifecycle.snapshot.records.push({ id: instructorC, kind: "instructor", revision: 1, deleted: true, previousStatus: "active", reason: "SYNTHETIC_DELETE_REASON", changedBy: actor, changedAt: "2026-11-12T00:01:00Z" }); f.emit(); }, { instructorC, actor });
  await expect(page.locator("#org-related-detail")).toHaveCount(0); await expect(page.locator(`[data-org-instructor-row="${instructorC}"]`)).toHaveCount(0);
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).organizationFixture; f.account.entry!.projects = []; f.emit(); });
  await expect(page.locator("[data-org-program-row]")).toHaveCount(0); await expect(page.locator("[data-org-instructor-row]")).toHaveCount(0); await expect(page.locator("#org-related-detail")).toHaveCount(0);
});
