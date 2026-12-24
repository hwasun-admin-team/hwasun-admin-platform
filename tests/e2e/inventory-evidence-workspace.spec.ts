import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { goToReceiptConfirmation, openEvidenceFileManager, openInventoryEvidence as setup, openReceiptSourceTools, openReceiptWarning, pasteInventoryEvidence } from "../document-support/open-inventory-evidence";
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
  if (await page.locator(".si-receive[data-intake-stage=review], .si-receive[data-intake-stage=confirm]").count()) await openEvidenceFileManager(page);
  return page.evaluate(values => {
    const transfer = new DataTransfer();
    for (const value of values) transfer.items.add(new File([new Uint8Array(value.bytes)], value.name, { type: value.mimeType, lastModified: 1933459200000 }));
    const zone = document.querySelector("#si-evidence-dropzone")!;
    zone.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }); zone.dispatchEvent(event); return event.defaultPrevented;
  }, files.map(file => ({ name: file.name, mimeType: file.mimeType, bytes: [...file.buffer] })));
}
const fileButton = (page: Page, filename: string) => page.getByRole("button", { name: filename + " 문서 선택", exact: true });
const waitForEvidence = async (page: Page, timeout = 20000) => {
  await expect.poll(() => page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const { documents, localBusy } = h.workspace.ui;
    return documents.length > 0 && !localBusy && documents.every(row => row.status !== "queued" && row.status !== "reading");
  }), { timeout, message: "wait for queued evidence files to finish reading" }).toBe(true);
  await editReceipt(page);
};
async function editReceipt(page: Page) {
  const edit = page.getByRole("button", { name: "검수표 수정", exact: true });
  if (await edit.isVisible()) await edit.click();
}
const bodyField = (page: Page, name: string) => page.locator(".si-receipt-line").getByRole("textbox", { name, exact: true });

async function openQuickReceipt(page: Page, item: string) {
  await setup(page);
  const table = ["물품명,규격,단위,수량,거래처,취득일,분류",
    item + ",합성문구,2031-04-09,사무용품"].join("\n");
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "합성표.csv", mimeType: "text/csv", buffer: Buffer.from(table),
  });
  await expect(page.locator(".si-ready-review")).toBeVisible();
  return page.locator("#si-post-reviewed");
}

test("one-screen receipt keeps an invalid count blocked and rejects a ledger change during archival", async ({ page }) => {
  const post = await openQuickReceipt(page, "색연필,파랑,팩,");
  const quantity = page.getByRole("textbox", { name: "1행 실수령 수량 (팩)", exact: true });
  await quantity.fill("12");
  await expect(post).toBeEnabled();
  for (const invalid of ["0", "1e3", "1000001"]) {
    await quantity.fill(invalid);
    await expect(quantity).toHaveAttribute("aria-invalid", "true");
    await expect(post).toBeDisabled();
  }
  await quantity.fill("4");
  await expect(quantity).toHaveAttribute("aria-invalid", "false");
  await page.locator("#si-intake-step-confirm").click();
  await expect(post).toBeFocused();
  await expect(page.locator("#oi-purchase-confirm")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toHaveLength(0);
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const upload = h.workspace.options.uploadEvidence!;
    h.workspace.options.uploadEvidence = async (...args) => {
      const result = await upload(...args);
      h.snapshot.revision++;
      await h.service.refresh();
      return result;
    };
  });
  await post.click();
  await expect(page.getByText(/원본 보관 중 확인한 내용이 바뀌었습니다/u).first()).toBeVisible();
  await expect(post).toHaveCount(0);
  expect(await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return [h.uploads.length, h.calls.length, h.snapshot.operations.purchases.length, h.workspace.ui.receive.lines[0].quantity];
  })).toEqual([1, 0, 0, "4"]);
});

