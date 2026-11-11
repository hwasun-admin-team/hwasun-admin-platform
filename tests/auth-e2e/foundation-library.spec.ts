import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import type { FoundationLibrary, FoundationLibraryRepository } from "../../src/foundation-library";
import type { FoundationEntry } from "../../src/foundation-intake";
import type { FoundationItem, FoundationMetadata, FoundationScope, FoundationSnapshot, FoundationVersion } from "../../src/foundation-cloud-repository";
import { pdfFormFixture } from "../document-support/files";
import { providedProgramSource } from "../../src/foundation-program-source";

type Mode = "operator" | "manager" | "teacher" | "not_initialized" | "denied";
type Call = { method: string; operationId?: string; filename?: string; metadata?: FoundationMetadata; expectedRevision?: number; userId?: string; canApprove?: boolean };
type Fixture = {
  library: FoundationLibrary; host: HTMLElement; scope: FoundationScope; itemId: string;
  flags: { mode: Mode; denied: boolean; loseName: string; lost: boolean; conflictRevision: boolean; holdRead: boolean };
  calls: Call[]; items: Map<string, FoundationItem>; releases: { read?: () => void }; accessLost: number;
};
type FixtureWindow = Window & { foundationLibraryFixture: Fixture };

async function setup(page: Page, mode: Mode = "operator") {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ mode, original }) => {
    const libraryUrl = "/src/foundation-library.ts", repositoryUrl = "/src/foundation-cloud-repository.ts";
    const { FoundationLibrary } = await import(/* @vite-ignore */ libraryUrl);
    const { FoundationCloudError } = await import(/* @vite-ignore */ repositoryUrl);
    const host = document.createElement("section"); host.id = "foundation-library"; host.className = "foundation-library";
    document.body.replaceChildren(host);
    const scope = { userId: "52000000-0000-4000-8000-000000000001", projectId: "51000000-0000-4000-8000-000000000001" };
    const itemId = "53000000-0000-4000-8000-000000000001", versionId = "54000000-0000-4000-8000-000000000001";
    const metadata: FoundationMetadata = { bundleId: "programs", programId: "55000000-0000-4000-8000-000000000001", title: "SYNTHETIC_PRIVATE_TITLE", documentKind: "blankForm", visibility: mode === "teacher" ? "teaching" : "operators" };
    const first: FoundationItem = { id: itemId, projectId: scope.projectId, filename: "synthetic-source.pdf", mime: "application/pdf", size: original.length, revision: 1, originalVersionId: versionId, currentVersionId: versionId, metadata, reviewState: "draft", submittedBy: null, approvedBy: null, approvedRevision: null, createdBy: scope.userId, createdAt: "2026-11-11T00:00:00Z", updatedAt: "2026-11-11T00:00:00Z" };
    const items = new Map<string, FoundationItem>([[itemId, first]]), versions = new Map<string, FoundationVersion[]>(), bytes = new Map<string, Uint8Array>(), receipts = new Map<string, FoundationItem>();
    versions.set(itemId, [{ id: versionId, itemId, version: 1, filename: first.filename, mime: first.mime, size: first.size, sha256: "a".repeat(64), path: "synthetic-original", metadata: structuredClone(metadata), createdBy: scope.userId, createdAt: first.createdAt }]);
    bytes.set(versionId, new Uint8Array(original));
    if (mode === "teacher") {
      const sharedVersionId = "54000000-0000-4000-8000-000000000002";
      versions.get(itemId)![0].metadata.visibility = "operators";
      first.revision = 2; first.currentVersionId = sharedVersionId;
      versions.get(itemId)!.push({ ...structuredClone(versions.get(itemId)![0]), id: sharedVersionId, version: 2, path: "synthetic-teaching-draft", metadata: structuredClone(metadata) });
      bytes.set(sharedVersionId, new Uint8Array(original));
    }
    const flags = { mode, denied: false, loseName: "", lost: false, conflictRevision: false, holdRead: false }, calls: Call[] = [], releases: Fixture["releases"] = {};
    const allowed = () => { if (flags.denied || flags.mode === "denied") throw new FoundationCloudError("access", "not surfaced", false, "denied"); };
    const snapshot = (s: FoundationScope): FoundationSnapshot => ({ role: flags.mode === "teacher" ? "teacher" : "operator", canApprove: flags.mode === "manager", items: [...items.values()].filter(item => item.projectId === s.projectId && (flags.mode !== "teacher" || item.metadata.visibility === "teaching")).map(item => structuredClone(item)), operators: [{ userId: scope.userId, canApprove: flags.mode === "manager", grantedBy: scope.userId, createdAt: "2026-11-11T00:00:00Z" }] });
    const repository: FoundationLibraryRepository = {
      async list(s) {
        allowed(); if (flags.mode === "not_initialized") throw new FoundationCloudError("access", "not surfaced", false, "not_initialized");
        const result = snapshot(s);
        if (flags.holdRead) { flags.holdRead = false; await new Promise<void>(resolve => { releases.read = resolve; }); }
        return result;
      },
      async bootstrap(s) { calls.push({ method: "bootstrap" }); flags.mode = "manager"; return snapshot(s); },
      async uploadNew(s, file, meta, operationId) {
        allowed(); calls.push({ method: "uploadNew", filename: file.name, operationId, metadata: structuredClone(meta) });
        if (operationId && receipts.has(operationId)) return structuredClone(receipts.get(operationId)!);
        const id = crypto.randomUUID(), version = operationId || crypto.randomUUID();
        const item: FoundationItem = { ...structuredClone(first), id, projectId: s.projectId, filename: file.name, size: file.size, metadata: structuredClone(meta), originalVersionId: version, currentVersionId: version, reviewState: "draft", approvedRevision: null };
        items.set(id, item); if (operationId) receipts.set(operationId, structuredClone(item));
        bytes.set(version, new Uint8Array(await file.arrayBuffer()));
        versions.set(id, [{ id: version, itemId: id, version: 1, filename: file.name, mime: "application/pdf", size: file.size, sha256: "b".repeat(64), path: "synthetic-new", metadata: structuredClone(meta), createdAt: first.createdAt, createdBy: s.userId }]);
        if (flags.loseName === file.name && !flags.lost) { flags.lost = true; throw new FoundationCloudError("indeterminate", "not surfaced", true); }
        return structuredClone(item);
      },
      async uploadRevision(s, id, expectedRevision, file, meta, operationId) {
        allowed(); calls.push({ method: "uploadRevision", filename: file.name, operationId, expectedRevision, metadata: structuredClone(meta) });
        const item = items.get(id)!;
        if (flags.conflictRevision) { flags.conflictRevision = false; item.revision++; item.currentVersionId = crypto.randomUUID(); throw new FoundationCloudError("conflict", "not surfaced"); }
        if (item.revision !== expectedRevision) throw new FoundationCloudError("conflict", "not surfaced");
        item.revision++; item.currentVersionId = operationId || crypto.randomUUID(); item.filename = file.name; item.metadata = structuredClone(meta); item.reviewState = "draft"; item.approvedRevision = null;
        bytes.set(item.currentVersionId, new Uint8Array(await file.arrayBuffer()));
        versions.get(id)!.push({ id: item.currentVersionId, itemId: id, version: item.revision, filename: file.name, mime: item.mime, size: file.size, sha256: "c".repeat(64), path: "synthetic-revision", metadata: structuredClone(meta), createdAt: first.createdAt, createdBy: s.userId });
        return structuredClone(item);
      },
      async download(_s, id, selectedVersion) { allowed(); calls.push({ method: "download" }); const item = items.get(id)!, version = versions.get(id)!.find(value => value.id === (selectedVersion || item.currentVersionId))!; if (flags.mode === "teacher" && version.metadata.visibility !== "teaching") throw new FoundationCloudError("access", "not surfaced", false, "denied"); return { item: structuredClone(item), version: structuredClone(version), bytes: bytes.get(version.id)!.slice() }; },
      async history(_s, id) { allowed(); return structuredClone((versions.get(id) || []).filter(version => flags.mode !== "teacher" || version.metadata.visibility === "teaching")); },
      async submit(_s, id, expectedRevision) { allowed(); calls.push({ method: "submit", expectedRevision }); const item = items.get(id)!; item.reviewState = "submitted"; item.submittedBy = scope.userId; return structuredClone(item); },
      async approve(_s, id, expectedRevision) { allowed(); if (flags.mode !== "manager") throw new FoundationCloudError("access", "not surfaced", false, "denied"); calls.push({ method: "approve", expectedRevision }); const item = items.get(id)!; item.reviewState = "approved"; item.approvedBy = scope.userId; item.approvedRevision = expectedRevision; return structuredClone(item); },
      async grantOperator(_s, userId, canApprove) { allowed(); calls.push({ method: "grantOperator", userId, canApprove }); },
      async assignTeacher(_s, userId) { allowed(); calls.push({ method: "assignTeacher", userId }); },
      invalidate() {},
    };
    let fixture!: Fixture;
    const library = new FoundationLibrary(repository, () => { fixture.accessLost++; });
    fixture = { library, host, scope, itemId, flags, calls, items, releases, accessLost: 0 };
    (window as unknown as FixtureWindow).foundationLibraryFixture = fixture;
    library.connect(scope, true); library.mount(host); await library.refresh();
  }, { mode, original: Array.from(pdfFormFixture()) });
}

