import { expect, test, type Page } from "@playwright/test";
import type { SmartInventoryPort, SmartInventoryWorkspace } from "../../src/smart-inventory-workspace";
import type { InventoryCommand, InventoryReceipt, InventorySnapshot } from "../../src/smart-inventory-types";
import { goToReceiptConfirmation, pasteInventoryEvidence } from "../document-support/open-inventory-evidence";
import type { InventoryLabelInput } from "../../src/inventory-label-pdf";
import type { OpsScope, OpsWorkspacePort } from "../../src/operations-types";

const project = "a1000000-0000-4000-8000-000000000001";
const item = "a2000000-0000-4000-8000-000000000001";
const recipient = "a3000000-0000-4000-8000-000000000001";
const token = "a4000000-0000-4000-8000-000000000001";
const itemQR = `hwasun:inventory:v1:item:${project}:${item}`;
const recipientQR = `hwasun:inventory:v1:recipient:${project}:${token}`;
type Harness = {
  workspace: SmartInventoryWorkspace; service: SmartInventoryPort; snapshot: InventorySnapshot;
  state: ReturnType<SmartInventoryPort["state"]>; scope: OpsScope | null; access: boolean;
  calls: { command: InventoryCommand; requestId: string }[]; pdfs: InventoryLabelInput[][];
  flags: { hold: boolean; uncertain: boolean; pdfError: boolean };
  connects: number; resumes: number; starts: number; stops: number;
  emit(): void; release?: () => void;
};
type HarnessWindow = Window & { inventoryHarness: Harness };