test("one-screen receipt cannot post if permissions change with the same ledger revision", async ({ page }) => {
  const post = await openQuickReceipt(page, "색연필,파랑,팩,2");
  await expect(post).toBeEnabled();
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const upload = h.workspace.options.uploadEvidence!;
    h.workspace.options.uploadEvidence = async (...args) => {
      const result = await upload(...args);
      h.snapshot.permissions.write = false;
      await h.service.refresh();
      return result;
    };
  });
  await post.click();
  await expect(post).toHaveCount(0);
  expect(await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return [h.uploads.length, h.calls.length, h.snapshot.operations.purchases.length];
  })).toEqual([1, 0, 0]);
});

test("one-screen receipt can keep two sheets instead of boxes, retrying only the original request", async ({ page }) => {
  const post = await openQuickReceipt(page, '복사용지,"5,000매/BOX",매,2');
  await expect(post).toBeDisabled();
  const sheets = page.getByRole("button", { name: "2 매", exact: true });
  await page.locator("#si-intake-step-confirm").click();
  await expect(sheets).toBeFocused();
  await sheets.click();
  await expect(post).toBeEnabled();
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.uncertain = true; });
  await post.click();
  const retry = page.getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true });
  await expect(retry).toBeEnabled();
  await expect(page.locator("#si-post-reviewed:enabled")).toHaveCount(0);
  await retry.click();
  await expect(page.locator("#si-receipt-saved")).toBeVisible();
  const result = await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { calls: h.calls, uploads: h.uploads.length, purchases: h.snapshot.operations.purchases.length, labels: h.pdfs.length };
  });
  expect(result.calls).toHaveLength(2);
  expect(result.calls[0]).toEqual(result.calls[1]);
  expect(result.calls[0].command).toMatchObject({ type: "receive", evidenceId: evidence,
    lines: [{ quantity: 2, unitPrice: null, item: { unit: "매" } }] });
  expect(result).toMatchObject({ uploads: 1, purchases: 1, labels: 0 });
});

test("nine-column receipt keeps same-name stock in the stated location and uses only ledger identifiers", async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const itemId = "b4000000-0000-4000-8000-000000000001";
    h.snapshot.operations.items.push({ id: itemId, revision: 1, updatedAt: "2031-04-09T01:00:00Z", updatedBy: h.snapshot.actorId,
      data: { name: "합성 색연필", spec: "12색", unit: "개", kind: "consumable", location: "창고 A", minimumQuantity: 0, active: true, notes: "" } });
    h.snapshot.itemNumbers!.push({ itemId, serial: 8, productCode: "31040008" });
    await h.service.refresh();
  });
  const source = [
    "연번,고유번호,물품명,규격,수량,단가,금액,보관위치,구분(물품분류)",
    "71,00110071a,합성 색연필,12색,2,150,280,창고 B,교육 > 미술",
    "72,00110072a,합성 색연필,12색,1,150,150,창고 A,교육 > 미술",
  ].join("\n");
  await page.locator("#oi-receipt-file").setInputFiles({ name: "inventory.csv", mimeType: "text/csv", buffer: Buffer.from(source) });
  await waitForEvidence(page);
  await page.locator("#si-receipt-columns").click();
  const rows = page.locator(".si-receipt-line"), newRow = rows.nth(0), existing = rows.nth(1);
  await expect(newRow.getByRole("combobox", { name: "보관 위치(선택)" })).toHaveValue("창고 B");
  await expect(newRow.getByRole("textbox", { name: "구분(분류)" })).toHaveValue("교육 > 미술");
  await expect(newRow.locator('[data-field="amount"]')).toContainText("차이 20원");
  await expect(newRow.locator('[data-field="productCode"]')).toHaveText("등록 시 부여");
  await expect(existing.locator('[data-field="location"]')).toHaveText("창고 A");
  await expect(existing.locator('[data-field="productCode"]')).toHaveText("31040008");
  await newRow.getByRole("button", { name: "1행 상세 보기" }).click();
  await expect(newRow.getByLabel("이 품목의 원문 근거")).toContainText("00110071a");
  await page.locator(".si-review-warnings summary").click();
  await expect(page.locator(".si-review-warnings")).toContainText("1행에 이름과 규격이 같은 등록 물품");
});

