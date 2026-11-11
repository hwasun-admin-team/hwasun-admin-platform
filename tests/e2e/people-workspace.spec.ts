import { expect, test, type Page } from "@playwright/test";
import type { PeopleWorkspace } from "../../src/people-workspace";
import type { PeopleCommand, PeopleKind, PeopleSnapshot, PeopleState } from "../../src/people-types";
import type { OpsSnapshot, OpsViewState } from "../../src/operations-types";

type Call = { command: PeopleCommand; requestId: string };
type Fixture = {
  workspace: PeopleWorkspace; root: HTMLElement; snapshot: PeopleSnapshot; state: PeopleState;
  opSnapshot: OpsSnapshot; opState: OpsViewState; calls: Call[];
  flags: { baseConflict: boolean; uncertain: boolean; hold: boolean }; release?: () => void;
  show(kind: PeopleKind): void; emit(): void;
};
type FixtureWindow = Window & { peopleFixture: Fixture };
const instructorId = "81000000-0000-4000-8000-000000000001";
const learnerId = "81000000-0000-4000-8000-000000000002";
const programId = "83000000-0000-4000-8000-000000000001";
const boolFieldId = "84000000-0000-4000-8000-000000000001";
const retiredFieldId = "84000000-0000-4000-8000-000000000002";

