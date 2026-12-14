import { expect, test, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { syntheticStatementPdf } from "../document-support/inventory-evidence-fixtures";
import { openInventoryEvidence, openReceiptWarning, useEntireReceiptPage, pasteInventoryEvidence, goToReceiptConfirmation } from "../document-support/open-inventory-evidence";

function ledger(page: Page) {
  return page.evaluate(() => {
    const { calls, snapshot } = (window as unknown as EvidenceWindow).evidenceHarness;
    return {
      writes: calls.length,
      items: snapshot.operations.items.map(row => row.data.name),
      receipts: snapshot.operations.purchases.map(row => row.data.lines.map(line => [line.quantity, line.unitPrice])),
      itemNumbers: snapshot.itemNumbers?.map(row => row.productCode),
    };
  });
}

test("keeps title and printed SKU separate, preserves code-only rows for repair, and stocks the confirmed lines once", async ({ page }) => {
  await openInventoryEvidence(page);
  await pasteInventoryEvidence(page, [
    "거래일자: 2031-04-09", "거래처: 합성 예문구", "코드 품명및 규격 수량 단가 금액",
    "1 A4 복사용지", "0000715 2 2500 5000",
    "2 3M 테이프", "PEN 3 600 1800",
    "QZ-007 1 1000 1000", "합계 7800",
  ].join("\n"));
  const rows = page.locator(".si-receipt-line");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).getByLabel("물품명", { exact: true })).toHaveValue("A4 복사용지");
  await expect(rows.nth(1).getByLabel("물품명", { exact: true })).toHaveValue("3M 테이프");
  const emptyName = rows.nth(2).getByLabel("물품명", { exact: true });
  await expect(emptyName).toHaveValue("");
  await expect(rows.nth(0)).toContainText("0000715");
  await expect(rows.nth(1)).toContainText("PEN");
  await expect(rows.nth(2)).toContainText("QZ-007");
  await expect(rows.nth(2).getByLabel("수량", { exact: true })).toHaveValue("1");
  const review = page.getByRole("region", { name: "원본 대조가 필요한 셀" });
  await expect(review).toHaveCount(0);
  await openReceiptWarning(page, 3);
  await expect(review).toContainText("3행 물품명");
  await expect(review.getByRole("button", { name: "원본과 일치" })).toHaveCount(0);
  await review.getByRole("button", { name: "직접 수정", exact: true }).click();
  await expect(emptyName).toBeFocused();
  await emptyName.fill("합성 풀");
  await emptyName.press("Tab");
  await expect(review).toHaveCount(0);
  expect(await ledger(page)).toMatchObject({ writes: 0, items: [], receipts: [] });
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  expect(await ledger(page)).toMatchObject({ writes: 0, items: [], receipts: [] });
  await page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true }).click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  expect(await ledger(page)).toEqual({
    writes: 1, items: ["A4 복사용지", "3M 테이프", "합성 풀"], receipts: [[[2, 2500], [3, 600], [1, 1000]]],
    itemNumbers: ["31040001", "31040002", "31040003"],
  });
});

