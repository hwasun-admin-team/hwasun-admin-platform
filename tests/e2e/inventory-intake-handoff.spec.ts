import { expect, test, type Locator, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence, openReceiptCellScan, useEntireReceiptPage, pasteInventoryEvidence, goToReceiptConfirmation } from "../document-support/open-inventory-evidence";

async function sourceReceipt() {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([400, 400]);
  sheet.drawText("PENCIL CASE", { x: 35, y: 300, size: 18 });
  sheet.drawText("17", { x: 290, y: 300, size: 18 });
  sheet.drawText("OTHER LINE   999", { x: 35, y: 40, size: 18 });
  return { name: "borderless-receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
}

async function readCell(page: Page, label: string, range: [number, number, number, number]) {
  const trigger = await openReceiptCellScan(page.locator(".si-receipt-line"), label);
  if (await page.getByRole("region", { name: "표 범위 지정", exact: true }).count()) await useEntireReceiptPage(page);
  await expect(trigger).toHaveAttribute("aria-pressed", "true");
  const editor = page.getByRole("region", { name: "표 셀 원본 스캔" });
  await expect(editor.locator(".rre-surface canvas")).toBeVisible({ timeout: 15000 });
  const controls = editor.locator(".rre-coordinates");
  if (await controls.getAttribute("open") === null) await controls.locator("summary").click();
  await controls.getByRole("spinbutton", { name: "오른쪽" }).fill("100");
  await controls.getByRole("spinbutton", { name: "아래쪽" }).fill("100");
  for (const [index, name] of ["왼쪽", "위쪽", "오른쪽", "아래쪽"].entries()) {
    await controls.getByRole("spinbutton", { name }).fill(String(range[index]));
  }
  await editor.getByRole("button", { name: "선택 영역 글자 읽기" }).click();
  return editor;
}

const field = (row: Locator, column: string) => row.locator('[data-sheet-column="' + column + '"]');

test("reviewed source cells carry one issued number, quantity and value through receipt, selected labels and quarterly stock", async ({ page }) => {
  test.setTimeout(60000);
  await openInventoryEvidence(page);
  await expect(page.locator("#oi-purchase-confirm")).toHaveCount(0);
  const draft = page.locator(".si-receipt-line");
  const name = draft.getByRole("textbox", { name: "물품명", exact: true });
  const quantity = draft.getByRole("spinbutton", { name: "수량", exact: true });
  const register = page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true });
  await expect(draft).toHaveCount(0);
  await expect(page.locator("#si-open-cell-regions")).not.toBeVisible();

  await page.evaluate(async () => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const existingId = "b4000000-0000-4000-8000-000000000001";
    h.snapshot.operations.items.push({
      id: existingId, updatedAt: "2031-04-01T00:00:00Z", updatedBy: h.snapshot.actorId, revision: 1,
      data: { name: "이전 합성 물품", kind: "consumable", spec: "", unit: "개", active: true, minimumQuantity: 0, location: "", notes: "" },
    });
    h.snapshot.itemNumbers!.push({ itemId: existingId, serial: 1, productCode: "31040001" });
    await h.service.refresh();
    const { parseInventoryReceiptSheet } = await import("/src/inventory-receipt.ts" as string);
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const ocr = new BrowserReceiptOCR();
    h.workspace.options.readEvidenceCell = (file, region, progress, signal) => ocr.recognizeCellRegion(file, region, progress, signal);
    h.workspace.options.readEvidence = async () => {
      const firstPass = parseInventoryReceiptSheet("분류\t물품명\t규격\t수량\t단가\t취득일\t거래처\n문구\t잘못 판독된 이름\tA4\t3\t750\t2031-04-09\t합성 거래처");
      firstPass.lines[0].quantity = null;
      return firstPass;
    };
  });
  await page.locator("#oi-receipt-file").setInputFiles(await sourceReceipt());
  await expect(name).toHaveValue("잘못 판독된 이름");
  await expect(quantity).toHaveValue("");
  await expect(register).not.toBeVisible();
  await quantity.fill("0");
  await expect(quantity).toHaveAttribute("aria-invalid", "true");
  await expect(register).not.toBeVisible();
  await name.fill("");
  await quantity.fill("1");
  await expect(register).not.toBeVisible();
  await quantity.fill("");

  const nameEditor = await readCell(page, "1번 물품명", [5, 17, 49, 29]);
  await expect(nameEditor.getByLabel("판독값 수정")).toHaveValue("PENCIL CASE", { timeout: 20000 });
  await expect(name).toHaveValue("");
  await nameEditor.getByRole("button", { name: "표에 반영" }).click();
  await expect(name).toHaveValue("PENCIL CASE");
  await nameEditor.getByRole("button", { name: "셀 스캔 닫기" }).click();

  const quantityEditor = await readCell(page, "1번 수량", [68, 17, 88, 29]);
  await expect(quantityEditor.getByLabel("판독값 수정")).toHaveValue("17", { timeout: 20000 });
  await expect(quantity).toHaveValue("");
  await quantityEditor.getByRole("button", { name: "표에 반영" }).click();
  await expect(quantity).toHaveValue("17");
  await quantityEditor.getByRole("button", { name: "셀 스캔 닫기" }).click();
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);

  await goToReceiptConfirmation(page);
  await expect(page.getByRole("region", { name: "입고 확정 요약" })).toContainText(/17\s*개\s*기본 단위/u);
  await expect(page.getByRole("group", { name: "1행 실제 단위 선택" })).toHaveCount(0);
  await expect(page.locator("#oi-purchase-confirm")).toBeEnabled();
  await expect(page.locator("#oi-purchase-confirm")).not.toBeChecked();
  await expect(register).toBeDisabled();
  await page.locator("#oi-purchase-confirm").check();
  await register.click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  const labels = page.locator("#si-panel-items");
  const selected = labels.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /PENCIL CASE/ }) });
  await expect(selected.getByRole("checkbox", { name: "PENCIL CASE 라벨 선택" })).toBeChecked();
  await expect(labels.getByRole("checkbox", { name: "이전 합성 물품 라벨 선택" })).not.toBeChecked();
  await expect(field(selected, "serial")).toHaveText("2");
  await expect(field(selected, "amount")).toHaveText("12,750원");
  await expect(field(selected, "productCode")).toHaveCount(0);
  await labels.getByRole("button", { name: "고유번호·보관 위치·구분 보기" }).click();
  await expect(field(selected, "productCode")).toHaveText("31040002");

  const { calls, pdfs } = await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { calls: h.calls, pdfs: h.pdfs };
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].command).toMatchObject({ type: "receive", lines: [{ item: { name: "PENCIL CASE", spec: "A4" }, quantity: 17, unitPrice: 750 }] });
  expect(pdfs).toMatchObject([[{ serial: 2, productCode: "31040002", name: "PENCIL CASE", quantity: 17 }]]);

  await page.locator("#si-tab-quarterly").click();
  const quarterly = page.locator("#si-panel-quarterly");
  const counted = quarterly.locator("[data-quarterly-item]").filter({ hasText: "PENCIL CASE" });
  await expect(field(counted, "serial")).toHaveText("2");
  await expect(field(counted, "quantity")).toContainText("17개");
  await expect(field(counted, "unitPrice")).toHaveText("750원");
  await expect(field(counted, "amount")).toHaveText("12,750원");
  await quarterly.getByRole("button", { name: "고유번호·보관 위치·구분 보기" }).click();
  await expect(field(counted, "productCode")).toHaveText("31040002");
});