async function setup(page: Page) {
  await page.route("**/smart-inventory-harness", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html lang='ko'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>합성 재고 검사</title></head><body style='margin:12px;background:#f7f8f4'></body></html>" }));
  await page.goto("/smart-inventory-harness");
  await page.evaluate(async ({ project, item, recipient, token }) => {
    const path = "/src/smart-inventory-workspace.tsx";
    const { SmartInventoryWorkspace } = await import(/* @vite-ignore */ path);
    const actor = "a5000000-0000-4000-8000-000000000001", purchase = "a6000000-0000-4000-8000-000000000001";
    const record = <D,>(id: string, data: D, revision = 1) => ({ id, data, revision, updatedAt: "2026-11-12T00:00:00Z", updatedBy: actor });
    const stockItem = record(item, { name: "SYNTHETIC_용지", spec: "A4 80g", unit: "권", kind: "consumable" as const, location: "SYNTHETIC_선반", minimumQuantity: 2, active: true, notes: "" });
    const original = record(purchase, { date: "2026-11-11", vendor: "SYNTHETIC_거래처", documentType: "manual" as const, evidenceId: null, reference: "SYNTHETIC_원본", notes: "", lines: [{ itemId: item, quantity: 10, unitPrice: 1000 }] });
    const snapshot: InventorySnapshot = { contractVersion: "smart-inventory-1", projectId: project, actorId: actor, revision: 1, permissions: { read: true, write: true, recipients: true }, itemMetadata: [{ itemId: item, category: "사무용품" }], recipients: [{ id: recipient, name: "SYNTHETIC_수령인", institutionNumber: "HSL-SYNTHETIC-1", qrToken: token, qrRevision: 1 }], transactions: [{ entity: "purchase", record: original, voided: false, priceKnown: [true] }], events: [], operations: { contractVersion: "operations-ledger-1", projectId: project, role: "operator", programs: [], enrollments: [], learners: [record(recipient, { name: "SYNTHETIC_수령인", institutionNumber: "HSL-SYNTHETIC-1", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" })], items: [stockItem], purchases: [original], movements: [] } };
    snapshot.itemNumbers = [{ itemId: item, serial: 41, productCode: "TEST-000041" }];
    const state: Harness["state"] = { phase: "ready", snapshot: structuredClone(snapshot), busy: false, resolving: false, message: "합성 검증 원장", mutationOutcome: "none", pendingRequestId: null, lastReceipt: null, lastCheckedAt: Date.now() };
    const listeners = new Set<() => void>(), receipts = new Map<string, InventoryReceipt>();
    let frozen: { command: InventoryCommand; requestId: string } | null = null;
    const fixture = { snapshot, state, scope: { userId: actor, projectId: project }, access: true, calls: [], pdfs: [], flags: { hold: false, uncertain: false, pdfError: false }, connects: 0, resumes: 0, starts: 0, stops: 0 } as unknown as Harness;
    const emit = fixture.emit = () => listeners.forEach(listener => listener());
    function saved(command: InventoryCommand, requestId: string): InventoryReceipt {
      if (receipts.has(requestId)) return receipts.get(requestId)!;
      let id = "id" in command ? command.id : recipient, entity: InventoryReceipt["entity"] = "item", revision = 1;
      if (command.type === "receive") {
        for (const line of command.lines) if (line.item) {
          snapshot.operations.items.push(record(line.itemId, line.item));
          snapshot.itemMetadata.push({ itemId: line.itemId, category: line.category });
          const serial = snapshot.itemNumbers!.at(-1)!.serial + 1;
          snapshot.itemNumbers!.push({ itemId: line.itemId, serial, productCode: "TEST-" + String(serial).padStart(6, "0") });
        }
        const row = record(command.id, { date: command.date, vendor: command.vendor, documentType: command.documentType, evidenceId: command.evidenceId, reference: command.reference, notes: command.notes, lines: command.lines.map(line => ({ itemId: line.itemId, quantity: line.quantity, unitPrice: line.unitPrice ?? 0 })) });
        snapshot.operations.purchases.push(row); snapshot.transactions.push({ entity: "purchase", record: row, voided: false, priceKnown: command.lines.map(line => line.unitPrice !== null) }); entity = "purchase";
      } else if (command.type === "dispatch") {
        const row = record(command.id, { date: command.date, itemId: command.itemId, learnerId: recipient, kind: "issue" as const, quantity: command.quantity, reason: command.reason });
        snapshot.operations.movements.push(row); snapshot.transactions.push({ entity: "movement", record: row, voided: false }); entity = "movement";
      } else if (command.type === "cancel" || command.type === "correctQuantity") {
        const row = snapshot.transactions.find(row => row.entity === command.entity && row.record.id === command.id)!;
        entity = command.entity; revision = ++row.record.revision;
        if (command.type === "cancel") row.voided = true;
        else if (row.entity === "purchase") row.record.data.lines[command.lineIndex!].quantity = command.quantity;
        else row.record.data.quantity = command.quantity;
        snapshot.operations.purchases = snapshot.transactions.filter((row): row is Extract<typeof row, { entity: "purchase" }> => row.entity === "purchase" && !row.voided).map(row => row.record);
        snapshot.operations.movements = snapshot.transactions.filter((row): row is Extract<typeof row, { entity: "movement" }> => row.entity === "movement" && !row.voided).map(row => row.record);
      } else if (command.type === "setItemSupport") {
        const record = snapshot.operations.items.find(row => row.id === command.id);
        if (!record || !snapshot.itemSupports || command.expectedInventoryRevision !== snapshot.revision) {
          throw new Error("Support fixture revision mismatch");
        }
        revision = snapshot.revision + 1;
        snapshot.itemSupports = snapshot.itemSupports.filter(row => row.itemId !== command.id);
        if (command.support) snapshot.itemSupports.push({ itemId: command.id, support: command.support });
      } else if (command.type === "saveMovement") {
        const row = record(command.id, command.data); snapshot.operations.movements.push(row); snapshot.transactions.push({ entity: "movement", record: row, voided: false }); entity = "movement";
      }
      snapshot.revision++;
      const receipt: InventoryReceipt = { contractVersion: "smart-inventory-1", projectId: snapshot.projectId, actorId: actor, entity, id, revision, requestId, qrToken: null };
      receipts.set(requestId, receipt); return receipt;
    }
    const service: SmartInventoryPort = {
      state: () => structuredClone(state), subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
      connect(scope) { fixture.connects++; fixture.scope = scope; snapshot.projectId = scope.projectId; snapshot.operations.projectId = scope.projectId; state.phase = "ready"; state.snapshot = structuredClone(snapshot); state.lastCheckedAt = Date.now(); emit(); },
      suspend() { state.phase = "loading"; state.snapshot = null; state.lastCheckedAt = null; emit(); },
      disconnect() { frozen = null; state.phase = "disconnected"; state.snapshot = null; state.pendingRequestId = null; state.mutationOutcome = "none"; emit(); },
      pause() { state.lastCheckedAt = null; emit(); }, resume() { fixture.resumes++; state.lastCheckedAt = Date.now(); },
      async refresh() { state.phase = "ready"; state.snapshot = structuredClone(snapshot); emit(); return true; },
      async command(command, requestId = crypto.randomUUID()) {
        fixture.calls.push({ command: structuredClone(command), requestId }); state.busy = true; emit();
        if (fixture.flags.hold) { fixture.flags.hold = false; await new Promise<void>(resolve => { fixture.release = resolve; }); }
        const receipt = saved(command, requestId); state.busy = false;
        if (fixture.flags.uncertain) { fixture.flags.uncertain = false; frozen = { command: structuredClone(command), requestId }; state.phase = "unavailable"; state.snapshot = null; state.mutationOutcome = "uncertain"; state.pendingRequestId = requestId; state.message = "저장 결과 확인 필요"; emit(); return false; }
        frozen = null; state.phase = "ready"; state.snapshot = structuredClone(snapshot); state.mutationOutcome = "saved"; state.pendingRequestId = null; state.lastReceipt = receipt; state.message = "저장 확인"; emit(); return true;
      },
      async retry() { return frozen ? service.command(frozen.command, frozen.requestId) : false; },
      async resolve(value) { const code = value.split(":"); const kind = code[3]; return kind === "item" ? { contractVersion: "smart-inventory-1", projectId: snapshot.projectId, actorId: actor, kind: "item", item: structuredClone(snapshot.operations.items[0]), category: "사무용품", stock: snapshot.operations.purchases.reduce((sum, row) => sum + row.data.lines.filter(line => line.itemId === item).reduce((total, line) => total + line.quantity, 0), 0) - snapshot.operations.movements.reduce((sum, row) => sum + row.data.quantity, 0) } : { contractVersion: "smart-inventory-1", projectId: snapshot.projectId, actorId: actor, kind: "recipient", recipient: structuredClone(snapshot.recipients[0]) }; },
      get hasPendingWork() { return state.busy || !!state.pendingRequestId; },
    };
    const port: OpsWorkspacePort = { state: () => ({ phase: "disconnected", snapshot: null, busy: false, message: "Legacy route unused" }), subscribe: () => () => {}, refresh: async () => false, execute: async () => false };
    const root = document.createElement("section"); root.id = "operations-inventory"; root.className = "smart-inventory"; document.body.replaceChildren(root);
    const workspace = new SmartInventoryWorkspace(port, { smart: service, scope: () => fixture.scope, accessReady: () => fixture.access, ocr: { recognize: async () => ({ date: "2026-11-12", vendor: "SYNTHETIC_OCR", reference: "", rawText: "SYNTHETIC_PRIVATE_OCR", warnings: [], lines: [{ name: "SYNTHETIC_OCR물품", spec: "10mm", unit: "개", quantity: null, unitPrice: null, raw: "SYNTHETIC_PRIVATE_OCR" }] }) }, cameraFactory: () => ({ async start(_video: HTMLVideoElement, _decoded: (value: string) => void, status?: (value: { phase: "scanning"; message: string }) => void) { fixture.starts++; status?.({ phase: "scanning", message: "합성 카메라" }); }, stop() { fixture.stops++; } }), downloadLabels: async (labels: InventoryLabelInput[], options?: { signal?: AbortSignal }) => { if (fixture.flags.pdfError) throw new Error("SYNTHETIC_PDF_FAILURE"); if (!options?.signal?.aborted) fixture.pdfs.push(structuredClone(labels)); } });
    Object.assign(fixture, { workspace, service }); (window as unknown as HarnessWindow).inventoryHarness = fixture; workspace.mount(root);
  }, { project, item, recipient, token });
  await expect(page.locator("#si-tab-receive")).toBeVisible();
}
async function scan(page: Page, code: string, kind: "물품" | "수령인") {
  const input = page.getByLabel(kind === "물품" ? "물품 QR·바코드" : "수령인 카드 QR", { exact: true });
  if (!await input.isVisible()) await page.getByRole("button", { name: "스캐너·직접 입력", exact: true }).click();
  await input.fill(code);
  await page.getByRole("button", { name: kind === "물품" ? "물품 확인" : "배부 확정", exact: true }).click();
}

test("smart snapshot renders independently of the legacy port, with keyboard tabs and contained mobile table", async ({ page }) => {
  await setup(page);
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tablist", { name: "물품 업무", exact: true }).getByRole("tab")).toHaveText([
    "작업 홈", "재고 등록", "재고대장(현황)", "재고 인쇄(라벨링)", "QR 배부", "최근 입출고", "재고 검수", "발주 관리",
  ]);
  await page.locator("#si-tab-items").click();
  await expect(page.locator(".si-table-wrap")).toContainText("SYNTHETIC_용지");
  await page.locator("#si-tab-items").focus();
  await page.keyboard.press("End");
  await expect(page.locator("#si-tab-orders")).toBeFocused();
  await expect(page.locator("#si-tab-orders")).toHaveAttribute("aria-selected", "true");
  const orientation = await page.getByRole("tablist", { name: "물품 업무", exact: true }).getAttribute("aria-orientation");
  await page.keyboard.press(orientation === "vertical" ? "ArrowUp" : "ArrowLeft");
  await expect(page.locator("#si-tab-quarterly")).toBeFocused();
  await expect(page.locator("#si-tab-quarterly")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(page.locator("#si-tab-home")).toBeFocused();
  await page.screenshot({ path: "/tmp/smart-inventory-" + test.info().project.name + ".png", fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the workbench opens each named task and labels remain reachable from the stock register", async ({ page }) => {
  await setup(page);
  const home = page.getByRole("tab", { name: "작업 홈", exact: true });
  await expect(home).toHaveAttribute("aria-selected", "true");
  const actions = page.getByRole("region", { name: "작업 바로가기" });
  await expect(page.getByRole("heading", { name: "빠른 작업", exact: true })).toHaveCount(0);
  const shortcuts = ["재고 등록", "QR 배부", "재고대장(현황)", "재고 검수"];
  await expect(actions.getByRole("button").locator("strong")).toHaveText(shortcuts);
  const changes = page.getByRole("region", { name: "최근 변화" });
  await expect(changes.getByRole("region", { name: "입고 요약" })).toContainText("SYNTHETIC_용지");
  await expect(changes.getByRole("region", { name: "출고 요약" })).toContainText("출고 기록이 없습니다.");
  await expect(page.getByRole("region", { name: "재고 부족" })).toBeVisible();
  for (const name of shortcuts) {
    await actions.getByRole("button", { name }).click();
    await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
    await home.click();
  }
  await page.getByRole("tab", { name: "재고대장(현황)", exact: true }).click();
  await expect(page.getByRole("tab", { name: "조회", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "재고 인쇄(라벨링)", exact: true }).click();
  await expect(page.getByRole("tab", { name: "재고 인쇄(라벨링)", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("checkbox", { name: "SYNTHETIC_용지 라벨 선택" })).not.toBeChecked();
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls)).toEqual([]);
});

test("reviewed intake waits for atomic acknowledgement and keeps committed labels when PDF fails", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-receive").click();
  await expect(page.getByRole("button", { name: "문서 파일 선택", exact: true })).toBeVisible();
  await expect(page.locator("#oi-purchase-form")).toHaveCount(0);
  await pasteInventoryEvidence(page, "분류,물품명,규격,수량,취득일,단위,단가\n사무용품,SYNTHETIC_가위,20cm,3,2026-11-12,개,\n소모품,SYNTHETIC_테이프,10mm,2,2026-11-12,개,500");

  await expect(page.locator(".si-receipt-line")).toHaveCount(2);
  await goToReceiptConfirmation(page);
  await expect(page.getByRole("button", { name: "등록 · QR 라벨 받기" })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls)).toEqual([]);
  await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; h.flags.hold = true; h.flags.pdfError = true; });
  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls.length)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.pdfs)).toEqual([]);
  await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.release?.());
  await expect(page.locator("#si-notice")).toContainText("입고는 저장됐지만 PDF를 받지 못했습니다");
  const call = await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls[0].command);
  expect(call).toMatchObject({ type: "receive", date: "2026-11-12", lines: [{ quantity: 3, unitPrice: null }, { quantity: 2, unitPrice: 500 }] });
  await page.evaluate(() => { (window as unknown as HarnessWindow).inventoryHarness.flags.pdfError = false; });
  await page.locator("#si-receipt-rack-pdf").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.pdfs.length)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls.length)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.pdfs[0].map(label => ({ quantity: label.quantity, acquiredOn: label.acquiredOn })))).toEqual([{ quantity: 3, acquiredOn: "2026-11-12" }, { quantity: 2, acquiredOn: "2026-11-12" }]);
  const numbers = () => page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.pdfs.at(-1)!.map(label => [label.serial, label.productCode]));
  expect(await numbers()).toEqual([[42, "TEST-000042"], [43, "TEST-000043"]]);
  await page.locator("#si-tab-items").click();
  const row = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /SYNTHETIC_테이프/ }) });
  await expect(row.locator('[data-sheet-column="serial"]')).toHaveText("43");
  await expect(row.locator('[data-sheet-column="productCode"]')).toHaveCount(0);
  await page.locator("#si-items-columns").click();
  await expect(row.locator('[data-sheet-column="productCode"]')).toHaveText("TEST-000043");
  await expect(row.getByRole("checkbox")).toBeChecked();
  await page.getByRole("checkbox", { name: "SYNTHETIC_가위 라벨 선택" }).uncheck();
  await page.getByRole("button", { name: /출력 대상 확인/ }).click();
  await page.locator("#si-selected-product-pdf").click();
  await expect.poll(numbers).toEqual([[43, "TEST-000043"]]);
});

