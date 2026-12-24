import { expect, test, type Page } from "@playwright/test";
import type { PeopleWorkspace } from "../../src/people-workspace";
import type { PeopleCommand, PeopleKind, PeopleSnapshot, PeopleState } from "../../src/people-types";
import type { OpsSnapshot, OpsViewState } from "../../src/operations-types";
import type { AccessPermissions, LifecycleCommand, LifecyclePort, LifecycleSnapshot } from "../../src/account-access-types";

type Call = { command: PeopleCommand; requestId: string };
type Fixture = {
  workspace: PeopleWorkspace; root: HTMLElement; snapshot: PeopleSnapshot; state: PeopleState;
  opSnapshot: OpsSnapshot; opState: OpsViewState; calls: Call[];
  flags: { baseConflict: boolean; uncertain: boolean; hold: boolean }; release?: () => void;
  show(kind: PeopleKind): void; emit(): void;
  lifecycleState: ReturnType<LifecyclePort["state"]>; lifecycleSnapshot: LifecycleSnapshot;
  lifecycleCalls: { command: LifecycleCommand; requestId: string }[];
  lifecycleFlags: { conflict: boolean; uncertain: boolean; hold: boolean }; lifecycleEmit(): void; releaseLifecycle?: () => void;
  permissions: AccessPermissions | null;
};
type FixtureWindow = Window & { peopleFixture: Fixture };
const instructorId = "81000000-0000-4000-8000-000000000001";
const learnerId = "81000000-0000-4000-8000-000000000002";
const programId = "83000000-0000-4000-8000-000000000001";
const boolFieldId = "84000000-0000-4000-8000-000000000001";
const retiredFieldId = "84000000-0000-4000-8000-000000000002";