test("correcting a package specification updates the reviewed name and blocks conflicting sizes before receipt", async ({ page }) => {
  await setup(page);
  const source = [
    "분류,물품명,규격,단위,수량,단가,취득일,거래처",
    "급간식,합성 커피,280개,개,3,4200,2031-04-09,합성 거래처",
    "급간식,합성 코코아 80개입,50개,개,1,2500,2031-04-09,합성 거래처",
  ].join("\n");
  await page.locator("#oi-receipt-file").setInputFiles({ name: "pack-correction.csv", mimeType: "text/csv", buffer: Buffer.from(source) });
  await waitForEvidence(page);
  const rows = page.locator(".si-receipt-line");
  const name = rows.first().getByRole("textbox", { name: "물품명", exact: true });
  const spec = rows.first().getByRole("textbox", { name: "규격(선택)", exact: true });
  const submit = page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true });
  await expect(name).toHaveValue("합성 커피 280개입");
  await expect(page.locator(".si-block-reason")).toContainText("2행");
  await expect(page.locator(".si-block-reason")).toContainText("포장 수 또는 용량");
  await expect(page.getByRole("button", { name: "입고 확정 단계로", exact: true })).toBeDisabled();
  await spec.fill("100개");
  await expect(name).toHaveValue("합성 커피 280개입");
  await spec.press("Tab");
  await expect(name).toHaveValue("합성 커피 100개입");
  await spec.fill("");
  await spec.press("Tab");
  await expect(name).toHaveValue("합성 커피");
  await spec.fill("100개");
  await spec.press("Tab");
  await name.fill("합성 커피 200개입");
  await name.press("Tab");
  await expect(page.locator(".si-block-reason")).toContainText("1행");
  await expect(name).toHaveValue("합성 커피 200개입");
  await expect(page.getByRole("button", { name: "입고 확정 단계로", exact: true })).toBeDisabled();
  await name.fill("합성 커피");
  await name.press("Tab");
  await rows.nth(1).getByRole("textbox", { name: "규격(선택)", exact: true }).fill("80개");
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  await expect(submit).toBeEnabled();
  await submit.click();
  const calls = () => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls);
  await expect.poll(calls).toMatchObject([{ command: { type: "receive", lines: [
    { item: { name: "합성 커피 100개입", spec: "100개" }, quantity: 3, unitPrice: 4200 },
    { item: { name: "합성 코코아 80개입", spec: "80개" }, quantity: 1, unitPrice: 2500 },
  ] } }]);
});

