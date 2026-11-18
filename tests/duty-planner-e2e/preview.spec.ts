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

async function setup(page: Page, options: { anonymous?: boolean; hold?: boolean; mismatch?: boolean; richTask?: boolean; subtaskHistory?: boolean; personalWorkflow?: boolean; remainingWeeklyDate?: boolean; agendaExtras?: boolean; childSearchPeer?: boolean; sourceSeed?: boolean; directCalendar?: boolean; directHistory?: boolean; sharedDomain?: boolean; hwpTask?: boolean; mainWidth?: number } = {}) {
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
    if (options.richTask || options.subtaskHistory) Object.assign(plan.tasks[0], {
      workType: "secondary", schedule: { kind: "dates", dates: ["2027-01-05", "2027-01-09"] }, scheduleVersion: 1,
      checklist: [{ id: "synthetic-checklist", title: "합성 증빙 대조", workType: "primary", schedule: { kind: "dates", dates: ["2027-01-09"] } }],
    });
    if (options.subtaskHistory) {
      plan.tasks[0].checklist.push({ id: "synthetic-child-two", title: "합성 정산 검토", workType: "secondary", schedule: null });
      plan.progress = [{ id: "synthetic-child-completed", taskId: "synthetic-one", roleId: "administration", scheduleVersion: 1, periodKey: "2027:dates", dueDate: "2027-01-09", referenceDate: "2027-01-09", done: true, at: "2027-01-09T03:00:00Z", byRoleId: "administration", taskTitle: "합성 영수증 확인", roleTitle: "합성 직책 2", checklistItemId: "synthetic-checklist", checklistItemTitle: "합성 증빙 대조" }];
      plan.instructions = [{ id: "synthetic-child-instruction", taskId: "synthetic-one", byRoleId: "director", byRoleTitle: "합성 직책 1", toRoleId: "administration", at: "2027-01-04T03:00:00Z", message: "합성 검토 지시 기록" }];
    }
    if (options.personalWorkflow || options.remainingWeeklyDate) {
      Object.assign(plan.tasks[0], {
        title: "합성 정산 업무", workType: "primary", scheduleVersion: 3,
        schedule: { kind: "weekly", startDate: "2027-01-04", endDate: "2027-02-28", weekdays: [1, 4] },
        checklist: [
          { id: "weekly-inherited", title: "합성 서류 취합", workType: null, schedule: null },
          { id: "weekly-custom", title: "합성 지출 대조", workType: "secondary", schedule: { kind: "weekly", startDate: "2027-01-04", endDate: "2027-02-28", weekdays: [2, 5] } },
        ],
      });
    }
    if (options.remainingWeeklyDate) {
      plan.tasks[0].schedule.endDate = "2027-01-10";
      plan.tasks[0].checklist = [plan.tasks[0].checklist[0]];
    }
    if (options.agendaExtras) plan.tasks.push(
      task("synthetic-unscheduled", "합성 일정 미정 정리", "finance", "administration"),
      Object.assign(task("synthetic-overdue", "합성 지난 제출 검토", "finance", "administration"), { schedule: { kind: "none", dueDate: "2027-01-02" } }),
      Object.assign(task("synthetic-other-role", "합성 다른 직책의 교육 준비", "education", "education"), { schedule: { kind: "dates", dates: ["2027-01-06"] } }),
    );
    if (options.childSearchPeer) plan.tasks.push(Object.assign(task("synthetic-child-search-peer", "합성 별도 직책 업무", "education", "education"), {
      schedule: structuredClone(plan.tasks[0].schedule),
      checklist: [{ id: "other-role-child", title: "합성 지출 대조", workType: "secondary", schedule: null }],
    }));
    if (options.sharedDomain) plan.tasks[1].domainId = "finance";
    if (options.directCalendar) {
      plan.tasks = [
        Object.assign(task("direct-none", "합성 일정 없는 업무", "finance", "administration"), { checklist: [
          { id: "none-target", title: "합성 일정 없는 하위업무", workType: "primary", schedule: null },
          { id: "none-sibling", title: "합성 별도 지정일 형제업무", workType: "secondary", schedule: { kind: "dates", dates: ["2027-01-08"] } },
        ] }),
        Object.assign(task("direct-daily", "합성 매일 반복 업무", "finance", "administration"), {
          schedule: { kind: "daily", startDate: "2027-01-04", endDate: "2027-01-08", weekdaysOnly: true },
          checklist: [
            { id: "daily-target", title: "합성 매일 반복 하위업무", workType: "primary", schedule: null },
            { id: "daily-sibling", title: "합성 별도 매일 형제업무", workType: "secondary", schedule: { kind: "daily", startDate: "2027-01-04", endDate: "2027-01-06", weekdaysOnly: false } },
          ],
        }),
        Object.assign(task("direct-monthly", "합성 월간 반복 업무", "finance", "administration"), {
          schedule: { kind: "monthly", startDate: "2027-01-01", endDate: "2027-02-28", days: [5, 20] },
        }),
      ];
      if (options.directHistory) plan.progress = [
        { id: "old-standing-completion", taskId: "direct-none", roleId: "administration", scheduleVersion: 0, periodKey: "2027:standing", dueDate: null, referenceDate: "2027-01-04", done: true, at: "2027-01-04T03:00:00Z", byRoleId: "administration", taskTitle: "합성 일정 없는 업무", roleTitle: "합성 직책 2", checklistItemId: "none-target", checklistItemTitle: "합성 일정 없는 하위업무" },
        { id: "old-daily-completion", taskId: "direct-daily", roleId: "administration", scheduleVersion: 0, periodKey: "2027-01-05", dueDate: "2027-01-05", referenceDate: "2027-01-05", done: true, at: "2027-01-05T03:00:00Z", byRoleId: "administration", taskTitle: "합성 매일 반복 업무", roleTitle: "합성 직책 2", checklistItemId: "daily-target", checklistItemTitle: "합성 매일 반복 하위업무" },
      ];
    }
    if (options.hwpTask) plan.tasks[0].origin = { kind: "hwp", title: "합성 원문 상위 업무", role: "행정팀장", detail: "합성 원문 출처 설명" };
    const key = dutyStorageKey(scope);
    new DutyPlanStorage(localStorage, scope).save(options.sourceSeed ? createInitialDutyPlan() : plan, null);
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

async function openPersonal(page: Page, date = "2027-01-01") {
  await page.locator("#dp-view-personal").click();
  await page.locator('[data-ds-role="administration"]').click();
  await page.locator("#ds-date").fill(date);
}

async function directPlace(page: Page, taskId: string, itemId: string, date: string) {
  if (page.viewportSize()!.width < 760) {
    // The mobile keyboard route reaches the same placement action without a drag gesture.
    await page.locator(`[data-dc-select-task="${taskId}"][data-dc-select-item="${itemId}"]`).press("Enter");
    await page.locator(`[data-dc-add-date="${date}"]`).press("Enter");
  } else {
    // Start Chromium's real drag before scrolling the target, so the palette
    // cannot move another card under the held pointer before dragstart.
    const source = page.locator(`.dc-tray [data-dc-drag-task="${taskId}"][data-dc-drag-item="${itemId}"]`), target = page.locator(`[data-dc-day="${date}"]`);
    await source.scrollIntoViewIfNeeded();
    const start = await box(source);
    await page.mouse.move(start.x + 4, start.y + 4);
    await page.mouse.down();
    await page.mouse.move(start.x + 18, start.y + 15, { steps: 4 });
    await target.scrollIntoViewIfNeeded();
    const finish = await box(target);
    await page.mouse.move(finish.x + 20, finish.y + 32, { steps: 12 });
    await page.mouse.up();
  }
}

test("direct calendar parent placement starts an undated category and preserves an existing daily recurrence", async ({ page }) => {
  await setup(page, { directCalendar: true });
  const original = await stored(page), undated = original.tasks[0], daily = original.tasks[1];
  await openPersonal(page, "2027-01-05");
  await directPlace(page, "direct-none", "", "2027-01-05");
  await expect.poll(async () => (await stored(page)).tasks[0].schedule).toEqual({ kind: "dates", dates: ["2027-01-05"] });
  expect((await stored(page)).tasks[0].checklist).toEqual(undated.checklist);
  const raw = await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key));
  await directPlace(page, "direct-daily", "", "2027-01-05");
  expect((await stored(page)).tasks[1]).toEqual(daily);
  expect(await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key))).toBe(raw);
  await directPlace(page, "direct-daily", "", "2027-01-09");
  await expect.poll(async () => (await stored(page)).tasks[1]).toEqual({ ...daily, extraDates: ["2027-01-09"] });
  await page.locator('[data-dc-select-task="direct-monthly"][data-dc-select-item=""]').click();
  await page.locator("#dc-repeat-mode").selectOption("monthly");
  await directPlace(page, "direct-monthly", "", "2027-01-06");
  await expect.poll(async () => (await stored(page)).tasks[2].schedule).toEqual({ ...original.tasks[2].schedule, days: [5, 6, 20] });
  await expect(page.locator("#dc-repeat-mode")).toHaveAttribute("data-placement-kind", "monthly");
  await page.locator('[data-dc-select-date="2027-01-05"]').first().click();
  await page.locator('#dc-selected-details [data-dc-complete-item="none-target"]').check();
  await page.locator('#dc-selected-details [data-dc-complete-item="daily-target"]').check();
  await expect.poll(async () => (await stored(page)).progress.length).toBe(2);
  expect((await stored(page)).progress.map(event => [event.taskId, event.checklistItemId, event.periodKey])).toEqual([
    ["direct-none", "none-target", "2027:dates"], ["direct-daily", "daily-target", "2027-01-05"],
  ]);
  await expectNoPageOverflow(page);
});