async function setup(page: Page, mode: "ready" | "disconnected" = "ready", configuration: { lifecycle?: boolean; rights?: "full" | "readOnly" | "assignOnly" | "none" } = {}) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ mode, configuration, instructorId, learnerId, programId, boolFieldId, retiredFieldId }) => {
    const componentURL = "/src/people-workspace.ts", modelURL = "/src/people-model.ts";
    const { PeopleWorkspace } = await import(/* @vite-ignore */ componentURL);
    const { emptyPeopleData, parsePeopleCommand, validatePeopleValues } = await import(/* @vite-ignore */ modelURL);
    const projectId = "82000000-0000-4000-8000-000000000001", actorId = "85000000-0000-4000-8000-000000000001";
    const snapshot: PeopleSnapshot = {
      contractVersion: "people-directory-1", projectId,
      people: [
        { id: instructorId, kind: "instructor", revision: 1, baseRevision: null, institutionNumber: null, data: { ...emptyPeopleData(), name: "SYNTHETIC_INSTRUCTOR_A", gender: "male", extraValues: { [retiredFieldId]: "SYNTHETIC_ARCHIVED_VALUE" } }, source: { system: "hamkke-baeum-platform", id: "synthetic-teacher-a", revision: 5, maskedPhone: "000-****-0000", importedAt: "2026-11-11T00:00:00Z" }, updatedAt: "2026-11-11T00:00:00Z", updatedBy: actorId },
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
    const permissions: AccessPermissions = Object.fromEntries(["programs", "learners", "enrollments", "instructors", "inventory", "documents"].map(category => [category, { read: true, write: configuration.rights !== "readOnly" && configuration.rights !== "assignOnly", delete: configuration.rights !== "readOnly" && configuration.rights !== "assignOnly" }])) as AccessPermissions;
    if (configuration.rights === "assignOnly") permissions.programs.write = true;
    const lifecycleSnapshot: LifecycleSnapshot = { contractVersion: "people-lifecycle-1", projectId, records: [] };
    const lifecycleState: ReturnType<LifecyclePort["state"]> = { phase: "ready", snapshot: structuredClone(lifecycleSnapshot), busy: false, message: "Synthetic lifecycle verified", mutationOutcome: "none" };
    const lifecycleListeners = new Set<() => void>(), lifecycleReceipts = new Set<string>(), lifecycleCalls: { command: LifecycleCommand; requestId: string }[] = [], lifecycleFlags = { conflict: false, uncertain: false, hold: false };
    const lifecycleEmit = () => lifecycleListeners.forEach(fn => fn());
    const fixture = { state, snapshot, opState, opSnapshot, calls, flags, emit, permissions: configuration.rights === "none" ? null : permissions, lifecycleSnapshot, lifecycleState, lifecycleCalls, lifecycleFlags, lifecycleEmit } as Fixture;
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
    const lifecycle: LifecyclePort = {
      state: () => structuredClone(lifecycleState), subscribe: fn => { lifecycleListeners.add(fn); return () => lifecycleListeners.delete(fn); },
      async refresh() { if (lifecycleState.phase === "denied") return false; lifecycleState.phase = "ready"; lifecycleState.snapshot = structuredClone(lifecycleSnapshot); lifecycleEmit(); return true; },
      async execute(command, requestId = crypto.randomUUID()) {
        lifecycleCalls.push({ command: structuredClone(command), requestId }); lifecycleState.busy = true; lifecycleEmit();
        if (lifecycleFlags.hold) { lifecycleFlags.hold = false; await new Promise<void>(resolve => { fixture.releaseLifecycle = resolve; }); }
        if (lifecycleState.phase === "denied") { lifecycleState.busy = false; lifecycleEmit(); return false; }
        const person = snapshot.people.find(p => p.id === command.id)!;
        if (!lifecycleReceipts.has(requestId)) {
          if (lifecycleFlags.conflict) { lifecycleFlags.conflict = false; person.revision++; if (person.baseRevision !== null) person.baseRevision++; }
          const old = lifecycleSnapshot.records.find(row => row.id === command.id);
          if ((old?.revision || 0) !== command.expectedRevision || person.revision !== command.expectedPersonRevision || person.baseRevision !== command.expectedBaseRevision) {
            lifecycleState.busy = false; lifecycleState.mutationOutcome = "conflict"; lifecycleState.message = "합성 삭제 버전 충돌 · 사유 유지"; lifecycleEmit(); return false;
          }
          const deleted = command.type === "delete", previousStatus = deleted ? person.data.status : old!.previousStatus;
          const record = { id: person.id, kind: person.kind, revision: (old?.revision || 0) + 1, deleted, previousStatus, reason: command.reason, changedBy: actorId, changedAt: "2026-11-12T00:01:00Z" };
          lifecycleSnapshot.records = [record, ...lifecycleSnapshot.records.filter(r => r.id !== person.id)];
          person.data.status = deleted ? "inactive" : previousStatus; person.revision++; if (person.baseRevision !== null) person.baseRevision++;
          if (deleted && person.kind === "learner") for (const enrollment of opSnapshot.enrollments) if (enrollment.data.learnerId === person.id && ["active", "waitlisted"].includes(enrollment.data.status)) { enrollment.data.status = "withdrawn"; enrollment.revision++; }
          lifecycleReceipts.add(requestId);
        }
        if (lifecycleFlags.uncertain) { lifecycleFlags.uncertain = false; lifecycleState.phase = "unavailable"; lifecycleState.snapshot = null; lifecycleState.busy = false; lifecycleState.mutationOutcome = "uncertain"; lifecycleState.pendingRequestId = requestId; lifecycleState.message = "합성 삭제 결과 확인 필요"; lifecycleEmit(); return false; }
        state.snapshot = structuredClone(snapshot); opState.snapshot = structuredClone(opSnapshot); emit(); opListeners.forEach(fn => fn());
        lifecycleState.phase = "ready"; lifecycleState.snapshot = structuredClone(lifecycleSnapshot); lifecycleState.busy = false; lifecycleState.mutationOutcome = "saved"; lifecycleState.message = "명부 처리 저장 확인"; delete lifecycleState.pendingRequestId; lifecycleEmit(); return true;
      },
    };
    const workspace = new PeopleWorkspace(port, operations, configuration.lifecycle || configuration.rights ? { ...(configuration.lifecycle ? { lifecycle } : {}), ...(configuration.rights ? { permissions: () => fixture.permissions } : {}) } : undefined);
    Object.assign(fixture, { workspace, root, show(kind: PeopleKind) { root.innerHTML = workspace.view(kind); workspace.mount(root, kind); } });
    (window as unknown as FixtureWindow).peopleFixture = fixture; fixture.show("instructor");
  }, { mode, configuration, instructorId, learnerId, programId, boolFieldId, retiredFieldId });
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
  await page.locator("#pw-person-specialty").selectOption("문화예술");
  await page.locator(`#pw-extra-${boolFieldId}`).selectOption("false");
  await page.locator("#pw-person-phone").fill("000-0000-0000");
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.state.busy = true; f.emit(); f.state.busy = false; f.emit(); });
  await expect(page.locator("#pw-person-phone")).toBeFocused();
  await expect(page.locator("#pw-person-phone")).toHaveValue("000-0000-0000");
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  const saved = await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.snapshot.people.find(p => p.kind === "instructor")!);
  expect(saved.data).toMatchObject({ specialty: "문화예술", phone: "000-0000-0000", extraValues: { [boolFieldId]: false, [retiredFieldId]: "SYNTHETIC_ARCHIVED_VALUE" } });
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
  await expect(page.locator("#pw-import-file")).toBeEnabled();
  await page.locator("#pw-import-file").setInputFiles({ name: "foreign-state.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ users: [{ username: "SYNTHETIC_LOGIN", password: "SYNTHETIC_SECRET" }] })) });
  await expect(page.locator(".pw-import-preview")).toHaveCount(0);
  const data = await page.evaluate(async () => { const modelURL = "/src/people-model.ts"; const { emptyPeopleData } = await import(/* @vite-ignore */ modelURL); return { system: "hamkke-baeum-platform", sourceRevision: 6, extractedAt: "2026-11-11T00:00:00Z", people: [{ sourceId: "synthetic-source-new", kind: "learner", data: { ...emptyPeopleData(), name: "SYNTHETIC_IMPORT_LEARNER" }, maskedPhone: "" }], assignments: [], enrollments: [] }; });
  await expect(page.locator("#pw-import-file")).toBeEnabled();
  await page.locator("#pw-import-file").setInputFiles({ name: "projected-people.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator(".pw-import-preview")).toContainText("SYNTHETIC_IMPORT_LEARNER");
  await expect(page.locator("#pw-import-save")).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls.length)).toBe(0);
  await page.locator("#pw-import-confirm").check();
  await expect(page.locator("#pw-import-file")).toBeEnabled();
  await page.locator("#pw-import-file").setInputFiles({ name: "invalid-replacement.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator(".pw-import-preview")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls.length)).toBe(0);
  await expect(page.locator("#pw-import-file")).toBeEnabled();
  await page.locator("#pw-import-file").setInputFiles({ name: "projected-people.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator("#pw-import-save")).toBeDisabled();
  await page.locator("#pw-import-confirm").check(); await page.locator("#pw-import-save").click();
  await expect(page.locator(".pw-import-preview")).toHaveCount(0);
  await expect(page.locator(".pw-card")).toContainText("revision 6");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls[0].command.type)).toBe("importPeople");
});

test("learner deletion requires impact confirmation and restores the prior inactive status without reenrollment", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "full" }); await show(page, "learner");
  await page.evaluate(({ learnerId, programId }) => {
    const f = (window as unknown as FixtureWindow).peopleFixture;
    f.snapshot.people.find(p => p.id === learnerId)!.data.status = "inactive";
    f.opSnapshot.enrollments.push({ id: "86000000-0000-4000-8000-000000000001", revision: 2, data: { programId, learnerId, assignedFrom: "", assignedTo: "", status: "active", notes: "SYNTHETIC_HISTORY" }, updatedAt: "2026-11-12T00:00:00Z", updatedBy: "85000000-0000-4000-8000-000000000001" });
    f.state.snapshot = structuredClone(f.snapshot); f.emit();
  }, { learnerId, programId });
  await page.locator("#pw-status").selectOption("all");
  await expect(personRow(page, learnerId)).toContainText("휴원");
  await page.locator(`[data-pw-delete="${learnerId}"]`).click();
  await expect(page.locator(".pw-lifecycle")).toContainText("진행 중인 수강배정은 종료");
  await expect(page.locator("#pw-lifecycle-save")).toBeDisabled();
  await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_ADMINISTRATIVE_CLOSE");
  await expect(page.locator("#pw-lifecycle-save")).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.lifecycleCalls)).toHaveLength(0);
  await page.locator("#pw-lifecycle-cancel").click();
  await expect(personRow(page, learnerId)).toBeVisible();
  await page.locator(`[data-pw-delete="${learnerId}"]`).click();
  await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_ADMINISTRATIVE_CLOSE");
  await page.locator("#pw-lifecycle-confirm").check(); await page.locator("#pw-lifecycle-save").click();
  await expect(personRow(page, learnerId)).toHaveCount(0);
  const saved = await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; return { person: f.snapshot.people.find(p => p.kind === "learner"), enrollment: f.opSnapshot.enrollments[0], command: f.lifecycleCalls[0].command }; });
  expect(saved.command).toMatchObject({ type: "delete", expectedRevision: 0, expectedPersonRevision: 1, expectedBaseRevision: 4 });
  expect(saved.person?.institutionNumber).toBe("SYNTHETIC-HSL-001"); expect(saved.enrollment.data.status).toBe("withdrawn");
  await mode(page, "trash"); await expect(personRow(page, learnerId)).toContainText("SYNTHETIC_ADMINISTRATIVE_CLOSE");
  await page.locator(`[data-pw-restore="${learnerId}"]`).click();
  await expect(page.locator(".pw-lifecycle")).toContainText("이전 수강배정과 계정 연결은 자동으로 복원하지 않습니다");
  await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_RESTORE_FOR_REVIEW");
  await page.locator("#pw-lifecycle-confirm").check(); await page.locator("#pw-lifecycle-save").click();
  await expect(personRow(page, learnerId)).toHaveCount(0); await mode(page, "directory");
  await expect(personRow(page, learnerId)).toContainText("휴원");
  const restored = await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; return { status: f.snapshot.people.find(p => p.kind === "learner")!.data.status, enrolled: f.opSnapshot.enrollments[0].data.status, lifecycle: f.lifecycleSnapshot.records[0] }; });
  expect(restored.status).toBe("inactive"); expect(restored.enrolled).toBe("withdrawn"); expect(restored.lifecycle).toMatchObject({ revision: 2, deleted: false, previousStatus: "inactive" });
});