test("label review keeps selected items across filters and issues the matching PDF without changing stock", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-items").click();
  const review = page.getByRole("button", { name: /출력 대상 확인/ });
  await expect(review).toBeDisabled();
  const panel = page.locator("#si-panel-items");
  const filters = panel.getByRole("button", { name: /필터·정렬/ });
  await filters.click();
  await panel.getByRole("combobox", { name: "정렬", exact: true }).selectOption("name-asc");
  await filters.click();
  await expect(filters).toContainText("적용 중");
  await panel.getByRole("rowheader", { name: "SYNTHETIC_용지" }).locator("label").click();
  const selectedItem = panel.getByRole("checkbox", { name: "SYNTHETIC_용지 라벨 선택" });
  await expect(selectedItem).toBeChecked();
  await selectedItem.uncheck();
  await page.getByRole("button", { name: "검색 결과 모두 선택" }).click();
  await page.locator("#oi-search").fill("다른 물품");
  await review.click();
  const dialog = page.getByRole("dialog", { name: "라벨 출력 대상 확인" });
  const row = dialog.getByRole("row").filter({ hasText: "SYNTHETIC_용지" });
  await expect(row).toContainText("41");
  await expect(row).toContainText("10 권");
  await dialog.locator("#oi-print").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.pdfs.length)).toBe(1);
  const result = await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    return { ids: h.pdfs[0].map(label => label.itemId), writes: h.calls.length };
  });
  expect(result).toEqual({ ids: [item], writes: 0 });
  await row.getByRole("button", { name: /출력에서 제외/ }).click();
  await expect(dialog.locator("#oi-print")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("#oi-search")).toBeFocused();
  await expect(review).toBeDisabled();
});