test("read-only inventory access can prepare and edit evidence but cannot register stock or create saved QR labels", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => { const h = (window as unknown as EvidenceWindow).evidenceHarness; h.snapshot.permissions.write = false; h.state.snapshot!.permissions.write = false; h.emit(); });
  await expect(page.locator("#oi-receipt-file")).toBeEnabled();
  await expect(page.locator("#si-quick-open:enabled")).toHaveCount(0);
  await page.locator("#oi-receipt-file").setInputFiles(csv("read-only.csv", "SYNTHETIC_READ_ONLY_ITEM"));
  await waitForEvidence(page);
  const progress = page.getByRole("status", { name: "문서 판독·검수 상태" });
  await expect(progress).toContainText("1차 판독 완료 · 2차 선택 영역 재판독 미실시");
  await expect(progress).toContainText("3차 원본 검수 · 검수표 1품목");
  await expect(progress).not.toContainText("입고 확정 완료");
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_READ_ONLY_ITEM");
  await bodyField(page, "물품명").fill("SYNTHETIC_READ_ONLY_REVIEW");
  await goToReceiptConfirmation(page);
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
  await expect(rows.nth(0).getByLabel("구분(분류)", { exact: true })).toBeVisible();
  await expect(rows.nth(0).getByRole("textbox", { name: "구분(분류)", exact: true })).toHaveValue("위생·청소용품");
  await rows.nth(1).locator(".si-receipt-toggle").click();
  await expect(rows.nth(1).getByRole("textbox", { name: "구분(분류)", exact: true })).toHaveValue("기타");
  await expect(rows.nth(1).getByRole("textbox", { name: "단위", exact: true })).toHaveValue("개");
  await expect(rows.nth(1).getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("");
  await expect(rows.nth(1).getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue("");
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
  await waitForEvidence(page);
  await openEvidenceFileManager(page);
  await expect(fileButton(page, "synthetic.xlsx")).toBeVisible(); await expect(fileButton(page, "synthetic.csv")).toBeVisible();
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_XLSX_ITEM");
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-09");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("SYNTHETIC_VENDOR");
  await expect(page.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("2");
  await expect(page.getByRole("spinbutton", { name: "단가(선택)", exact: true })).toHaveValue("1250");
  await bodyField(page, "물품명").fill("SYNTHETIC_EDITED_XLSX");
  await fileButton(page, "synthetic.csv").click(); await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_CSV_ITEM");
  await fileButton(page, "synthetic.xlsx").click(); await editReceipt(page); await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_EDITED_XLSX");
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
  await waitForEvidence(page, 20000);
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
  await page.locator("#si-receipt-columns").click();
  await bodyField(page, "구분(분류)").fill("사무용품");
  await page.getByRole("spinbutton", { name: "수량", exact: true }).fill("3");
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.uncertain = true; });
  await goToReceiptConfirmation(page);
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
  await page.locator("#si-tab-receive").click(); await openEvidenceFileManager(page); await fileButton(page, "synthetic.csv").click(); await waitForEvidence(page);
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_CSV_ITEM");
  await page.locator(".si-receipt-toggle").click();
  await page.getByRole("combobox", { name: "등록 물품 연결", exact: true }).selectOption(result.labels[0][0].itemId);
  await expect(page.locator('[data-field="name"] .si-sheet-linked-name')).toHaveText("SYNTHETIC_XLSX_ITEM");
  await expect(page.locator('.si-receipt-summary-row [data-field="spec"]')).toHaveText("A4");
  await expect(page.locator(".si-receipt-line input[id$='-spec']")).toHaveCount(0);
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
  await expect(page.getByRole("button", { name: "문서 파일 선택", exact: true })).toBeVisible();
  await expect(bodyField(page, "물품명")).toHaveCount(0);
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
  const headers = page.locator(".si-receipt-summary-table thead th");
  await expect(headers).toHaveText(["연번", "물품명", "규격", "수량", "단가", "금액", "구분(물품분류)", "관리"]);
  await expect(row.locator('[data-field="serial"]')).toContainText("등록 시 부여");
  await page.locator("#si-receipt-columns").click();
  await expect(headers).toHaveText(["연번", "고유번호", "물품명", "규격", "수량", "단가", "금액", "보관 위치", "구분(물품분류)", "관리"]);
  await expect(row.locator('[data-field="productCode"]')).toHaveText("등록 시 부여");
  await page.locator("#si-receipt-columns").click();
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

test("validation focuses invalid quantities while blank category and quantity use defaults", async ({ page }) => {
  await setup(page);
  await pasteInventoryEvidence(page, "물품명\t수량\n합성 검수 품목\t1");
  await page.getByLabel("수량", { exact: true }).fill("0");
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await bodyField(page, "물품명").fill("합성 검수 품목");
  const line = page.locator(".si-receipt-line").first();
  await expect(line.locator(".si-receipt-toggle")).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "확인할 칸으로" }).click();
  await expect(line.getByLabel("수량", { exact: true })).toBeFocused();
  await line.getByLabel("수량", { exact: true }).fill("");
  const columns = page.locator("#si-receipt-columns");
  await columns.click();
  const category = line.getByLabel("구분(분류)", { exact: true });
  await expect(category).toHaveValue("기타");
  await category.fill("");
  await columns.click();
  await expect(category).toBeVisible();
  await expect(page.getByRole("button", { name: "확인할 칸으로" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeEnabled();
  await line.getByRole("textbox", { name: "구분(분류)", exact: true }).fill("교구");
  await goToReceiptConfirmation(page);
  await expect(page.getByRole("region", { name: "실수령 물품 요약표" })).toContainText("1 개");
});

test("source sheet recovers unrecognized columns into a guarded draft and protects human edits across file switches", async ({ page }) => {
  await setup(page);
  const source: Payload = { name: "unknown-layout.csv", mimeType: "text/csv",
    buffer: Buffer.from("식별,설명란,형태,청구개수,거래원\nA123,복사용지,A4,2,3000\n합계,,,,3000") };
  await page.locator("#oi-receipt-file").setInputFiles([source, csv("other-layout.csv")]);
  await waitForEvidence(page);
  await openReceiptSourceTools(page);
  const raw = page.getByRole("region", { name: "영수증 원문 표" });
  await expect(raw).toBeVisible();
  await expect(bodyField(page, "물품명")).toHaveCount(0);
  for (const [column, role] of [["B", "name"], ["C", "spec"], ["D", "quantity"], ["E", "amount"]])
    await raw.getByLabel(column + "열 항목").selectOption(role);
  await raw.getByLabel("2행 품목 선택").check();
  await expect(raw.getByLabel("3행 품목 선택")).toBeDisabled();
  await fileButton(page, "other-layout.csv").click();
  await expect(bodyField(page, "물품명")).toHaveValue("SYNTHETIC_CSV_ITEM");
  await fileButton(page, "unknown-layout.csv").click();
  await expect(raw.getByLabel("2행 품목 선택")).toBeChecked();
  await expect(raw.getByLabel("C열 항목")).toHaveValue("spec");
  const apply = page.getByRole("button", { name: "선택한 1행 검수표에 적용" });
  await apply.click();
  await expect(bodyField(page, "물품명")).toHaveValue("복사용지");
  await expect(page.locator(".si-receipt-line input[id$='-spec']")).toHaveValue("A4");
  await expect(page.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("2");
  await expect(page.locator(".si-sheet-total")).toContainText("원문 3,000원");
  await bodyField(page, "물품명").fill("복사용지 검수 완료");
  await page.locator("#oi-purchase-lines").click();
  await bodyField(page, "물품명").nth(1).fill("직접 추가한 품목");
  const advance = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
  await openReceiptSourceTools(page);
  const originalGrid = page.locator("details.si-source-grid");
  if (!await originalGrid.evaluate(node => (node as HTMLDetailsElement).open)) await originalGrid.locator("summary").first().click();
  page.once("dialog", dialog => dialog.dismiss());
  await apply.click();
  await expect(bodyField(page, "물품명").first()).toHaveValue("복사용지 검수 완료");
  page.once("dialog", dialog => dialog.accept());
  await apply.click();
  await expect(bodyField(page, "물품명").first()).toHaveValue("복사용지");
  await expect(bodyField(page, "물품명").nth(1)).toHaveValue("직접 추가한 품목");
  await raw.getByLabel("2행 품목 선택").uncheck();
  await expect(advance).toBeDisabled();
  await page.getByRole("button", { name: "변경 제외하고 현재 검수표 사용" }).click();
  expect(await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return [h.calls.length, h.uploads.length, h.snapshot.operations.purchases.length];
  })).toEqual([0, 0, 0]);
});

test("applying one page of a scanned statement preserves reviewed quantities on the other page", async ({ page }) => {
  const receipt = await PDFDocument.load(await syntheticStatementPdf()), combined = await PDFDocument.create();
  for (let index = 0; index < 2; index++) {
    const [copy] = await combined.copyPages(receipt, [0]);
    combined.addPage(copy);
  }
  await setup(page);
  await page.locator("#oi-receipt-file").setInputFiles({ name: "two-pages.pdf", mimeType: "application/pdf", buffer: Buffer.from(await combined.save()) });
  await waitForEvidence(page, 20000);
  const quantities = page.getByRole("spinbutton", { name: "수량", exact: true });
  await expect(quantities).toHaveCount(2);
  await quantities.nth(1).fill("9");
  await openReceiptSourceTools(page);
  await page.locator(".si-source-grid > summary").click();
  await expect(page.getByLabel("원문 표 선택")).toHaveValue("0");
  await page.getByRole("button", { name: "선택한 1행 검수표에 적용" }).click();
  await expect(quantities).toHaveCount(2);
  await expect(quantities.first()).toHaveValue("3");
  await expect(quantities.nth(1)).toHaveValue("9");
  expect(await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return h.workspace.ui.receive.lines.map(row => row.evidence?.source?.page);
  })).toEqual([1, 2]);
});