test("direct calendar child placement preserves parent and sibling dates and survives a title-only settings save", async ({ page }) => {
  await setup(page, { directCalendar: true, directHistory: true });
  const before = await stored(page);
  await openPersonal(page, "2027-01-05");
  for (const [index, taskId, itemId] of [[0, "direct-none", "none-target"], [1, "direct-daily", "daily-target"]] as const) {
    const date = index === 0 ? "2027-01-05" : "2027-01-09";
    await page.locator("#ds-date").fill(date);
    await directPlace(page, taskId, itemId, date);
    const expectedPlacement = index === 0 ? { schedule: { kind: "dates", dates: [date] } } : { schedule: null, extraDates: [date] };
    await expect.poll(async () => (await stored(page)).tasks[index].checklist[0]).toMatchObject(expectedPlacement);
    const placed = (await stored(page)).tasks[index];
    expect(placed.schedule).toEqual(before.tasks[index].schedule);
    expect(placed.scheduleVersion).toBe(before.tasks[index].scheduleVersion);
    expect(placed.checklist[1]).toEqual(before.tasks[index].checklist[1]);
    await page.locator(`[data-dc-select-date="${date}"]`).first().click();
    await expect(page.locator(`#dc-selected-details [data-dc-complete-item="${itemId}"]`)).not.toBeChecked();
    await page.locator("#dp-view-plan").click();
    await page.locator(`[data-task-edit="${taskId}"]`).click();
    await page.locator(`[data-edit-checklist="${itemId}"]`).click();
    await expect(page.locator("#dp-checklist-schedule-summary")).toHaveAttribute("data-schedule-kind", index === 0 ? "dates" : "daily");
    await expect(page.locator("#dp-checklist-schedule-summary")).toContainText(date);
    await page.locator("#dp-dialog-title").fill(`${placed.checklist[0].title} 수정`);
    await page.locator('#dp-dialog-form button[type="submit"]').click();
    await expect.poll(async () => (await stored(page)).tasks[index].checklist[0].title).toBe(`${placed.checklist[0].title} 수정`);
    const edited = (await stored(page)).tasks[index];
    expect(edited).toEqual({ ...placed, checklist: [{ ...placed.checklist[0], title: `${placed.checklist[0].title} 수정` }, placed.checklist[1]] });
    expect((await stored(page)).progress.slice(0, 2)).toEqual(before.progress);
    await openPersonal(page, date);
    await page.locator(`[data-dc-select-date="${date}"]`).first().click();
    const check = page.locator(`#dc-selected-details [data-dc-complete-item="${itemId}"]`);
    await expect(check).not.toBeChecked();
    await check.check();
    await expect.poll(async () => (await stored(page)).progress.length).toBe(3 + index);
    expect((await stored(page)).progress.at(-1)).toMatchObject({ taskId, checklistItemId: itemId, periodKey: index === 0 ? "2027:dates" : date, done: true });
  }
  const sameScopeRaw = await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key));
  await page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('.dc-tray [data-dc-drag-task="direct-none"][data-dc-drag-item="none-target"]')!;
    card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
  });
  await page.locator("#ds-date").fill("2027-01-06");
  await page.evaluate(async () => {
    document.querySelector<HTMLElement>('[data-dc-day="2027-01-06"]')!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  });
  expect(await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key))).toBe(sameScopeRaw);
  const nextScope = { ...scope, userId: otherActor };
  const nextKey = await page.evaluate(async ({ before, nextScope }) => {
    const url = "/src/staff-duty-storage.ts", { DutyPlanStorage, dutyStorageKey } = await import(/* @vite-ignore */ url);
    new DutyPlanStorage(localStorage, nextScope).save(before, null);
    const card = document.querySelector<HTMLElement>('.dc-tray [data-dc-drag-task="direct-none"][data-dc-drag-item="none-target"]')!;
    const day = document.querySelector<HTMLElement>('[data-dc-day="2027-01-06"]')!;
    (window as unknown as { staleCalendar: { card: HTMLElement; day: HTMLElement; start: GlobalEventHandlers["ondragstart"]; drop: GlobalEventHandlers["ondrop"] } }).staleCalendar = { card, day, start: card.ondragstart, drop: day.ondrop };
    (window as unknown as DutyWindow).dutyFixture.workspace.connect(nextScope);
    return dutyStorageKey(nextScope);
  }, { before, nextScope });
  await openPersonal(page, "2027-01-05");
  const nextBefore = await page.evaluate(key => localStorage.getItem(key), nextKey);
  const selectionBefore = await page.locator("#dc-selected-task").textContent();
  await page.evaluate(async () => {
    const stale = (window as unknown as { staleCalendar: { card: HTMLElement; day: HTMLElement; start: GlobalEventHandlers["ondragstart"]; drop: GlobalEventHandlers["ondrop"] } }).staleCalendar;
    const transfer = new DataTransfer();
    stale.start?.call(stale.card, new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    stale.drop?.call(stale.day, new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  });
  expect(await page.evaluate(key => localStorage.getItem(key), nextKey)).toBe(nextBefore);
  await expect(page.locator("#dc-selected-task")).toHaveText(selectionBefore!);
  expect((await stored(page)).progress).toHaveLength(4);
  await expectNoPageOverflow(page);
});

