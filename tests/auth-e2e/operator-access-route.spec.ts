import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids, accessFixturePermissions, loginAccessActor } from "../account-access-route-fixture";
import { mockOperatorAccessRoutes, operatorRouteIds } from "../operator-access-route-fixture";
import { goTo } from "../ui-navigation";

const operator = (page: Page, userId: string) => page.locator(`[data-oa-operator="${userId}"]`);
const candidate = (page: Page, userId: string) => page.locator(`[data-oa-candidate="${userId}"]`);
const partialAccount = (page: Page, userId: string) => page.locator(`[data-aa-account="${userId}"]`);

async function showOperators(page: Page) {
  await page.locator("#aa-tab-operations").click();
  await expect(page.locator("#aa-tab-operators")).toHaveAttribute("aria-selected", "true");
  await expect(operator(page, ids.operator)).toBeVisible();
  await expect(page.locator("#oa-refresh")).toBeEnabled();
}

async function showAccounts(page: Page) {
  await page.locator("#aa-tab-people").click();
  await expect(page.locator("#aa-panel-people #aa-account-list")).toBeVisible();
  await expect(page.locator("#aa-refresh")).toBeEnabled();
}

async function openPermissions(page: Page) {
  await page.goto("/?view=settings-access");
  await showOperators(page);
}

async function applyChange(page: Page, userId: string, action: "appoint" | "demote", reason: string) {
  await page.locator(`[data-oa-${action}="${userId}"]`).click();
  await expect(page.locator("#oa-apply")).toBeDisabled();
  await page.locator("#oa-reason").fill(reason);
  await expect(page.locator("#oa-apply")).toBeDisabled();
  await page.locator("#oa-confirm").check();
  await expect(page.locator("#oa-apply")).toBeEnabled();
  await page.locator("#oa-apply").click();
  await expect(page.locator("#oa-editor")).toHaveCount(0);
}

async function freshAccess(page: Page, action: "focus" | "reload") {
  if (action === "reload") await page.reload();
  else {
    // Return to an account screen after its initial controls are available.
    // The management route also exercises focus during a separate admin read.
    for (const id of ["reload-data", "ae-refresh"]) {
      const control = page.locator(`#${id}`);
      if (await control.count()) await expect(control).toBeEnabled();
    }
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  }
}

async function noHorizontalOverflow(page: Page) {
  const layout = await page.evaluate(() => ({
    viewport: innerWidth,
    page: document.documentElement.scrollWidth,
    offenders: Array.from(document.querySelectorAll<HTMLElement>("#app, #app *")).flatMap(element => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || rect.right <= innerWidth + 1) return [];
      let parent = element.parentElement, clippedBy = "";
      while (parent && !clippedBy) {
        if (["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(parent).overflowX) && parent.getBoundingClientRect().right <= innerWidth + 1) clippedBy = parent.id || parent.className || parent.tagName;
        parent = parent.parentElement;
      }
      return [{ tag: element.tagName, id: element.id, classes: element.className, right: Math.round(rect.right), width: Math.round(rect.width), clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, clippedBy }];
    }).slice(0, 45),
  }));
  expect(layout.page, JSON.stringify(layout)).toBeLessThanOrEqual(layout.viewport + 1);
}