async function setup(page: Page, mode: "ready" | "disconnected" = "ready") {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ mode, instructorId, learnerId, programId, boolFieldId, retiredFieldId }) => {
    const componentURL = "/src/people-workspace.ts", modelURL = "/src/people-model.ts";
    const { PeopleWorkspace } = await import(/* @vite-ignore */ componentURL);
    const { emptyPeopleData, parsePeopleCommand, validatePeopleValues } = await import(/* @vite-ignore */ modelURL);
    const projectId = "82000000-0000-4000-8000-000000000001", actorId = "85000000-0000-4000-8000-000000000001";
    const snapshot: PeopleSnapshot = {
      contractVersion: "people-directory-1", projectId,
      people: [
        { id: instructorId, kind: "instructor", revision: 1, baseRevision: null, institutionNumber: null, data: { ...emptyPeopleData(), name: "SYNTHETIC_INSTRUCTOR_A", extraValues: { [retiredFieldId]: "SYNTHETIC_ARCHIVED_VALUE" } }, source: { system: "hamkke-baeum-platform", id: "synthetic-teacher-a", revision: 5, maskedPhone: "000-****-0000", importedAt: "2026-11-11T00:00:00Z" }, updatedAt: "2026-11-11T00:00:00Z", updatedBy: actorId },
        { id: learnerId, kind: "learner", revision: 1, baseRevision: 4, institutionNumber: "SYNTHETIC-HSL-001", data: { ...emptyPeopleData(), name: "SYNTHETIC_LEARNER_A" }, source: { system: "hamkke-baeum-platform", id: "synthetic-student-a", revision: 5, maskedPhone: "", importedAt: "2026-11-11T00:00:00Z" }, updatedAt: "2026-11-11T00:00:00Z", updatedBy: actorId },
      ],
      fields: [
        { id: boolFieldId, revision: 1, data: { kind: "instructor", label: "SYNTHETIC_BOOL", type: "boolean", choices: [], active: true } },
        { id: retiredFieldId, revision: 1, data: { kind: "instructor", label: "SYNTHETIC_ARCHIVED", type: "text", choices: [], active: false } },
      ], assignments: [], imports: [],
    };
    const opSnapshot: OpsSnapshot = { contractVersion: "operations-ledger-1", projectId, role: "operator", programs: [{ id: programId, revision: 3, data: { sourceId: "synthetic-program-a", title: "SYNTHETIC_PROGRAM_A", category: "SYNTHETIC", academicYear: 2026, semester: 2, weekday: 1, startTime: "10:00", endTime: "11:00", room: "SYNTHETIC_ROOM", active: true, scheduleMode: "weekly", sessionDates: [], capacity: 8, instructorName: "SYNTHETIC_UNLINKED_MANUAL_NAME", notes: "" }, updatedAt: "2026-11-11T00:00:00Z", updatedBy: actorId }], learners: [], enrollments: [], items: [], purchases: [], movements: [] };
    const state: PeopleState = { phase: mode, snapshot: mode === "ready" ? structuredClone(snapshot) : null, busy: false, message: "Synthetic verified operator", mutationOutcome: "none" };
    const opState: OpsViewState = { phase: "ready", snapshot: structuredClone(opSnapshot), busy: false, message: "Synthetic programme data", mutationOutcome: "none" };
    const listeners = new Set<() => void>(), opListeners = new Set<() => void>(), receipts = new Set<string>(), calls: Call[] = [], flags = { baseConflict: false, uncertain: false, hold: false };
    const emit = () => listeners.forEach(fn => fn());
    const fixture = { state, snapshot, opState, opSnapshot, calls, flags, emit } as Fixture;
    const port = {
      state: () => structuredClone(state), subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
      async refresh() { if (state.phase === "denied") return false; state.phase = "ready"; state.snapshot = structuredClone(snapshot); emit(); return true; },
      async execute(raw: PeopleCommand, requestId = crypto.randomUUID()) {
        const command: PeopleCommand = parsePeopleCommand(raw); calls.push({ command: structuredClone(command), requestId }); state.busy = true; emit();
        if (flags.hold) { flags.hold = false; await new Promise<void>(resolve => { fixture.release = resolve; }); }
        if (state.phase === "denied") { state.busy = false; emit(); return false; }
        const reject = (outcome: "invalid" | "conflict", message: string) => { state.busy = false; state.mutationOutcome = outcome; state.message = message; emit(); return false; };
        if (!receipts.has(requestId)) {
          if (command.type === "savePerson") {
            const old = snapshot.people.find(row => row.id === command.id);
            if (flags.baseConflict && old) { flags.baseConflict = false; old.baseRevision = (old.baseRevision || 0) + 1; old.data.guardianName = "SYNTHETIC_OTHER_OPERATOR_GUARDIAN"; }
            if ((old?.revision || 0) !== command.expectedRevision || (old?.baseRevision ?? (command.kind === "learner" ? 0 : null)) !== command.expectedBaseRevision) return reject("conflict", "기관 명부 버전 충돌 · 입력 유지");
            validatePeopleValues(command.data, snapshot.fields, command.kind);
            const record = { id: command.id, kind: command.kind, revision: command.expectedRevision + 1, baseRevision: command.kind === "learner" ? command.expectedBaseRevision! + 1 : null, institutionNumber: command.kind === "learner" ? old?.institutionNumber || "SYNTHETIC-NEW-INSTITUTION-NUMBER" : null, data: structuredClone(command.data), source: old?.source || null, updatedAt: "2026-11-11T00:01:00Z", updatedBy: actorId };
            snapshot.people = [record, ...snapshot.people.filter(row => row.id !== record.id)];
          }
          if (command.type === "saveField") {
            const old = snapshot.fields.find(row => row.id === command.id);
            if ((old?.revision || 0) !== command.expectedRevision) return reject("conflict", "항목 버전 충돌");
            const record = { id: command.id, revision: command.expectedRevision + 1, data: structuredClone(command.data) };
            const fields = [record, ...snapshot.fields.filter(row => row.id !== record.id)];
            try { snapshot.people.forEach(p => validatePeopleValues(p.data, fields, p.kind)); } catch { return reject("invalid", "저장된 값과 새 입력 형식이 맞지 않습니다. 기존 값을 유지했습니다."); }
            snapshot.fields = fields;
          }
          if (command.type === "assignInstructor") {
            const program = opSnapshot.programs.find(row => row.id === command.programId)!, old = snapshot.assignments.find(row => row.programId === command.programId);
            if (program.revision !== command.expectedProgramRevision || (old?.revision || 0) !== command.expectedRevision) return reject("conflict", "프로그램 연결 버전 충돌");
            const link = { programId: command.programId, instructorId: command.instructorId, revision: command.expectedRevision + 1, notes: command.notes };
            snapshot.assignments = [link, ...snapshot.assignments.filter(row => row.programId !== command.programId)];
            program.revision++; program.data.instructorName = snapshot.people.find(row => row.id === command.instructorId)?.data.name || "";
            opState.snapshot = structuredClone(opSnapshot); opListeners.forEach(fn => fn());
          }
          if (command.type === "importPeople") snapshot.imports.unshift({ requestId, sourceRevision: command.payload.sourceRevision, importedAt: "2026-11-11T00:01:00Z", instructors: command.payload.people.filter(p => p.kind === "instructor").length, learners: command.payload.people.filter(p => p.kind === "learner").length, skipped: 0, assignments: 0, enrollments: 0, unresolved: 0 });
          receipts.add(requestId);
        }
        if (flags.uncertain) { flags.uncertain = false; state.busy = false; state.phase = "unavailable"; state.snapshot = null; state.mutationOutcome = "uncertain"; state.pendingRequestId = requestId; state.message = "저장 결과 확인 필요"; emit(); return false; }
        state.busy = false; state.phase = "ready"; state.snapshot = structuredClone(snapshot); state.mutationOutcome = "saved"; state.message = "저장 확인"; delete state.pendingRequestId; emit(); return true;
      },
    };
    const operations = { state: () => structuredClone(opState), subscribe: (fn: () => void) => { opListeners.add(fn); return () => opListeners.delete(fn); }, execute: async () => false, async refresh() { opState.snapshot = structuredClone(opSnapshot); opListeners.forEach(fn => fn()); return true; } };
    const root = document.createElement("section"); document.body.replaceChildren(root);
    const workspace = new PeopleWorkspace(port, operations);
    Object.assign(fixture, { workspace, root, show(kind: PeopleKind) { root.innerHTML = workspace.view(kind); workspace.mount(root, kind); } });
    (window as unknown as FixtureWindow).peopleFixture = fixture; fixture.show("instructor");
  }, { mode, instructorId, learnerId, programId, boolFieldId, retiredFieldId });
}
async function show(page: Page, kind: PeopleKind) { await page.evaluate(kind => { const f = (window as unknown as FixtureWindow).peopleFixture; f.workspace.leave(); f.show(kind); }, kind); }
const personRow = (page: Page, id = instructorId) => page.locator(`[data-pw-person="${id}"]`);
const edit = (page: Page, id = instructorId) => personRow(page, id).getByRole("button", { name: "상세·수정", exact: true }).click();
const mode = (page: Page, target: string) => page.locator(`[data-pw-mode="${target}"]`).click();

