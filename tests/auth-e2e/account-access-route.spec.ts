import { expect, test, type Page } from "@playwright/test";
import {
  accessFixtureIds as ids,
  loginAccessActor,
  mockAccountAccessRoutes,
} from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";

const person = (page: Page, id: string) =>
  page.locator(`[data-pw-person="${id}"]`);
async function showAccountDetails(page: Page, id: string) {
  const toggle = page.locator(`[data-aa-disclosure="${id}"]`);
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}
async function openAdvancedPermissions(page: Page) {
  const panel = page.locator("#aa-advanced-permissions");
  if (!(await panel.evaluate(element => (element as HTMLDetailsElement).open))) await panel.locator("summary").click();
  await expect(panel).toHaveJSProperty("open", true);
}
async function changeLifecycle(
  page: Page,
  id: string,
  action: "delete" | "restore",
  reason: string,
) {
  await page.locator(`[data-pw-${action}="${id}"]`).click();
  await expect(page.locator("#pw-lifecycle-save")).toBeDisabled();
  await page.locator("#pw-lifecycle-reason").fill(reason);
  await page.locator("#pw-lifecycle-confirm").check();
  await expect(page.locator("#pw-lifecycle-save")).toBeEnabled();
  await page.locator("#pw-lifecycle-save").click();
  await expect(page.locator("#pw-lifecycle-form")).toHaveCount(0);
}

