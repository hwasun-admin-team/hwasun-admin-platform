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
          Object.assign(state.snapshot!.roles!.find(r => r.role === raw.role)!, { allowedPages: raw.allowedPages, roleExceptionPages: raw.roleExceptionPages, blockedPages: raw.blockedPages });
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
  await expect(page.locator("#aa-tab-menus")).toBeFocused();
  await expect(page.locator("#aa-tab-menus")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-tab-pages")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-panel-pages")).toBeVisible();
  await expect(page).toHaveURL(/permissionTab=pages/);
  await expect(page.locator("#person-input")).not.toBeVisible();
  await expect(page.locator("#rp-role option")).toHaveText(["원장", "부원장", "교육팀장", "교육팀", "행정팀", "자원봉사자", "보조인력", "외부강사"]);
  const policy = page.locator("#aa-panel-pages");
  await expect(policy.locator("[data-rp-menu-area] > h3")).toHaveText(["업무 공간", "교육팀 업무", "행정팀 업무", "공통 업무", "개발 및 설정 메뉴", "계정·도움말"]);
  const common = policy.locator("[data-rp-menu-area]").filter({ has: page.getByRole("heading", { name: "공통 업무", exact: true }) });
  await expect(common.locator("[data-rp-section] h4")).toHaveText([/통합 업무분장/, /기관운영/, /문서·자료/, /평가·성과/]);
  const duties = common.locator('[data-rp-row="common-staff-duties"]');
  await expect(duties).toContainText("별도 권한");
  await expect(duties.getByRole("radio")).toHaveCount(0);
  const inventory = common.locator('[data-rp-page="operations-inventory"][value="all"]');
  const inventoryRow = common.locator('[data-rp-row="operations-inventory"]');
  await expect(inventoryRow.getByRole("radiogroup")).toHaveAccessibleName("물품관리 · 도서관리");
  await expect(inventoryRow.getByRole("radiogroup")).toHaveAccessibleDescription(/메뉴 허용과 사람별 물품관리 조회 권한.*수정·등록 권한/);
  await expect(inventory).not.toBeChecked();
  await inventory.check();
  const program = page.locator('[data-rp-page="education-programs"][value="individual"]');
  await expect(page.locator('[data-rp-page="education-programs"][value="limited"]')).toBeChecked();
  await program.check();
  await expect(program).toBeFocused();
  await expect(page.locator("#rp-save")).toBeEnabled();
  await page.locator("#rp-role").selectOption("instructor");
  const admin = page.locator('[data-rp-page="settings-access"][value="all"]');
  await expect(admin).toBeEnabled();
  await expect(admin).not.toBeChecked();
  await page.locator("#rp-role").selectOption("education");
  await expect(program).toBeChecked();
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

test("operating settings keep operator and institution controls separate from menu policies", async ({ page }) => {
  await setup(page, false);
  await expect(page.locator("#aa-tab-operators")).toBeHidden();
  await page.locator("#aa-tab-operations").click();
  await expect(page.locator("#aa-tab-operators")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-tab-institution")).toHaveAttribute("aria-selected", "false");
  await expect(page.locator("#aa-tab-operators")).toHaveAccessibleName("전체관리자");
  await expect(page.locator("#aa-tab-institution")).toHaveAccessibleName("기관 연결");
  await page.locator("#aa-tab-operators").press("ArrowRight");
  await expect(page.locator("#aa-tab-institution")).toBeFocused();
  await expect(page).toHaveURL(/permissionTab=institution/);
  await expect(page.locator("#aa-tab-institution")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-tab-operators")).toHaveAttribute("aria-selected", "false");
  await page.locator("#aa-tab-menus").click();
  await expect(page.locator("#aa-tab-institution")).toBeHidden();
  await expect(page.locator("#aa-panel-pages")).toBeVisible();
  await page.locator("#aa-tab-operations").click();
  await expect(page.locator("#aa-tab-institution")).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls)).toEqual([]);
});