test("deleted instructors leave normal search and programme assignment choices while their deletion remains recoverable", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "full" });
  await page.locator(`[data-pw-delete="${instructorId}"]`).click();
  await expect(page.locator(".pw-lifecycle")).toContainText("연결 계정의 프로그램 접근을 중지");
  await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_TEACHER_CLOSE"); await page.locator("#pw-lifecycle-confirm").check(); await page.locator("#pw-lifecycle-save").click();
  await expect(personRow(page)).toHaveCount(0);
  await page.locator("#pw-search").fill("SYNTHETIC_INSTRUCTOR_A"); await expect(page.locator("[data-pw-person]")).toHaveCount(0);
  await page.locator("#pw-search").fill(""); await page.locator("#pw-new").click();
  await page.locator("#pw-person-name").fill("SYNTHETIC_NEW_INSTRUCTOR"); await page.locator("#pw-person-gender").selectOption("남"); await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  const secondId = await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.snapshot.people.find(p => p.data.name === "SYNTHETIC_NEW_INSTRUCTOR")!.id);
  await edit(page, secondId);
  await expect(page.locator("#pw-assignment-instructor")).not.toContainText("SYNTHETIC_INSTRUCTOR_A");
  await mode(page, "trash"); await expect(personRow(page)).toContainText("SYNTHETIC_TEACHER_CLOSE");
  await page.locator(`[data-pw-restore="${instructorId}"]`).click();
  await expect(page.locator(".pw-lifecycle")).toContainText("계정 연결은 자동으로 복원하지 않습니다");
});

