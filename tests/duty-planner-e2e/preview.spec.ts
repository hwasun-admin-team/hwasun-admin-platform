import { expect, test, type Locator, type Page } from "@playwright/test";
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

async function setup(page: Page, options: { anonymous?: boolean; hold?: boolean; mismatch?: boolean; richTask?: boolean; hwpTask?: boolean; mainWidth?: number } = {}) {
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
    if (options.richTask) Object.assign(plan.tasks[0], {
      workType: "secondary", schedule: { kind: "dates", dates: ["2027-01-05", "2027-01-09"] }, scheduleVersion: 1,
      checklist: [{ id: "synthetic-checklist", title: "합성 증빙 대조", workType: "primary", schedule: { kind: "dates", dates: ["2027-01-09"] } }],
    });
    if (options.hwpTask) plan.tasks[0].origin = { kind: "hwp", title: "합성 원문 상위 업무", role: "행정팀장", detail: "합성 원문 출처 설명" };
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
    document.body.innerHTML = options.mainWidth
      ? `<main data-test-main style="width:${options.mainWidth}px;max-width:100%;min-width:0">${fixture.workspace.view()}</main>`
      : fixture.workspace.view();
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

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}

async function pointerMove(page: Page, handle: Locator, dx: number, dy: number, release = true) {
  await handle.scrollIntoViewIfNeeded();
  const bounds = await box(handle), x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  if (release) await page.mouse.up();
}

async function expectNoPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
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

test("the whole unassigned sidebar accepts drops on nested content without losing task details or undo", async ({ page }) => {
  await setup(page, { richTask: true });
  const before = await stored(page), original = before.tasks.find(task => task.id === "synthetic-one")!;
  for (const target of [".dp-pool-header h2", ".dp-pool-section h3", '.dp-pool [data-task-id="synthetic-two"] .dp-card-title', ".dp-pool-body"]) {
    await drag(page, '[data-task-id="synthetic-one"]', target);
    await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === original.id)).toEqual({ ...original, roleId: null });
    expect((await stored(page)).tasks.map(task => task.id).sort()).toEqual(before.tasks.map(task => task.id).sort());
    await page.locator("#dp-undo").click();
    await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === original.id)).toEqual(original);
  }
});

test("an assigned card also offers a keyboard return to the pool with undo", async ({ page }) => {
  await setup(page, { richTask: true });
  const original = (await stored(page)).tasks.find(task => task.id === "synthetic-one")!;
  const action = page.locator('[data-task-id="synthetic-one"] [data-task-unassign]');
  await action.focus();
  await action.press("Enter");
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === original.id)).toEqual({ ...original, roleId: null });
  await page.locator("#dp-undo").click();
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === original.id)).toEqual(original);
});

test("the pool top handle moves with a real pointer, clamps to the viewport and resets without changing the plan", async ({ page }) => {
  await setup(page);
  const original = await stored(page), pool = page.locator(".dp-pool"), handle = page.locator("#dp-pool-move-handle");
  await handle.scrollIntoViewIfNeeded();
  const before = await box(pool), viewport = page.viewportSize()!;
  await pointerMove(page, handle, before.x > viewport.width / 2 ? -80 : 80, before.y > viewport.height / 2 ? -70 : 70);
  const moved = await box(pool);
  expect(Math.abs(moved.x - before.x) + Math.abs(moved.y - before.y)).toBeGreaterThan(20);
  await pointerMove(page, handle, -3000, -3000);
  const clamped = await box(pool);
  expect(clamped.x).toBeGreaterThanOrEqual(7);
  expect(clamped.y).toBeGreaterThanOrEqual(7);
  expect(clamped.x + clamped.width).toBeLessThanOrEqual(viewport.width - 7);
  expect(clamped.y + clamped.height).toBeLessThanOrEqual(viewport.height - 7);
  await pointerMove(page, handle, 5000, 5000);
  const opposite = await box(pool);
  expect(opposite.x + opposite.width).toBeCloseTo(viewport.width - 8, 0);
  expect(opposite.y + opposite.height).toBeCloseTo(viewport.height - 8, 0);
  await page.locator("#dp-pool-reset").click();
  expect(await pool.evaluate(node => getComputedStyle(node).position)).not.toBe("fixed");
  expect(await stored(page)).toEqual(original);
  await expectNoPageOverflow(page);
});