test("a scanned receipt can keep the amount unknown without confirming that the specification is absent", async ({ page }) => {
  await setup(page);
  await page.locator("#oi-receipt-file").setInputFiles(png());
  await waitForEvidence(page);
  await page.locator(".si-receipt-line input[id$='-spec']").fill("");
  const price = page.getByRole("spinbutton", { name: "단가(선택)", exact: true });
  await price.fill("");
  const confirm = page.locator("#oi-purchase-confirm");
  const register = page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true });
  const missingSpec = page.getByRole("checkbox", { name: /1행.*원본에도 규격 미기재/ });
  const advance = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
  await expect(advance).toBeEnabled();
  await expect(missingSpec).toHaveCount(0);
  await openReceiptWarning(page, 1);
  await expect(missingSpec).not.toBeChecked();
  await expect(advance).toBeEnabled();
  await goToReceiptConfirmation(page);
  await expect(page.getByRole("region", { name: "입고 확정 요약" })).toContainText("입고 금액 미확인");
  await confirm.check();
  await expect(register).toBeEnabled();
  await page.getByRole("button", { name: "검수표 수정", exact: true }).click();
  await openReceiptWarning(page, 1);
  await page.getByRole("button", { name: "단가 입력", exact: true }).click();
  await expect(price).toBeFocused();
  await price.fill("0");
  await goToReceiptConfirmation(page);
  await expect(confirm).not.toBeChecked();
  await expect(register).toBeDisabled();
  await confirm.check();
  await expect(register).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
});