test("read-only permissions keep details visible and block every edit and deletion surface", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "readOnly" });
  await page.evaluate(() => {
    const fixture = (window as unknown as FixtureWindow).peopleFixture;
    fixture.state.snapshot!.people.find(person => person.kind === "instructor")!.data.birthDate = "1987-05-06";
    fixture.emit();
  });
  await page.locator(`[data-pw-related="${instructorId}"]`).click();
  await expect(page.locator(".pw-related")).not.toContainText(/생년월일|만\s*\d+세|1987-05-06/);
  await expect(page.locator("#pw-new")).toBeDisabled();
  await expect(page.locator('[data-pw-mode="fields"]')).toBeDisabled(); await expect(page.locator('[data-pw-mode="import"]')).toBeDisabled();
  await expect(page.locator(`[data-pw-delete="${instructorId}"]`)).toBeDisabled();
  await personRow(page).getByRole("button", { name: "상세보기", exact: true }).click();
  await expect(page.locator("#pw-person-name")).toBeDisabled(); await expect(page.getByRole("button", { name: "수정 저장", exact: true })).toBeDisabled();
  await expect(page.locator("#pw-person-birthDate")).toHaveCount(0);
  await expect(page.locator(".pw-editor")).not.toContainText(/생년월일|1987-05-06/);
  await expect(page.locator("#pw-assignment-program")).toBeDisabled();
  await page.locator("#pw-person-form").evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls)).toHaveLength(0);
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.permissions = null; f.workspace.refreshPermissions(); });
  await expect(page.locator("[data-pw-person]")).toHaveCount(0); await expect(page.locator("#pw-person-form")).toHaveCount(0);
  await expect(page.locator(".pw-empty")).toContainText("열람 권한");
});