test("product sheets are optional and a new institution starts with rack-only printing", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-items").click();
  const option = page.locator("#si-selected-product-option");
  const review = page.getByRole("button", { name: /출력 대상 확인/ });
  const pick = page.getByRole("checkbox", { name: /라벨 선택$/ }).first();
  await pick.check();
  await review.click();
  await expect(option).not.toBeChecked();
  await option.check();
  await page.keyboard.press("Escape");
  await page.locator("#si-tab-receive").click();
  await pasteInventoryEvidence(page, "분류,물품명,규격,수량,취득일,단위,단가\n사무용품,합성 가위,20cm,3,2026-11-12,개,500");
  await goToReceiptConfirmation(page);
  await expect(page.locator("#si-receive-product-option")).toBeChecked();
  await page.evaluate(() => {
    const fixture = (window as unknown as HarnessWindow).inventoryHarness;
    fixture.scope = { ...fixture.scope!, projectId: "a1000000-0000-4000-8000-000000000002" };
    fixture.workspace.refreshPermissions();
  });
  await page.locator("#si-tab-items").click();
  await pick.check();
  await review.click();
  await expect(option).not.toBeChecked();
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls)).toEqual([]);
});

test("private OCR draft hides during same-scope recheck, restores, then purges on a real project change", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-receive").click();
  await page.locator("#oi-receipt-file").setInputFiles({ name: "SYNTHETIC_PRIVATE_RECEIPT.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71]) });
  await expect(page.getByLabel("물품명", { exact: true })).toHaveValue("SYNTHETIC_OCR물품");
  await page.getByLabel("물품명", { exact: true }).fill("SYNTHETIC_PRIVATE_DRAFT");
  await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; h.access = false; h.workspace.refreshPermissions(); });
  await expect(page.locator(".si-gate")).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain("SYNTHETIC_PRIVATE");
  const connects = await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.connects);
  await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.workspace.refreshPermissions());
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.connects)).toBe(connects);
  await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; h.access = true; h.workspace.refreshPermissions(); });
  await expect(page.getByLabel("물품명", { exact: true })).toHaveValue("SYNTHETIC_PRIVATE_DRAFT");
  await expect(page.locator("#si-panel-receive")).toContainText("SYNTHETIC_PRIVATE_RECEIPT.png");
  await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; h.scope = { ...h.scope!, projectId: "a1000000-0000-4000-8000-000000000002" }; h.workspace.refreshPermissions(); });
  await page.locator("#si-tab-receive").click();
  await expect(page.getByRole("button", { name: "문서 파일 선택", exact: true })).toBeVisible();
  await expect(page.getByLabel("물품명", { exact: true })).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toContain("SYNTHETIC_PRIVATE");
});