test("a direct policy link handles zero choices, concurrent updates and manager revocation", async ({ page }) => {
  await setup(page, true);
  await expect(page.locator("#aa-tab-menus")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-tab-pages")).toHaveAttribute("aria-selected", "true");
  await page.locator("#rp-clear").click();
  await expect(page.locator('[data-rp-fixed="account"]')).toHaveText("항상 허용");
  await expect(page.locator('[data-rp-page="account"]')).toHaveCount(0);
  await page.locator("#rp-save").click();
  await expect(page.locator("#rp-save")).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls[0])).toMatchObject({ allowedPages: [] });
  await page.locator("#rp-default").click();
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).rolePageFixture; f.state.snapshot!.revision++; f.emit(); });
  await expect(page.locator(".rp-change")).toContainText("다른 관리자");
  await expect(page.locator("#rp-save")).toBeDisabled();
  await page.locator("#rp-revert").click();
  await expect(page.locator('[data-rp-page="education-programs"][value="individual"]')).toBeChecked();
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
  await expect(page.locator("#aa-tab-menus")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-tab-personal")).toHaveAttribute("aria-selected", "true");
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
  await page.locator("#aa-tab-menus").click();
  await page.locator("#aa-tab-pages").click();
  await expect(page.locator("#rp-notice")).toHaveText("새 관리자 설정");
  await expect(page.locator("[data-rp-page=education-programs][value=limited]")).toBeChecked();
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
  await page.locator("#aa-tab-menus").click();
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
  await expect(page.locator("#aa-panel-personal")).toHaveAccessibleDescription(/자료 조회·수정·승인은 업무 권한을 따릅니다/);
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
  await page.locator("[data-rp-page=education-programs][value=all]").check();
  await page.locator("[data-rp-page=settings-access][value=all]").check();
  expect(await page.locator("#aa-panel-pages").evaluate(panel => panel.getBoundingClientRect().right <= innerWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1)).toBe(true);
  await page.locator("#rp-save").click();
  await page.locator("#aa-tab-personal").click();
  await expect(page.locator("#aa-tab-menus")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#aa-tab-personal")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/permissionTab=personal/);
  await expect(page.locator("#aa-tab-pages")).toHaveAccessibleName("역할별 기본 메뉴");
  await expect(page.locator("#aa-tab-personal")).toHaveAccessibleName("개인별 추가 메뉴");
  const primary = [
    ["review", "관리자 검토"], ["people", "업무 계정"], ["menus", "메뉴 권한"],
    ["operations", "운영 설정"], ["history", "변경 이력"],
  ];
  for (const [key, label] of primary) {
    const tab = page.locator("#aa-tab-" + key);
    await expect(tab).toBeVisible();
    await expect(tab).toHaveAccessibleName(label);
  }
  for (const group of [primary.map(([key]) => key), ["pages", "personal"]]) {
    const controls = page.locator(group.map(key => "#aa-tab-" + key).join(","));
    await expect(controls).toHaveCount(group.length);
    const positions = await controls.evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect();
      return { top: Math.round(box.top), left: box.left, right: box.right };
    }));
    expect(new Set(positions.map(box => box.top)).size).toBe(1);
    for (let i = 1; i < positions.length; i++) expect(positions[i - 1].right).toBeLessThanOrEqual(positions[i].left + 1);
  }
  await page.locator("#aa-panel-personal").getByLabel("이름", { exact: true }).selectOption(person);
  expect(await page.locator("#aa-panel-personal").evaluate(panel => Array.from(panel.querySelectorAll("select, input, button")).filter(el => !el.closest("[hidden]")).every(el => {
    const rect = el.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth + 1;
  }))).toBe(true);
  const role = page.locator("#rp-person-role"), roleSave = page.locator("#rp-person-role-save");
  await expect(role).toHaveValue("education");
  await expect(role).toBeHidden();
  await page.getByText("기본 역할 변경", { exact: true }).click();
  await expect(role).toBeVisible();
  await expect(page.locator("#rp-person-current-role")).toHaveText("교육팀");
  const granted = page.locator("[data-rp-person-page=settings-access]");
  await expect(granted).toBeChecked(); await expect(granted).toBeDisabled();
  await expect(granted.locator("..")).toContainText("역할 허용");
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

test("a saved shared page is inherited in the personal editor and stays under its sidebar menu", async ({page}) => {
  await setup(page, true);
  const member = "a3000000-0000-4000-8000-000000000001";
  await page.evaluate(member => {
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    f.state.snapshot!.assignments = [{ userId: member, displayName: "검증용 교육팀", role: "education", canAssign: true,
      canCustomize: true, accountRevision: 1, source: "assigned", eligiblePages: ["dashboard-staff"], extraPages: [] }];
    f.emit();
  }, member);
  const row = '[data-rp-row=operations-meetings]';
  await page.locator(row).getByRole("radio", {name: "회의 관리 모두 허용"}).check();
  await expect(page.locator(`[data-rp-section=operations] ${row}`)).toBeVisible();
  await page.locator("#rp-save").click();
  await expect(page.locator(`[data-rp-section=operations] ${row} .rp-overlap-tag`)).toHaveText("기본 · 공통");
  await expect(page.locator(row)).toHaveCount(1);
  await page.locator("#aa-tab-personal").click();
  await page.locator("#rp-person").selectOption(member);
  const personal = page.locator('[data-rp-person-page=operations-meetings]');
  await expect(personal).toHaveCount(1);
  await expect(personal).toBeChecked();
  const operations = page.locator('#aa-panel-personal [data-rp-section=operations]');
  await expect(operations.locator('label').filter({has: personal}).locator(".rp-overlap-tag")).toBeVisible();
});

