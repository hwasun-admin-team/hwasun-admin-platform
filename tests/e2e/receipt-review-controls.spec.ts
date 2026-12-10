import { expect, test } from "@playwright/test";
import { syntheticStatementPdf } from "../document-support/inventory-evidence-fixtures";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { goToReceiptConfirmation, openInventoryEvidence, openReceiptSourceTools } from "../document-support/open-inventory-evidence";

test("one set of receipt tools survives recognition progress and edits beside the original table", async ({ page }) => {
  const duplicateKeys: string[] = [];
  page.on("console", message => {
    if (/two children with the same key/i.test(message.text())) duplicateKeys.push(message.text());
  });
  await openInventoryEvidence(page);
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const options = h.workspace.options;
    const read = options.readEvidence!;
    options.readEvidence = async (file, progress, signal) => {
      for (const value of [.25, .75]) {
        progress({ status: "합성 판독", progress: value });
        await new Promise<void>(resolve => h.releases.push(resolve));
      }
      return read(file, progress, signal);
    };
    options.readEvidenceRegion = (file, _region, progress, signal) => read(file, progress, signal);
    options.readEvidenceMetadata = async () => ({ date: "", vendor: "" });
  });

  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l3sAAAAASUVORK5CYII=", "base64");
  await page.locator("#oi-receipt-file").setInputFiles({ name: "합성.png", mimeType: "image/png", buffer: image });
  const pdf = page.locator("button").filter({ hasText: /^영수증 사진 PDF 저장$/ });
  const metadata = page.locator("#si-metadata-open");
  const region = page.getByRole("button", { name: "원본에서 품목 영역 선택" });
  const source = page.getByText("영수증 원문 표 · 열 직접 지정", { exact: true });
  for (const percent of [25, 75]) {
    await expect(page.getByRole("status").filter({ hasText: "합성 판독" })).toContainText(percent + "%");
    await expect(pdf).toHaveCount(1);
    await expect(metadata).toHaveCount(1);
    await expect(source).toHaveCount(0);
    await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.releases.shift()!());
  }

  await openReceiptSourceTools(page);
  await expect(region).toBeEnabled();
  await source.click();
  const grid = page.getByRole("region", { name: "영수증 원문 표", exact: true });
  await expect(grid).toBeVisible();
  const quantity = page.getByRole("spinbutton", { name: "수량", exact: true });
  const print = page.getByRole("button", { name: "검수표 인쇄·PDF" });
  for (const value of ["4", "5"]) {
    await quantity.fill(value);
    await expect(pdf).toHaveCount(1);
    await expect(metadata).toHaveCount(1);
    await expect(region).toHaveCount(1);
    await expect(print).toHaveCount(1);
    await expect(grid).toBeVisible();
  }

  await goToReceiptConfirmation(page);
  await expect(pdf).toHaveCount(0);
  await expect(metadata).toHaveCount(0);
  await page.getByRole("button", { name: "검수표 수정" }).click();
  await expect(quantity).toHaveValue("5");
  await expect(pdf).toHaveCount(1);
  await expect(metadata).toHaveCount(1);
  await expect(source).toHaveCount(1);
  expect(duplicateKeys).toEqual([]);
});

test("replacing the original rows with a crop clears the previous source grid's cell edits", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.evaluate(() => {
    const options = (window as unknown as EvidenceWindow).evidenceHarness.workspace.options;
    const read = options.readEvidence!;
    const table = (name: string) => new File([`품명,수량,단가,금액\n${name},2,1200,2400`], "합성.csv", { type: "text/csv" });
    options.readEvidence = (_file, progress, signal) => read(table("기존 품목"), progress, signal);
    options.readEvidenceRegion = (_file, _region, progress, signal) => read(table("다른 영역 품목"), progress, signal);
  });
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "합성.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()),
  });
  await openReceiptSourceTools(page);
  const summary = page.getByText("영수증 원문 표 · 열 직접 지정", { exact: true });
  const source = page.getByRole("region", { name: "영수증 원문 표", exact: true });
  const apply = page.getByRole("button", { name: "선택한 1행 검수표에 적용" });
  const item = page.getByRole("region", { name: "증빙 품목 검수표" }).getByLabel("물품명", { exact: true });
  await summary.click();
  await page.getByRole("button", { name: "셀 수정", exact: true }).click();
  await source.getByLabel("2행 A열 수정").fill("기존 표에서 수정한 이름");
  await apply.click();
  await expect(item).toHaveValue("기존 표에서 수정한 이름");

  await openReceiptSourceTools(page);
  await page.getByRole("button", { name: "원본에서 품목 영역 선택" }).click();
  const region = page.getByRole("region", { name: "품목 영역 선택", exact: true });
  await region.locator(".rre-coordinates summary").click();
  for (const [edge, value] of [["왼쪽", "13"], ["위쪽", "15"], ["오른쪽", "63"], ["아래쪽", "55"]]) {
    await region.getByRole("spinbutton", { name: edge }).fill(value);
  }
  await region.getByRole("button", { name: "선택 영역 다시 읽기" }).click();
  await page.getByRole("button", { name: "품목 행 교체" }).click();
  await expect(item).toHaveValue("다른 영역 품목");
  await openReceiptSourceTools(page);
  if (!await source.isVisible()) await summary.click();
  await expect(source.getByText("다른 영역 품목", { exact: true })).toBeVisible();
  await apply.click();
  await expect(item).toHaveValue("다른 영역 품목");
});

test("receipt review keeps the printed row number and marks only unresolved OCR cells", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.evaluate(() => {
    const { workspace } = (window as unknown as EvidenceWindow).evidenceHarness;
    workspace.options.readEvidence = async () => ({
      date: "2031-04-09", vendor: "합성 문구", reference: "", rawText: "", warnings: [], sourceReading: "ocr",
      lines: [
        {
          category: "", categorySource: "missing", categoryReason: "",
          name: "", spec: "파란색", unit: "개", quantity: 2, unitPrice: null, acquisitionDate: "2031-04-09", raw: "",
          evidence: {
            source: { page: 1, row: 4, printedNumber: "07" },
            lineAmount: null, supplyAmount: null, taxAmount: null, amountBasis: "unspecified", unitPriceSource: "missing",
            unconfirmedFields: ["name", "unitPrice", "lineAmount"], warnings: [],
          },
        },
      ],
    });
  });
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "합성 명세서.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()),
  });
  const review = page.getByRole("region", { name: "증빙 품목 검수표", exact: true });
  const name = review.getByRole("textbox", { name: "물품명", exact: true });
  const unitPrice = review.getByRole("spinbutton", { name: "단가(선택)", exact: true });
  await expect(review.getByText("원문 연번 07", { exact: true })).toBeVisible();
  await expect(name).toHaveValue("");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(unitPrice).toHaveValue("");
  await expect(unitPrice).toHaveAttribute("aria-invalid", "true");
  await expect(review.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("2");
  await expect(review.getByText("원문 금액을 읽지 못함", { exact: true })).toHaveCSS("color", "rgb(155, 57, 53)");
  await name.fill("합성 보관함");
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  await expect(unitPrice).toHaveAttribute("aria-invalid", "true");
});
