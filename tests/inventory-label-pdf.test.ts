import { afterAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PDFDocument, PrintScaling, TextRenderingMode } from "pdf-lib";
import type { PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api";
import fontkit from "@pdf-lib/fontkit";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { BarcodeFormat, BrowserMultiFormatReader, BrowserQRCodeReader } from "@zxing/browser";
import {
  generateInventoryLabelPDF,
  generateLibraryLabelPreview,
  generateLibraryLabelSheets,
  generateInventoryLabelsPDF,
  generateRecipientQrPDF,
  isInventoryPrintQrCode,
  productLabelTotal,
  validateInventoryLabelCode,
  type InventoryLabelInput,
} from "../src/inventory-label-pdf";
import { encodeLibraryQR, parseLibraryQR } from "../src/library-field";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "../src/smart-inventory-model";
import { readInventorySheetCodes } from "./auth-e2e/inventory-sheet-codes";

const projectId = "91000000-0000-4000-8000-000000000001";
const itemId = "92000000-0000-4000-8000-000000000001";
const token = "93000000-0000-4000-8000-000000000001";
const fontBytes = new Uint8Array(readFileSync("src/assets/inventory/NotoSansKR-Regular.ttf"));
const institutionLogo = readFileSync("src/assets/institution-logo.png");
const institutionLogoBytes = new Uint8Array(institutionLogo);
const logoAspect = institutionLogo.readUInt32BE(16) / institutionLogo.readUInt32BE(20);
const item: InventoryLabelInput = {
  projectId, itemId, category: "문구류", name: "합성 연필", spec: "시험용 HB · 12개입",
  quantity: 7, unit: "상자", acquiredOn: "2026-11-12", location: "합성 스피드랙 1칸",
};
const mm = (n: number) => n * 72 / 25.4;

it("requests actual-size printing for selected book labels and the preview", async () => {
  const options = { fontBytes, institutionLogoBytes };
  const selected = await generateLibraryLabelSheets([{
    serial: 1, title: "합성 검수책", payload: encodeLibraryQR(projectId, itemId),
  }], options);
  const preview = await generateLibraryLabelPreview(options);
  for (const bytes of [selected, preview]) {
    const document = await PDFDocument.load(bytes);
    expect(document.catalog.getOrCreateViewerPreferences().getPrintScaling()).toBe(PrintScaling.None);
  }
});

vi.stubGlobal("DOMMatrix", DOMMatrix);
vi.stubGlobal("ImageData", ImageData);
vi.stubGlobal("Path2D", Path2D);
afterAll(() => vi.unstubAllGlobals());

async function openedPDF(bytes: Uint8Array) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  return { task, pdf: await task.promise };
}

type Bounds = { x: number; y: number; width: number; height: number };

async function printMarks(page: PDFPageProxy) {
  const { OPS, Util } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { fnArray, argsArray } = await page.getOperatorList();
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [], codes: Bounds[] = [], logos: Bounds[] = [];
  // A code is a square vector form, while the institution wordmark is a PNG.
  // Measure the placed objects independently of the generator's layout constants.
  const bounds = ([left, bottom, right, top]: readonly number[]) => ({
    x: matrix[4] + left * matrix[0], y: matrix[5] + bottom * matrix[3],
    width: (right - left) * matrix[0], height: (top - bottom) * matrix[3],
  });
  for (const [index, op] of fnArray.entries()) {
    const args = argsArray[index];
    if (op === OPS.save) stack.push(matrix);
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop()!;
    else if (op === OPS.transform) matrix = Util.transform(matrix, args);
    else if (op === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (args[0]) matrix = Util.transform(matrix, args[0]);
      codes.push(bounds(args[1]));
    } else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) logos.push(bounds([0, 0, 1, 1]));
  }
  return { codes, logos };
}

async function inspectSheet(page: PDFPageProxy) {
  const viewport = page.getViewport({ scale: 300 / 72 });
  expect(page.view[2]).toBeCloseTo(mm(210), 3);
  expect(page.view[3]).toBeCloseTo(mm(297), 3);
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D, viewport }).promise;
  const content = await page.getTextContent();
  const runs = content.items.filter((run): run is TextItem => "str" in run && !!run.str.trim());
  return {
    ...await printMarks(page), runs,
    cropMm(left: number, top: number, width: number, height: number) {
      const px = (value: number) => Math.round(mm(value) * viewport.scale);
      return canvas.getContext("2d").getImageData(px(left), px(top), px(width), px(height));
    },
    hasInk(xMm: number, yFromTopMm: number) {
      const x = Math.round(mm(xMm) * viewport.scale), y = Math.round(mm(yFromTopMm) * viewport.scale);
      const pixels = canvas.getContext("2d").getImageData(x - 2, y - 2, 5, 5).data;
      return pixels.some((value, index) => index % 4 === 0 && value < 180);
    },
    readCode(code: Bounds, widthMm = 17.68, shrinkAndRotate = false) {
      expect(code.width).toBeCloseTo(mm(widthMm), 2);
      expect(code.height).toBeCloseTo(code.width, 3);
      const [left, top] = viewport.convertToViewportPoint(code.x, code.y + code.height);
      const side = Math.ceil(code.width * viewport.scale);
      const crop = createCanvas(side + 4, side + 4);
      crop.getContext("2d").drawImage(canvas, 2 - Math.floor(left), 2 - Math.floor(top));
      const sample = shrinkAndRotate ? createCanvas(Math.ceil(side * .65), Math.ceil(side * .65)) : crop;
      if (shrinkAndRotate) {
        const ctx = sample.getContext("2d");
        ctx.fillStyle = "white"; ctx.fillRect(0, 0, sample.width, sample.height);
        ctx.translate(sample.width / 2, sample.height / 2); ctx.rotate(3.5 * Math.PI / 180);
        ctx.scale(.55, .55); ctx.drawImage(crop, -crop.width/2, -crop.height/2);
      }
      return new BrowserQRCodeReader().decodeFromCanvas(sample as unknown as HTMLCanvasElement).getText();
    },
  };
}