test("role page choices show overlap once and persist an absolute block distinctly from individual access", async ({ page }) => {
  if (test.info().project.name === "mobile") await page.setViewportSize({ width: 320, height: 760 });
  await setup(page, true);
  await page.locator("#rp-role").selectOption("admin");
  const inventory = page.locator('[data-rp-row="operations-inventory"]');
  await expect(inventory).toHaveCount(1);
  await expect(page.locator('[data-rp-section=operations] [data-rp-row="operations-inventory"] .rp-overlap-tag')).toHaveText("기본 · 공통");
  const block = inventory.getByRole("radio", { name: "물품관리 차단" });
  await block.check();
  await expect(block).toBeFocused();
  await expect(inventory.getByRole("radio", { checked: true })).toHaveAccessibleName("물품관리 차단");
  await expect(inventory.locator("[data-rp-customize-page]")).toHaveCount(0);
  await page.locator("#rp-save").click();
  await expect(block).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls[0])).toMatchObject({ role: "admin", blockedPages: ["operations-inventory"] });
  await page.locator("#rp-policy-search").fill("공통 업무 도서관리");
  await expect(inventory).toBeVisible();
  await expect(page.locator("#aa-panel-pages [data-rp-row]:visible")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  await page.locator("#rp-policy-search").fill("없는페이지999");
  await expect(page.locator("[data-rp-search-empty]")).toBeVisible();
  await page.locator("#rp-policy-search").fill("");
  await page.locator("#rp-clear").click();
  await expect(block).toBeChecked();
  await inventory.getByRole("radio", { name: "물품관리 개별 지정" }).check();
  await page.locator("#rp-save").click();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls[1])).toMatchObject({ role: "admin", allowedPages: [], blockedPages: [] });
  await expect(inventory.locator("[data-rp-customize-page]")).toBeEnabled();
});