test("item-to-recipient scan freezes one uncertain dispatch through recheck and retries the same request", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-scan").click();
  await scan(page, itemQR.replace(project, "a1000000-0000-4000-8000-000000000002"), "물품");
  await expect(page.locator("#si-notice")).toContainText("다른 프로젝트");
  await scan(page, itemQR, "물품");
  await expect(page.locator(".si-live-stock")).toContainText("10");
  await page.locator("#si-dispatch-quantity").fill("3");
  await page.getByRole("button", { name: "수령인 스캔으로 배부 확정" }).click();
  await page.evaluate(() => { (window as unknown as HarnessWindow).inventoryHarness.flags.uncertain = true; });
  await scan(page, recipientQR, "수령인");
  await expect(page.locator(".si-gate")).toBeVisible();
  await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; h.access = false; h.workspace.refreshPermissions(); h.access = true; h.workspace.refreshPermissions(); });
  await expect(page.getByRole("button", { name: "같은 요청 결과 다시 확인" })).toBeVisible();
  await page.getByRole("button", { name: "같은 요청 결과 다시 확인" }).click();
  await expect(page.locator(".si-done")).toContainText("배부 완료");
  const calls = await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls);
  expect(calls).toHaveLength(2); expect(calls[0]).toEqual(calls[1]);
  expect(calls[0].command).toMatchObject({ type: "dispatch", itemId: item, recipientToken: token, quantity: 3 });
  await page.getByRole("button", { name: "방금 배부 취소·재고 원복" }).click();
  await expect(page.locator(".si-done")).toContainText("배부 취소·재고 원복 완료");
  await page.locator("#si-tab-items").click();
  await expect(page.locator(".si-table-wrap")).toContainText("10 권");
});

