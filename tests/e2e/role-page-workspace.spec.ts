import { expect, test, type Page } from "@playwright/test";
import { rolePageFixtureSnapshot } from "../role-page-fixture";
import type { RolePageAccessCommand, RolePageAccessState } from "../../src/role-page-access-types";

type Fixture = { state: RolePageAccessState; emit(): void; calls: RolePageAccessCommand[]; holdSave?: boolean; releaseSave?: () => void };
type FixtureWindow = Window & { rolePageFixture: Fixture };
const projectId = "a1000000-0000-4000-8000-000000000001";
const userId = "a2000000-0000-4000-8000-000000000001";

async function setup(page: Page, direct: boolean) {
  await page.route("**/__role_page_test?**", route => route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><main></main>' }));
  await page.goto("/__role_page_test?view=settings-access" + (direct ? "&permissionTab=pages" : ""));
  const snapshot = rolePageFixtureSnapshot({ actorId: userId, projectId, role: "operator", canManage: true, revision: 2 });
  await page.evaluate(async ({ projectId, userId, snapshot }) => {
    const module = "/src/role-page-access-workspace.ts";
    const { RolePageAccessWorkspace } = await import(/* @vite-ignore */ module);
    const state: RolePageAccessState = { phase: "ready", scope: { projectId, userId }, snapshot,
      busy: false, message: "", mutationOutcome: "none" };
    const calls: RolePageAccessCommand[] = [], listeners = new Set<() => void>();
    const emit = () => listeners.forEach(listener => listener());
    const fixture: Fixture = { state, calls, emit };
    const port = { state: () => structuredClone(state), subscribe: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      async refresh() { emit(); return true; },
      async save(raw: RolePageAccessCommand) {
        calls.push(structuredClone(raw));
        if (fixture.holdSave) {
          await new Promise<void>(resolve => { fixture.releaseSave = resolve; });
          return true;
        }
        if (state.snapshot!.revision !== raw.expectedRevision) return false;
        if (raw.type === "saveRolePages") {
          Object.assign(state.snapshot!.roles!.find(r => r.role === raw.role)!, { allowedPages: raw.allowedPages, roleExceptionPages: raw.roleExceptionPages });
        } else if (raw.type === "assignPageRole") {
          const person = state.snapshot!.assignments!.find(row => row.userId === raw.userId);
          if (!person?.canAssign || person.accountRevision !== raw.expectedAccountRevision) return false;
          person.role = raw.role ?? "education"; person.source = raw.role ? "assigned" : "default";
        } else if (raw.type === "savePersonPages") {
          const person = state.snapshot!.assignments!.find(row => row.userId === raw.userId);
          if (!person?.canCustomize || person.operatorVersion !== raw.expectedOperatorVersion || person.accountRevision !== raw.expectedAccountRevision) return false;
          person.extraPages = raw.extraPages;
          delete person.extrasSource;
        } else return false;
        state.snapshot!.revision++;
        state.mutationOutcome = "saved"; state.message = "서버 저장을 확인했습니다."; emit(); return true;
      }, async retry() { return false; } };
    const workspace = new RolePageAccessWorkspace(port);
    document.querySelector("main")!.innerHTML = workspace.view(projectId, '<label>기존 사람별 입력<input id="person-input"></label>');
    workspace.mount(document.querySelector("#role-page-access-workspace"), projectId);
    (window as unknown as FixtureWindow).rolePageFixture = fixture;
  }, { projectId, userId, snapshot });
}

test("permission tabs preserve the person's form and distinguish inherited, conditional and fixed pages", async ({ page }) => {
  await setup(page, false);
  await page.locator("#person-input").fill("SYNTHETIC_DRAFT");
  await page.locator("#aa-tab-people").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#aa-tab-pages")).toBeFocused();
  await expect(page).toHaveURL(/permissionTab=pages/);
  await expect(page.locator("#person-input")).not.toBeVisible();
  await expect(page.locator("#rp-role option")).toHaveText(["원장", "부원장", "교육팀장", "교육팀", "행정팀", "자원봉사자", "보조인력", "외부강사"]);
  const common = page.locator("#aa-panel-pages [data-rp-common]");
  await expect(common).toBeVisible();
  for (const label of ["기관운영", "문서·자료", "평가·성과"]) await expect(common).toContainText(label);
  await expect(common.locator('[data-rp-page="operations-inventory"]')).not.toBeChecked();
  await common.locator('[data-rp-page="operations-inventory"]').check();
  const program = page.locator('[data-rp-page="education-programs"]');
  await expect(program).toBeChecked();
  await program.uncheck();
  await expect(program).toBeFocused();
  await expect(page.locator("#rp-save")).toBeEnabled();
  await page.locator("#rp-role").selectOption("instructor");
  await page.locator('[data-rp-section="unavailable"] summary').click();
  const admin = page.locator('[data-rp-page="settings-access"]');
  await expect(admin).toBeEnabled();
  await expect(admin).not.toBeChecked();
  await page.locator("#rp-role").selectOption("education");
  await expect(program).not.toBeChecked();
  await page.locator("#rp-save").click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls);
  expect(calls).toHaveLength(1);
  const cmd = calls[0];
  expect(cmd).toMatchObject({ type: "saveRolePages", expectedRevision: 2, role: "education" });
  if (cmd.type !== "saveRolePages") throw new Error("Unexpected command");
  expect(cmd.allowedPages).not.toContain("education-programs");
  expect(cmd.allowedPages).toContain("operations-inventory");
  expect(cmd.roleExceptionPages).toEqual(["operations-inventory"]);
  await page.locator("#aa-tab-people").click();
  await expect(page.locator("#person-input")).toHaveValue("SYNTHETIC_DRAFT");
  expect(new URL(page.url()).searchParams.has("permissionTab")).toBe(false);
});