test("pasted nine-column sheet keeps its storage and classification while the institution issues its own number", async ({ page }) => {
  await openInventoryEvidence(page);
  await pasteInventoryEvidence(page, [
    "연번\t고유번호\t물품명\t규격\t수량\t단가\t금액\t보관 위치\t구분(물품분류)",
    "51\t00110051a\t합성 색연필\t12색\t2\t1300\t2600\t교재실 1단\t교육 > 수업 재료 > 미술용품",
  ].join("\n"));
  const draft = page.locator(".si-receipt-line");
  await expect(draft.getByRole("textbox", { name: "물품명", exact: true })).toHaveValue("합성 색연필");
  await page.locator("#si-receipt-columns").click();
  await expect(draft.getByRole("combobox", { name: "보관 위치(선택)" })).toHaveValue("교재실 1단");
  await expect(page.locator('#si-receipt-locations option[value="사무실"]')).toHaveCount(1);
  await expect(draft.getByRole("textbox", { name: "구분(분류)" })).toHaveValue("교육 > 수업 재료 > 미술용품");
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기" }).click();
  const items = page.locator("#si-panel-items");
  await expect(items).toBeVisible();
  await items.getByRole("button", { name: "고유번호·보관 위치·구분 보기" }).click();
  const labelRow = items.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /합성 색연필/ }) });
  await expect(field(labelRow, "serial")).toHaveText("1");
  await expect(field(labelRow, "productCode")).toHaveText("31040001");
  await expect(field(labelRow, "location")).toHaveText("교재실 1단");
  await expect(field(labelRow, "category")).toHaveText("교육 > 수업 재료 > 미술용품");
  await expect(field(labelRow, "amount")).toHaveText("2,600원");
  await expect(labelRow.getByRole("checkbox")).toBeChecked();
  const printed = await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.pdfs[0][0]);
  expect(printed).toMatchObject({ serial: 1, productCode: "31040001", location: "교재실 1단", category: "교육 > 수업 재료 > 미술용품" });
});