test("private directory requires verified access and uses source masks only as provenance", async ({ page }, testInfo) => {
  await setup(page, "disconnected");
  await expect(page.locator("[data-pw-person]")).toHaveCount(0);
  await expect(page.locator("#pw-new")).toHaveCount(0);
  await expect(page.locator(".pw-empty")).toContainText("로그인");
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.state.phase = "ready"; f.state.snapshot = structuredClone(f.snapshot); f.emit(); });
  await expect(personRow(page)).toContainText("000-****-0000");
  await edit(page);
  await expect(page.locator("#pw-person-phone")).toHaveValue("");
  await expect(page.locator(`#pw-extra-${boolFieldId}`)).toHaveValue("");
  await page.locator("#pw-person-specialty").fill("SYNTHETIC_SPECIALTY");
  await page.locator(`#pw-extra-${boolFieldId}`).selectOption("false");
  await page.locator("#pw-person-phone").fill("000-0000-0000");
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.state.busy = true; f.emit(); f.state.busy = false; f.emit(); });
  await expect(page.locator("#pw-person-phone")).toBeFocused();
  await expect(page.locator("#pw-person-phone")).toHaveValue("000-0000-0000");
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  const saved = await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.snapshot.people.find(p => p.kind === "instructor")!);
  expect(saved.data).toMatchObject({ specialty: "SYNTHETIC_SPECIALTY", phone: "000-0000-0000", extraValues: { [boolFieldId]: false, [retiredFieldId]: "SYNTHETIC_ARCHIVED_VALUE" } });
  expect(saved.source?.maskedPhone).toBe("000-****-0000");
  await page.locator("#pw-search").fill("SYNTHETIC_INSTRUCTOR");
  await expect(page.locator("#pw-search")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({ path: `/tmp/people-workspace-${testInfo.project.name}.png`, fullPage: true });
});