test("pool keyboard movement has a focused handle, larger shift steps and a default-position shortcut", async ({ page }) => {
  await setup(page);
  const handle = page.locator("#dp-pool-move-handle"), pool = page.locator(".dp-pool");
  await handle.focus();
  await handle.press("ArrowLeft");
  await handle.press("Home");
  await pointerMove(page, handle, -3000, -3000);
  await handle.focus();
  const first = await box(pool);
  await handle.press("ArrowDown");
  const second = await box(pool);
  expect(second.y - first.y).toBeCloseTo(16, 0);
  await handle.press("Shift+ArrowDown");
  const third = await box(pool);
  expect(third.y - second.y).toBeCloseTo(40, 0);
  await expect(handle).toBeFocused();
  await handle.press("Home");
  expect(await pool.evaluate(node => getComputedStyle(node).position)).not.toBe("fixed");
  await expectNoPageOverflow(page);
});

test("touch dragging the pool handle moves the panel without scrolling the document", async ({ page, context }) => {
  await setup(page);
  const handle = page.locator("#dp-pool-move-handle"), pool = page.locator(".dp-pool");
  await handle.scrollIntoViewIfNeeded();
  const start = await box(handle), before = await box(pool), scrollY = await page.evaluate(() => window.scrollY);
  const x = start.x + start.width / 2, y = start.y + start.height / 2;
  const dx = before.x > page.viewportSize()!.width / 2 ? -70 : 70;
  const dy = before.y > page.viewportSize()!.height / 2 ? -60 : 60;
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const after = await box(pool);
  expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeGreaterThan(20);
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(scrollY, 0);
  await cdp.detach();
  await expectNoPageOverflow(page);
});

test("the full source-backed unassigned list retains scrolling and room for vertical panel movement", async ({ page }) => {
  await setup(page, { anonymous: true });
  const pool = page.locator(".dp-pool"), handle = page.locator("#dp-pool-move-handle");
  const count = await pool.locator("[data-task-id]").count();
  expect(count).toBeGreaterThan(10);
  await pointerMove(page, handle, -3000, -3000);
  const top = await box(pool);
  await pointerMove(page, handle, 0, 80);
  const moved = await box(pool);
  expect(moved.y - top.y).toBeGreaterThan(50);
  expect(moved.y + moved.height).toBeLessThanOrEqual(page.viewportSize()!.height - 7);
  expect(await pool.locator(".dp-pool-body").evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  await expect(pool.locator("[data-task-id]")).toHaveCount(count);
  await expectNoPageOverflow(page);
});

test("the diagonal board handle shrinks and grows both axes, survives redraws and restores the original size", async ({ page }) => {
  await setup(page, { mainWidth: 1108 });
  const frame = page.locator(".dp-board"), handle = page.locator("#dp-board-resize-handle");
  const initial = await box(frame), originalTasks = (await stored(page)).tasks;
  await pointerMove(page, handle, -90, -80);
  const smaller = await box(frame);
  expect(smaller.width).toBeLessThan(initial.width - 40);
  expect(smaller.height).toBeLessThan(initial.height - 40);
  const wide = page.viewportSize()!.width > 1108;
  await pointerMove(page, handle, wide ? 220 : 50, wide ? 130 : 50);
  const larger = await box(frame);
  expect(larger.width).toBeGreaterThan(smaller.width + 25);
  expect(larger.height).toBeGreaterThan(smaller.height + 25);
  if (wide) expect(larger.width).toBeGreaterThan(initial.width + 50);
  await renameRole(page, "합성 변경 직책");
  const redrawn = await box(frame);
  expect(redrawn.width).toBeCloseTo(larger.width, 0);
  expect(redrawn.height).toBeCloseTo(larger.height, 0);
  expect((await stored(page)).tasks).toEqual(originalTasks);
  await page.locator("#dp-board-reset").click();
  const reset = await box(frame);
  expect(reset.width).toBeCloseTo(initial.width, 0);
  expect(reset.height).toBeCloseTo(initial.height, 0);
  await expectNoPageOverflow(page);
  expect(await page.locator("[data-test-main]").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
});

test("board size controls work from the keyboard and clamp tiny or oversized requests inside the main content", async ({ page }) => {
  await setup(page, { mainWidth: 1108 });
  const handle = page.locator("#dp-board-resize-handle"), frame = page.locator(".dp-board");
  const initial = await box(frame);
  await handle.focus();
  await handle.press("Shift+ArrowLeft");
  await handle.press("ArrowUp");
  const smaller = await box(frame);
  expect(initial.width - smaller.width).toBeCloseTo(40, 0);
  expect(initial.height - smaller.height).toBeCloseTo(16, 0);
  await pointerMove(page, handle, -3000, -3000);
  const minimum = await box(frame);
  expect(minimum.width).toBeGreaterThanOrEqual(Math.min(200, page.viewportSize()!.width) - 1);
  expect(minimum.height).toBeGreaterThanOrEqual(159);
  await pointerMove(page, handle, 5000, 5000);
  await expectNoPageOverflow(page);
  expect(await page.locator("[data-test-main]").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  const beforeCancel = await box(frame);
  await pointerMove(page, handle, -20, -20, false);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await box(frame)).width).toBeCloseTo(beforeCancel.width, 0);
  expect((await box(frame)).height).toBeCloseTo(beforeCancel.height, 0);
  await handle.focus();
  await handle.press("Home");
  const reset = await box(frame);
  expect(reset.width).toBeCloseTo(initial.width, 0);
  expect(reset.height).toBeCloseTo(initial.height, 0);
});

test("suspending during a pointer gesture releases it before the same account resumes", async ({ page }) => {
  await setup(page);
  const pool = page.locator(".dp-pool"), handle = page.locator("#dp-pool-move-handle");
  await pointerMove(page, handle, -50, -40, false);
  await page.evaluate(scope => {
    const fixture = (window as unknown as DutyWindow).dutyFixture;
    fixture.flags.hold = true; fixture.workspace.suspend(); fixture.workspace.connect(scope);
  }, scope);
  await expect(page.locator("#dp-pool-move-handle")).toHaveCount(0);
  await page.mouse.move(20, 20);
  await page.mouse.up();
  await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.releases.shift()!());
  await expect(handle).toBeVisible();
  const restored = await box(pool);
  await page.mouse.move(250, 300);
  const idle = await box(pool);
  expect(idle.x).toBeCloseTo(restored.x, 0);
  expect(idle.y).toBeCloseTo(restored.y, 0);
  await page.locator("#dp-pool-reset").click();
  await expectNoPageOverflow(page);
});

