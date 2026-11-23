import { describe, expect, it } from "vitest";
import { receiptPaperFrame } from "../src/receipt-photo-frame";
import { attachReceiptRowRegions } from "../src/receipt-row-regions";
import { extractSelectedReceiptMetadata } from "../src/receipt-metadata";
import type { InventoryReceiptPreview } from "../src/inventory-receipt";
import type { ReceiptLayoutPage } from "../src/operations-types";

function photo(sheets: number[][]) {
  const width = 100, height = 140, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const paper = sheets.some(([l, t, r, b]) => x >= l && x < r && y >= t && y < b);
    const print = y % 17 === 0 && x > 36 && x < 64;
    data.set(paper ? print ? [35, 35, 35, 255] : [240, 235, 224, 255] : [158, 98, 55, 255], (y * width + x) * 4);
  }
  return receiptPaperFrame(data, width, height);
}

const word = (text: string, x: number, y: number) => ({ text, x, y, width: 10, height: 4 });
const template = (): InventoryReceiptPreview => ({ date: "", reference: "", vendor: "", rawText: "", warnings: [],
  lines: [{ categorySource: "missing", categoryReason: "", category: "", name: "합성 문구", spec: "", unit: "", quantity: 2,
    unitPrice: 600, acquisitionDate: "", raw: "합성 문구", evidence: { source: { row: 2 },
      productCode: "ABC123", supplyAmount: null, taxAmount: null, lineAmount: 1200, amountBasis: "unspecified", unitPriceSource: "explicit", warnings: [] } }] });
const layout: ReceiptLayoutPage = { page: 2, width: 100, height: 100, sourceFrame: { x: .2, y: .3, width: .6, height: .5 },
  tokens: [word("합성", 10, 10), word("문구", 25, 10), word("ABC123", 10, 20), word("2", 50, 20), word("1200", 80, 20)] };

describe("original receipt images for comparison", () => {
  it("frames a single sheet conservatively, retaining every printed pixel with padding", () => {
    const result = photo([[20, 10, 80, 130]])!;
    expect(result.x).toBeLessThan(.20); expect(result.x + result.width).toBeGreaterThan(.80);
    expect(result.y).toBeLessThan(10 / 140); expect(result.y + result.height).toBeGreaterThan(130 / 140);
    expect(result.width).toBeLessThan(.8);
    expect(photo([[3, 10, 45, 130], [55, 10, 97, 130]])).toBeNull();
    expect(photo([])).toBeNull();
  });

  it("maps both physical POS lines back to their own original page, including a rectified photograph", () => {
    const original = attachReceiptRowRegions(template(), [layout]).lines[0].evidence!.source;
    expect(original.page).toBe(2); expect(original.region?.x).toBeCloseTo(.254);
    expect(original.region?.y).toBeCloseTo(.335);
    expect(original.region?.y! + original.region?.height!).toBeCloseTo(.415);
    const tilted = { ...layout, perspective: { leftTop: .10, leftBottom: .05, rightTop: .85, rightBottom: .95, start: -.2, span: 1.4 } };
    const corrected = attachReceiptRowRegions(template(), [tilted]).lines[0].evidence!.source.region!;
    expect(corrected.x).toBeLessThan(original.region!.x);
    expect(corrected.y).toBeCloseTo(original.region!.y);
  });

  it("does not assign a guessed crop to a duplicated title, neighboring title substring or unmapped layout", () => {
    expect(attachReceiptRowRegions(template(), [layout, { ...layout, page: 1 }]).lines[0].evidence!.source.region).toBeUndefined();
    const substring = template(); substring.lines[0].name = "문";
    expect(attachReceiptRowRegions(substring, [layout]).lines[0].evidence!.source.region).toBeUndefined();
    expect(attachReceiptRowRegions(template(), [{ ...layout, sourceFrame: undefined }]).lines[0].evidence!.source.region).toBeUndefined();
  });

  it("reads field-only values in their own boxes and leaves conflicting or private fields for review", () => {
    expect(extractSelectedReceiptMetadata("합성 문구", "vendor")).toEqual({ date: "", vendor: "합성 문구" });
    expect(extractSelectedReceiptMetadata("2031. 4. 9.", "date")).toEqual({ date: "2031-04-09", vendor: "" });
    expect(extractSelectedReceiptMetadata("2031-04-09\n2031-04-10", "date").date).toBe("");
    expect(extractSelectedReceiptMetadata("카드번호 1111-xxxx", "vendor").vendor).toBe("");
    expect(extractSelectedReceiptMetadata("배송예정일 2031-04-09", "date").date).toBe("");
  });
});
