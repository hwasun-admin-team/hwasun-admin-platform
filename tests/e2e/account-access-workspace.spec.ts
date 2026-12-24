import { expect, test, type Page } from "@playwright/test";
import type { AccessAccount, AccessAdmin, AccessCommand, AccessEntry, AccessPermissions, AccessState, TeacherPrograms } from "../../src/account-access-types";
import type { AccountAccessWorkspace, AccountEntryWorkspace, TeacherProgramsWorkspace } from "../../src/account-access-workspace";
import type { OpsViewState } from "../../src/operations-types";
import type { PeopleState } from "../../src/people-types";
import type { RolePageAccessState } from "../../src/role-page-access-types";
import { rolePageFixtureSnapshot } from "../role-page-fixture";

const owner = "91000000-0000-4000-8000-000000000001", applicant = "91000000-0000-4000-8000-000000000002", staff = "91000000-0000-4000-8000-000000000003";
const project = "92000000-0000-4000-8000-000000000001", otherProject = "92000000-0000-4000-8000-000000000002";
const instructor = "93000000-0000-4000-8000-000000000001", requestId = "94000000-0000-4000-8000-000000000001", programId = "95000000-0000-4000-8000-000000000001";
type Mode = "entry" | "admin" | "teacher" | "disconnected";
type Call = { command: AccessCommand; projectId: string | null; requestId: string };
type Fixture = { state: AccessState; entry: AccessEntry; admin: AccessAdmin; rolePageState?: RolePageAccessState; programs: TeacherPrograms; operationsState: OpsViewState; peopleState: PeopleState; calls: Call[]; flags: { uncertain: boolean; conflict: boolean; hold: boolean }; release?: () => void; emit(): void; show(mode: Mode, projectId?: string): void; entryWorkspace: AccountEntryWorkspace; adminWorkspace: AccountAccessWorkspace; teacherWorkspace: TeacherProgramsWorkspace };
type FixtureWindow = Window & { accountAccessFixture: Fixture };

async function showAdminArea(page: Page, area: "signups" | "links" | "institution" | null) {
  await page.evaluate(area => (window as unknown as FixtureWindow).accountAccessFixture.adminWorkspace.showReviewQueue(area), area);
}

async function expandAccount(page: Page, userId: string) {
  const disclosure = page.locator(`button[data-aa-disclosure="${userId}"]`);
  await expect(disclosure).toBeVisible();
  if (await disclosure.getAttribute("aria-expanded") !== "true") await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  const detailId = await disclosure.getAttribute("aria-controls");
  expect(detailId).toBeTruthy();
  const detail = page.locator(`[id="${detailId}"]`);
  await expect(detail).toBeVisible();
  return detail;
}

async function editAccount(page: Page, userId: string) {
  const detail = await expandAccount(page, userId);
  await detail.locator(`[data-aa-edit="${userId}"]`).click();
}


async function openAdvancedPermissions(page: Page) {
  const panel = page.locator("#aa-advanced-permissions");
  if (!(await panel.evaluate(element => (element as HTMLDetailsElement).open))) await panel.locator("summary").click();
  await expect(panel).toHaveJSProperty("open", true);
}
async function expectContainedPage(page: Page) {
  const layout = await page.evaluate(() => ({
    viewport: innerWidth,
    page: document.documentElement.scrollWidth,
    overflow: Array.from(document.querySelectorAll<HTMLElement>(".account-access-workspace, .account-access-workspace *")).flatMap(element => {
      const box = element.getBoundingClientRect();
      return box.width && box.right > innerWidth + 1 ? [{ tag: element.tagName, id: element.id, classes: element.className, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, right: Math.round(box.right) }] : [];
    }).slice(0, 45),
  }));
  expect(layout.page, JSON.stringify(layout)).toBeLessThanOrEqual(layout.viewport);
}