test("planning categories can be added and removed with cancellation and undo while preserving every affected task", async ({ page }) => {
  await setup(page, { subtaskHistory: true, sharedDomain: true });
  await expect(page.locator(".dp-table thead th").first().locator("#dp-add-domain")).toHaveCount(1);
  await page.getByRole("button", { name: "업무 구분 추가", exact: true }).press("Enter");
  await page.getByLabel("구분명", { exact: true }).fill("합성 추가 구분");
  await page.locator('#dp-dialog-form button[type="submit"]').click();
  await expect.poll(async () => (await stored(page)).domains.at(-1)?.title).toBe("합성 추가 구분");
  const before = await stored(page), originalDomain = before.domains.find(domain => domain.id === "finance")!;
  await page.locator('[data-delete-domain="finance"]').press("Enter");
  await expect(page.locator("#dp-domain-delete-impact")).toContainText("업무는 2개");
  await expect(page.locator("#dp-domain-delete-impact")).toContainText("담당 직책이 있는 1개");
  await expect(page.locator("#dp-domain-delete-impact")).toContainText("미배정 1개");
  await page.locator("#dp-dialog-cancel").click();
  expect(await stored(page)).toEqual(before);
  await page.locator('[data-delete-domain="finance"]').press("Enter");
  await page.locator("#dp-domain-delete-confirm").click();
  const expected = { ...before, domains: before.domains.filter(domain => domain.id !== "finance"), tasks: before.tasks.map(task => ({ ...task, domainId: null })) };
  await expect.poll(async () => stored(page)).toEqual(expected);
  await expect(page.locator('[data-domain-row=""] [data-task-id="synthetic-one"]')).toBeVisible();
  await expect(page.locator('.dp-pool [data-task-id="synthetic-two"]')).toBeVisible();
  await page.locator("#dp-undo").press("Enter");
  await expect.poll(async () => stored(page)).toEqual(before);
  expect((await stored(page)).domains.find(domain => domain.id === "finance")).toEqual(originalDomain);
  await expectNoPageOverflow(page);
});

test("lean task cards show child names and accessible primary or secondary borders without metadata or return buttons", async ({ page }) => {
  await setup(page, { subtaskHistory: true, hwpTask: true });
  const card = page.locator('[data-task-id="synthetic-one"]'), before = (await stored(page)).tasks[0];
  await expect(card).toHaveAttribute("aria-description", /부업무/);
  const secondary = await card.evaluate(node => ({ color: getComputedStyle(node).borderLeftColor, width: getComputedStyle(node).borderLeftWidth }));
  expect(parseFloat(secondary.width)).toBeGreaterThan(1);
  await expect(card.locator("[data-edit-checklist-name]")).toHaveText(before.checklist.map(item => item.title));
  await expect(card.locator(".dp-card-meta,.dp-worktype-badge,.dp-schedule-badge,.dp-source-tag,.dp-card-return,[data-task-unassign]")).toHaveCount(0);
  await card.locator("[data-task-edit]").click();
  await page.locator("#dp-dialog-worktype").selectOption("primary");
  await page.locator('#dp-dialog-form button[type="submit"]').click();
  await expect.poll(async () => (await stored(page)).tasks[0]).toEqual({ ...before, workType: "primary" });
  await expect(card).toHaveAttribute("aria-description", /주업무/);
  expect(await card.evaluate(node => getComputedStyle(node).borderLeftColor)).not.toBe(secondary.color);
  await expect(card.locator("[data-edit-checklist-name]")).toHaveText(before.checklist.map(item => item.title));
  await drag(page, '[data-task-id="synthetic-one"]', ".dp-pool-header");
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === "synthetic-one")!.roleId).toBeNull();
  await expect(page.locator('.dp-pool [data-task-id="synthetic-one"] [data-edit-checklist-name]')).toHaveCount(2);
  await expectNoPageOverflow(page);
});