test("scope changes and tab unmounts cancel resize gestures without carrying old layout into another account", async ({ page }) => {
  await setup(page);
  const frame = page.locator(".dp-board"), handle = page.locator("#dp-board-resize-handle");
  const initial = await box(frame);
  await pointerMove(page, handle, -60, -50, false);
  await page.evaluate(({ scope, otherActor }) => {
    (window as unknown as DutyWindow).dutyFixture.workspace.connect({ ...scope, userId: otherActor });
  }, { scope, otherActor });
  await page.mouse.up();
  await expect(handle).toBeVisible();
  const reset = await box(frame);
  expect(reset.width).toBeCloseTo(initial.width, 0);
  expect(reset.height).toBeCloseTo(initial.height, 0);
  await pointerMove(page, handle, -30, -20, false);
  await page.evaluate(() => document.getElementById("staff-tab-directory")!.click());
  await page.mouse.up();
  await page.getByRole("tab", { name: "통합 업무분장", exact: true }).click();
  const resumed = await box(frame);
  await page.mouse.move(300, 350);
  expect((await box(frame)).width).toBeCloseTo(resumed.width, 0);
  expect((await box(frame)).height).toBeCloseTo(resumed.height, 0);
  await expectNoPageOverflow(page);
});

test("removing the HWP card badge preserves its source filter, stored origin and detailed source information", async ({ page }) => {
  await setup(page, { hwpTask: true });
  const origin = (await stored(page)).tasks.find(task => task.id === "synthetic-one")!.origin;
  await page.locator("#dp-source-filter").selectOption("hwp");
  const card = page.locator('[data-task-id="synthetic-one"]');
  await expect(card).toBeVisible();
  await expect(card.locator(".dp-source-tag")).toHaveCount(0);
  await expect(page.locator('[data-task-id="synthetic-two"]')).toHaveCount(0);
  await card.locator("[data-task-edit]").click();
  await expect(page.locator(".dp-origin")).toContainText("한글 원문");
  await expect(page.locator(".dp-origin")).toContainText(origin.title);
  await expect(page.locator(".dp-origin")).toContainText(origin.detail!);
  await page.locator("#dp-dialog-close").click();
  expect((await stored(page)).tasks.find(task => task.id === "synthetic-one")!.origin).toEqual(origin);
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