test("a direct policy link handles zero choices, concurrent updates and manager revocation", async ({ page }) => {
  await setup(page, true);
  await expect(page.getByRole("tab", { name: "권한별 페이지 설정" })).toHaveAttribute("aria-selected", "true");
  await page.locator("#rp-clear").click();
  await expect(page.locator('[data-rp-page="account"]')).toBeChecked();
  await expect(page.locator('[data-rp-page="account"]')).toBeDisabled();
  await page.locator("#rp-save").click();
  await expect(page.locator("#rp-save")).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls[0])).toMatchObject({ allowedPages: [] });
  await page.locator("#rp-default").click();
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).rolePageFixture; f.state.snapshot!.revision++; f.emit(); });
  await expect(page.locator(".rp-change")).toContainText("다른 관리자");
  await expect(page.locator("#rp-save")).toBeDisabled();
  await page.locator("#rp-revert").click();
  await expect(page.locator('[data-rp-page="education-programs"]')).not.toBeChecked();
  await page.locator("#rp-default").click(); await page.locator("#rp-save").click();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls[1])).toMatchObject({ allowedPages: null });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).rolePageFixture; f.state.phase = "denied"; f.state.snapshot = null; f.emit(); });
  await expect(page.locator("[data-rp-page]")).toHaveCount(0);
});

test("fixed roles stay locked and restoring an employee's automatic role can retry its original request", async ({ page }) => {
  await setup(page, false);
  const employee = "a3000000-0000-4000-8000-000000000001";
  await page.evaluate(async (employee) => {
    const pickerModule = "/src/individual-page-roles.ts", model = "/src/account-access-model.ts";
    const { IndividualPageRoles } = await import(/* @vite-ignore */ pickerModule);
    const { emptyAccessPermissions } = await import(/* @vite-ignore */ model);
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    const state = f.state, initial = structuredClone(state.snapshot!);
    const people = [employee, "a3000000-0000-4000-8000-000000000002", "a3000000-0000-4000-8000-000000000003"];
    const roles = ["admin", "volunteer", "instructor"] as const;
    initial.assignments = people.map((userId, i) => ({ userId, displayName: "SYNTHETIC-" + i, role: roles[i], canAssign: !i, canCustomize: true,
      extraPages: [], eligiblePages: [], source: i ? "default" : "assigned", accountRevision: 4 }));
    state.snapshot = structuredClone(initial);
    const accounts = people.map((userId, i) => ({ userId, email: "", name: "SYNTHETIC-" + i,
      kind: i === 2 ? "instructor" : "staff", status: "active", revision: 4, instructorId: null, permissions: emptyAccessPermissions() }));
    const host = document.querySelector<HTMLElement>("#aa-panel-people")!;
    let changed = () => {};
    const port = { state: () => structuredClone(state), subscribe(cb: () => void) { changed = cb; return () => {}; },
      async refresh() { return false; },
      async save(cmd: RolePageAccessCommand, request: string) {
        f.calls.push(structuredClone(cmd)); state.snapshot = null; state.mutationOutcome = "uncertain";
        state.pendingRequestId = request; state.phase = "unavailable"; state.message = "저장 결과 확인 필요";
        changed(); return false;
      },
      async retry() {
        if (!state.pendingRequestId || f.calls.length !== 1) return false;
        state.phase = "ready"; state.mutationOutcome = "saved"; state.message = "기본 페이지 역할 저장";
        state.snapshot = structuredClone(initial); state.snapshot.revision++;
        Object.assign(state.snapshot.assignments![0], { role: "education", source: "default" });
        delete state.pendingRequestId; changed(); return true;
      } };
    const picker = new IndividualPageRoles(port, () => state.scope, repaint);
    function repaint() {
      const snap = picker.snapshot();
      host.innerHTML = picker.notice() + accounts.map((a, i) => `<section data-person="${i}">${picker.cell(a, snap?.assignments?.find((r: { userId: string }) => r.userId === a.userId), snap)}<button type="button" data-aa-edit="${a.userId}">업무 권한 수정</button></section>`).join("");
      picker.bind(host, accounts);
    }
    repaint();
  }, employee);
  await expect(page.locator("[data-person='1']")).toContainText("자원봉사자");
  await expect(page.locator("[data-person='2']")).toContainText("외부강사");
  await expect(page.locator("[data-aa-page-role]")).toHaveCount(1);
  const volunteer = "a3000000-0000-4000-8000-000000000002";
  await page.locator(`[data-aa-person-pages="${volunteer}"]`).click();
  await expect(page.locator("#rp-person")).toHaveValue(volunteer);
  await expect(page).toHaveURL(/permissionTab=personal/);
  await page.locator("#rp-person-access").click();
  await expect(page.locator(`[data-aa-edit="${volunteer}"]`)).toBeFocused();
  const select = page.locator(`[data-aa-page-role="${employee}"]`);
  await select.selectOption("");
  await page.locator("[data-aa-save-page-role]").click();
  await expect(page.locator("#aa-role-retry")).toBeVisible();
  await page.locator("#aa-role-retry").click();
  await expect(page.locator("[data-person='0']")).toContainText("교육팀");
  await expect(page.locator("[data-person='0']")).toContainText("기본 역할");
  await expect(page.locator("[data-aa-save-page-role]")).toBeDisabled();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls);
  expect(calls).toEqual([{ type: "assignPageRole", role: null, userId: employee, expectedRevision: 2, expectedAccountRevision: 4 }]);
});