async function setup(page: Page, mode: Mode, withPagePolicy = false) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  const roleSnapshot = withPagePolicy ? rolePageFixtureSnapshot({ actorId: owner, projectId: project, role: "operator", canManage: true }) : undefined;
  await page.evaluate(async ({ mode, owner, applicant, staff, project, instructor, requestId, programId, roleSnapshot }) => {
    const source = "/src/account-access-workspace.ts", model = "/src/account-access-model.ts";
    const { AccountEntryWorkspace, AccountAccessWorkspace, TeacherProgramsWorkspace } = await import(/* @vite-ignore */ source);
    const { emptyAccessPermissions, parseAccessCommand } = await import(/* @vite-ignore */ model);
    const peopleModel = "/src/people-model.ts";
    const { emptyPeopleData } = await import(/* @vite-ignore */ peopleModel);
    const all = emptyAccessPermissions(), teacher = emptyAccessPermissions(), staffPermissions = emptyAccessPermissions();
    for (const row of Object.values(all) as { read: boolean; write: boolean; delete: boolean }[]) row.read = row.write = row.delete = true;
    teacher.programs.read = teacher.enrollments.read = teacher.documents.read = true; staffPermissions.programs.read = true;
    const actorId = mode === "entry" || mode === "teacher" ? applicant : owner;
    const entry: AccessEntry = { contractVersion: "account-access-1", actorId, institutions: [{ projectId: project, label: "SYNTHETIC_INSTITUTION", code: "synthetic" }], projects: mode === "entry" || mode === "disconnected" ? [] : [{ id: project, label: "SYNTHETIC_INSTITUTION", code: "synthetic", canManage: mode === "admin", mode: mode === "admin" ? "operator" : "instructor", permissions: mode === "admin" ? all : teacher, accountRevision: mode === "admin" ? 0 : 1, instructorId: mode === "admin" ? null : instructor }], requests: [] };
    const admin: AccessAdmin = { contractVersion: "account-access-1", projectId: project, institution: { code: "synthetic", label: "SYNTHETIC_INSTITUTION", enabled: true, revision: 2 }, requests: [{ id: requestId, projectId: project, userId: applicant, email: "synthetic-applicant@example.invalid", name: "SYNTHETIC_INSTRUCTOR", phone: "000-0000-0000", status: "pending", revision: 3, createdAt: "2026-11-12T00:00:00Z", candidateIds: [instructor] }], accounts: [{ userId: staff, email: "synthetic-staff@example.invalid", name: "SYNTHETIC_STAFF", kind: "staff", status: "active", instructorId: null, revision: 2, permissions: staffPermissions }], instructors: [{ id: instructor, name: "SYNTHETIC_INSTRUCTOR", phone: "000-0000-0000", revision: 4 }] };
    const programs: TeacherPrograms = { contractVersion: "teacher-programs-1", projectId: project, instructorId: instructor, instructorName: "SYNTHETIC_INSTRUCTOR", programs: [{ id: programId, revision: 2, data: { sourceId: "synthetic-source-program", title: "SYNTHETIC_ASSIGNED_PROGRAM", category: "SYNTHETIC_EDUCATION", academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "11:00", room: "SYNTHETIC_ROOM", active: true, scheduleMode: "weekly", sessionDates: [], capacity: null, instructorName: "SYNTHETIC_INSTRUCTOR", notes: "" }, learners: [{ id: "96000000-0000-4000-8000-000000000001", institutionNumber: "SYNTHETIC-HSL-001", name: "SYNTHETIC_ASSIGNED_LEARNER", status: "active", enrollmentStatus: "active" }] }] };
    const operationsState: OpsViewState = { phase: "ready", busy: false, message: "SYNTHETIC_PROGRAMS_READY", snapshot: { contractVersion: "operations-ledger-1", projectId: project, role: "operator", programs: programs.programs.map(row => ({ id: row.id, revision: row.revision, data: structuredClone(row.data), updatedAt: "2026-11-12T00:00:00Z", updatedBy: owner })), learners: [], enrollments: [], items: [], purchases: [], movements: [] } };
    const peopleState: PeopleState = { phase: "ready", busy: false, message: "SYNTHETIC_DIRECTORY_READY", mutationOutcome: "none", snapshot: { contractVersion: "people-directory-1", projectId: project, people: [{ id: instructor, kind: "instructor", revision: 4, baseRevision: null, institutionNumber: null, data: { ...emptyPeopleData(), name: "SYNTHETIC_INSTRUCTOR", phone: "000-0000-0000" }, source: null, updatedAt: "2026-11-12T00:00:00Z", updatedBy: owner }], fields: [], assignments: [{ programId, instructorId: instructor, revision: 1, notes: "" }], imports: [] } };
    const state: AccessState = { phase: mode === "disconnected" ? "disconnected" : "ready", actorId: mode === "disconnected" ? null : actorId, entry: mode === "disconnected" ? null : structuredClone(entry), admin: mode === "admin" ? structuredClone(admin) : null, programs: mode === "teacher" ? structuredClone(programs) : null, busy: false, message: "SYNTHETIC_VERIFIED_SCOPE", mutationOutcome: "none" };
    const listeners = new Set<() => void>(), receipts = new Set<string>(), calls: Call[] = [], flags = { uncertain: false, conflict: false, hold: false };
    const emit = () => listeners.forEach(listener => listener());
    const fixture = { state, entry, admin, programs, operationsState, peopleState, calls, flags, emit } as Fixture;
    let currentMode = mode;
    const port = {
      state: () => structuredClone(state), subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
      async refresh() { if (state.phase === "denied" || !state.actorId) return false; state.phase = "ready"; state.entry = structuredClone(entry); state.admin = currentMode === "admin" ? structuredClone(admin) : null; state.programs = currentMode === "teacher" ? structuredClone(programs) : null; state.busy = false; emit(); return true; },
      async loadAdmin(id: string) { if (!state.entry?.projects.some(p => p.id === id && p.canManage)) return false; state.admin = structuredClone(admin); emit(); return true; },
      async loadPrograms(id: string) { if (!state.entry?.projects.some(p => p.id === id && p.mode === "instructor")) return false; state.programs = structuredClone(programs); emit(); return true; },
      async execute(raw: AccessCommand, selectedProject: string | null, request = crypto.randomUUID()) {
        const command = parseAccessCommand(raw), requestedActor = state.actorId; calls.push({ command: structuredClone(command), projectId: selectedProject, requestId: request }); state.busy = true; emit();
        if (flags.hold) { flags.hold = false; await new Promise<void>(resolve => { fixture.release = resolve; }); }
        if (state.phase === "denied" || !state.actorId || state.actorId !== requestedActor) { state.busy = false; emit(); return false; }
        if (flags.conflict) {
          flags.conflict = false; state.busy = false; state.mutationOutcome = "conflict"; state.message = "다른 운영자가 권한을 먼저 변경했습니다.";
          const account = admin.accounts.find(row => row.userId === staff); if (account) { account.revision++; account.name = "SYNTHETIC_OTHER_OPERATOR_NAME"; }
          emit(); return false;
        }
        if (!receipts.has(request)) {
          if (command.type === "requestLink") entry.requests.push({ id: crypto.randomUUID(), projectId: project, name: command.name, phone: command.phone, status: "pending", revision: 1, createdAt: "2026-11-12T00:01:00Z" });
          if (command.type === "cancelRequest") { const row = entry.requests.find(row => row.id === command.id); if (row) { row.status = "cancelled"; row.revision++; } }
          if (command.type === "configureInstitution") admin.institution = { code: command.code, label: command.label, enabled: command.enabled, revision: command.expectedRevision + 1 };
          if (command.type === "approveLink" || command.type === "rejectLink") {
            const row = admin.requests.find(row => row.id === command.requestId)!; row.status = command.type === "approveLink" ? "approved" : "rejected"; row.revision++;
            if (command.type === "approveLink") admin.accounts.push({ userId: row.userId, email: row.email, name: row.name, kind: "instructor", status: "active", instructorId: command.instructorId, revision: 1, permissions: structuredClone(teacher) });
          }
          if (command.type === "saveAccount") {
            const old = admin.accounts.find(row => row.userId === command.userId), record: AccessAccount = { userId: command.userId, email: old?.email || "synthetic-new@example.invalid", name: command.name, kind: command.kind, status: command.status, instructorId: command.instructorId, revision: command.expectedRevision + 1, permissions: structuredClone(command.permissions), inventoryReceiveEligible: old?.inventoryReceiveEligible && command.status === "active" };
            if (old?.inventoryReceiveDefault !== undefined) {
              if (!command.inheritInventoryReceiving && old.permissions.inventory.receive === false && record.permissions.inventory.receive === undefined) record.permissions.inventory.receive = false;
              record.inventoryReceiveDefault = old.inventoryReceiveDefault && record.status === "active";
              record.inventoryReceiveEffective = record.inventoryReceiveDefault && record.permissions.inventory.receive !== false;
            }
            admin.accounts = [record, ...admin.accounts.filter(row => row.userId !== record.userId)];
          }
          if (command.type === "unlinkAccount") { const row = admin.accounts.find(row => row.userId === command.userId); if (row) { row.status = "revoked"; row.revision++; } }
          receipts.add(request);
        }
        if (flags.uncertain) { flags.uncertain = false; state.busy = false; state.phase = "unavailable"; state.entry = null; state.admin = null; state.programs = null; state.mutationOutcome = "uncertain"; state.pendingRequestId = request; state.message = "합성 응답 손실 · 원래 요청 확인 필요"; emit(); return false; }
        state.busy = false; state.phase = "ready"; state.entry = structuredClone(entry); state.admin = currentMode === "admin" ? structuredClone(admin) : null; state.programs = currentMode === "teacher" ? structuredClone(programs) : null; state.mutationOutcome = "saved"; state.message = "서버 저장을 확인했습니다."; delete state.pendingRequestId; emit(); return true;
      },
    };
    const readPort = <T,>(value: T) => ({ state: () => structuredClone(value), subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }, async refresh() { emit(); return true; } });
    let rolePages;
    if (roleSnapshot) {
      const assignment = {
        userId: staff, displayName: "SYNTHETIC_STAFF", role: "education" as const, source: "assigned" as const, canAssign: true, canCustomize: true,
        accountRevision: 2, eligiblePages: ["education-programs"], extraPages: [],
      };
      roleSnapshot.assignments = [assignment];
      const rolePageState: RolePageAccessState = {
        phase: "ready", scope: { userId: owner, projectId: project }, snapshot: roleSnapshot, busy: false, message: "", mutationOutcome: "none",
      };
      fixture.rolePageState = rolePageState;
      rolePages = {
        ...readPort(rolePageState),
        async refresh() {
          const account = admin.accounts.find(row => row.userId === staff)!;
          assignment.accountRevision = account.revision;
          assignment.eligiblePages = ["education-programs", ...(account.permissions.inventory.read ? ["operations-inventory"] : [])];
          emit();
          return true;
        },
        async save() { return false; },
        async retry() { return false; },
      };
    }
    const entryWorkspace = new AccountEntryWorkspace(port), adminWorkspace = new AccountAccessWorkspace(port, { operations: readPort(operationsState), people: readPort(peopleState), rolePages }), teacherWorkspace = new TeacherProgramsWorkspace(port), host = document.createElement("section");
    document.body.replaceChildren(host);
    fixture.entryWorkspace = entryWorkspace; fixture.adminWorkspace = adminWorkspace; fixture.teacherWorkspace = teacherWorkspace;
    fixture.show = (next: Mode, scope = project) => {
      entryWorkspace.leave(); adminWorkspace.leave(); teacherWorkspace.leave(); currentMode = next;
      if (next === "entry" || next === "disconnected") { host.innerHTML = entryWorkspace.view(); entryWorkspace.mount(host); }
      if (next === "admin") { host.innerHTML = adminWorkspace.view(scope); adminWorkspace.mount(host, scope); }
      if (next === "teacher") { host.innerHTML = teacherWorkspace.view(scope); teacherWorkspace.mount(host, scope); }
    };
    (window as unknown as FixtureWindow).accountAccessFixture = fixture; fixture.show(mode);
  }, { mode, owner, applicant, staff, project, instructor, requestId, programId, roleSnapshot });
}

