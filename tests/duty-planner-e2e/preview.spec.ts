import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { StaffWorkspace } from "../../src/staff-workspace";
import type { DutyPlan } from "../../src/staff-duty-model";

const actor = "c1000000-0000-4000-8000-000000000001";
const otherActor = "c1000000-0000-4000-8000-000000000002";
const project = "c2000000-0000-4000-8000-000000000001";
const scope = { userId: actor, projectId: project };
type Fixture = {
  workspace: StaffWorkspace;
  key: string;
  seedCount: number;
  releases: (() => void)[];
  reads: number;
  flags: { hold: boolean; deny: boolean; transient: boolean; mismatch: boolean };
};
type DutyWindow = Window & { dutyFixture: Fixture; dutyPrinted: boolean };

async function setup(page: Page, options: { anonymous?: boolean; hold?: boolean; mismatch?: boolean } = {}) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ scope, options }) => {
    const workspaceURL = "/src/staff-workspace.ts", modelURL = "/src/staff-duty-model.ts";
    const storageURL = "/src/staff-duty-storage.ts", errorsURL = "/src/staff-directory-repository.ts", seedURL = "/src/staff-duty-seed.ts";
    const { StaffWorkspace } = await import(/* @vite-ignore */ workspaceURL);
    const { createEmptyDutyPlan } = await import(/* @vite-ignore */ modelURL);
    const { DutyPlanStorage, dutyStorageKey } = await import(/* @vite-ignore */ storageURL);
    const { StaffDirectoryError } = await import(/* @vite-ignore */ errorsURL);
    const { createInitialDutyPlan } = await import(/* @vite-ignore */ seedURL);
    const plan = createEmptyDutyPlan(); plan.year = 2027;
    plan.roles = plan.roles.map((role: { id: string; title: string; subtitle: string }, index: number) => ({ ...role, title: `합성 직책 ${index + 1}` }));
    const task = (id: string, title: string, domainId: string, roleId: string | null) => ({
      id, title, domainId, roleId, origin: { kind: "manual", title, role: "", detail: "합성 브라우저 검사" },
      workType: null, schedule: { kind: "none", dueDate: null }, scheduleVersion: 0, checklist: [],
    });
    plan.tasks = [task("synthetic-one", "합성 영수증 확인", "finance", "administration"), task("synthetic-two", "합성 계획 검토", "education", null)];
    const key = dutyStorageKey(scope);
    new DutyPlanStorage(localStorage, scope).save(plan, null);
    const fixture: Fixture = {
      workspace: null as unknown as StaffWorkspace, key, seedCount: createInitialDutyPlan().tasks.length, releases: [], reads: 0,
      flags: { hold: !!options.hold, deny: false, transient: false, mismatch: !!options.mismatch },
    };
    const repository = {
      async read(selected: { userId: string; projectId: string }) {
        fixture.reads++;
        if (fixture.flags.hold) { fixture.flags.hold = false; await new Promise<void>(resolve => fixture.releases.push(resolve)); }
        if (fixture.flags.deny) throw new StaffDirectoryError("합성 인사관리 권한이 회수됐습니다.", false, true);
        if (fixture.flags.transient) { fixture.flags.transient = false; throw new StaffDirectoryError("합성 일시 연결 실패", false, false); }
        return { contractVersion: "staff-directory-1" as const, actorId: fixture.flags.mismatch ? "c1000000-0000-4000-8000-000000000099" : selected.userId, projectId: selected.projectId, staff: [] };
      },
      async command(_selected: unknown, _command: unknown, requestId: string) {
        return { contractVersion: "staff-directory-1" as const, requestId, saved: true as const, id: null, revision: null, imported: 0, skipped: 0 };
      },
    };
    fixture.workspace = new StaffWorkspace(repository);
    document.body.innerHTML = fixture.workspace.view();
    fixture.workspace.mount(document.getElementById("staff-directory-workspace")!);
    (window as unknown as DutyWindow).dutyFixture = fixture;
    if (!options.anonymous) fixture.workspace.connect(scope);
  }, { scope, options });
  if (!options.hold && !options.mismatch) await expect(page.locator("#staff-duty-workspace")).toBeVisible();
}

async function stored(page: Page): Promise<DutyPlan> {
  return page.evaluate(() => JSON.parse(localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key)!).plan);
}
async function renameRole(page: Page, title: string, roleId = "new-role") {
  await page.locator(`[data-edit-kind="role"][data-edit-id="${roleId}"]`).press("F2");
  await page.getByLabel("직책명 수정", { exact: true }).fill(title);
  await page.getByLabel("직책명 수정", { exact: true }).press("Enter");
  await expect(page.locator(`[data-edit-kind="role"][data-edit-id="${roleId}"]`)).toHaveText(title);
}
async function drag(page: Page, from: string, to: string) {
  // Native browser drag events exercise the recovered DataTransfer handlers on both viewport sizes.
  await page.evaluate(({ from, to }) => {
    const source = document.querySelector<HTMLElement>(from)!, target = document.querySelector<HTMLElement>(to)!;
    const dataTransfer = new DataTransfer();
    source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }));
    target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
  }, { from, to });
}

