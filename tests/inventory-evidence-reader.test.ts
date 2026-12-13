import { expect, test, vi } from "vitest";
import { inventoryPdfTables, type EvidencePdfPage, type EvidencePdfToken } from "../src/inventory-evidence-pdf";
import { parseInventoryEvidenceTables } from "../src/inventory-evidence-parser";
import { createInventoryEvidenceReader, createInventoryRegionReader } from "../src/inventory-evidence-reader";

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

test("a positioned PDF statement keeps physical rows and a missing quantity with separate names and printed sequence", () => {
  const source = page(1, "SYNTHETIC_FIRST", "2", "2,400");
  const label = source.tokens.find(t => t.text === "상품명")!;
  label.text = "제품명";
  source.tokens.push(token("연번", 26, 100, 14), token("01", 26, 140, 12),
    token("02", 26, 174, 12), token("SYNTHETIC_NEXT", 96, 168, 120), token("합성 추가 규격", 96, 180, 85),
    token("900", 426, 174, 27));
  const tables = inventoryPdfTables([source])!;
  const preview = parseInventoryEvidenceTables(tables, { format: "coupang" });
  expect(tables[0].sheet).toBe("1쪽");
  expect(preview.lines).toHaveLength(2);
  expect(preview.lines.map(line => [line.evidence?.source.printedNumber, line.quantity, line.evidence?.lineAmount])).toEqual([
    ["01", 2, 2400], ["02", null, 900],
  ]);
  expect(preview.lines[1].name).toBe("SYNTHETIC_NEXT 합성 추가 규격");
  expect(preview.lines[1].evidence?.unconfirmedFields).toContain("quantity");
  expect(preview.lines[1].evidence?.source.continuationRows).toHaveLength(2);
});

test("an unread page or ambiguous line amount is not silently omitted from a recognized statement", () => {
  expect(inventoryPdfTables([page(1, "SYNTHETIC_FIRST", "2", "2,400"), { page: 2, width: 595, height: 842, tokens: [token("UNRECOGNIZED", 50, 80)] }])).toBeNull();
  expect(inventoryPdfTables([page(1, "SYNTHETIC_FIRST", "2", "UNREADABLE")])).toBeNull();
});

