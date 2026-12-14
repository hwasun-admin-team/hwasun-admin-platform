import { expect, test } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence, openReceiptSourceTools } from "../document-support/open-inventory-evidence";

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
  await openReceiptSourceTools(page);
  const toggle = page.getByRole("button", { name: "검수표 미리보기", exact: true });
  await toggle.focus();
  await toggle.press("Enter");
  const preview = page.locator(".receipt-review-preview");
  await expect(preview).toContainText("미리보기 1판");
  await expect(preview.locator("tbody tr")).toHaveCount(80);
  await expect(preview.locator("tbody tr").first()).toContainText("연습품목0");
  await expect(page.getByRole("button", { name: "미리보기 접기", exact: true })).toHaveAttribute("aria-expanded", "true");
  await rows.first().getByLabel("물품명", { exact: true }).fill("수정한품목");
  await rows.first().getByLabel("단가(선택)", { exact: true }).fill("1100");
  const changed = preview.locator("tbody tr").first();
  await expect(changed.getByRole("rowheader")).toContainText("원문 금액과 차이");
  await expect(preview).toContainText("단가 450 → 1100");
  await expect(preview).toContainText("물품명 연습품목0 → 수정한품목");
  const list = preview.getByRole("region", { name: "검수표 품목 목록" });
  if ((page.viewportSize()?.width ?? 900) < 700) {
    expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const title = changed.locator('[data-field="품명"]');
    expect(await title.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await list.focus();
  await list.press("ArrowDown");
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  const edition = await preview.locator(".receipt-review-edition").innerText();
  expect(edition).not.toContain("미리보기 1판");
  await page.getByRole("button", { name: "미리보기 접기", exact: true }).click();
  await expect(preview).toHaveCount(0);
  await toggle.click();
  await expect(preview.locator(".receipt-review-edition")).toHaveText(edition);
  const snapshot = await preview.locator("tbody tr").allTextContents();
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole("button", { name: "검수표 인쇄·PDF" }).click();
  await page.emulateMedia({ media: "print" });
  const report = page.locator(".receipt-review-print");
  await expect(report).toBeVisible();
  await expect(preview).not.toBeVisible();
  expect(await report.locator("tbody tr").allTextContents()).toEqual(snapshot);
  await expect(report.locator(".receipt-review-edition")).toContainText(edition.split(" (한국")[0] + " · 인쇄");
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
    const sheets = text.map(value => value.replace(/\s+/gu, ""));
    expect(sheets[0]).toContain("C1000");
    for (const sheet of sheets.filter(value => /C10\d\d/u.test(value))) {
      expect(sheet).toContain("수량×단가");
      expect(sheet).toContain("원문금액");
    }
    const all = sheets.join("");
    expect(all).not.toMatch(/검수표인쇄|미리보기접기|로그아웃|물품대장|물품등록|재고등록/);
    expect(all.match(/C10\d\d/g)).toEqual(Array.from({ length: 80 }, (_, i) => "C" + (1000 + i)));
    for (const expected of ["검수초안", "원문금액과차이", "단가450→1100", "2031-04-09", "연습문구상사", "수정한품목", "C1000", "C1079", "연습품목79"]) {
      expect(all).toContain(expected);
    }
  } finally { await loading.destroy(); }
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(report).toHaveCount(0);
  await expect(preview.locator(".receipt-review-edition")).toHaveText(edition);
  expect(await page.evaluate(() => {
    const harness = (window as unknown as EvidenceWindow).evidenceHarness;
    return [harness.calls.length, harness.uploads.length];
  })).toEqual([0, 0]);
});