test("work tool UX calendar bars reveal focused details by pointer, Enter and Space without advancing the reference or cycle", async ({ page }) => {
  await setup(page, { personalWorkflow: true });
  await openPersonal(page);
  const before = await stored(page), details = page.locator("#dc-selected-details");
  const dialog = page.getByRole("dialog");
  for (const [date, item, title, action] of [
    ["2027-01-04", "weekly-inherited", "합성 서류 취합", "click"],
    ["2027-01-05", "weekly-custom", "합성 지출 대조", "Enter"],
    ["2027-01-07", "weekly-inherited", "합성 서류 취합", "Space"],
  ]) {
    const event = page.locator(`[data-dc-event-item="${item}"][data-dc-event-date="${date}"]`);
    const key = await event.getAttribute("data-dc-occurrence");
    if (action === "click") await event.click(); else await event.press(action);
    await expect(dialog.getByRole("heading", { name: title })).toBeInViewport();
    await expect(dialog.locator("[data-popup-close]")).toBeFocused();
    await expect(dialog.locator("[data-popup-details]")).toContainText("상위 업무 · 합성 정산 업무");
    await expect(dialog.locator("[data-popup-complete]")).toBeDisabled();
    await expect(details.locator("[data-dc-detail-occurrence]")).toHaveAttribute("data-dc-detail-occurrence", key!);
    expect(JSON.parse(key!)[3]).toBe("2027-01-04");
    await expect(page.locator("#ds-date")).toHaveValue("2027-01-01");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(event).toBeFocused();
  }
  await page.locator("#ds-date").fill("2027-01-02");
  await expect(details).not.toBeFocused();
  await expect(page.locator("#ds-date")).toBeInViewport();
  expect(await stored(page)).toEqual(before);
  await expectNoPageOverflow(page);
});

test("work tool UX child-name list search keeps parent hierarchy and checks only the selected role's child", async ({ page }) => {
  await setup(page, { personalWorkflow: true, childSearchPeer: true });
  await openPersonal(page, "2027-01-05");
  await page.locator('[data-ds-display="list"]').click();
  await page.locator("#ds-search").fill("합성 지출 대조");
  const parent = page.locator('.ds-row[data-ds-task-id="synthetic-one"]');
  await expect(parent).toHaveCount(1);
  await expect(parent.locator(".ds-task-title")).toHaveText("합성 지출 대조");
  await expect(parent).toContainText("상위 업무 · 합성 정산 업무");
  await expect(page.locator('.ds-row[data-ds-task-id="synthetic-child-search-peer"]')).toHaveCount(0);
  await parent.locator('[data-ds-complete-item="weekly-custom"]').check();
  await expect.poll(async () => (await stored(page)).progress.length).toBe(1);
  expect((await stored(page)).progress[0]).toMatchObject({ taskId: "synthetic-one", roleId: "administration", checklistItemId: "weekly-custom", done: true });
  await expect(page.locator("#ds-search")).toHaveValue("합성 지출 대조");
  await page.locator("#ds-search").fill("합성 정산 업무");
  await expect(parent).toHaveCount(2);
  await expect(parent.locator('[data-ds-complete-item="weekly-inherited"]')).not.toBeChecked();
  await expect(parent.locator('[data-ds-complete-item="weekly-custom"]')).toBeChecked();
  await page.locator("#ds-search").fill("합성 지출 대조");
  await page.locator('[data-ds-role="education"]').click();
  await expect(page.locator('.ds-row[data-ds-task-id="synthetic-child-search-peer"]')).toHaveCount(1);
  await expect(page.locator('.ds-row[data-ds-task-id="synthetic-one"]')).toHaveCount(0);
  await expect(page.locator('[data-ds-complete-item="other-role-child"]')).not.toBeChecked();
  expect((await stored(page)).progress).toHaveLength(1);
});