test("custom typed fields can be added, renamed and archived while existing values survive incompatible edits", async ({ page }) => {
  await setup(page); await mode(page, "fields");
  await page.locator("#pw-field-new").click();
  await page.locator("#pw-field-label").fill("SYNTHETIC_CHOICE");
  await page.locator("#pw-field-type").selectOption("choice");
  await page.locator("#pw-field-choices").fill("SYNTHETIC_A\nSYNTHETIC_B");
  await page.getByRole("button", { name: "항목 저장", exact: true }).click();
  const fieldId = await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.snapshot.fields.find(f => f.data.label === "SYNTHETIC_CHOICE")!.id);
  await mode(page, "directory"); await edit(page);
  await page.locator(`#pw-extra-${fieldId}`).selectOption("SYNTHETIC_B");
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await mode(page, "fields");
  await page.locator(`[data-pw-field-edit="${fieldId}"]`).click();
  await page.locator("#pw-field-label").fill("SYNTHETIC_RENAMED_CHOICE");
  await page.getByRole("button", { name: "항목 저장", exact: true }).click();
  await mode(page, "directory"); await edit(page);
  await expect(page.locator(`#pw-extra-${fieldId}`)).toHaveValue("SYNTHETIC_B");
  await mode(page, "fields"); await page.locator(`[data-pw-field-edit="${fieldId}"]`).click();
  await page.locator("#pw-field-type").selectOption("number");
  await page.getByRole("button", { name: "항목 저장", exact: true }).click();
  await expect(page.locator("#pw-notice")).toContainText("기존 값");
  await expect(page.locator("#pw-field-label")).toHaveValue("SYNTHETIC_RENAMED_CHOICE");
  expect(await page.evaluate(id => (window as unknown as FixtureWindow).peopleFixture.snapshot.people.find(p => p.kind === "instructor")!.data.extraValues[id], fieldId)).toBe("SYNTHETIC_B");
  await page.locator("#pw-field-close").click(); await page.locator(`[data-pw-field-edit="${fieldId}"]`).click();
  await page.locator("#pw-field-active").uncheck();
  await page.getByRole("button", { name: "항목 저장", exact: true }).click();
  await mode(page, "directory");
  await expect(page.locator(`#pw-extra-${fieldId}`)).toHaveCount(0);
  await expect(page.locator(".pw-editor")).toContainText("SYNTHETIC_B");
  await page.locator("#pw-person-notes").fill("SYNTHETIC_NOTES_AFTER_ARCHIVE");
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  expect(await page.evaluate(id => (window as unknown as FixtureWindow).peopleFixture.snapshot.people.find(p => p.kind === "instructor")!.data.extraValues[id], fieldId)).toBe("SYNTHETIC_B");
});

test("learner edits preserve both revisions, immutable institution numbers and recoverable drafts", async ({ page }) => {
  await setup(page); await show(page, "learner"); await edit(page, learnerId);
  await expect(page.locator(".pw-editor")).toContainText("SYNTHETIC-HSL-001");
  await expect(page.locator('[name="institutionNumber"]')).toHaveCount(0);
  await page.locator("#pw-person-guardianName").fill("SYNTHETIC_LOCAL_GUARDIAN");
  await page.evaluate(() => { (window as unknown as FixtureWindow).peopleFixture.flags.baseConflict = true; });
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(page.locator("#pw-notice")).toContainText("충돌");
  await expect(page.locator("#pw-person-guardianName")).toHaveValue("SYNTHETIC_LOCAL_GUARDIAN");
  await page.locator("#pw-person-compare").click();
  await expect(page.locator(".pw-comparison")).toContainText("명부 버전 5");
  await expect(page.locator(".pw-comparison")).toContainText("SYNTHETIC_OTHER_OPERATOR_GUARDIAN");
  await page.locator("#pw-person-rebase").click();
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls);
  expect(calls[0].command).toMatchObject({ expectedRevision: 1, expectedBaseRevision: 4 });
  expect(calls[1].command).toMatchObject({ expectedRevision: 1, expectedBaseRevision: 5 });
  expect(calls[0].requestId).not.toBe(calls[1].requestId);
  await page.locator("#pw-new").click(); await page.locator("#pw-person-name").fill("SYNTHETIC_NEW_DRAFT");
  await page.locator("#pw-person-close").click();
  await page.getByRole("button", { name: "SYNTHETIC_NEW_DRAFT 편집 계속" }).click();
  await expect(page.locator("#pw-person-name")).toHaveValue("SYNTHETIC_NEW_DRAFT");
  await show(page, "instructor"); await show(page, "learner");
  await expect(page.locator("#pw-person-name")).toHaveValue("SYNTHETIC_NEW_DRAFT");
});