test("programme assignment can be edited with programme-write and instructor-read without profile-write", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "assignOnly" });
  await personRow(page).getByRole("button", { name: "상세보기", exact: true }).click();
  await expect(page.locator("#pw-person-name")).toBeDisabled();
  await expect(page.locator("#pw-assignment-program")).toBeEnabled();
  await page.locator("#pw-assignment-program").selectOption(programId);
  await page.getByRole("button", { name: "프로그램 강사 연결 저장", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls[0].command)).toMatchObject({ type: "assignInstructor", instructorId, programId });
});

test("learner delete permission works independently from profile-write and other business categories", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "readOnly" }); await show(page, "learner");
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).peopleFixture;
    for (const grant of Object.values(f.permissions!)) { grant.read = false; grant.write = false; grant.delete = false; }
    f.permissions!.learners.read = true; f.permissions!.learners.delete = true; f.workspace.refreshPermissions();
  });
  await expect(page.locator("#pw-new")).toBeDisabled(); await expect(page.locator(`[data-pw-delete="${learnerId}"]`)).toBeEnabled();
  await personRow(page, learnerId).getByRole("button", { name: "상세보기", exact: true }).click(); await expect(page.locator("#pw-person-name")).toBeDisabled();
  await page.locator(`[data-pw-delete="${learnerId}"]`).click(); await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_DELETE_ONLY_PERMISSION");
  await page.locator("#pw-lifecycle-confirm").check(); await page.locator("#pw-lifecycle-save").click();
  await expect(personRow(page, learnerId)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls)).toHaveLength(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.lifecycleCalls)).toHaveLength(1);
});

test("unverified or mismatched lifecycle metadata never appears as an empty verified directory", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "full" });
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.lifecycleState.phase = "unavailable"; f.lifecycleState.snapshot = null; f.lifecycleEmit(); });
  await expect(page.locator("[data-pw-person]")).toHaveCount(0); await expect(page.locator(".pw-empty")).toContainText("삭제 상태");
  await expect(page.locator("#pw-new")).toBeDisabled();
  await page.locator("#pw-lifecycle-refresh").click(); await expect(personRow(page)).toBeVisible();
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.lifecycleState.snapshot!.projectId = "82000000-0000-4000-8000-000000000099"; f.lifecycleEmit(); });
  await expect(page.locator("[data-pw-person]")).toHaveCount(0);
});

