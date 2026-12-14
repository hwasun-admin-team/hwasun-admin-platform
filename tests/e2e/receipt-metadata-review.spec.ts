import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence, openReceiptSourceTools } from "../document-support/open-inventory-evidence";

async function receiptPages() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [date, vendor] of [["2030-01-20", "Outside Supplier"], ["2031-04-09", "Workshop Paper"]]) {
    const page = doc.addPage([400, 300]);
    page.drawText("DATE: " + date, { x: 25, y: 250, size: 19, font });
    page.drawText("VENDOR: " + vendor, { x: 25, y: 213, size: 19, font });
    page.drawText("VENDOR: Outside selection", { x: 25, y: 75, size: 19, font });
  }
  return Buffer.from(await doc.save());
}

async function mount(page: Page) {
  await page.route("**/receipt-metadata-test", route => route.fulfill({
    contentType: "text/html", body: '<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><body></body></html>',
  }));
  await page.goto("/receipt-metadata-test");
}

async function readHeaderField(page: Page, field: string, top: number, bottom: number) {
  const editor = page.getByRole("region", { name: field + " 영역 선택" });
  const surface = editor.locator(".rre-surface");
  await surface.scrollIntoViewIfNeeded();
  const bounds = await surface.boundingBox();
  if (!bounds) throw new Error("거래 정보 원본이 표시되지 않았습니다.");
  await page.mouse.move(bounds.x + bounds.width * .04, bounds.y + bounds.height * top);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .95, bounds.y + bounds.height * bottom, { steps: 6 });
  await page.mouse.up();
  await editor.getByRole("button", { name: "선택 영역 다시 읽기" }).click();
}

test("header OCR reads a header-only crop on its own page", async ({ page }) => {
  const bytes = Array.from(await receiptPages());
  await mount(page);
  const result = await page.evaluate(async buffer => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const file = new File([new Uint8Array(buffer)], "formatted.pdf", { type: "application/pdf" });
    return new BrowserReceiptOCR().recognizeMetadataRegion(file,
      { page: 2, x: .02, y: .07, width: .93, height: .28 }, () => {});
  }, bytes);
  expect(result).toEqual({ date: "2031-04-09", vendor: "Workshop Paper" });
  await expect.poll(() => page.workers().length).toBe(0);
});

test("metadata review applies selected fields to one receipt while preserving its rows and cancels on document switch", async ({ page }) => {
  const pdf = await receiptPages();
  await openInventoryEvidence(page);
  await page.evaluate(async () => {
    const { parseInventoryReceiptSheet } = await import("/src/inventory-receipt.ts" as string);
    const target = window as unknown as EvidenceWindow;
    const opts = target.evidenceHarness.workspace.options;
    opts.readEvidence = async () => parseInventoryReceiptSheet("물품명\t수량\t단가\t취득일\t거래처\n용지\t2\t500\t2031-04-01\t기존 거래처");
    opts.readEvidenceMetadata = async (_file, _region, _progress, signal) => {
      if (document.body.dataset.hold) await new Promise<void>(resolve => {
        signal?.addEventListener("abort", () => { document.body.dataset.aborted = "yes"; resolve(); });
        document.body.dataset.pending = "yes";
      });
      return document.body.dataset.vendorRead ? { date: "2000-01-01", vendor: "선택한 거래처" } : { date: "2031-04-09", vendor: "" };
    };
  });
  await page.locator("#oi-receipt-file").setInputFiles(["first.pdf", "second.pdf"].map(name => ({ name, mimeType: "application/pdf", buffer: pdf })));
  await expect(page.locator("#si-metadata-open")).toBeEnabled();
  const before = await page.evaluate(() => {
    const w = (window as unknown as EvidenceWindow).evidenceHarness.workspace;
    return structuredClone(w.ui.receive.lines);
  });
  await openReceiptSourceTools(page);
  await page.locator("#si-metadata-open").click();
  await page.getByRole("region", { name: "거래일·거래처 영역 선택" }).getByRole("button", { name: "선택 영역 다시 읽기" }).click();
  const panel = page.locator("#si-metadata-result");
  await expect(panel).toBeVisible();
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-01");
  await expect(panel.getByRole("checkbox", { name: "거래일 적용" })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "거래처 적용" })).toBeDisabled();
  await panel.getByRole("checkbox", { name: "거래일 적용" }).check();
  await page.locator("#si-metadata-apply").click();
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-09");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("기존 거래처");
  const after = await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.receive.lines);
  expect(after).toEqual(before);
  await page.evaluate(() => { document.body.dataset.vendorRead = "yes"; });
  await page.getByRole("button", { name: "거래처 영역", exact: true }).click();
  await readHeaderField(page, "거래처", .21, .32);
  await expect(panel.getByRole("checkbox", { name: "거래일 적용" })).toHaveCount(0);
  await panel.getByRole("checkbox", { name: "거래처 적용" }).check();
  await page.locator("#si-metadata-apply").click();
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("선택한 거래처");
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-09");
  await page.evaluate(() => { document.body.dataset.hold = "yes"; });
  await page.getByRole("button", { name: "거래일 영역", exact: true }).click();
  await readHeaderField(page, "거래일", .07, .18);
  await expect(page.locator("body")).toHaveAttribute("data-pending", "yes");
  await page.getByRole("button", { name: "second.pdf 문서 선택" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-aborted", "yes");
  await expect(panel).toHaveCount(0);
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-01");
});