for (const mobile of [false, true]) {
  const viewport = mobile ? "mobile" : "desktop";
  test(`new authenticated nonmember can request a private instructor link but cannot use internal data (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, "applicant");
    await expect(page.locator("#ae-link-form")).toBeVisible();
    await expect(page.locator(".ac-role")).toHaveText("권한 미연결");
    await expect(page.locator("#account-entry-workspace")).toContainText(
      "명부 연결과 수업 배정 후 교육일지를 작성할 수 있습니다.",
    );
    await page.locator("#ae-institution").selectOption("synthetic-hwasun");
    await page.locator("#ae-name").fill("SYNTHETIC_NEW_INSTRUCTOR");
    await page.locator("#ae-phone").fill("010-0000-0002");
    await page.locator("#ae-submit").click();
    await expect(
      page.locator(`[data-ae-request="${ids.request}"]`),
    ).toContainText("운영자 확인 대기");
    await expect(page.locator("#ae-link-form")).toHaveCount(0);
    const own = api.entryResponses
      .filter((value) => value.actorId === ids.applicant)
      .at(-1)!;
    expect(own.projects).toEqual([]);
    expect(Object.keys(own.requests[0]).sort()).toEqual(
      [
        "createdAt",
        "id",
        "name",
        "phone",
        "projectId",
        "revision",
        "status",
      ].sort(),
    );
    expect(JSON.stringify(own)).not.toContain("candidateIds");
    expect(JSON.stringify(own)).not.toContain("SYNTHETIC_APPROVED_INSTRUCTOR");
    expect(api.accounts.has(ids.applicant)).toBe(false);
    await page.goto("/?view=people-instructors");
    await expect(page.locator("#app")).not.toContainText(
      "SYNTHETIC_APPROVED_INSTRUCTOR",
    );
    await expect(
      page.locator("[data-pw-person], #pw-new, [data-tp-program]"),
    ).toHaveCount(0);
    expect(
      api.calls.filter((call) => call.kind === "accountCommand"),
    ).toHaveLength(1);
    expect(api.unexpected).toEqual([]);
  });

  test(`linked instructor sees only assigned programmes and minimum roster and loses them on revocation (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, "teacher");
    await goTo(page, "외부강사 대시보드");
    await expect(
      page.locator(`[data-tp-program="${ids.program}"]`),
    ).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
    await expect(
      page.locator(`[data-tp-learner="${ids.learner}"]`),
    ).toContainText("SYNTHETIC_ASSIGNED_LEARNER");
    await expect(page.locator("#teacher-programs-workspace")).not.toContainText(
      "SYNTHETIC_OTHER_PROGRAM",
    );
    await expect(page.locator("#teacher-programs-workspace")).not.toContainText(
      "SYNTHETIC_PRIVATE_GUARDIAN",
    );
    await expect(page.locator("#teacher-programs-workspace")).not.toContainText(
      "SYNTHETIC_PRIVATE_SUPPORT_NOTE",
    );
    const visible = api.teacherResponses.at(-1)!;
    expect(visible.programs.map((program) => program.id)).toEqual([
      ids.program,
    ]);
    expect(Object.keys(visible.programs[0].learners[0]).sort()).toEqual(
      ["enrollmentStatus", "id", "institutionNumber", "name", "status"].sort(),
    );
    await page.goto(`/?view=curriculum&program=${ids.otherProgram}`);
    // Confirm that the deep link has finished checking the signed-in actor
    // before inspecting its data or navigating away from it.
    await expect(
      page.locator(`[data-tp-program="${ids.program}"]`),
    ).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
    await expect(page.locator("#tp-refresh")).toBeEnabled();
    await expect(page.locator("#app")).not.toContainText(
      "SYNTHETIC_OTHER_PROGRAM",
    );
    await expect(
      page.locator("#operations-education, #people-workspace"),
    ).toHaveCount(0);
    await goTo(page, "외부강사 대시보드");
    // The curriculum route also displays the instructor's programmes. Wait
    // for the dashboard to open before changing the fixture's membership.
    await expect(page).toHaveURL(/[?&]view=dashboard-instructor(?:[&#]|$)/);
    const refresh = page.locator("#tp-refresh");
    await expect(refresh).toBeEnabled();
    await expect(
      page.locator(`[data-tp-program="${ids.program}"]`),
    ).toBeVisible();
    const entryReads = () =>
      api.calls.filter(call => call.kind === "entry" && call.actor === ids.teacher).length;
    const before = entryReads();
    api.revokeTeacher();
    await refresh.click();
    await expect.poll(entryReads).toBeGreaterThan(before);
    await expect(
      page.locator("[data-tp-program], [data-tp-learner]"),
    ).toHaveCount(0);
    await expect(page.locator("#app")).not.toContainText(
      "SYNTHETIC_ASSIGNED_LEARNER",
    );
    expect(
      api.calls.filter(
        (call) =>
          call.actor === ids.teacher &&
          ["peopleCommand", "operationsCommand"].includes(call.kind),
      ),
    ).toEqual([]);
    expect(api.unexpected).toEqual([]);
  });

  test(`read-only staff can inspect a permitted learner but cannot edit delete or open another category (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, "staff");
    await goTo(page, "교육생");
    await expect(person(page, ids.learner)).toContainText(
      "SYNTHETIC_ASSIGNED_LEARNER",
    );
    await expect(page.locator("#pw-new")).toBeDisabled();
    await expect(
      page.locator(`[data-pw-delete="${ids.learner}"]`),
    ).toBeDisabled();
    await page.locator("#pw-status").selectOption("all");
    await page.locator("#pw-order").selectOption("age-old");
    await expect(page.locator("[data-pw-person]").first()).toHaveAttribute(
      "data-pw-person",
      ids.inactiveLearner,
    );
    await expect(page.locator("[data-pw-person]").last()).toHaveAttribute(
      "data-pw-person",
      ids.otherLearner,
    );
    await page.locator(`[data-pw-related="${ids.learner}"]`).click();
    await expect(page.locator(".pw-related")).toContainText("열람 권한");
    await expect(page.locator(".pw-related")).not.toContainText(
      "SYNTHETIC_ASSIGNED_PROGRAM",
    );
    await page.locator("#pw-related-close").click();
    await page.locator(`[data-pw-edit="${ids.learner}"]`).click();
    await expect(page.locator("#pw-person-name")).toBeDisabled();
    await expect(
      page.locator('#pw-person-form button[type="submit"]'),
    ).toBeDisabled();
    await page.locator("#pw-person-close").click();
    await page.goto("/?view=operations-inventory");
    await expect(page.locator("#app")).not.toContainText("SYNTHETIC_LOAN_ITEM");
    await expect(
      page.locator("#oi-new-movement, #oi-new-item, #oi-new-purchase"),
    ).toHaveCount(0);
    await page.goto("/?view=people-instructors");
    await expect(page.locator("#app")).not.toContainText(
      "SYNTHETIC_APPROVED_INSTRUCTOR",
    );
    expect(
      api.calls.filter(
        (call) => call.actor === ids.staff && /Command$/.test(call.kind),
      ),
    ).toEqual([]);
    expect(api.unexpected).toEqual([]);
  });

  test(`a cross-tab sign-out fences a late assigned-programme response (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, "teacher");
    await goTo(page, "외부강사 대시보드");
    await expect(
      page.locator(`[data-tp-program="${ids.program}"]`),
    ).toBeVisible();
    const held = api.holdNextTeacherRead();
    await page.locator("#tp-refresh").click();
    await held.began;
    await page.evaluate(() => {
      const key = "sb-gbqmrsyjxdoyusfcjlna-auth-token";
      localStorage.removeItem(key);
      const channel = new BroadcastChannel(key);
      channel.postMessage({ event: "SIGNED_OUT", session: null });
      channel.close();
    });
    await expect(
      page.locator("[data-tp-program], [data-tp-learner]"),
    ).toHaveCount(0);
    held.release();
    await expect(page.locator("#app")).not.toContainText(
      "SYNTHETIC_ASSIGNED_PROGRAM",
    );
    await expect(page.locator("#app")).not.toContainText(
      "SYNTHETIC_ASSIGNED_LEARNER",
    );
    expect(api.unexpected).toEqual([]);
  });

  test(`operator approves a uniquely matched instructor and saves explicit category permissions (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page, { seedRequest: true });
    await loginAccessActor(page, "operator");
    await page.route("**/rpc/portal_account_review_overview", route => {
      expect(route.request().postDataJSON()).toEqual({ p_project_id: ids.project, p_expected_actor_id: ids.operator });
      return route.fulfill({ json: { actorId: ids.operator, projectId: ids.project, asOf: new Date().toISOString(),
        signups: 0, links: api.requests.filter(row => row.status === "pending").length,
        pages: 0, autoLinks: 0, changes: 0, activity: [] } });
    });
    await page.goto("/?view=settings-access");
    await page.locator("#aa-tab-review").click();
    await page.locator('[data-review-queue="links"]').click();
    await expect(page).toHaveURL(/reviewQueue=links/);
    const request = page.locator(`[data-aa-request="${ids.request}"]`);
    const reviewURL = page.url();
    await expect(request).toContainText("SYNTHETIC_NEW_INSTRUCTOR");
    await expect(request.locator(`[data-aa-instructor-detail="${ids.candidate}"]`)).toContainText("01000000002");
    await expect(request.locator(`[data-aa-program="${ids.otherProgram}"]`)).toContainText("SYNTHETIC_OTHER_PROGRAM");
    await expect(request.locator(`[data-aa-program="${ids.program}"]`)).toHaveCount(0);
    expect(api.calls.some(call => call.kind === "peopleRead" && call.actor === ids.operator && call.projectId === ids.project)).toBe(true);
    expect(api.calls.some(call => call.kind === "operationsRead" && call.actor === ids.operator && call.projectId === ids.project)).toBe(true);
    await expect(request.locator("[data-aa-approve]")).toBeDisabled();
    await request.locator("[data-aa-confirm]").check();
    await request.locator("[data-aa-approve]").click();
    await expect(request).toHaveCount(0);
    expect(page.url()).toBe(reviewURL);
    await page.locator("#aa-tab-people").click();
    await expect(
      page.locator(`[data-aa-account="${ids.applicant}"]`),
    ).toContainText("SYNTHETIC_NEW_INSTRUCTOR");
    expect(api.accounts.get(ids.applicant)).toMatchObject({
      kind: "instructor",
      status: "active",
      instructorId: ids.candidate,
    });
    await showAccountDetails(page, ids.staff);
    await page.locator(`[data-aa-edit="${ids.staff}"]`).click();
    await expect(
      page.locator('[data-aa-permission="learners.read"]'),
    ).toBeChecked();
    await expect(
      page.locator('[data-aa-permission="learners.write"]'),
    ).not.toBeChecked();
    await openAdvancedPermissions(page);
    await page.locator('[data-aa-group-read="교육운영"]').check();
    await expect(
      page.locator('[data-aa-permission="programs.read"]'),
    ).toBeChecked();
    await expect(
      page.locator('[data-aa-permission="enrollments.read"]'),
    ).toBeChecked();
    await page.locator('[data-aa-permission="learners.write"]').check();
    await page.locator('[data-aa-permission="learners.delete"]').check();
    await expect(
      page.locator('[data-aa-permission="documents.write"]'),
    ).toBeDisabled();
    await expect(
      page.locator('[data-aa-permission="inventory.delete"]'),
    ).toBeDisabled();
    await page.locator("#aa-account-save").click();
    await expect(page.locator("#aa-account-form")).toHaveCount(0);
    expect(api.accounts.get(ids.staff)?.permissions.learners).toEqual({
      read: true,
      write: true,
      delete: true,
    });
    expect(api.accounts.has(ids.operator)).toBe(false);
    expect(api.calls.filter(call => ["peopleCommand", "operationsCommand"].includes(call.kind))).toEqual([]);
    const commands = api.calls.filter((call) => call.kind === "accountCommand");
    expect(
      commands.map((call) => (call.command as { type: string }).type),
    ).toEqual(["approveLink", "saveAccount"]);
    await page.reload();
    await showAccountDetails(page, ids.staff);
    await expect(
      page.locator(`[data-aa-account="${ids.staff}"]`),
    ).toContainText("삭제");
    await goTo(page, "기관·조직");
    await expect(
      page.locator(`[data-org-instructor-row="${ids.instructor}"]`),
    ).toContainText("SYNTHETIC_APPROVED_INSTRUCTOR");
    await page.locator(`[data-org-instructor="${ids.instructor}"]`).click();
    await expect(page.locator("#org-related-detail")).toContainText(
      "SYNTHETIC_ASSIGNED_PROGRAM",
    );
    await expect(page.locator("#org-related-detail")).not.toContainText(
      "SYNTHETIC_OTHER_PROGRAM",
    );
    expect(api.unexpected).toEqual([]);
  });

  test(`operator previews role presets and saves only explicit customized rights without changing account kind (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, "operator");
    await page.goto("/?view=permissions");
    const settingsURL = page.url();
    await showAccountDetails(page, ids.staff);
    await page.locator(`[data-aa-edit="${ids.staff}"]`).click();
    await page.locator('[data-aa-preset="education"]').click();
    await expect(page.locator("#aa-advanced-permissions")).toHaveJSProperty("open", false);
    await expect(page.locator("#aa-permission-summary")).toContainText("교육팀");
    await expect(page.locator('[data-aa-permission="learners.write"]')).toBeChecked();
    await expect(page.locator('[data-aa-permission="learners.delete"]')).not.toBeChecked();
    await page.locator('[data-aa-preset="admin"]').click();
    await expect(page.locator("#aa-permission-summary")).toContainText("행정팀");
    await expect(page.locator('[data-aa-permission="learners.read"]')).not.toBeChecked();
    await expect(page.locator('[data-aa-permission="inventory.write"]')).toBeChecked();
    expect(api.calls.filter(call => call.kind === "accountCommand")).toEqual([]);
    await openAdvancedPermissions(page);
    await page.locator('[data-aa-permission="programs.read"]').check();
    await expect(page.locator("#aa-advanced-permissions")).toHaveJSProperty("open", true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator("#aa-account-save").click();
    await expect(page.locator("#aa-account-form")).toHaveCount(0);
    expect(api.accounts.get(ids.staff)).toMatchObject({ kind: "staff", instructorId: null, permissions: { programs: { read: true, write: false, delete: false }, learners: { read: false, write: false, delete: false }, enrollments: { read: false, write: false, delete: false }, inventory: { read: true, write: true, delete: false }, instructors: { read: true, write: false, delete: false }, documents: { read: true, write: false, delete: false } } });
    await page.reload();
    await showAccountDetails(page, ids.staff);
    await page.locator(`[data-aa-edit="${ids.staff}"]`).click();
    await expect(page.locator('[data-aa-permission="programs.read"]')).toBeChecked();
    await expect(page.locator('[data-aa-permission="inventory.write"]')).toBeChecked();
    await expect(page.locator('[data-aa-permission="learners.read"]')).not.toBeChecked();
    await page.locator("#aa-account-close").click();
    await showAccountDetails(page, ids.teacher);
    await page.locator(`[data-aa-edit="${ids.teacher}"]`).click();
    await page.locator('[data-aa-preset="instructor"]').click();
    await expect(page.locator("#aa-advanced-permissions")).toHaveJSProperty("open", false);
    await expect(page.locator('[data-aa-permission="learners.read"]')).not.toBeChecked();
    await expect(page.locator('[data-aa-permission="programs.write"]')).toBeDisabled();
    await page.locator("#aa-account-save").click();
    await expect(page.locator("#aa-account-form")).toHaveCount(0);
    expect(api.accounts.get(ids.teacher)).toMatchObject({ kind: "instructor", instructorId: ids.instructor, status: "active" });
    expect(page.url()).toBe(settingsURL);
    expect(api.calls.filter(call => ["peopleCommand", "operationsCommand"].includes(call.kind))).toEqual([]);
    expect(api.calls.filter(call => call.kind === "accountCommand").map(call => (call.command as { type: string }).type)).toEqual(["saveAccount", "saveAccount"]);
    expect(api.unexpected).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test(`operator deletes and restores records without losing history or reopening instructor access (${viewport})`, async ({
    page,
  }) => {
    test.setTimeout(45000);
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockAccountAccessRoutes(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "교육생");
    await expect(person(page, ids.learner)).toBeVisible();
    await page.locator(`[data-pw-related="${ids.learner}"]`).click();
    await expect(page.locator(".pw-related")).toContainText(
      "SYNTHETIC_ASSIGNED_PROGRAM",
    );
    await expect(page.locator(".pw-related")).not.toContainText(
      "SYNTHETIC_OTHER_PROGRAM",
    );
    await page.locator("#pw-related-close").click();
    const institutionNumber = api.operations.learners.find(
      (learner) => learner.id === ids.learner,
    )!.data.institutionNumber;
    await changeLifecycle(
      page,
      ids.learner,
      "delete",
      "SYNTHETIC_ADMINISTRATIVE_CLOSURE",
    );
    await expect(person(page, ids.learner)).toHaveCount(0);
    expect(
      api.operations.enrollments.find(
        (enrollment) => enrollment.id === ids.enrollment,
      )?.data.status,
    ).toBe("withdrawn");
    expect(api.operations.movements).toHaveLength(1);
    expect(
      api.operations.learners.find((learner) => learner.id === ids.learner)
        ?.data,
    ).toMatchObject({
      institutionNumber,
      status: "inactive",
      guardianName: "SYNTHETIC_PRIVATE_GUARDIAN",
    });
    await page.locator('[data-pw-mode="trash"]').click();
    await expect(person(page, ids.learner)).toContainText(
      "SYNTHETIC_ADMINISTRATIVE_CLOSURE",
    );
    await changeLifecycle(
      page,
      ids.learner,
      "restore",
      "SYNTHETIC_RESTORE_REQUIRES_NEW_ENROLLMENT",
    );
    await expect(person(page, ids.learner)).toHaveCount(0);
    await page.locator('[data-pw-mode="directory"]').click();
    await expect(person(page, ids.learner)).toBeVisible();
    expect(
      api.operations.enrollments.find(
        (enrollment) => enrollment.id === ids.enrollment,
      )?.data.status,
    ).toBe("withdrawn");
    await page.locator("#pw-status").selectOption("all");
    await changeLifecycle(
      page,
      ids.inactiveLearner,
      "delete",
      "SYNTHETIC_INACTIVE_ARCHIVE",
    );
    await page.locator('[data-pw-mode="trash"]').click();
    await changeLifecycle(
      page,
      ids.inactiveLearner,
      "restore",
      "SYNTHETIC_RESTORE_PREVIOUS_INACTIVE",
    );
    expect(
      api.operations.learners.find(
        (learner) => learner.id === ids.inactiveLearner,
      )?.data.status,
    ).toBe("inactive");
    await page.locator('[data-pw-mode="directory"]').click();
    await goTo(page, "강사·계약");
    await changeLifecycle(
      page,
      ids.instructor,
      "delete",
      "SYNTHETIC_TEACHER_LINK_REVOKE",
    );
    expect(api.accounts.get(ids.teacher)?.status).toBe("revoked");
    await page.locator('[data-pw-mode="trash"]').click();
    await changeLifecycle(
      page,
      ids.instructor,
      "restore",
      "SYNTHETIC_NEW_APPROVAL_REQUIRED",
    );
    expect(api.accounts.get(ids.teacher)?.status).toBe("revoked");
    expect(api.lifecycle.records.every((record) => !record.deleted)).toBe(true);
    expect(
      api.calls.filter((call) => call.kind === "lifecycleCommand"),
    ).toHaveLength(6);
    expect(api.unexpected).toEqual([]);
  });
}