function entry(filename: string, id: string, bytes: Buffer): FoundationEntry {
  return { id, filename, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), bundleId: "programs", programId: providedProgramSource.programs[0].sourceId, title: "SYNTHETIC_" + filename, documentKind: "blankForm", revisionDate: "", appliesFrom: "", appliesTo: "", referenceLocation: "", reviewState: "selfNoted", reviewNote: "", noPersonalData: true, confirmed: true, handedOff: false, registered: false };
}

test("batch retries preserve operation identity, skip acknowledged files and never promote local review notes", async ({ page }) => {
  await setup(page);
  const data = pdfFormFixture(), entries = [entry("synthetic-first.pdf", "batch-a", data), entry("synthetic-second.pdf", "batch-b", data)];
  expect(await page.evaluate(async ({ bytes, entries }) => {
    const state = (window as unknown as FixtureWindow).foundationLibraryFixture;
    state.flags.loseName = "synthetic-second.pdf";
    const files = entries.map(item => new File([new Uint8Array(bytes)], item.filename));
    return state.library.uploadBatch(files, entries);
  }, { bytes: Array.from(data), entries })).toBe(false);
  await expect(page.locator('[data-foundation-receipt="batch-a"]')).toContainText("등록 확인됨");
  await expect(page.locator('[data-foundation-receipt="batch-b"]')).toContainText("결과 확인 필요");
  expect(await page.evaluate(async ({ bytes, entries }) => {
    const { library } = (window as unknown as FixtureWindow).foundationLibraryFixture;
    await library.refresh(); return library.uploadBatch(entries.map(item => new File([new Uint8Array(bytes)], item.filename)), entries);
  }, { bytes: Array.from(data), entries })).toBe(true);
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).foundationLibraryFixture.calls.filter(call => call.method === "uploadNew"));
  expect(calls).toHaveLength(3);
  expect(calls[1].operationId).toBe(calls[2].operationId);
  expect(calls[0].metadata?.visibility).toBe("operators");
  expect(calls[0].metadata).not.toHaveProperty("reviewState");
  expect(calls[0].metadata).not.toHaveProperty("noPersonalData");
  expect(calls[0].metadata).not.toHaveProperty("confirmed");
  expect(calls[0].metadata?.programId).toBe(providedProgramSource.programs[0].sourceId);
  expect(calls[0].metadata).not.toHaveProperty("academicYear");
  expect(calls[0].metadata).not.toHaveProperty("semester");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).foundationLibraryFixture.items.size)).toBe(3);
  await expect(page.locator('[data-foundation-receipt="batch-b"]')).toContainText("등록 확인됨");
});

