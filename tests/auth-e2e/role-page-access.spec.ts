import { expect, test, type Page } from "@playwright/test";
import { catalog } from "../../src/administration-catalog";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo } from "../ui-navigation";

test.setTimeout(90000);
const roleChoice = (page: Page, view: string, mode: "all" | "limited" | "individual" | "blocked") =>
  page.locator(`[data-rp-page="${view}"][value="${mode}"]`);
async function openMenuSettings(page: Page) {
  await page.locator("#aa-tab-menus").click();
  await expect(page.locator("#aa-tab-menus")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-tab-pages")).toHaveAccessibleName("역할별 기본 메뉴");
  await expect(page.locator("#aa-tab-pages")).toHaveAttribute("aria-selected", "true");
}
const dataReads = (api: Awaited<ReturnType<ReturnType<typeof rolePageRouteService>["attach"]>>) =>
  api.calls.filter(call => ["peopleRead", "operationsRead", "inventoryRead", "teacher"].includes(call.kind)).length;

for (const mobile of [false, true]) test.describe(mobile ? "mobile" : "desktop", () => {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  test.use({ viewport, isMobile: mobile, hasTouch: mobile });

  test("role settings save an assigned role and enforce page visibility before restoring the actual workspace", async ({ page, browser, baseURL }) => {
    const service = rolePageRouteService("staff"), admin = await service.attach(page);
    const originalRights = structuredClone(admin.accounts.get(ids.staff)!.permissions);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    await expect(page.locator("#aa-tab-people")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#aa-panel-people")).toBeVisible();
    await expect(page.locator("#aa-panel-pages")).not.toBeVisible();
    const disclosure = page.locator(`[data-aa-disclosure="${ids.staff}"]`);
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await disclosure.click();
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await page.locator(`[data-aa-page-role="${ids.staff}"]`).selectOption("education");
    await page.locator(`[data-aa-save-page-role="${ids.staff}"]`).click();
    await expect.poll(() => service.revision).toBe(2);
    await expect(page.locator(`[data-aa-page-role="${ids.staff}"]`)).toBeEnabled();
    await expect(page.locator(`[data-aa-save-page-role="${ids.staff}"]`)).toBeDisabled();
    expect(service.commands[0]).toMatchObject({ actorId: ids.operator, projectId: ids.project,
      command: { type: "assignPageRole", userId: ids.staff, role: "education", expectedRevision: 1, expectedAccountRevision: 1 } });
    await openMenuSettings(page);
    await expect(page.locator("#aa-panel-people")).not.toBeVisible();
    await page.locator("#rp-role").selectOption("education");
    await expect(page.locator('[data-rp-fixed="account"]')).toContainText("항상 허용");
    await expect(page.locator('[data-rp-page="account"]')).toHaveCount(0);
    await expect(roleChoice(page, "education-programs", "limited")).toBeChecked();
    await roleChoice(page, "education-programs", "individual").check();
    await page.locator("#rp-save").click();
    await expect.poll(() => service.revision).toBe(3);
    await expect(page.locator("#rp-role")).toBeEnabled();
    await expect(page.locator("#rp-save")).toBeDisabled();
    expect(service.revision).toBe(3);
    expect(service.policies.get("education")).not.toContain("education-programs");
    expect(service.policies.get("instructor")).toBeNull();
    expect(service.commands[1]).toMatchObject({ actorId: ids.operator, projectId: ids.project,
      command: { type: "saveRolePages", role: "education", expectedRevision: 2 } });
    await page.locator("#aa-tab-people").click();
    if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.click();
    await expect(page.locator(`[data-aa-page-role="${ids.staff}"]`)).toHaveValue("education");
    expect(admin.accounts.get(ids.staff)!.permissions).toEqual(originalRights);

    const context = await browser.newContext({ baseURL, viewport, isMobile: mobile, hasTouch: mobile });
    const target = await context.newPage(), staff = await service.attach(target);
    try {
      await loginAccessActor(target, "staff");
      await goTo(target, "시간표");
      // Navigation checks the staff policy asynchronously before mounting the permitted ledger.
      await expect(target.getByRole("region", { name: "시간표 공동 원장" }).locator(".oe-scope-note")).toBeVisible();
      const toggle = target.locator("#admin-menu-toggle");
      if (mobile) { await toggle.click(); await expect(toggle).toHaveAttribute("aria-expanded", "true"); }
      await expect(target.locator('#admin-sidebar [data-go="시간표"]').first()).toBeVisible();
      await expect(target.locator('#admin-sidebar [data-go="교육과정"]')).toHaveCount(0);
      if (mobile) {
        const picker = target.locator("#admin-sidebar #workspace-route");
        await expect(picker).toBeVisible();
        await expect(picker.locator('option[value="교육과정"]')).toHaveCount(0);
        await expect(picker.locator('option[value="시간표"]')).toHaveCount(1);
        await toggle.click();
        await expect(picker).toBeHidden();
      } else {
        await target.locator("#admin-menu-search").fill("교육과정");
        await expect(target.locator("#admin-menu-search")).toHaveAttribute("aria-expanded", "true");
        await expect(target.locator('#admin-search-results [data-search-page="교육과정"]')).toHaveCount(0);
        await target.locator("#admin-menu-search").fill("");
      }
      for (const view of ["education-programs", "curriculum"]) {
        const before = dataReads(staff);
        await target.goto("/?view=" + view);
        await expect(target.locator("#role-page-access-gate")).toBeVisible();
        expect(new URL(target.url()).searchParams.get("view")).toBe(view);
        await expect(target.locator("#operations-education")).toHaveCount(0);
        await expect(target.locator("body")).not.toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
        expect(dataReads(staff)).toBe(before);
      }
      await openMenuSettings(page);
      await page.locator("#rp-role").selectOption("education");
      await roleChoice(page, "education-programs", "all").check();
      await page.locator("#rp-save").click();
      await expect.poll(() => service.revision).toBe(4);
      await expect(page.locator("#rp-role")).toBeEnabled();
      await expect(page.locator("#rp-save")).toBeDisabled();
      expect(service.revision).toBe(4);
      await target.locator("#role-page-retry").click();
      await expect(target.locator("#role-page-access-gate")).toHaveCount(0);
      await expect(target.locator("#operations-education")).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
      expect(staff.accounts.get(ids.staff)!.permissions).toEqual(originalRights);
      expect(service.commands.map(call => call.command.type)).toEqual(["assignPageRole", "saveRolePages", "saveRolePages"]);
      expect(staff.blocked).toEqual([]); expect(staff.unexpected).toEqual([]);
    } finally { await context.close(); }
    expect(admin.blocked).toEqual([]); expect(admin.unexpected).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });

  test("individual pages supplement the role, show a purple check and can be revoked without changing other people", async ({ page, browser, baseURL }) => {
    const service = rolePageRouteService(), manager = await service.attach(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    await openMenuSettings(page);
    await page.locator("#aa-tab-personal").click();
    await expect(page).toHaveURL(/permissionTab=personal/);
    await expect(page.locator("#aa-tab-personal")).toHaveAccessibleName("개인별 추가 메뉴");
    await page.getByLabel("이름", { exact: true }).selectOption(ids.staff);
    await expect(page.locator("#rp-person-current-role")).toContainText("교육팀");
    await expect(page.locator("#rp-person-role")).toHaveValue("education");
    const inherited = page.locator('[data-rp-person-page="education-programs"]');
    const addition = page.locator('#aa-panel-personal [data-rp-person-page="operations-meetings"]');
    const save = page.locator("#rp-person-save");
    await expect(inherited).toBeChecked();
    await expect(inherited).toBeDisabled();
    await expect(addition).not.toBeChecked();
    const rights = structuredClone(manager.accounts.get(ids.staff)!.permissions);
    await addition.check();
    await expect(addition.locator("xpath=ancestor::label")).toContainText("추가 예정");
    const [extraColor, baseColor] = await Promise.all([addition, inherited].map(field => field.evaluate(el => getComputedStyle(el).accentColor)));
    const color = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(extraColor);
    expect(color, "personal additions have a distinct purple check").not.toBeNull();
    expect(Number(color![1])).toBeGreaterThan(Number(color![2]));
    expect(Number(color![3])).toBeGreaterThan(Number(color![1]));
    expect(extraColor).not.toBe(baseColor);
    await save.click();
    await expect.poll(() => service.extras.get(ids.staff)).toEqual(["operations-meetings"]);
    await expect(save).toBeDisabled();
    await page.reload();
    await page.locator("#rp-person").selectOption(ids.staff);
    await expect(addition).toBeChecked();
    await expect(addition.locator("xpath=ancestor::label")).toContainText("개인 추가");
    await page.locator("#rp-person").selectOption(ids.teacher);
    await expect(page.locator('[data-rp-person-page="operations-meetings"]:checked')).toHaveCount(0);
    expect(service.extras.has(ids.teacher)).toBe(false);
    const context = await browser.newContext({ baseURL, viewport, isMobile: mobile, hasTouch: mobile });
    const staff = await context.newPage(), staffApi = await service.attach(staff);
    try {
      await loginAccessActor(staff, "staff");
      await staff.goto("/?view=operations-meetings");
      await expect(staff.getByRole("region", { name: "회의 관리" })).toContainText("조회 전용");
      await expect(staff.locator("#meeting-workspace")).toHaveCount(0);
      await page.locator("#rp-person").selectOption(ids.staff);
      await addition.uncheck();
      await save.click();
      await expect.poll(() => service.extras.get(ids.staff)).toEqual([]);
      await staff.reload();
      await expect(staff.locator("#role-page-access-gate")).toBeVisible();
      await expect(staff.locator("#meeting-workspace")).toHaveCount(0);
      await page.reload();
      await page.locator("#rp-person").selectOption(ids.staff);
      await expect(addition).not.toBeChecked();
      await expect(inherited).toBeChecked();
      expect(manager.accounts.get(ids.staff)!.permissions).toEqual(rights);
      expect(service.commands.map(call => call.command)).toEqual([
        { type: "savePersonPages", userId: ids.staff, extraPages: ["operations-meetings"], expectedRevision: 1, expectedAccountRevision: 1 },
        { type: "savePersonPages", userId: ids.staff, extraPages: [], expectedRevision: 2, expectedAccountRevision: 1 },
      ]);
      expect(staffApi.blocked).toEqual([]); expect(staffApi.unexpected).toEqual([]);
    } finally { await context.close(); }
    expect(manager.blocked).toEqual([]); expect(manager.unexpected).toEqual([]);
  });

  test("a manager grants an excluded page to one staff member from the role table and can revoke its read-only view", async ({ page, browser, baseURL }) => {
    const service = rolePageRouteService("education", true), manager = await service.attach(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    await openMenuSettings(page);
    await page.locator("#rp-role").selectOption("education");
    const settings = page.locator('[data-rp-section="settings"]');
    await expect(roleChoice(page, "settings-access", "individual")).toBeChecked();
    await settings.locator('[data-rp-customize-page="settings-access"]').click();
    await expect(page.locator("#aa-tab-personal")).toHaveAttribute("aria-selected", "true");
    await page.locator("#rp-person").selectOption(ids.staff);
    const addition = page.locator('[data-rp-person-page="settings-access"]');
    await expect(addition).toBeEnabled();
    await addition.check();
    await expect(addition.locator("xpath=ancestor::label")).toHaveClass(/rp-extra-selected/);
    await page.locator("#rp-person-save").click();
    await expect.poll(() => service.extras.get(ids.staff)).toEqual(["settings-access"]);
    await expect(page.locator("#rp-person-save")).toBeDisabled();
    expect(service.policies.get("education")).toBeNull();
    expect(service.extras.get(ids.applicant)).toBeUndefined();

    const options = { baseURL, viewport, isMobile: mobile, hasTouch: mobile };
    const recipientContext = await browser.newContext(options), otherContext = await browser.newContext(options);
    try {
      const recipient = await recipientContext.newPage(), peer = await otherContext.newPage();
      const recipientApi = await service.attach(recipient), peerApi = await service.attach(peer);
      const unrelatedCalls: string[] = [];
      for (const member of [recipient, peer]) member.on("request", request => {
        const path = new URL(request.url()).pathname;
        const adminOrLedgerRpc = /^\/rest\/v1\/rpc\/portal_(?:account_admin|operator_admin|people_(?:lifecycle_)?read|operations_read|inventory_(?:field_)?read|.*_command)(?:_v\d+)?$/;
        const projectRecords = /^\/rest\/v1\/portal_(?:tasks|documents|document_versions|reviews|feedback|decisions|replies)$/;
        if (adminOrLedgerRpc.test(path) || projectRecords.test(path)) unrelatedCalls.push(path);
      });
      await loginAccessActor(recipient, "staff");
      await loginAccessActor(peer, "applicant");
      if (mobile) await recipient.locator("#admin-menu-toggle").click();
      const menu = recipient.locator('#admin-sidebar [data-go="사용자·권한"]').first();
      await expect(menu).toBeVisible();
      await menu.click();
      const scope = recipient.locator("#personal-page-scope");
      await expect(scope.getByRole("heading", { level: 1, name: "사용자·권한" })).toBeVisible();
      await expect(scope.locator('[data-personal-view="settings-access"]')).toBeVisible();
      await expect(scope).toContainText("교육팀");
      await expect(recipient.locator("#role-page-access-workspace, #aa-person-form")).toHaveCount(0);
      await recipient.goto("/?view=settings-access");
      await expect(scope).toBeVisible();
      await peer.goto("/?view=settings-access");
      await expect(peer.locator("#role-page-access-gate")).toBeVisible();
      expect(service.reads.some(read => read.actorId === ids.applicant && read.role === "education")).toBe(true);
      await expect(peer.locator('#admin-sidebar [data-go="사용자·권한"], #personal-page-scope, #role-page-access-workspace')).toHaveCount(0);
      await addition.uncheck();
      await page.locator("#rp-person-save").click();
      await expect.poll(() => service.extras.get(ids.staff)).toEqual([]);
      await recipient.reload();
      await expect(recipient.locator("#role-page-access-gate")).toBeVisible();
      await expect(recipient.locator('#admin-sidebar [data-go="사용자·권한"], #personal-page-scope')).toHaveCount(0);
      expect(unrelatedCalls).toEqual([]);
      expect(recipientApi.unexpected).toEqual([]); expect(peerApi.unexpected).toEqual([]);
    } finally { await recipientContext.close(); await otherContext.close(); }
    expect(manager.unexpected).toEqual([]);
  });

  test("a role-wide page grant includes both education staff, keeps instructors separate, and preserves personal access after revocation", async ({ page, browser, baseURL }) => {
    const service = rolePageRouteService("education", true);
    service.extras.set(ids.staff, ["settings-access"]);
    const manager = await service.attach(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    await openMenuSettings(page);
    await page.locator("#rp-role").selectOption("education");
    await expect(roleChoice(page, "settings-access", "individual")).toBeChecked();
    await roleChoice(page, "settings-access", "all").check();
    await page.locator("#rp-save").click();
    await expect.poll(() => service.revision).toBe(2);
    await expect(page.locator("#rp-save")).toBeDisabled();
    expect(service.commands[0].command).toMatchObject({ type: "saveRolePages", role: "education", roleExceptionPages: ["settings-access"] });

    const accounts = ["staff", "applicant", "teacher"] as const;
    const contexts = await Promise.all(accounts.map(() => browser.newContext({ baseURL, viewport, isMobile: mobile, hasTouch: mobile })));
    try {
      const sessions = await Promise.all(contexts.map(async (context, index) => {
        const member = await context.newPage();
        const api = await service.attach(member);
        await loginAccessActor(member, accounts[index]);
        await member.goto("/?view=settings-access");
        return { member, api };
      }));
      const [individual, peer, instructor] = sessions;
      for (const { member } of [individual, peer]) {
        const rolePage = member.locator('#personal-page-scope [data-page-source="role"][data-personal-view="settings-access"]');
        await expect(rolePage).toHaveText("사용자·권한");
        await expect(member.locator('#personal-page-scope [data-page-source="personal"][data-personal-view="settings-access"]')).toHaveCount(0);
        await expect(member.locator('#admin-sidebar [data-go="사용자·권한"]').first()).toBeAttached();
        await expect(member.locator("#role-page-access-workspace")).toHaveCount(0);
      }
      await expect(instructor.member.locator("#role-page-access-gate")).toBeVisible();
      await expect(instructor.member.locator('#admin-sidebar [data-go="사용자·권한"]')).toHaveCount(0);

      await roleChoice(page, "settings-access", "individual").check();
      await page.locator("#rp-save").click();
      await expect.poll(() => service.revision).toBe(3);
      await Promise.all(sessions.map(({ member }) => member.reload()));
      const individualExtra = individual.member.locator('#personal-page-scope [data-page-source="personal"][data-personal-view="settings-access"]');
      await expect(individualExtra).toHaveText("사용자·권한");
      for (const { member } of [peer, instructor]) {
        await expect(member.locator("#role-page-access-gate")).toBeVisible();
        await expect(member.locator('#admin-sidebar [data-go="사용자·권한"]')).toHaveCount(0);
      }
      expect(service.commands[1].command).toMatchObject({ type: "saveRolePages", role: "education", roleExceptionPages: [] });
      expect(service.extras.get(ids.staff)).toEqual(["settings-access"]);
      for (const { api } of sessions) {
        const protectedReads = ["admin", "peopleRead", "operationsRead", "inventoryRead", "lifecycleRead"];
        expect(api.calls.filter(call => protectedReads.includes(call.kind) || call.kind.endsWith("Command"))).toEqual([]);
        expect(api.unexpected).toEqual([]);
        expect(api.blocked).toEqual([]);
      }
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
    expect(manager.unexpected).toEqual([]);
  });

  test("a role block overrides a personal grant and unblocking restores only independent access", async ({ page, browser, baseURL }) => {
    const view = "settings-access";
    const service = rolePageRouteService("education", true);
    service.extras.set(ids.staff, [view]);
    service.extras.set(ids.teacher, [view]);
    const admin = await service.attach(page);
    await loginAccessActor(page, "operator");
    await goTo(page, "사용자·권한");
    await openMenuSettings(page);
    await page.locator("#rp-role").selectOption("education");

    const accounts = ["staff", "applicant", "teacher"] as const;
    const contexts = await Promise.all(accounts.map(() => browser.newContext({ baseURL, viewport, isMobile: mobile, hasTouch: mobile })));
    try {
      const sessions = await Promise.all(contexts.map(async (context, index) => {
        const member = await context.newPage();
        const api = await service.attach(member);
        await loginAccessActor(member, accounts[index]);
        await member.goto("/?view=" + view);
        return { member, api };
      }));
      const [individual, peer, instructor] = sessions;
      const ownGrant = (member: Page) => member.locator('#personal-page-scope [data-page-source="personal"][data-personal-view="settings-access"]');
      const menu = (member: Page) => member.locator('#admin-sidebar [data-go="사용자·권한"]');
      await expect(ownGrant(individual.member)).toHaveText("사용자·권한");
      await expect(peer.member.locator("#role-page-access-gate")).toBeVisible();
      await expect(ownGrant(instructor.member)).toHaveText("사용자·권한");
      await individual.member.goto("/?view=profile");
      await expect(individual.member.getByRole("heading", { name: "내정보", exact: true })).toBeVisible();
      if (mobile) await individual.member.locator("#admin-menu-toggle").click();
      const existingMenuItem = menu(individual.member).first();
      await expect(existingMenuItem).toBeVisible();

      await roleChoice(page, view, "blocked").check();
      await page.locator("#rp-save").click();
      await expect.poll(() => service.revision).toBe(2);
      expect(service.commands[0].command).toMatchObject({ type: "saveRolePages", role: "education", blockedPages: [view] });
      await page.locator("#aa-tab-personal").click();
      await page.getByLabel("이름", { exact: true }).selectOption(ids.staff);
      await page.locator("#rp-person-state").selectOption("blocked");
      const personPage = page.locator('[data-rp-person-page="settings-access"]');
      await expect(personPage).toBeVisible();
      await expect(personPage).toBeDisabled();
      await expect(personPage).not.toBeChecked();
      await expect(personPage.locator("xpath=ancestor::label")).toContainText("차단");
      await expect(page.locator("#rp-person-save")).toBeDisabled();

      // Invoke the already-rendered sidebar item without bringing this browser
      // to the foreground. A focus refresh must not mask a stale navigation.
      const before = service.reads.filter(read => read.actorId === ids.staff).length;
      const priorDataReads = dataReads(individual.api);
      await existingMenuItem.evaluate((button: HTMLElement) => button.click());
      await expect(individual.member.locator("#role-page-access-gate")).toBeVisible();
      expect(service.reads.filter(read => read.actorId === ids.staff).length).toBeGreaterThan(before);
      expect(dataReads(individual.api)).toBe(priorDataReads);
      await Promise.all(sessions.map(({ member }) => member.goto("/?view=" + view)));
      for (const { member } of [individual, peer]) {
        await expect(member.locator("#role-page-access-gate")).toBeVisible();
        await expect(menu(member)).toHaveCount(0);
        await expect(member.locator("#personal-page-scope, #role-page-access-workspace")).toHaveCount(0);
      }
      await expect(ownGrant(instructor.member)).toBeVisible();
      await expect(menu(instructor.member).first()).toBeAttached();

      await page.locator("#rp-person-open-role").click();
      await expect(page.locator("#aa-tab-pages")).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("#rp-role")).toHaveValue("education");
      await expect(roleChoice(page, view, "blocked")).toBeChecked();
      await roleChoice(page, view, "individual").check();
      await page.locator("#rp-save").click();
      await expect.poll(() => service.revision).toBe(3);
      expect(service.commands[1].command).toMatchObject({ type: "saveRolePages", role: "education", blockedPages: [], roleExceptionPages: [] });
      await Promise.all(sessions.map(({ member }) => member.reload()));
      await expect(ownGrant(individual.member)).toBeVisible();
      await expect(menu(individual.member).first()).toBeAttached();
      await expect(peer.member.locator("#role-page-access-gate")).toBeVisible();
      await expect(menu(peer.member)).toHaveCount(0);
      await expect(ownGrant(instructor.member)).toBeVisible();
      expect(service.commands).toHaveLength(2);
      for (const { api } of sessions) {
        expect(api.calls.filter(call => call.kind === "admin" || call.kind.endsWith("Command"))).toEqual([]);
        expect(api.unexpected).toEqual([]);
      }
    } finally { await Promise.all(contexts.map(context => context.close())); }
    expect(admin.unexpected).toEqual([]);
  });

  test("an education policy preserves another approved role and does not approve an unlinked account", async ({ page, browser, baseURL }) => {
    const service = rolePageRouteService();
    service.policies.set("education", catalog.map(screen => screen.view).filter(view => view !== "education-programs"));
    const teacher = await service.attach(page);
    await loginAccessActor(page, "teacher");
    await goTo(page, "교육과정");
    await expect(page.locator(`[data-tp-program="${ids.program}"]`)).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
    await expect(page.locator(`[data-tp-program="${ids.otherProgram}"]`)).toHaveCount(0);
    await expect(page.locator("#role-page-access-gate")).toHaveCount(0);
    expect(service.reads.some(read => read.actorId === ids.teacher && read.role === "instructor")).toBe(true);
    const context = await browser.newContext({ baseURL, viewport, isMobile: mobile, hasTouch: mobile });
    const target = await context.newPage(), pending = await service.attach(target);
    try {
      await loginAccessActor(target, "applicant");
      await target.goto("/?view=education-programs");
      const guidance = target.locator("#auth-guidance-dialog");
      await expect(guidance).toHaveAttribute("data-stage", "request-needed");
      await guidance.locator("#auth-guidance-close").click();
      await expect(target.locator("#pending-observer-page")).toBeVisible();
      await expect(target.locator("#operations-education, #people-workspace, #role-page-access-workspace")).toHaveCount(0);
      expect(dataReads(pending)).toBe(0);
      expect(service.readAttempts.filter(call => call.actorId === ids.applicant)).toEqual([]);
      expect(pending.accounts.has(ids.applicant)).toBe(false);
      expect(pending.blocked).toEqual([]); expect(pending.unexpected).toEqual([]);
    } finally { await context.close(); }
    expect(service.commands).toEqual([]); expect(teacher.blocked).toEqual([]); expect(teacher.unexpected).toEqual([]);
  });

  test("a missing or denied page-policy read closes private work and the recovery button reopens it", async ({ page }) => {
    const service = rolePageRouteService(), staff = await service.attach(page);
    await loginAccessActor(page, "staff");
    await goTo(page, "교육과정");
    await expect(page.locator("#operations-education")).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
    for (const code of ["PGRST202", "42501"]) {
      service.failRead(ids.staff, code);
      const before = dataReads(staff);
      await page.reload();
      await expect(page.locator("#role-page-access-gate")).toBeVisible();
      await expect(page.locator("#operations-education, #people-workspace")).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
      expect(dataReads(staff)).toBe(before);
      service.failRead(ids.staff, null);
      await page.locator("#role-page-retry").click();
      await expect(page.locator("#operations-education")).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
      await expect(page.locator("#role-page-access-gate")).toHaveCount(0);
    }
    expect(service.commands).toEqual([]); expect(staff.blocked).toEqual([]); expect(staff.unexpected).toEqual([]);
  });

  test("an empty business-page policy preserves mandatory home and account routes without reading business data", async ({ page }) => {
    const service = rolePageRouteService();
    service.policies.set("education", []);
    const staff = await service.attach(page);
    await loginAccessActor(page, "staff");
    await expect(page.locator("[data-ac-email]")).toHaveText("staff@example.invalid");
    await page.locator(".admin-brand").click();
    await expect(page.getByRole("heading", { name: "내 업무 공간", exact: true })).toBeVisible();
    await expect(page.locator('#main [data-go="교육과정"], #main [data-go="시간표"]')).toHaveCount(0);
    await page.locator('#main [data-go="내 계정"]').click();
    await expect(page.locator("[data-ac-email]")).toHaveText("staff@example.invalid");
    for (const [view, heading] of [["profile", "내정보"], ["help", "도움말"]]) {
      await page.goto("/?view=" + view);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await expect(page.locator("#role-page-access-gate")).toHaveCount(0);
    }
    await page.locator('#main [data-go="안내"]').click();
    await expect(page.getByRole("heading", { name: "내 업무 공간", exact: true })).toBeVisible();
    await expect(page.locator("#operations-education, #people-workspace, #admin-today-lessons, #admin-personal-leave")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
    expect(dataReads(staff)).toBe(0);
    expect(service.reads.some(read => read.actorId === ids.staff && read.role === "education")).toBe(true);
    expect(service.commands).toEqual([]); expect(staff.blocked).toEqual([]); expect(staff.unexpected).toEqual([]);
  });
});