test("search by team and sidebar name shows the saved menu scope independently of data permissions", async ({ page }) => {
  await setup(page, "admin", true);
  const search = page.locator("#aa-account-search");
  await search.fill("교육팀 교육운영");
  const disclosure = page.locator(`[data-aa-disclosure="${staff}"]`);
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(`[data-aa-edit="${staff}"]`)).not.toBeVisible();
  await disclosure.press("Enter");
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  const row = await expandAccount(page, staff);
  await expect(row.locator(".aa-data-scope strong")).toHaveText("교육운영");
  await row.locator(".aa-menu-summary summary").click();
  await expect(row.locator(".aa-menu-summary")).toContainText("비공개 자료");
  await expect(row.locator(".aa-menu-summary")).toContainText("통합 업무분장");
  await expect(row.locator(".aa-menu-summary")).toContainText("내 캘린더 · 업무분장표");
  await expect(row.locator(".aa-menu-summary")).not.toContainText("로그인·접근 신청");
  await search.fill("내 캘린더");
  await expect(page.locator(`[data-aa-account="${staff}"]`)).toBeVisible();
  await expect((await expandAccount(page, staff)).locator("[data-aa-person-pages]")).toBeEnabled();
  await search.fill("행정팀");
  await expect(page.locator(`[data-aa-account="${staff}"]`)).toHaveCount(0);
  await expect(row).not.toBeVisible();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
});

test("directory filters, paging and a reviewed account target keep only one person's details visible", async ({ page }) => {
  await page.setViewportSize({width:320, height:800});
  await setup(page, "admin");
  const selectedId = await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    const source = f.admin.accounts[0];
    f.admin.accounts = Array.from({length:21}, (_, index) => ({
      ...structuredClone(source), userId:crypto.randomUUID(), name:"합성직원" + String(index + 1).padStart(2, "0"),
      email:"synthetic-" + index + "@example.invalid", status:index === 20 ? "suspended" : "active",
    }));
    f.state.admin = structuredClone(f.admin);
    f.emit();
    return f.admin.accounts[20].userId;
  });
  const rows = page.locator("#aa-account-results [data-aa-account]");
  await expect(rows).toHaveCount(20);
  await expect(page.locator("[data-aa-edit]")).toHaveCount(0);
  await page.locator("#aa-directory-next").click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("data-aa-account", selectedId);
  await page.locator("#aa-account-state-filter").selectOption("active");
  await expect(rows).toHaveCount(20);
  await page.locator("#aa-account-kind-filter").selectOption({label:"강사"});
  await expect(rows).toHaveCount(0);
  await page.evaluate(id => (window as unknown as FixtureWindow).accountAccessFixture.adminWorkspace.focusAccount(id), selectedId);
  const toggle = page.locator(`[data-aa-disclosure="${selectedId}"]`);
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`[data-aa-edit="${selectedId}"]`)).toBeFocused();
  await expect(page.locator("#aa-account-kind-filter")).toHaveValue("");
  await expect(page.locator("#aa-account-state-filter")).toHaveValue("");
  await expectContainedPage(page);
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("[data-aa-edit]")).toHaveCount(0);
  await page.locator("#aa-directory-prev").click();
  await expect(rows).toHaveCount(20);
  await rows.nth(0).locator("[data-aa-disclosure]").click();
  await rows.nth(1).locator("[data-aa-disclosure]").click();
  await expect(rows.nth(0).locator("[data-aa-disclosure]")).toHaveAttribute("aria-expanded", "false");
  await expect(rows.nth(1).locator("[data-aa-edit]")).toBeVisible();
  await expect(page.locator("[data-aa-edit]")).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
});

test("inventory ledger status follows the verified menu and saved account permissions", async ({ page }) => {
  await setup(page, "admin", true);
  const row = await expandAccount(page, staff);
  const status = row.locator("[data-aa-inventory-status]");
  const menu = "operations-inventory";
  await expect(row).toBeVisible();
  await expect(status).toHaveCount(0);
  await page.evaluate(menu => {
    const fixture = (window as unknown as FixtureWindow).accountAccessFixture;
    fixture.rolePageState!.snapshot!.roles!.find(role => role.role === "education")!.roleExceptionPages = [menu];
    fixture.emit();
  }, menu);
  await expect(status).toContainText("메뉴 허용 설정 · 원장 조회 미허용");
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await expect(page.getByRole("rowheader", { name: /물품관리.*물품 대장과 도서대장/ })).toBeVisible();
  await page.getByRole("checkbox", { name: "물품관리·도서관리 조회", exact: true }).check();
  await page.locator("#aa-account-save").click();
  await expect(status).toHaveText("물품관리 원장 · 조회만");
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await page.getByRole("checkbox", { name: "물품관리·도서관리 수정·등록", exact: true }).check();
  await page.locator("#aa-account-save").click();
  await expect(status).toHaveText("물품관리 원장 · 조회 및 수정·등록");
  await page.evaluate(menu => {
    const fixture = (window as unknown as FixtureWindow).accountAccessFixture;
    const snapshot = fixture.rolePageState!.snapshot!;
    const role = snapshot.roles!.find(row => row.role === "education")!;
    role.roleExceptionPages = [];
    role.blockedPages = [menu];
    snapshot.assignments![0].extraPages = [menu];
    fixture.emit();
  }, menu);
  await expect(status).toHaveCount(0);
});

