import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { readFile } from "node:fs/promises";

// Node uses a local PDF.js worker in this reader integration test.
vi.mock("pdfjs-dist/legacy/build/pdf.worker.mjs?url", () => ({
  default: import.meta.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
}));
import { createInventoryEvidenceReader } from "../src/inventory-evidence-reader";
import { canSimplifyIntakeReview, matchesRecordedIntake } from "../src/inventory-intake-readiness";
import { needsHistoryReview, singleReceiptFacts } from "../src/inventory-single-receipt";
import type { InventoryTransaction } from "../src/smart-inventory-types";
import type { InventoryReceiptPreview } from "../src/inventory-receipt";

const csv = [
  "거래처,합성문구", "거래일,2026-11-23", "상품코드,상품명,규격,단위,수량,단가,금액",
  "P-1,합성 노트,A4,권,3,2500,7500", "P-2,합성 파일,A5,개,2,500,1000", "총결제금액,8500",
].join("\n");

async function ready(text = csv) {
  const file = new File([text], "test.csv", { type: "text/csv" });
  const preview = await createInventoryEvidenceReader({ recognize: vi.fn() })(file, () => {});
  const rows = preview.lines.map((line, index) => ({
    itemId: "existing-" + index, name: line.name, spec: line.spec, unit: line.unit,
    quantity: String(line.quantity), unitPrice: String(line.unitPrice), evidence: line.evidence,
  }));
  return { fileName: file.name, fileType: file.type, documentCount: 1, alreadyRecorded: false, preview, rows, issues: [] };
}