test("off-route permission refresh never resumes inventory and read-only permission disables writes", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-scan").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.starts)).toBe(1);
  await page.getByRole("button", { name: "카메라 닫기", exact: true }).click();
  await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    h.access = false;
    h.workspace.refreshPermissions();
  });
  await expect(page.locator("#si-panel-scan")).toHaveCount(0);
  await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    h.access = true;
    h.workspace.refreshPermissions();
  });
  await expect(page.getByRole("button", { name: "카메라 열기", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.starts)).toBe(1);
  await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; h.workspace.leave(); });
  const before = await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; return { connects: h.connects, resumes: h.resumes }; });
  await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.workspace.refreshPermissions());
  expect(await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; return { connects: h.connects, resumes: h.resumes }; })).toEqual(before);
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.stops)).toBeGreaterThan(0);
  await page.evaluate(() => { const h = (window as unknown as HarnessWindow).inventoryHarness; h.snapshot.permissions.write = false; h.state.snapshot = structuredClone(h.snapshot); h.workspace.mount(document.querySelector("#operations-inventory")!); });
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await page.locator("#si-tab-scan").click();
  await expect(page.locator("#si-panel-scan")).toContainText("물품 수정과 수령인 확인 권한");
  await expect(page.locator("#smart-inventory-camera")).not.toBeVisible();
  await expect(page.getByRole("button", { name: "수령인 QR 발급·인쇄" })).toHaveCount(0);
  await page.locator("#si-tab-items").click();
  await expect(page.locator("#oi-new-item")).toBeDisabled();
});

test("recipient access revoked on the stock tab clears a completed scan and aborts an open recipient PDF", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-scan").click();
  await scan(page, itemQR, "물품");
  await page.getByRole("button", { name: "수령인 스캔으로 배부 확정" }).click();
  await scan(page, recipientQR, "수령인");
  await expect(page.locator(".si-done")).toContainText("SYNTHETIC_수령인");
  await page.getByRole("button", { name: "수령인 QR 발급·인쇄", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "수령인 QR 발급·인쇄", exact: true });
  await expect(panel).toBeVisible();
  await page.getByLabel("수령인 찾기").fill("SYNTHETIC_수령인");
  await page.evaluate(() => {
    const { workspace } = (window as unknown as HarnessWindow).inventoryHarness;
    workspace.options.downloadRecipient = async (_recipient, options) => {
      await new Promise<void>(resolve => options?.signal?.addEventListener("abort", () => {
        document.body.dataset.recipientPdf = "aborted";
        resolve();
      }, { once: true }));
    };
  });
  await panel.getByRole("button", { name: "QR 인쇄", exact: true }).click();
  await panel.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.locator("#si-tab-stock").click();
  await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    h.snapshot.permissions.recipients = false;
    h.snapshot.recipients = [];
    h.state.snapshot = structuredClone(h.snapshot);
    h.emit();
  });
  await expect(page.locator("body")).toHaveAttribute("data-recipient-pdf", "aborted");
  await page.locator("#si-tab-scan").click();
  await expect(page.locator(".si-done")).toHaveCount(0);
  await expect(page.locator("#si-panel-scan")).toContainText("물품 수정과 수령인 확인 권한");
  await expect(page.locator("#smart-inventory-camera")).not.toBeVisible();
  await expect(page.getByRole("button", { name: "수령인 QR 발급·인쇄" })).toHaveCount(0);
  expect(await page.evaluate(() => {
    const { scan, recipientSearch } = (window as unknown as HarnessWindow).inventoryHarness.workspace.ui;
    return [scan.recipient, scan.stage, recipientSearch];
  })).toEqual([null, "item", ""]);
});

test("a refresh racing recipient resolution invites a rescan without an extra dispatch", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-scan").click();
  await scan(page, itemQR, "물품");
  await page.getByRole("button", { name: "수령인 스캔으로 배부 확정" }).click();
  await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    const resolve = h.service.resolve.bind(h.service);
    h.service.resolve = async (...args) => {
      const value = await resolve(...args);
      h.service.resolve = resolve;
      h.state.busy = true;
      h.emit();
      return value;
    };
  });
  await scan(page, recipientQR, "수령인");
  await expect(page.locator("#si-notice")).toContainText("같은 QR을 다시 스캔");
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls.length)).toBe(0);
  await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    h.state.busy = false;
    h.emit();
  });
  await scan(page, recipientQR, "수령인");
  await expect(page.locator(".si-done")).toContainText("배부 완료");
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls.length)).toBe(1);
});