test("the recovered document-backed preview keeps all five roles and every source task without opening a directory", async ({ page }) => {
  await setup(page, { anonymous: true });
  await expect(page.locator(".dp-role-heading")).toHaveCount(5);
  const count = await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.seedCount);
  await expect(page.locator("[data-task-id]")).toHaveCount(count);
  expect(await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.reads)).toBe(0);
  await expect(page.locator("#dp-save-state")).toContainText("이 창의 초안");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("dragging changes the selected domain and role with a persisted browser receipt", async ({ page }) => {
  await setup(page);
  await drag(page, '[data-task-id="synthetic-one"]', '[data-drop-domain="education"][data-drop-role="new-role"]');
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === "synthetic-one")).toMatchObject({ domainId: "education", roleId: "new-role" });
  await expect(page.locator('[data-drop-domain="education"][data-drop-role="new-role"] [data-task-id="synthetic-one"]')).toBeVisible();
});

test("dragging back to the unassigned pool preserves the task and its domain", async ({ page }) => {
  await setup(page);
  await drag(page, '[data-task-id="synthetic-one"]', "[data-drop-pool]");
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === "synthetic-one")).toMatchObject({ domainId: "finance", roleId: null });
  await expect(page.locator('.dp-pool [data-task-id="synthetic-one"]')).toBeVisible();
});

test("F2 role editing escapes text and keeps the stable role identifier", async ({ page }) => {
  await setup(page);
  await renameRole(page, "합성 <b>직책</b>");
  await expect.poll(async () => (await stored(page)).roles.find(role => role.id === "new-role")?.title).toBe("합성 <b>직책</b>");
  await expect(page.locator('[data-edit-id="new-role"] b')).toHaveCount(0);
});

test("renaming a domain leaves its underlying menu identity intact", async ({ page }) => {
  await setup(page);
  const name = page.locator('[data-edit-kind="domain"][data-edit-id="finance"]');
  await name.dblclick();
  await page.getByLabel("영역명 수정", { exact: true }).fill("합성 확인 영역");
  await page.getByLabel("영역명 수정", { exact: true }).press("Enter");
  await expect.poll(async () => (await stored(page)).domains.find(domain => domain.id === "finance")).toMatchObject({ title: "합성 확인 영역", menuKey: "finance" });
});

test("keyboard task settings retain primary work and multiple weekly dates", async ({ page }) => {
  await setup(page);
  await page.locator('[data-task-id="synthetic-one"]').press("Enter");
  await page.locator("#dp-dialog-worktype").selectOption("primary");
  await page.locator("#dp-dialog-repeat").selectOption("weekly");
  await page.locator("#dp-schedule-start").fill("2027-01-01");
  await page.locator('[data-weekday="1"]').check();
  await page.locator('[data-weekday="4"]').check();
  await page.getByRole("button", { name: "수정·배정 적용", exact: true }).click();
  await expect.poll(async () => (await stored(page)).tasks[0]).toMatchObject({ workType: "primary", schedule: { kind: "weekly", weekdays: [1, 4] } });
  await expect(page.locator('[data-task-id="synthetic-one"]')).toContainText("주업무");
});

test("checklist entries and their secondary work remain separate from the parent task", async ({ page }) => {
  await setup(page);
  await page.locator('[data-task-edit="synthetic-one"]').click();
  await expect(page.locator("#dp-checklist-new-title")).toHaveCount(1);
  await page.locator("#dp-checklist-new-title").fill("합성 증빙 취합");
  await page.locator("#dp-add-checklist-inline").click();
  await expect.poll(async () => (await stored(page)).tasks[0].checklist.length).toBe(1);
  await page.locator('[data-edit-checklist]').click();
  await page.locator("#dp-checklist-worktype").selectOption("secondary");
  await page.getByRole("button", { name: "세부업무 수정 적용", exact: true }).click();
  await expect.poll(async () => (await stored(page)).tasks[0].checklist[0]).toMatchObject({ title: "합성 증빙 취합", workType: "secondary" });
});