describe("simplified intake review", () => {
  it("opens confirmation for a reconciled, fully matched CSV, preserving its source and draft", async () => {
    const input = await ready();
    const before = structuredClone(input);
    expect(canSimplifyIntakeReview(input)).toBe(true);
    expect(input).toEqual(before);
  });

  it("offers only complete original grids with the same printed amounts and units", async () => {
    const { fileName: name, fileType: type, preview, rows } = await ready();
    const read = () => singleReceiptFacts({ name, type }, preview, rows);
    expect(read()).toEqual({ noPrices: false });
    const original = preview.sourceTables![0].rows.find(row => row.cells.includes("P-2"))!;
    original.cells[4] = "2?";
    expect(read()).toBeUndefined();
    original.cells[4] = "2";
    rows[0].itemId = rows[1].itemId;
    expect(read()).toBeUndefined();
    rows[0].itemId = "existing-0";
    rows[0].unit = "BOX";
    expect(read()).toBeUndefined();
    rows[0].unit = "권";
    preview.evidence!.documentAmount = 8000;
    expect(read()).toBeUndefined();
    preview.evidence!.documentAmount = 8500;
    expect(read()).toBeDefined();
    preview.sourceReading = "ocr";
    expect(read()).toBeUndefined();
  });

  it("keeps malformed or disputed numbers and more than one missing quantity in detailed review", async () => {
    const sample = async (first: string, second: string) => {
      const { fileName: name, fileType: type, preview, rows } = await ready([
        "물품명,규격,단위,수량,거래처,취득일,분류",
        "색연필,파랑,팩," + first + ",합성문구,2031-04-09,미술용품",
        "문구류,소형,개," + second + ",합성문구,2031-04-09,사무용품",
      ].join("\n"));
      const actual = rows.map(row => ({ ...row, quantity: row.quantity === "null" ? "" : row.quantity, unitPrice: "" }));
      return singleReceiptFacts({ name, type }, preview, actual);
    };
    expect(await sample("", "2")).toEqual({ noPrices: true, question: { row: 0, field: "quantity" } });
    expect(await sample("", "")).toBeUndefined();
    expect(await sample("미확인", "2")).toBeUndefined();
    expect(await sample("1e3", "2")).toBeUndefined();
    const { fileName: name, fileType: type, preview, rows } = await ready(csv.replace("2500", "확인 필요"));
    expect(singleReceiptFacts({ name, type }, preview, rows)).toBeUndefined();
  });

  it("allows a single native worksheet or PDF text grid only with all of the same evidence", async () => {
    for (const [name, type, method] of [
      ["test.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "spreadsheet"],
      ["test.pdf", "application/pdf", "pdf-text"],
    ] as const) {
      const input = await ready();
      input.preview.sourceReading = method;
      for (const line of input.preview.lines) line.evidence!.source.filename = name;
      expect(canSimplifyIntakeReview({ ...input, fileName: name, fileType: type })).toBe(true);
      input.preview.sourceReading = "ocr";
      input.preview.ocrReview = [];
      expect(canSimplifyIntakeReview({ ...input, fileName: name, fileType: type })).toBe(false);
    }
  });

  it("uses a native PDF table and sends a PDF without text to OCR", async () => {
    for (const native of [true, false]) {
      const pdf = await PDFDocument.create(), page = pdf.addPage();
      const data = [
        ["vendor: ACME"], ["date: 2026-11-23"],
        ["name", "spec", "unit", "qty", "price", "amount"],
        ["Notebook", "A4", "box", "3", "2500", "7500"], ["합계", "7500"],
      ];
      if (native) {
        pdf.registerFontkit(fontkit);
        const font = await pdf.embedFont(await readFile(new URL("../src/assets/inventory/NotoSansKR-Regular.ttf", import.meta.url)), { subset: true });
        data.forEach((cells, row) => cells.forEach((text, col) =>
          page.drawText(text, { x: 40 + col * 80, y: 710 - row * 30, size: 12, font })));
      }
      const file = new File([new Uint8Array(await pdf.save())], "native.pdf", { type: "application/pdf" });
      const recognize = vi.fn(async () => ({ rawText: csv.replaceAll(",", "\t"), date: "", vendor: "", reference: "", lines: [], warnings: [] }));
      const read = createInventoryEvidenceReader({ recognize })(file, () => {});
      if (!native) {
        const preview = await read;
        expect(recognize).toHaveBeenCalledOnce();
        expect(preview.sourceReading).toBe("ocr");
        continue;
      }
      const preview = await read;
      expect(recognize).not.toHaveBeenCalled();
      const rows = preview.lines.map(line => ({ ...line, itemId: "existing", quantity: String(line.quantity), unitPrice: String(line.unitPrice) }));
      expect(canSimplifyIntakeReview({ fileName: file.name, fileType: file.type, documentCount: 1, alreadyRecorded: false, issues: [], rows, preview })).toBe(true);
    }
  }, 30000);

  it("keeps images, unknown readers, multiple documents, sheets and manual review issues in review", async () => {
    const input = await ready();
    expect(canSimplifyIntakeReview({ ...input, fileType: "image/jpeg" })).toBe(false);
    expect(canSimplifyIntakeReview({ ...input, fileName: "image.jpg" })).toBe(false);
    expect(canSimplifyIntakeReview({ ...input, documentCount: 2 })).toBe(false);
    expect(canSimplifyIntakeReview({ ...input, issues: [{ row: 0, field: "quantity", message: "확인" }] })).toBe(false);
    for (const patch of [{ sourceReading: undefined }, { sourceTables: undefined }, { sourceTables: Array(2).fill(input.preview.sourceTables![0]) },
      { ocrReview: ["양식 확인"] }, { warnings: ["검수 안내"] }]) {
      expect(canSimplifyIntakeReview({ ...input, preview: { ...input.preview, ...patch } })).toBe(false);
    }
  });

  it.each([
    ["missing supplier", csv.replace("합성문구", "")],
    ["invalid date", csv.replace("2026-11-23", "2026-02-31")],
    ["missing total", csv.replace("총결제금액,8500", "")],
    ["mismatched total", csv.replace("총결제금액,8500", "총결제금액,8000")],
    ["ambiguous vendor code", csv.replace("P-2", "P-1")],
    ["code as a name", csv.replace("합성 노트", "1234567")],
    ["omitted row with no product name", csv.replace("총결제금액", "P-3,,,권,2,0,0\n총결제금액")],
    ["arithmetic mismatch", csv.replace("3,2500", "2,2500")],
    ["derived price", csv.replace("3,2500", "3,")],
    ["mixed document references", csv.replace("거래처,", "증빙번호,001\n증빙번호,002\n거래처,")],
  ])("requires review for %s", async (_, source) => {
    expect(canSimplifyIntakeReview(await ready(source))).toBe(false);
  });

  it("keeps an existing receipt in review despite different filenames or printed order", async () => {
    const input = await ready();
    const entry: Extract<InventoryTransaction, {entity: "purchase"}> = {
      entity: "purchase", voided: false, priceKnown: [true, true],
      record: { id: "record", revision: 1, updatedAt: "2026-11-23", updatedBy: "operator", data: {
        date: input.preview.date, vendor: "합성 문구", documentType: "statement", evidenceId: null, reference: "REF-001", notes: "",
        lines: [...input.rows].reverse().map(row => ({ itemId: row.itemId, quantity: Number(row.quantity), unitPrice: Number(row.unitPrice) })),
      } },
    };
    const matches = () => matchesRecordedIntake(input.preview, input.rows, [entry]);
    expect(matches()).toBe(true);
    expect(canSimplifyIntakeReview({ ...input, alreadyRecorded: matches() })).toBe(false);
    expect(canSimplifyIntakeReview({ ...input, alreadyRecorded: undefined })).toBe(false);
    entry.voided = true;
    expect(matches()).toBe(true);
    entry.record.data.lines[0].quantity++;
    expect(matches()).toBe(false);
    expect(needsHistoryReview(input.preview, [entry])).toBe(true);
    input.preview.reference = "REF-001";
    expect(matches()).toBe(true);
    input.preview.date = "2026-11-24";
    expect(needsHistoryReview(input.preview, [entry])).toBe(true);
    entry.record.data.vendor = "다른 상점";
    expect(needsHistoryReview(input.preview, [entry])).toBe(false);
    expect(matches()).toBe(false);
  });

  it("rejects duplicate SKU or source rows, destination mismatches, uncertain cells and undetected headers", async () => {
    const input = await ready();
    for (const patch of [{ itemId: "" }, { itemId: input.rows[1].itemId }, { name: "다른 품목" },
      { quantity: "2" }, { unitPrice: "3750" }, { unit: "박스" }, { spec: "다른 규격" }]) {
      expect(canSimplifyIntakeReview({ ...input, rows: [{ ...input.rows[0], ...patch }, input.rows[1]] })).toBe(false);
    }
    for (const apply of [
      (p: InventoryReceiptPreview) => { p.lines[1].evidence!.source.row = p.lines[0].evidence!.source.row; },
      (p: InventoryReceiptPreview) => { p.sourceTables![0].rows[3].uncertainCells = [2]; },
      (p: InventoryReceiptPreview) => { p.sourceTables![0].headerRow = undefined; },
      (p: InventoryReceiptPreview) => { p.sourceTables![0].rows[3].formulaCells = { 6: { expression: "E4*F4", cachedValue: "7500" } }; },
    ]) {
      const preview = structuredClone(input.preview);
      apply(preview);
      expect(canSimplifyIntakeReview({ ...input, preview })).toBe(false);
    }
  });
});
