import { expect, test, type Page } from "@playwright/test";
import type { EducationOperationsPage, EducationOperationsWorkspace } from "../../src/operations-education";
import type { OpsCommand, OpsLearner, OpsSnapshot, OpsViewState } from "../../src/operations-types";

type Call = { command: OpsCommand; requestId: string };
type Fixture = {
  workspace: EducationOperationsWorkspace; root: HTMLElement; state: OpsViewState; snapshot: OpsSnapshot;
  calls: Call[]; receipts: Map<string, true>; flags: { conflict: boolean; uncertain: boolean; hold: boolean };
  release?: () => void;
  show(page: EducationOperationsPage): void;
  emit(): void;
};
type FixtureWindow = Window & { educationOperationsFixture: Fixture };

async function setup(page: Page, mode: "ready" | "disconnected" = "ready") {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async mode => {
    const componentURL = "/src/operations-education.ts", modelURL = "/src/operations-model.ts";
    const { EducationOperationsWorkspace } = await import(/* @vite-ignore */ componentURL);
    const { sourcePrograms, parseOpsCommand } = await import(/* @vite-ignore */ modelURL);
    const actorId = "76000000-0000-4000-8000-000000000001";
    const snapshot: OpsSnapshot = { contractVersion: "operations-ledger-1", projectId: "75000000-0000-4000-8000-000000000001", role: "operator", programs: sourcePrograms().map((data: ReturnType<typeof sourcePrograms>[number], index: number) => ({ id: `77000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, revision: 1, data, updatedAt: "2026-11-11T00:00:00Z", updatedBy: actorId })), learners: [], enrollments: [], items: [], purchases: [], movements: [] };
    const state: OpsViewState = { phase: mode, snapshot: mode === "ready" ? structuredClone(snapshot) : null, busy: false, message: mode === "ready" ? "Synthetic verified operator" : "로그인 확인 필요", mutationOutcome: "none" };
    const listeners = new Set<() => void>(), calls: Call[] = [], receipts = new Map<string, true>(), flags = { conflict: false, uncertain: false, hold: false };
    const fixture = { state, snapshot, calls, receipts, flags } as Fixture;
    const emit = () => listeners.forEach(listener => listener());
    const port = {
      state: () => structuredClone(state), subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
      async refresh() { state.phase = "ready"; state.snapshot = structuredClone(snapshot); state.busy = false; emit(); return true; },
      async execute(raw: OpsCommand, requestId = crypto.randomUUID()) {
        const command: OpsCommand = parseOpsCommand(raw); calls.push({ command: structuredClone(command), requestId }); state.busy = true; emit();
        if (flags.hold) { flags.hold = false; await new Promise<void>(resolve => { fixture.release = resolve; }); }
        if (state.phase === "denied") { state.busy = false; emit(); return false; }
        if (!receipts.has(requestId) && command.type === "save") {
          const key = { program: "programs", learner: "learners", enrollment: "enrollments", item: "items", purchase: "purchases", movement: "movements" }[command.entity] as "programs";
          const records = snapshot[key], old = records.find(row => row.id === command.id);
          if (flags.conflict && old) { flags.conflict = false; old.revision++; if (command.entity === "program") old.data.title = "SYNTHETIC_OTHER_OPERATOR_EDIT"; }
          if ((old?.revision || 0) !== command.expectedRevision) { state.busy = false; state.mutationOutcome = "conflict"; state.message = "다른 운영자의 수정과 충돌했습니다. 입력을 유지합니다."; emit(); return false; }
          const data = structuredClone(command.data);
          if (command.entity === "learner" && !(data as OpsLearner).institutionNumber) (data as OpsLearner).institutionNumber = `HSL-${command.id.slice(0, 8).toUpperCase()}`;
          const saved = { id: command.id, revision: command.expectedRevision + 1, data, updatedAt: "2026-11-11T00:01:00Z", updatedBy: actorId };
          snapshot[key] = [saved, ...records.filter(row => row.id !== command.id)] as unknown as typeof records;
          receipts.set(requestId, true);
        }
        if (flags.uncertain) { flags.uncertain = false; state.busy = false; state.phase = "unavailable"; state.snapshot = null; state.mutationOutcome = "uncertain"; state.pendingRequestId = requestId; state.message = "저장 결과 확인 필요"; emit(); return false; }
        state.phase = "ready"; state.snapshot = structuredClone(snapshot); state.busy = false; state.mutationOutcome = "saved"; delete state.pendingRequestId; state.message = "저장 확인"; emit(); return true;
      },
    };
    const root = document.createElement("section"); root.id = "operations-education"; document.body.replaceChildren(root);
    const workspace = new EducationOperationsWorkspace(port);
    Object.assign(fixture, { workspace, root, emit, show(page: EducationOperationsPage) { root.innerHTML = workspace.view(page); workspace.mount(root, page); } });
    (window as unknown as FixtureWindow).educationOperationsFixture = fixture;
    fixture.show("교육과정");
  }, mode);
}
async function show(page: Page, target: EducationOperationsPage) { await page.evaluate(target => { const fixture = (window as unknown as FixtureWindow).educationOperationsFixture; fixture.workspace.leave(); fixture.show(target); }, target); }
const programRow = (page: Page, id = "77000000-0000-4000-8000-000000000001") => page.locator(`[data-oe-program="${id}"]`);

test("provided 37 programs are one-row source previews until operator access is verified", async ({ page }) => {
  await setup(page, "disconnected");
  await expect(page.locator("[data-oe-program]")).toHaveCount(37);
  await expect(page.locator("[data-source-preview=true]")).toHaveCount(37);
  await expect(page.locator("[data-oe-edit]")).toHaveCount(0);
  await expect(page.locator(".oe-provenance")).toContainText("활성 35개 · 비활성 2개");
  await expect(page.locator(".oe-program-table")).toContainText("2026-11-06");
  await page.locator("#oe-search").fill("바리 스타");
  await expect(page.locator("[data-oe-program]")).toHaveCount(1);
  await expect(page.locator("#oe-search")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await show(page, "교육생");
  await expect(page.locator("[data-oe-learner]")).toHaveCount(0);
  await expect(page.locator("#oe-new")).toHaveCount(0);
  await expect(page.locator(".oe-empty")).toContainText("불러오지 않았습니다");
});

test("program edits, learner registration and enrollment use the same saved values in the timetable", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).educationOperationsFixture;
    fixture.snapshot.programs[0].data.instructorName = "SYNTHETIC_EXISTING_LINKED_INSTRUCTOR";
    fixture.state.snapshot = structuredClone(fixture.snapshot); fixture.emit();
  });
  await expect(page.locator("[data-oe-program]")).toHaveCount(37);
  await programRow(page).getByRole("button", { name: "수정", exact: true }).click();
  await page.locator('[name="title"]').fill("SYNTHETIC_EDITED_PROGRAM");
  await expect(page.locator('[name="instructorName"]')).not.toBeEditable();
  await expect(page.locator('[name="instructorName"]')).toHaveValue("SYNTHETIC_EXISTING_LINKED_INSTRUCTOR");
  await expect(page.locator('#oe-edit-form [data-go="강사·계약"]')).toBeVisible();
  await expect(page.locator('#oe-edit-form [data-go="강사·계약"]')).toHaveText("담당 강사 배정·변경");
  await page.locator('[name="capacity"]').fill("3");
  await page.locator('[name="room"]').fill("SYNTHETIC_ROOM");
  await page.evaluate(() => { const fixture = (window as unknown as FixtureWindow).educationOperationsFixture; fixture.state.busy = true; fixture.emit(); fixture.state.busy = false; fixture.emit(); });
  await expect(page.locator('[name="room"]')).toHaveValue("SYNTHETIC_ROOM");
  await expect(page.locator('[name="room"]')).toBeFocused();
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(programRow(page)).toContainText("SYNTHETIC_EDITED_PROGRAM");
  await expect(programRow(page)).toContainText("저장 버전 2");
  await show(page, "시간표");
  await expect(programRow(page)).toContainText("SYNTHETIC_ROOM");
  await expect(programRow(page)).toContainText("SYNTHETIC_EXISTING_LINKED_INSTRUCTOR");
  await show(page, "교육생");
  await page.locator("#oe-new").click();
  await page.locator('[name="name"]').fill("SYNTHETIC_LEARNER");
  await page.locator('[name="phone"]').fill("000-0000-0000");
  await page.getByRole("button", { name: "등록 저장", exact: true }).click();
  await expect(page.locator("[data-oe-learner]")).toHaveCount(1);
  await expect(page.locator("[data-oe-learner]")).toContainText("HSL-");
  const learnerId = await page.locator("[data-oe-learner]").getAttribute("data-oe-learner");
  await show(page, "수강배정");
  await page.locator("#oe-new").click();
  await page.locator('[name="learnerId"]').selectOption(learnerId!);
  await page.locator('[name="programId"]').selectOption("77000000-0000-4000-8000-000000000001");
  await page.locator('[name="assignedFrom"]').fill("2026-11-11");
  await page.locator('[name="notes"]').fill("SYNTHETIC_ASSIGNMENT_REASON");
  await page.getByRole("button", { name: "등록 저장", exact: true }).click();
  await expect(page.locator("[data-oe-enrollment]")).toHaveCount(1);
  await expect(page.locator("[data-oe-enrollment]")).toContainText("SYNTHETIC_EDITED_PROGRAM");
  await expect(page.locator(".oe-learner-courses summary")).toContainText("SYNTHETIC_LEARNER");
  await page.locator(".oe-learner-courses summary").click();
  await expect(page.locator("[data-oe-enrollment]")).toBeVisible();
  await show(page, "시간표");
  await expect(programRow(page)).toContainText("1 / 3");
  await page.evaluate(() => { const fixture = (window as unknown as FixtureWindow).educationOperationsFixture; fixture.state.snapshot = structuredClone(fixture.snapshot); fixture.emit(); });
  await expect(programRow(page)).toContainText("1 / 3");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).educationOperationsFixture.calls.filter(call => call.command.type === "save" && call.command.entity === "program")[0].command)).toMatchObject({ expectedRevision: 1, data: { title: "SYNTHETIC_EDITED_PROGRAM", sourceId: "program-1785739657316", capacity: 3, instructorName: "SYNTHETIC_EXISTING_LINKED_INSTRUCTOR" } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("conflicting edits keep typed input until explicit latest-version comparison and retry", async ({ page }) => {
  await setup(page);
  await programRow(page).getByRole("button", { name: "수정", exact: true }).click();
  await page.locator('[name="title"]').fill("SYNTHETIC_LOCAL_DRAFT");
  await page.evaluate(() => { (window as unknown as FixtureWindow).educationOperationsFixture.flags.conflict = true; });
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(page.locator('[name="title"]')).toHaveValue("SYNTHETIC_LOCAL_DRAFT");
  await expect(page.locator(".oe-status")).toContainText("충돌");
  await page.locator("#oe-compare").click();
  await expect(page.locator(".oe-comparison")).toContainText("SYNTHETIC_OTHER_OPERATOR_EDIT");
  await expect(page.locator('[name="title"]')).toHaveValue("SYNTHETIC_LOCAL_DRAFT");
  await page.locator("#oe-rebase").click();
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(programRow(page)).toContainText("SYNTHETIC_LOCAL_DRAFT");
  await expect(programRow(page)).toContainText("저장 버전 3");
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).educationOperationsFixture.calls);
  expect(calls[0].requestId).not.toBe(calls[1].requestId);
  expect(calls[1].command).toMatchObject({ expectedRevision: 2 });
});

test("uncertain saves expose a private-safe retry and access loss clears drafts before late results", async ({ page }) => {
  await setup(page);
  await programRow(page).getByRole("button", { name: "수정", exact: true }).click();
  await page.locator('[name="title"]').fill("SYNTHETIC_UNCERTAIN_TITLE");
  await page.evaluate(() => { (window as unknown as FixtureWindow).educationOperationsFixture.flags.uncertain = true; });
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(page.locator("#oe-edit-form")).toHaveCount(0);
  await expect(page.locator(".operations-education")).not.toContainText("SYNTHETIC_UNCERTAIN_TITLE");
  await page.locator("#oe-retry").click();
  await expect(programRow(page)).toContainText("SYNTHETIC_UNCERTAIN_TITLE");
  const ids = await page.evaluate(() => (window as unknown as FixtureWindow).educationOperationsFixture.calls.map(call => call.requestId));
  expect(ids[0]).toBe(ids[1]);
  await show(page, "교육생"); await page.locator("#oe-new").click();
  await page.locator('[name="name"]').fill("SYNTHETIC_PRIVATE_DRAFT");
  await page.evaluate(() => { (window as unknown as FixtureWindow).educationOperationsFixture.flags.hold = true; });
  await page.getByRole("button", { name: "등록 저장", exact: true }).click();
  await page.evaluate(() => { const fixture = (window as unknown as FixtureWindow).educationOperationsFixture; fixture.state.phase = "denied"; fixture.state.snapshot = null; fixture.state.mutationOutcome = "access"; fixture.emit(); fixture.release?.(); });
  await expect(page.locator(".operations-education")).not.toContainText("SYNTHETIC_PRIVATE_DRAFT");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).educationOperationsFixture.workspace.hasPendingWork)).toBe(false);
  await expect(page.locator("#oe-edit-form")).toHaveCount(0);
});

test("the linked timetable retains the weekday-room form and edits the same program", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).educationOperationsFixture;
    fixture.snapshot.programs[0].data.title = "SYNTHETIC_MATRIX_PROGRAM";
    fixture.snapshot.programs[0].data.instructorName = "SYNTHETIC_LINKED_TEACHER";
    fixture.snapshot.programs[0].data.capacity = null;
    fixture.state.snapshot = structuredClone(fixture.snapshot);
    fixture.emit();
  });
  await show(page, "시간표");
  const matrix = page.locator(".oe-weekly-table");
  await expect(matrix.getByRole("columnheader", { name: "월요일", exact: true })).toHaveCount(1);
  await expect(matrix.getByRole("columnheader", { name: "금요일", exact: true })).toHaveCount(1);
  await expect(matrix.getByRole("rowheader", { name: "점심시간", exact: true })).toHaveCount(1);
  const cards = matrix.locator('[data-oe-timetable-program="77000000-0000-4000-8000-000000000001"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toHaveText("SYNTHETIC_MATRIX_PROGRAM");
  await expect(programRow(page)).toContainText("7명 (기본)");
  expect(await page.locator(".oe-weekly-scroll").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await expect(page.locator(".oe-program-table code")).toHaveCount(0);
  await expect(page.locator(".oe-program-table th[scope=col]").filter({ hasText: /^학기$/ })).toHaveCount(0);
  await cards.first().getByRole("button").click();
  await expect(page.locator('[name="capacity"]')).toHaveValue("7");
  await page.locator('[name="room"]').fill("강의실1");
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(matrix.locator('[data-weekly-day="1"][data-weekly-room="강의실 1"][data-weekly-period="1"]')).toContainText("SYNTHETIC_MATRIX_PROGRAM");
  expect(await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).educationOperationsFixture;
    const saved = fixture.calls[0].command;
    return saved.type === "save" && saved.id === "77000000-0000-4000-8000-000000000001"
      && saved.entity === "program" && saved.data.capacity === 7;
  })).toBe(true);

  await setup(page, "disconnected");
  await show(page, "시간표");
  await expect(page.locator(".oe-program-table")).toContainText("확인 전 / 7명");
  await expect(page.locator(".oe-weekly-table [data-oe-edit]")).toHaveCount(0);
  await expect(page.locator(".oe-program-table")).not.toContainText("원본 대조용");
});

test("weekly subject typography prints as one complete B4 landscape page", async ({ page }) => {
  await setup(page, "disconnected");
  await show(page, "시간표");
  await expect(page.locator(".oe-weekly-table caption")).toHaveText("2026-2학기 전체 시간표");
  await expect(page.getByRole("button", { name: "B4 인쇄", exact: true })).toBeVisible();
  const module = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const loading = module.getDocument({ data: new Uint8Array(bytes), disableFontFace: true });
  try {
    const pdf = await loading.promise;
    expect(pdf.numPages).toBe(1);
    const printed = await pdf.getPage(1);
    expect(Math.abs(printed.view[2] - 364 * 72 / 25.4)).toBeLessThan(1);
    expect(Math.abs(printed.view[3] - 257 * 72 / 25.4)).toBeLessThan(1);
    const content = await printed.getTextContent();
    const text = content.items.map(item => "str" in item ? item.str : "").join("").replace(/\s/g, "");
    expect(text).toContain("2026-2학기전체시간표");
    expect(text.match(/2026-2학기전체시간표/g)).toHaveLength(1);
    expect(text).toContain("월요일");
    expect(text).toContain("금요일");
    expect(text).toContain("5교시");
    expect(text).not.toContain("목록검색");
  } finally {
    await loading.destroy();
  }
});

test("selected classroom timetable prints as one unclipped A4 landscape page", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).educationOperationsFixture;
    fixture.snapshot.programs = fixture.snapshot.programs.slice(0, 3).map((row, index) => ({
      ...row,
      data: {
        ...row.data,
        title: ["첫 수업 전체 표시", "마지막 수업 전체 표시", "다른 강의실 제외"][index],
        room: index === 2 ? "강의실 2" : "강의실 1",
        weekday: index === 1 ? 5 : 1,
        startTime: index === 1 ? "15:10" : "10:00",
        endTime: index === 1 ? "15:50" : "10:40",
        scheduleMode: "weekly",
        active: true,
      },
    }));
    fixture.state.snapshot = structuredClone(fixture.snapshot);
    fixture.emit();
    window.print = () => { document.body.dataset.printInvocations = "1"; };
  });
  await show(page, "시간표");
  await page.locator("#oe-room").selectOption("강의실 1");
  await expect(page.locator(".oe-weekly-table caption")).toHaveText("2026-2학기 강의실 1 시간표");
  await expect(page.locator(".oe-weekly-table [data-weekly-room='강의실 2']")).toHaveCount(0);
  await page.getByRole("button", { name: "A4 인쇄", exact: true }).click();
  await expect(page.locator("body")).toHaveClass(/oe-room-print/);
  await expect(page.locator("body")).toHaveAttribute("data-print-invocations", "1");

  const module = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const loading = module.getDocument({ data: new Uint8Array(bytes), disableFontFace: true });
  try {
    const pdf = await loading.promise;
    let pageCountMessage = "Selected classroom timetable must fit one A4 landscape page";
    if (pdf.numPages !== 1) {
      const pages = [];
      for (let number = 1; number <= pdf.numPages; number++) {
        const printed = await pdf.getPage(number);
        const content = await printed.getTextContent();
        const items = content.items.filter(item => "str" in item).filter(item => item.str.trim());
        pages.push({
          number,
          sizePt: [printed.view[2] - printed.view[0], printed.view[3] - printed.view[1]],
          text: items.map(item => item.str).join(" ").slice(0, 240),
          boundsPt: items.length ? {
            left: Math.min(...items.map(item => item.transform[4])),
            bottom: Math.min(...items.map(item => item.transform[5])),
            right: Math.max(...items.map(item => item.transform[4] + item.width)),
            top: Math.max(...items.map(item => item.transform[5] + item.height)),
          } : null,
        });
      }
      pageCountMessage += `: ${JSON.stringify(pages)}`;
    }
    expect(pdf.numPages, pageCountMessage).toBe(1);
    const printed = await pdf.getPage(1);
    const width = 297 * 72 / 25.4, height = 210 * 72 / 25.4;
    expect(Math.abs(printed.view[2] - width)).toBeLessThan(1);
    expect(Math.abs(printed.view[3] - height)).toBeLessThan(1);
    const content = await printed.getTextContent();
    const items = content.items.filter(item => "str" in item);
    const text = items.map(item => item.str).join("").replace(/\s/g, "");
    expect(text.match(/2026-2학기강의실1시간표/g)).toHaveLength(1);
    expect(text).toContain("첫수업전체표시");
    expect(text).toContain("마지막수업전체표시");
    expect(text).toContain("월요일");
    expect(text).toContain("금요일");
    expect(text).toContain("5교시");
    expect(text).not.toContain("다른강의실제외");
    expect(text).not.toContain("목록검색");
    const margin = 10 * 72 / 25.4;
    for (const item of items.filter(item => item.str.trim())) {
      expect(item.transform[4]).toBeGreaterThanOrEqual(margin - 1);
      expect(item.transform[4] + item.width).toBeLessThanOrEqual(width - margin + 1);
      expect(item.transform[5]).toBeGreaterThanOrEqual(margin - 1);
      expect(item.transform[5] + item.height).toBeLessThanOrEqual(height - margin + 1);
    }
  } finally {
    await loading.destroy();
  }
});
