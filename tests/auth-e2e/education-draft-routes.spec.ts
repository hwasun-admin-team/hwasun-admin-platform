import { expect, test, type Page } from "@playwright/test";
import { emptyPeopleData } from "../../src/people-model";
import { actors, firstProgramId, login, mockPeopleOperations, projects } from "../people-route-fixture";
import { replyRolePageRead } from "../role-page-fixture";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";

const learnerId = "84000000-0000-4000-8000-000000000001";
const fieldId = "84000000-0000-4000-8000-000000000002";
const learnerName = "SYNTHETIC_DRAFT_ROUTE_LEARNER";
const programName = "SYNTHETIC_DRAFT_ROUTE_PROGRAM";
const at = "2026-11-12T00:00:00Z";

async function draftService(page: Page) {
  const api = await mockPeopleOperations(page);
  const snapshot = api.snapshots.get(projects.a)!;
  snapshot.programs[0].data.title = programName;
  snapshot.learners.push({ id: learnerId, revision: 1, updatedAt: at, updatedBy: actors.a,
    data: { institutionNumber: "HSL-SYNTHETIC-DRAFT", name: learnerName, phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" } });
  snapshot.enrollments.push({ id: "84000000-0000-4000-8000-000000000003", revision: 1, updatedAt: at, updatedBy: actors.a,
    data: { programId: firstProgramId, learnerId, assignedFrom: "2026-09-01", assignedTo: "2026-12-31", status: "active", notes: "" } });
  const directory = api.peopleSnapshots.get(projects.a)!;
  directory.people.push({ id: learnerId, kind: "learner", revision: 1, baseRevision: 1,
    institutionNumber: "HSL-SYNTHETIC-DRAFT", updatedAt: at, updatedBy: actors.a, source: null,
    data: { ...emptyPeopleData(), name: learnerName, extraValues: { [fieldId]: "SYNTHETIC_VERIFIED_SUPPORT_VALUE" } } });
  directory.fields.push({ id: fieldId, revision: 1,
    data: { kind: "learner", label: "장애 유형", type: "text", choices: [], active: true } });
  return api;
}

async function openDirect(page: Page, view: string) {
  await page.goto("/?view=account");
  await login(page);
  await goTo(page, view === "education-attendance" ? "출결" : "상담·지원");
  await expect(page).toHaveURL(new RegExp(`view=${view}`));
}

async function logout(page: Page) {
  await revealAccount(page);
  await page.getByRole("button", { name: "로그아웃 (상단 메뉴)", exact: true }).click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
}

for (const mobile of [false, true]) {
  test(`direct attendance draft loads checked programs and assignments without a prior education screen (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await draftService(page);
    await openDirect(page, "education-attendance");
    await expect(page.locator(`#ap-program option[value="${firstProgramId}"]`)).toHaveText(`월 10:00 · ${programName}`);
    await page.locator("#ap-program").selectOption(firstProgramId);
    await expect(page.locator(".ap-meta")).toContainText(programName);
    await expect(page.locator(".ap-register")).toContainText(learnerName);
    await page.getByLabel("1번 1강 출석상태", { exact: true }).selectOption("present");
    await expect(page.getByLabel("1번 1강 출석상태", { exact: true })).toHaveValue("present");
    await expect(page.locator(".ap-print-mark").first()).toHaveText("○");
    expect(api.reads).toContainEqual({ kind: "operations", projectId: projects.a });
    expect(api.calls).toEqual([]);

    await chooseProject(page, projects.other);
    await goTo(page, "출결");
    await expect(page.locator("#ap-program option")).toHaveCount(1);
    await expect(page.locator("#main")).not.toContainText(learnerName);
    await expect(page.locator("#main")).not.toContainText(programName);
    await chooseProject(page, projects.a);
    await goTo(page, "출결");
    await expect(page.locator(`#ap-program option[value="${firstProgramId}"]`)).toHaveCount(1);
    await logout(page);
    await page.goto("/?view=education-attendance");
    await expect(page.locator("#main")).not.toContainText(learnerName);
    await expect(page.locator("#main")).not.toContainText(programName);
    await expect(page.locator(`#ap-program option[value="${firstProgramId}"]`)).toHaveCount(0);
    expect(api.calls).toEqual([]);
    expect(api.peopleCalls).toEqual([]);
    expect(api.unexpected).toEqual([]);
  });

  test(`direct support draft loads the checked learner directory and clears selections at project and logout boundaries (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await draftService(page);
    await openDirect(page, "education-support");
    await expect(page.locator(`#sp-person option[value="${learnerId}"]`)).toHaveText(learnerName);
    await page.locator("#sp-person").selectOption(learnerId);
    await expect(page.locator("#support-plan")).toContainText("SYNTHETIC_VERIFIED_SUPPORT_VALUE");
    await page.locator('[data-sp-item="0"]').check();
    await expect(page.locator("#support-plan [role=status]")).toContainText("현재 선택 1개");
    expect(api.reads).toContainEqual({ kind: "people", projectId: projects.a });

    await chooseProject(page, projects.other);
    await goTo(page, "상담·지원");
    await expect(page.locator("#sp-person option")).toHaveCount(1);
    await expect(page.locator("#main")).not.toContainText(learnerName);
    await expect(page.locator("#main")).not.toContainText("SYNTHETIC_VERIFIED_SUPPORT_VALUE");
    await expect(page.locator('[data-sp-item="0"]')).not.toBeChecked();
    await chooseProject(page, projects.a);
    await goTo(page, "상담·지원");
    await expect(page.locator(`#sp-person option[value="${learnerId}"]`)).toHaveCount(1);
    await expect(page.locator("#sp-person")).toHaveValue("");
    await logout(page);
    await page.goto("/?view=education-support");
    await expect(page.locator("#main")).not.toContainText(learnerName);
    await expect(page.locator("#main")).not.toContainText("SYNTHETIC_VERIFIED_SUPPORT_VALUE");
    await expect(page.locator(`#sp-person option[value="${learnerId}"]`)).toHaveCount(0);
    expect(api.calls).toEqual([]);
    expect(api.peopleCalls).toEqual([]);
    expect(api.unexpected).toEqual([]);
  });
}

for (const mode of ["searchbox", "selected result", "revoked result"]) {
  test(`desktop attendance search rechecks the ${mode} during Back after switching institutions`, async ({ page }) => {
    const api = await draftService(page);
    await openDirect(page, "education-attendance");
    await expect(page.locator(`#ap-program option[value="${firstProgramId}"]`)).toHaveCount(1);
    await revealAccount(page);
    await expect(page.locator("#project-select")).toBeVisible();
    await chooseProject(page, projects.other);

    const policy = "**/rest/v1/rpc/portal_role_page_read_v5";
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const revoked = mode === "revoked result";
    await page.route(policy, async route => {
      await held;
      if (revoked) {
        await replyRolePageRead(route, { actorId: actors.a, projectId: projects.other,
          role: "operator", canManage: true, legacyWorkspace: true, blockedPages: ["education-attendance"] });
      } else await route.fallback();
    }, { times: 1 });
    const verifying = page.waitForRequest(policy);
    const back = page.goBack();
    const search = page.getByRole("searchbox");
    const result = page.locator('#admin-search-results [data-search-page="출결"]');
    const focused = mode === "searchbox" ? search : result;
    try {
      await verifying;
      await search.fill("출결");
      await expect(result).toBeVisible();
      if (mode !== "searchbox") await search.press("ArrowDown");
      await expect(focused).toBeFocused();
    } finally { release(); }
    await back;
    if (revoked) {
      await expect(page.locator("#role-page-access-gate")).toBeVisible();
      await expect(search).toHaveValue("출결");
      await expect(search).toBeFocused();
      await expect(result).toHaveCount(0);
      await expect(page.locator("#attendance-plan")).toHaveCount(0);
      expect(api.unexpected).toEqual([]);
      return;
    }
    await expect(page.locator("#attendance-plan")).toBeVisible();
    await expect(search).toHaveValue("출결");
    await expect(result).toBeVisible();
    await expect(focused).toBeFocused();
    const rechecking = page.waitForRequest(policy);
    await result.click();
    await rechecking;
    await expect(page).toHaveURL(/[?&]view=education-attendance(?:[&#]|$)/);
    await expect(page.locator("#ap-program option")).toHaveCount(1);
    await expect(page.locator("#main")).not.toContainText(learnerName);
    await expect(page.locator("#main")).not.toContainText(programName);
    expect(api.unexpected).toEqual([]);
  });
}
