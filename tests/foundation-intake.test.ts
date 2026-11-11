import { describe, expect, it } from "vitest";
import {
  FoundationIntake, foundationEntryRestricted, parseFoundationManifest, suggestFoundationBundle,
  type FoundationCommonFields, type FoundationDocumentContext, type FoundationEntry, type FoundationIntakeHooks,
} from "../src/foundation-intake";
import { providedProgramSource } from "../src/foundation-program-source";

// Synthetic original bytes are used only inside this isolated test process.
const pdf = (name = "검증 원본.pdf", text = "synthetic") => new File(["%PDF-1.4\n" + text + "\n%%EOF"], name, { type: "application/pdf" });
const common = (patch: Partial<FoundationCommonFields> = {}): FoundationCommonFields => ({
  documentKind: "blankForm", revisionDate: "", appliesFrom: "", appliesTo: "", referenceLocation: "", noPersonalData: false, ...patch,
});
const hooks = (patch: Partial<FoundationIntakeHooks> = {}): FoundationIntakeHooks => ({
  openDocuments: async () => false, navigate: () => {}, ...patch,
});
async function ready(model: FoundationIntake, file = pdf()) {
  await model.addFiles([file]);
  const id = model.entries.at(-1)!.id;
  model.applyCommonMetadata([id], common());
  model.confirmEntries([id]);
  return id;
}