test("a merchant code suggests the reviewed item only after the intake is acknowledged", async ({ page }) => {
  await setup(page);
  const itemId = "b4000000-0000-4000-8000-000000000065";
  await page.evaluate(async id => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.snapshot.operations.items.push({ id, revision: 1, updatedAt: "2031-04-09T00:00:00Z", updatedBy: h.snapshot.actorId,
      data: { name: "원장 커피믹스 280개입", spec: "280개", unit: "개", kind: "consumable", active: true, minimumQuantity: 0, location: "식품 창고", notes: "" } });
    await h.service.refresh();
  }, itemId);
  const upload = async (filename: string) => {
    const csv = "품목코드,물품명,규격,단위,수량,단가,거래처,취득일,분류\nCAFE314,행사용 커피믹스,280개,개,3,52600,합성 상점,2031-04-09,급간식";
    await page.locator("#oi-receipt-file").setInputFiles({ name: filename, mimeType: "text/csv", buffer: Buffer.from(csv) });
    await waitForEvidence(page);
    await openEvidenceFileManager(page);
    await fileButton(page, filename).click();
    await editReceipt(page);
    await page.getByRole("button", { name: "1행 상세 보기", exact: true }).click();
  };
  await upload("first-order.csv");
  const select = page.getByRole("combobox", { name: "등록 물품 연결", exact: true });
  await select.selectOption(itemId);
  await page.getByRole("checkbox", { name: /이 기기에서 거래처 코드 CAFE314/ }).check();
  await page.locator("#si-receipt-columns").click();
  await bodyField(page, "구분(분류)").fill("급간식");
  const remembered = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("hwasun.receipt.vendor-item.")));
  expect(await remembered()).toEqual([]);
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.uncertain = true; });
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true }).click();
  const retry = page.getByRole("button", { name: "같은 요청 결과 다시 확인" });
  await expect(retry).toBeEnabled();
  expect(await remembered()).toEqual([]);
  await retry.click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  await expect.poll(remembered).not.toEqual([]);
  await page.locator("#si-tab-receive").click();
  await upload("next-order.csv");
  await expect(select).toHaveValue("");
  await page.getByRole("button", { name: "이 물품 연결" }).click();
  await expect(select).toHaveValue(itemId);
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.snapshot.operations.purchases.length)).toBe(1);
});

