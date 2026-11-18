import { expect, test, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence as setup } from "../document-support/open-inventory-evidence";
import { syntheticStatementPdf, syntheticStatementXlsx } from "../document-support/inventory-evidence-fixtures";

const project = "b1000000-0000-4000-8000-000000000001";
const evidence = "b3000000-0000-4000-8000-000000000001";
const otherProject = "b1000000-0000-4000-8000-000000000002";
type Payload = { name: string; mimeType: string; buffer: Buffer };
const csv = (name = "synthetic.csv", item = "SYNTHETIC_CSV_ITEM"): Payload => ({
  name, mimeType: "text/csv",
  buffer: Buffer.from(`분류,물품명,규격,단위,수량,단가,취득일,거래처\n사무용품,${item},A4,개,2,750,2031-04-09,SYNTHETIC_CSV_VENDOR\n`),
});
const xlsx = (): Payload => ({ name: "synthetic.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(syntheticStatementXlsx()) });
const png = (): Payload => ({ name: "synthetic.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3sAAAAASUVORK5CYII=", "base64") });

async function drop(page: Page, files: Payload[]) {
  return page.evaluate(values => {
    const transfer = new DataTransfer();
    for (const value of values) transfer.items.add(new File([new Uint8Array(value.bytes)], value.name, { type: value.mimeType, lastModified: 1933459200000 }));
    const zone = document.querySelector("#si-evidence-dropzone")!;
    zone.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }); zone.dispatchEvent(event); return event.defaultPrevented;
  }, files.map(file => ({ name: file.name, mimeType: file.mimeType, bytes: [...file.buffer] })));
}
const fileButton = (page: Page, filename: string) => page.getByRole("button", { name: filename + " 문서 선택", exact: true });
const waitForEvidence = async (page: Page) => {
  await expect.poll(() => page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; return !h.workspace.ui.localBusy && h.workspace.ui.documents.every(row => row.status !== "queued" && row.status !== "reading"); })).toBe(true);
};
const bodyField = (page: Page, name: string) => page.locator(".si-receipt-line").getByRole("textbox", { name, exact: true });

test("read-only inventory access can prepare and edit evidence but cannot register stock or create saved QR labels", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; h.snapshot.permissions.write = false; h.state.snapshot!.permissions.write = false; h.emit(); });
  await expect(page.locator("#oi-receipt-file")).toBeEnabled();
  await expect(page.locator("#si-quick-open")).toBeDisabled();
  await page.locator("#oi-receipt-file").setInputFiles(csv("read-only.csv", "SYNTHETIC_READ_ONLY_ITEM"));
  await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_READ_ONLY_ITEM");
  await bodyField(page, "물품명").fill("SYNTHETIC_READ_ONLY_REVIEW");
  await expect(page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })).toBeDisabled();
  const result = await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; return { reads: h.reads, commands: h.calls, uploads: h.uploads, labels: h.pdfs }; });
  expect(result).toEqual({ reads: ["read-only.csv"], commands: [], uploads: [], labels: [] });
});