test("lifecycle conflicts retain the reason and require fresh revisions plus a new confirmation", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "full" }); await show(page, "learner");
  await page.locator(`[data-pw-delete="${learnerId}"]`).click();
  await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_CONFLICT_REASON"); await page.locator("#pw-lifecycle-confirm").check();
  await page.evaluate(() => { (window as unknown as FixtureWindow).peopleFixture.lifecycleFlags.conflict = true; });
  await page.locator("#pw-lifecycle-save").click(); await expect(page.locator("#pw-notice")).toContainText("충돌");
  await expect(page.locator("#pw-lifecycle-reason")).toHaveValue("SYNTHETIC_CONFLICT_REASON");
  await page.locator("#pw-lifecycle-compare").click(); await page.locator("#pw-lifecycle-rebase").click();
  await expect(page.locator("#pw-lifecycle-confirm")).not.toBeChecked(); await expect(page.locator("#pw-lifecycle-save")).toBeDisabled();
  await page.locator("#pw-lifecycle-confirm").check(); await page.locator("#pw-lifecycle-save").click();
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.lifecycleCalls);
  expect(calls[0].command).toMatchObject({ expectedPersonRevision: 1, expectedBaseRevision: 4 });
  expect(calls[1].command).toMatchObject({ expectedPersonRevision: 2, expectedBaseRevision: 5 });
  expect(calls[0].requestId).not.toBe(calls[1].requestId);
});

test("unknown lifecycle acknowledgements retry exact intent and revocation clears late private work", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "full" });
  await page.locator(`[data-pw-delete="${instructorId}"]`).click(); await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_UNKNOWN_PRIVATE_REASON"); await page.locator("#pw-lifecycle-confirm").check();
  await page.evaluate(() => { (window as unknown as FixtureWindow).peopleFixture.lifecycleFlags.uncertain = true; });
  await page.locator("#pw-lifecycle-save").click();
  await expect(page.locator("#pw-lifecycle-form")).toHaveCount(0); await expect(page.locator(".people-workspace")).not.toContainText("SYNTHETIC_UNKNOWN_PRIVATE_REASON");
  await page.locator("#pw-retry").click();
  const saved = await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; return { calls: f.lifecycleCalls, revision: f.lifecycleSnapshot.records[0].revision }; });
  expect(saved.calls[0]).toEqual(saved.calls[1]); expect(saved.revision).toBe(1);
  await mode(page, "trash"); await page.locator(`[data-pw-restore="${instructorId}"]`).click();
  await page.locator("#pw-lifecycle-reason").fill("SYNTHETIC_REVOKED_PRIVATE_REASON"); await page.locator("#pw-lifecycle-confirm").check();
  await page.evaluate(() => { (window as unknown as FixtureWindow).peopleFixture.lifecycleFlags.hold = true; });
  await page.locator("#pw-lifecycle-save").click();
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.lifecycleState.phase = "denied"; f.lifecycleState.snapshot = null; f.lifecycleState.mutationOutcome = "access"; f.lifecycleEmit(); f.releaseLifecycle?.(); });
  await expect(page.locator(".people-workspace")).not.toContainText("SYNTHETIC_REVOKED_PRIVATE_REASON"); await expect(page.locator("#pw-lifecycle-form")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.workspace.hasPendingWork)).toBe(false);
});