test("내장 판독은 대장 BOX와 원문 팩의 충돌을 보류하고 단위가 없는 새 물품만 개를 제안한다", async ({ page }) => {
  await setup(page);
  const itemId = "b4000000-0000-4000-8000-000000000071";
  await page.evaluate(async id => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.snapshot.operations.items.push({ id, revision: 1, updatedAt: "2031-04-09T00:00:00Z", updatedBy: h.snapshot.actorId,
      data: { name: "합성 색연필", spec: "빨강", unit: "BOX", kind: "consumable", active: true, minimumQuantity: 0, location: "교실", notes: "" } });
    await h.service.refresh();
  }, itemId);
  const csv = [
    "물품명,규격,단위,수량,단가,거래처,취득일,분류",
    "합성 색연필,빨강,,2,3000,합성 상점,2031-04-09,사무용품",
    "합성 색연필,빨강,팩,3,2000,합성 상점,2031-04-09,사무용품",
    "합성 공책,노랑,,1,1000,합성 상점,2031-04-09,사무용품",
  ].join("\n");
  await page.locator("#oi-receipt-file").setInputFiles({ name: "합성-단위.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await waitForEvidence(page);
  await expect(page.locator("#si-receipt-heading")).toBeFocused();
  const rows = page.locator(".si-receipt-line");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("BOX · 대장");
  const conflict = rows.nth(1);
  await expect(conflict.getByLabel("단위", { exact: true })).toHaveValue("팩");
  await expect(conflict).toContainText("단위 확인 필요 · 원문 팩 / 대장 BOX");
  const next = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
  await expect(next).toBeDisabled();
  const suggested = rows.nth(2).getByLabel("단위", { exact: true });
  await expect(suggested).toHaveValue("개");
  await expect(suggested).toHaveAccessibleDescription("기본값 · 수정 가능");
  const spec = rows.nth(2).getByRole("textbox", { name: "규격(선택)", exact: true });
  await spec.fill("5,000매/BOX");
  await spec.press("Tab");
  await expect(suggested).toHaveValue("");
  await expect(rows.nth(2)).toContainText("단위 확인 필요");
  await spec.fill("노랑");
  await spec.press("Tab");
  await expect(rows.nth(2).getByLabel("물품명", { exact: true })).toHaveValue("합성 공책");
  await expect(suggested).toHaveValue("개");
  await suggested.fill("권");
  await expect(suggested).toHaveValue("권");
  await expect(rows.nth(2)).not.toContainText("기본값");
  await spec.fill("노랑 표지");
  await spec.press("Tab");
  await expect(suggested).toHaveValue("권");
  await expect(next).toBeDisabled();
  await conflict.getByRole("button", { name: /단위 확인$/ }).click();
  await expect(conflict).not.toContainText("단위 확인 필요");
  await expect(conflict.getByLabel("단위", { exact: true })).toHaveValue("팩");
  await expect(suggested).toHaveValue("권");
  expect(await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { writes: h.calls.length, units: h.snapshot.operations.items.map(item => item.data.unit) };
  })).toEqual({ writes: 0, units: ["BOX"] });
});
