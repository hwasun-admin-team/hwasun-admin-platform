import { expect, test, type Page } from "@playwright/test";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import {
  firstProgramId,
  login,
  mockPeopleOperations,
  projects,
  registerPerson,
} from "../people-route-fixture";

async function readyPrograms(page: Page) {
  await expect(
    page.locator(
      "#operations-education [data-oe-program]:not([data-source-preview])",
    ),
  ).toHaveCount(37);
}
const firstProgram = (page: Page) =>
  page.locator(`[data-oe-program="${firstProgramId}"]`);

for (const mobile of [false, true]) {
  test(`actual education route edits persist across reload and share enrollment totals with the timetable (${mobile ? "mobile" : "desktop"})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=account");
    await login(page);
    await goTo(page, "교육과정");
    await readyPrograms(page);
    await firstProgram(page)
      .getByRole("button", { name: "수정", exact: true })
      .click();
    await page
      .locator('#oe-edit-form [name="title"]')
      .fill("SYNTHETIC_ROUTE_EDIT");
    await page
      .locator('#oe-edit-form [name="room"]')
      .fill("SYNTHETIC_ROUTE_ROOM");
    await page.locator('#oe-edit-form [name="capacity"]').fill("4");
    await page.getByRole("button", { name: "수정 저장", exact: true }).click();
    await expect(firstProgram(page)).toContainText("SYNTHETIC_ROUTE_EDIT");
    await page.reload();
    await chooseProject(page, projects.a);
    await goTo(page, "교육과정");
    await readyPrograms(page);
    await expect(firstProgram(page)).toContainText("SYNTHETIC_ROUTE_EDIT");
    await goTo(page, "교육생");
    const learnerId = await registerPerson(page, "SYNTHETIC_ROUTE_LEARNER");
    await goTo(page, "수강배정");
    await expect(page.locator("#oe-new")).toBeEnabled();
    await page.locator("#oe-new").click();
    await page
      .locator('#oe-edit-form [name="learnerId"]')
      .selectOption(learnerId!);
    await page
      .locator('#oe-edit-form [name="programId"]')
      .selectOption(firstProgramId);
    await page.getByRole("button", { name: "등록 저장", exact: true }).click();
    await expect(page.locator(".oe-learner-courses")).toContainText(
      "SYNTHETIC_ROUTE_LEARNER",
    );
    await goTo(page, "시간표");
    await expect(firstProgram(page)).toContainText("SYNTHETIC_ROUTE_ROOM");
    await expect(firstProgram(page)).toContainText("1 / 4");
    expect(
      api.calls
        .filter((call) => call.command.type === "save")
        .map((call) => call.command.type === "save" && call.command.entity),
    ).toEqual(["program", "enrollment"]);
    expect(api.peopleCalls.map((call) => call.command.type)).toEqual([
      "savePerson",
    ]);
    expect(api.calls[0].command).toMatchObject({ expectedRevision: 1 });
    expect(api.unexpected).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
  });

  test(`actual project and identity switches clear private education drafts (${mobile ? "mobile" : "desktop"})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=account");
    await login(page);
    await goTo(page, "교육생");
    const learnerId = await registerPerson(page, "SYNTHETIC_SAVED_LEARNER");
    await page.locator(`[data-pw-edit="${learnerId}"]`).click();
    await page
      .locator("#pw-person-name")
      .fill("SYNTHETIC_UNSAVED_PRIVATE_DRAFT");
    await chooseProject(page, projects.other);
    await goTo(page, "교육생");
    await expect(page.locator("#pw-new")).toBeEnabled();
    await expect(page.locator("[data-pw-person]")).toHaveCount(0);
    await expect(page.locator("#pw-person-form")).toHaveCount(0);
    await expect(page.locator("#main")).not.toContainText(
      "SYNTHETIC_UNSAVED_PRIVATE_DRAFT",
    );
    await chooseProject(page, projects.a);
    await goTo(page, "교육생");
    await expect(page.locator("[data-pw-person]")).toContainText(
      "SYNTHETIC_SAVED_LEARNER",
    );
    await expect(page.locator("#pw-person-form")).toHaveCount(0);
    await page.locator("#pw-new").click();
    await page.locator("#pw-person-name").fill("SYNTHETIC_OTHER_PRIVATE_DRAFT");
    await revealAccount(page);
    await page.getByRole("button", { name: "로그아웃 (상단 메뉴)", exact: true }).click();
    await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
    await login(page, "b");
    await goTo(page, "교육생");
    await expect(page.locator("#pw-new")).toBeEnabled();
    await expect(page.locator("[data-pw-person]")).toHaveCount(0);
    await expect(page.locator("#pw-person-form")).toHaveCount(0);
    await expect(page.locator("#main")).not.toContainText(
      "SYNTHETIC_OTHER_PRIVATE_DRAFT",
    );
    expect(api.unexpected).toEqual([]);
  });

  test(`actual anonymous education repaint keeps login navigation and removes the redundant sidebar label (${mobile ? "mobile" : "desktop"})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=curriculum");
    await expect(page.locator("[data-source-preview=true]")).toHaveCount(37);
    await expect(page.locator(".admin-workspace-label")).toHaveCount(0);
    await page.locator("#oe-search").fill("바리 스타");
    await expect(page.locator("[data-oe-program]")).toHaveCount(1);
    await page.locator('#operations-education [data-go="내 계정"]').click();
    await expect(page).toHaveURL(/view=account/);
    await expect(page.locator("#login-form")).toBeVisible();
    expect(api.unexpected).toEqual([]);
  });

  test(`actual operating-access revocation hides names and discards pending drafts (${mobile ? "mobile" : "desktop"})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockPeopleOperations(page);
    await page.goto("/?view=account");
    await login(page);
    await goTo(page, "교육생");
    await expect(page.locator("#pw-new")).toBeEnabled();
    await page.locator("#pw-new").click();
    await page
      .locator("#pw-person-name")
      .fill("SYNTHETIC_ACCESS_REVOKED_DRAFT");
    api.deny();
    await page.locator("#pw-refresh").click();
    await expect(page.locator("#pw-person-form")).toHaveCount(0);
    await expect(page.locator("#people-workspace")).not.toContainText(
      "SYNTHETIC_ACCESS_REVOKED_DRAFT",
    );
    await expect(page.locator("#pw-new")).toHaveCount(0);
    await expect(page.locator("#people-workspace")).toContainText("운영 권한");
    expect(api.unexpected).toEqual([]);
  });
}