test("personal editor lists role blocks once, filters Korean page names and saves additions across filters", async ({ page }) => {
  await setup(page, false);
  const person = "a3000000-0000-4000-8000-000000000002";
  await page.evaluate(person => {
    const fixture = (window as unknown as FixtureWindow).rolePageFixture;
    const snap = fixture.state.snapshot!;
    const admin = snap.roles!.find(policy => policy.role === "admin")!;
    admin.blockedPages = ["settings-access"];
    snap.assignments = [{ userId: person, displayName: "검증용 행정 담당자", role: "admin", canAssign: true, canCustomize: true,
      source: "default", accountRevision: 4, eligiblePages: ["dashboard-staff", "operations-inventory"], extraPages: ["operations-meetings"] }];
    fixture.emit();
  }, person);
  await page.locator("#aa-tab-menus").click();
  await page.locator("#aa-tab-personal").click();
  const panel = page.locator("#aa-panel-personal");
  await panel.getByLabel("이름", { exact: true }).selectOption(person);
  const inventory = panel.locator("[data-rp-person-page=operations-inventory]");
  await expect(inventory).toHaveCount(1);
  await expect(inventory).toBeChecked();
  await expect(inventory.locator("..")).toContainText("기본·공통");
  await expect(inventory.locator("..")).toContainText("역할 허용");
  expect(await inventory.evaluate(box => getComputedStyle(box).outlineColor)).toBe("rgb(180, 90, 28)");
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const filter = panel.getByLabel("접근 상태");
  const search = panel.getByLabel("페이지 찾기");
  await filter.selectOption("blocked");
  const blocked = panel.locator("[data-rp-person-page=settings-access]");
  await expect(blocked).toBeVisible();
  await expect(blocked).not.toBeChecked();
  await expect(blocked).toBeDisabled();
  await expect(blocked.locator("..")).toContainText("× 역할 차단");
  await expect(inventory).toBeHidden();
  await filter.selectOption("personal");
  await expect(panel.locator("[data-rp-person-page=operations-meetings]")).toBeChecked();
  await expect(blocked).toBeHidden();
  await filter.selectOption("available");
  await search.fill("수강배정");
  await expect(search).toBeFocused();
  const enrollments = panel.locator("[data-rp-person-page=education-enrollments]");
  await expect(enrollments).toBeVisible();
  await expect(panel.locator("#rp-person-results")).toHaveText("페이지 1개");
  await enrollments.check();
  await expect(panel.locator("#rp-person-change")).toHaveText("저장 전 변경 · 추가 1개 · 회수 0개");
  await expect(panel.locator("#rp-person-save")).toHaveAccessibleName("개인 추가 권한 저장");
  await expect(panel.locator("#rp-person-results")).toContainText("조건에 맞는 페이지가 없습니다");
  await panel.locator("#rp-person-clear-filters").click();
  await expect(search).toBeFocused();
  await expect(enrollments).toBeChecked();
  await panel.locator("#rp-person-save").click();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls)).toEqual([{
    type: "savePersonPages", userId: person, expectedRevision: 2, expectedAccountRevision: 4, extraPages: ["education-enrollments", "operations-meetings"],
  }]);
  // A saved role block also invalidates a personal draft already open in another session.
  const pending = panel.locator("[data-rp-person-page=finance-budgets]");
  await pending.check();
  await expect(panel.locator("#rp-person-save")).toBeEnabled();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    const snap = f.state.snapshot!;
    snap.roles!.find(item => item.role === "admin")!.blockedPages.push("finance-budgets");
    snap.revision++;
    f.emit();
  });
  await expect(pending).not.toBeChecked();
  await expect(pending).toBeDisabled();
  await expect(panel.locator("#rp-person-save")).toBeDisabled();
  await panel.locator("#rp-person-revert").click();
  await expect(enrollments).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls)).toHaveLength(1);
  await panel.getByRole("button", { name: "역할 페이지 설정", exact: true }).click();
  await expect(page.locator("#aa-tab-pages")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#rp-role")).toHaveValue("admin");
});

test("sidebar filters keep personal drafts separate and review only the requested menu changes", async ({ page }) => {
  if (test.info().project.name === "mobile") await page.setViewportSize({ width: 320, height: 760 });
  await setup(page, false);
  const member = "a3000000-0000-4000-8000-000000000001";
  const other = "a3000000-0000-4000-8000-000000000002";
  await page.evaluate(({ member, other }) => {
    const f = (window as unknown as FixtureWindow).rolePageFixture;
    const snap = f.state.snapshot!;
    snap.roles!.find(r => r.role === "education")!.blockedPages = ["operations-meals"];
    snap.assignments = [member, other].map((userId, index) => ({
      userId, displayName: "검증용 교육 담당자 " + index, role: "education", canAssign: true, canCustomize: true,
      accountRevision: 3, source: "default", eligiblePages: ["dashboard-staff"], extraPages: ["operations-meetings"],
    }));
    f.emit();
  }, { member, other });
  await page.locator("#aa-tab-menus").click();
  await page.locator("#aa-tab-personal").click();
  const panel = page.locator("#aa-panel-personal");
  const person = panel.locator("#rp-person");
  await person.selectOption(member);
  const menu = panel.getByLabel("상위 메뉴");
  const filter = panel.getByLabel("접근 상태");
  const search = panel.getByLabel("페이지 찾기");
  await expect(menu.locator('optgroup[label="공통 업무"] option')).toHaveText(["통합 업무분장", "기관운영", "문서·자료", "평가·성과"]);
  await menu.selectOption({ label: "기관운영" });
  await expect(panel.locator("[data-rp-section]:visible")).toHaveAttribute("data-rp-section", "operations");
  await expect(filter.locator("option[value=personal]")).toHaveText("개인 추가 (1)");
  await expect(filter.locator("option[value=blocked]")).toHaveText("역할 차단 (1)");
  await expect(panel.locator("[data-rp-person-page=operations-meals]")).toBeDisabled();
  const meeting = panel.locator("[data-rp-person-page=operations-meetings]");
  const budget = panel.locator("[data-rp-person-page=finance-budgets]");
  await meeting.uncheck();
  await expect(meeting.locator("..")).toContainText("회수 예정");
  await menu.selectOption({ label: "예산·회계" });
  await expect(meeting).toBeHidden();
  await expect(budget).toHaveAccessibleDescription(/개인정보.*업무 권한 확인/);
  await budget.check();
  await expect(budget.locator("..")).toContainText("추가 예정");
  await search.fill("없는 메뉴");
  await panel.getByRole("button", { name: "변경만 보기" }).click();
  await expect(menu).toHaveValue("");
  await expect(search).toHaveValue("");
  await expect(filter).toHaveValue("changed");
  await expect(panel.locator("[data-rp-person-page]:visible")).toHaveCount(2);
  await expect(meeting).toBeVisible();
  await expect(budget).toBeVisible();
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await person.selectOption(other);
  await expect(filter).toHaveValue("all");
  await expect(meeting).toBeChecked();
  await expect(budget).not.toBeChecked();
  await expect(panel.locator("#rp-person-save")).toBeDisabled();
  await person.selectOption(member);
  await expect(meeting).not.toBeChecked();
  await expect(budget).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls)).toHaveLength(0);
  await panel.locator("#rp-person-save").click();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls)).toEqual([{
    type: "savePersonPages", userId: member, expectedRevision: 2, expectedAccountRevision: 3, extraPages: ["finance-budgets"],
  }]);
});