test("a familiar PDF layout never creates a VAT claim absent from the original heading", () => {
  const pages = [page(1, "SYNTHETIC_FIRST", "2", "2,400"), page(2, "SYNTHETIC_SECOND", "1", "900")];
  for (const value of pages) value.tokens = value.tokens.filter(token => !token.text.includes("VAT"));
  const tables = inventoryPdfTables(pages)!;
  expect(tables[0].rows.find(row => row.row === tables[0].headerRow)?.cells[3]).toBe("거래액");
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

async function readPositionedReceipt(rows: string[][], uncertainNameRow = -1, rawText = rows.map(row => row.filter(Boolean).join("  ")).join("\n")) {
  const tokens = rows.flatMap((row, i) => row.flatMap((text, col) => text ? [{
    text, x: 20 + col * 110, y: 20 + i * 24, width: Math.min(96, text.length * 7),
    height: 10, confidence: i === uncertainNameRow && col === 0 ? 50 : 98,
  }] : []));
  const recognize = vi.fn(async () => ({
    rawText, date: "", vendor: "", reference: "", lines: [], warnings: [],
    layoutPages: [{ page: 1, width: 640, height: 600, text: rawText, tokens }],
  }));
  return createInventoryEvidenceReader({ recognize })(new File(["photo"], "synthetic.jpg"), () => {});
}

test("a printed PDF serial keeps a wrapped product when neither quantity nor amount was printed", () => {
  const source = page(1, "합성 첫 물품", "2", "2,400");
  source.tokens.push(token("연번", 26, 100, 14), token("01", 26, 140, 12),
    token("02", 26, 174, 12), token("합성 둘째", 96, 168, 90), token("필통 12색", 96, 180, 78));
  const tables = inventoryPdfTables([source])!;
  const preview = parseInventoryEvidenceTables(tables, { format: "coupang" });
  expect(preview.lines).toHaveLength(2);
  expect(preview.lines[1]).toMatchObject({
    name: "합성 둘째 필통 12색", quantity: null, unitPrice: null,
    evidence: { source: { printedNumber: "02" }, lineAmount: null },
  });
});

test("a synthetic statement with 13 complete item rows preserves every item", async () => {
  const products = Array.from({ length: 13 }, (_, index) => [
    "합성 문구 " + (index + 1), "2", "500", "1000",
  ]);
  const result = await readPositionedReceipt([
    ["품명", "수량", "단가", "금액"],
    ...products,
    ["합계 금액", "", "", "13000"],
  ]);
  expect(result.lines.map(line => line.name)).toEqual(products.map(row => row[0]));
  expect(result.lines.every(line => line.quantity === 2 && line.unitPrice === 500)).toBe(true);
});

test("reviewing both regions of a synthetic two-column scan keeps 23 items and flags an unclear cell", async () => {
  const file = new File(["simulated two-column scan"], "synthetic-two-column.jpg");
  const reader = createInventoryRegionReader({
    async recognizeRegion(_file, region) {
      const left = region.x < .5;
      const items = Array.from({ length: left ? 12 : 11 }, (_, index) => [
        "합성 물품 " + (index + (left ? 1 : 13)), "2", "500", "1000",
      ]);
      const rows = [["품명", "수량", "단가", "금액"], ...items];
      const text = rows.map(row => row.join("\t")).join("\n");
      const tokens = rows.flatMap((row, index) => row.map((text, column) => ({
        text, x: 15 + column * 110, y: 20 + index * 24, width: Math.min(96, text.length * 7), height: 10,
        confidence: !left && index === 1 && column === 0 ? 50 : 98,
      })));
      return {
        date: "", vendor: "", reference: "", rawText: text, lines: [], warnings: [],
        layoutPages: [{ page: 1, width: 455, height: 390, text, tokens }],
      };
    },
  });
  const [left, right] = await Promise.all([0, .52].map(x =>
    reader(file, { page: 1, x, y: 0, width: .48, height: 1 }, () => {})));
  expect([...left.lines, ...right.lines].map(line => line.name))
    .toEqual(Array.from({ length: 23 }, (_, index) => index === 12 ? "" : "합성 물품 " + (index + 1)));
  expect(right.lines[0].evidence?.unconfirmedFields).toContain("name");
  expect(right.lines[0].evidence?.source.row).toBe(2);
  expect(right.rawText).not.toContain("합성 물품 13");
  expect(right.sourceTables?.[0].rows[1].uncertainCells).toContain(0);
  expect(right.ocrReview?.join(" ")).toContain("이름을 원본에서");
});

test("a synthetic card slip without item lines creates zero stock candidates", async () => {
  const result = await readPositionedReceipt([
    ["카드매출전표"], ["거래일자", "2031-04-09"], ["결제금액", "15000"], ["카드승인내역"], ["승인번호", "SYNTHETIC_APPROVAL"],
  ]);
  expect(result.lines).toEqual([]);
  expect(result.rawText).not.toContain("SYNTHETIC_APPROVAL");
});

test("a recognized retail grid keeps numbered two-line products, orphan quantities and the original code rows", async () => {
  const result = await readPositionedReceipt([
    ["코드", "품명및 규격", "수량", "단가", "금액"],
    ["1", "합성 연필 12개"], ["7300000000101", "", "2", "450", "900"],
    ["", "ER"], ["03", "", "3", "200", "600"], ["받을금액", "1500"],
  ]);
  expect(result.sourceTables?.[0].headerRow).toBe(1);
  expect(result.sourceTables?.[0].rows.some(row => row.cells.includes("7300000000101"))).toBe(true);
  expect(result.lines).toHaveLength(2);
  expect(result.lines[0]).toMatchObject({ name: "합성 연필 12개입", spec: "12개", quantity: 2, evidence: { productCode: "7300000000101", source: { page: 1 } } });
  expect(result.lines[1]).toMatchObject({ name: "", unitPrice: 200, quantity: 3, evidence: { lineAmount: 600 } });
  expect(result.ocrReview?.join(" ")).toContain("이름을 원본에서");
});

test("a restaurant's horizontal fiscal block and uncertain grid spelling survive the same photo intake", async () => {
  const result = await readPositionedReceipt([
    ["품명", "단가", "수량", "금액"], ["합성 정식", "5500", "2", "11000"], ["합성 차", "1500", "1", "1500"],
    ["<<2% D/C>>", "-180"], ["주문합계", "공급가", "부가세"], ["12320", "11200", "1120"],
    ["총할인금액", ": 180"], ["합계 금액", ": 12320"], ["카드승인내역"], ["승인번호", "PRIVATE_CODE"],
  ], 1);
  expect(result.sourceTables?.[0].headerRow).toBe(1);
  expect(result.sourceTables?.[0].rows[1].uncertainCells).toContain(0);
  expect(result.lines.map(line => line.name)).toEqual(["", "합성 차"]);
  expect(result.lines[0].evidence?.unconfirmedFields).toContain("name");
  expect(result.ocrReview?.join(" ")).toContain("이름을 원본에서");
  expect(result.evidence).toMatchObject({ itemAmount: 12500, documentAmount: 12320, discountAmount: 180, orderAmount: 12320, supplyAmount: 11200, taxAmount: 1120, reconciliation: "matched" });
  expect(result.rawText).not.toContain("PRIVATE_CODE");
});

test("a numbered POS item's weak figures stay blank without moving a different item's values", async () => {
  const text = "번호 코드 품명 및 규격 수량 단가 금액\n01 합성 연필\nSKU-001 2 100 200\n02 합성 종이\nSKU-002 3 300 900";
  const tokens = text.split("\n").flatMap((line, row) => line.split(" ").map((value, column) => ({
    ...token(value, 12 + column * 62, 20 + row * 24, 40),
    confidence: row === 2 && column === 2 ? 60 : 97,
  })));
  const reader = createInventoryEvidenceReader({ recognize: async () => ({
    date: "", vendor: "", reference: "", rawText: text, warnings: [], lines: [],
    layoutPages: [{ page: 1, width: 600, height: 145, text, tokens }],
  }) });
  const result = await reader(new File(["pixels"], "mock-pos.png"), () => {});
  expect(result.lines.map(line => [line.evidence?.source.printedNumber, line.quantity, line.unitPrice, line.evidence?.lineAmount])).toEqual([
    ["01", 2, null, 200], ["02", 3, 300, 900],
  ]);
  expect(result.lines[0].evidence?.unconfirmedFields).toContain("unitPrice");
});

test("a mixed POS name-shaped code is preserved when legible but remains blank when its original letters are weak", async () => {
  const rows = [
    ["품명", "수량", "단가", "금액"],
    ["합성 필통"], ["ARRAY", "2", "1000", "2000"],
    ["A4", "3", "4500", "13500"], ["PEN", "1", "300", "300"],
  ];
  const clear = await readPositionedReceipt(rows);
  expect(clear.lines.slice(1).map(line => [line.name, line.quantity, line.unitPrice, line.evidence?.productCode])).toEqual([
    ["A4", 3, 4500, undefined], ["PEN", 1, 300, undefined],
  ]);
  expect(clear.lines[1].evidence?.warnings).toContainEqual(expect.stringContaining("품명 글자"));
  const low = await readPositionedReceipt(rows, 3);
  expect(low.lines[1]).toMatchObject({ name: "", quantity: 3, unitPrice: 4500, evidence: {
    lineAmount: 13500, unconfirmedFields: ["name"],
  } });
  expect(low.lines[2].name).toBe("PEN");
});

test("an unresolved adjacent slip retains both original readings without assigning its total to the item rows", async () => {
  const result = await readPositionedReceipt([
    ["품명", "단가", "수량", "금액"], ["합성 정식", "5500", "2", "11000"],
    ["상품합계", "", "", "11000"], ["할인금액", "", "", "손상"], ["결제금액", "", "", "10800"],
  ], -1, "품명 단가 수량 금액\n합성 정식 5500 2 11000\n합성 정식\n상품합계 11000\n할인금액 -200 단편\n결제금액 10800 단편");
  expect(result.lines[0]).toMatchObject({ name: "합성 정식", quantity: 2, unitPrice: 5500 });
  expect(result.sourceTables?.[0].rows.at(-1)?.cells).toContain("10800");
  expect(result.evidence).toMatchObject({ documentAmount: null, discountAmount: null, reconciliation: "unavailable" });
  expect(result.ocrReview?.join(" ")).toContain("한 전표의 품목 영역");
});

test("a selected unclassified region retains its cells and page for manual review, but an empty area cannot become a draft", async () => {
  const crop = { page: 2, x: .2, y: .4, width: .5, height: .1 };
  const file = new File(["pixels"], "scan.pdf");
  const draft = { date: "", vendor: "", reference: "", rawText: "", warnings: [], lines: [] };
  async function read(text: string, page = 2) {
    return createInventoryRegionReader({ recognizeRegion: async () => ({ ...draft, rawText: "OUTSIDE WHOLE PAGE",
      layoutPages: [{ page, width: 100, height: 30, text, tokens: [] }] }) })(file, crop, () => {});
  }
  const preview = await read("미분류 후보\nAX-9");
  expect(preview.lines).toHaveLength(0);
  expect(preview.rawText).toBe("");
  expect(preview.sourceTables?.[0].rows).toEqual([
    { row: 1, page: 2, cells: ["미분류", "후보"] }, { row: 2, page: 2, cells: ["AX-9"] },
  ]);
  const damaged = await read("품명 수량 단가 금액\n합성펜 3 판독불명");
  expect(damaged.lines).toEqual([]);
  expect(damaged.sourceTables?.[0].rows.at(-1)?.cells).toEqual(["합성펜", "3", "판독불명"]);
  await expect(read("  \n ")).rejects.toThrow("읽을 글자");
  await expect(read("---")).rejects.toThrow("읽을 글자");
  await expect(read("잘못된 쪽", 1)).rejects.toThrow("선택한 쪽");
  const emptyLayout = { page: 2, width: 80, height: 20, tokens: [] };
  const blankReader = createInventoryRegionReader({ recognizeRegion: async () => ({
    ...draft, rawText: "이전 전체 페이지의 텍스트", layoutPages: [emptyLayout],
  }) });
  await expect(blankReader(file, crop, () => {})).rejects.toThrow("읽을 글자");

});

test("manual mapping of an unheaded POS crop links the item to its real printed row even after initial blank lines", async () => {
  const text = "\n\n01 합성 펜\nSKU-09 3 100 300";
  const tokens = [
    token("01", 5, 10), token("합성", 41, 10), token("펜", 75, 10),
    token("SKU-09", 5, 33), token("3", 91, 33), token("100", 137, 33), token("300", 179, 33),
  ];
  const preview = await createInventoryRegionReader({ recognizeRegion: async () => ({
    date: "", vendor: "", reference: "", rawText: text.trim(), warnings: [], lines: [],
    layoutPages: [{ page: 2, width: 210, height: 60, text, tokens }],
  }) })(new File(["pixels"], "scan.pdf"), { page: 2, x: .1, y: .4, width: .5, height: .1 }, () => {});
  const item = preview.lines[0];
  expect(item).toMatchObject({ name: "합성 펜", quantity: null, unitPrice: null, evidence: {
    source: { page: 2, row: 3, printedNumber: "01" }, lineAmount: 300, unconfirmedFields: ["quantity", "unitPrice"],
  } });
  expect(item.raw).not.toMatch(/\b(?:3|100)\b/u);
  expect(preview.sourceTables?.[0].rows.find(row => row.row === 4)?.cells).toContain("100");
  expect(preview.sourceTables?.[0].rows.find(row => row.row === item.evidence!.source.row)?.cells.join(" ")).toBe("01 합성 펜");
});

test("region review retains all 101–999 item rows for subset selection while the full import and raw source keep their own limits", async () => {
  const file = new File(["pixels"], "large-receipt.png");
  const region = { page: 1, x: .1, y: .02, width: .83, height: .95 };
  function draft(items: number) {
    const content = ["품명\t수량\t단가\t금액", ...Array.from({ length: items }, (_, i) => "소모품 " + (i + 1) + "\t1\t100\t100")].join("\n");
    return { rawText: content, date: "", vendor: "", reference: "", lines: [], warnings: [],
      layoutPages: [{ page: 1, width: 200, height: 2000, text: content, tokens: [] }] };
  }
  const read = (n: number) => createInventoryRegionReader({ recognizeRegion: async () => draft(n) })(file, region, () => {});
  for (const count of [101, 999]) {
    const manual = await read(count);
    expect(manual.lines).toEqual([]);
    expect(manual.sourceTables?.[0].rows).toHaveLength(count + 1);
    expect(manual.sourceTables?.[0].rows.at(-1)?.cells[0]).toBe("소모품 " + count);
    expect(manual.warnings.join(" ")).toContain("100행");
  }
  expect((await read(100)).lines).toHaveLength(100);
  await expect(read(1000)).rejects.toThrow("1,000행");
  await expect(createInventoryEvidenceReader({ recognize: async () => draft(101) })(file, () => {})).rejects.toThrow("100행");
});