test("a verified staff account can save and revoke only the receiving capability", async ({ page }) => {
  await setup(page, "admin", true);
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).accountAccessFixture;
    for (const admin of [fixture.admin, fixture.state.admin!]) {
      admin.inventoryReceiveDefaults = true;
      admin.accounts[0].inventoryReceiveEligible = true;
    }
    fixture.emit();
  });
  const row = await expandAccount(page, staff);
  const grant = page.getByRole("checkbox", { name: "물품 등록·입고 확정", exact: true });
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await expect(grant).not.toBeChecked();
  await grant.check();
  await expect(page.locator('#aa-permission-summary .aa-added')).toHaveText(/물품 등록·입고 확정/);
  await expect(page.getByRole("checkbox", { name: "물품관리·도서관리 조회", exact: true })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "물품관리·도서관리 수정·등록", exact: true })).not.toBeChecked();
  await page.locator("#aa-account-save").click();
  await expect(row.locator("[data-aa-inventory-status]")).toHaveText("물품관리 · 물품 등록·입고 확정");
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await grant.uncheck();
  await page.locator("#aa-account-save").click();
  await expect(row.locator("[data-aa-inventory-status]")).toHaveCount(0);
  const commands = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls.map(call => call.command));
  expect(commands).toMatchObject([
    { type: "saveAccount", userId: staff, expectedRevision: 2, permissions: { inventory: { read: false, write: false, delete: false, receive: true } } },
    { type: "saveAccount", userId: staff, expectedRevision: 3, permissions: { inventory: { read: false, write: false, delete: false } } },
  ]);
  expect(commands[1]).not.toHaveProperty("permissions.inventory.receive");
});

test("team receiving stays inherited on account edits and a personal revocation can be restored", async ({ page }) => {
  await setup(page, "admin", true);
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).accountAccessFixture;
    for (const admin of [fixture.admin, fixture.state.admin!]) {
      admin.inventoryReceiveDefaults = true;
      const account = admin.accounts[0];
      account.inventoryReceiveDefault = account.inventoryReceiveEligible = account.inventoryReceiveEffective = true;
      account.permissions.inventory.read = account.permissions.inventory.write = true;
    }
    fixture.emit();
  });
  const row = await expandAccount(page, staff);
  const status = row.locator("[data-aa-inventory-status]");
  const receive = page.getByRole("combobox", { name: "물품 등록·입고 확정", exact: true });
  const save = page.locator("#aa-account-save");
  await expect(status).toHaveText("물품 등록·입고 확정 · 팀 기본값");
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await expect(receive).toHaveValue("default");
  await page.locator("#aa-account-name").fill("합성 직원 업무 이름 변경");
  await save.click();
  await expect(status).toHaveText("물품 등록·입고 확정 · 팀 기본값");
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await receive.selectOption("deny");
  await expect(page.locator("#aa-permission-summary .aa-removed")).toHaveText("물품 등록·입고 확정 · 팀 기본값 → 개별 회수");
  await expect(page.getByRole("checkbox", { name: "물품관리·도서관리 수정·등록", exact: true })).toBeChecked();
  await save.click();
  await expect(status).toHaveText("물품 등록·입고 확정 · 개별 회수");
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await expect(receive).toHaveValue("deny");
  await receive.selectOption("default");
  await expect(page.locator("#aa-permission-summary .aa-added")).toHaveText("물품 등록·입고 확정 · 개별 회수 → 팀 기본값");
  await save.click();
  await expect(status).toHaveText("물품 등록·입고 확정 · 팀 기본값");
  const commands = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls.map(call => call.command));
  expect(commands).toHaveLength(3);
  expect(commands[0]).not.toHaveProperty("permissions.inventory.receive");
  expect(commands[0]).not.toHaveProperty("inheritInventoryReceiving");
  expect(commands[1]).toHaveProperty("permissions.inventory.receive", false);
  expect(commands[1]).toHaveProperty("permissions.inventory.write", true);
  expect(commands[2]).not.toHaveProperty("permissions.inventory.receive");
  expect(commands[2]).toHaveProperty("inheritInventoryReceiving", true);
});

test("rebasing an unrelated account edit preserves another administrator's receiving revocation", async ({ page }) => {
  await setup(page, "admin");
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).accountAccessFixture;
    for (const admin of [fixture.admin, fixture.state.admin!]) {
      admin.inventoryReceiveDefaults = true;
      const account = admin.accounts[0];
      account.inventoryReceiveDefault = account.inventoryReceiveEligible = account.inventoryReceiveEffective = true;
    }
    fixture.emit();
  });
  await editAccount(page, staff);
  await page.locator("#aa-account-name").fill("합성 직원 업무 이름 변경");
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).accountAccessFixture;
    fixture.flags.conflict = true;
    fixture.admin.accounts[0].permissions.inventory.receive = false;
    fixture.admin.accounts[0].inventoryReceiveEffective = false;
  });
  await page.locator("#aa-account-save").click();
  await page.locator("#aa-account-compare").click();
  await page.locator("#aa-account-rebase").click();
  await openAdvancedPermissions(page);
  await expect(page.getByRole("combobox", { name: "물품 등록·입고 확정", exact: true })).toHaveValue("deny");
  await page.locator("#aa-account-save").click();
  const commands = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls.map(call => call.command));
  expect(commands).toHaveLength(2);
  expect(commands[1]).toHaveProperty("permissions.inventory.receive", false);
  expect(commands[1]).not.toHaveProperty("inheritInventoryReceiving");
});

test("an unconnected account submits only its own identity and preserves the exact unknown request", async ({ page }) => {
  await setup(page, "entry");
  await expect(page.locator("#ae-link-form")).toBeVisible();
  await expect(page.locator("[data-aa-request]")).toHaveCount(0);
  await expect(page.getByText("SYNTHETIC_INSTRUCTOR", { exact: true })).toHaveCount(0);
  await page.locator("#ae-name").fill("SYNTHETIC_NEW_APPLICANT"); await page.locator("#ae-phone").fill("000-0000-0000");
  await page.evaluate(() => { (window as unknown as FixtureWindow).accountAccessFixture.flags.uncertain = true; });
  await page.locator("#ae-submit").click(); await expect(page.locator("#ae-retry")).toBeVisible();
  await expect(page.locator("#ae-name")).toHaveCount(0);
  await page.locator("#ae-retry").click();
  await expect(page.locator("[data-ae-request]")).toHaveCount(1); await expect(page.locator("#ae-link-form")).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls).toHaveLength(2); expect(calls[0]).toEqual(calls[1]); expect(calls[0].command).toMatchObject({ type: "requestLink", name: "SYNTHETIC_NEW_APPLICANT", phone: "000-0000-0000" });
  await page.locator("[data-ae-cancel]").click(); await expect(page.locator("#ae-link-form")).toBeVisible();
  await expect(page.locator("#ae-name")).toHaveValue("");
});