test("learner directory sorting combines Korean names, exact birthday ages and filters while keeping unknown dates last", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-11-12T15:05:00Z") });
  await setup(page, "ready", { lifecycle: true, rights: "full" });
  await show(page, "learner");
  const secondId = "81000000-0000-4000-8000-000000000003", thirdId = "81000000-0000-4000-8000-000000000004";
  await page.evaluate(({ learnerId, secondId, thirdId }) => {
    const f = (window as unknown as FixtureWindow).peopleFixture, first = f.snapshot.people.find(p => p.id === learnerId)!;
    first.data.name = "나_합성"; first.data.birthDate = "2000-11-14";
    const second = structuredClone(first); second.id = secondId; second.data.name = "가_합성"; second.data.birthDate = "2010-11-13"; second.data.status = "inactive"; second.updatedAt = "2026-11-13T00:00:00Z"; second.source = { ...second.source!, id: "synthetic-source-second", importedAt: "2026-11-12T00:00:00Z" };
    const third = structuredClone(first); third.id = thirdId; third.data.name = "다_합성"; third.data.birthDate = ""; third.updatedAt = ""; third.source = null;
    f.snapshot.people.push(third, second); f.state.snapshot = structuredClone(f.snapshot); f.emit();
  }, { learnerId, secondId, thirdId });
  await page.locator("#pw-status").selectOption("all");
  const ids = () => page.locator("[data-pw-person]").evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.pwPerson));
  expect(await ids()).toEqual([secondId, learnerId, thirdId]);
  await page.locator("#pw-order").selectOption("name-desc"); expect(await ids()).toEqual([thirdId, learnerId, secondId]);
  await page.locator("#pw-order").selectOption("age-young"); expect(await ids()).toEqual([secondId, learnerId, thirdId]);
  await expect(personRow(page, secondId)).toContainText("만 16세"); await expect(personRow(page, learnerId)).toContainText("만 25세"); await expect(personRow(page, thirdId)).toContainText("생년월일 미입력");
  await page.locator("#pw-order").selectOption("age-old"); expect(await ids()).toEqual([learnerId, secondId, thirdId]);
  await page.locator("#pw-status").selectOption("inactive"); expect(await ids()).toEqual([secondId]);
  await page.locator("#pw-search").fill("나_합성"); expect(await ids()).toEqual([]);
  await page.locator("#pw-status").selectOption("all"); expect(await ids()).toEqual([learnerId]);
  await page.locator("#pw-search").fill(""); await page.locator("#pw-order").selectOption("updated-new"); expect(await ids()).toEqual([secondId, learnerId, thirdId]);
  await page.locator("#pw-order").selectOption("imported-new"); expect(await ids()).toEqual([secondId, learnerId, thirdId]);
  await expect(page.getByText(/원본 반입일은.*등록일을 추정하지 않으며/)).toBeVisible();
  await page.locator("#pw-order").selectOption("age-old");
  await show(page, "instructor");
  await expect(page.locator("#pw-order")).toHaveValue("name-asc");
  await expect(page.locator('#pw-order option[value^="age-"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("related information remains read-only and follows exact person IDs rather than equal names", async ({ page }) => {
  await setup(page, "ready", { lifecycle: true, rights: "readOnly" });
  const otherInstructorId = "81000000-0000-4000-8000-000000000003", otherLearnerId = "81000000-0000-4000-8000-000000000004";
  await page.evaluate(({ instructorId, learnerId, otherInstructorId, otherLearnerId, programId }) => {
    const f = (window as unknown as FixtureWindow).peopleFixture, instructor = structuredClone(f.snapshot.people.find(p => p.id === instructorId)!), learner = structuredClone(f.snapshot.people.find(p => p.id === learnerId)!);
    instructor.id = otherInstructorId; instructor.source = null; learner.id = otherLearnerId; learner.source = null;
    f.snapshot.people.push(instructor, learner); f.snapshot.assignments.push({ programId, instructorId, revision: 1, notes: "" });
    const otherProgram = structuredClone(f.opSnapshot.programs[0]); otherProgram.id = "83000000-0000-4000-8000-000000000002"; otherProgram.data.title = "SYNTHETIC_OTHER_PROGRAM";
    f.opSnapshot.programs.push(otherProgram);
    f.opSnapshot.enrollments.push({ id: "86000000-0000-4000-8000-000000000001", revision: 1, data: { programId, learnerId, assignedFrom: "", assignedTo: "", status: "active", notes: "" }, updatedAt: "2026-11-12T00:00:00Z", updatedBy: "85000000-0000-4000-8000-000000000001" }, { id: "86000000-0000-4000-8000-000000000002", revision: 1, data: { programId: otherProgram.id, learnerId: otherLearnerId, assignedFrom: "", assignedTo: "", status: "active", notes: "" }, updatedAt: "2026-11-12T00:00:00Z", updatedBy: "85000000-0000-4000-8000-000000000001" });
    f.opState.snapshot = structuredClone(f.opSnapshot); f.state.snapshot = structuredClone(f.snapshot); f.emit();
  }, { instructorId, learnerId, otherInstructorId, otherLearnerId, programId });
  await page.locator(`[data-pw-related="${instructorId}"]`).click(); await expect(page.locator(".pw-related")).toContainText("SYNTHETIC_PROGRAM_A");
  await page.locator(`[data-pw-related="${otherInstructorId}"]`).click(); await expect(page.locator(".pw-related")).not.toContainText("SYNTHETIC_PROGRAM_A");
  await expect(page.locator("#pw-new")).toBeDisabled(); expect(await page.evaluate(() => (window as unknown as FixtureWindow).peopleFixture.calls)).toHaveLength(0);
  await show(page, "learner"); await page.locator(`[data-pw-related="${learnerId}"]`).click();
  await expect(page.locator(".pw-related")).toContainText("SYNTHETIC_PROGRAM_A"); await expect(page.locator(".pw-related")).not.toContainText("SYNTHETIC_OTHER_PROGRAM");
  await page.evaluate(() => { const f = (window as unknown as FixtureWindow).peopleFixture; f.opState.phase = "unavailable"; f.opState.snapshot = null; f.emit(); });
  await expect(page.locator(".pw-related")).toContainText("미확인 연결을 0건으로 표시하지 않습니다"); await expect(page.locator(".pw-related")).not.toContainText("SYNTHETIC_PROGRAM_A");
});

