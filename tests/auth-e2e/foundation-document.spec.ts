import { expect, test, type Page } from "@playwright/test";
import type { DocumentWorkroom, DocumentImportContext } from "../../src/document-workroom";
import type { DocumentCloudRepository, DocumentRecord, DocumentScope } from "../../src/document-cloud-repository";
import { pdfFormFixture } from "../document-support/files";

type Fixture = { room: DocumentWorkroom; host: HTMLElement; scope: DocumentScope; calls: { upload: number; save: number } };
type FixtureWindow = Window & { foundationDocumentFixture: Fixture };

// This fixture instantiates the actual workroom and PDF engine with an in-memory
// repository. It never signs in, calls a database, or publishes a user document.
async function setup(page: Page, connected = true) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/?view=education-journal");
  // The signed-out shell does not mount the workroom. Check our isolated instance after mount.
  await page.evaluate(async connected => {
    const moduleUrl = "/src/document-workroom.ts";
    const { DocumentWorkroom } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement("section");
    host.id = "document-workroom"; host.className = "document-workroom";
    document.body.replaceChildren(host);
    const scope = { userId: "00000000-0000-4000-8000-000000000001", projectId: "10000000-0000-4000-8000-000000000001" };
    const calls = { upload: 0, save: 0 };
    let stored: DocumentRecord | undefined;
    const repository: DocumentCloudRepository = {
      list: async () => stored ? [{ ...stored }] : [],
      async upload(s, file) {
        calls.upload++;
        stored = { id: "20000000-0000-4000-8000-000000000001", projectId: s.projectId, filename: file.name, mime: file.type, size: file.size, revision: 1, originalVersionId: "30000000-0000-4000-8000-000000000001", currentVersionId: "30000000-0000-4000-8000-000000000001", createdAt: "2026-11-11T00:00:00Z", updatedAt: "2026-11-11T00:00:00Z", createdBy: s.userId };
        return { ...stored };
      },
      async save(_scope, _id, revision, bytes) {
        calls.save++;
        if (!stored) throw new Error("synthetic missing record");
        stored = { ...stored, revision: revision + 1, size: bytes.byteLength };
        return { ...stored };
      },
      load: async () => { throw new Error("not used by this fixture"); },
      history: async () => [], invalidate() {}, dispose() {},
    };
    const room = new DocumentWorkroom(repository);
    if (connected) room.connect(scope, "developer");
    room.mount(host);
    (window as unknown as FixtureWindow).foundationDocumentFixture = { room, host, scope, calls };
  }, connected);
  await expect(page.locator("#document-workroom")).toBeVisible();
}

async function importPdf(page: Page, context: DocumentImportContext, name = "synthetic-intake.pdf") {
  return page.evaluate(async ({ bytes, context, name }) => {
    const state = (window as unknown as FixtureWindow).foundationDocumentFixture;
    return state.room.importFiles([new File([new Uint8Array(bytes)], name, { type: "application/pdf" })], context);
  }, { bytes: Array.from(pdfFormFixture()), context, name });
}

async function ready(page: Page) {
  await expect(page.locator('#document-canvas .annotationLayer input[name="journal_note"]')).toBeVisible();
  await expect(page.locator("#document-download")).toBeEnabled();
}

test("restricted intake stays editable and downloadable but cannot be forced into the project library", async ({ page }) => {
  await setup(page);
  expect(await page.evaluate(async bytes => {
    const { room } = (window as unknown as FixtureWindow).foundationDocumentFixture;
    const context = { bundleId: "contracts", programId: "program-synthetic-1", restricted: true };
    const pending = room.importFiles([new File([new Uint8Array(bytes)], "synthetic-restricted.pdf")], context);
    // Mutating the caller's object after the request starts must not remove its classification.
    context.restricted = false; context.bundleId = "programs";
    return pending;
  }, Array.from(pdfFormFixture()))).toBe(true);
  await ready(page);
  await expect(page.locator("#document-intake-context")).toHaveAttribute("data-restricted", "true");
  await expect(page.locator("#document-intake-context")).toContainText("강사·계약");
  await expect(page.locator("#document-save")).toBeDisabled();
  await page.locator('#document-canvas .annotationLayer input[name="journal_note"]').fill("SYNTHETIC_PRIVATE_EDIT");
  await expect(page.locator("#document-original")).toBeEnabled();
  const download = page.waitForEvent("download"); await page.locator("#document-download").click();
  expect((await download).suggestedFilename()).toContain("_수정본.pdf");
  await page.locator("#document-save").evaluate((button: HTMLButtonElement) => { button.disabled = false; button.click(); });
  await expect(page.locator("#document-notice")).toContainText("개인·제한 자료의 공동 저장을 막았습니다");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).foundationDocumentFixture.calls)).toEqual({ upload: 0, save: 0 });
});

test("a nonrestricted template is shared only through the existing explicit save action", async ({ page }) => {
  await setup(page);
  expect(await importPdf(page, { bundleId: "programs", restricted: false }, "synthetic-template.pdf")).toBe(true);
  await ready(page);
  await expect(page.locator("#document-intake-context")).toContainText("공동 보관함에 저장되지 않습니다");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).foundationDocumentFixture.calls.upload)).toBe(0);
  await expect(page.locator("#document-save")).toBeEnabled();
  await page.locator("#document-save").click();
  await expect(page.locator("#document-notice.portal-status-toast")).toContainText("버전 1을 저장했습니다");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).foundationDocumentFixture.calls)).toEqual({ upload: 1, save: 0 });
});