test("approval requires one exact candidate and a deliberate operator identity check", async ({ page }) => {
  await setup(page, "admin");
  await showAdminArea(page, "links");
  const card = page.locator(`[data-aa-request="${requestId}"]`);
  const originalURL = page.url();
  await expect(card.locator(`[data-aa-instructor-detail="${instructor}"]`)).toContainText("SYNTHETIC_INSTRUCTOR");
  await expect(card.locator(`[data-aa-instructor-detail="${instructor}"]`)).toContainText("000-0000-0000");
  await expect(card.locator(`[data-aa-program="${programId}"]`)).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
  await expect(card.locator("[data-aa-approve]")).toBeDisabled();
  await card.locator("[data-aa-confirm]").check(); await expect(card.locator("[data-aa-approve]")).toBeEnabled();
  await card.locator("[data-aa-approve]").click();
  await expect(card).toHaveCount(0);
  await showAdminArea(page, null);
  await expect(page.locator(`[data-aa-account="${applicant}"]`)).toContainText("강사");
  const call = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls[0]);
  expect(call.command).toEqual({ type: "approveLink", requestId, expectedRevision: 3, instructorId: instructor, expectedInstructorRevision: 4, expectedAccountRevision: 0 });
  expect(page.url()).toBe(originalURL);
  await editAccount(page, applicant);
  await expect(page.locator('[data-aa-permission="programs.write"]')).toBeDisabled();
  await expect(page.locator('[data-aa-permission="learners.read"]')).toBeDisabled();
  page.once("dialog", dialog => dialog.accept()); await page.locator("#aa-unlink").click();
  await expect(await expandAccount(page, applicant)).toContainText("재승인 필요");
});

test("staff permissions show category dependencies and retain edits for CAS comparison", async ({ page }) => {
  await setup(page, "admin");
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  await page.locator('[data-aa-permission="enrollments.write"]').check();
  await expect(page.locator('[data-aa-permission="enrollments.read"]')).toBeChecked();
  await expect(page.locator('[data-aa-permission="programs.read"]')).toBeChecked();
  await expect(page.locator('[data-aa-permission="learners.read"]')).toBeChecked();
  await expect(page.locator('[data-aa-permission="documents.write"]')).toBeDisabled();
  await expect(page.locator('[data-aa-permission="inventory.delete"]')).toBeDisabled();
  await page.locator('[data-aa-permission="learners.delete"]').check();
  await page.locator("#aa-account-name").fill("SYNTHETIC_CURRENT_DRAFT");
  await page.evaluate(() => { (window as unknown as FixtureWindow).accountAccessFixture.flags.conflict = true; });
  await page.locator("#aa-account-save").click(); await expect(page.locator("#aa-account-compare")).toBeVisible();
  await page.locator("#aa-account-compare").click(); await expect(page.locator("#aa-account-name")).toHaveValue("SYNTHETIC_CURRENT_DRAFT");
  await page.locator("#aa-account-rebase").click(); await page.locator("#aa-account-save").click();
  await expect(page.locator(`[data-aa-account="${staff}"]`)).toContainText("SYNTHETIC_CURRENT_DRAFT");
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls[0].command).toMatchObject({ expectedRevision: 2 }); expect(calls[1].command).toMatchObject({ expectedRevision: 3 });
  expect(calls[0].requestId).not.toBe(calls[1].requestId);
});

test("ambiguous requests stay unapproved and revoked access removes private drafts", async ({ page }) => {
  await setup(page, "admin");
  await showAdminArea(page, "links");
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).accountAccessFixture; f.admin.requests[0].candidateIds = []; f.state.admin = structuredClone(f.admin); f.emit(); });
  await expect(page.locator("[data-aa-approve]")).toBeDisabled();
  await expect(page.locator("[data-aa-confirm]")).toHaveCount(0);
  await showAdminArea(page, null);
  await page.locator("#aa-new-staff").click(); await page.locator("#aa-account-name").fill("SYNTHETIC_PRIVATE_DRAFT");
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).accountAccessFixture; f.state.phase = "denied"; f.state.entry = null; f.state.admin = null; f.emit(); });
  await expect(page.locator("#aa-account-form")).toHaveCount(0); await expect(page.getByText("SYNTHETIC_PRIVATE_DRAFT")).toHaveCount(0); await expect(page.locator("[data-aa-request]")).toHaveCount(0);
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).accountAccessFixture; f.state.phase = "ready"; f.entry.actorId = "91000000-0000-4000-8000-000000000004"; f.state.actorId = f.entry.actorId; f.entry.projects = []; f.state.entry = structuredClone(f.entry); f.state.admin = structuredClone(f.admin); f.emit(); });
  await expect(page.locator("#aa-new-staff")).toHaveCount(0); await expect(page.getByText("SYNTHETIC_PRIVATE_DRAFT")).toHaveCount(0);
});

test("teacher view exposes assigned minimum roster and closes on link or project loss", async ({ page }, testInfo) => {
  await setup(page, "teacher");
  await expect(page.locator(`[data-tp-program="${programId}"]`)).toContainText("SYNTHETIC_ASSIGNED_PROGRAM");
  await expect(page.locator("[data-tp-learner]")).toHaveCount(1); await expect(page.getByText("SYNTHETIC_ASSIGNED_LEARNER")).toBeVisible();
  await expect(page.getByText("000-0000-0000", { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-go="기초자료 연결"]')).toBeVisible();
  if (testInfo.project.name === "mobile") { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: testInfo.outputPath("account-access-teacher.png"), fullPage: true }); }
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).accountAccessFixture; f.entry.projects = []; f.state.entry = structuredClone(f.entry); f.emit(); });
  await expect(page.locator("[data-tp-program]")).toHaveCount(0); await expect(page.getByText("SYNTHETIC_ASSIGNED_LEARNER")).toHaveCount(0);
  await page.evaluate(scope => { const f = (window as unknown as FixtureWindow).accountAccessFixture; f.show("teacher", scope); }, otherProject);
  await expect(page.locator("[data-tp-program]")).toHaveCount(0);
});