test("any operator can submit another operator's draft before separate manager confirmation", async ({ page }) => {
  await setup(page, "operator");
  await page.evaluate(async () => {
    const state = (window as unknown as FixtureWindow).foundationLibraryFixture;
    state.items.get(state.itemId)!.createdBy = "52000000-0000-4000-8000-000000000002";
    await state.library.refresh();
  });
  const item = page.locator(".fl-item").first();
  await expect(item.getByRole("button", { name: "전체관리자 확정", exact: true })).toHaveCount(0);
  await item.getByRole("button", { name: "검토 제출", exact: true }).click();
  await expect(item.locator("[data-review-state]")).toHaveAttribute("data-review-state", "submitted");
  await expect(item.getByRole("button", { name: "전체관리자 확정", exact: true })).toHaveCount(0);
  await page.evaluate(async () => {
    const state = (window as unknown as FixtureWindow).foundationLibraryFixture;
    state.flags.mode = "manager"; await state.library.refresh();
  });
  await expect(page.locator(".fl-enrollment-note")).toContainText("프로젝트 참여와 자료실 권한을 함께 연결");
  await page.evaluate(async () => {
    const state = (window as unknown as FixtureWindow).foundationLibraryFixture;
    state.library.connect(state.scope, false); await state.library.refresh();
  });
  await expect(page.locator(".fl-enrollment-note")).toContainText("신규 참여 연결은 프로젝트 관리자 권한도 있는 전체관리자");
  await item.getByRole("button", { name: "전체관리자 확정", exact: true }).click();
  await expect(item.locator("[data-review-state]")).toHaveAttribute("data-review-state", "approved");
  await expect(page.locator("#foundation-library-notice")).toContainText("실제 출석·강의·지급 완료와는 별개");
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).foundationLibraryFixture.calls.filter(call => ["submit", "approve"].includes(call.method)).map(call => call.method))).toEqual(["submit", "approve"]);
});