test("personal page choices follow the current sidebar and save one permission for inventory and library", async ({ page }) => {
  await setup(page, false);
  const member = "a3000000-0000-4000-8000-000000000001";
  await page.evaluate(member => {
    const fixture = (window as unknown as FixtureWindow).rolePageFixture;
    fixture.state.snapshot!.assignments = [{ userId: member, displayName: "검증용 교육 담당자", role: "education",
      canAssign: true, canCustomize: true, accountRevision: 1, source: "assigned",
      eligiblePages: ["dashboard-staff", "education-calendar"], extraPages: [] }];
    fixture.emit();
  }, member);
  await page.locator("#aa-tab-menus").click();
  await page.locator("#aa-tab-personal").click();
  const panel = page.locator("#aa-panel-personal");
  await panel.getByLabel("이름", { exact: true }).selectOption(member);
  await expect(panel.locator("[data-rp-menu-area] > h3")).toHaveText([
    "업무 공간", "교육팀 업무", "행정팀 업무", "공통 업무", "개발 및 설정 메뉴", "계정·도움말",
  ]);
  expect(await panel.locator("[data-rp-section]").evaluateAll(groups => groups.map(group => group.getAttribute("data-rp-section")))).toEqual([
    "dashboard", "approval", "education", "learners", "instructors", "hr", "finance", "duty",
    "operations", "documents", "evaluation", "development", "settings", "personal", "auth",
  ]);
  const operations = panel.locator("[data-rp-section=operations]");
  await expect(operations.getByRole("heading", { name: /기관운영/ })).toBeVisible();
  expect(await operations.locator("[data-rp-person-page]").evaluateAll(pages => pages.map(page => page.getAttribute("data-rp-person-page")))).toEqual([
    "operations-meetings", "operations-plans", "operations-meals", "operations-inventory", "operations-safety", "operations-volunteers",
  ]);
  await expect(panel.locator("[data-rp-person-page=education-calendar]")).toHaveAccessibleName(/^시간표(?:\s|$)/);
  const staffDuty = panel.locator("[data-rp-section=duty]");
  await expect(staffDuty.getByRole("heading", { name: /통합 업무분장/ })).toBeVisible();
  await expect(staffDuty).toContainText("별도 권한");
  await expect(staffDuty).toContainText("내 캘린더 · 업무분장표");
  await expect(staffDuty.getByRole("checkbox")).toHaveCount(0);

  const search = panel.getByLabel("페이지 찾기");
  const inventory = operations.locator("[data-rp-person-page=operations-inventory]");
  await expect(inventory.locator("xpath=ancestor::label")).toContainText("물품관리");
  await expect(inventory.locator("xpath=ancestor::label")).toContainText("도서관리");
  for (const name of ["도서관리", "물품관리", "기관운영 도서관리", "공통 업무 도서관리"]) {
    await search.fill(name);
    await expect(inventory).toBeVisible();
    await expect(panel.locator("[data-rp-person-page]:visible")).toHaveCount(1);
    await expect(panel.locator("[data-rp-menu-area]:visible > h3")).toHaveText("공통 업무");
  }
  await search.fill("도서관리");
  await inventory.check();
  await panel.locator("#rp-person-save").click();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).rolePageFixture.calls)).toEqual([{
    type: "savePersonPages", userId: member, expectedRevision: 2, expectedAccountRevision: 1, extraPages: ["operations-inventory"],
  }]);
});
