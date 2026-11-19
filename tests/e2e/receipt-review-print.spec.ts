import { expect, test } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence } from "../document-support/open-inventory-evidence";

test("the reviewed receipt prints edits and original amounts across A4 pages without registering stock", async ({ page }) => {
  await openInventoryEvidence(page);
  const csv = ["코드,품명,규격,수량,단가,금액",
    ...Array.from({ length: 80 }, (_, i) => ["C" + (1000 + i), "연습품목" + i, i ? "중형" : "", 2, 450, 900].join(","))];
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "검수용.csv", mimeType: "text/csv", buffer: Buffer.from("\uFEFF" + csv.join("\n")),
  });
  const rows = page.locator(".si-receipt-line");
  await expect(rows).toHaveCount(80);
  await page.locator("#oi-purchase-vendor").fill("연습문구상사");
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await rows.first().getByLabel("물품명", { exact: true }).fill("수정한품목");
  await rows.first().getByLabel("단가(선택)", { exact: true }).fill("1100");
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole("button", { name: "검수표 인쇄·PDF" }).click();
  await page.emulateMedia({ media: "print" });
  const report = page.locator(".receipt-review-print");
  await expect(report).toBeVisible();
  await expect(report.locator("tbody tr").first().getByRole("cell")).toHaveText(["C1000", "수정한품목", "미기재", "2 개", "1,100", "2,200", "900"]);
  const bytes = await page.pdf({ preferCSSPageSize: true });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loading = getDocument({ data: new Uint8Array(bytes) });
  try {
    const pdf = await loading.promise;
    expect(pdf.numPages).toBeGreaterThan(1);
    const text: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const sheet = await pdf.getPage(i);
      expect(Math.abs(sheet.view[2] - 210 * 72 / 25.4)).toBeLessThan(1);
      expect(Math.abs(sheet.view[3] - 297 * 72 / 25.4)).toBeLessThan(1);
      const content = await sheet.getTextContent();
      text.push(content.items.map(item => "str" in item ? item.str : "").join(""));
    }
    const all = text.join("").replace(/\s+/gu, "");
    for (const expected of ["검수초안", "2031-04-09", "연습문구상사", "수정한품목", "C1000", "C1079", "연습품목79"]) {
      expect(all).toContain(expected);
    }
  } finally { await loading.destroy(); }
  expect(await page.evaluate(() => {
    const harness = (window as unknown as EvidenceWindow).evidenceHarness;
    return [harness.calls.length, harness.uploads.length];
  })).toEqual([0, 0]);
});