test("undo and redo restore assignment without dropping the other task", async ({ page }) => {
  await setup(page);
  await drag(page, '[data-task-id="synthetic-one"]', '[data-drop-domain="education"][data-drop-role="new-role"]');
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === "synthetic-one")?.roleId).toBe("new-role");
  await page.locator("#dp-undo").click();
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === "synthetic-one")?.roleId).toBe("administration");
  await page.locator("#dp-redo").click();
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === "synthetic-one")?.roleId).toBe("new-role");
  expect((await stored(page)).tasks).toHaveLength(2);
});

test("plan, personal calendar and manager views keep their navigation and return to the same plan", async ({ page }) => {
  await setup(page);
  await page.locator("#dp-view-personal").click();
  await expect(page.locator("#dp-view-personal")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-dc-day]").first()).toBeVisible();
  await page.locator("#dp-view-admin").click();
  await expect(page.locator("#dp-view-admin")).toHaveAttribute("aria-selected", "true");
  await page.locator("#dp-view-plan").click();
  await expect(page.locator('[data-task-id="synthetic-one"]')).toBeVisible();
});

test("CSV and A4 print use the current editable plan without copying personal roster data", async ({ page }) => {
  await setup(page);
  await page.locator('[data-edit-kind="task"][data-edit-id="synthetic-one"]').press("F2");
  await page.getByLabel("업무명 수정", { exact: true }).fill("=SUM(1,2)");
  await page.getByLabel("업무명 수정", { exact: true }).press("Enter");
  await expect.poll(async () => (await stored(page)).tasks[0].title).toBe("=SUM(1,2)");
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#dp-csv").click();
  const download = await downloadPromise;
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("'=SUM(1,2)");
  expect(csv).not.toContain("@example.invalid");
  await page.evaluate(() => { window.print = () => { (window as unknown as DutyWindow).dutyPrinted = true; }; });
  await page.locator("#dp-print").click();
  expect(await page.evaluate(() => (window as unknown as DutyWindow).dutyPrinted)).toBe(true);
  await expect(page.locator(".dp-print-only")).toContainText("=SUM(1,2)");
});

test("calendar drag scheduling and completion update the same plan and manager summary", async ({ page }) => {
  await setup(page);
  await page.locator("#dp-view-personal").click();
  await page.locator('[data-ds-role="administration"]').click();
  await page.locator("#ds-date").fill("2027-01-05");
  await page.locator("#dc-repeat-mode").selectOption("dates");
  await drag(page, '[data-dc-drag-task="synthetic-one"]', '[data-dc-day="2027-01-05"]');
  await expect.poll(async () => (await stored(page)).tasks[0].schedule).toMatchObject({ kind: "dates", dates: ["2027-01-05"] });
  await page.locator('[data-dc-select-date="2027-01-05"]').click();
  await page.locator("[data-dc-complete-task]").check();
  await expect.poll(async () => (await stored(page)).progress.filter(event => event.done).length).toBe(1);
  await page.locator("#dp-view-admin").click();
  await expect(page.locator('[data-ds-role-summary="administration"] .ds-number').first()).toHaveText("1");
});

test("tab changes preserve a conflicting local draft until another window is explicitly reloaded", async ({ page, context }) => {
  await setup(page);
  const other = await context.newPage();
  await other.goto("/", { waitUntil: "networkidle" });
  const key = await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.key);
  await other.evaluate(key => {
    const envelope = JSON.parse(localStorage.getItem(key)!);
    envelope.revision = "synthetic-tab-conflict";
    envelope.plan.roles[0].title = "합성 다른 창 직책";
    localStorage.setItem(key, JSON.stringify(envelope));
  }, key);
  await expect(page.locator("#dp-notice")).toContainText("다른 창");
  await renameRole(page, "합성 보존할 로컬 직책");
  page.on("dialog", dialog => dialog.accept());
  await page.getByRole("tab", { name: "직원 명부", exact: true }).click();
  await page.getByRole("tab", { name: "통합 업무분장", exact: true }).click();
  await expect(page.locator('[data-edit-id="new-role"]')).toHaveText("합성 보존할 로컬 직책");
  expect((await stored(page)).roles[0].title).toBe("합성 다른 창 직책");
  expect((await stored(page)).roles.at(-1)?.title).toBe("합성 직책 5");
  await page.getByRole("button", { name: "다른 창 변경 불러오기", exact: true }).click();
  await expect(page.locator('[data-edit-id="director"]')).toHaveText("합성 다른 창 직책");
  await expect(page.locator('[data-edit-id="new-role"]')).toHaveText("합성 직책 5");
  await other.close();
});