test("instructor columns keep names together and expertise next to identity", async ({page},info)=>{
 await setup(page);
 await page.evaluate(()=>{const f=(window as unknown as FixtureWindow).peopleFixture;f.state.snapshot!.people.find(p=>p.kind==='instructor')!.data.name='가상강사';f.emit();});
 const table=page.locator('.pw-instructor-table');
 await expect(table.locator('thead th')).toHaveText(['강사명','전문분야·연결 프로그램','연락처','상태','관리']);
 await expect(table).not.toContainText(/생년월일|만\s*\d+세/);
 await expect(table.locator('tbody tr').first().locator('td').first()).toContainText('전문분야 미입력');
 expect(await table.locator('tbody th').first().evaluate(e=>getComputedStyle(e).whiteSpace)).toBe('nowrap');
 await table.screenshot({path:'test-results/education-review/instructor-'+info.project.name+'.png'});
 await edit(page);
 await expect(page.locator('#pw-person-birthDate')).toBeEditable();
 await page.evaluate(()=>{const f=(window as unknown as FixtureWindow).peopleFixture;f.show('learner');});
 await expect(page.locator('.pw-learner-table thead th')).toHaveText(['이름·장애유형','생년월일만 나이','연락처','보호자·첫 등록일','상태','관리']);
});

test('directory search preserves Korean composition until commit',async({page})=>{
 await setup(page);
 await page.evaluate(()=>{const f=(window as unknown as FixtureWindow).peopleFixture;f.state.snapshot!.people.find(p=>p.kind==='instructor')!.data.name='가상강사';f.emit();});
 const input=page.locator('#pw-search');
 await input.focus();
 await input.evaluate(e=>{const input=e as HTMLInputElement;(window as any).imeSearchNode=input;input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));input.value='ㄱ';input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'ㄱ'}));});
 expect(await input.evaluate(e=>e===(window as any).imeSearchNode)).toBe(true);
 await expect(page.locator('[data-pw-person]')).toHaveCount(1);
 await page.evaluate(()=>{const f=(window as unknown as FixtureWindow).peopleFixture;f.emit();});
 expect(await input.evaluate(e=>e===(window as any).imeSearchNode)).toBe(true);
 await input.evaluate(e=>{const input=e as HTMLInputElement;input.value='가상';input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'가상'}));});
 await expect(input).toHaveValue('가상');
 await expect(input).toBeFocused();
 await expect(page.locator('[data-pw-person]')).toHaveCount(1);
 await input.fill('없는검색어');
 await expect(page.locator('[data-pw-person]')).toHaveCount(0);
 await input.fill('');
 await expect(page.locator('[data-pw-person]')).toHaveCount(1);
});