test("restocking a saved item keeps the original item and never writes until confirmed", async ({ page }) => {
  await setup(page);
  await page.getByRole("tab", { name: "재고대장(현황)", exact: true }).click();
  const openItem = async () => {
    await page.getByRole("tab", { name: "수정", exact: true }).click();
    await page.locator(".si-stock-item > summary").filter({ hasText: "SYNTHETIC_용지" }).click();
  };
  const restock = page.getByRole("button", { name: "이 물품 재입고", exact: true });
  await openItem();
  await restock.click();
  await expect(page.locator("#si-tab-receive")).toHaveAttribute("aria-selected", "true");

  const line = page.locator(".si-receipt-line");
  const quantity = line.getByLabel("수량", { exact: true });
  const date = page.locator("#oi-purchase-date");
  const next = page.getByRole("button", { name: "확인할 칸으로", exact: true });
  await expect(line).toHaveCount(1);
  await expect(quantity).toBeFocused();
  await line.locator(".si-receipt-toggle").click();
  await expect(line.getByRole("combobox", { name: "등록 물품 연결", exact: true })).toHaveValue(item);
  await expect(line.locator(".si-restock-facts")).toContainText("SYNTHETIC_용지");
  await expect(line.locator(".si-restock-facts")).toContainText("SYNTHETIC_선반");
  await expect(line.getByRole("textbox", { name: "물품명", exact: true })).toHaveCount(0);
  await page.locator("#si-receipt-columns").click();
  await expect(line.getByLabel("구분(분류)", { exact: true })).toHaveValue("사무용품");
  await expect(line.getByLabel("단가(선택)", { exact: true })).toHaveValue("");
  await expect(quantity).toHaveValue("");
  await expect(date).toHaveValue("");
  await next.click();
  await expect(date).toBeFocused();
  await date.fill("2026-11-18");
  await next.click();
  await expect(quantity).toBeFocused();
  await quantity.fill("4");
  await expect(next).toHaveCount(0);

  await page.locator("#si-tab-stock").click();
  await openItem();
  await restock.click();
  await expect(line).toHaveCount(1);
  await expect(quantity).toHaveValue("4");
  await expect(date).toHaveValue("2026-11-18");
  await goToReceiptConfirmation(page);
  await expect(page.locator("#oi-purchase-confirm")).not.toBeChecked();
  expect(await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    return { calls: h.calls.length, items: h.snapshot.operations.items.length, purchases: h.snapshot.operations.purchases.length };
  })).toEqual({ calls: 0, items: 1, purchases: 1 });

  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true }).click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  const calls = await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls);
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toMatchObject({
    type: "receive", date: "2026-11-18",
    lines: [{ itemId: item, item: null, expectedItemRevision: 1, quantity: 4, unitPrice: null }],
  });
  const saved = page.getByRole("row").filter({ hasText: "SYNTHETIC_용지" });
  await expect(saved).toHaveCount(1);
  await expect(saved).toContainText("14 권");
});

test("restocking asks before extending an unrelated manual draft and preserves its entries", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-receive").click();
  await pasteInventoryEvidence(page, "물품명\t수량\n합성 초안\t1");
  const lines = page.locator(".si-receipt-line");
  await lines.first().getByLabel("물품명", { exact: true }).fill("합성 신규 품목");
  await lines.first().getByLabel("수량", { exact: true }).fill("7");
  await page.locator("#oi-purchase-vendor").fill("합성 거래처");
  await page.locator("#si-tab-stock").click();
  await page.getByRole("tab", { name: "수정", exact: true }).click();
  await page.locator(".si-stock-item > summary").filter({ hasText: "SYNTHETIC_용지" }).click();
  const restock = page.getByRole("button", { name: "이 물품 재입고", exact: true });
  page.once("dialog", dialog => dialog.dismiss());
  await restock.click();
  await expect(page.locator("#si-tab-stock")).toHaveAttribute("aria-selected", "true");
  page.once("dialog", dialog => dialog.accept());
  await restock.click();
  await expect(lines).toHaveCount(2);
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("합성 거래처");
  await expect(lines.first().getByLabel("물품명", { exact: true })).toHaveValue("합성 신규 품목");
  await expect(lines.first().getByLabel("수량", { exact: true })).toHaveValue("7");
  await expect(lines.last().getByLabel("수량", { exact: true })).toBeFocused();
  await lines.last().locator(".si-receipt-toggle").click();
  await expect(lines.last().getByRole("combobox", { name: "등록 물품 연결", exact: true })).toHaveValue(item);
  await expect(lines.last().getByLabel("수량", { exact: true })).toHaveValue("");
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls)).toEqual([]);
});