describe("foundation intake draft and original-file boundaries", () => {
  it("begins with the provided 37 programs and no invented operational records or draft files", () => {
    const model = new FoundationIntake();
    expect(model.entries).toEqual([]);
    expect(model.hasPendingWork).toBe(false);
    expect(model.programSource).toEqual(providedProgramSource);
    expect(model.programSource.programs).toHaveLength(37);
    expect(model.view()).toContain("회차 미확정");
    expect(model.view()).toContain("지정 날짜만");
    const copy = model.programSource; copy.programs.splice(0);
    expect(model.programSource.programs).toHaveLength(37);
  });

  it("validates real selected formats, preserves distinct original content, and rejects repeated originals", async () => {
    const model = new FoundationIntake();
    const first = pdf("같은 이름.pdf", "first");
    expect(await model.addFiles([first, first, pdf("같은 이름.pdf", "other"), new File(["zip"], "목록.zip")])).toBe(2);
    expect(model.entries).toHaveLength(2);
    expect(new Set(model.entries.map(entry => entry.sha256)).size).toBe(2);
    expect(model.view()).toContain("추가하지 못한 파일");
    expect(model.view()).toContain("ZIP");
    expect(model.entries.every(entry => !entry.confirmed && !entry.registered)).toBe(true);
  });

  it("restores only metadata and requires matching original bytes plus fresh classification confirmation", async () => {
    const model = new FoundationIntake();
    const file = pdf();
    const id = await ready(model, file);
    model.updateEntry(id, { noPersonalData: true }); model.confirmEntries([id]);
    const manifest = model.exportManifest();
    const parsed = JSON.parse(manifest);
    expect(parsed.entries[0].sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(parsed.entries[0]).not.toHaveProperty("bytes");
    expect(parsed.entries[0]).not.toHaveProperty("confirmed");
    expect(parsed.entries[0]).not.toHaveProperty("registered");
    model.restoreManifest(manifest);
    expect(model.entries[0]).toMatchObject({ id, noPersonalData: false, confirmed: false, handedOff: false, registered: false });
    expect(() => model.confirmEntries([id])).toThrow("원본 파일을 다시 선택");
    expect(await model.addFiles([file])).toBe(1);
    expect(model.entries).toHaveLength(1);
    expect(model.entries[0].id).toBe(id);
    model.confirmEntries([id]);
    expect(model.entries[0].confirmed).toBe(true);
  });

  it("rejects forged approval/payload keys, duplicate identities, malformed dates, and reversed application periods", async () => {
    const model = new FoundationIntake(); await ready(model);
    const valid = JSON.parse(model.exportManifest());
    for (const patch of [
      { bytes: "embedded-document" }, { approvedBy: "someone" }, { confirmed: true }, { registered: true },
      { revisionDate: "2026-02-30" }, { revisionDate: "2026-99-01" },
      { appliesFrom: "2026-11-10", appliesTo: "2026-10-01" }, { sha256: "invalid" }, { filename: "../private.pdf" },
    ]) {
      const value = structuredClone(valid); Object.assign(value.entries[0], patch);
      expect(() => parseFoundationManifest(JSON.stringify(value))).toThrow();
    }
    const duplicates = structuredClone(valid); duplicates.entries.push(duplicates.entries[0]);
    expect(() => parseFoundationManifest(JSON.stringify(duplicates))).toThrow("중복");
    const secret = structuredClone(valid); secret.source.token = "not-allowed";
    expect(() => parseFoundationManifest(JSON.stringify(secret))).toThrow();
    expect(() => parseFoundationManifest(" ".repeat(512 * 1024 + 1))).toThrow("512");
  });

  it("drops delayed reads after an identity reset and captures the chosen bundle before asynchronous reading", async () => {
    const model = new FoundationIntake();
    let release!: (bytes: ArrayBuffer) => void;
    const file = pdf();
    const original = await file.arrayBuffer();
    Object.defineProperty(file, "arrayBuffer", { value: () => new Promise<ArrayBuffer>(resolve => { release = resolve; }) });
    model.setBundle("contracts");
    const pending = model.addFiles([file]);
    model.setBundle("programs");
    release(original); await pending;
    expect(model.entries[0].bundleId).toBe("contracts");
    let finish!: (bytes: ArrayBuffer) => void;
    const delayed = pdf("지연 검증.pdf");
    const delayedBytes = await delayed.arrayBuffer();
    Object.defineProperty(delayed, "arrayBuffer", { value: () => new Promise<ArrayBuffer>(resolve => { finish = resolve; }) });
    const stale = model.addFiles([delayed]);
    model.clearPrivate(); finish(delayedBytes); await stale;
    expect(model.entries).toEqual([]);
    expect(model.hasPendingWork).toBe(false);
    expect(model.programSource).toEqual(providedProgramSource);
  });

  it("requires an explicit safe template choice before relaxing the legacy project-library restriction", () => {
    expect(foundationEntryRestricted({ bundleId: "contracts", documentKind: "blankForm", noPersonalData: false })).toBe(true);
    expect(foundationEntryRestricted({ bundleId: "contracts", documentKind: "blankForm", noPersonalData: true })).toBe(false);
    expect(foundationEntryRestricted({ bundleId: "payments", documentKind: "guideline", noPersonalData: true })).toBe(false);
    expect(foundationEntryRestricted({ bundleId: "payments", documentKind: "schedule", noPersonalData: true })).toBe(true);
    expect(foundationEntryRestricted({ bundleId: "programs", documentKind: "personalRecord", noPersonalData: true })).toBe(true);
    expect(foundationEntryRestricted({ bundleId: "programs", documentKind: "signedCopy", noPersonalData: true })).toBe(true);
  });

  it("applies shared metadata atomically and clears prior classification when a field changes", async () => {
    const model = new FoundationIntake(); await model.addFiles([pdf("합성A.pdf"), pdf("합성B.pdf")]);
    const ids = model.entries.map(entry => entry.id);
    model.setBundle("attendance"); model.setProgram(providedProgramSource.programs[0].sourceId);
    model.applyCommonMetadata(ids, common({ documentKind: "guideline", appliesFrom: "2026-08-01", appliesTo: "2026-12-31", noPersonalData: true }), true);
    model.confirmEntries(ids);
    expect(model.entries.every(entry => entry.bundleId === "attendance" && entry.programId === providedProgramSource.programs[0].sourceId && entry.confirmed)).toBe(true);
    const before = model.entries;
    expect(() => model.applyCommonMetadata(ids, common({ appliesFrom: "2026-12-31", appliesTo: "2026-08-01" }))).toThrow();
    expect(model.entries).toEqual(before);
    model.updateEntry(ids[0], { documentKind: "personalRecord", noPersonalData: true });
    expect(model.entries[0]).toMatchObject({ documentKind: "personalRecord", noPersonalData: false, confirmed: false });
    model.updateEntry(ids[0], { title: "" });
    expect(() => model.confirmEntries([ids[0]])).toThrow("문서 제목");
  });

  it("does not remap a missing source program and escapes operator-entered text", async () => {
    const model = new FoundationIntake(); const id = await ready(model);
    model.updateEntry(id, { title: '<img src=x onerror="test">', reviewNote: "<script>test</script>", programId: "missing-original-program" });
    expect(() => model.confirmEntries([id])).toThrow("현재 대조 목록에 없는");
    expect(model.entries[0].programId).toBe("missing-original-program");
    expect(model.view()).toContain("&lt;img src=x");
    expect(model.view()).not.toContain('<img src=x onerror="test">');
    expect(model.view()).toContain("&lt;script&gt;test&lt;/script&gt;");
    expect(() => model.setProgram("missing-original-program")).toThrow();
    expect(suggestFoundationBundle("교육생 기준명부.pdf")).toBe("learners");
    expect(suggestFoundationBundle("기타 원본.pdf")).toBeUndefined();
  });

  it("proposes all seven bundles from a mixed batch and preserves distinct links during common date updates", async () => {
    const model = new FoundationIntake();
    const names = ["프로그램 시간표.pdf", "교육생 명부.pdf", "출석부 기준.pdf", "강사 계약 양식.pdf", "강사료 지급 기준.pdf", "정산 결과보고.pdf", "출장 결과보고.pdf"];
    await model.addFiles(names.map(name => pdf(name)));
    const ids = model.entries.map(entry => entry.id);
    const proposed = ["programs", "learners", "attendance", "contracts", "payments", "settlement", "operations"];
    expect(model.entries.map(entry => entry.bundleId)).toEqual(proposed);
    expect(model.entries.every(entry => !entry.confirmed)).toBe(true);
    const sourceA = providedProgramSource.programs[0].sourceId, sourceB = providedProgramSource.programs[1].sourceId;
    model.updateEntry(ids[0], { programId: sourceA });
    model.updateEntry(ids[1], { programId: sourceB });
    model.setBundle("operations"); model.setProgram(sourceA);
    model.applyCommonMetadata(ids, common({ documentKind: "guideline", revisionDate: "2026-11-11", appliesFrom: "2026-08-01", appliesTo: "2026-12-31" }));
    expect(model.entries.map(entry => entry.bundleId)).toEqual(proposed);
    expect(model.entries[0].programId).toBe(sourceA);
    expect(model.entries[1].programId).toBe(sourceB);
    expect(model.entries.slice(2).every(entry => entry.programId === "")).toBe(true);
    expect(model.entries.every(entry => entry.revisionDate === "2026-11-11" && entry.appliesFrom === "2026-08-01")).toBe(true);
    model.applyCommonMetadata([ids[1]], common({ documentKind: "guideline" }), true);
    expect(model.entries[1]).toMatchObject({ bundleId: "operations", programId: sourceA, confirmed: false });
    expect(model.entries[2].bundleId).toBe("attendance");
    model.confirmEntries(ids);
    expect(model.entries.every(entry => entry.confirmed)).toBe(true);
  });

  it("keeps files after cancelled navigation and marks only acknowledged editor handoffs", async () => {
    let accept = false;
    const calls: { files: File[]; context: FoundationDocumentContext }[] = [];
    const model = new FoundationIntake(hooks({ openDocuments: async (files, context) => { calls.push({ files, context }); return accept; } }));
    const id = await ready(model);
    await model.openConfirmed();
    expect(model.entries[0]).toMatchObject({ id, handedOff: false, registered: false });
    accept = true; await model.openConfirmed();
    expect(calls).toHaveLength(2);
    expect(calls[0].files[0]).toBe(calls[1].files[0]);
    expect(calls[0].context.restricted).toBe(true);
    expect(model.entries[0]).toMatchObject({ handedOff: true, registered: false });
    expect(model.view()).toContain("작업실로 전달됨");
  });

  it("registers confirmed mixed bundles only on an acknowledged protected-library result and preserves retry identities", async () => {
    let accepted = false;
    const calls: FoundationEntry[][] = [];
    const model = new FoundationIntake(hooks({ saveDocuments: async (_files, entries) => { calls.push(entries); return accepted; } }));
    const a = await ready(model, pdf("프로그램 기준.pdf"));
    model.setBundle("contracts"); const b = await ready(model, pdf("계약 서명본.pdf"));
    model.updateEntry(b, { documentKind: "signedCopy" }); model.confirmEntries([b]);
    await model.registerConfirmed();
    expect(model.entries.every(entry => !entry.registered)).toBe(true);
    expect(model.hasPendingWork).toBe(true);
    accepted = true; await model.registerConfirmed();
    expect(calls).toHaveLength(2);
    expect(calls[0].map(entry => entry.id)).toEqual([a, b]);
    expect(calls[1].map(entry => entry.id)).toEqual([a, b]);
    expect(new Set(calls[1].map(entry => entry.bundleId)).size).toBe(2);
    expect(model.entries.every(entry => entry.registered)).toBe(true);
    expect(model.hasPendingWork).toBe(false);
    await model.registerConfirmed(); expect(calls).toHaveLength(2);
    model.updateEntry(a, { title: "must not overwrite a registered item" });
    expect(model.entries[0].title).not.toBe("must not overwrite a registered item");
  });

  it("discards a late protected registration response after account/project clearing", async () => {
    let finish!: (saved: boolean) => void;
    const model = new FoundationIntake(hooks({ saveDocuments: () => new Promise<boolean>(resolve => { finish = resolve; }) }));
    await ready(model);
    const pending = model.registerConfirmed();
    model.clearPrivate(); finish(true); await pending;
    expect(model.entries).toEqual([]);
    expect(model.hasPendingWork).toBe(false);
  });
});