test("automatic preparation proposes editable categories and units while missing source quantities stay unregistered", async ({ page }) => {
  await setup(page);
  await page.locator("#oi-receipt-file").setInputFiles({ name: "classify.csv", mimeType: "text/csv", buffer: Buffer.from("물품명,규격,수량,단가,취득일,거래처\n합성 물티슈,80매,2,1000,2031-04-09,SYNTHETIC_VENDOR\nSYNTHETIC_UNKNOWN_ITEM,,,,2031-04-09,SYNTHETIC_VENDOR\n") });
  await waitForEvidence(page);
  const rows = page.locator(".si-receipt-line");
  await expect(rows).toHaveCount(2);
  await rows.nth(0).locator(".si-receipt-toggle").click();
  await expect(rows.nth(0).getByRole("textbox", { name: "구분(분류)", exact: true })).toHaveValue("위생·청소용품");
  await rows.nth(1).locator(".si-receipt-toggle").click();
  await expect(rows.nth(1).getByRole("textbox", { name: "구분(분류)", exact: true })).toHaveValue("기타");
  await expect(rows.nth(1).getByRole("textbox", { name: "단위", exact: true })).toHaveValue("개");
  await expect(rows.nth(1).getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("");
  await expect(rows.nth(1).getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue("");
  await rows.nth(0).locator(".si-receipt-toggle").click();
  await rows.nth(0).getByRole("textbox", { name: "구분(분류)", exact: true }).fill("기관 확인 분류");
  await expect(rows.nth(0).getByRole("textbox", { name: "구분(분류)", exact: true })).toHaveValue("기관 확인 분류");
  expect(await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; return { commands: h.calls, uploads: h.uploads, labels: h.pdfs, originalQuantity: h.previews[0].lines[1].quantity }; })).toEqual({ commands: [], uploads: [], labels: [], originalQuantity: null });
});

test("a chooser result arriving during the same-account recheck is queued then read without another file selection", async ({ page }) => {
  await setup(page);
  const original = csv("recheck.csv", "SYNTHETIC_RECHECK_ITEM");
  await page.evaluate(value => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.access = false; h.workspace.refreshPermissions();
    h.workspace.chooseFiles([new File([new Uint8Array(value.bytes)], value.name, { type: value.mimeType })]);
  }, { name: original.name, mimeType: original.mimeType, bytes: [...original.buffer] });
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents.map(row => row.file.name))).toEqual(["recheck.csv"]);
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_RECHECK_ITEM");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
  await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; h.access = true; h.workspace.refreshPermissions(); });
  await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_RECHECK_ITEM");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.reads)).toEqual(["recheck.csv"]);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.uploads)).toEqual([]);
});

test("chooser accepts real XLSX and CSV bytes while per-document edits and duplicate protection keep intake uncommitted", async ({ page }) => {
  await setup(page);
  await page.locator("#oi-receipt-file").setInputFiles([xlsx(), csv()]);
  await expect(fileButton(page, "synthetic.xlsx")).toBeVisible(); await expect(fileButton(page, "synthetic.csv")).toBeVisible();
  await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_XLSX_ITEM");
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-09");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("SYNTHETIC_VENDOR");
  await expect(page.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("2");
  await expect(page.getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue("1250");
  await bodyField(page, "물품명").fill("SYNTHETIC_EDITED_XLSX");
  await fileButton(page, "synthetic.csv").click(); await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_CSV_ITEM");
  await fileButton(page, "synthetic.xlsx").click(); await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_EDITED_XLSX");
  await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness, transfer = new DataTransfer(); transfer.items.add(h.workspace.ui.documents[0].file); document.querySelector("#si-evidence-dropzone")!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })); });
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents.length)).toBe(2);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.uploads)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.snapshot.operations.purchases)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("dropped text PDF and image use the same review pipeline without navigating or receiving stock", async ({ page }) => {
  await setup(page);
  const pdf: Payload = { name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
  expect(await drop(page, [pdf, png()])).toBe(true);
  await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_PDF_ITEM");
  await expect(page.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("3");
  await expect(page.getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue("1200");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.previews[0].lines[0].evidence?.lineAmount)).toBe(3600);
  await fileButton(page, "synthetic.png").click(); await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_IMAGE_ITEM");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.ocrCalls)).toEqual(["synthetic.png"]);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
  expect(new URL(page.url()).pathname).toBe("/inventory-evidence-harness");
});

test("reviewed worksheet preserves its original evidence and freezes one uncertain atomic receipt until same-request retry", async ({ page }) => {
  await setup(page);
  await page.screenshot({ path: test.info().outputPath("evidence-first-empty.png"), fullPage: true });
  const original = xlsx();
  await page.locator("#oi-receipt-file").setInputFiles([original, csv()]); await waitForEvidence(page);
  await page.locator(".si-receipt-toggle").first().click();
  await bodyField(page, "구분(분류)").fill("사무용품");
  await page.getByRole("spinbutton", { name: "수량", exact: true }).fill("3");
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.uncertain = true; });
  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true }).click();
  const retry = page.getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true });
  await expect(retry).toBeEnabled();
  await expect(page.locator("#oi-receipt-file:enabled")).toHaveCount(0);
  const first = await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls[0]);
  expect(first.command).toMatchObject({ type: "receive", date: "2031-04-09", vendor: "SYNTHETIC_VENDOR", documentType: "statement", evidenceId: evidence, lines: [{ quantity: 3, unitPrice: 1250, category: "사무용품" }] });
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.uploads.map(x => ({ name: x.name, bytes: x.bytes })))).toEqual([{ name: original.name, bytes: [...original.buffer] }]);
  await retry.click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  const result = await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; return { calls: h.calls, uploads: h.uploads.length, purchases: h.snapshot.operations.purchases.length, labels: h.pdfs }; });
  expect(result.calls).toHaveLength(2); expect(result.calls[0]).toEqual(result.calls[1]); expect(result.uploads).toBe(1); expect(result.purchases).toBe(1); expect(result.labels[0][0].quantity).toBe(3);
  expect(result.labels[0][0]).toMatchObject({ projectId: project, itemId: first.command.type === "receive" ? first.command.lines[0].itemId : "", name: "SYNTHETIC_XLSX_ITEM", spec: "A4", acquiredOn: "2031-04-09" });
  expect(result.labels[0][0].label).toEqual({ kind: "qr", value: `hwasun:inventory:v1:item:${project}:${first.command.type === "receive" ? first.command.lines[0].itemId : ""}` });
  await page.locator("#si-tab-receive").click(); await fileButton(page, "synthetic.csv").click(); await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_CSV_ITEM");
});

