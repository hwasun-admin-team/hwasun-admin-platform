import { afterAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PDFDocument, PrintScaling } from "pdf-lib";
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
  productLabelTotal,
  validateInventoryLabelCode,
  type InventoryLabelInput,
} from "../src/inventory-label-pdf";
import { encodeLibraryQR, parseLibraryQR } from "../src/library-field";
import { libraryLabelPalette } from "../src/library-label-layout";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "../src/smart-inventory-model";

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
    hasInk(xMm: number, yFromTopMm: number) {
      const x = Math.round(mm(xMm) * viewport.scale), y = Math.round(mm(yFromTopMm) * viewport.scale);
      const pixels = canvas.getContext("2d").getImageData(x - 2, y - 2, 5, 5).data;
      return pixels.some((value, index) => index % 4 === 0 && value < 180);
    },
    colorAt(xMm: number, topMm: number) {
      const x = Math.round(mm(xMm) * viewport.scale), y = Math.round(mm(topMm) * viewport.scale);
      return canvas.getContext("2d").getImageData(x, y, 1, 1).data;
    },
    readLibraryCutout(leftMm: number, topMm: number) {
      const pixels = (value: number) => Math.round(mm(value) * viewport.scale);
      const crop = createCanvas(pixels(85), pixels(45));
      crop.getContext("2d").drawImage(canvas, -pixels(leftMm + 10), -pixels(topMm));
      return new BrowserQRCodeReader().decodeFromCanvas(crop as unknown as HTMLCanvasElement).getText();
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

describe("physical inventory label PDFs", () => {
  it("prints twelve compact library labels with responsive title borders", async () => {
    const classificationColors = { 기타2: { fill: [215, 228, 250], ink: [39, 58, 104] } } as const;
    const { task, pdf } = await openedPDF(await generateLibraryLabelPreview({ fontBytes, institutionLogoBytes, classificationColors }));
    try {
      expect(pdf.numPages).toBe(1);
      const sheet = await inspectSheet(await pdf.getPage(1));
      for (const x of [10, 105, 200])
        for (const y of [35.5, 80.5, 125.5, 170.5, 215.5, 260.5]) expect(sheet.hasInk(x, y)).toBe(true);
      expect(joined(sheet.runs)).toContain("도서QR라벨양식미리보기");
      expect(joined(sheet.runs)).not.toContain("예시");
      expect(sheet.logos).toHaveLength(12);
      expect(sheet.codes).toHaveLength(12);
      const classifications = [
        "추천문학813", "미분류", "추천미분류", "미분류", "추천기술과학510",
        "미분류", "총류004", "기타", "미분류", "기타2", "추천자연과학443", "예술670",
      ];
      const categories = ["813", null, null, null, "510", null, "004", "기타1", null, "기타2", "443", "670"];
      const exceptionFills = new Set<string>(), titleSizes = new Set<number>();
      const frameHeights = new Map<number, number>();
      for (const [slot, expected] of classifications.entries()) {
        const left = 10 + (slot % 2) * 95;
        const top = 13 + Math.floor(slot / 2) * 45;
        const cut = left + 10;
        for (const offset of [3, 13, 23, 33, 42]) {
          expect([-1, -.5, 0, .5, 1].some(delta => sheet.hasInk(cut, top + offset + delta))).toBe(true);
        }
        // The previous divider is absent in the clear margin above the logo.
        expect([0.65, 0.95, 1.25].every(offset => !sheet.hasInk(left + 47.5, top + offset))).toBe(true);
        if (expected.startsWith("추천")) {
          const [red, green] = sheet.colorAt(left + 0.8, top + 4);
          expect(red - green).toBeGreaterThan(35);
        }
        const fill = Array.from(sheet.colorAt(left + 0.8, top + 24)).slice(0, 3);
        const expectedFill = libraryLabelPalette(categories[slot], classificationColors).fill;
        for (const [channel, value] of fill.entries()) expect(Math.abs(value - expectedFill[channel])).toBeLessThanOrEqual(2);
        if (slot === 1 || slot === 7 || slot === 9) exceptionFills.add(fill.join(","));
        expect(sheet.hasInk(left + 5, top + 2.4)).toBe(expected.startsWith("추천"));

        const code = sheet.codes.find(code => code.x >= mm(cut) && code.x < mm(left + 95) &&
          code.y > mm(297 - top - 45) && code.y < mm(297 - top))!;
        expect(code.x).toBeCloseTo(mm(left + 12.5), 2);
        expect(code.x).toBeGreaterThan(mm(cut + 2));
        expect(code.y).toBeCloseTo(mm(297 - top - 38), 2);
        if (slot === 0 || slot === 11) expect(sheet.readLibraryCutout(left, top)).toBe(sheet.readCode(code, 30));

        const row = sheet.runs.filter(({ transform }) => transform[4] >= mm(left) && transform[4] < mm(left + 95)
          && transform[5] < mm(297 - top) && transform[5] > mm(297 - top - 45));
        const stack = row.filter(({ transform }) => transform[4] < mm(cut))
          .sort((a, b) => b.transform[5] - a.transform[5]);
        expect(stack.map(run => run.str.trim())).toEqual(Array.from(expected));
        for (const [index, glyph] of stack.entries()) {
          expect(glyph.transform[1]).toBeCloseTo(0);
          expect(glyph.transform[0]).toBeGreaterThan(9.9);
          if (index > 0) expect(stack[index - 1].transform[5] - glyph.transform[5]).toBeGreaterThan(mm(3.5));
        }

        if (/\d{3}$/u.test(expected)) {
          const [lastClass, firstDigit, secondDigit] = stack.slice(-4, -1).map(run => run.transform[5]);
          expect(lastClass - firstDigit).toBeCloseTo(2 * (firstDigit - secondDigit), 2);
        }
        const logo = sheet.logos.find(mark => mark.x >= mm(left) && mark.x < mm(left + 95)
          && mark.y > mm(297 - top - 45) && mark.y < mm(297 - top))!;
        expect(logo.x).toBeCloseTo(code.x, 2);
        expect(logo.width).toBeCloseTo(code.width, 2);
        expect(logo.width / logo.height).toBeCloseTo(logoAspect, 3);
        expect(logo.y - code.y - code.height).toBeGreaterThan(mm(1.4));

        const right = row.filter(run => run.transform[4] >= mm(left + 44.5) - 0.05);
        const rightText = joined(right);
        const [publisher, author, topic] = ["출판사", "지은이", "주제"]
          .map(value => right.find(run => run.str.trim().startsWith(value))!);
        const title = right.filter(run => [13, 13.5, 14.5].some(size => Math.abs(run.transform[0] - size) < 0.01));
        for (const run of title) titleSizes.add(Math.round(run.transform[0] * 10) / 10);
        expect(title.length).toBeGreaterThan(0);
        const titleBaselines = [...new Set(title.map(run => run.transform[5]))].sort((a, b) => b - a);
        expect(titleBaselines.length).toBeLessThanOrEqual(4);
        if (slot === 4) expect(titleBaselines).toHaveLength(4);
        expect(title.every(run => run.transform[4] >= mm(left + 45.9) - 0.1 && run.transform[5] > publisher.transform[5])).toBe(true);
        for (const baseline of titleBaselines) {
          const runs = title.filter(run => run.transform[5] === baseline);
          expect(Array.from(joined(runs).normalize("NFC")).length).toBeLessThanOrEqual(8);
          expect(Math.max(...runs.map(run => run.transform[4] + run.width))).toBeLessThanOrEqual(mm(left + 92.2) + 1);
        }
        const border = [138, 161, 150];
        const borderRows = Array.from({ length: 221 }, (_, index) => 1 + index / 10).filter(offset => {
          const pixel = sheet.colorAt(left + 67, top + offset);
          return border.every((channel, index) => Math.abs(pixel[index] - channel) <= 12);
        });
        expect(borderRows.length).toBeGreaterThan(1);
        const frameTop = borderRows[0], frameBottom = borderRows[borderRows.length - 1];
        expect((frameTop + frameBottom) / 2).toBeCloseTo(11.9, 0);
        expect(sheet.hasInk(left + 43.7, top + (frameTop + frameBottom) / 2)).toBe(true);
        expect(sheet.hasInk(left + 43.7, top + frameTop)).toBe(false);
        frameHeights.set(slot, frameBottom - frameTop);
        for (const [index, run] of [publisher, author, topic].entries()) {
          expect(run.transform[5]).toBeCloseTo(mm(297 - top - 24.3 - 5.1 * index) - 11.15, 2);
        }
        expect(right.some(run => run.str.trim() === "도서명")).toBe(false);
        expect(rightText).not.toContain("도서번호");
        expect(rightText).not.toContain("추천");
        const serials = [504, 24, 172, 501, 502, 503, 42, 505, 506, 507, 508, 509];
        const footer = row.filter(run => run.transform[4] >= code.x && run.transform[4] < code.x + code.width &&
          run.transform[5] < code.y);
        expect(joined(footer)).toBe(String(serials[slot]).padStart(4, "0"));
        expect(code.y - footer[0].transform[5]).toBeLessThan(mm(4.3));
        if (slot === 0) {
          expect(rightText).toContain("비가그친뒤의우체국");
          expect(rightText).toContain("출판사온기문고지은이서다은주제한국소설");
        }
        if (slot === 4) expect(rightText).toContain("주제의학");
        if (slot === 6) expect(rightText).toContain("주제컴퓨터과학");
        if (slot === 7) expect(rightText).toContain("주제기타(주제분명)");
        if (slot === 9) expect(rightText).toContain("주제기타2(주제모호)");
      }
      expect(titleSizes.size).toBeGreaterThan(1);
      expect(frameHeights.get(1)!).toBeLessThan(9);
      expect(frameHeights.get(0)!).toBeGreaterThan(frameHeights.get(1)!);
      expect(frameHeights.get(4)!).toBeGreaterThan(frameHeights.get(0)!);
      expect(exceptionFills.size).toBe(3);
      const codes = new Set(sheet.codes.map(code => sheet.readCode(code, 30)));
      expect(codes.size).toBe(12);
      for (const value of codes) {
        expect(value).toMatch(/^hwasun:library:preview:/);
        expect(() => parseLibraryQR(value, projectId)).toThrow();
      }
    } finally { await task.destroy(); }
  });
  it("decodes each library copy at 55% scale and 3.5-degree rotation, including duplicate titles", async () => {
    const libraryProject = "c6b1c3e7-a829-490a-b6db-43eabf533ca0";
    const ids = Array.from({ length: 13 }, (_, index) => index === 0 ? "fa4f3e90-3df0-4c80-9c3b-54d2ba94d852"
      : `92000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
    const kdcValues = ["004", "813", "기타1", "기타2", "000"];
    const labels = ids.map((id, index) => ({ serial: index + 41,
      ...(index === 2 ? { bookNumber: "42-1" } : index === 3 ? { bookNumber: "57" }
        : index === 4 ? { bookNumber: "2147483647-2147483647" } : {}),
      title: index === 0 ? "한".repeat(300) : index === 2 ? "가나다라마바사아"
        : index === 3 ? "가나다라마바사아자" : "같은 제목의 책",
      classificationCode: [301, 220, 111][index] ?? null,
      kdcClassification: kdcValues[index - 2] ?? null,
      payload: encodeLibraryQR(libraryProject, id) }));
    const { task, pdf } = await openedPDF(await generateLibraryLabelSheets(labels, { fontBytes, institutionLogoBytes }));
    try {
      expect(pdf.numPages).toBe(2);
      for (let page = 1; page <= pdf.numPages; page++) {
        const sheet = await inspectSheet(await pdf.getPage(page));
        const group = labels.slice((page - 1) * 12, page * 12);
        expect(sheet.codes).toHaveLength(group.length);
        const text = joined(sheet.runs);
        if (page === 1) {
          expect(text).toContain("주제분류미지정");
          for (const value of ["컴퓨터과학", "한국소설", "기타(주제분명)", "기타2(주제모호)", "총류"]) {
            expect(text).toContain("주제" + value);
          }
        }
        expect(text).toContain("분류미지정");
        expect(text).not.toContain("예시");
        for (const [index, code] of sheet.codes.entries()) {
          const scanned = sheet.readCode(code, 30, true);
          expect(scanned).toBe(group[index].payload);
          expect(parseLibraryQR(scanned, libraryProject)).toBe(ids[(page - 1) * 12+index]);
          expect(() => parseLibraryQR(scanned, token)).toThrow("현재 프로젝트");
          const footer = sheet.runs.filter(run => run.transform[4] >= code.x - 0.1 &&
            run.transform[4] < code.x + code.width && run.transform[5] < code.y && run.transform[5] > code.y - mm(9));
          expect(joined(footer)).toBe(group[index].bookNumber ?? String(group[index].serial).padStart(4, "0"));
          if (page === 1 && (index === 0 || index === 2 || index === 3)) {
            const runs = sheet.runs.filter(run => [13, 13.5, 14.5].includes(run.transform[0]) &&
              run.transform[4] >= code.x + mm(33.4) - 0.1 && run.transform[4] < code.x + mm(81.5) &&
              run.transform[5] > code.y + mm(15.6) && run.transform[5] < code.y + mm(38));
            const rows = [...new Set(runs.map(run => run.transform[5]))].sort((a, b) => b - a)
              .map(baseline => joined(runs.filter(run => run.transform[5] === baseline)));
            if (index === 0) expect(rows).toEqual(["한".repeat(8), "한".repeat(8), "한".repeat(8), "한".repeat(7) + "…"]);
            if (index === 2) expect(rows).toEqual(["가나다라마바사아"]);
            if (index === 3) expect(rows).toEqual(["가나다라마바사아", "자"]);
          }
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
          const tag = sheet.runs.filter(run => run.transform[4] >= detachable.x
            && run.transform[4] < detachable.x + detachable.width
            && run.transform[5] >= detachable.y + detachable.height
            && run.transform[5] < detachable.y + detachable.height + mm(5));
          expect(joined(tag)).toBe(serial + "번");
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
        expect(sheets[1]).toContain("고유번호" + expectedCode);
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
      expect(text).toContain("인쇄 시 재고"); expect(text).toContain("0 상자"); expect(text).toMatch(/취득일\s+미확인/u);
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