test("requires separate cell confirmation even when swapped quantity and price give the printed total", async ({ page }) => {
  await openInventoryEvidence(page);
  await pasteInventoryEvidence(page, [
    "취득일\t거래처\t물품명\t규격\t수량\t단가\t금액",
    "2031-04-09\t합성 예문구\t00987654\t중형\t2\t500\t1000",
    "2031-04-09\t합성 예문구\tA4\t백색\t52600\t3\t157800",
    "2031-04-09\t합성 예문구\t3M\t투명\t1\t2000\t2000",
  ].join("\n"));
  const fields = page.locator(".si-receipt-line");
  const queue = page.getByRole("region", { name: "원본 대조가 필요한 셀" });
  await openReceiptWarning(page, 1);
  await expect(queue).toContainText("1행 물품명");
  await expect(queue).not.toContainText("2행 수량·단가");
  await expect(fields.nth(1).getByRole("button", { name: "2행 원본 확인" })).toBeVisible();
  await expect(fields.nth(2).getByRole("button", { name: "3행 원본 확인" })).toHaveCount(0);
  await expect(queue).not.toContainText("2행 물품명");
  await expect(queue).not.toContainText("3행 물품명");
  const register = page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true });
  await expect(register).not.toBeVisible();
  const qty = fields.nth(1).getByLabel("수량", { exact: true });
  const price = fields.nth(1).getByLabel("단가(선택)", { exact: true });
  await expect(qty).toHaveValue("52600");
  await expect(price).toHaveValue("3");
  await queue.getByRole("button", { name: "원본과 일치", exact: true }).click();
  await expect(fields.first().getByRole("button", { name: "1행 원본 확인" })).toHaveCount(0);
  await openReceiptWarning(page, 2);
  await expect(queue).not.toContainText("1행 물품명");
  await expect(queue).toContainText("2행 수량·단가");
  await queue.getByRole("button", { name: "원본과 일치", exact: true }).click();
  await expect(queue).toHaveCount(0);
  await expect(qty).toHaveValue("52600");
  await expect(price).toHaveValue("3");
  await qty.fill("52601");
  await qty.press("Tab");
  await openReceiptWarning(page, 2);
  await expect(queue).toContainText("2행 수량·단가");
  await queue.getByRole("button", { name: "직접 수정", exact: true }).click();
  await expect(qty).toBeFocused();
  await qty.fill("3");
  await price.fill("52600");
  await price.press("Tab");
  await expect(queue).toHaveCount(0);
  const name = fields.first().getByLabel("물품명", { exact: true });
  await name.fill("00981111");
  await name.press("Tab");
  await openReceiptWarning(page, 1);
  await expect(queue).toContainText("1행 물품명");
  await expect(register).not.toBeVisible();
  await name.fill("합성 클립");
  await name.press("Tab");
  await expect(queue).toHaveCount(0);
  expect(await ledger(page)).toMatchObject({ writes: 0, items: [], receipts: [] });
  await goToReceiptConfirmation(page);
  await page.locator("#oi-purchase-confirm").check();
  await register.click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  expect(await ledger(page)).toMatchObject({
    writes: 1, items: ["합성 클립", "A4", "3M"], receipts: [[[2, 500], [3, 52600], [1, 2000]]],
  });
});

test("opens the source PDF on the flagged price and applies only its selected printed cell", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.evaluate(async () => {
    const { parseInventoryPaste } = await import("/src/inventory-paste-intake.ts" as string);
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const { options } = (window as unknown as EvidenceWindow).evidenceHarness.workspace;
    // Simulate an initial read with exchanged columns. The second read uses the generated PDF itself.
    options.readEvidence = async () => parseInventoryPaste([
      "취득일\t거래처\t물품명\t규격\t수량\t단가\t금액",
      "2031-04-09\t합성 예문구\t용지\tA4\t1200\t3\t3600",
    ].join("\n"));
    const reader = new BrowserReceiptOCR();
    options.readEvidenceCell = (file, region, progress, signal) => reader.recognizeCellRegion(file, region, progress, signal);
  });
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "합성-단가-원본.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()),
  });
  const queue = page.getByRole("region", { name: "원본 대조가 필요한 셀" });
  await openReceiptWarning(page, 1);
  const original = queue.locator(".si-row-source").first();
  await original.locator("summary").click();
  await expect(original.locator("canvas")).toBeVisible();
  await expect(original).toContainText("합성-단가-원본.pdf");
  await original.locator("summary").click();
  await queue.getByRole("button", { name: "단가 영역 읽기" }).click();
  await useEntireReceiptPage(page);
  const scan = page.getByRole("region", { name: "표 셀 원본 스캔" });
  await expect(scan.getByLabel("대상 항목")).toHaveValue("unitPrice");
  await expect(scan.locator(".rre-surface canvas")).toBeVisible({ timeout: 15000 });
  const coordinates = scan.locator(".rre-coordinates");
  await coordinates.locator("summary").click();
  await coordinates.getByRole("spinbutton", { name: "오른쪽" }).fill("100");
  await coordinates.getByRole("spinbutton", { name: "아래쪽" }).fill("100");
  for (const [label, value] of [["왼쪽", "66"], ["위쪽", "17.3"], ["오른쪽", "74"], ["아래쪽", "21"]]) {
    await coordinates.getByRole("spinbutton", { name: label }).fill(value);
  }
  await scan.getByRole("button", { name: "선택 영역 글자 읽기" }).click();
  await expect(scan.getByLabel("판독값 수정")).toHaveValue("1200", { timeout: 15000 });
  await expect(page.locator(".si-receipt-line").getByLabel("단가(선택)")).toHaveValue("3");
  await scan.getByRole("button", { name: "표에 반영", exact: true }).click();
  await scan.getByRole("button", { name: "셀 스캔 닫기" }).click();
  await expect(page.locator(".si-receipt-line").getByLabel("단가(선택)")).toHaveValue("1200");
  await expect(page.locator(".si-receipt-line").getByLabel("수량", { exact: true })).toHaveValue("1200");
  expect(await ledger(page)).toMatchObject({ writes: 0, items: [], receipts: [] });
});