test("cancel and scope revocation discard late reader results and private queued drafts", async ({ page }) => {
  await setup(page); await drop(page, [csv("private.csv", "SYNTHETIC_PRIVATE_DRAFT")]); await waitForEvidence(page);
  await bodyField(page, "물품명").fill("SYNTHETIC_PRIVATE_EDIT");
  await drop(page, [png()]); await fileButton(page, "synthetic.png").click();
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.holdReader = true; });
  await page.locator("#oi-run-ocr").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.releases.length)).toBe(1);
  await page.locator("#si-cancel-evidence").click();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.signals.at(-1)?.aborted)).toBe(true);
  await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; h.releases.shift()?.(); });
  await fileButton(page, "private.csv").click(); await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_PRIVATE_EDIT");
  await fileButton(page, "synthetic.png").click();
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.holdReader = true; });
  await page.locator("#oi-run-ocr").click(); await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.releases.length)).toBe(1);
  await page.evaluate(otherProject => { const h = (window as unknown as EvidenceWindow).evidenceHarness; h.scope = { userId: h.scope!.userId, projectId: otherProject }; h.workspace.refreshPermissions(); h.releases.shift()?.(); }, otherProject);
  await page.locator("#si-tab-receive").click();
  await page.getByRole("button", { name: "수기 입력 초안", exact: true }).click();
  await expect(bodyField(page, "물품명")).toHaveValue("");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents)).toEqual([]);
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE");
  await drop(page, [csv("denied.csv", "SYNTHETIC_DENIED_PRIVATE")]); await waitForEvidence(page);
  await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; h.state.phase = "denied"; h.state.snapshot = null; h.emit(); });
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_DENIED_PRIVATE");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents)).toEqual([]);
});