test("work tool UX clearing combined empty filters restores every source task without changing storage, undo or layout", async ({ page }) => {
  await setup(page, { sourceSeed: true, mainWidth: 1108 });
  const count = await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.seedCount);
  await expect(page.locator("[data-task-id]")).toHaveCount(count);
  const originalRole = (await stored(page)).roles.find(role => role.id === "new-staff")!.title;
  await renameRole(page, "합성 수정 신규 직책", "new-staff");
  await expect.poll(() => page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.workspace.hasPendingWork)).toBe(false);
  const selected = page.locator("[data-task-id]").first(), selectedId = await selected.getAttribute("data-task-id");
  await selected.click({ position: { x: 4, y: 4 } });
  await expect(selected).toHaveClass(/is-selected/);
  await page.locator("#dp-board-resize-handle").press("Shift+ArrowLeft");
  await page.locator("#dp-board-resize-handle").press("ArrowUp");
  await page.locator("#dp-pool-move-handle").press("ArrowLeft");
  await page.locator("#dp-pool-move-handle").press("ArrowUp");
  const boardBefore = await box(page.locator(".dp-board")), poolBefore = await box(page.locator(".dp-pool"));
  const rawBefore = await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key));
  await page.locator("#dp-search").fill("<b>합성 없는 조건</b>");
  await page.locator("#dp-domain-filter").selectOption("finance");
  await page.locator("#dp-source-filter").selectOption("hwp");
  await page.locator("#dp-compact").press("Space");
  await expect(page.locator("[data-task-id]")).toHaveCount(0);
  await expect(page.locator("#dp-filter-summary")).toHaveAttribute("data-active-filter-count", "4");
  await expect(page.locator("#dp-filter-summary")).toContainText("<b>합성 없는 조건</b>");
  await expect(page.locator("#dp-filter-summary b")).toHaveCount(0);
  await expect(page.locator("#dp-filter-result-count")).toHaveText(`조건에 맞는 업무 0개 / 전체 ${count}개`);
  await page.locator("#dp-filter-reset").press("Enter");
  await expect(page.locator("#dp-search")).toHaveValue("");
  await expect(page.locator("#dp-search")).toBeFocused();
  await expect(page.locator("#dp-domain-filter")).toHaveValue("all");
  await expect(page.locator("#dp-source-filter")).toHaveValue("all");
  await expect(page.locator("#dp-compact")).not.toBeChecked();
  await expect(page.locator("#dp-filter-summary")).toHaveAttribute("data-active-filter-count", "0");
  await expect(page.locator("#dp-filter-reset")).toBeDisabled();
  await expect(page.locator("#dp-filter-result-count")).toHaveText(`조건에 맞는 업무 ${count}개 / 전체 ${count}개`);
  await expect(page.locator("[data-task-id]")).toHaveCount(count);
  await expect(page.locator(`[data-task-id="${selectedId}"]`)).toHaveClass(/is-selected/);
  expect(await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key))).toBe(rawBefore);
  expect(await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.workspace.hasPendingWork)).toBe(false);
  await expect(page.locator("#dp-undo")).toBeEnabled();
  await expect(page.locator("#dp-redo")).toBeDisabled();
  const boardAfter = await box(page.locator(".dp-board")), poolAfter = await box(page.locator(".dp-pool"));
  expect(boardAfter.width).toBeCloseTo(boardBefore.width, 0);
  expect(boardAfter.height).toBeCloseTo(boardBefore.height, 0);
  for (const dimension of ["x", "y", "width", "height"] as const) expect(poolAfter[dimension]).toBeCloseTo(poolBefore[dimension], 0);
  await page.locator("#dp-undo").press("Enter");
  await expect.poll(async () => (await stored(page)).roles.find(role => role.id === "new-staff")!.title).toBe(originalRole);
  await expectNoPageOverflow(page);
});

test("work tool UX account changes clear all filters and reject an old search composition callback", async ({ page }) => {
  await setup(page, { hwpTask: true });
  const rawBefore = await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key));
  await page.locator("#dp-search").fill("합성");
  await page.locator("#dp-domain-filter").selectOption("finance");
  await page.locator("#dp-source-filter").selectOption("hwp");
  await page.locator("#dp-compact").check();
  await expect(page.locator("#dp-filter-summary")).toHaveAttribute("data-active-filter-count", "4");
  await page.locator("#dp-search").evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    (node as HTMLInputElement).value = "합성 이전 기관 비공개 검색 조합";
    node.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    (window as unknown as { staleDutySearch: HTMLInputElement }).staleDutySearch = node as HTMLInputElement;
  });
  await page.evaluate(({ scope, otherActor }) => (window as unknown as DutyWindow).dutyFixture.workspace.connect({ ...scope, userId: otherActor }), { scope, otherActor });
  await expect(page.locator("#dp-search")).toHaveValue("");
  await expect(page.locator("#dp-domain-filter")).toHaveValue("all");
  await expect(page.locator("#dp-source-filter")).toHaveValue("all");
  await expect(page.locator("#dp-compact")).not.toBeChecked();
  await expect(page.locator("#dp-filter-summary")).toHaveAttribute("data-active-filter-count", "0");
  await page.locator("#dp-search").fill("교육");
  await page.evaluate(() => (window as unknown as { staleDutySearch: HTMLInputElement }).staleDutySearch.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await expect(page.locator("#dp-search")).toHaveValue("교육");
  await expect(page.locator("#dp-search")).toBeFocused();
  await expect(page.locator("#dp-filter-summary")).toHaveAttribute("data-active-filter-count", "1");
  await expect(page.locator("#dp-filter-summary")).not.toContainText("합성 이전 기관 비공개 검색 조합");
  expect(await page.evaluate(() => localStorage.getItem((window as unknown as DutyWindow).dutyFixture.key))).toBe(rawBefore);
});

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

test("task settings offer a keyboard return to the pool with undo", async ({ page }) => {
  await setup(page, { richTask: true });
  const original = (await stored(page)).tasks.find(task => task.id === "synthetic-one")!;
  await page.locator('[data-task-id="synthetic-one"]').press("Enter");
  await page.locator("#dp-dialog-unassign").press("Enter");
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === original.id)).toEqual({ ...original, roleId: null });
  await page.locator("#dp-undo").click();
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === original.id)).toEqual(original);
});