test("explicit instructor assignment uses actual programme and link revisions", async ({ page }) => {
  await setup(page); await edit(page);
  await page.locator("#pw-assignment-program").selectOption(programId);
  await expect(page.locator("#pw-assignment-program")).toContainText("수기로 입력된 강사명 있음");
  await page.getByRole("button", { name: "프로그램 강사 연결 저장", exact: true }).click();
  await expect(page.locator(".pw-assignment")).toContainText("SYNTHETIC_PROGRAM_A · 연결 버전 1");
  const f = await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; return { command: f.calls[0].command, programme: f.opSnapshot.programs[0] }; });
  expect(f.command).toMatchObject({ type: "assignInstructor", programId, instructorId, expectedRevision: 0, expectedProgramRevision: 3 });
  expect(f.programme.data.instructorName).toBe("SYNTHETIC_INSTRUCTOR_A");
  expect(f.programme.revision).toBe(4);
});

test("uncertain acknowledgements retry exact intent and revocation wipes private late work", async ({ page }) => {
  await setup(page); await edit(page); await page.locator("#pw-person-qualifications").fill("SYNTHETIC_UNCERTAIN_PRIVATE_VALUE");
  await page.evaluate(() => { (window as unknown as FixtureWindow).peopleFixture.flags.uncertain = true; });
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(page.locator("#pw-person-form")).toHaveCount(0);
  await expect(page.locator(".people-workspace")).not.toContainText("SYNTHETIC_UNCERTAIN_PRIVATE_VALUE");
  await page.locator("#pw-retry").click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls);
  expect(calls[0]).toEqual(calls[1]);
  await edit(page); await expect(page.locator("#pw-person-qualifications")).toHaveValue("SYNTHETIC_UNCERTAIN_PRIVATE_VALUE");
  await page.locator("#pw-person-notes").fill("SYNTHETIC_PRIVATE_LATE_DRAFT");
  await page.evaluate(() => { (window as unknown as FixtureWindow).peopleFixture.flags.hold = true; });
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.state.phase = "denied"; f.state.snapshot = null; f.state.mutationOutcome = "access"; f.emit(); f.release?.(); });
  await expect(page.locator(".people-workspace")).not.toContainText("SYNTHETIC_PRIVATE_LATE_DRAFT");
  await expect(page.locator("#pw-person-form")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.workspace.hasPendingWork)).toBe(false);
});

test("projected import is previewed and requires one explicit confirmation before writing", async ({ page }) => {
  await setup(page); await mode(page, "import");
  await page.locator("#pw-import-file").setInputFiles({ name: "foreign-state.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ users: [{ username: "SYNTHETIC_LOGIN", password: "SYNTHETIC_SECRET" }] })) });
  await expect(page.locator(".pw-import-preview")).toHaveCount(0);
  const data = await page.evaluate(async () => { const modelURL = "/src/people-model.ts"; const { emptyPeopleData } = await import(/* @vite-ignore */ modelURL); return { system: "hamkke-baeum-platform", sourceRevision: 6, extractedAt: "2026-11-11T00:00:00Z", people: [{ sourceId: "synthetic-source-new", kind: "learner", data: { ...emptyPeopleData(), name: "SYNTHETIC_IMPORT_LEARNER" }, maskedPhone: "" }], assignments: [], enrollments: [] }; });
  await page.locator("#pw-import-file").setInputFiles({ name: "projected-people.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator(".pw-import-preview")).toContainText("SYNTHETIC_IMPORT_LEARNER");
  await expect(page.locator("#pw-import-save")).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls.length)).toBe(0);
  await page.locator("#pw-import-confirm").check();
  await page.locator("#pw-import-file").setInputFiles({ name: "invalid-replacement.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator(".pw-import-preview")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls.length)).toBe(0);
  await page.locator("#pw-import-file").setInputFiles({ name: "projected-people.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator("#pw-import-save")).toBeDisabled();
  await page.locator("#pw-import-confirm").check(); await page.locator("#pw-import-save").click();
  await expect(page.locator(".pw-import-preview")).toHaveCount(0);
  await expect(page.locator(".pw-card")).toContainText("revision 6");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls[0].command.type)).toBe("importPeople");
});
