import { expect, test, type Page } from "@playwright/test";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import {
  firstProgramId,
  inventoryLoanItemId,
  login,
  mockPeopleOperations,
  projects,
  registerPerson,
} from "../people-route-fixture";

const directory = (page: Page) => page.locator("#people-workspace");
const person = (page: Page, id: string) =>
  page.locator(`[data-pw-person="${id}"]`);
const program = (page: Page) =>
  page.locator(`[data-oe-program="${firstProgramId}"]`);
async function savePerson(page: Page) {
  await page.locator('#pw-person-form button[type="submit"]').click();
  await expect(page.locator("#pw-person-form")).toHaveCount(0);
}
async function addField(page: Page, label: string) {
  await page.locator('[data-pw-mode="fields"]').click();
  await page.locator("#pw-field-new").click();
  await page.locator("#pw-field-label").fill(label);
  await page.locator('#pw-field-form button[type="submit"]').click();
  await expect(page.locator("[data-pw-field]")).toContainText(label);
  const id = (await page
    .locator("[data-pw-field]")
    .getAttribute("data-pw-field"))!;
  await page.locator('[data-pw-mode="directory"]').click();
  return id;
}

for (const mobile of [false, true]) {
  const viewport = mobile ? "mobile" : "desktop";
  test(`actual instructor route saves rich fields and renamed custom labels, and refreshes linked programme names (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=account");
    await login(page);
    await goTo(page, "강사·계약");
    await expect(page.locator("#pw-new")).toBeEnabled();
    const fieldId = await addField(page, "SYNTHETIC 활동기록");
    await page.locator("#pw-new").click();
    await page.locator("#pw-person-name").fill("SYNTHETIC_INSTRUCTOR");
    await page.locator("#pw-person-phone").fill("01000000000");
    await page.locator("#pw-person-email").fill("instructor@example.invalid");
    await page.locator("#pw-person-specialty").fill("SYNTHETIC_SPECIALTY");
    await page
      .locator("#pw-person-qualifications")
      .fill("SYNTHETIC_QUALIFICATION");
    await page.locator("#pw-person-engagementType").selectOption("external");
    await page.locator("#pw-person-startDate").fill("2026-09-01");
    await page
      .locator(`[data-pw-extra="${fieldId}"]`)
      .fill("SYNTHETIC_CUSTOM_VALUE");
    await savePerson(page);
    const instructorId = (await page
      .locator("[data-pw-person]")
      .getAttribute("data-pw-person"))!;
    await page.locator(`[data-pw-edit="${instructorId}"]`).click();
    await expect(page.locator("#pw-assignment-program")).toBeEnabled();
    await page.locator("#pw-assignment-program").selectOption(firstProgramId);
    await page
      .getByRole("button", { name: "프로그램 강사 연결 저장", exact: true })
      .click();
    await expect(person(page, instructorId)).toContainText("프로그램 1개 연결");
    await goTo(page, "교육과정");
    await expect(program(page)).toContainText("SYNTHETIC_INSTRUCTOR");
    await goTo(page, "강사·계약");
    await page.locator(`[data-pw-edit="${instructorId}"]`).click();
    await page.locator("#pw-person-name").fill("SYNTHETIC_INSTRUCTOR_RENAMED");
    await savePerson(page);
    await goTo(page, "시간표");
    await expect(program(page)).toContainText("SYNTHETIC_INSTRUCTOR_RENAMED");
    await page.reload();
    await chooseProject(page, projects.a);
    await goTo(page, "강사·계약");
    await expect(person(page, instructorId)).toContainText(
      "SYNTHETIC_INSTRUCTOR_RENAMED",
    );
    await page.locator('[data-pw-mode="fields"]').click();
    await page.locator(`[data-pw-field-edit="${fieldId}"]`).click();
    await page.locator("#pw-field-label").fill("SYNTHETIC 변경한 항목명");
    await page.locator('#pw-field-form button[type="submit"]').click();
    await expect(page.locator(`[data-pw-field="${fieldId}"]`)).toContainText(
      "SYNTHETIC 변경한 항목명",
    );
    await page.locator('[data-pw-mode="directory"]').click();
    await page.locator(`[data-pw-edit="${instructorId}"]`).click();
    await expect(page.locator("#pw-person-email")).toHaveValue(
      "instructor@example.invalid",
    );
    await expect(page.locator("#pw-person-qualifications")).toHaveValue(
      "SYNTHETIC_QUALIFICATION",
    );
    await expect(
      page.getByLabel("SYNTHETIC 변경한 항목명", { exact: true }),
    ).toHaveValue("SYNTHETIC_CUSTOM_VALUE");
    expect(api.peopleCalls.map((call) => call.command.type)).toEqual([
      "saveField",
      "savePerson",
      "assignInstructor",
      "savePerson",
      "saveField",
    ]);
    expect(api.calls).toEqual([]);
    expect(api.unexpected).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
  });

  test(`actual learner route preserves added details and shares edited identities with enrollment and inventory selectors (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=account");
    await login(page);
    await goTo(page, "교육생");
    await expect(page.locator("#pw-new")).toBeEnabled();
    await page.locator("#pw-new").click();
    await page.locator("#pw-person-name").fill("SYNTHETIC_LEARNER");
    await page.locator("#pw-person-phone").fill("01000000001");
    await page.locator("#pw-person-email").fill("learner@example.invalid");
    await page.locator("#pw-person-birthDate").fill("2000-01-02");
    await page.locator("#pw-person-address").fill("SYNTHETIC_ADDRESS");
    await page.locator("#pw-person-guardianName").fill("SYNTHETIC_GUARDIAN");
    await page.locator("#pw-person-guardianPhone").fill("01000000002");
    await page
      .locator("#pw-person-guardianRelationship")
      .fill("SYNTHETIC_RELATIONSHIP");
    await page.locator("#pw-person-startDate").fill("2026-09-01");
    await page.locator("#pw-person-endDate").fill("2026-12-31");
    await savePerson(page);
    const learnerId = (await page
        .locator("[data-pw-person]")
        .getAttribute("data-pw-person"))!,
      institutionNumber = api.snapshots.get(projects.a)!.learners[0].data
        .institutionNumber;
    await goTo(page, "수강배정");
    await expect(page.locator("#oe-new")).toBeEnabled();
    await page.locator("#oe-new").click();
    await page
      .locator('#oe-edit-form [name="learnerId"]')
      .selectOption(learnerId);
    await page
      .locator('#oe-edit-form [name="programId"]')
      .selectOption(firstProgramId);
    await page.getByRole("button", { name: "등록 저장", exact: true }).click();
    await expect(page.locator("[data-oe-enrollment]")).toContainText(
      "SYNTHETIC_LEARNER",
    );
    // Returns list actual borrowers, rather than every learner in the roster.
    // The synthetic existing loan preserves the immutable learner association.
    api.seedInventoryLoan(learnerId);
    await goTo(page, "구매·물품");
    await expect(page.locator("#oi-new-movement")).toBeEnabled();
    await page.locator("#oi-new-movement").click();
    await page.locator("#oi-movement-form").getByRole("combobox", { name: "물품", exact: true }).selectOption(inventoryLoanItemId);
    await expect(
      page.locator("#oi-movement-form").getByRole("combobox", { name: "수령인", exact: true }).locator(`option[value="${learnerId}"]`),
    ).toHaveText(`SYNTHETIC_LEARNER · ${institutionNumber} · 미반납 1`);
    await page.locator("#oi-movement-form").getByRole("button", { name: "닫기", exact: true }).click();
    await goTo(page, "교육생");
    await page.locator(`[data-pw-edit="${learnerId}"]`).click();
    await expect(page.locator("#pw-person-address")).toHaveValue(
      "SYNTHETIC_ADDRESS",
    );
    await expect(page.locator("#pw-person-birthDate")).toHaveValue(
      "2000-01-02",
    );
    await page.locator("#pw-person-name").fill("SYNTHETIC_LEARNER_RENAMED");
    await page
      .locator("#pw-person-guardianName")
      .fill("SYNTHETIC_GUARDIAN_UPDATED");
    await savePerson(page);
    await page.reload();
    await chooseProject(page, projects.a);
    await goTo(page, "교육생");
    await expect(person(page, learnerId)).toContainText(
      "SYNTHETIC_GUARDIAN_UPDATED",
    );
    await expect(person(page, learnerId)).toContainText(institutionNumber);
    await goTo(page, "수강배정");
    await expect(page.locator("[data-oe-enrollment]")).toContainText(
      "SYNTHETIC_LEARNER_RENAMED",
    );
    await goTo(page, "구매·물품");
    await page.locator("#oi-new-movement").click();
    await page.locator("#oi-movement-form").getByRole("combobox", { name: "물품", exact: true }).selectOption(inventoryLoanItemId);
    await expect(
      page.locator("#oi-movement-form").getByRole("combobox", { name: "수령인", exact: true }).locator(`option[value="${learnerId}"]`),
    ).toHaveText(`SYNTHETIC_LEARNER_RENAMED · ${institutionNumber} · 미반납 1`);
    const inventoryReads = api.reads.filter(read => read.kind === "inventory");
    expect(inventoryReads.length).toBeGreaterThanOrEqual(2);
    expect(inventoryReads.every(read => read.projectId === projects.a)).toBe(true);
    expect(api.snapshots.get(projects.a)!.learners).toHaveLength(1);
    expect(api.peopleCalls[1].command).toMatchObject({
      type: "savePerson",
      expectedRevision: 1,
      expectedBaseRevision: 1,
    });
    expect(api.unexpected).toEqual([]);
  });

  test(`actual cross-tab sign-out rejects late private directory reads and clears unsaved details (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=account");
    await login(page);
    await goTo(page, "강사·계약");
    const instructorId = await registerPerson(
      page,
      "SYNTHETIC_OLD_ACTOR_INSTRUCTOR",
    );
    await page.locator(`[data-pw-edit="${instructorId}"]`).click();
    await page
      .locator("#pw-person-email")
      .fill("private-unsaved@example.invalid");
    const held = api.holdNextPeopleRead(projects.a);
    await page.locator("#pw-refresh").click();
    await held.began;
    // This is the same event Supabase delivers when another tab signs out.
    // Ordinary page navigation intentionally waits for an in-flight read.
    await page.evaluate(() => {
      const key = "sb-gbqmrsyjxdoyusfcjlna-auth-token";
      localStorage.removeItem(key);
      const channel = new BroadcastChannel(key);
      channel.postMessage({ event: "SIGNED_OUT", session: null });
      channel.close();
    });
    await expect(
      page.locator("[data-pw-person], #pw-person-form, #pw-new"),
    ).toHaveCount(0);
    await expect(directory(page)).not.toContainText(
      "SYNTHETIC_OLD_ACTOR_INSTRUCTOR",
    );
    held.release();
    await directory(page).locator('[data-go="내 계정"]').click();
    await login(page, "b");
    await goTo(page, "강사·계약");
    await expect(page.locator("#pw-new")).toBeEnabled();
    await expect(page.locator("[data-pw-person], #pw-person-form")).toHaveCount(
      0,
    );
    await expect(directory(page)).not.toContainText(
      "SYNTHETIC_OLD_ACTOR_INSTRUCTOR",
    );
    await expect(
      page.locator('input[value="private-unsaved@example.invalid"]'),
    ).toHaveCount(0);
    expect(api.unexpected).toEqual([]);
  });

  test(`actual public routes gate private counts and revoked access removes directory drafts (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=people-instructors");
    await expect(directory(page)).toContainText(
      /로그인과 현재 프로젝트(?:의)? 운영 권한/,
    );
    await expect(
      page.locator("[data-pw-person], #pw-new, .pw-list-heading"),
    ).toHaveCount(0);
    await directory(page).locator('[data-go="내 계정"]').click();
    await expect(page).toHaveURL(/view=account/);
    await login(page);
    await goTo(page, "교육생");
    const learnerId = await registerPerson(
      page,
      "SYNTHETIC_REVOKED_PRIVATE_NAME",
    );
    await page.locator(`[data-pw-edit="${learnerId}"]`).click();
    await page
      .locator("#pw-person-notes")
      .fill("SYNTHETIC_REVOKED_PRIVATE_NOTE");
    api.deny();
    await page.locator("#pw-refresh").click();
    await expect(
      page.locator(
        "[data-pw-person], #pw-person-form, #pw-new, .pw-list-heading",
      ),
    ).toHaveCount(0);
    await expect(directory(page)).not.toContainText(
      "SYNTHETIC_REVOKED_PRIVATE_NAME",
    );
    await expect(directory(page)).not.toContainText(
      "SYNTHETIC_REVOKED_PRIVATE_NOTE",
    );
    await directory(page).locator('[data-go="내 계정"]').click();
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    await goTo(page, "교육생");
    await expect(
      page.locator("[data-pw-person], #pw-new, .pw-list-heading"),
    ).toHaveCount(0);
    expect(api.unexpected).toEqual([]);
  });
}
