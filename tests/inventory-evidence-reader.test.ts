import { expect, test, vi } from "vitest";
import { inventoryPdfTables, type EvidencePdfPage, type EvidencePdfToken } from "../src/inventory-evidence-pdf";
import { parseInventoryEvidenceTables } from "../src/inventory-evidence-parser";
import { createInventoryEvidenceReader } from "../src/inventory-evidence-reader";

const token = (text: string, x: number, y: number, width = 20): EvidencePdfToken => ({ text, x, y, width });
function page(number: number, name: string, quantity: string, amount: string): EvidencePdfPage {
  return { page: number, width: 595, height: 842, tokens: [
    token("상호", 59, 50, 18), token("SYNTHETIC_VENDOR", 89, 50, 85), token("성명", 185, 50, 18), token("PRIVATE_PERSON", 210, 50, 60),
    token("상호", 328, 50, 18), token("WRONG_RECEIVER", 356, 50, 90), token("주소", 59, 75), token("PRIVATE_ADDRESS", 90, 75, 120),
    token("거래일시", 45, 100, 34), token("상품명", 205, 100, 28), token("수량", 359, 100, 18), token("거래액", 430, 94, 28), token("VAT포함 원화", 415, 106, 58), token("비고", 521, 100, 18),
    token("2031", 42, 140, 18), token("04", 65, 140, 10), token("09", 80, 140, 10),
    token(name, 96, 134, 130), token("30개 포장 규격", 96, 146, 100), token(quantity, 365, 140, 8), token(amount, 426, 140, 35),
    token("총 거래액 합계", 340, 230, 75), token("3,300", 440, 230, 35),
    token("배송비 합계", 340, 250, 75), token("100", 440, 250, 35),
    token("할인금액", 340, 270, 75), token("0", 440, 270, 35),
    token("실제 총 결제 금액", 330, 290, 85), token("3,400", 440, 290, 35),
  ] };
}

test("spatial pages preserve wrapped names, purchase quantity and source pages without duplicating repeated totals", () => {
  const tables = inventoryPdfTables([page(1, "SYNTHETIC_FIRST", "2", "2,400"), page(2, "SYNTHETIC_SECOND", "1", "900")]);
  expect(tables).not.toBeNull();
  const preview = parseInventoryEvidenceTables(tables!, { filename: "synthetic-statement.pdf", format: "coupang" });
  expect(preview.lines).toHaveLength(2);
  expect(preview.lines[0]).toMatchObject({ name: "SYNTHETIC_FIRST 30개 포장 규격", quantity: 2, unitPrice: 1200, unit: "", evidence: { source: { page: 1 }, unitPriceSource: "derived", lineAmount: 2400 } });
  expect(preview.lines[1].evidence?.source.page).toBe(2);
  expect(preview.vendor).toBe("SYNTHETIC_VENDOR");
  expect(preview.date).toBe("2031-04-09");
  expect(preview.evidence).toMatchObject({ itemAmount: 3300, documentAmount: 3400, shippingAmount: 100, discountAmount: 0, reconciliation: "matched" });
  expect(preview.rawText).not.toMatch(/PRIVATE_PERSON|PRIVATE_ADDRESS|WRONG_RECEIVER/);
});

test("an unread page or ambiguous line amount is not silently omitted from a recognized statement", () => {
  expect(inventoryPdfTables([page(1, "SYNTHETIC_FIRST", "2", "2,400"), { page: 2, width: 595, height: 842, tokens: [token("UNRECOGNIZED", 50, 80)] }])).toBeNull();
  expect(inventoryPdfTables([page(1, "SYNTHETIC_FIRST", "2", "UNREADABLE")])).toBeNull();
});

test("a familiar PDF layout never creates a VAT claim absent from the original heading", () => {
  const pages = [page(1, "SYNTHETIC_FIRST", "2", "2,400"), page(2, "SYNTHETIC_SECOND", "1", "900")];
  for (const value of pages) value.tokens = value.tokens.filter(token => !token.text.includes("VAT"));
  const tables = inventoryPdfTables(pages)!;
  expect(tables[0].rows.find(row => row.row === 2)?.cells[3]).toBe("거래액");
  const preview = parseInventoryEvidenceTables(tables, { format: "coupang" });
  expect(preview.lines.every(line => line.evidence?.amountBasis === "unspecified")).toBe(true);
  expect(preview.evidence?.reconciliation).toBe("matched");
});

test("file reader decodes a real text file without sending it to the OCR service", async () => {
  const ocr = { recognize: vi.fn() }, reader = createInventoryEvidenceReader(ocr);
  const csv = '거래처,SYNTHETIC_VENDOR\n거래일,2031-04-09\n품명,수량,단위,단가,금액\nSYNTHETIC_ITEM,2,개,1250,2500';
  const preview = await reader(new File([csv], "synthetic.csv"), () => {});
  expect(preview.lines).toHaveLength(1); expect(preview.lines[0]).toMatchObject({ name: "SYNTHETIC_ITEM", quantity: 2, unit: "개", unitPrice: 1250 });
  expect(ocr.recognize).not.toHaveBeenCalled();
});

test("pre-cancelled reads, false PDF extensions and legacy spreadsheets fail before OCR", async () => {
  const ocr = { recognize: vi.fn() }, reader = createInventoryEvidenceReader(ocr), controller = new AbortController(); controller.abort();
  await expect(reader(new File(["x"], "synthetic.csv"), () => {}, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  await expect(reader(new File(["not a PDF"], "synthetic.pdf"), () => {})).rejects.toThrow("실제 파일 형식");
  await expect(reader(new File(["x"], "synthetic.xls"), () => {})).rejects.toThrow("XLSX로 저장");
  await expect(reader(new File(["x"], "synthetic.tsv"), () => {})).rejects.toThrow("표 붙여 넣기");
  expect(ocr.recognize).not.toHaveBeenCalled();
});