test("classification follows local selection and first sign in, then clears with an actual project switch", async ({ page }) => {
  await setup(page, false);
  expect(await importPdf(page, { bundleId: "learners", programId: "program-synthetic-2", restricted: true }, "synthetic-private.pdf")).toBe(true);
  await ready(page);
  expect(await importPdf(page, { bundleId: "programs", restricted: false }, "synthetic-public-form.pdf")).toBe(true);
  await ready(page);
  await expect(page.locator("#document-intake-context")).toHaveAttribute("data-restricted", "false");
  await page.locator("[data-local-document]").filter({ hasText: "synthetic-private.pdf" }).click();
  await ready(page);
  await page.evaluate(() => {
    const { room, scope } = (window as unknown as FixtureWindow).foundationDocumentFixture;
    room.disconnect(); room.connect(scope, "developer");
  });
  await expect(page.locator("#document-intake-context")).toHaveAttribute("data-restricted", "true");
  await expect(page.locator("#document-intake-context")).toContainText("program-synthetic-2");
  await expect(page.locator("#document-save")).toBeDisabled();
  await page.evaluate(() => {
    const { room, scope } = (window as unknown as FixtureWindow).foundationDocumentFixture;
    room.connect({ ...scope, projectId: "10000000-0000-4000-8000-000000000002" }, "developer");
  });
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await expect(page.locator("#document-intake-context")).toHaveCount(0);
  await expect(page.locator("#document-original")).toBeDisabled();
});

test("atomic intake rejects a mixed batch without adding siblings and allows a clean retry", async ({ page }) => {
  await setup(page);
  expect(await importPdf(page, { bundleId: "programs", restricted: false }, "synthetic-existing.pdf")).toBe(true);
  await ready(page);
  const result = await page.evaluate(async bytes => {
    const { room } = (window as unknown as FixtureWindow).foundationDocumentFixture;
    return room.importFiles([new File([new Uint8Array(bytes)], "synthetic-new.pdf"), new File(["not a PDF"], "synthetic-bad.pdf")], { bundleId: "attendance", restricted: true });
  }, Array.from(pdfFormFixture()));
  expect(result).toBe(false);
  await expect(page.locator("[data-local-document]")).toHaveCount(1);
  await expect(page.locator("#document-selected h2")).toHaveText("synthetic-existing.pdf");
  await expect(page.locator("#document-notice")).toContainText("전체 전달을 멈췄습니다");
  expect(await importPdf(page, { bundleId: "attendance", restricted: true }, "synthetic-new.pdf")).toBe(true);
  await ready(page);
  await expect(page.locator("[data-local-document]")).toHaveCount(2);
  await expect(page.locator("#document-selected h2")).toHaveText("synthetic-new.pdf");
});

test("a known identity change can discard local files even before a first project membership exists", async ({ page }) => {
  await setup(page, false);
  expect(await importPdf(page, { bundleId: "learners", restricted: true }, "synthetic-nonmember-private.pdf")).toBe(true);
  await ready(page);
  await page.evaluate(() => { (window as unknown as FixtureWindow).foundationDocumentFixture.room.disconnect(true); });
  await expect(page.locator("[data-local-document],#document-intake-context")).toHaveCount(0);
  await expect(page.locator("#document-original")).toBeDisabled();
});

test("an unmounted or replaced workroom cannot accept queued files or a late file read", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async bytes => {
    const state = (window as unknown as FixtureWindow).foundationDocumentFixture;
    const file = new File([new Uint8Array(bytes)], "synthetic-late.pdf");
    let release!: (value: ArrayBuffer) => void, readStarted!: () => void;
    const started = new Promise<void>(resolve => { readStarted = resolve; });
    Object.defineProperty(file, "arrayBuffer", { value: () => { readStarted(); return new Promise<ArrayBuffer>(resolve => { release = resolve; }); } });
    const pending = state.room.importFiles([file], { bundleId: "operations", restricted: false });
    await started;
    state.host.remove();
    const replacement = document.createElement("section"); replacement.id = "document-workroom";
    document.body.append(replacement); state.room.mount(replacement); state.host = replacement;
    release(new Uint8Array(bytes).buffer);
    const late = await pending;
    replacement.remove();
    const unmounted = await state.room.importFiles([file], { bundleId: "operations", restricted: false });
    document.body.append(replacement); state.room.mount(replacement);
    return { late, unmounted };
  }, Array.from(pdfFormFixture()));
  expect(result).toEqual({ late: false, unmounted: false });
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
});

test("failed preservation of current edits leaves the selected document and intake batch untouched", async ({ page }) => {
  await setup(page);
  expect(await importPdf(page, { bundleId: "programs", restricted: false }, "synthetic-working.pdf")).toBe(true);
  await ready(page);
  await page.locator('#document-canvas .annotationLayer input[name="journal_note"]').fill("SYNTHETIC_UNSAVED_TEXT");
  await page.evaluate(() => {
    const { room } = (window as unknown as FixtureWindow).foundationDocumentFixture;
    // Inject a failure at the editor boundary, as if its byte export had failed.
    const engine = (room as unknown as { editor: { export(): Promise<Uint8Array> } }).editor;
    engine.export = async () => { throw new Error("synthetic editor failure"); };
  });
  expect(await importPdf(page, { bundleId: "contracts", restricted: true }, "synthetic-waiting.pdf")).toBe(false);
  await expect(page.locator("[data-local-document]")).toHaveCount(1);
  await expect(page.locator("#document-selected h2")).toHaveText("synthetic-working.pdf");
  await expect(page.locator('#document-canvas .annotationLayer input[name="journal_note"]')).toHaveValue("SYNTHETIC_UNSAVED_TEXT");
  await expect(page.locator("#document-notice")).toContainText("편집 내용을 보존하지 못했습니다");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).foundationDocumentFixture.calls.upload)).toBe(0);
});