test("teachers receive read controls only, while missing setup and denial remain distinct", async ({ page }) => {
  await setup(page, "teacher");
  await expect(page.locator(".fl-list-header")).toContainText("담당 강사");
  await expect(page.locator("[data-fl-revision],[data-fl-submit],[data-fl-approve],.fl-management")).toHaveCount(0);
  await expect(page.locator("[data-review-state]")).toHaveAttribute("data-review-state", "draft");
  await expect(page.locator("[data-fl-original]")).toHaveCount(0);
  await expect(page.locator(".fl-facts")).not.toContainText("관리자 확정 후");
  await page.getByRole("button", { name: "버전 이력", exact: true }).click();
  await expect(page.locator(".fl-history button")).toHaveCount(1);
  await expect(page.locator(".fl-history button")).toContainText("버전 2");
  await expect(page.locator(".fl-history")).not.toContainText("버전 1");
  const download = page.waitForEvent("download"); await page.getByRole("button", { name: "현재 파일 내려받기", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("synthetic-source.pdf");
  await setup(page, "not_initialized");
  await expect(page.locator("#foundation-library-bootstrap")).toBeVisible();
  await page.locator("#foundation-library-bootstrap").click();
  await expect(page.locator("#foundation-library-notice")).toContainText("최초 운영 관리자 설정을 서버에서 확인");
  await setup(page, "denied");
  await expect(page.locator("#foundation-library-bootstrap")).toHaveCount(0);
  await expect(page.locator("#foundation-library-notice")).toContainText("접근 권한이 없습니다");
  await expect(page.locator(".fl-list")).toHaveCount(0);
});

test("a conflicting revision keeps the file and metadata until explicit latest-version reconciliation", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "수정본 등록", exact: true }).click();
  await page.locator("#foundation-library-revision-file").setInputFiles({ name: "synthetic-revision.pdf", mimeType: "application/pdf", buffer: pdfFormFixture("SYNTHETIC_REVISION") });
  await page.locator("#fl-revision-reviewNote").fill("SYNTHETIC_NOTE\nSECOND_LINE");
  await page.evaluate(() => { (window as unknown as FixtureWindow).foundationLibraryFixture.flags.conflictRevision = true; });
  await page.getByRole("button", { name: "새 버전으로 등록", exact: true }).click();
  await expect(page.locator("#foundation-library-notice")).toContainText("충돌했습니다");
  await expect(page.locator(".fl-picked-file")).toContainText("synthetic-revision.pdf");
  await expect(page.locator("#fl-revision-reviewNote")).toHaveValue("SYNTHETIC_NOTE\nSECOND_LINE");
  await page.locator("#foundation-library-refresh").click();
  await page.getByRole("button", { name: "최신 버전 대조 후 다시 등록", exact: true }).click();
  await page.getByRole("button", { name: "새 버전으로 등록", exact: true }).click();
  await expect(page.locator("#foundation-library-notice")).toContainText("버전 3의 원본·분류 등록을 서버에서 확인");
  const calls = await page.evaluate(() => (window as unknown as FixtureWindow).foundationLibraryFixture.calls.filter(call => call.method === "uploadRevision"));
  expect(calls.map(call => call.expectedRevision)).toEqual([1, 2]);
  expect(calls[0].operationId).not.toBe(calls[1].operationId);
  const original = page.waitForEvent("download"); await page.getByRole("button", { name: "원본 내려받기", exact: true }).click();
  expect((await original).suggestedFilename()).toBe("synthetic-source.pdf");
});

test("scope changes and revoked access cannot restore an old private list from a late callback", async ({ page }) => {
  await setup(page);
  await expect(page.locator(".fl-list")).toContainText("SYNTHETIC_PRIVATE_TITLE");
  await page.evaluate(() => {
    const state = (window as unknown as FixtureWindow).foundationLibraryFixture;
    state.flags.holdRead = true; void state.library.refresh();
  });
  await expect.poll(() => page.evaluate(() => !!(window as unknown as FixtureWindow).foundationLibraryFixture.releases.read)).toBe(true);
  await page.evaluate(async () => {
    const state = (window as unknown as FixtureWindow).foundationLibraryFixture;
    state.library.suspend(); state.library.connect({ ...state.scope, projectId: "51000000-0000-4000-8000-000000000002" });
    await state.library.refresh(); state.releases.read!();
  });
  await expect(page.locator(".fl-item")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE_TITLE");
  await page.evaluate(async () => {
    const state = (window as unknown as FixtureWindow).foundationLibraryFixture;
    state.flags.denied = true; await state.library.refresh();
  });
  await expect(page.locator("#foundation-library-notice")).toContainText("접근 권한이 없습니다");
  await expect(page.locator("[data-fl-current],.fl-revision")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).foundationLibraryFixture.accessLost)).toBe(1);
});