test("a late policy save cannot restore a previous manager's choices after account switching", async ({ page }) => {
  await setup(page, true);
  await page.locator("#rp-clear").click();
  await page.evaluate(() => { (window as unknown as FixtureWindow).rolePageFixture.holdSave = true; });
  await page.locator("#rp-save").click();
  await page.waitForFunction(() => !!(window as unknown as FixtureWindow).rolePageFixture.releaseSave);
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    const formerSave = document.querySelector<HTMLButtonElement>("#rp-save")!;
    const next = "a2000000-0000-4000-8000-000000000002";
    f.state.scope!.userId = next;
    f.state.snapshot!.actorId = next;
    f.state.message = "새 관리자 설정";
    f.emit();
    formerSave.click();
    f.releaseSave!();
  });
  await page.locator("#aa-tab-pages").click();
  await expect(page.locator("#rp-notice")).toHaveText("새 관리자 설정");
  await expect(page.locator("[data-rp-page=education-programs]")).toBeChecked();
  await expect(page.locator("#rp-save")).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls)).toHaveLength(1);
});

test("a director can revoke migrated additional pages while keeping the manager recovery page", async ({ page }) => {
  await setup(page, false);
  const version = "b0000000-0000-4000-8000-000000000001";
  await page.evaluate(({userId, version}) => {
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    const snap = f.state.snapshot!;
    snap.roles!.find(role => role.role === "operator")!.allowedPages = ["dashboard-director"];
    snap.assignments = [{ userId, displayName: "검증용 기관장", role: "operator", canAssign: false, canCustomize: true, source: "default",
      accountRevision: 0, operatorVersion: version, extrasSource: "legacy_v1", eligiblePages: ["settings-access", "dashboard-director", "operations-meetings"],
      extraPages: ["operations-meetings"] }];
    f.emit();
  }, {userId, version});
  await page.locator("#aa-tab-personal").click();
  await page.locator("#rp-person").selectOption(userId);
  const settings = page.locator("[data-rp-person-page=settings-access]");
  await expect(settings).toBeChecked();
  await expect(settings).toBeDisabled();
  await expect(settings.locator("..")).toContainText("항상 표시");
  await expect(page.locator("#rp-person-access")).toHaveCount(0);
  const extras = page.locator("[data-rp-person-page=operations-meetings]");
  await expect(extras).toBeChecked();
  await expect(page.locator("#aa-panel-personal")).toContainText("종전 관리자 페이지");
  await extras.uncheck();
  await page.locator("#rp-person-save").click();
  await expect(page.locator("#rp-person-save")).toBeDisabled();
  await expect(settings).toBeChecked();
  await expect(extras).not.toBeChecked();
  const commands = await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls);
  expect(commands).toEqual([{ type: "savePersonPages", userId, expectedRevision: 2, expectedAccountRevision: 0, expectedOperatorVersion: version, extraPages: [] }]);
});