test("restocking reuses a blank line in a draft with only its receipt date and vendor", async ({ page }) => {
  await setup(page);
  await page.locator("#si-tab-receive").click();
  await pasteInventoryEvidence(page, "물품명\t수량\n합성 제외할 품목\t1");
  await page.locator("#oi-purchase-lines").click();
  await page.locator(".si-receipt-toggle").first().click();
  await page.getByRole("button", { name: "1행 삭제", exact: true }).click();
  await page.locator("#oi-purchase-date").fill("2026-11-18");
  await page.locator("#oi-purchase-vendor").fill("합성 납품처");
  await page.locator("#si-tab-stock").click();
  await page.getByRole("tab", { name: "수정", exact: true }).click();
  await page.locator(".si-stock-item > summary").filter({ hasText: "SYNTHETIC_용지" }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "이 물품 재입고", exact: true }).click();
  const lines = page.locator(".si-receipt-line");
  await expect(lines).toHaveCount(1);
  await expect(lines.getByRole("spinbutton", { name: "수량", exact: true })).toBeFocused();
  await lines.locator(".si-receipt-toggle").click();
  await expect(lines.getByRole("combobox", { name: "등록 물품 연결", exact: true })).toHaveValue(item);
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2026-11-18");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("합성 납품처");
  expect(await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls)).toEqual([]);
});

test("linked names are edited only after explicitly unlinking from the existing inventory item", async ({ page }) => {
  await setup(page);
  await page.getByRole("tab", { name: "재고대장(현황)", exact: true }).click();
  await page.getByRole("tab", { name: "수정", exact: true }).click();
  await page.locator(".si-stock-item > summary").filter({ hasText: "SYNTHETIC_용지" }).click();
  await page.getByRole("button", { name: "이 물품 재입고", exact: true }).click();
  const row = page.locator(".si-receipt-line").first();
  const linkedName = row.getByRole("rowheader");
  await expect(linkedName.locator(".si-sheet-linked-name")).toHaveText("SYNTHETIC_용지");
  await expect(linkedName.getByRole("textbox")).toHaveCount(0);
  await expect(linkedName.getByRole("button", { name: "1번 물품명 스캔" })).toHaveCount(0);
  await row.locator(".si-receipt-toggle").click();
  await row.getByRole("button", { name: "연결 해제 후 품명 수정", exact: true }).click();
  const name = row.getByRole("textbox", { name: "물품명", exact: true });
  await expect(name).toBeFocused(); await name.fill("합성 신규 품목");
  await expect(row.getByRole("combobox", { name: "등록 물품 연결", exact: true })).toHaveValue("");
  const snapshot = await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    return { original: h.snapshot.operations.items[0].data.name, commands: h.calls.length };
  });
  expect(snapshot).toEqual({ original: "SYNTHETIC_용지", commands: 0 });
});

test("stock support can be assigned, found by issuer, changed and cleared without stock movements", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const h = (window as unknown as HarnessWindow).inventoryHarness;
    h.snapshot.itemSupports = [];
    h.state.snapshot = structuredClone(h.snapshot);
    h.emit();
  });
  await page.getByRole("tab", { name: "재고대장(현황)", exact: true }).click();
  await page.locator("#si-edit-stock").click();
  const row = page.locator(`[data-item-id="${item}"]`);
  const name = row.locator(".si-stock-item > summary");
  const form = row.getByRole("form", { name: "지원 정보", exact: true });
  const checkbox = form.getByRole("checkbox", { name: "지원물품", exact: true });
  const select = form.getByRole("combobox", { name: "지원처", exact: true });
  const save = form.getByRole("button", { name: "지원 정보 저장", exact: true });

  if (!await form.isVisible()) await name.click();
  await checkbox.check();
  await expect(select).toBeVisible();
  await select.selectOption("educationOffice");
  await save.click();
  await expect(name).toContainText("교육청 지원");

  await page.getByRole("button", { name: "지원물품", exact: true }).click();
  const query = page.getByLabel("물품 찾기", { exact: true });
  await query.fill("교육청");
  await expect(name).toContainText("SYNTHETIC_용지");
  await query.clear();

  if (!await form.isVisible()) await name.click();
  await select.selectOption("other");
  await form.getByLabel("지원기관명", { exact: true }).fill("합성 지역기관");
  await save.click();
  await expect(name).toContainText("합성 지역기관 지원");
  await query.fill("합성 지역기관");
  await expect(row).toBeVisible();
  await query.clear();

  if (!await form.isVisible()) await name.click();
  await checkbox.uncheck();
  await save.click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "전체 목록", exact: true }).click();
  await expect(name).toContainText("SYNTHETIC_용지");
  await expect(name).not.toContainText("지원");
  await expect(row.locator(".si-stock-item-qty")).toHaveText("10 권");
  const commands = await page.evaluate(() => (window as unknown as HarnessWindow).inventoryHarness.calls.map(({ command }) => command));
  expect(commands).toEqual([
    { type: "setItemSupport", id: item, expectedInventoryRevision: 1, support: { kind: "educationOffice" } },
    { type: "setItemSupport", id: item, expectedInventoryRevision: 2, support: { kind: "other", name: "합성 지역기관" } },
    { type: "setItemSupport", id: item, expectedInventoryRevision: 3, support: null },
  ]);
});