test("people search finds the account and its sidebar groups keep enrollment prerequisites", async ({ page }) => {
  await setup(page, "admin");
  await expect(page.locator("#aa-verified-queue, #aa-instructor-review, #aa-institution-settings")).toHaveCount(0);
  const search = page.locator("#aa-account-search");
  await expect(search).toBeVisible();
  await search.fill("조회 불가 계정");
  await expect(page.locator("#aa-account-results")).toContainText("검색 조건에 맞는 업무 계정이 없습니다.");
  await search.fill("SYNTHETIC_STAFF 직원");
  await expect(search).toBeFocused();
  await expect(page.locator("#aa-account-results [data-aa-account]")).toHaveCount(1);
  await editAccount(page, staff);
  await openAdvancedPermissions(page);
  const groups = page.locator(".aa-permission-group h3");
  await expect(groups).toHaveText(["교육운영", "교육생 관리", "강사 관리", "기관운영", "문서·자료"]);
  const education = page.locator('[data-aa-group-read="교육운영"]');
  await expect(education).toHaveJSProperty("indeterminate", true);
  await education.focus();
  await education.press("Space");
  await expect(education).toBeFocused();
  for (const category of ["programs", "learners", "enrollments"]) await expect(page.locator(`[data-aa-permission="${category}.read"]`)).toBeChecked();
  await expect(page.locator('[data-aa-permission="programs.write"]')).not.toBeChecked();
  await education.uncheck();
  for (const category of ["programs", "enrollments"]) await expect(page.locator(`[data-aa-permission="${category}.read"]`)).not.toBeChecked();
  const learners = page.locator('[data-aa-permission="learners.read"]');
  await expect(learners).toBeChecked();
  await education.check();
  await learners.uncheck();
  await expect(page.locator('[data-aa-permission="enrollments.read"]')).not.toBeChecked();
  await expect(page.getByText("예산·회계, 전자결재 등 아직 연결하지 않은 화면의 개별 권한은 준비 중입니다.")).toBeVisible();
  await expect(page.locator('[data-go="기관·조직"]')).toHaveCount(0);
  await showAdminArea(page, "institution");
  await expect(page.locator('[data-go="기관·조직"]')).toBeVisible();
  await showAdminArea(page, null);
  await expect(page.locator('[data-aa-permission="enrollments.read"]')).not.toBeChecked();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
  await expectContainedPage(page);
});

test("a late confirmation does not restore an old actor or institution draft", async ({ page }) => {
  await setup(page, "entry"); await page.locator("#ae-name").fill("SYNTHETIC_OLD_ACTOR"); await page.locator("#ae-phone").fill("000-0000-0000");
  await page.evaluate(() => { (window as unknown as FixtureWindow).accountAccessFixture.flags.hold = true; });
  await page.locator("#ae-submit").click(); await expect(page.locator("#ae-submit")).toBeDisabled();
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).accountAccessFixture; f.entry.actorId = "91000000-0000-4000-8000-000000000004"; f.state.actorId = f.entry.actorId; f.state.entry = structuredClone(f.entry); f.state.busy = false; f.emit(); f.release?.(); });
  await expect(page.locator("#ae-name")).toHaveValue(""); await expect(page.getByText("SYNTHETIC_OLD_ACTOR")).toHaveCount(0);
});

test("pending request search and selection stay in the page and do not transfer identity confirmation", async ({ page }) => {
  await setup(page, "admin");
  await showAdminArea(page, "links");
  const second = "94000000-0000-4000-8000-000000000002", originalURL = page.url();
  await page.evaluate(second => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.admin.requests.push({ ...structuredClone(f.admin.requests[0]), id: second, userId: "91000000-0000-4000-8000-000000000004", email: "synthetic-second@example.invalid" });
    f.state.admin = structuredClone(f.admin); f.emit();
  }, second);
  await page.locator(`[data-aa-request="${requestId}"] [data-aa-confirm]`).check();
  await page.locator("#aa-request-search").fill("synthetic-second@example.invalid");
  await page.locator(`[data-aa-open-request="${second}"]`).click();
  const selected = page.locator(`[data-aa-request="${second}"]`);
  await expect(selected).toContainText("synthetic-second@example.invalid");
  await expect(selected.locator("[data-aa-confirm]")).not.toBeChecked();
  await expect(selected.locator("[data-aa-approve]")).toBeDisabled();
  await expect(page.locator(`[data-aa-request="${requestId}"]`)).toHaveCount(0);
  await expect(page.locator("#aa-request-search")).toHaveValue("synthetic-second@example.invalid");
  expect(page.url()).toBe(originalURL);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
});

test("candidate revision changes invalidate identity confirmation and directory views do not override ambiguous matches", async ({ page }, testInfo) => {
  await setup(page, "admin");
  await showAdminArea(page, "links");
  await page.locator("[data-aa-confirm]").check();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.admin.instructors[0].revision++;
  });
  await page.locator("[data-aa-directory-refresh]").click();
  await expect(page.locator("[data-aa-confirm]")).not.toBeChecked();
  await expect(page.locator("[data-aa-approve]")).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("access-review.png"), fullPage: true });
  const duplicate = "93000000-0000-4000-8000-000000000002";
  await page.evaluate(duplicate => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.admin.instructors.push({ ...f.admin.instructors[0], id: duplicate });
    f.admin.requests[0].candidateIds.push(duplicate);
  }, duplicate);
  await page.locator("[data-aa-directory-refresh]").click();
  await expect(page.locator("[data-aa-confirm]")).toHaveCount(0);
  await expect(page.locator("[data-aa-approve]")).toBeDisabled();
  await page.locator("#aa-instructor-search").fill("SYNTHETIC_INSTRUCTOR");
  await page.locator(`[data-aa-inspect="${instructor}"]`).click();
  await expect(page.locator(`[data-aa-instructor-detail="${instructor}"]`)).toBeVisible();
  await expect(page.locator("[data-aa-confirm]")).toHaveCount(0);
  await expect(page.locator("[data-aa-approve]")).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
  await page.locator(".aa-rejection summary").click();
  await page.locator("[data-aa-reject]").click();
  await expect(page.locator("#aa-notice")).toContainText("반려 사유");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
  await page.locator("[data-aa-reason]").fill("SYNTHETIC_DUPLICATE_IDENTITY_NEEDS_REVIEW");
  await page.locator("[data-aa-reject]").click();
  await expect(page.locator("[data-aa-request]")).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toEqual({ type: "rejectLink", requestId, expectedRevision: 3, reason: "SYNTHETIC_DUPLICATE_IDENTITY_NEEDS_REVIEW" });
});

test("same-page programme context is hidden when either directory belongs to another project", async ({ page }) => {
  await setup(page, "admin");
  await showAdminArea(page, "links");
  await expect(page.locator(`[data-aa-program="${programId}"]`)).toBeVisible();
  await page.evaluate(otherProject => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.operationsState.snapshot!.projectId = otherProject; f.emit();
  }, otherProject);
  await expect(page.locator("[data-aa-program]")).toHaveCount(0);
  await expect(page.getByText("SYNTHETIC_ASSIGNED_PROGRAM", { exact: true })).toHaveCount(0);
  await page.evaluate(({ project, otherProject }) => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.operationsState.snapshot!.projectId = project; f.peopleState.snapshot!.projectId = otherProject; f.emit();
  }, { project, otherProject });
  await expect(page.locator("[data-aa-program]")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
});