const batch = Array.from({ length: 11 }, (_, index) => ({
  ...item, itemId: `92000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  name: `합성품목 ${String(index + 1).padStart(2, "0")}`, serial: index + 41, productCode: "INV-" + String(index + 41).padStart(6, "0"), label: { kind: "barcode" as const, value: "EXAMPLE001" },
}));
const compact = (s: string) => s.replace(/\s/gu, "");
const joined = (runs: TextItem[]) => compact(runs.map(run => run.str).join(""));

type BookBands = readonly [classification: string, color: string, stars: 0 | 1 | 2];
const proofBands = [
  ["004총류", "#475569", 2], ["180철학", "#6D45AC", 0],
  ["220종교", "#993966", 1], ["370사회과학", "#1B56A5", 0],
  ["430자연과학", "#166440", 2], ["590기술과학", "#006A75", 1],
  ["650예술", "#AE3535", 0], ["710언어", "#A34B08", 1],
  ["813문학", "#3F4091", 2], ["980역사", "#744E36", 0],
] as const satisfies readonly BookBands[];

async function inspectBookSheet(page: PDFPageProxy, labels: number) {
  const sheet = await inspectSheet(page);
  const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { fnArray, argsArray } = await page.getOperatorList();
  // Text extraction omits the stroke added to the regular Korean typeface.
  // Inspect the effective graphics state when each text run actually prints.
  let style = { size: 0, mode: TextRenderingMode.Fill, width: 1 };
  const stack: (typeof style)[] = [];
  let titles = 0;
  for (const [index, op] of fnArray.entries()) {
    const args = argsArray[index];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) stack.push({ ...style });
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) style = stack.pop()!;
    else if (op === OPS.setFont) style.size = args[1];
    else if (op === OPS.setLineWidth) style.width = args[0];
    else if (op === OPS.setTextRenderingMode) style.mode = args[0];
    else if (op === OPS.showText) {
      if (style.size === 15.5) {
        expect(style.mode).toBe(TextRenderingMode.FillAndOutline);
        expect(style.width).toBeCloseTo(.55, 2);
        titles++;
      } else expect(style.mode).toBe(TextRenderingMode.Fill);
    }
  }
  expect(titles).toBeGreaterThanOrEqual(labels);
  return sheet;
}

// Measure from the top left of the printed A4, independently of the PDF layout code.
function bookRuns(runs: TextItem[], left: number, top: number, width: number, height: number) {
  return runs.filter(({ transform: [,,,, x, y] }) => x >= mm(left) && x < mm(left + width)
    && y <= mm(297 - top) && y > mm(297 - top - height));
}

// PDF.js coordinates start at the bottom left. After turning the spine strip
// counterclockwise its right edge is at the top, and the rating is on the left.
function bandText(runs: TextItem[], spine: boolean, left: number, centerY: number, where: string) {
  const ordered = [...runs].sort((a, b) => (spine ? -1 : 1) * (a.transform[4] - b.transform[4]));
  for (const [index, run] of ordered.entries()) {
    const [a, b, c, d, x, y] = run.transform;
    if (spine) {
      expect(Array.from(compact(run.str).replaceAll("...", "…")), where).toHaveLength(1);
      expect(a, where).toBeCloseTo(0, 2);
      expect(b, where).toBeLessThan(0);
      expect(c, where).toBeCloseTo(-b, 2);
      expect(d, where).toBeCloseTo(0, 2);
      expect(Math.abs(y - run.width / 2 - mm(297 - centerY)), where).toBeLessThan(mm(.35));
      if (index) expect(ordered[index - 1].transform[4] - x, where).toBeGreaterThan(c * .7);
    } else {
      expect(a, where).toBeGreaterThan(0);
      expect(b, where).toBeCloseTo(0, 2);
      expect(c, where).toBeCloseTo(0, 2);
      expect(d, where).toBeCloseTo(a, 2);
      expect(x + run.width, where).toBeLessThanOrEqual(mm(left + 47.5));
    }
  }
  return joined(ordered).replaceAll("...", "…");
}

function expectBookBands(sheet: Awaited<ReturnType<typeof inspectSheet>>, slot: number, [classification, color, stars]: BookBands) {
  const top = 13 + 54 * Math.floor(slot / 2) + 42;
  for (const half of [0, 1]) {
    const left = 10 + 95 * (slot % 2) + half * 47.5;
    const where = `label ${slot + 1}, half ${half + 1}`;
    const upper = bookRuns(sheet.runs, left, top, 47.5, 5.3);
    const lower = bookRuns(sheet.runs, left, top + 5.3, 47.5, 6.7);
    const spine = half === 1;
    const printed = bandText(lower, spine, left, top + 5.3 + 6.7 / 2, where).replaceAll("·", "");
    if (classification.startsWith("기타") && classification.length > 15) {
      expect(printed, where).toMatch(/^기타.{3,}…$/u);
      expect(classification.startsWith(printed.slice(0, -1)), where).toBe(true);
    } else expect(printed, where).toBe(classification);
    expect(bandText(upper, spine, left, top + 5.3 / 2, where), where).toBe(["", "권장도서", "추천도서"][stars]);

    const { data, width } = sheet.cropMm(left, top, 47.5, 12);
    const px = (value: number) => Math.round(value * width / 47.5);
    // Sample both edges and both sides of the 5.3 / 6.7 mm boundary, clear of the cut guides.
    for (const x of [0.6, 46.9]) for (const y of [0.5, 5, 5.6, 11.5]) {
      const hex = y >= 5.3 ? color : stars ? "#FFDA78" : "#FFFFFF";
      const offset = (px(y) * width + px(x)) * 4;
      const delta = [0, 1, 2].map(i => Math.abs(data[offset + i] - parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)));
      expect(Math.max(...delta), `${where} at (${x},${y}) mm, expected ${hex}`).toBeLessThanOrEqual(2);
    }

    // Stars are paths. Inspect the ink before the caption in reading order,
    // excluding the cut guides. With no caption the entire band must be blank.
    const start = spine && upper.length ? Math.max(...upper.map(({ transform: t }) => (t[4] + t[2]) / mm(1) - left)) : .5;
    const end = !spine && upper.length ? Math.min(...upper.map(({ transform: t }) => t[4] / mm(1) - left)) - .25 : 47;
    const dark = (x: number, y: number) => data[(y * width + x) * 4] < 160;
    const marks: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (let x = px(start); x < px(end); x++) {
      for (let y = px(.45); y < px(4.85); y++) {
        if (!dark(x, y)) continue;
        const last = marks.at(-1);
        if (!last || last.x1 < x - 1) marks.push({ x0: x, x1: x, y0: y, y1: y });
        else {
          last.x1 = x;
          last.y0 = Math.min(last.y0, y);
          last.y1 = Math.max(last.y1, y);
        }
      }
    }
    const symbols = marks.filter(mark => mark.x1 - mark.x0 >= px(1));
    expect(symbols, where).toHaveLength(stars);
    for (const { x0, x1, y0, y1 } of symbols) {
      // The tip and the notch between the lower points should face the
      // same way as the letters, even if the correct number of stars prints.
      const ink = (u: number, v: number) => dark(
        Math.round(x0 + (x1 - x0) * (spine ? 1 - v : u)),
        Math.round(y0 + (y1 - y0) * (spine ? u : v)),
      );
      expect(ink(.5, .17), where).toBe(true);
      expect(ink(.5, .94), where).toBe(false);
      expect(ink(.25, .8) && ink(.75, .8), where).toBe(true);
    }
  }
}

describe("physical inventory label PDFs", () => {
  it("reads the actual printed payloads for QR layouts that mislead generic finder detection", async () => {
    const numeric = "0001234500099";
    const manual = "MANUAL-d907aa95-43e2-4454-8a1f-bed0eed6fb91";
    const bytes = await generateInventoryLabelsPDF([
      { ...item, qrCode: numeric },
      { ...item, itemId: batch[1].itemId, qrCode: manual },
    ], { fontBytes, institutionLogoBytes, layout: "rack-product" });
    expect(await readInventorySheetCodes(bytes)).toEqual([[numeric, numeric, manual, manual], [numeric, manual]]);
  }, 30_000);

  it("limits explicit QR captions independently of the legacy 512-character scan contract", async () => {
    expect(isInventoryPrintQrCode("가".repeat(40))).toBe(true);
    expect(isInventoryPrintQrCode("MANUAL-" + itemId)).toBe(true);
    for (const value of ["", " 012", "ABC\n9", "가".repeat(41), "MANUAL-" + "z".repeat(36)]) {
      expect(isInventoryPrintQrCode(value)).toBe(false);
      await expect(generateInventoryLabelPDF({ ...item, qrCode: value }, { fontBytes, layout: "rack" })).rejects.toThrow("QR");
    }
    expect(validateInventoryLabelCode({ kind: "qr", value: "x".repeat(512) }).value).toHaveLength(512);
    await expect(generateInventoryLabelPDF({ ...item, qrCode: "001", label: { kind: "qr", value: "002" } },
      { fontBytes, layout: "detail" })).rejects.toThrow("QR");
  });

  it("decodes and prints complete manual codes below both rack symbols and product stickers on receipt and reprint", async () => {
    const values = ["0012-aB 004", "가나다라마바사아자차".repeat(4), "MANUAL-" + itemId];
    const inputs = values.map((qrCode, index) => ({
      ...batch[index], qrCode, label: { kind: "qr" as const, value: qrCode },
      quantityType: index ? "stock" as const : "received" as const,
    }));
    const { task, pdf } = await openedPDF(await generateInventoryLabelsPDF(inputs, { fontBytes, institutionLogoBytes, layout: "rack-product" }));
    try {
      expect(pdf.numPages).toBe(2);
      for (const number of [1, 2]) {
        const sheet = await inspectSheet(await pdf.getPage(number));
        const copies = number === 1 ? 2 : 1;
        expect(sheet.codes).toHaveLength(copies * inputs.length);
        for (const [index, code] of sheet.codes.entries()) {
          const entry = inputs[Math.floor(index / copies)];
          expect(sheet.readCode(code)).toBe(entry.qrCode);
          const under = sheet.runs.filter(({ transform: [,,,, x, y], width }) =>
            Math.abs(x + width / 2 - code.x - code.width / 2) < mm(11) && y < code.y && y > code.y - mm(18));
          expect(joined(under)).toContain(compact(entry.qrCode));
          if (number === 1) expect(joined(sheet.runs)).toContain("고유번호" + entry.productCode);
          else expect(joined(sheet.runs)).not.toContain("고유번호" + entry.productCode);
        }
      }
    } finally { await task.destroy(); }
  }, 60_000);

  it("places the selected manual QR text under both detailed reprint copies", async () => {
    const qrCode = "가나다라마바사아자차".repeat(4);
    const label = { kind: "qr" as const, value: qrCode };
    const { task, pdf } = await openedPDF(await generateInventoryLabelPDF({ ...item, label, qrCode }, { fontBytes, layout: "detail" }));
    try {
      const sheet = await inspectSheet(await pdf.getPage(1));
      expect(sheet.codes).toHaveLength(2);
      for (const code of sheet.codes) {
        expect(sheet.readCode(code, 52)).toBe(qrCode);
        expect(joined(sheet.runs.filter(({ transform: [,,,, x, y] }) =>
          x >= code.x - 0.1 && y < code.y && y > code.y - mm(14)))).toContain(qrCode);
      }
    } finally { await task.destroy(); }
  }, 30_000);

  it("prints ten classified examples and cut positions in the A4 library label proof", async () => {
    const { task, pdf } = await openedPDF(await generateLibraryLabelPreview({ fontBytes, institutionLogoBytes }));
    try {
      expect(pdf.numPages).toBe(1);
      const sheet = await inspectBookSheet(await pdf.getPage(1), 10);
      for (const x of [10, 105, 200])
        for (const y of [40, 94, 148, 202, 256]) expect(sheet.hasInk(x,y)).toBe(true);
      for (const y of [13, 67, 121, 175, 229, 283])
        for (const x of [57.5, 152.5]) expect(sheet.hasInk(x,y)).toBe(true);
      const text = joined(sheet.runs);
      expect(text).toContain("도서QR라벨양식미리보기");
      const sampleBadges = sheet.runs.filter(run => run.str.trim() === "예시");
      expect(sampleBadges).toHaveLength(10);
      for (const x of [10, 105])
        for (const top of [13, 67, 121, 175, 229]) {
          expect(sampleBadges.filter(({ transform }) =>
            transform[4] > mm(x) && transform[4] < mm(x + 95) &&
            transform[5] < mm(297 - top) && transform[5] > mm(297 - top - 9))).toHaveLength(1);
        }
      const first = bookRuns(sheet.runs, 10, 13, 95, 42);
      const sample = joined(first);
      expect(sample).toContain("처음만나는컴퓨터");
      expect(sample).toContain("도서번호0001");
      expect(sample).toContain("지은이서다은출판사온기문고");
      expect(sample).toContain("컴퓨터과학");
      expect(first.find(run => run.str.includes("처음"))?.transform[0]).toBeCloseTo(15.5, 2);
      expect(text).not.toContain("스테디");
      for (const [slot, expected] of proofBands.entries()) expectBookBands(sheet, slot, expected);
      expect(sheet.logos).toHaveLength(10);
      expect(sheet.codes).toHaveLength(10);
      const codes = new Set(sheet.codes.map(code => {
        const payload = sheet.readCode(code, 30);
        expect(sheet.readCode(code, 30, true)).toBe(payload);
        return payload;
      }));
      expect(codes.size).toBe(10);
      for (const value of codes) {
        expect(value).toMatch(/^hwasun:library:preview:/);
        expect(() => parseLibraryQR(value,projectId)).toThrow();
      }
    } finally { await task.destroy(); }
  }, 60_000);
  it("decodes each library copy at 55% scale and 3.5-degree rotation, including duplicate titles", async () => {
    const libraryProject = "c6b1c3e7-a829-490a-b6db-43eabf533ca0";
    const ids = batch.map((entry, index) => index === 0 ? "fa4f3e90-3df0-4c80-9c3b-54d2ba94d852" : entry.itemId);
    // The legacy number is not a KDC. Its final digit only supplies a missing
    // recommendation level, never overriding an explicit level (including 0).
    const cases = [
      [{ kdcClassification: "004", classificationCode: 301, recommendationLevel: 2 }, proofBands[0]],
      [{ kdcClassification: "813", classificationCode: 301, recommendationLevel: 0 }, ["813문학", "#3F4091", 0]],
      [{ classificationCode: 220 }, ["미분류", "#E9EDF2", 0]],
      [{ kdcClassification: "group:8", recommendationLevel: 1 }, ["임시문학", "#3F4091", 1]],
      [{ kdcClassification: "other:지역 자료", recommendationLevel: 2 }, ["기타지역자료", "#555E67", 2]],
      [{ classificationCode: 301 }, ["미분류", "#E9EDF2", 1]],
      [{ kdcClassification: "220", classificationCode: 301 }, proofBands[2]],
      [{ kdcClassification: "370", recommendationLevel: 0 }, proofBands[3]],
      [{ kdcClassification: null, classificationCode: 301, recommendationLevel: 0 }, ["미분류", "#E9EDF2", 0]],
      [{ kdcClassification: "other:우리동네평생교육공동체의활동을기록한사진자료" }, ["기타우리동네평생교육공동체의활동을기록한사진자료", "#555E67", 0]],
      [{ kdcClassification: null }, ["미분류", "#E9EDF2", 0]],
    ] as const;
    const labels = cases.map(([fields], index) => ({ ...fields, serial: batch[index].serial,
      ...(index === 2 ? { bookNumber: "42-1" } : index === 3 ? { bookNumber: "57" } : {}),
      ...(index === 0 ? { title: "한".repeat(300), author: "작".repeat(200), publisher: "출".repeat(200) }
        : { title: "같은 제목의 책" }),
      payload: encodeLibraryQR(libraryProject, ids[index]) }));
    const { task, pdf } = await openedPDF(await generateLibraryLabelSheets(labels, { fontBytes, institutionLogoBytes }));
    try {
      expect(pdf.numPages).toBe(2);
      for (let page = 1; page <= pdf.numPages; page++) {
        const group = labels.slice((page-1)*10, page*10);
        const sheet = await inspectBookSheet(await pdf.getPage(page), group.length);
        expect(sheet.codes).toHaveLength(group.length);
        expect(sheet.logos).toHaveLength(group.length);
        const text = joined(sheet.runs);
        if (page === 1) {
          const body = bookRuns(sheet.runs, 10, 13 + 9, 95, 33);
          const title = body.filter(run => run.str.includes("한"));
          expect(new Set(title.map(run => run.transform[5])).size).toBe(2);
          for (const run of title) expect(run.transform[0]).toBeCloseTo(15.5, 2);
          const printed = joined(body);
          // PDF.js may normalize U+2026 into three periods.
          expect(printed).toMatch(/한{2,}(?:…|\.{3})/u);
          expect(printed).toMatch(/작{2,}(?:…|\.{3})/u);
          expect(printed).toMatch(/출{2,}(?:…|\.{3})/u);
          expect(printed).toContain("컴퓨터과학");
          for (const run of body) {
            expect(run.transform[4]).toBeGreaterThanOrEqual(sheet.codes[0].x + sheet.codes[0].width);
            expect(run.transform[4] + run.width).toBeLessThan(mm(105));
          }
        }
        expect(text).not.toMatch(/스테디|국내소설|자기계발/u);
        expect(text).not.toContain("예시");
        for (const [index, code] of sheet.codes.entries()) {
          expectBookBands(sheet, index, cases[(page - 1) * 10 + index][1]);
          const fields = bookRuns(sheet.runs, 10 + (index % 2) * 95, 13 + Math.floor(index / 2) * 54, 95, 42);
          const scanned = sheet.readCode(code, 30, true);
          expect(scanned).toBe(group[index].payload);
          expect(parseLibraryQR(scanned, libraryProject)).toBe(ids[(page-1)*10+index]);
          expect(() => parseLibraryQR(scanned, token)).toThrow("현재 프로젝트");
          expect(joined(fields)).toContain(`도서번호${group[index].bookNumber ?? String(group[index].serial).padStart(4,"0")}`);
        }
      }
      expect(() => parseLibraryQR(encodeInventoryItemQR(projectId,itemId),projectId)).toThrow("도서 QR");
    } finally { await task.destroy(); }
  }, 60_000);

  it("preserves ten ledger rows, both fixed item QRs and matching detachable serials across pages", async () => {
    const { task, pdf } = await openedPDF(await generateInventoryLabelsPDF([...batch, batch[0]], { fontBytes, institutionLogoBytes, layout: "rack" }));
    try {
      expect(pdf.numPages).toBe(2);
      for (let index = 0; index < pdf.numPages; index++) {
        const sheet = await inspectSheet(await pdf.getPage(index + 1));
        const items = batch.slice(index * 10, index * 10 + 10);
        expect(sheet.codes).toHaveLength(items.length * 2);
        expect(sheet.logos).toHaveLength(1);
        const logo = sheet.logos[0];
        expect(logo.width / logo.height).toBeCloseTo(logoAspect, 3);
        expect(logo.x + logo.width / 2).toBeCloseTo(mm(105), 0);
        const byRow = [...sheet.codes].sort((a, b) => (b.y + b.height / 2) - (a.y + a.height / 2));
        let previousY = mm(297);
        for (const [row, entry] of items.entries()) {
          const [record, detachable] = byRow.slice(2 * row, 2 * row + 2).sort((a, b) => a.x - b.x);
          const center = record.y + record.height / 2;
          expect(Math.abs(center - (detachable.y + detachable.height / 2))).toBeLessThan(mm(4));
          expect(previousY - center).toBeGreaterThan(mm(18));
          expect(detachable.x).toBeGreaterThan(record.x + record.width);
          expect(logo.y + logo.height).toBeLessThan(record.y);
          const serial = String(entry.serial);
          const rowText = sheet.runs.filter(run => Math.abs(run.transform[5] - center) < mm(12));
          const words = joined(rowText);
          const quantity = entry.quantity * (index === 0 && row === 0 ? 2 : 1);
          for (const field of [entry.category, entry.productCode, entry.name, entry.spec, entry.location!, quantity + entry.unit, "2026.11.12"]) {
            expect(words).toContain(compact(field));
          }
          expect(rowText.some(run => run.str === serial && run.transform[4] < mm(20))).toBe(true);
          for (const qr of [record, detachable]) {
            const tag = sheet.runs.filter(run => run.transform[4] >= qr.x - mm(3)
              && run.transform[4] < qr.x + qr.width + mm(3)
              && run.transform[5] >= qr.y + qr.height
              && run.transform[5] < qr.y + qr.height + mm(5));
            expect(joined(tag)).toBe(serial + "번합성품목");
          }
          const expected = encodeInventoryItemQR(projectId, entry.itemId);
          expect(sheet.readCode(record)).toBe(expected);
          expect(sheet.readCode(detachable)).toBe(expected);
          previousY = center;
        }
      }
    } finally { await task.destroy(); }
  }, 60_000);

  it("repeats the same product QR across A4 pages and keeps one rack row per item", async () => {
    const pair = batch.slice(0, 2).map(entry => ({ ...entry, quantityType: "stock" as const }));
    const productCopies = new Map([[pair[0].itemId, 9], [pair[1].itemId, 3]]);
    const { task, pdf } = await openedPDF(await generateInventoryLabelsPDF(pair, { fontBytes, institutionLogoBytes, layout: "rack-product", productCopies }));
    try {
      expect(pdf.numPages).toBe(3);
      const rack = await inspectSheet(await pdf.getPage(1));
      expect(rack.codes).toHaveLength(4);
      expect(joined(rack.runs)).toContain("7상자");
      const productCodes = [];
      for (const pageNumber of [2, 3]) {
        const page = await inspectSheet(await pdf.getPage(pageNumber));
        const ordered = [...page.codes].sort((a, b) => Math.abs(a.y - b.y) < mm(2) ? a.x - b.x : b.y - a.y);
        expect(ordered).toHaveLength(pageNumber === 2 ? 10 : 2);
        productCodes.push(...ordered.map(code => page.readCode(code)));
      }
      expect(productCodes).toEqual([
        ...Array(9).fill(encodeInventoryItemQR(projectId, pair[0].itemId)),
        ...Array(3).fill(encodeInventoryItemQR(projectId, pair[1].itemId)),
      ]);
    } finally { await task.destroy(); }
  }, 60_000);

  it("bounds individual sticker counts and the batch before rendering", async () => {
    expect(productLabelTotal([99, 1])).toBe(100);
    for (const copies of [[0], [-1], [1.5], [NaN], [99, 2]]) expect(productLabelTotal(copies)).toBeNull();
    await expect(generateInventoryLabelsPDF([item], { layout: "product", productCopies: new Map([[itemId, 101]]) })).rejects.toThrow("합계 100매");
  });

  it("lays out ten independent product labels in two columns and five rows, with a QR and wordmark in each used cell", async () => {
    const { task, pdf } = await openedPDF(await generateInventoryLabelsPDF(batch, { fontBytes, institutionLogoBytes, layout: "product" }));
    try {
      expect(pdf.numPages).toBe(2);
      for (let index = 0; index < pdf.numPages; index++) {
        const sheet = await inspectSheet(await pdf.getPage(index + 1));
        const items = batch.slice(index * 10, index * 10 + 10);
        expect(sheet.codes).toHaveLength(items.length);
        expect(sheet.logos).toHaveLength(items.length);
        const byRow = [...sheet.codes].sort((a, b) => Math.abs(a.y - b.y) < mm(2) ? a.x - b.x : b.y - a.y);
        let firstY = 0;
        for (const [slot, entry] of items.entries()) {
          const code = byRow[slot], col = slot % 2, row = Math.floor(slot / 2);
          const left = mm(col * 105), right = left + mm(105);
          expect(code.x).toBeGreaterThan(left);
          expect(code.x + code.width).toBeLessThan(right);
          if (slot === 0) firstY = code.y;
          if (col) expect(code.y).toBeCloseTo(byRow[slot - 1].y, 0);
          if (row) expect((firstY - code.y) / row).toBeGreaterThan(mm(45));
          const logo = sheet.logos.filter(logo => logo.x >= left && logo.x + logo.width <= right && logo.y < code.y && code.y - logo.y < mm(46));
          expect(logo).toHaveLength(1);
          expect(logo[0].width / logo[0].height).toBeCloseTo(logoAspect, 3);
          const text = sheet.runs.filter(run => run.transform[4] >= left && run.transform[4] < code.x && Math.abs(run.transform[5] - code.y) < mm(26));
          expect(joined(text)).toContain(compact(entry.name));
          expect(sheet.readCode(code)).toBe(encodeInventoryItemQR(projectId, entry.itemId));
        }
      }
    } finally { await task.destroy(); }
  }, 60_000);

  it("prints the eleventh item's original serial and code on a stand-alone reprint and states unknown legacy numbers", async () => {
    const entry = batch[10];
    for (const [input, expectedSerial, expectedCode] of [
      [entry, String(entry.serial), entry.productCode],
      [item, "미확인", "미확인"],
    ] as const) {
      const { task, pdf } = await openedPDF(await generateInventoryLabelsPDF([input], { fontBytes, institutionLogoBytes, layout: "rack-product" }));
      try {
        expect(pdf.numPages).toBe(2);
        const sheets = await Promise.all([1, 2].map(async number => {
          const page = await pdf.getPage(number);
          const text = await page.getTextContent();
          return joined(text.items.filter((run): run is TextItem => "str" in run));
        }));
        expect(sheets[0]).toContain("고유번호" + expectedCode);
        expect(sheets[0]).toContain(expectedSerial === "미확인" ? "미확인" : expectedSerial + "번");
        expect(sheets[1]).toContain("연번" + expectedSerial);
        expect(sheets[1]).not.toContain("고유번호" + expectedCode);
        expect(sheets[1]).toContain(compact(input.name.trim().split(/\s+/)[0]));
      } finally { await task.destroy(); }
    }
  }, 30_000);

  it("prints both empty forms without item identifiers or machine-readable QR codes", async () => {
    for (const layout of ["rack", "product"] as const) {
      const { task, pdf } = await openedPDF(await generateInventoryLabelsPDF([], { fontBytes, institutionLogoBytes, layout, blankTemplate: true }));
      try {
        expect(pdf.numPages).toBe(1);
        const page = await pdf.getPage(1);
        const marks = await printMarks(page);
        expect(marks.codes).toHaveLength(0);
        expect(marks.logos).toHaveLength(layout === "rack" ? 1 : 10);
        const text = (await page.getTextContent()).items.map(run => "str" in run ? run.str : "").join("");
        expect(compact(text).split("[물품명]").length - 1).toBe(10);
        expect(text).not.toContain(itemId);
        expect(text).not.toContain("hwasun:inventory:");
      } finally { await task.destroy(); }
    }
  }, 30_000);

  it("renders exactly one A4 with two independently decodable identical item QRs", async () => {
    const bytes = await generateInventoryLabelPDF(item, { fontBytes, layout: "detail" });
    const { task, pdf } = await openedPDF(bytes);
    try {
      expect(pdf.numPages).toBe(1);
      const page = await pdf.getPage(1), view = page.getViewport({ scale: 1.75 });
      expect(page.view[2]).toBeCloseTo(mm(210), 3);
      expect(page.view[3]).toBeCloseTo(mm(297), 3);
      const content = await page.getTextContent();
      const text = content.items.map(v => "str" in v ? v.str : "").join("");
      for (const visible of [item.category, item.name, item.spec, "7 상자", "2026. 11. 12", item.location!])
        expect(text.split(visible).length - 1).toBe(2);
      expect(text).toContain("절취선");
      const canvas = createCanvas(Math.ceil(view.width), Math.ceil(view.height));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D, viewport: view }).promise;
      // Extractable text alone hid a fontkit defect: composite Hangul glyphs
      // were blank on paper. Require visible ink for every printed name glyph.
      const face = fontkit.create(fontBytes);
      const nameText = content.items.find(v => "str" in v && v.str === item.name);
      expect(nameText && "str" in nameText).toBe(true);
      if (!nameText || !("str" in nameText)) throw new Error("물품명 인쇄 영역을 찾지 못했습니다.");
      const fontScale = nameText.transform[0] / face.unitsPerEm;
      let painted = 0, advance = 0;
      for (const character of item.name) {
        const glyph = face.glyphForCodePoint(character.codePointAt(0)!), box = glyph.bbox;
        if (character !== " ") {
          const originX = nameText.transform[4] + advance * fontScale;
          const originY = nameText.transform[5];
          const point1 = view.convertToViewportPoint(originX + box.minX * fontScale, originY + box.minY * fontScale);
          const point2 = view.convertToViewportPoint(originX + box.maxX * fontScale, originY + box.maxY * fontScale);
          const left = Math.floor(Math.min(point1[0], point2[0])), top = Math.floor(Math.min(point1[1], point2[1]));
          const pixels = canvas.getContext("2d").getImageData(left, top,
            Math.ceil(Math.abs(point2[0] - point1[0])), Math.ceil(Math.abs(point2[1] - point1[1]))).data;
          let inkPixels = 0;
          for (let offset = 0; offset < pixels.length; offset += 4)
            if (pixels[offset] < 180 && pixels[offset + 1] < 180 && pixels[offset + 2] < 180) inkPixels++;
          expect(inkPixels, `printed Hangul ${glyph.codePoints.map(n => String.fromCodePoint(n)).join("")}`).toBeGreaterThan(10);
          painted++;
        }
        advance += glyph.advanceWidth;
      }
      expect(painted).toBe(4);
      const decoded: string[] = [];
      for (let half = 0; half < 2; half++) {
        // Each half is independently usable after the sheet is cut at its guide.
        const startX = Math.floor(view.width * 130 / 210), startY = Math.floor(canvas.height * half / 2);
        const crop = createCanvas(canvas.width - startX, Math.floor(canvas.height / 2));
        crop.getContext("2d").drawImage(canvas, -startX, -startY);
        decoded.push(new BrowserQRCodeReader().decodeFromCanvas(crop as unknown as HTMLCanvasElement).getText());
      }
      expect(decoded).toEqual([encodeInventoryItemQR(projectId, itemId), encodeInventoryItemQR(projectId, itemId)]);
      expect(decoded[0]).not.toContain(item.name);
    } finally { await task.destroy(); }
  }, 30_000);

  it("keeps complete long reviewed values inside the A4 printable boundaries", async () => {
    const long = { ...item, name: "합성물품".repeat(40), spec: "규격".repeat(100), category: "문구".repeat(40),
      unit: "포장단위".repeat(7), location: "보관함".repeat(40), quantity: 1_000_000 };
    const { task, pdf } = await openedPDF(await generateInventoryLabelPDF(long, { fontBytes, layout: "detail" }));
    try {
      const page = await pdf.getPage(1), content = await page.getTextContent();
      const items = content.items.filter(v => "str" in v);
      expect(items.map(v => v.str).join("")).toContain(long.name);
      expect(items.map(v => v.str).join("")).toContain(long.spec);
      for (const value of items) {
        expect(value.transform[4]).toBeGreaterThanOrEqual(mm(10) - 1);
        expect(value.transform[4] + value.width).toBeLessThanOrEqual(mm(200) + 1);
        expect(value.transform[5]).toBeGreaterThanOrEqual(mm(10) - 1);
        expect(value.transform[5] + value.height).toBeLessThanOrEqual(mm(287) + 1);
      }
    } finally { await task.destroy(); }
  }, 30_000);

  it("combines receipts as one download document with one A4 page per item", async () => {
    const bytes = await generateInventoryLabelsPDF([item, { ...item, itemId: "92000000-0000-4000-8000-000000000002", name: "합성 자" }], { fontBytes, layout: "detail" });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) expect(page.getSize()).toEqual({ width: mm(210), height: mm(297) });
  }, 30_000);

  it("prints two independently decodable CODE128 labels without losing leading zeros or mixed case", async () => {
    const value = "HWI1-00112233445566778899aAbBcCdDeEfF";
    const bytes = await generateInventoryLabelPDF({ ...item, label: { kind: "barcode", value } }, { fontBytes, layout: "detail" });
    const { task, pdf } = await openedPDF(bytes);
    try {
      expect(pdf.numPages).toBe(1);
      const page = await pdf.getPage(1), view = page.getViewport({ scale: 2 });
      const content = await page.getTextContent();
      const text = content.items.map(row => "str" in row ? row.str : "").join("");
      expect(text.split(value).length - 1).toBe(2);
      expect(text.split(item.name).length - 1).toBe(2);
      expect(text).toContain("CODE128"); expect(text).toContain("절취선");
      const canvas = createCanvas(Math.ceil(view.width), Math.ceil(view.height));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D, viewport: view }).promise;
      const decoded: string[] = [];
      for (let half = 0; half < 2; half++) {
        // The code occupies the lower band of its independently cuttable half.
        // Include the full page width so both 10-module quiet zones are tested.
        const crop = createCanvas(canvas.width, Math.ceil(mm(25) * view.scale));
        const top = (half === 0 ? mm(108) : mm(257)) * view.scale;
        crop.getContext("2d").drawImage(canvas, 0, -Math.floor(top));
        const reader = new BrowserMultiFormatReader();
        reader.possibleFormats = [BarcodeFormat.CODE_128];
        decoded.push(reader.decodeFromCanvas(crop as unknown as HTMLCanvasElement).getText());
      }
      expect(decoded).toEqual([value, value]);
      for (const row of content.items.filter(row => "str" in row)) {
        expect(row.transform[4]).toBeGreaterThanOrEqual(mm(10) - 1);
        expect(row.transform[4] + row.width).toBeLessThanOrEqual(mm(200) + 1);
      }
    } finally { await task.destroy(); }
  }, 30_000);

  it("keeps the exact registered supplier code in custom QR labels", async () => {
    const value = "https://example.invalid/synthetic/product?code=00123aB";
    const { task, pdf } = await openedPDF(await generateInventoryLabelPDF({ ...item, label: { kind: "qr", value } }, { fontBytes, layout: "detail" }));
    try {
      const page = await pdf.getPage(1), view = page.getViewport({ scale: 1.5 });
      const canvas = createCanvas(Math.ceil(view.width), Math.ceil(view.height));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D, viewport: view }).promise;
      for (let half = 0; half < 2; half++) {
        const x = Math.floor(view.width * 130 / 210), crop = createCanvas(canvas.width - x, Math.floor(canvas.height / 2));
        crop.getContext("2d").drawImage(canvas, -x, -Math.floor(canvas.height * half / 2));
        expect(new BrowserQRCodeReader().decodeFromCanvas(crop as unknown as HTMLCanvasElement).getText()).toBe(value);
      }
    } finally { await task.destroy(); }
  }, 30_000);

  it("supports a mixed QR/barcode batch and rejects codes that cannot print legibly", async () => {
    const bytes = await generateInventoryLabelsPDF([item, { ...item, label: { kind: "barcode", value: "00123abc" } }], { fontBytes, layout: "detail" });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
    expect(validateInventoryLabelCode({ kind: "barcode", value: "00123aB" }).value).toBe("00123aB");
    for (const label of [{ kind: "barcode" as const, value: "a".repeat(80) }, { kind: "barcode" as const, value: "한글" }, { kind: "qr" as const, value: "x".repeat(513) }, { kind: "qr" as const, value: "code\nvalue" }])
      await expect(generateInventoryLabelPDF({ ...item, label }, { fontBytes, layout: "detail" })).rejects.toThrow();
  }, 30_000);

  it("distinguishes existing stock and unknown acquisition date from a confirmed receipt", async () => {
    const { task, pdf } = await openedPDF(await generateInventoryLabelPDF({ ...item, quantity: 0, quantityType: "stock", acquiredOn: null }, { fontBytes, layout: "detail" }));
    try {
      const text = (await (await pdf.getPage(1)).getTextContent()).items.map(v => "str" in v ? v.str : "").join("");
      expect(text).toContain("인쇄 시 보유 수량"); expect(text).toContain("0 상자"); expect(text).toMatch(/취득일\s+미확인/u);
    } finally { await task.destroy(); }
  }, 30_000);

  it("rejects invalid confirmed counts, dates, identifiers and oversized batches", async () => {
    for (const altered of [{ quantity: 0 }, { quantity: -1 }, { quantity: 1.5 }, { acquiredOn: "2026-02-30" }, { itemId: "임의-번호" }])
      await expect(generateInventoryLabelPDF({ ...item, ...altered }, { fontBytes, layout: "detail" })).rejects.toThrow();
    await expect(generateInventoryLabelsPDF([], { fontBytes, layout: "detail" })).rejects.toThrow();
    await expect(generateInventoryLabelsPDF(Array.from({ length: 101 }, () => item), { fontBytes, layout: "detail" })).rejects.toThrow();
  });

  it("aborts before producing bytes if the caller's scope lifetime ends", async () => {
    const controller = new AbortController();
    const promise = generateInventoryLabelPDF(item, { fontBytes, signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("recipient card contains only the opaque project-bound token in its QR", async () => {
    const name = "합성 수령인", bytes = await generateRecipientQrPDF({ projectId, token, name, institutionNumber: "SYNTHETIC-001" }, { fontBytes });
    const { task, pdf } = await openedPDF(bytes);
    try {
      const page = await pdf.getPage(1), viewport = page.getViewport({ scale: 1.5 });
      const text = (await page.getTextContent()).items.map(v => "str" in v ? v.str : "").join("");
      expect(text).toContain(name); expect(text).toContain("SYNTHETIC-001"); expect(text).toContain("배부 업무 전용");
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D, viewport }).promise;
      const payload = new BrowserQRCodeReader().decodeFromCanvas(canvas as unknown as HTMLCanvasElement).getText();
      expect(payload).toBe(encodeInventoryRecipientQR(projectId, token)); expect(payload).not.toContain(name); expect(payload).not.toContain("SYNTHETIC-001");
    } finally { await task.destroy(); }
  }, 30_000);
});
