import { afterAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { BarcodeFormat, BrowserMultiFormatReader, BrowserQRCodeReader } from "@zxing/browser";
import {
  generateInventoryLabelPDF,
  generateInventoryLabelsPDF,
  generateRecipientQrPDF,
  validateInventoryLabelCode,
  type InventoryLabelInput,
} from "../src/inventory-label-pdf";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "../src/smart-inventory-model";

const projectId = "91000000-0000-4000-8000-000000000001";
const itemId = "92000000-0000-4000-8000-000000000001";
const token = "93000000-0000-4000-8000-000000000001";
const fontBytes = new Uint8Array(readFileSync("src/assets/inventory/NotoSansKR-Regular.ttf"));
const item: InventoryLabelInput = {
  projectId, itemId, category: "문구류", name: "합성 연필", spec: "시험용 HB · 12개입",
  quantity: 7, unit: "상자", acquiredOn: "2026-11-12", location: "합성 스피드랙 1칸",
};
const mm = (n: number) => n * 72 / 25.4;

vi.stubGlobal("DOMMatrix", DOMMatrix);
vi.stubGlobal("ImageData", ImageData);
vi.stubGlobal("Path2D", Path2D);
afterAll(() => vi.unstubAllGlobals());

async function openedPDF(bytes: Uint8Array) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  return { task, pdf: await task.promise };
}

describe("physical inventory label PDFs", () => {
  it("prints ten different shelf QRs per A4, keeps repeated receipt lines on one label and paginates the eleventh", async () => {
    const labels = Array.from({ length: 11 }, (_, i) => ({
      ...item, itemId: `92000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      name: `합성 물품 ${i + 1}`, label: { kind: "barcode" as const, value: "EXAMPLE001" },
    }));
    const long = labels[0];
    long.name = "한글품명".repeat(50);
    long.spec = "합성규격".repeat(50);
    long.location = "보관위치".repeat(30);
    const { task, pdf } = await openedPDF(await generateInventoryLabelsPDF([...labels, labels[0]], { fontBytes, layout: "rack" }));
    try {
      expect(pdf.numPages).toBe(2);
      for (let n = 0; n < pdf.numPages; n++) {
        const page = await pdf.getPage(n + 1), viewport = page.getViewport({ scale: 2 });
        expect(page.view[2]).toBeCloseTo(mm(210), 3);
        expect(page.view[3]).toBeCloseTo(mm(297), 3);
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D, viewport }).promise;
        const content = (await page.getTextContent()).items.filter(row => "str" in row && row.str.trim());
        const perPage = labels.slice(n * 10, n * 10 + 10);
        for (let slot = 0; slot < 10; slot++) {
          const left = mm(8 + 97 * (slot % 2)), top = mm(10 + 55.4 * Math.floor(slot / 2));
          const right = left + mm(97), bottom = top + mm(55.4);
          const rows = content.filter(row => "str" in row && row.transform[4] >= left && row.transform[4] < right
            && page.view[3] - row.transform[5] >= top && page.view[3] - row.transform[5] < bottom);
          // The final page contains only the eleventh item. The remaining slots stay blank.
          if (slot >= perPage.length) { expect(rows).toHaveLength(0); continue; }
          const label = perPage[slot], words = rows.map(row => "str" in row ? row.str : "").join("").replace(/\s/gu, "");
          expect(words).toContain(label.name.replace(/\s/gu, ""));
          expect(words).toContain(label.spec.replace(/\s/gu, ""));
          expect(words).toContain(label.location!.replace(/\s/gu, ""));
          for (const row of rows) {
            if (!("str" in row)) continue;
            expect(row.transform[4] + row.width).toBeLessThanOrEqual(right - mm(3) + 1);
            expect(page.view[3] - row.transform[5] - row.height).toBeGreaterThanOrEqual(top);
          }
          const crop = createCanvas(Math.round(mm(97) * viewport.scale), Math.round(mm(55.4) * viewport.scale));
          crop.getContext("2d").drawImage(canvas, -Math.round(left * viewport.scale), -Math.round(top * viewport.scale));
          expect(new BrowserQRCodeReader().decodeFromCanvas(crop as unknown as HTMLCanvasElement).getText()).toBe(encodeInventoryItemQR(projectId, label.itemId));
        }
      }
    } finally { await task.destroy(); }
  }, 60_000);

  it("renders exactly one A4 with two independently decodable identical item QRs", async () => {
    const bytes = await generateInventoryLabelPDF(item, { fontBytes });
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
    const { task, pdf } = await openedPDF(await generateInventoryLabelPDF(long, { fontBytes }));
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
    const bytes = await generateInventoryLabelsPDF([item, { ...item, itemId: "92000000-0000-4000-8000-000000000002", name: "합성 자" }], { fontBytes });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) expect(page.getSize()).toEqual({ width: mm(210), height: mm(297) });
  }, 30_000);

  it("prints two independently decodable CODE128 labels without losing leading zeros or mixed case", async () => {
    const value = "HWI1-00112233445566778899aAbBcCdDeEfF";
    const bytes = await generateInventoryLabelPDF({ ...item, label: { kind: "barcode", value } }, { fontBytes });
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
    const { task, pdf } = await openedPDF(await generateInventoryLabelPDF({ ...item, label: { kind: "qr", value } }, { fontBytes }));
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
    const bytes = await generateInventoryLabelsPDF([item, { ...item, label: { kind: "barcode", value: "00123abc" } }], { fontBytes });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
    expect(validateInventoryLabelCode({ kind: "barcode", value: "00123aB" }).value).toBe("00123aB");
    for (const label of [{ kind: "barcode" as const, value: "a".repeat(80) }, { kind: "barcode" as const, value: "한글" }, { kind: "qr" as const, value: "x".repeat(513) }, { kind: "qr" as const, value: "code\nvalue" }])
      await expect(generateInventoryLabelPDF({ ...item, label }, { fontBytes })).rejects.toThrow();
  }, 30_000);

  it("distinguishes existing stock and unknown acquisition date from a confirmed receipt", async () => {
    const { task, pdf } = await openedPDF(await generateInventoryLabelPDF({ ...item, quantity: 0, quantityType: "stock", acquiredOn: null }, { fontBytes }));
    try {
      const text = (await (await pdf.getPage(1)).getTextContent()).items.map(v => "str" in v ? v.str : "").join("");
      expect(text).toContain("인쇄 시 재고"); expect(text).toContain("0 상자"); expect(text).toMatch(/취득일\s+미확인/u);
    } finally { await task.destroy(); }
  }, 30_000);

  it("rejects invalid confirmed counts, dates, identifiers and oversized batches", async () => {
    for (const altered of [{ quantity: 0 }, { quantity: -1 }, { quantity: 1.5 }, { acquiredOn: "2026-02-30" }, { itemId: "임의-번호" }])
      await expect(generateInventoryLabelPDF({ ...item, ...altered }, { fontBytes })).rejects.toThrow();
    await expect(generateInventoryLabelsPDF([], { fontBytes })).rejects.toThrow();
    await expect(generateInventoryLabelsPDF(Array.from({ length: 101 }, () => item), { fontBytes })).rejects.toThrow();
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