test("education and administration presets remain editable drafts until an explicit account save", async ({ page }, testInfo) => {
  await setup(page, "admin");
  await editAccount(page, staff);
  await page.locator('[data-aa-preset="education"]').focus();
  await page.locator('[data-aa-preset="education"]').press("Enter");
  await expect(page.locator('[data-aa-preset="education"]')).toBeFocused();
  await expect(page.locator("#aa-advanced-permissions")).toHaveJSProperty("open", false);
  await expectContainedPage(page);
  await page.locator(".aa-editor").screenshot({ path: testInfo.outputPath("access-presets-editor.png") });
  for (const category of ["programs", "learners", "enrollments"]) {
    await expect(page.locator(`[data-aa-permission="${category}.read"]`)).toBeChecked();
    await expect(page.locator(`[data-aa-permission="${category}.write"]`)).toBeChecked();
  }
  await expect(page.locator('[data-aa-permission="inventory.read"]')).not.toBeChecked();
  for (const category of ["learners", "instructors"]) await expect(page.locator(`[data-aa-permission="${category}.delete"]`)).not.toBeChecked();
  await expect(page.locator("#aa-permission-summary")).toContainText("교육팀");
  await page.locator('[data-aa-preset="admin"]').click();
  await expect(page.locator('[data-aa-preset="admin"]')).toBeFocused();
  await expect(page.locator('[data-aa-permission="inventory.write"]')).toBeChecked();
  for (const category of ["programs", "learners", "enrollments"]) await expect(page.locator(`[data-aa-permission="${category}.read"]`)).not.toBeChecked();
  await expect(page.locator("#aa-permission-summary")).toContainText("행정팀");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
  await page.locator('[data-aa-preset="education"]').click();
  await openAdvancedPermissions(page);
  await page.locator('[data-aa-permission="inventory.write"]').check();
  await expect(page.locator('[data-aa-permission="inventory.read"]')).toBeChecked();
  await expect(page.locator("#aa-advanced-permissions")).toHaveJSProperty("open", true);
  await expectContainedPage(page);
  await page.screenshot({ path: testInfo.outputPath("access-presets.png"), fullPage: true });
  await page.locator("#aa-account-save").click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toMatchObject({ type: "saveAccount", kind: "staff", instructorId: null, expectedRevision: 2, permissions: { programs: { read: true, write: true, delete: false }, learners: { read: true, write: true, delete: false }, enrollments: { read: true, write: true, delete: false }, instructors: { read: true, write: false, delete: false }, inventory: { read: true, write: true, delete: false }, documents: { read: true, write: false, delete: false } } });
  if (testInfo.project.name === "mobile") expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a teacher preset cannot convert the account or add profile and write permissions", async ({ page }) => {
  await setup(page, "admin");
  await showAdminArea(page, "links");
  await page.locator("[data-aa-confirm]").check();
  await page.locator("[data-aa-approve]").click();
  await expect(page.locator("[data-aa-request]")).toHaveCount(0);
  await showAdminArea(page, null);
  await editAccount(page, applicant);
  await page.locator('[data-aa-preset="instructor"]').click();
  await expect(page.locator("#aa-advanced-permissions")).toHaveJSProperty("open", false);
  for (const id of ["education", "admin"]) {
    const incompatible = page.locator(`[data-aa-preset="${id}"]`);
    if (await incompatible.count()) await expect(incompatible).toBeDisabled();
  }
  for (const category of ["programs", "enrollments", "documents"]) await expect(page.locator(`[data-aa-permission="${category}.read"]`)).toBeChecked();
  await expect(page.locator('[data-aa-permission="learners.read"]')).not.toBeChecked();
  await expect(page.locator('[data-aa-permission="programs.write"]')).toBeDisabled();
  await page.locator("#aa-account-save").click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls).toHaveLength(2);
  expect(calls[1].command).toMatchObject({ type: "saveAccount", kind: "instructor", instructorId: instructor, expectedRevision: 1, permissions: { programs: { read: true, write: false, delete: false }, learners: { read: false, write: false, delete: false }, instructors: { read: false, write: false, delete: false } } });
});

async function setupApprovedInstructor(page: Page, withPagePolicy: boolean) {
  await setup(page, "admin", withPagePolicy);
  await page.evaluate(({ instructor }) => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    const request = f.admin.requests[0];
    Object.assign(request, { signupKind: "instructor", source: "verified_signup", status: "approved" });
    const permissions = structuredClone(f.admin.accounts[0].permissions);
    permissions.enrollments.read = permissions.documents.read = true;
    f.admin.inventoryReceiveDefaults = true;
    f.admin.accounts.push({
      userId: request.userId, email: request.email, name: request.name, kind: "instructor",
      status: "active", revision: 7, instructorId: instructor, permissions,
      inventoryReceiveDefault: false, inventoryReceiveEffective: false, inventoryReceiveEligible: false,
    });
    f.rolePageState?.snapshot?.assignments?.push({
      userId: request.userId, displayName: request.name, role: "instructor", source: "default",
      canAssign: false, canCustomize: true, accountRevision: 7, eligiblePages: [], extraPages: [],
    });
    f.state.admin = structuredClone(f.admin);
    f.emit();
  }, { instructor });
  return expandAccount(page, applicant);
}