for (const mobile of [false, true]) {
  const viewport = mobile ? "mobile" : "desktop";

  test(`current operator explicitly appoints and revokes staff while the last operator remains protected (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperatorAccessRoutes(page);
    const originalAuthAccounts = [...api.authAccounts].sort();
    await loginAccessActor(page, "operator");
    await openPermissions(page);
    await expect(candidate(page, ids.staff)).toContainText("SYNTHETIC_READ_ONLY_STAFF");
    await expect(page.locator("#aa-institution-settings")).not.toBeVisible();
    await page.locator("#aa-tab-institution").click();
    await expect(page.locator("#aa-panel-institution #aa-institution-settings")).toBeVisible();
    await expect(page.locator("#aa-panel-institution #aa-refresh")).toBeEnabled();
    await expect(page.locator("#operator-access-workspace")).not.toBeVisible();
    await page.locator("#aa-tab-operators").click();
    await showAccounts(page);
    await expect(partialAccount(page, ids.staff)).toBeVisible();
    await showOperators(page);
    await expect(page.locator(`[data-oa-demote="${ids.operator}"]`)).toBeDisabled();
    await page.locator("#oa-search").fill("does-not-match");
    await expect(candidate(page, ids.staff)).toHaveCount(0);
    await page.locator("#oa-search").fill("staff@example.invalid");
    await expect(candidate(page, ids.staff)).toBeVisible();
    expect(api.commands).toEqual([]);
    expect([...api.fullOperators]).toEqual([ids.operator]);

    await page.locator(`[data-oa-appoint="${ids.staff}"]`).click();
    await expect(page.locator("#oa-editor")).toContainText("같은 기관 운영·권한 관리 권한");
    await expect(page.locator("#oa-apply")).toBeDisabled();
    await page.locator("#oa-confirm").check();
    // Confirmation without a reason still cannot issue an appointment.
    await page.locator("#oa-apply").click();
    expect(api.commands).toEqual([]);
    expect(api.fullOperators.has(ids.staff)).toBe(false);
    await page.locator("#oa-reason").fill("SYNTHETIC_APPOINTMENT_REASON");
    await page.locator("#oa-apply").click();
    await expect(operator(page, ids.staff)).toBeVisible();
    await expect(candidate(page, ids.staff)).toHaveCount(0);
    await showAccounts(page);
    await expect(partialAccount(page, ids.staff)).toHaveCount(0);
    await showOperators(page);
    expect(api.commands).toHaveLength(1);
    expect(api.commands[0]).toMatchObject({ actor: ids.operator, projectId: ids.project, command: {
      type: "appointOperator", userId: ids.staff, expectedAccountRevision: 1,
      expectedOperatorRevision: 0, reason: "SYNTHETIC_APPOINTMENT_REASON",
    } });
    expect(api.legacyMemberships.has(ids.staff)).toBe(true);
    expect(api.foundationOperators.has(ids.staff)).toBe(true);
    expect(api.accounts.has(ids.staff)).toBe(false);
    await noHorizontalOverflow(page);

    await applyChange(page, ids.staff, "demote", "SYNTHETIC_REVOCATION_REASON");
    await expect(operator(page, ids.staff)).toHaveCount(0);
    await expect(candidate(page, ids.staff)).toBeVisible();
    await showAccounts(page);
    const details = partialAccount(page, ids.staff).locator("[data-aa-disclosure]");
    if (await details.getAttribute("aria-expanded") === "false") await details.click();
    await expect(details).toHaveAttribute("aria-expanded", "true");
    await expect(partialAccount(page, ids.staff)).toContainText("허용된 업무 없음");
    await showOperators(page);
    expect(api.commands).toHaveLength(2);
    expect(api.commands[1].command).toEqual({ type: "revokeOperator", userId: ids.staff, expectedRevision: 1, reason: "SYNTHETIC_REVOCATION_REASON" });
    expect(api.legacyMemberships.has(ids.staff)).toBe(false);
    expect(api.foundationOperators.has(ids.staff)).toBe(false);
    expect(api.accounts.get(ids.staff)).toMatchObject({ kind: "staff", status: "active", permissions: accessFixturePermissions() });
    await expect(page.locator(`[data-oa-demote="${ids.operator}"]`)).toBeDisabled();

    // A direct stale client request is also rejected by the server contract.
    const lastOperatorStatus = await page.evaluate(async ({ actor, projectId }) => {
      const stored = JSON.parse(localStorage.getItem("sb-gbqmrsyjxdoyusfcjlna-auth-token") || "null");
      const result = await fetch("https://gbqmrsyjxdoyusfcjlna.supabase.co/rest/v1/rpc/portal_operator_command", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${stored.access_token}` },
        body: JSON.stringify({ p_project_id: projectId, p_expected_actor_id: actor, p_request_id: "98000000-0000-4000-8000-000000000001", p_command: { type: "revokeOperator", userId: actor, expectedRevision: 0, reason: "SYNTHETIC_LAST_OPERATOR_ATTEMPT" } }),
      });
      return result.status;
    }, { actor: ids.operator, projectId: ids.project });
    expect(lastOperatorStatus).toBe(400);
    expect([...api.fullOperators]).toEqual([ids.operator]);
    expect(api.authDeletes).toEqual([]);
    expect([...api.authAccounts].sort()).toEqual(originalAuthAccounts);
    expect(api.unexpected).toEqual([]);
    await noHorizontalOverflow(page);
  });

  test(`self revocation closes the current privileged route after a confirmed receipt (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperatorAccessRoutes(page);
    api.appointStaff();
    await loginAccessActor(page, "operator");
    await openPermissions(page);
    await expect(operator(page, ids.staff)).toBeVisible();
    await applyChange(page, ids.operator, "demote", "SYNTHETIC_SELF_REVOCATION_REASON");
    await expect(page.locator("[data-oa-operator], [data-oa-candidate], [data-aa-account]")).toHaveCount(0);
    await expect(page.locator("#app")).not.toContainText("SYNTHETIC_ORIGINAL_OPERATOR");
    expect(api.commands).toHaveLength(1);
    expect(api.commands[0].command).toEqual({ type: "revokeOperator", userId: ids.operator, expectedRevision: 0, reason: "SYNTHETIC_SELF_REVOCATION_REASON" });
    expect([...api.fullOperators]).toEqual([ids.staff]);
    expect(api.legacyMemberships.has(ids.operator)).toBe(false);
    expect(api.foundationOperators.has(ids.operator)).toBe(false);
    expect(api.accounts.get(ids.operator)).toMatchObject({ kind: "staff", status: "active", permissions: accessFixturePermissions() });
    expect(api.authAccounts.has(ids.operator)).toBe(true);
    expect(api.authDeletes).toEqual([]);
    const original = api.commands[0];
    const replay = await page.evaluate(async ({ actor, projectId, requestId, command }) => {
      const stored = JSON.parse(localStorage.getItem("sb-gbqmrsyjxdoyusfcjlna-auth-token") || "null");
      const response = await fetch("https://gbqmrsyjxdoyusfcjlna.supabase.co/rest/v1/rpc/portal_operator_command", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${stored.access_token}` },
        body: JSON.stringify({ p_project_id: projectId, p_expected_actor_id: actor, p_request_id: requestId, p_command: command }),
      });
      return { status: response.status, receipt: await response.json() };
    }, original);
    expect(replay).toEqual({ status: 200, receipt: {
      contractVersion: "operator-admin-1", projectId: ids.project, requestId: original.requestId,
      userId: ids.operator, revision: 1, type: "revokeOperator", status: "revoked",
    } });
    expect([...api.fullOperators]).toEqual([ids.staff]);
    expect(api.legacyMemberships.has(ids.operator)).toBe(false);
    expect(api.foundationOperators.has(ids.operator)).toBe(false);
    await page.goto("/?view=people-learners");
    await expect(page.locator("[data-pw-person], #pw-new")).toHaveCount(0);
    expect(api.unexpected).toEqual([]);
    await noHorizontalOverflow(page);
  });

  test(`a verified current-project member is eligible while nonmembers and other-project members are excluded (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperatorAccessRoutes(page);
    await loginAccessActor(page, "operator"); await openPermissions(page);
    await expect(candidate(page, operatorRouteIds.legacy).locator('[data-oa-source="legacy"]')).toContainText("기존 프로젝트 회원");
    await expect(candidate(page, operatorRouteIds.nonmember)).toHaveCount(0);
    await expect(candidate(page, operatorRouteIds.otherProjectMember)).toHaveCount(0);
    expect(api.authAccounts.has(operatorRouteIds.nonmember)).toBe(true);
    expect(api.authAccounts.has(operatorRouteIds.otherProjectMember)).toBe(true);
    expect(api.otherProjectMemberships.has(operatorRouteIds.otherProjectMember)).toBe(true);
    expect(api.commands).toEqual([]);
    expect(api.accounts.has(operatorRouteIds.legacy)).toBe(false);
    await applyChange(page, operatorRouteIds.legacy, "appoint", "SYNTHETIC_CURRENT_PROJECT_LEGACY_APPOINTMENT");
    await expect(operator(page, operatorRouteIds.legacy)).toContainText("SYNTHETIC_LEGACY_PROJECT_MEMBER");
    await expect(candidate(page, operatorRouteIds.legacy)).toHaveCount(0);
    expect(api.accounts.has(operatorRouteIds.legacy)).toBe(false);
    expect(api.legacyRoles.get(operatorRouteIds.legacy)).toBe("coordinator");
    expect(api.foundationOperators.has(operatorRouteIds.legacy)).toBe(true);
    expect(api.commands).toHaveLength(1);
    expect(api.commands[0].command).toEqual({ type: "appointOperator", userId: operatorRouteIds.legacy, expectedAccountRevision: 0, expectedOperatorRevision: 0, reason: "SYNTHETIC_CURRENT_PROJECT_LEGACY_APPOINTMENT" });
    const statuses = await page.evaluate(async ({ actor, projectId, targets }) => {
      const stored = JSON.parse(localStorage.getItem("sb-gbqmrsyjxdoyusfcjlna-auth-token") || "null");
      const result: number[] = [];
      for (const target of targets) {
        const response = await fetch("https://gbqmrsyjxdoyusfcjlna.supabase.co/rest/v1/rpc/portal_operator_command", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${stored.access_token}` },
          body: JSON.stringify({ p_project_id: projectId, p_expected_actor_id: actor, p_request_id: crypto.randomUUID(), p_command: { type: "appointOperator", userId: target, expectedAccountRevision: 0, expectedOperatorRevision: 0, reason: "SYNTHETIC_INELIGIBLE_LEGACY_TARGET" } }),
        });
        result.push(response.status);
      }
      return result;
    }, { actor: ids.operator, projectId: ids.project, targets: [operatorRouteIds.nonmember, operatorRouteIds.otherProjectMember] });
    expect(statuses).toEqual([400, 400]);
    expect(api.fullOperators.has(operatorRouteIds.nonmember)).toBe(false);
    expect(api.fullOperators.has(operatorRouteIds.otherProjectMember)).toBe(false);
    expect(api.unexpected).toEqual([]); await noHorizontalOverflow(page);
  });

  test(`already logged-in legacy developer refreshes its membership role after external appointment (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockOperatorAccessRoutes(page);
    await loginAccessActor(page, "applicant");
    await expect(page.locator(".ac-hero .ac-role")).toHaveText("개발 담당자");
    await expect(page.locator("#project-select")).toHaveCount(0);
    expect(api.reads).toContainEqual({ kind: "memberships", actor: operatorRouteIds.legacy, projectId: ids.project });
    await expect(page.locator("[data-oa-operator], [data-oa-candidate]")).toHaveCount(0);
    expect(api.legacyRoles.get(operatorRouteIds.legacy)).toBe("developer");
    expect(api.entryResponses.filter(row => row.actorId === operatorRouteIds.legacy).at(-1)?.projects).toEqual([]);
    // Establish the original permission state before the external appointment.
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    api.appointLegacy();
    await freshAccess(page, "focus");
    await expect(page.locator(".ac-hero .ac-role")).toHaveText("전체 관리자");
    await goTo(page, "사용자·권한");
    await showOperators(page);
    await expect(operator(page, operatorRouteIds.legacy)).toBeVisible();
    expect(api.entryResponses.filter(row => row.actorId === operatorRouteIds.legacy).at(-1)?.projects[0]).toMatchObject({ mode: "operator", canManage: true });
    expect(api.reads.some(row => row.kind === "memberships" && row.actor === operatorRouteIds.legacy)).toBe(true);
    expect(api.accounts.has(operatorRouteIds.legacy)).toBe(false);
    expect(api.commands).toEqual([]); expect(api.unexpected).toEqual([]);
    await noHorizontalOverflow(page);
  });

  for (const refresh of ["focus", "reload"] as const) {
    test(`already logged-in staff gains full operator views after external appointment and loses them after revocation via ${refresh} (${viewport})`, async ({ page }) => {
      if (mobile) await page.setViewportSize({ width: 390, height: 844 });
      const api = await mockOperatorAccessRoutes(page);
      await loginAccessActor(page, "staff");
      await goTo(page, "교육생");
      await expect(page.locator(`[data-pw-person="${ids.learner}"]`)).toBeVisible();
      await expect(page.locator("#pw-new")).toBeDisabled();
      await expect(page.locator("#operator-access-workspace")).toHaveCount(0);
      expect(api.entryResponses.filter(row => row.actorId === ids.staff).at(-1)?.projects[0].mode).toBe("staff");

      api.appointStaff();
      await freshAccess(page, refresh);
      await expect(page.locator("#pw-new")).toBeEnabled();
      await goTo(page, "내 계정");
      await expect(page.locator(".ac-hero .ac-role")).toHaveText("전체 관리자");
      await expect(page.locator("#project-select")).toHaveCount(0);
      expect(api.entryResponses.filter(row => row.actorId === ids.staff).at(-1)?.projects.map(p => p.id)).toEqual([ids.project]);
      await expect(page.locator(".account-state")).not.toContainText("직원");
      await goTo(page, "구매·물품");
      await page.locator("#si-tab-items").click();
      await expect(page.locator("#operations-inventory .si-table-wrap")).toContainText("SYNTHETIC_LOAN_ITEM");
      await expect(page.getByRole("button", { name: "물품 등록", exact: true })).toBeEnabled();
      await expect(page.getByRole("tab", { name: "물품 배부", exact: true })).toBeEnabled();
      expect(api.reads).toContainEqual({ kind: "portal_inventory_field_read_v1", actor: ids.staff, projectId: ids.project });
      await openPermissions(page);
      await expect(operator(page, ids.staff)).toBeVisible();
      await showAccounts(page);
      await expect(partialAccount(page, ids.staff)).toHaveCount(0);
      if (refresh === "reload") await showOperators(page);
      expect(api.accounts.has(ids.staff)).toBe(false);
      expect(api.entryResponses.filter(row => row.actorId === ids.staff).at(-1)?.projects[0]).toMatchObject({ mode: "operator", canManage: true });
      expect(api.reads.some(row => row.kind === "memberships" && row.actor === ids.staff)).toBe(true);
      await noHorizontalOverflow(page);

      // An old privileged session must close its current management view after
      // the server's fresh role check, despite its unchanged user metadata.
      const oldRead = refresh === "focus" ? api.holdNextAdminRead() : null;
      if (oldRead) {
        await page.locator("#aa-refresh").click();
        await oldRead.started;
      }
      expect(api.revokeOperator(ids.staff)).toBe(true);
      await freshAccess(page, refresh);
      oldRead?.release();
      await expect.poll(() => api.entryResponses.filter(row => row.actorId === ids.staff).at(-1)?.projects[0]?.mode).toBe("staff");
      await expect(page.locator("[data-oa-operator], [data-oa-candidate], [data-aa-account]")).toHaveCount(0);
      await expect(page.locator("#app")).not.toContainText("SYNTHETIC_READ_ONLY_STAFF");
      await page.goto("/?view=operations-inventory");
      await expect(page.locator("#app")).not.toContainText("SYNTHETIC_LOAN_ITEM");
      await expect(page.getByRole("button", { name: "물품 정보만 등록", exact: true })).toHaveCount(0);
      await expect(page.locator(".si-table-wrap, .si-recipient-list, .si-tabs")).toHaveCount(0);
      await page.goto("/?view=people-learners");
      await expect(page.locator("[data-pw-person], #pw-new")).toHaveCount(0);
      expect(api.accounts.get(ids.staff)).toMatchObject({ kind: "staff", status: "active", permissions: accessFixturePermissions() });
      expect(api.legacyMemberships.has(ids.staff)).toBe(false);
      expect(api.foundationOperators.has(ids.staff)).toBe(false);
      expect(api.commands).toEqual([]);
      expect(api.authDeletes).toEqual([]);
      expect(api.authAccounts.has(ids.staff)).toBe(true);
      expect(api.unexpected).toEqual([]);
      await noHorizontalOverflow(page);
    });
  }
}