test("the pool top handle moves with a real pointer, clamps to the viewport and resets without changing the plan", async ({ page }) => {
  await setup(page);
  const original = await stored(page), pool = page.locator(".dp-pool"), handle = page.locator("#dp-pool-move-handle");
  await handle.scrollIntoViewIfNeeded();
  const before = await box(pool), viewport = page.viewportSize()!;
  // Move toward the panel's free viewport space, including its full height.
  await pointerMove(page, handle, before.x > viewport.width / 2 ? -80 : 80, before.y + before.height / 2 > viewport.height / 2 ? -70 : 70);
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
  const dy = before.y + before.height / 2 > page.viewportSize()!.height / 2 ? -60 : 60;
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
  await expect(page.locator('[data-task-id="synthetic-one"]')).toHaveAttribute("aria-description", /주업무/);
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

test("subtask names stay beneath their parent title inside both the table card and the unassigned pool", async ({ page }) => {
  await setup(page, { subtaskHistory: true });
  const card = page.locator('[data-task-id="synthetic-one"]');
  const list = card.getByRole("list", { name: "합성 영수증 확인 세부업무", exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.locator("[data-edit-checklist-name]")).toHaveText(["합성 증빙 대조", "합성 정산 검토"]);
  await expect(page.locator(".dp-card .work-unclassified")).toHaveCount(0);
  await expect(card).toHaveAttribute("aria-description", /부업무/);
  expect((await stored(page)).tasks.find(task => task.id === "synthetic-two")!.workType).toBeNull();
  const title = await box(card.locator(".dp-card-title")), child = await box(list.locator("[data-edit-checklist-name]").first()), parent = await box(card);
  expect(child.y).toBeGreaterThan(title.y + title.height - 1);
  expect(child.y + child.height).toBeLessThanOrEqual(parent.y + parent.height);
  await drag(page, '[data-task-id="synthetic-one"]', ".dp-pool-header h2");
  await expect.poll(async () => (await stored(page)).tasks.find(task => task.id === "synthetic-one")?.roleId).toBeNull();
  await expect(page.locator('.dp-pool [data-task-id="synthetic-one"] .dp-card-children [data-edit-checklist-name]')).toHaveText(["합성 증빙 대조", "합성 정산 검토"]);
  await expect(page.locator("[data-task-id]")).toHaveCount(2);
  await expectNoPageOverflow(page);
});

test("subtask inline names support double click, F2, Korean composition, Enter and Escape without opening the parent editor", async ({ page }) => {
  await setup(page, { subtaskHistory: true });
  const name = page.locator('[data-edit-checklist-name="synthetic-checklist"]');
  await name.dblclick();
  const editor = page.getByLabel("세부업무명 수정", { exact: true });
  await expect(editor).toBeFocused();
  await editor.fill("합성 <b>정산 확인</b>");
  await editor.evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "확인" }));
    node.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", code: "Enter", keyCode: 229, isComposing: true }));
  });
  await expect(editor).toBeVisible();
  expect((await stored(page)).tasks[0].checklist[0].title).toBe("합성 증빙 대조");
  await editor.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "확인" })));
  await editor.press("Enter");
  await expect.poll(async () => (await stored(page)).tasks[0].checklist[0].title).toBe("합성 <b>정산 확인</b>");
  await expect(name).toHaveText("합성 <b>정산 확인</b>");
  await expect(name.locator("b")).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await name.press("F2");
  await editor.fill("합성 취소할 세부 이름");
  await editor.press("Escape");
  await expect(name).toHaveText("합성 <b>정산 확인</b>");
  await expect(name).toBeFocused();
  expect((await stored(page)).tasks[0].checklist[0].title).toBe("합성 <b>정산 확인</b>");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await name.press("F2");
  await editor.fill("합성 조합 종료 후 반영");
  await editor.evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    (node as HTMLElement).blur();
  });
  await expect(editor).toBeVisible();
  expect((await stored(page)).tasks[0].checklist[0].title).toBe("합성 <b>정산 확인</b>");
  expect(await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.workspace.leave())).toBe(false);
  await page.locator("#dp-view-personal").click();
  await expect(editor).toHaveValue("합성 조합 종료 후 반영");
  await expect(page.locator("#dp-view-plan")).toHaveAttribute("aria-selected", "true");
  await editor.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "반영" })));
  await expect.poll(async () => (await stored(page)).tasks[0].checklist[0].title).toBe("합성 조합 종료 후 반영");
});

test("subtask renaming preserves schedules, source and historical completion names through undo and redo", async ({ page }) => {
  await setup(page, { subtaskHistory: true, hwpTask: true });
  const before = await stored(page), expected = structuredClone(before);
  expected.tasks[0].checklist[0].title = "합성 변경한 증빙 대조";
  await page.locator('[data-edit-checklist-name="synthetic-checklist"]').press("F2");
  await page.getByLabel("세부업무명 수정", { exact: true }).fill(expected.tasks[0].checklist[0].title);
  await page.getByLabel("세부업무명 수정", { exact: true }).press("Enter");
  await expect.poll(async () => stored(page)).toEqual(expected);
  await page.locator("#dp-undo").click();
  await expect.poll(async () => stored(page)).toEqual(before);
  await page.locator("#dp-redo").click();
  await expect.poll(async () => stored(page)).toEqual(expected);
  expect((await stored(page)).progress[0].checklistItemTitle).toBe("합성 증빙 대조");
});

test("subtask raw inline input is hidden during HR recheck and restored with focus for the same account", async ({ page }) => {
  await setup(page, { subtaskHistory: true });
  const before = await stored(page), raw = "  합성 조합 중\n세부 업무  ";
  await page.locator('[data-edit-checklist-name="synthetic-checklist"]').dblclick();
  const editor = page.getByLabel("세부업무명 수정", { exact: true });
  await editor.fill(raw);
  await page.evaluate(scope => {
    const fixture = (window as unknown as DutyWindow).dutyFixture;
    fixture.flags.hold = true; fixture.workspace.suspend(); fixture.workspace.connect(scope);
  }, scope);
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#staff-directory-workspace")).not.toContainText(raw.trim());
  expect(await stored(page)).toEqual(before);
  await page.evaluate(() => (window as unknown as DutyWindow).dutyFixture.releases.shift()!());
  await expect(editor).toHaveValue(raw);
  await expect(editor).toBeFocused();
  await editor.press("Escape");
  expect(await stored(page)).toEqual(before);
});