for (const { team, label, width } of [
  {team: "education", label: "교육팀", width: 1149},
  {team: "admin", label: "행정팀", width: 360},
]) {
  test(`instructor conversion to ${team} previews changes and saves one confirmed account at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({width, height: 909});
    const row = await setupApprovedInstructor(page, true);
    await expect(row).toContainText("외부강사");
    await expect(row.locator(".aa-menu-summary")).toHaveCount(0);
    await expect(row.locator("[data-aa-page-role]")).toHaveCount(0);
    await expect(page.locator(`[data-aa-switch-staff="${staff}"]`)).toHaveCount(0);
    const shortcut = row.locator(`[data-aa-switch-staff="${applicant}"]`);
    await expect(shortcut).toBeVisible();
    await shortcut.press("Enter");
    await page.locator(`[data-aa-staff-team="${team}"]`).click();
    await expect(page.locator("#aa-permission-summary")).toContainText(label);
    await expect(page.locator(".aa-data-notice")).toHaveCount(team === "education" ? 1 : 0);
    await expect(page.locator("#aa-permission-summary .aa-added").first()).toBeVisible();
    await expect(page.locator("#aa-unlink")).toHaveCount(0);
    const confirm = page.locator("#aa-conversion-confirm"), save = page.locator("#aa-account-save");
    await expect(confirm).not.toBeChecked();
    await expect(save).toBeDisabled();
    await expectContainedPage(page);
    await page.locator(".aa-editor").screenshot({path: testInfo.outputPath(`convert-${team}.png`)});
    await confirm.check();
    await expect(save).toBeEnabled();
    expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
    await save.click();
    await expect(page.locator("#aa-account-form")).toHaveCount(0);
    await expandAccount(page, applicant);
    await expect(row).toContainText(label);
    await expect(row).not.toContainText("담당 프로그램 범위만");
    await expect(row.locator("[data-aa-switch-staff]")).toHaveCount(0);
    const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
    const education = {read: team === "education", write: team === "education", delete: false};
    const read = {read: true, write: false, delete: false};
    expect(calls).toHaveLength(1);
    expect(calls[0].projectId).toBe(project);
    expect(calls[0].command).toEqual({
      type: "saveAccount", userId: applicant, name: "SYNTHETIC_INSTRUCTOR", kind: "staff", status: "active",
      instructorId: null, expectedRevision: 7, permissions: {
        programs: education, learners: education, enrollments: education, instructors: read, documents: read,
        inventory: {read: false, write: false, delete: false},
      },
    });
  });
}

test("instructor conversion cancellation restores the linked draft and losing admin access discards it", async ({ page }) => {
  const row = await setupApprovedInstructor(page, false);
  await row.locator("[data-aa-edit]").click();
  await openAdvancedPermissions(page);
  const documentAccess = page.locator('[data-aa-permission="documents.read"]');
  await documentAccess.uncheck();
  await page.locator('[data-aa-staff-team="education"]').click();
  await page.locator("#aa-conversion-confirm").check();
  await page.locator("#aa-conversion-cancel").click();
  await expect(page.locator("#aa-unlink")).toBeVisible();
  await expect(documentAccess).not.toBeChecked();
  await expect(page.locator('[data-aa-permission="learners.read"]')).toBeDisabled();
  await page.locator('[data-aa-staff-team="admin"]').click();
  await expect(page.locator("#aa-conversion-confirm")).not.toBeChecked();
  await expect(page.locator("#aa-account-save")).toBeDisabled();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.state.phase = "denied"; f.state.admin = null; f.state.entry = null; f.emit();
  });
  await expect(page.locator("#aa-account-form, [data-aa-switch-staff]")).toHaveCount(0);
  await expect(page.locator(".account-access-workspace")).not.toContainText("SYNTHETIC_INSTRUCTOR");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
});

test("an unknown preset save retries the original command and never applies a second role silently", async ({ page }) => {
  await setup(page, "admin");
  await editAccount(page, staff);
  await page.locator('[data-aa-preset="education"]').click();
  await page.evaluate(() => { (window as unknown as FixtureWindow).accountAccessFixture.flags.uncertain = true; });
  await page.locator("#aa-account-save").click(); await expect(page.locator("#aa-retry")).toBeVisible();
  await expect(page.locator("[data-aa-preset]")).toHaveCount(0);
  await page.locator("#aa-retry").click();
  await expect(page.locator("#aa-account-form")).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls).toHaveLength(2); expect(calls[0]).toEqual(calls[1]);
});

test("institution settings open independently and retain their unsaved draft through queue changes", async ({ page }) => {
  await setup(page, "admin");
  await expect(page.locator("#aa-institution-settings")).toHaveCount(0);
  await showAdminArea(page, "institution");
  const label = page.locator("#aa-label");
  await expect(label).toBeVisible();
  await expect(label).toHaveValue("SYNTHETIC_INSTITUTION");
  await label.fill("SYNTHETIC_INSTITUTION_DRAFT");
  await showAdminArea(page, "signups");
  await expect(label).not.toBeVisible();
  await showAdminArea(page, "institution");
  await expect(label).toHaveValue("SYNTHETIC_INSTITUTION_DRAFT");
  await showAdminArea(page, null);
  await expect(page.locator("#aa-account-search")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toEqual([]);
});

test("the visible approval queue discovers new requests and requires a new choice after a concurrent change", async ({ page }) => {
  await page.clock.install();
  await setup(page, "admin");
  await showAdminArea(page, "signups");
  const queue = page.locator("#aa-verified-queue");
  await expect(queue).toContainText("목록을 확인할 수 없습니다");
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.admin.supportsVerifiedSignups = true;
    f.state.admin = structuredClone(f.admin);
    f.emit();
  });
  await expect(queue.locator(".aa-count")).toHaveText("0명");
  await expect(queue.locator("[data-aa-verified-row]")).toHaveCount(0);
  await showAdminArea(page, "links");
  await expect(page.locator(`[data-aa-request="${requestId}"]`)).toBeVisible();
  await showAdminArea(page, "signups");
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.state.admin!.requests = [];
    f.emit();
  });
  await expect(queue).toContainText("현재 가입 승인 대기 중인 계정이 없습니다");
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    Object.assign(f.admin.requests[0], { signupKind: "staff", source: "manual", candidateIds: [] });
  });
  await page.clock.fastForward(60_001);
  const card = queue.locator(`[data-aa-verified-row="${requestId}"]`);
  const education = card.getByRole("radio", { name: "교육팀" });
  const approve = card.getByRole("button", { name: "직원 승인" });
  await expect(approve).toBeDisabled();
  await education.check();
  await expect(approve).toBeEnabled();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.state.admin = structuredClone(f.admin);
    f.emit();
  });
  await expect(education).toBeChecked();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.flags.conflict = true;
    f.admin.requests[0].revision++;
  });
  await approve.click();
  await expect(page.locator("#aa-notice")).toContainText("다른 관리자");
  await expect(education).not.toBeChecked();
  await expect(approve).toBeDisabled();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toEqual({ type: "approveSignup", requestId, expectedRevision: 3, preset: "education", instructorId: null, expectedInstructorRevision: null, expectedAccountRevision: 0 });
  await expectContainedPage(page);
});

test("verified instructor identity confirmation expires when the reviewed directory record changes", async ({ page }) => {
  await setup(page, "admin");
  await showAdminArea(page, "signups");
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.admin.supportsVerifiedSignups = true;
    Object.assign(f.admin.requests[0], { signupKind: "instructor", source: "verified_signup" });
    f.state.admin = structuredClone(f.admin);
    f.emit();
  });
  const card = page.locator(`[data-aa-verified-row="${requestId}"]`);
  const confirm = card.getByRole("checkbox"), approve = card.getByRole("button", { name: "강사 연결 승인" });
  await confirm.check();
  await expect(approve).toBeEnabled();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    const detachedButton = document.querySelector<HTMLButtonElement>("[data-aa-signup-approve]")!;
    f.admin.instructors[0].revision++;
    f.state.admin = structuredClone(f.admin);
    f.emit();
    detachedButton.click();
  });
  await expect(confirm).not.toBeChecked();
  await expect(approve).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toHaveLength(0);
});

test("one-click volunteer approval cannot submit a newer applicant record from an older card", async ({ page }) => {
  await setup(page, "admin");
  await showAdminArea(page, "signups");
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.admin.supportsVerifiedSignups = true;
    Object.assign(f.admin.requests[0], { signupKind: "volunteer", source: "verified_signup", candidateIds: [] });
    f.state.admin = structuredClone(f.admin);
    f.emit();
  });
  const approve = page.getByRole("button", { name: "교육과정 조회만 승인" });
  await expect(approve).toBeEnabled();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).accountAccessFixture;
    f.admin.requests[0].name = "SYNTHETIC_UPDATED_VOLUNTEER";
    f.admin.requests[0].revision++;
    f.state.admin = structuredClone(f.admin);
  });
  await approve.click();
  await expect(page.locator("#aa-notice")).toContainText("가입 정보가 변경");
  await expect(page.locator("[data-aa-verified-row]")).toContainText("SYNTHETIC_UPDATED_VOLUNTEER");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls)).toHaveLength(0);
  await approve.click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).accountAccessFixture.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toEqual({ type: "approveSignup", requestId, expectedRevision: 4, preset: "volunteer", instructorId: null, expectedInstructorRevision: null, expectedAccountRevision: 0 });
});