test("invalid formats, file budgets and oversized proposals produce explicit errors without losing or partially receiving rows", async ({ page }) => {
  await setup(page);
  await drop(page, [{ name: "bad.pdf", mimeType: "application/pdf", buffer: Buffer.from("NOT_A_PDF") }]); await waitForEvidence(page);
  expect(await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; return { status: h.workspace.ui.documents[0].status, previews: h.previews.length, error: h.workspace.ui.error }; })).toEqual({ status: "error", previews: 0, error: true });
  await drop(page, [{ name: "legacy.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from("SYNTHETIC_XLS") }]);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.message)).toMatch(/xlsx/i);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents.length)).toBe(1);
  await page.evaluate(() => { const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(20 * 1024 * 1024 + 1)], "oversized.png", { type: "image/png" })); document.querySelector("#si-evidence-dropzone")!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })); });
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.message)).toMatch(/20\s*MB/i);
  await drop(page, Array.from({ length: 10 }, (_, i) => csv(`batch-${i}.csv`)));
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.message)).toMatch(/10개/);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents.length)).toBe(1);
  await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; h.workspace.clearPrivate(); h.workspace.refreshPermissions(); }); await page.locator("#si-tab-receive").click();
  await page.evaluate(() => { const transfer = new DataTransfer(); for (let i = 0; i < 3; i++) transfer.items.add(new File([new Uint8Array(17 * 1024 * 1024)], `budget-${i}.pdf`, { type: "application/pdf" })); document.querySelector("#si-evidence-dropzone")!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })); });
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.message)).toMatch(/50\s*MB/i);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents)).toEqual([]);
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.largePreview = true; });
  await drop(page, [csv("too-many-rows.csv")]);
  await waitForEvidence(page); expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.message)).toMatch(/100/);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.receive.lines.some(row => row.name.startsWith("SYNTHETIC_LARGE_")))).toBe(false);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
});

test("editable receipt cells compare against the original line amount before stock confirmation", async ({ page }) => {
  await setup(page);
  await page.locator("#oi-receipt-file").setInputFiles(xlsx());
  await waitForEvidence(page);
  const row = page.locator(".si-receipt-summary-row").first();
  await expect(page.locator(".si-receipt-expanded-row")).toHaveCount(0);
  await expect(row.locator(".si-sheet-total small")).toHaveText("원문 2,500원");
  const quantity = row.getByRole("spinbutton", { name: "수량", exact: true });
  const price = row.getByRole("spinbutton", { name: "단가(선택)", exact: true });
  await row.getByRole("textbox", { name: "물품명", exact: true }).fill("수정한 합성 품목");
  await quantity.fill("3");
  await expect(row.locator(".si-sheet-total strong")).toHaveText("3,750원");
  await expect(row.locator(".si-sheet-difference")).toContainText("1,250원");
  await price.fill("");
  await expect(row.locator(".si-sheet-total strong")).toHaveText("계산 대기");
  await price.fill("0");
  await expect(row.locator(".si-sheet-total strong")).toHaveText("0원");
  await quantity.fill("0");
  await expect(quantity).toHaveAttribute("aria-invalid", "true");
  await expect(row.locator(".si-sheet-total strong")).toHaveText("계산 대기");
  await quantity.fill("");
  await expect(row.locator(".si-sheet-total")).toContainText("원문 2,500원");
  const fits = await page.locator(".si-receipt-table-wrap").evaluate(element => element.scrollWidth <= element.clientWidth + 1);
  expect(fits).toBe(true);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
});

test("validation opens the missing category in the correct collapsed row", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "수기 입력 초안", exact: true }).click();
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await bodyField(page, "물품명").fill("합성 검수 품목");
  const line = page.locator(".si-receipt-line").first();
  await expect(line.locator(".si-receipt-toggle")).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "확인할 칸으로" }).click();
  await expect(line.getByRole("textbox", { name: "구분(분류)", exact: true })).toBeFocused();
  await line.getByRole("textbox", { name: "구분(분류)", exact: true }).fill("교구");
  await page.getByRole("button", { name: "확인할 칸으로" }).click();
  await expect(line.getByLabel("수량", { exact: true })).toBeFocused();
});
