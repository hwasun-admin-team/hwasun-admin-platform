import { expect, test, type Page } from "@playwright/test";
import type { InventoryOperationsWorkspace } from "../../src/operations-inventory";
import type { OpsCommand, OpsSnapshot, OpsViewState, ReceiptDraft } from "../../src/operations-types";

type Fixture = {
  ui: InventoryOperationsWorkspace; state: OpsViewState; data: OpsSnapshot;
  flags: { loseItem: boolean; lost: boolean; conflict: boolean; stopped: number; printed: string; holdOCR: boolean; evidenceUploadCalls: number };
  calls: { command: OpsCommand; requestId: string }[]; emit(): void; releaseOCR?: () => void;
};
type TestWindow = Window & { inventoryFixture: Fixture };
const itemId = "81000000-0000-4000-8000-000000000001", learnerId = "85000000-0000-4000-8000-000000000001";

async function setup(page: Page, options: { existing?: boolean; loseItem?: boolean; holdOCR?: boolean; loseItemAt?: number; canUploadEvidence?: boolean } = {}) {
  await page.route("https://gbqmrsyjxdoyusfcjlna.supabase.co/**", route => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async ({ options, itemId, learnerId }) => {
    const modulePath = "/src/operations-inventory.ts", stylePath = "/src/operations-inventory.css";
    const { InventoryOperationsWorkspace } = await import(/* @vite-ignore */ modulePath);
    await import(/* @vite-ignore */ stylePath);
    const now = "2026-11-11T00:00:00Z", userId = "83000000-0000-4000-8000-000000000001";
    const data: OpsSnapshot = { contractVersion: "operations-ledger-1", projectId: "82000000-0000-4000-8000-000000000001", role: "operator", programs: [], learners: [{ id: learnerId, revision: 1, updatedAt: now, updatedBy: userId, data: { institutionNumber: "HSL-SYNTHETIC", name: "SYNTHETIC_LEARNER", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" } }], enrollments: [], items: options.existing ? [{ id: itemId, revision: 1, updatedAt: now, updatedBy: userId, data: { name: "SYNTHETIC_LOAN", spec: "A", unit: "개", kind: "loan", location: "시험 보관함", minimumQuantity: 1, active: true, notes: "" } }] : [], purchases: options.existing ? [{ id: "84000000-0000-4000-8000-000000000001", revision: 1, updatedAt: now, updatedBy: userId, data: { date: "2026-11-11", vendor: "SYNTHETIC_VENDOR", documentType: "manual", evidenceId: null, reference: "", notes: "", lines: [{ itemId, quantity: 5, unitPrice: 100 }] } }] : [], movements: [] };
    const state: OpsViewState = { phase: "ready", snapshot: structuredClone(data), busy: false, message: "합성 운영자 원장" };
    const flags = { loseItem: !!options.loseItem, lost: false, conflict: false, stopped: 0, printed: "", holdOCR: !!options.holdOCR, evidenceUploadCalls: 0 };
    const calls: Fixture["calls"] = [], listeners = new Set<() => void>(), requests = new Map<string, string>();
    let pending: { id: string; signature: string } | null = null;
    const emit = () => listeners.forEach(listener => listener());
    const port = {
      state: () => structuredClone(state),
      subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
      async refresh() { state.phase = "ready"; state.snapshot = structuredClone(data); emit(); return true; },
      async execute(command: OpsCommand, requestId: string) {
        calls.push({ command: structuredClone(command), requestId });
        const signature = JSON.stringify(command);
        if (pending && (pending.id !== requestId || pending.signature !== signature)) { state.mutationOutcome = "uncertain"; state.message = "같은 요청만 재확인할 수 있습니다."; emit(); return false; }
        if (requests.has(requestId)) { if (requests.get(requestId) !== signature) throw new Error("synthetic identity reused"); pending = null; state.phase = "ready"; state.snapshot = structuredClone(data); state.mutationOutcome = "saved"; emit(); return true; }
        if (command.type !== "save") throw new Error("unexpected synthetic operation");
        const arrayNames = { program: "programs", learner: "learners", enrollment: "enrollments", item: "items", purchase: "purchases", movement: "movements" } as const;
        const records = data[arrayNames[command.entity]] as { id: string; revision: number; data: unknown; updatedAt: string; updatedBy: string }[];
        const existing = records.find(row => row.id === command.id);
        if (flags.conflict) { flags.conflict = false; if (existing) existing.revision++; state.snapshot = structuredClone(data); state.mutationOutcome = "conflict"; emit(); return false; }
        if ((existing?.revision || 0) !== command.expectedRevision) { state.mutationOutcome = "conflict"; emit(); return false; }
        const row = { id: command.id, revision: command.expectedRevision + 1, data: structuredClone(command.data), updatedAt: now, updatedBy: userId };
        if (existing) Object.assign(existing, row); else records.push(row);
        requests.set(requestId, signature);
        if (command.entity === "item" && flags.loseItem && !flags.lost && calls.filter(call => call.command.type === "save" && call.command.entity === "item").length === (options.loseItemAt || 1)) { flags.lost = true; pending = { id: requestId, signature }; state.phase = "unavailable"; state.snapshot = null; state.mutationOutcome = "uncertain"; emit(); return false; }
        state.phase = "ready"; state.snapshot = structuredClone(data); state.mutationOutcome = "saved"; emit(); return true;
      },
    };
    const host = document.createElement("section"); host.id = "operations-inventory"; host.className = "operations-inventory"; document.body.replaceChildren(host);
    const draft: ReceiptDraft = { date: "2026-11-11", vendor: "SYNTHETIC_OCR_VENDOR", reference: "TEST-ONLY", lines: [{ name: "SYNTHETIC_SCAN_ITEM", spec: "A", unit: "개", quantity: 2, unitPrice: null, raw: "SYNTHETIC_SCAN_ITEM 2 ???" }], rawText: "SYNTHETIC_SCAN_PRIVATE_TEXT", warnings: ["단가 확인 필요"] };
    const ui = new InventoryOperationsWorkspace(port, {
      ocr: { async recognize(_file: File, progress: (state: { status: string; progress: number }) => void) { progress({ status: "시험 인식", progress: .5 }); if (flags.holdOCR) await new Promise<void>(resolve => { (window as unknown as TestWindow).inventoryFixture.releaseOCR = resolve; }); return structuredClone(draft); } },
      ...(options.canUploadEvidence === undefined ? {} : { canUploadEvidence: () => options.canUploadEvidence! }),
      async uploadEvidence() { flags.evidenceUploadCalls++; if (options.canUploadEvidence === false) throw new Error("Synthetic partial writer must never upload protected evidence"); return "86000000-0000-4000-8000-000000000001"; },
    });
    (window as unknown as TestWindow).inventoryFixture = { ui, state, data, flags, calls, emit };
    ui.mount(host);
    window.print = () => { flags.printed = document.querySelector(".oi-print-root")?.textContent || ""; };
  }, { options, itemId, learnerId });
}

async function pastePurchase(page: Page, rows: string) {
  await page.locator("#oi-new-purchase").click();
  await page.locator(".oi-sheet summary").click();
  await page.locator("#oi-sheet-text").fill(rows);
  await page.locator("#oi-apply-sheet").click();
  await page.locator("#oi-purchase-date").fill("2026-11-11");
}

for (const mobile of [false, true]) {
  test(`inventory writer keeps receipt OCR usable without protected evidence upload (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await setup(page, { canUploadEvidence: false });
    await page.locator("#oi-new-purchase").click();
    await page.locator("#oi-receipt-file").setInputFiles({ name: "synthetic-unlinked-receipt.png", mimeType: "image/png", buffer: Buffer.from("SYNTHETIC_SCAN_BYTES_ONLY") });
    await page.locator("#oi-run-ocr").click();
    await expect(page.locator('[data-line-field="name"]').first()).toHaveValue("SYNTHETIC_SCAN_ITEM");
    await expect(page.locator("#oi-confirm-purchase")).not.toBeChecked();
    await page.locator('[data-line-field="unitPrice"]').first().fill("120");
    await page.locator("#oi-confirm-purchase").check();
    await page.locator("#oi-purchase-form button[type=submit]").click();
    await expect(page.locator("#oi-purchase-form")).toHaveCount(0);
    const saved = await page.evaluate(() => {
      const fixture = (window as unknown as TestWindow).inventoryFixture;
      return { uploadCalls: fixture.flags.evidenceUploadCalls, items: fixture.data.items.length, purchases: fixture.data.purchases, commands: fixture.calls.filter(call => call.command.type === "save" && call.command.entity === "purchase").map(call => call.command) };
    });
    expect(saved.uploadCalls).toBe(0);
    expect(saved.items).toBe(1);
    expect(saved.purchases).toHaveLength(1);
    expect(saved.purchases[0].data).toMatchObject({ evidenceId: null, documentType: "receipt", vendor: "SYNTHETIC_OCR_VENDOR", lines: [{ quantity: 2, unitPrice: 120 }] });
    expect(saved.commands).toHaveLength(1);
    expect(saved.commands[0]).toMatchObject({ type: "save", entity: "purchase", data: { evidenceId: null } });
    await expect(page.getByRole("table", { name: "입고·구매 내역" })).toContainText("원본 미연결");
    await expect(page.locator("body")).toContainText("전체 운영자가 연결");
  });
}

test("spreadsheet receipt lines preserve different unit prices, create one item, and remain editable after saving", async ({ page }) => {
  await setup(page);
  await pastePurchase(page, "품명\t규격\t수량\t단가\t단위\nSYNTHETIC_SAME_SKU\tA\t1\t100\t개\nSYNTHETIC_SAME_SKU\tA\t1\t101\t개");
  await page.locator("#oi-confirm-purchase").check();
  await page.locator("#oi-purchase-form button[type=submit]").click();
  await expect(page.locator("#oi-purchase-form")).toHaveCount(0);
  const saved = await page.evaluate(() => { const f = (window as unknown as TestWindow).inventoryFixture; return { items: f.data.items.length, lines: f.data.purchases[0].data.lines }; });
  expect(saved.items).toBe(1);
  expect(saved.lines.map(line => line.unitPrice)).toEqual([100, 101]);
  expect(new Set(saved.lines.map(line => line.itemId)).size).toBe(1);
  await expect(page.getByRole("table", { name: "입고·구매 내역" })).toContainText("101원");
  await page.locator("[data-edit-purchase]").first().click();
  await page.locator('[data-line-field=quantity]').first().fill("2");
  await page.locator("#oi-confirm-purchase").check();
  await page.locator("#oi-purchase-form button[type=submit]").click();
  const revision = await page.evaluate(() => (window as unknown as TestWindow).inventoryFixture.data.purchases[0].revision);
  expect(revision).toBe(2);
  await page.locator('[data-oi-tab=items]').click();
  await expect(page.getByRole("table", { name: /재고·물품/ })).toContainText("3 / 0 개");
});

test("lost item acknowledgement is replayed with the same ID before purchase can commit", async ({ page }) => {
  await setup(page, { loseItem: true });
  await pastePurchase(page, "품명\t규격\t수량\t단가\t단위\nSYNTHETIC_LOST_ACK\tA\t2\t100\t개");
  await page.locator("#oi-confirm-purchase").check();
  await page.locator("#oi-purchase-form button[type=submit]").click();
  await expect(page.locator(".oi-gate")).toBeVisible();
  await expect(page.locator("#oi-retry-pending")).toBeVisible();
  await page.locator("#oi-refresh").click();
  await expect(page.locator("#oi-purchase-form")).toBeVisible();
  await page.locator("#oi-purchase-form button[type=submit]").click();
  await expect(page.locator("#oi-purchase-form")).toHaveCount(0);
  const result = await page.evaluate(() => { const f = (window as unknown as TestWindow).inventoryFixture; return { items: f.data.items.length, purchases: f.data.purchases.length, ids: f.calls.filter(call => call.command.type === "save" && call.command.entity === "item").map(call => call.requestId) }; });
  expect(result.items).toBe(1); expect(result.purchases).toBe(1); expect(result.ids).toHaveLength(2); expect(result.ids[0]).toBe(result.ids[1]);
});

test("A B A receipt retry reuses acknowledged A when middle B loses its acknowledgement", async ({ page }) => {
  await setup(page, { loseItem: true, loseItemAt: 2 });
  await pastePurchase(page, "품명\t규격\t수량\t단가\t단위\nSYNTHETIC_A\tA\t1\t100\t개\nSYNTHETIC_B\tB\t2\t200\t개\nSYNTHETIC_A\tA\t3\t101\t개");
  await page.locator("#oi-confirm-purchase").check();
  await page.locator("#oi-purchase-form button[type=submit]").click();
  await expect(page.locator(".oi-gate")).toBeVisible();
  await page.locator("#oi-refresh").click();
  await expect(page.locator("#oi-purchase-form")).toBeVisible();
  await page.locator("#oi-purchase-form button[type=submit]").click();
  await expect(page.locator("#oi-purchase-form")).toHaveCount(0);
  const saved = await page.evaluate(() => { const f = (window as unknown as TestWindow).inventoryFixture; return { items: f.data.items.map(item => ({ id: item.id, name: item.data.name })), purchases: f.data.purchases, calls: f.calls }; });
  expect(saved.items).toHaveLength(2);
  expect(saved.items.filter(item => item.name === "SYNTHETIC_A")).toHaveLength(1);
  expect(saved.purchases).toHaveLength(1);
  expect(saved.purchases[0].data.lines.map(line => line.unitPrice)).toEqual([100, 200, 101]);
  expect(saved.purchases[0].data.lines[0].itemId).toBe(saved.purchases[0].data.lines[2].itemId);
  const bId = saved.items.find(item => item.name === "SYNTHETIC_B")!.id;
  const bCalls = saved.calls.filter(call => call.command.type === "save" && call.command.entity === "item" && call.command.id === bId);
  expect(bCalls).toHaveLength(2);
  expect(bCalls[0].requestId).toBe(bCalls[1].requestId);
});

test("ambiguous scan values require correction and revocation drops files and late OCR results", async ({ page }) => {
  await setup(page, { holdOCR: true });
  await page.locator("#oi-new-purchase").click();
  await page.locator("#oi-receipt-file").setInputFiles({ name: "synthetic-scan.png", mimeType: "image/png", buffer: Buffer.from("synthetic test bytes") });
  await page.locator("#oi-run-ocr").click();
  await expect(page.locator(".oi-status")).toContainText("시험 인식");
  await page.evaluate(() => { const f = (window as unknown as TestWindow).inventoryFixture; f.state.phase = "denied"; f.state.snapshot = null; f.state.mutationOutcome = "access"; f.emit(); f.releaseOCR?.(); });
  await expect(page.locator(".oi-gate")).toBeVisible();
  await expect(page.locator("#oi-purchase-form")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("synthetic-scan.png");
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_SCAN_PRIVATE_TEXT");
  expect(await page.evaluate(() => (window as unknown as TestWindow).inventoryFixture.ui.hasPendingWork)).toBe(false);
});

test("product QR print is A4-friendly and a manual QR selects only a current project item", async ({ page }) => {
  await setup(page, { existing: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#oi-print").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as TestWindow).inventoryFixture.flags.printed)).toContain("SYNTHETIC_LOAN");
  const print = await page.evaluate(() => ({ text: (window as unknown as TestWindow).inventoryFixture.flags.printed, svgs: document.querySelectorAll(".oi-print-root svg").length }));
  expect(print.svgs).toBe(1); expect(print.text).toContain("현재 재고 5 개"); expect(print.text).not.toContain("SYNTHETIC_LEARNER");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.locator("#oi-new-movement").click();
  await page.locator("#oi-product-qr").fill("hwasun:item:" + itemId);
  await page.locator("#oi-use-qr").click();
  await expect(page.locator("#oi-movement-itemId")).toHaveValue(itemId);
  await page.locator("#oi-movement-learnerId").selectOption(learnerId);
  await page.locator("#oi-movement-reason").fill("시험 대여");
  await page.locator("#oi-movement-form button[type=submit]").click();
  await expect(page.locator("#oi-movement-form")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as TestWindow).inventoryFixture.data.movements.length)).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test("supported product camera selects an existing item and stops tracks on detection and private clear", async ({ page }) => {
  await setup(page, { existing: true });
  await page.evaluate(({ itemId }) => {
    const f = (window as unknown as TestWindow).inventoryFixture;
    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", { configurable: true, get() { return null; }, set() {} });
    HTMLMediaElement.prototype.play = async () => {};
    HTMLMediaElement.prototype.pause = () => {};
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { async getUserMedia() { return { getTracks: () => [{ stop() { f.flags.stopped++; } }] }; } } });
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class { async detect() { return [{ rawValue: "hwasun:item:" + itemId }]; } };
  }, { itemId });
  await page.locator("#oi-new-movement").click();
  await page.locator("#oi-camera-start").click();
  await expect(page.locator("#oi-movement-itemId")).toHaveValue(itemId);
  await expect.poll(() => page.evaluate(() => (window as unknown as TestWindow).inventoryFixture.flags.stopped)).toBe(1);
  await page.evaluate(() => { (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class { async detect() { return []; } }; });
  await page.locator("#oi-camera-start").click();
  await expect(page.locator("#oi-camera-video")).toBeVisible();
  await page.evaluate(() => (window as unknown as TestWindow).inventoryFixture.ui.clearPrivate());
  await expect(page.locator("#oi-camera-video")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as TestWindow).inventoryFixture.flags.stopped)).toBe(2);
});