test("subtask edits from a detached old account cannot write after an account and project change", async ({ page }) => {
  await setup(page, { subtaskHistory: true });
  const before = await stored(page), newScope = { userId: otherActor, projectId: "c2000000-0000-4000-8000-000000000002" };
  await page.locator('[data-edit-checklist-name="synthetic-checklist"]').press("F2");
  await page.getByLabel("세부업무명 수정", { exact: true }).fill("합성 이전 계정 비공개 세부 입력");
  await page.evaluate(newScope => {
    const old = document.getElementById("dp-inline-editor") as HTMLTextAreaElement;
    (window as unknown as DutyWindow).dutyFixture.workspace.connect(newScope);
    (window as unknown as { staleDutyEditor: HTMLTextAreaElement }).staleDutyEditor = old;
  }, newScope);
  await expect(page.locator("#staff-duty-workspace")).toBeVisible();
  await expect(page.getByLabel("세부업무명 수정", { exact: true })).toHaveCount(0);
  await page.locator('[data-edit-kind="role"][data-edit-id="new-staff"]').press("F2");
  const currentEditor = page.getByLabel("직책명 수정", { exact: true });
  await currentEditor.fill("합성 새 계정 직책 입력");
  await page.evaluate(async () => {
    const old = (window as unknown as { staleDutyEditor: HTMLTextAreaElement }).staleDutyEditor;
    old.dispatchEvent(new Event("blur"));
    old.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", code: "Enter" }));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  });
  await expect(currentEditor).toHaveValue("합성 새 계정 직책 입력");
  await expect(currentEditor).toBeFocused();
  await expect(page.locator("#staff-duty-workspace")).not.toContainText("합성 이전 계정 비공개 세부 입력");
  await expect(page.locator('[data-task-id="synthetic-one"]')).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
  const newStored = await page.evaluate(async newScope => {
    const storageURL = "/src/staff-duty-storage.ts";
    const { dutyStorageKey } = await import(/* @vite-ignore */ storageURL);
    return localStorage.getItem(dutyStorageKey(newScope));
  }, newScope);
  expect(newStored).toBeNull();
  await currentEditor.press("Escape");
});

test("personal workflow shows dated child tasks ahead of time while future completion remains disabled", async ({ page }) => {
  await setup(page, { personalWorkflow: true });
  await openPersonal(page);
  await expect(page.locator('.dc-tray [data-dc-drag-item="weekly-inherited"]')).toBeVisible();
  await expect(page.locator('.dc-tray [data-dc-drag-item="weekly-custom"]')).toBeVisible();
  await expect(page.locator("#dc-upcoming-agenda [data-dc-agenda-item]")).toHaveCount(2);
  await expect(page.locator("#dc-agenda-counts")).toHaveAttribute("data-leaf-total", "2");
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-05"]')).toBeVisible();
  await page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-05"]').click();
  await expect(page.locator("#ds-date")).toHaveValue("2027-01-01");
  await expect(page.locator('#dc-selected-details [data-dc-complete-item="weekly-custom"]')).toBeDisabled();
  await expect(page.locator('#dc-selected-details [data-dc-complete-item="weekly-inherited"]')).toHaveCount(0);
  expect((await stored(page)).progress).toHaveLength(0);
  await expectNoPageOverflow(page);
});

test("personal workflow lookahead is bounded to the next 7, 14 or 30 days and exposes each child workday", async ({ page }) => {
  await setup(page, { personalWorkflow: true });
  await openPersonal(page);
  await expect(page.locator("#dc-lookahead")).toHaveValue("7");
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-08"]')).toBeVisible();
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-11"]')).toHaveCount(0);
  await page.locator("#dc-lookahead").selectOption("14");
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-11"]')).toBeVisible();
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-18"]')).toHaveCount(0);
  await page.locator("#dc-lookahead").selectOption("30");
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-18"]')).toBeVisible();
  await page.locator("#dc-lookahead").selectOption("7");
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-11"]')).toHaveCount(0);
  await page.locator("#ds-date").fill("2027-01-20");
  await page.locator("#dc-lookahead").selectOption("30");
  await page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-02-09"]').click();
  await expect(page.locator(".dc-month-nav h3")).toHaveText("2027년 2월");
  await expect(page.locator("#ds-date")).toHaveValue("2027-01-20");
  await page.locator("#dc-next").click();
  await expect(page.locator(".dc-month-nav h3")).toHaveText("2027년 3월");
  await expect(page.locator("#ds-date")).toHaveValue("2027-03-01");
  expect((await stored(page)).progress).toHaveLength(0);
});

test("personal workflow keeps the remaining weekly workday visible once its cycle has already started", async ({ page }) => {
  await setup(page, { remainingWeeklyDate: true });
  await openPersonal(page);
  const future = page.locator('#dc-upcoming-agenda [data-dc-agenda-item="weekly-inherited"]');
  await future.locator('[data-dc-agenda-date="2027-01-07"]').click();
  await expect(page.locator('#dc-selected-details [data-dc-complete-item="weekly-inherited"]')).toBeDisabled();
  expect((await stored(page)).progress).toHaveLength(0);

  await page.locator("#ds-date").fill("2027-01-05");
  await expect(page.locator("#dc-selected-details")).toHaveAttribute("data-leaf-total", "0");
  await expect(future).toHaveCount(1);
  await expect(future.locator('[data-dc-agenda-date="2027-01-07"]')).toBeVisible();
  await expect(future.locator('[data-dc-agenda-date="2027-01-04"]')).toHaveCount(0);
  await expect(page.locator("#dc-agenda-counts")).toHaveAttribute("data-leaf-total", "1");
  const key = await future.getAttribute("data-dc-agenda-occurrence");
  expect(JSON.parse(key!)).toEqual(["synthetic-one", "administration", 3, "2027-01-04"]);
  await page.locator('[data-ds-display="list"]').click();
  await expect(page.locator(".ds-upcoming-notice strong")).toContainText("다음 7일 예정 1회차");
  await page.locator("#ds-open-agenda").click();
  await expect(future).toHaveAttribute("data-dc-agenda-occurrence", key!);

  await page.locator("#ds-date").fill("2027-01-04");
  await expect(page.locator("#dc-selected-details")).toHaveAttribute("data-leaf-total", "1");
  await expect(future).toHaveCount(1);
  await expect(future).toHaveAttribute("data-dc-agenda-occurrence", key!);
  await expect(future.locator('[data-dc-agenda-date="2027-01-07"]')).toBeVisible();
  await expect(page.locator("#dc-agenda-counts")).toHaveAttribute("data-leaf-total", "1");
  await page.locator('#dc-selected-details [data-dc-complete-item="weekly-inherited"]').check();
  await expect.poll(async () => (await stored(page)).progress.length).toBe(1);
  expect((await stored(page)).progress[0]).toMatchObject({ periodKey: "2027-01-04", checklistItemId: "weekly-inherited", done: true });
  await expect(future).toHaveCount(0);
  await expect(page.locator('#dc-upcoming-agenda [data-dc-agenda-date="2027-01-07"]')).toHaveCount(0);
  await expect(page.locator("#dc-agenda-counts")).toHaveAttribute("data-leaf-total", "0");
  await page.locator('[data-ds-display="list"]').click();
  await expect(page.locator(".ds-upcoming-notice strong")).toContainText("다음 7일 예정 0회차");
  await expectNoPageOverflow(page);
});

test("personal workflow child checks feed the same manager totals and reset in the next weekly cycle", async ({ page }) => {
  await setup(page, { personalWorkflow: true });
  await openPersonal(page, "2027-01-05");
  await page.locator('[data-dc-select-date="2027-01-05"]').first().click();
  const current = page.locator('#dc-selected-details [data-dc-complete-item="weekly-custom"]');
  await current.check();
  await expect.poll(async () => (await stored(page)).progress.length).toBe(1);
  expect((await stored(page)).progress[0]).toMatchObject({ taskId: "synthetic-one", checklistItemId: "weekly-custom", periodKey: "2027-01-04", done: true });
  await page.locator("#dc-selected-details [data-dc-show-cycle]").click();
  await expect(page.locator("#dc-selected-details [data-dc-complete-item]")).toHaveCount(2);
  await expect(page.locator("#dc-selected-details [data-dc-complete-item]:checked")).toHaveCount(1);
  await page.locator("#dp-view-admin").click();
  const manager = page.locator('[data-ds-role-summary="administration"]');
  await expect(manager.locator("progress")).toHaveAttribute("value", "1");
  await expect(manager.locator("progress")).toHaveAttribute("max", "2");
  await expect(manager.locator(".ds-number").first()).toHaveText("1");
  await page.locator("#dp-view-personal").click();
  await page.locator("#ds-date").fill("2027-01-12");
  await page.locator('[data-dc-select-date="2027-01-12"]').first().click();
  await expect(page.locator('#dc-selected-details [data-dc-complete-item="weekly-custom"]')).not.toBeChecked();
  await expect(page.locator('#dc-selected-details [data-dc-complete-item="weekly-inherited"]')).toHaveCount(0);
  await page.locator('[data-dc-select-date="2027-01-11"]').first().click();
  await expect(page.locator('#dc-selected-details [data-dc-complete-item="weekly-inherited"]')).not.toBeChecked();
  await page.locator("#dc-selected-details [data-dc-show-cycle]").click();
  await expect(page.locator("#dc-selected-details [data-dc-complete-item]")).toHaveCount(2);
  await expect(page.locator("#dc-selected-details [data-dc-complete-item]:checked")).toHaveCount(0);
  expect((await stored(page)).progress).toHaveLength(1);
});

test("personal workflow adjusts multiple child dates by keyboard or drag while preserving the parent and sibling", async ({ page }) => {
  await setup(page, { personalWorkflow: true });
  const before = (await stored(page)).tasks[0];
  await openPersonal(page, "2027-01-05");
  await page.locator('[data-dc-select-task="synthetic-one"][data-dc-select-item="weekly-custom"]').click();
  await expect(page.locator("#dc-repeat-mode")).toHaveValue("dates");
  await page.locator("#dc-repeat-mode").selectOption("weekly");
  await expect(page.locator("#dc-repeat-mode")).toHaveAttribute("data-placement-kind", "weekly");
  await page.locator('[data-dc-add-date="2027-01-06"]').click();
  await expect.poll(async () => (await stored(page)).tasks[0].checklist[1].schedule).toMatchObject({ kind: "weekly", weekdays: [2, 3, 5] });
  expect((await stored(page)).tasks[0].schedule).toEqual(before.schedule);
  expect((await stored(page)).tasks[0].checklist[0]).toEqual(before.checklist[0]);
  await page.locator('[data-dc-select-date="2027-01-06"]').first().click();
  await page.locator('[data-dc-remove-item="weekly-custom"][data-dc-remove-date="2027-01-06"]').click();
  await expect.poll(async () => (await stored(page)).tasks[0].checklist[1].schedule).toEqual(before.checklist[1].schedule);
  await drag(page, '.dc-tray [data-dc-drag-task="synthetic-one"][data-dc-drag-item="weekly-custom"]', '[data-dc-day="2027-01-06"]');
  await expect.poll(async () => (await stored(page)).tasks[0].checklist[1].schedule).toMatchObject({ kind: "weekly", weekdays: [2, 3, 5] });
  expect((await stored(page)).tasks[0].schedule).toEqual(before.schedule);
  expect((await stored(page)).tasks[0].checklist[0]).toEqual(before.checklist[0]);
  expect((await stored(page)).progress).toHaveLength(0);
  await expectNoPageOverflow(page);
});

test("personal workflow separates overdue and undated work and filters every agenda to the selected role", async ({ page }) => {
  await setup(page, { personalWorkflow: true, agendaExtras: true });
  await openPersonal(page, "2027-01-05");
  await expect(page.locator("#dc-overdue-agenda")).toContainText("합성 지난 제출 검토");
  await expect(page.locator("#dc-unscheduled-agenda")).toContainText("합성 일정 미정 정리");
  await expect(page.locator("#dc-upcoming-agenda")).not.toContainText("합성 다른 직책의 교육 준비");
  await page.locator('[data-ds-role="education"]').click();
  await expect(page.locator("#dc-upcoming-agenda")).toContainText("합성 다른 직책의 교육 준비");
  await expect(page.locator("#staff-duty-calendar-workspace")).not.toContainText("합성 지난 제출 검토");
  await expect(page.locator("#staff-duty-calendar-workspace")).not.toContainText("합성 일정 미정 정리");
  expect((await stored(page)).progress).toHaveLength(0);
});

test("personal workflow manager child checkboxes remain read only even when a change event is dispatched", async ({ page }) => {
  await setup(page, { personalWorkflow: true });
  const before = await stored(page);
  await openPersonal(page, "2027-01-05");
  await page.locator('[data-ds-display="list"]').click();
  const staleCheckbox = await page.locator('[data-ds-complete-item="weekly-custom"]').elementHandle();
  await page.locator("#dp-view-admin").click();
  const rows = page.locator(".ds-admin-detail .ds-admin-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.locator(".ds-task-title")).toHaveText(["합성 서류 취합", "합성 지출 대조"]);
  await expect(rows.getByRole("checkbox")).toHaveCount(0);
  await staleCheckbox!.evaluate(node => {
    (node as HTMLInputElement).checked = true;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(await stored(page)).toEqual(before);
  await expectNoPageOverflow(page);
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