test("a malformed imported backup leaves the acknowledged local plan intact", async ({ page }) => {
  await setup(page);
  const before = await stored(page);
  await page.locator("#dp-import-file").setInputFiles({ name: "synthetic-invalid.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 3, roles: [] })) });
  await expect(page.locator("#dp-notice")).toHaveClass(/dp-warning/);
  expect(await stored(page)).toEqual(before);
});

test("an anonymous preview never adopts the account's stored role names", async ({ page }) => {
  await setup(page, { anonymous: true });
  await expect(page.locator("#staff-duty-workspace")).not.toContainText("합성 직책 5");
  await renameRole(page, "합성 이 창에서만 변경", "new-staff");
  expect((await stored(page)).roles.at(-1)?.title).toBe("합성 직책 5");
  await expect(page.locator("#dp-save-state")).toContainText("이 창의 초안");
});

test("HR verification hides saved plans until an exact current actor and project response arrives", async ({ page }) => {
  await setup(page, { hold: true });
  await expect(page.locator("#staff-access-notice")).toContainText("확인");
  await expect(page.locator("[data-task-id]")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.releases.shift()!());
  await expect(page.locator("#staff-duty-workspace")).toContainText("합성 영수증 확인");
});

test("same-account access recheck restores the exact unsaved dialog and its focus", async ({ page }) => {
  await setup(page);
  await page.locator("#dp-add-task").click();
  await page.locator("#dp-dialog-title").fill("합성 미저장 한글 조합 내용");
  await page.evaluate(scope => {
    const fixture = (window as unknown as DutyWindow).dutyFixture;
    fixture.flags.hold = true; fixture.workspace.suspend(); fixture.workspace.connect(scope);
  }, scope);
  await expect(page.locator("#dp-dialog-title")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.releases.shift()!());
  await expect(page.locator("#dp-dialog-title")).toHaveValue("합성 미저장 한글 조합 내용");
  await expect(page.locator("#dp-dialog-title")).toBeFocused();
});

test("transient verification failures hide rather than discard the same-scope draft", async ({ page }) => {
  await setup(page);
  await page.locator("#dp-add-task").click();
  await page.locator("#dp-dialog-title").fill("합성 통신 실패 중 초안");
  await page.evaluate(scope => {
    const fixture = (window as unknown as DutyWindow).dutyFixture;
    fixture.flags.transient = true; fixture.workspace.suspend(); fixture.workspace.connect(scope);
  }, scope);
  await expect(page.locator("#staff-access-notice")).toContainText("합성 일시 연결 실패");
  await page.locator("#staff-access-retry").click();
  await expect(page.locator("#dp-dialog-title")).toHaveValue("합성 통신 실패 중 초안");
});

test("account changes discard old dialog memory and reject a late previous-account response", async ({ page }) => {
  await setup(page);
  await page.locator("#dp-add-task").click();
  await page.locator("#dp-dialog-title").fill("합성 이전 계정 비공개 초안");
  await page.evaluate(({ scope, otherActor }) => {
    const fixture = (window as unknown as DutyWindow).dutyFixture;
    fixture.flags.hold = true; fixture.workspace.suspend(); fixture.workspace.connect(scope);
    fixture.workspace.connect({ ...scope, userId: otherActor });
  }, { scope, otherActor });
  await expect(page.locator("#staff-duty-workspace")).toBeVisible();
  await expect(page.locator("#dp-dialog-title")).toHaveCount(0);
  await expect(page.locator("#staff-duty-workspace")).not.toContainText("합성 이전 계정 비공개 초안");
  await expect(page.locator("#staff-duty-workspace")).not.toContainText("합성 영수증 확인");
  await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.releases.shift()!());
  await expect(page.locator("#staff-duty-workspace")).not.toContainText("합성 영수증 확인");
});

test("denied HR access and mismatched response never display or authorize the stored plan", async ({ page }) => {
  await setup(page, { mismatch: true });
  await expect(page.locator("#staff-access-notice")).toContainText("기관과 계정");
  await expect(page.locator("[data-task-id]")).toHaveCount(0);
  await page.evaluate(() => { const fixture = (window as unknown as DutyWindow).dutyFixture; fixture.flags.mismatch = false; });
  await page.locator("#staff-access-retry").click();
  await expect(page.locator("#staff-duty-workspace")).toContainText("합성 영수증 확인");
  await page.locator("#dp-add-task").click();
  await page.locator("#dp-dialog-title").fill("합성 권한 회수 시 폐기");
  await page.evaluate(scope => { const fixture = (window as unknown as DutyWindow).dutyFixture; fixture.flags.deny = true; fixture.workspace.suspend(); fixture.workspace.connect(scope); }, scope);
  await expect(page.locator("#staff-access-notice")).toContainText("권한이 회수");
  await page.evaluate(() => { (window as unknown as DutyWindow).dutyFixture.flags.deny = false; });
  await page.locator("#staff-access-retry").click();
  await expect(page.locator("#staff-duty-workspace")).toBeVisible();
  await expect(page.locator("#dp-dialog-title")).toHaveCount(0);
});