test("a role-excluded page leads to personal exceptions even when the role has no active member", async ({ page }) => {
  await setup(page, true);
  const person = "a3000000-0000-4000-8000-000000000001";
  await page.evaluate(person => {
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    f.state.snapshot!.assignments = [{ userId: person, displayName: "검증용 직원", role: "education", canAssign: true, canCustomize: true,
      accountRevision: 1, source: "assigned", eligiblePages: ["dashboard-staff"], extraPages: [] }];
    f.emit();
  }, person);
  await page.locator("#rp-role").selectOption("instructor");
  await page.locator('[data-rp-section="unavailable"] summary').click();
  await page.locator('[data-rp-customize-page="settings-access"]').click();
  const select = page.locator("#rp-person");
  await expect(select).toBeDisabled();
  await expect(page.locator("#aa-panel-personal")).toContainText("이 역할에 추가 권한을 설정할 수 있는 활성 계정이 없습니다.");
  await page.locator("#rp-all-people").click();
  await select.selectOption(person);
  const checkbox = page.locator('[data-rp-target-page="settings-access"] input');
  await expect(checkbox).toBeFocused();
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  const program = page.locator('[data-rp-person-page="education-programs"]');
  await expect(program).not.toBeChecked();
  await expect(program).toBeEnabled();
  await page.locator("#rp-target-save").click();
  await expect(checkbox).toBeChecked();
  await expect(checkbox.locator("..")).toContainText("개인 추가");
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls);
  expect(calls).toEqual([{ type: "savePersonPages", userId: person, expectedRevision: 2, expectedAccountRevision: 1, extraPages: ["settings-access"] }]);
  await expect(page.locator("#aa-panel-personal")).toContainText("자료 조회·수정·승인");
});

test("role-wide page grants are explicit and a person's base role can be saved independently of their additional pages", async ({ page }) => {
  await setup(page, true);
  const person = "a3000000-0000-4000-8000-000000000001";
  await page.evaluate(person => {
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    f.state.snapshot!.assignments = [{ userId: person, displayName: "검증용 역할 대상", role: "education", canAssign: true,
      canCustomize: true, accountRevision: 3, source: "default", eligiblePages: ["dashboard-staff"], extraPages: ["operations-inventory"] }];
    f.emit();
  }, person);
  await page.locator("[data-rp-extend-page=education-programs]").click();
  await page.locator('[data-rp-section=unavailable] summary').click();
  await page.locator("[data-rp-page=settings-access]").check();
  expect(await page.locator("#aa-panel-pages").evaluate(panel => panel.getBoundingClientRect().right <= innerWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1)).toBe(true);
  await page.locator("#rp-save").click();
  await page.getByRole("tab", { name: "개인별 페이지 접근 권한 추가" }).click();
  const tabs = page.locator("#role-page-access-workspace .rp-tabs [role=tab]");
  await expect(tabs).toHaveText(["사람별 권한 배분", "권한별 페이지 설정", "개인별 페이지 접근 권한 추가"]);
  const tabPositions = await tabs.evaluateAll(controls => controls.map(control => {
    const box = control.getBoundingClientRect(); return { top: Math.round(box.top), left: box.left, right: box.right };
  }));
  expect(new Set(tabPositions.map(box => box.top)).size).toBe(1);
  expect(tabPositions[1].right).toBeLessThanOrEqual(tabPositions[2].left);
  await page.locator("#aa-panel-personal").getByLabel("이름", { exact: true }).selectOption(person);
  expect(await page.locator("#aa-panel-personal").evaluate(panel => Array.from(panel.querySelectorAll("select, input, button")).filter(el => !el.closest("[hidden]")).every(el => {
    const rect = el.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth + 1;
  }))).toBe(true);
  const role = page.locator("#rp-person-role"), roleSave = page.locator("#rp-person-role-save");
  await expect(role).toHaveValue("education");
  await expect(page.locator("#rp-person-current-role")).toHaveText("교육팀");
  const granted = page.locator("[data-rp-person-page=settings-access]");
  await expect(granted).toBeChecked(); await expect(granted).toBeDisabled();
  await expect(granted.locator("..")).toContainText("역할 기본");
  const extra = page.locator("[data-rp-person-page=operations-inventory]");
  await extra.uncheck();
  await expect(role).toBeDisabled();
  await page.locator("#rp-person-revert").click();
  await role.selectOption("deputy");
  await expect(extra).toBeDisabled();
  await roleSave.click();
  await expect(page.locator("#rp-person-current-role")).toHaveText("부원장");
  await expect(extra).toBeChecked(); await expect(extra).toBeEnabled();
  await expect(granted).not.toBeChecked(); await expect(granted).toBeEnabled();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls);
  expect(calls[0]).toMatchObject({ type: "saveRolePages", role: "education", roleExceptionPages: ["education-programs", "settings-access"] });
  expect(calls[1]).toEqual({ type: "assignPageRole", role: "deputy", userId: person, expectedRevision: 3, expectedAccountRevision: 3 });
  expect(calls).toHaveLength(2);
});
