import { PDFDocument, PrintScaling, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import JsBarcode from "jsbarcode";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "./smart-inventory-model";
import { libraryClassification, libraryLabelPalette, librarySheet, validLibraryClassification, type LibraryLabelColorOverrides, type LibraryLabelRgb } from "./library-label-layout";
import { isLibraryKdcClassification, libraryKdcMainClass, libraryKdcPrintTopic } from "./library-kdc";
import { parseLibraryBookNumber } from "./library-book-number";
import inventoryFontUrl from "./assets/inventory/NotoSansKR-Regular.ttf?url";
import inventoryFontLicense from "./assets/inventory/NotoSansKR-OFL.txt?raw";

import institutionLogoUrl from "./assets/institution-logo.png?url";

export type InventoryLabelCode = { kind: "qr" | "barcode"; value: string };
export type InventoryLabelInput = {
  projectId: string;
  itemId: string;
  /** Institution-issued identifiers remain stable across individual prints and reprints. */
  serial?: number;
  productCode?: string;
  category: string;
  name: string;
  spec: string;
  quantity: number;
  unit: string;
  acquiredOn: string | null;
  location?: string;
  /** Stock labels must not present a current balance as a historical receipt. */
  quantityType?: "received" | "stock";
  /** A saved, item-bound code; omitted labels retain the canonical item QR. */
  label?: InventoryLabelCode;
};
export type RecipientQrInput = {
  projectId: string;
  token: string;
  name: string;
  institutionNumber?: string;
};
export type InventoryPdfOptions = { fontBytes?: Uint8Array; institutionLogoBytes?: Uint8Array; signal?: AbortSignal };

export type InventoryLabelLayout = "rack" | "product" | "rack-product" | "detail";
type InventoryLabelPdfOptions = InventoryPdfOptions & {
  layout?: InventoryLabelLayout;
  openPrintDialog?: boolean;
  blankTemplate?: boolean;
  productCopies?: ReadonlyMap<string, number>;
};

const mm = (value: number) => value * 72 / 25.4;
const pageWidth = mm(210), pageHeight = mm(297);
const teal = rgb(0.08, 0.29, 0.30), ink = rgb(0.08, 0.12, 0.14), muted = rgb(0.32, 0.37, 0.39);
/** Millimetres shared with print-preview validation; serials come from the institution’s inventory ledger. */
export const inventoryQrTableLayout = {
  pageWidthMm: 210, pageHeightMm: 297, marginMm: 10, tableWidthMm: 190,
  qrSizeMm: 17.68, titleTopMm: 289, titleFontSizePt: 9.5, tableTopMm: 282, headerHeightMm: 7,
  minimumRowHeightMm: 26, rowPaddingMm: 3, tableBottomMm: 15,
  footerTextTopMm: 13, footerLogoHeightMm: 4, footerLogoBottomMm: 5,
  detachableSerialHeightMm: 3.5, detachableSerialGapMm: 1, cutColumnIndex: 6,
  columnWidthsMm: [8, 18, 67, 18, 23, 24, 32],
} as const;
/** Capacity at the minimum row height; complete longer values may reduce the actual count. */
export function inventoryQrTablePageCapacity(): number {
  const bodyHeight = inventoryQrTableLayout.tableTopMm - inventoryQrTableLayout.headerHeightMm - inventoryQrTableLayout.tableBottomMm;
  return Math.floor(bodyHeight / inventoryQrTableLayout.minimumRowHeightMm);
}
export const inventoryProductLabelLayout = {
  columns: 2, rows: 5, leftMm: 10, topMm: 276, labelWidthMm: 95, labelHeightMm: 52.8,
  paddingMm: 3, qrSizeMm: 17.68, minimumBarcodeModuleMm: 0.25,
  textOffsetXMm: 3, textTopOffsetMm: 3, textWidthMm: 58, textHeightMm: 43.3,
  textCodeGapMm: 2, rightZoneOffsetXMm: 63, rightZoneWidthMm: 29,
  codeOffsetXMm: 72.5, codeTopOffsetMm: 3, codeColumnWidthMm: 17.68,
  serialGapMm: 1.5, serialOffsetXMm: 63, serialWidthMm: 8, serialFontSizePt: 9,
  fontSizesPt: [8.5, 11, 8.5, 8.5, 8.5, 8.5], headingGapMm: 1.2, cellGapMm: 1,
  footerHeightMm: 4.5, footerBottomMm: 1,
} as const;
export const maxInventoryPrintItems = 100;
/** Each product sticker uses one slot in the existing bounded print batch. */
export function productLabelTotal(copies: Iterable<number>): number | null {
  let total = 0;
  for (const count of copies) {
    if (!Number.isSafeInteger(count) || count < 1) return null;
    total += count;
    if (total > maxInventoryPrintItems) return null;
  }
  return total;
}
export const rackLabelsPerPage = inventoryQrTablePageCapacity();
export const productLabelsPerPage = inventoryProductLabelLayout.columns * inventoryProductLabelLayout.rows;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const barcodeQuietModules = 10;
const barcodeMaximumWidth = mm(180);
const barcodeMinimumModuleWidth = mm(0.25);

function barcodeBits(text: string): string {
  const target: { encodings?: { data?: string }[] } = {};
  // JsBarcode's documented generic object renderer exposes the encoded bits.
  // Its declaration lists DOM renderers only; no DOM object is used here.
  try { JsBarcode(target as unknown as SVGElement, text, { format: "CODE128", displayValue: false }); }
  catch { throw new Error("CODE128 바코드는 영문·숫자·기호로 입력하세요."); }
  const bits = target.encodings?.map(row => row.data ?? "").join("");
  if (!bits || !/^[01]+$/.test(bits)) throw new Error("바코드 인쇄 정보를 만들지 못했습니다.");
  return bits;
}

/** Preview/save controls can apply the same print bounds before committing. */
export function validateInventoryLabelCode(input: InventoryLabelCode): InventoryLabelCode {
  if (!input || !["qr", "barcode"].includes(input.kind) || typeof input.value !== "string" || /[\u0000-\u001f\u007f]/u.test(input.value))
    throw new Error("라벨 코드의 종류와 내용을 확인하세요.");
  const text = input.value.trim();
  if (!text || text.length > (input.kind === "qr" ? 512 : 80)) throw new Error("QR은 512자, 바코드는 80자 이내로 입력하세요.");
  if (input.kind === "barcode") {
    if (!/^[\x20-\x7e]+$/.test(text)) throw new Error("CODE128 바코드는 영문·숫자·기호로 입력하세요.");
    const modules = barcodeBits(text).length + barcodeQuietModules * 2;
    if (modules * barcodeMinimumModuleWidth > barcodeMaximumWidth)
      throw new Error("인쇄 바코드가 너무 깁니다. 내용을 줄이거나 같은 코드를 QR 라벨로 선택하세요.");
  }
  return { kind: input.kind, value: text };
}

function live(options: InventoryPdfOptions) {
  if (options.signal?.aborted) throw new DOMException("인쇄 준비를 취소했습니다.", "AbortError");
}
function value(text: unknown, maximum: number, label: string, required = false): string {
  if (typeof text !== "string" || text.length > maximum || controls.test(text) || required && !text.trim())
    throw new Error(`${label} 인쇄 값을 확인하세요.`);
  return text.normalize("NFC").replaceAll("\t", " ").trim();
}
function actualDate(input: string | null): string {
  if (input === null) return "미확인";
  if (!/^\d{4}-\d\d-\d\d$/.test(input) || input < "1900-01-01" || input > "2200-12-31" ||
    !Number.isFinite(Date.parse(input + "T00:00:00Z")) || new Date(input + "T00:00:00Z").toISOString().slice(0, 10) !== input)
    throw new Error("취득일 인쇄 값을 확인하세요.");
  return input.replaceAll("-", ". ");
}
function validateItemIds(input: InventoryLabelInput) {
  if (!uuid.test(input.projectId) || !uuid.test(input.itemId)) throw new Error("물품 QR의 기관·물품 번호를 확인하세요.");
}
function validateItem(input: InventoryLabelInput): InventoryLabelInput {
  validateItemIds(input);
  const quantityType = input.quantityType ?? "received";
  if (!["received", "stock"].includes(quantityType) || !Number.isSafeInteger(input.quantity) ||
    input.quantity < (quantityType === "received" ? 1 : 0) || (quantityType === "received" && input.quantity > 1_000_000))
    throw new Error("물품 라벨의 수량을 확인하세요.");
  actualDate(input.acquiredOn);
  if ((input.serial === undefined) !== (input.productCode === undefined) ||
    input.serial !== undefined && (!Number.isSafeInteger(input.serial) || input.serial < 1))
    throw new Error("원장의 연번과 물품 고유번호를 확인하세요.");
  return {
    projectId: input.projectId.toLowerCase(), itemId: input.itemId.toLowerCase(),
    ...(input.serial === undefined ? {} : { serial: input.serial, productCode: value(input.productCode, 80, "고유번호", true) }),
    category: value(input.category, 80, "구분", true), name: value(input.name, 200, "물품명", true),
    spec: value(input.spec, 200, "규격"), quantity: input.quantity,
    unit: value(input.unit, 30, "단위", true), acquiredOn: input.acquiredOn,
    location: value(input.location ?? "", 120, "보관 위치"), quantityType,
    ...(input.label === undefined ? {} : { label: validateInventoryLabelCode(input.label) }),
  };
}
function validateRecipient(input: RecipientQrInput): RecipientQrInput {
  if (!uuid.test(input.projectId) || !uuid.test(input.token)) throw new Error("수령인 QR의 기관·발급 번호를 확인하세요.");
  return {
    projectId: input.projectId.toLowerCase(), token: input.token.toLowerCase(),
    name: value(input.name, 120, "수령인 이름", true),
    institutionNumber: value(input.institutionNumber ?? "", 64, "기관 번호"),
  };
}
async function createPdf(options: InventoryPdfOptions) {
  live(options);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  let bytes = options.fontBytes;
  if (!bytes) {
    const response = await fetch(inventoryFontUrl, { signal: options.signal });
    if (!response.ok) throw new Error("인쇄용 한글 글꼴을 불러오지 못했습니다. 잠시 후 다시 시도하세요.");
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  live(options);
  // Full TTF embedding is deliberate: fontkit subsets can omit composite
  // Korean glyphs even while text extraction appears successful.
  const font = await pdf.embedFont(bytes, { subset: false, features: { liga: false, clig: false } });
  await pdf.attach(new TextEncoder().encode(inventoryFontLicense), "NotoSansKR-OFL.txt", {
    mimeType: "text/plain", description: "인쇄용 Noto Sans KR 글꼴의 SIL Open Font License",
  });
  pdf.setTitle("물품 QR 라벨"); pdf.setCreator("화순 행정서비스 통합망");
  return { pdf, font, fontBytes: bytes };
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const rows: string[] = [];
  for (const paragraph of text.split(/\r?\n/u)) {
    let line = "";
    for (const character of Array.from(paragraph)) {
      if (line && font.widthOfTextAtSize(line + character, size) > width) { rows.push(line); line = character; }
      else line += character;
    }
    rows.push(line);
  }
  return rows;
}

// Keep the text runs consistent when measuring and drawing with the embedded font.
const pdfTextRuns = (value: string) => value.match(/\p{L}[\p{L}\p{M}]*|\p{N}+|[^\p{L}\p{M}\p{N}]+/gu) ?? [];

/** Fit the complete value; long approved names/specs are never silently clipped. */
function textBox(page: PDFPage, font: PDFFont, text: string, x: number, top: number, width: number, height: number,
  maximum: number, minimum = 8, color = ink, spacing = 1.22) {
  let size = maximum, rows = wrap(text, font, size, width);
  while (size > minimum && rows.length * size * spacing > height) { size = Math.max(minimum, size - 0.5); rows = wrap(text, font, size, width); }
  if (rows.length * size * spacing > height || rows.some(row => font.widthOfTextAtSize(row, size) > width + 0.1))
    throw new Error("라벨에 담을 수 있는 분량을 넘었습니다. 물품명·규격·보관 위치를 확인하세요.");
  rows.forEach((row, index) => {
    let cursor = x;
    // Mixed-script shaping substitutes unmapped space/numeral glyphs in this
    // font. Separate letter, number and punctuation runs to retain valid PDF
    // text/copy semantics; the wrap above remains conservative.
    for (const run of pdfTextRuns(row)) {
      page.drawText(run, { x: cursor, y: top - size - index * size * spacing, size, font, color });
      cursor += font.widthOfTextAtSize(run, size);
    }
  });
}

async function qrPage(pdf: PDFDocument, payload: string, qr = QRCode.create(payload, { errorCorrectionLevel: "M" })) {
  const quiet = 4, side = qr.modules.size + quiet * 2;
  const template = await PDFDocument.create(), page = template.addPage([side, side]);
  page.drawRectangle({ x: 0, y: 0, width: side, height: side, color: rgb(1, 1, 1) });
  for (let row = 0; row < qr.modules.size; row++) for (let column = 0; column < qr.modules.size; column++) {
    if (qr.modules.data[row * qr.modules.size + column])
      page.drawRectangle({ x: column + quiet, y: side - row - quiet - 1, width: 1, height: 1, color: rgb(0, 0, 0) });
  }
  // One vector form is reused at both positions, preserving exactly the same QR.
  return pdf.embedPage(page);
}

async function barcodePage(pdf: PDFDocument, payload: string) {
  const bits = barcodeBits(payload), modules = bits.length + barcodeQuietModules * 2;
  if (modules * barcodeMinimumModuleWidth > barcodeMaximumWidth)
    throw new Error("인쇄 바코드가 너무 깁니다. 내용을 줄이거나 QR 라벨을 선택하세요.");
  const template = await PDFDocument.create(), page = template.addPage([modules, 1]);
  page.drawRectangle({ x: 0, y: 0, width: modules, height: 1, color: rgb(1, 1, 1) });
  // Adjacent black modules are one vector bar, avoiding raster blur at print size.
  for (let start = 0; start < bits.length;) {
    if (bits[start] !== "1") { start++; continue; }
    let end = start + 1;
    while (end < bits.length && bits[end] === "1") end++;
    page.drawRectangle({ x: barcodeQuietModules + start, y: 0, width: end - start, height: 1, color: rgb(0, 0, 0) });
    start = end;
  }
  return { form: await pdf.embedPage(page), modules };
}

function itemBlock(page: PDFPage, font: PDFFont, item: InventoryLabelInput, top: number, kind: "보관함·스피드랙용" | "제품 부착용",
  qr: Awaited<ReturnType<typeof qrPage>>) {
  page.drawRectangle({ x: mm(10), y: top - mm(128), width: mm(190), height: mm(128), borderWidth: 0.6, borderColor: rgb(0.65, 0.72, 0.72) });
  textBox(page, font, `물품 요약표 · ${kind}`, mm(15), top - mm(6), mm(180), mm(10), 18, 13, teal);
  textBox(page, font, `연번  ${item.serial ?? "미확인"}  ·  고유번호  ${item.productCode ?? "미확인"}`, mm(15), top - mm(20), mm(180), mm(7), 9, 8, muted);
  textBox(page, font, `구분  ${item.category}`, mm(15), top - mm(31), mm(120), mm(13), 13, 9);
  textBox(page, font, item.name, mm(15), top - mm(46), mm(120), mm(29), 18, 9.5);
  textBox(page, font, `규격  ${item.spec || "미기재"}`, mm(15), top - mm(78), mm(120), mm(24), 12, 8.5);
  page.drawPage(qr, { x: mm(143), y: top - mm(84), width: mm(52), height: mm(52) });
  textBox(page, font, "물품 QR · 두 장 모두 동일", mm(142), top - mm(88), mm(54), mm(6), 8.5, 8, muted);
  textBox(page, font, `물품 번호\n${item.itemId.slice(0, 18)}\n${item.itemId.slice(18)}`, mm(143), top - mm(96), mm(52), mm(13), 7.5, 7, muted);
  const quantityLabel = item.quantityType === "stock" ? "인쇄 시 재고" : "확정 입고 수량";
  textBox(page, font, `${quantityLabel}  ${item.quantity.toLocaleString("ko-KR")} ${item.unit}`, mm(15), top - mm(105), mm(90), mm(12), 12, 8.5);
  textBox(page, font, `취득일  ${actualDate(item.acquiredOn)}`, mm(112), top - mm(105), mm(83), mm(12), 12, 8.5);
  textBox(page, font, `보관 위치  ${item.location || "미지정"}`, mm(15), top - mm(119.5), mm(180), mm(7.5), 9, 7.5, muted, 1.15);
}

function barcodeItemBlock(page: PDFPage, font: PDFFont, item: InventoryLabelInput, top: number,
  kind: "보관함·스피드랙용" | "제품 부착용", barcode: Awaited<ReturnType<typeof barcodePage>>) {
  page.drawRectangle({ x: mm(10), y: top - mm(128), width: mm(190), height: mm(128), borderWidth: 0.6, borderColor: rgb(0.65, 0.72, 0.72) });
  textBox(page, font, `물품 요약표 · ${kind}`, mm(15), top - mm(6), mm(180), mm(10), 18, 13, teal);
  textBox(page, font, `연번  ${item.serial ?? "미확인"}  ·  고유번호  ${item.productCode ?? "미확인"}`, mm(15), top - mm(20), mm(180), mm(5.5), 8.5, 7.5, muted);
  textBox(page, font, `구분  ${item.category}`, mm(15), top - mm(28), mm(180), mm(9), 11, 8);
  textBox(page, font, item.name, mm(15), top - mm(39), mm(180), mm(18), 16, 8.5);
  textBox(page, font, `규격  ${item.spec || "미기재"}`, mm(15), top - mm(59), mm(180), mm(14), 11, 8);
  const quantityLabel = item.quantityType === "stock" ? "인쇄 시 재고" : "확정 입고 수량";
  textBox(page, font, `${quantityLabel}  ${item.quantity.toLocaleString("ko-KR")} ${item.unit}`, mm(15), top - mm(75), mm(90), mm(9), 11, 8);
  textBox(page, font, `취득일  ${actualDate(item.acquiredOn)}`, mm(112), top - mm(75), mm(83), mm(9), 11, 8);
  textBox(page, font, `보관 위치  ${item.location || "미지정"}`, mm(15), top - mm(86), mm(180), mm(6.5), 8.5, 7, muted, 1.15);
  textBox(page, font, "물품 바코드 · CODE128 · 두 장 모두 동일", mm(15), top - mm(94), mm(180), mm(5), 8, 7.5, muted);
  const width = Math.min(barcodeMaximumWidth, Math.max(mm(100), barcode.modules * mm(0.33)));
  page.drawPage(barcode.form, { x: (pageWidth - width) / 2, y: top - mm(119.5), width, height: mm(19.5) });
  textBox(page, font, item.label!.value, mm(15), top - mm(121), mm(180), mm(5), 8, 7.5, ink);
}

/** Group receipt rows by immutable project/item ID; stock rows already contain the total on hand. */
export function inventoryRackItems(inputs: readonly InventoryLabelInput[]) {
  const items = new Map<string, InventoryLabelInput>();
  for (const input of inputs) {
    validateItemIds(input);
    const key = encodeInventoryItemQR(input.projectId.toLowerCase(), input.itemId.toLowerCase());
    const current = items.get(key);
    if (!current) {
      items.set(key, { ...input });
    } else if ((input.quantityType ?? "received") !== (current.quantityType ?? "received") || input.unit !== current.unit) {
      throw new Error("같은 물품의 수량 기준과 단위를 확인하세요.");
    } else if (input.quantityType !== "stock") {
      const quantity = current.quantity + input.quantity;
      if (!Number.isSafeInteger(quantity)) throw new Error("입고 합계 수량의 범위를 확인하세요.");
      current.quantity = quantity;
    }
  }
  return [...items.values()];
}

type QrTableCell = { text: string; size: number; color?: typeof ink };
type QrTableRow = {
  serial: string; productCode?: string; category: string; details: QrTableCell[]; quantity: string; acquiredOn: string;
  qr: Awaited<ReturnType<typeof qrPage>> | null;
};
const tablePadding = mm(inventoryQrTableLayout.rowPaddingMm);
const cellPadding = mm(1.2);
const cellGap = mm(1);
const qrTableHeaders = ["연번", "구분", "물품명·규격·보관 위치", "수량", "취득일", "물품 QR", "부착용 QR"];
const tableColumns = inventoryQrTableLayout.columnWidthsMm.map((width, index, widths) => ({
  x: mm(inventoryQrTableLayout.marginMm + widths.slice(0, index).reduce((sum, value) => sum + value, 0)), width: mm(width),
}));
const cellHeight = (font: PDFFont, cell: QrTableCell, width: number) => wrap(cell.text, font, cell.size, width).length * cell.size * 1.22;
const cellWidth = (index: number) => tableColumns[index].width - cellPadding * 2;
const renderedTextWidth = (text: string, font: PDFFont, size: number) =>
  pdfTextRuns(text).reduce((total, run) => total + font.widthOfTextAtSize(run, size), 0);
function centeredCellText(page: PDFPage, font: PDFFont, text: string, x: number, top: number, width: number, height: number, size: number, color = ink) {
  const lines = wrap(text, font, size, width), lineHeight = size * 1.22;
  const firstTop = top - (height - lines.length * lineHeight) / 2;
  for (const [index, line] of lines.entries()) {
    const measuredWidth = renderedTextWidth(line, font, size);
    // Keep wrap's conservative whole-line width: the smaller drawn width must not rewrap this line.
    const wrapWidth = Math.max(font.widthOfTextAtSize(line, size), measuredWidth);
    textBox(page, font, line, x + (width - measuredWidth) / 2, firstTop - index * lineHeight, wrapWidth + 0.1, lineHeight + 0.1, size, size, color);
  }
}
function qrTableRowHeight(font: PDFFont, row: QrTableRow) {
  const details = row.details.reduce((sum, cell) => sum + cellHeight(font, cell, cellWidth(2)), 0) + cellGap * (row.details.length - 1);
  const heights = [details,
    cellHeight(font, { text: row.serial, size: 7.5 }, cellWidth(0)),
    cellHeight(font, { text: row.category, size: 8 }, cellWidth(1)),
    cellHeight(font, { text: row.quantity, size: 8 }, cellWidth(3)),
    cellHeight(font, { text: row.acquiredOn, size: 8 }, cellWidth(4)),
    cellHeight(font, { text: row.serial, size: 7.5 }, cellWidth(6)),
  ];
  const cutHeight = row.productCode ? cellHeight(font, { text: row.productCode, size: 7 }, cellWidth(6))
    + mm(inventoryQrTableLayout.qrSizeMm + inventoryQrTableLayout.detachableSerialHeightMm + inventoryQrTableLayout.detachableSerialGapMm + 0.7) : 0;
  return Math.max(mm(inventoryQrTableLayout.minimumRowHeightMm), cutHeight, Math.max(...heights) + tablePadding * 2);
}
function drawTableGrid(page: PDFPage, top: number, height: number, header = false) {
  page.drawRectangle({ x: mm(10), y: top - height, width: mm(190), height, borderWidth: 0.5, borderColor: muted,
    ...(header ? { color: rgb(0.93, 0.96, 0.95) } : {}) });
  for (let index = 1; index < tableColumns.length; index++) page.drawLine({
    start: { x: tableColumns[index].x, y: top }, end: { x: tableColumns[index].x, y: top - height },
    thickness: 0.4, color: muted, ...(index === inventoryQrTableLayout.cutColumnIndex ? { dashArray: [2, 2] } : {}),
  });
}
type QrTablePageInfo = { preview: boolean; pageNumber: number; pageCount: number; itemCount: number; pageItems: number };
function newQrTablePage(pdf: PDFDocument, font: PDFFont, info: QrTablePageInfo, logo: PDFImage) {
  const page = pdf.addPage([pageWidth, pageHeight]);
  textBox(page, font, "물품 요약표", mm(10), mm(inventoryQrTableLayout.titleTopMm), mm(190), mm(7), inventoryQrTableLayout.titleFontSizePt, inventoryQrTableLayout.titleFontSizePt, teal);
  const capacity = inventoryQrTablePageCapacity(), summary = info.preview ? `양식 ${capacity}칸` : `총 ${info.itemCount}품목`;
  const summaryWidth = renderedTextWidth(summary, font, 9), summaryWrapWidth = Math.max(summaryWidth, font.widthOfTextAtSize(summary, 9));
  textBox(page, font, summary, mm(200) - summaryWidth, mm(inventoryQrTableLayout.titleTopMm), summaryWrapWidth + 0.1, mm(7), 9, 9, muted);
  const top = mm(inventoryQrTableLayout.tableTopMm), height = mm(inventoryQrTableLayout.headerHeightMm);
  drawTableGrid(page, top, height, true);
  qrTableHeaders.forEach((label, index) => centeredCellText(page, font, label, tableColumns[index].x + cellPadding, top, cellWidth(index), height, 7.5, teal));
  const footer = info.preview ? `빈 양식 · 번호는 인쇄 위치 · 기본 ${capacity}칸` : `이 페이지 ${info.pageItems}품목 · 스피드랙 ${info.pageNumber}/${info.pageCount}쪽 · 기본 최대 ${capacity}행(긴 내용은 감소)`;
  textBox(page, font, footer, mm(10), mm(inventoryQrTableLayout.footerTextTopMm), mm(190), mm(5), 7.5, 7.5, muted);
  const logoHeight = mm(inventoryQrTableLayout.footerLogoHeightMm), logoWidth = logoHeight * logo.width / logo.height;
  page.drawImage(logo, { x: (pageWidth - logoWidth) / 2, y: mm(inventoryQrTableLayout.footerLogoBottomMm), width: logoWidth, height: logoHeight });
  return page;
}
function drawQrTableRow(page: PDFPage, font: PDFFont, row: QrTableRow, top: number, height: number) {
  drawTableGrid(page, top, height);
  const drawCell = (index: number, text: string, size: number) => centeredCellText(page, font, text, tableColumns[index].x + cellPadding, top, cellWidth(index), height, size);
  drawCell(0, row.serial, 7.5);
  drawCell(1, row.category, 8);
  const detailsHeight = row.details.reduce((sum, cell) => sum + cellHeight(font, cell, cellWidth(2)), 0) + cellGap * (row.details.length - 1);
  let detailsTop = top - (height - detailsHeight) / 2;
  for (const cell of row.details) {
    const required = cellHeight(font, cell, cellWidth(2));
    centeredCellText(page, font, cell.text, tableColumns[2].x + cellPadding, detailsTop, cellWidth(2), required, cell.size, cell.color ?? ink);
    detailsTop -= required + cellGap;
  }
  drawCell(3, row.quantity, 8);
  drawCell(4, row.acquiredOn, 8);
  const qrSize = mm(inventoryQrTableLayout.qrSizeMm);
  const serialHeight = mm(inventoryQrTableLayout.detachableSerialHeightMm), serialGap = mm(inventoryQrTableLayout.detachableSerialGapMm);
  const codeHeight = row.productCode ? cellHeight(font, { text: row.productCode, size: 7 }, cellWidth(6)) : 0;
  const groupHeight = serialHeight + serialGap + qrSize;
  // Keep both copies on the same 300 dpi printer pixel phase when adding the detachable code caption.
  const printDot = 72 / 300;
  const captionOffset = codeHeight ? Math.round((codeHeight + mm(0.5)) / 2 / printDot) * printDot : 0;
  const groupTop = top - (height - groupHeight) / 2 + captionOffset;
  const serialText = /^\d+$/u.test(row.serial) ? row.serial + "번" : row.serial, serialWidth = font.widthOfTextAtSize(serialText, 7.5);
  textBox(page, font, serialText, tableColumns[6].x + (tableColumns[6].width - serialWidth) / 2, groupTop, serialWidth + 0.1, serialHeight, 7.5, 7.5, muted);
  const qrBottom = groupTop - groupHeight;
  if (row.productCode) centeredCellText(page, font, row.productCode, tableColumns[6].x + cellPadding,
    qrBottom - mm(0.5), cellWidth(6), codeHeight, 7, muted);
  for (const index of [5, 6]) {
    const x = tableColumns[index].x + (tableColumns[index].width - qrSize) / 2;
    if (row.qr) page.drawPage(row.qr, { x, y: qrBottom, width: qrSize, height: qrSize });
    else {
      page.drawRectangle({ x, y: qrBottom, width: qrSize, height: qrSize, borderWidth: 0.5, borderColor: muted });
      textBox(page, font, "QR 배치 영역", x + mm(1), qrBottom + qrSize / 2 + mm(2), qrSize - mm(2), mm(7), 7, 7, muted);
    }
  }
}
function itemTableRow(item: InventoryLabelInput, qr: Awaited<ReturnType<typeof qrPage>>): QrTableRow {
  return {
    serial: String(item.serial ?? "미확인"), productCode: item.productCode ?? "미확인", category: item.category,
    details: [{ text: item.name, size: 9 }, { text: `고유번호  ${item.productCode ?? "미확인"}`, size: 7, color: muted }, { text: `규격  ${item.spec || "미기재"} · 보관 위치  ${item.location || "미지정"}`, size: 8, color: muted }],
    quantity: `${item.quantity.toLocaleString("ko-KR")} ${item.unit}\n${item.quantityType === "stock" ? "인쇄 시 재고" : "확정 입고 수량"}`,
    acquiredOn: actualDate(item.acquiredOn), qr,
  };
}
type PrintedItem = { item: InventoryLabelInput; qr: Awaited<ReturnType<typeof qrPage>> };
function qrTablePages(pdf: PDFDocument, font: PDFFont, items: readonly PrintedItem[], logo: PDFImage) {
  const firstTop = mm(inventoryQrTableLayout.tableTopMm - inventoryQrTableLayout.headerHeightMm), bottom = mm(inventoryQrTableLayout.tableBottomMm);
  // Ten minimum-height rows exactly fill the body; ignore sub-pixel floating-point addition noise.
  const availableHeight = firstTop - bottom, paginationTolerance = 0.001;
  const groups: { row: QrTableRow; height: number }[][] = [];
  let usedHeight = 0;
  for (let index = 0; index < items.length; index++) {
    const { item, qr } = items[index];
    const row = itemTableRow(item, qr), height = qrTableRowHeight(font, row);
    if (height > availableHeight + paginationTolerance) throw new Error(`${index + 1}행의 전체 물품 정보를 한 페이지에 담을 수 없습니다. 물품명·규격·보관 위치를 확인하세요.`);
    if (!groups.length || usedHeight + height > availableHeight + paginationTolerance) { groups.push([]); usedHeight = 0; }
    groups[groups.length - 1].push({ row, height }); usedHeight += height;
  }
  for (const [index, rows] of groups.entries()) {
    const page = newQrTablePage(pdf, font, { preview: false, pageNumber: index + 1, pageCount: groups.length, itemCount: items.length, pageItems: rows.length }, logo);
    let top = firstTop;
    for (const entry of rows) { drawQrTableRow(page, font, entry.row, top, entry.height); top -= entry.height; }
  }
}

type ProductLabel = { serial: string; productCode?: string; cells: QrTableCell[]; qr: Awaited<ReturnType<typeof qrPage>> | null };
const productCells = (item: InventoryLabelInput | null): QrTableCell[] => item ? [
  { text: `구분  ${item.category}`, size: inventoryProductLabelLayout.fontSizesPt[0], color: muted },
  { text: item.name, size: inventoryProductLabelLayout.fontSizesPt[1] },
  { text: `규격  ${item.spec || "미기재"}`, size: inventoryProductLabelLayout.fontSizesPt[2], color: muted },
  { text: `보관 위치  ${item.location || "미지정"}`, size: inventoryProductLabelLayout.fontSizesPt[3], color: muted },
  { text: `${item.quantityType === "stock" ? "인쇄 시 재고" : "확정 입고 수량"}  ${item.quantity.toLocaleString("ko-KR")} ${item.unit}`, size: inventoryProductLabelLayout.fontSizesPt[4] },
  { text: `취득일  ${actualDate(item.acquiredOn)}`, size: inventoryProductLabelLayout.fontSizesPt[5] },
] : [
  { text: "[구분]", size: inventoryProductLabelLayout.fontSizesPt[0], color: muted }, { text: "[물품명]", size: inventoryProductLabelLayout.fontSizesPt[1] },
  { text: "[규격]", size: inventoryProductLabelLayout.fontSizesPt[2], color: muted }, { text: "[보관 위치]", size: inventoryProductLabelLayout.fontSizesPt[3], color: muted },
  { text: "[수량·단위]", size: inventoryProductLabelLayout.fontSizesPt[4] }, { text: "[취득일]", size: inventoryProductLabelLayout.fontSizesPt[5] },
];
const productCellGap = (index: number) => mm(index < 2 ? inventoryProductLabelLayout.headingGapMm : inventoryProductLabelLayout.cellGapMm);
async function institutionPrintLogo(pdf: PDFDocument, options: InventoryPdfOptions) {
  live(options);
  let bytes = options.institutionLogoBytes;
  if (!bytes) {
    const response = await fetch(institutionLogoUrl, { signal: options.signal });
    if (!response.ok) throw new Error("인쇄용 교육원 로고를 불러오지 못했습니다. 잠시 후 다시 시도하세요.");
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  live(options);
  // The approved asset is the original mark-and-name lockup, without an added slogan.
  const logo = await pdf.embedPng(bytes);
  live(options);
  return logo;
}
function newProductLabelPage(pdf: PDFDocument, font: PDFFont, preview: boolean) {
  const page = pdf.addPage([pageWidth, pageHeight]);
  textBox(page, font, "제품 부착용 물품 라벨", mm(10), mm(287), mm(190), mm(7), 10, 10, teal);
  textBox(page, font, preview ? "양식 미리보기 · 실제 물품 정보와 QR이 없는 빈 양식" : "제품 부착용 · 같은 물품의 스피드랙 코드와 동일합니다", mm(10), mm(8), mm(190), mm(5), 7.5, 7.5, muted);
  return page;
}
function drawProductLabel(page: PDFPage, font: PDFFont, label: ProductLabel | null, slot: number, logo: PDFImage) {
  const layout = inventoryProductLabelLayout;
  const x = mm(layout.leftMm + slot % layout.columns * layout.labelWidthMm);
  const top = mm(layout.topMm - Math.floor(slot / layout.columns) * layout.labelHeightMm);
  const width = mm(layout.labelWidthMm), height = mm(layout.labelHeightMm);
  page.drawRectangle({ x, y: top - height, width, height, borderWidth: 0.5, borderColor: muted });
  if (!label) return; // Unused positions are deliberately blank cuttable slots.
  const textWidth = mm(layout.textWidthMm), textHeight = mm(layout.textHeightMm);
  const codeX = x + mm(layout.codeOffsetXMm), codeTop = top - mm(layout.codeTopOffsetMm), codeSize = mm(layout.qrSizeMm);
  const contentHeight = label.cells.reduce((sum, cell, index) => sum + cellHeight(font, cell, textWidth) + (index < label.cells.length - 1 ? productCellGap(index) : 0), 0);
  if (contentHeight > textHeight) throw new Error(`${label.serial}번 제품 부착용 라벨의 글을 QR과 겹치지 않는 영역에 모두 담을 수 없습니다. 스피드랙 표만 출력하거나 물품명·규격·보관 위치를 확인하세요.`);
  let cursor = top - mm(layout.textTopOffsetMm);
  for (const [index, cell] of label.cells.entries()) {
    const required = cellHeight(font, cell, textWidth);
    textBox(page, font, cell.text, x + mm(layout.textOffsetXMm), cursor, textWidth, required + 0.1, cell.size, cell.size, cell.color ?? ink);
    cursor -= required + productCellGap(index);
  }
  if (label.qr) page.drawPage(label.qr, { x: codeX, y: codeTop - codeSize, width: codeSize, height: codeSize });
  else {
    page.drawRectangle({ x: codeX, y: codeTop - codeSize, width: codeSize, height: codeSize, borderWidth: 0.5, borderColor: muted });
    textBox(page, font, "QR 배치 영역", codeX + mm(1), codeTop - codeSize / 2 + mm(2), codeSize - mm(2), mm(7), 7, 7, muted);
  }
  if (label.productCode) textBox(page, font, `고유번호\n${label.productCode}`, x + mm(layout.rightZoneOffsetXMm),
    codeTop - codeSize - mm(2), mm(layout.rightZoneWidthMm), mm(22), 8, 6.5, muted);
  const serial = `연번\n${label.serial}`, serialWidth = mm(layout.serialWidthMm), serialSize = layout.serialFontSizePt;
  const serialHeight = cellHeight(font, { text: serial, size: serialSize }, serialWidth);
  textBox(page, font, serial, x + mm(layout.serialOffsetXMm), codeTop - (codeSize - serialHeight) / 2, serialWidth, codeSize, serialSize, serialSize, muted);
  const logoHeight = mm(layout.footerHeightMm), logoWidth = logoHeight * logo.width / logo.height;
  page.drawImage(logo, { x: x + (width - logoWidth) / 2, y: top - height + mm(layout.footerBottomMm), width: logoWidth, height: logoHeight });
}
function productLabelPages(pdf: PDFDocument, font: PDFFont, items: readonly PrintedItem[], logo: PDFImage) {
  let page: PDFPage | null = null;
  const capacity = productLabelsPerPage;
  for (let index = 0; index < items.length; index++) {
    if (index % capacity === 0) page = newProductLabelPage(pdf, font, false);
    const { item, qr } = items[index];
    drawProductLabel(page!, font, { serial: String(item.serial ?? "미확인"), productCode: item.productCode ?? "미확인", cells: productCells(item), qr }, index % capacity, logo);
  }
  if (items.length % capacity && page) for (let slot = items.length % capacity; slot < capacity; slot++) drawProductLabel(page, font, null, slot, logo);
}

async function compactLabelsPDF(inputs: readonly InventoryLabelInput[], options: InventoryLabelPdfOptions) {
  const rack = options.layout !== "product", product = options.layout !== "rack";
  const items = inventoryRackItems(inputs.map(item => validateItem({ ...item, label: undefined })));
  const copies = items.map(item => options.productCopies?.get(item.itemId) ?? 1);
  if (product && productLabelTotal(copies) === null) {
    throw new Error(`제품 부착용 매수는 품목마다 1매 이상, 합계 ${maxInventoryPrintItems}매 이내로 입력하세요.`);
  }
  const { pdf, font } = await createPdf(options);
  pdf.setTitle(rack ? "스피드랙 물품요약표" : "제품 부착용 물품 라벨");
  const logo = await institutionPrintLogo(pdf, options);
  if (options.blankTemplate) {
    if (rack) {
      const capacity = inventoryQrTablePageCapacity();
      const page = newQrTablePage(pdf, font, { preview: true, pageNumber: 1, pageCount: 1, itemCount: 0, pageItems: 0 }, logo);
      let top = mm(inventoryQrTableLayout.tableTopMm - inventoryQrTableLayout.headerHeightMm);
      for (let index = 0; index < capacity; index++) {
        const row: QrTableRow = {
          serial: String(index + 1), category: "[구분]", details: [{ text: "[물품명]", size: 9 }, { text: "[규격] · [보관 위치]", size: 8, color: muted }],
          quantity: "[수량·단위]", acquiredOn: "[취득일]", qr: null,
        };
        const height = qrTableRowHeight(font, row);
        drawQrTableRow(page, font, row, top, height); top -= height;
      }
    }
    if (product) {
      const page = newProductLabelPage(pdf, font, true);
      const capacity = productLabelsPerPage;
      for (let slot = 0; slot < capacity; slot++) drawProductLabel(page, font, { serial: "—", cells: productCells(null), qr: null }, slot, logo);
    }
  } else {
    const printed: PrintedItem[] = [];
    for (const item of items) {
      live(options);
      const qr = await qrPage(pdf, encodeInventoryItemQR(item.projectId, item.itemId));
      printed.push({ item, qr });
    }
    live(options);
    if (rack) qrTablePages(pdf, font, printed, logo);
    if (product) {
      // Copies reuse the same physical item QR. Rack rows and stock quantities stay independent.
      const slots = printed.flatMap((entry, index) => Array<PrintedItem>(copies[index]).fill(entry));
      productLabelPages(pdf, font, slots, logo);
    }
  }
  live(options);
  const bytes = await pdf.save(); live(options); return bytes;
}

/** Rack sheets hold ten distinct entries. Detailed product sheets retain two copies of the selected code. */
export async function generateInventoryLabelsPDF(inputs: readonly InventoryLabelInput[], options: InventoryLabelPdfOptions = {}): Promise<Uint8Array> {
  live(options);
  if (options.blankTemplate) {
    if (!Array.isArray(inputs) || inputs.length || options.layout === "detail") throw new Error("빈 양식은 물품을 선택하지 않고 스피드랙 또는 제품 부착용으로 출력하세요.");
    return compactLabelsPDF([], { ...options, layout: options.layout ?? "rack" });
  }
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > maxInventoryPrintItems) throw new Error(`물품 라벨은 한 번에 1~${maxInventoryPrintItems}개까지 만들 수 있습니다.`);
  if (options.layout && options.layout !== "detail") return compactLabelsPDF(inputs, options);
  const items = inputs.map(validateItem), { pdf, font } = await createPdf(options);
  for (const item of items) {
    live(options);
    const page = pdf.addPage([pageWidth, pageHeight]);
    const label = item.label ?? { kind: "qr", value: encodeInventoryItemQR(item.projectId, item.itemId) };
    if (label.kind === "barcode") {
      const barcode = await barcodePage(pdf, label.value); live(options);
      barcodeItemBlock(page, font, item, mm(287), "보관함·스피드랙용", barcode);
      barcodeItemBlock(page, font, item, mm(138), "제품 부착용", barcode);
    } else {
      const qr = await qrPage(pdf, label.value); live(options);
      itemBlock(page, font, item, mm(287), "보관함·스피드랙용", qr);
      itemBlock(page, font, item, mm(138), "제품 부착용", qr);
    }
    page.drawLine({ start: { x: mm(10), y: mm(148.5) }, end: { x: mm(200), y: mm(148.5) }, thickness: 0.7, color: muted, dashArray: [5, 4] });
    textBox(page, font, "절취선 · 한 장은 보관함에, 한 장은 제품에 부착하세요", mm(40), mm(154.5), mm(150), mm(5), 8, 7.5, muted);
  }
  const bytes = await pdf.save(); live(options); return bytes;
}
export function generateInventoryLabelPDF(input: InventoryLabelInput, options: InventoryLabelPdfOptions = {}) { return generateInventoryLabelsPDF([input], options); }

/** The printed name is a label only; the QR payload contains an opaque token. */
export async function generateRecipientQrPDF(input: RecipientQrInput, options: InventoryPdfOptions = {}): Promise<Uint8Array> {
  const recipient = validateRecipient(input), { pdf, font } = await createPdf(options);
  pdf.setTitle("물품 배부 수령인 QR");
  const page = pdf.addPage([pageWidth, pageHeight]);
  page.drawRectangle({ x: mm(30), y: mm(90), width: mm(150), height: mm(180), borderWidth: 0.7, borderColor: muted });
  textBox(page, font, "물품 배부 수령인 QR", mm(42), mm(256), mm(126), mm(14), 21, 16, teal);
  textBox(page, font, recipient.name, mm(42), mm(233), mm(126), mm(30), 21, 10);
  textBox(page, font, `기관 번호  ${recipient.institutionNumber || "미기재"}`, mm(42), mm(199), mm(126), mm(12), 11, 8.5);
  const qr = await qrPage(pdf, encodeInventoryRecipientQR(recipient.projectId, recipient.token)); live(options);
  page.drawPage(qr, { x: mm(67), y: mm(110), width: mm(76), height: mm(76) });
  textBox(page, font, "배부 업무 전용 · 담당자가 물품 확인 후 스캔합니다", mm(42), mm(104), mm(126), mm(9), 9, 8, muted);
  const bytes = await pdf.save(); live(options); return bytes;
}

function offerLabelPrint(url: string, signal?: AbortSignal) {
  // The downloaded PDF stays available on phones without an embedded PDF viewer.
  if (navigator.pdfViewerEnabled === false) return;
  const frame = document.createElement("iframe");
  frame.title = "입고 라벨 인쇄";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;bottom:0;right:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  const cleanup = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cleanup);
    frame.remove();
  };
  const timer = setTimeout(cleanup, 60_000);
  signal?.addEventListener("abort", cleanup, { once: true });
  frame.addEventListener("load", () => {
    if (!frame.isConnected || signal?.aborted) return;
    try {
      frame.contentWindow?.print();
    } catch {
      // Some browsers isolate the built-in PDF viewer and disallow scripted printing.
      cleanup();
    }
  }, { once: true });
  frame.src = url;
  document.body.append(frame);
}

function download(bytes: Uint8Array, name: string, options: InventoryLabelPdfOptions) {
  live(options);
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = name; anchor.hidden = true;
  try {
    live(options);
    document.body.append(anchor);
    anchor.click();
    if (options.openPrintDialog) offerLabelPrint(url, options.signal);
  }
  finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}
export async function downloadInventoryLabelsPDF(inputs: readonly InventoryLabelInput[], options: InventoryLabelPdfOptions = {}): Promise<void> {
  const bytes = await generateInventoryLabelsPDF(inputs, options);
  if (options.blankTemplate || options.layout && options.layout !== "detail") {
    const title = options.layout === "product" ? "제품 부착용 QR 라벨" : options.layout === "rack-product" ? "스피드랙 물품요약표 및 제품 라벨" : "스피드랙 물품요약표";
    const suffix = options.blankTemplate ? "빈 양식" : `${inventoryRackItems(inputs).length}종`;
    download(bytes, `${title} ${suffix}.pdf`, options);
    return;
  }
  const kinds = new Set(inputs.map(item => item.label?.kind ?? "qr"));
  const caption = kinds.size > 1 ? "QR·바코드" : kinds.has("barcode") ? "바코드" : "QR";
  download(bytes, inputs.length === 1 ? `물품 ${caption} 라벨.pdf` : `물품 ${caption} 라벨 ${inputs.length}장.pdf`, options);
}
export function downloadInventoryLabelPDF(input: InventoryLabelInput, options: InventoryLabelPdfOptions = {}) { return downloadInventoryLabelsPDF([input], options); }
export async function downloadRecipientQrPDF(input: RecipientQrInput, options: InventoryPdfOptions = {}): Promise<void> {
  const bytes = await generateRecipientQrPDF(input, options); download(bytes, "물품 배부 수령인 QR.pdf", options);
}

type LibraryLabel = {
  serial: number;
  bookNumber?: string;
  title: string;
  author?: string;
  publisher?: string;
  classificationCode?: number | null;
  kdcClassification?: string | null;
  payload: string;
};

type LibraryLabelPdfOptions = InventoryPdfOptions & { classificationColors?: LibraryLabelColorOverrides };

export async function generateLibraryLabelSheets(labels: readonly LibraryLabel[], options: LibraryLabelPdfOptions = {}) {
  return libraryPdf(labels, options, false);
}

const sampleLabels = [
  [504, "비가 그친 뒤의 우체국", "서다은", "온기문고", 301, "813"],
  [24, "바람이 지나간 자리", "이서윤", "들길출판", 100, null],
  [172, "우리 골목의 여름", "정하늘", "느린숲", 111, null],
  [501, "하루를 정리하는 연습", "한지우", "작은걸음", 200, null],
  [502, "그림으로 읽는 우리 몸과 생활 속 건강 이야기와 스스로 실천하는 습관", "박온유", "모아책방", 221, "510"],
  [503, "느티나무 아래 약속", "김나루", "다정한책", 300, null],
  [42, "컴퓨터 첫걸음", "고하랑", "들길출판", 120, "004"],
  [505, "연필로 시작하는 하루", "진소라", "온기문고", 210, "기타1"],
  [506, "비 오는 날의 식탁", "최나무", "다정한책", 310, null],
  [507, "일요일의 편지", "송아름", "느린숲", 320, "기타2"],
  [508, "별빛을 따라서", "임다희", "따뜻한책", 101, "443"],
  [509, "우리의 음악 시간", "송채린", "느린숲", 110, "670"],
] as const;

export function generateLibraryLabelPreview(options: LibraryLabelPdfOptions = {}) {
  return libraryPdf(sampleLabels.map(([serial,title,author,publisher,classificationCode,kdcClassification]) => ({
    serial, title, author, publisher, classificationCode, kdcClassification,
    payload: `hwasun:library:preview:v1:sample:00000000-0000-0000-0000-000000000000:00000000-0000-0000-0000-${String(serial).padStart(12, "0")}`,
  })), options, true);
}

function libraryTextLines(raw: string, font: PDFFont, size: number, width: number) {
  const measure = (value: string) => font.widthOfTextAtSize(value, size);
  const lines: string[] = [];
  let line = "";
  for (const word of raw.trim().split(/\s+/u)) {
    const candidate = line ? line + " " + word : word;
    if (line && measure(candidate) > width) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
    if (measure(line) > width) {
      const parts = wrap(line, font, size, width);
      line = parts.pop() ?? "";
      lines.push(...parts);
    }
  }
  lines.push(line);
  return lines;
}

function libraryGlyphs(text: string) {
  return text.match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
}

function titleGlyphCount(text: string) {
  return libraryGlyphs(text).filter(glyph => glyph !== " ").length;
}

// Preserve the fixed print size. Long values are marked with an ellipsis.
function fitLibraryLines(lines: string[], font: PDFFont, size: number, width: number, maxLines: number,
  maxGlyphs = Infinity) {
  const output = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    const last = libraryGlyphs(output[maxLines - 1].trimEnd());
    while (last.length) {
      const text = last.join("").trimEnd() + "…";
      if (titleGlyphCount(text) <= maxGlyphs && font.widthOfTextAtSize(text, size) <= width) break;
      last.pop();
    }
    output[maxLines - 1] = last.join("").trimEnd() + "…";
  }
  return output;
}

function libraryText(page: PDFPage, font: PDFFont, raw: string, x: number, y: number, width: number,
  size: number, maxLines = 1, color = ink) {
  const lines = fitLibraryLines(libraryTextLines(raw, font, size, width), font, size, width, maxLines);
  textBox(page, font, lines.join("\n"), x, y, width, size * maxLines * 1.1, size, size, color, 1.1);
}

const bookLabel = {
  stripWidth: 10, recommendationHeight: 12.2,
  qrLeft: 12.5, qrTop: 8, qrSize: 30,
  detailsLeft: 44.5, detailsRight: 1.5,
  titleFrameLeft: -0.8, titleFrameRight: 0.5, titleFrameTop: 1.4, titleFrameHeight: 21, titleRadius: 1.8,
  titlePadLeft: 2.2, titlePadRight: 1.8, titlePadY: 0.85, titleMaxGlyphs: 8,
  detailsTop: 24.3, detailsPitch: 5.1,
} as const;

function drawLibraryGlyphStack(page: PDFPage, font: PDFFont, text: string, centerX: number, top: number,
  height: number, color: ReturnType<typeof rgb>) {
  const glyphs = Array.from(text);
  const size = Math.min(15, (height - mm(0.9)) / (glyphs.length * 1.06));
  const pitch = size * 1.06;
  const ascent = font.heightAtSize(size, { descender: false });
  const descent = font.heightAtSize(size) - ascent;
  const firstCenter = top - (height - pitch * glyphs.length) / 2 - pitch / 2;
  for (const [index, glyph] of glyphs.entries()) {
    if (glyph === " ") continue;
    const centerY = firstCenter - index * pitch;
    if (glyph === "★") {
      // The embedded print font has no star glyph.
      const side = size * 0.88;
      page.drawSvgPath("M 5 0 L 6.5 3.2 L 10 3.7 L 7.5 6.2 L 8.1 9.6 L 5 8 L 1.9 9.6 L 2.5 6.2 L 0 3.7 L 3.5 3.2 Z", {
        x: centerX - side / 2, y: centerY + side * 0.48, scale: side / 10, color,
      });
    } else {
      const x = centerX - font.widthOfTextAtSize(glyph, size) / 2;
      page.drawText(glyph, { x, y: centerY - (ascent - descent) / 2, font, size, color });
    }
  }
}

function libraryLabelRgb([red, green, blue]: LibraryLabelRgb) {
  return rgb(red / 255, green / 255, blue / 255);
}

function drawLibraryClassification(page: PDFPage, font: PDFFont, label: LibraryLabel, x: number, top: number,
  colorOverrides: LibraryLabelColorOverrides | undefined) {
  const recommended = libraryClassification(label.classificationCode)?.steady;
  const kdc = label.kdcClassification;
  const mainClass = libraryKdcMainClass(kdc);
  const caption = mainClass ? mainClass + " " + kdc
    : kdc === "기타1" ? "기타" : kdc === "기타2" ? "기타2" : "미분류";
  const width = mm(bookLabel.stripWidth);
  const recommendationHeight = recommended ? mm(bookLabel.recommendationHeight) : 0;
  const bottom = top - mm(librarySheet.cellHeight);
  const bodyTop = top - recommendationHeight;
  const palette = libraryLabelPalette(kdc, colorOverrides);
  page.drawRectangle({ x, y: bottom, width, height: bodyTop - bottom, color: libraryLabelRgb(palette.fill) });
  drawLibraryGlyphStack(page, font, caption, x + width / 2, bodyTop, bodyTop - bottom, libraryLabelRgb(palette.ink));

  if (recommended) {
    page.drawRectangle({ x, y: bodyTop, width, height: recommendationHeight, color: rgb(1, 0.78, 0.5) });
    drawLibraryGlyphStack(page, font, "★추천", x + width / 2, top, recommendationHeight, rgb(0.27, 0.14, 0.03));
  }
}

function libraryTitleLines(value: string, font: PDFFont, size: number, width: number) {
  const fits = (text: string) => titleGlyphCount(text) <= bookLabel.titleMaxGlyphs
    && font.widthOfTextAtSize(text, size) <= width;
  const lines: string[] = [];
  let line = "";
  for (const word of value.normalize("NFC").trim().split(/\s+/u)) {
    const candidate = line ? line + " " + word : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    if (fits(word)) {
      line = word;
      continue;
    }
    line = "";
    for (const glyph of libraryGlyphs(word)) {
      if (line && !fits(line + glyph)) {
        lines.push(line);
        line = "";
      }
      line += glyph;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawJustifiedLibraryTitleLine(page: PDFPage, font: PDFFont, line: string, x: number, top: number,
  width: number, size: number, color: ReturnType<typeof rgb>) {
  const words = line.split(" ");
  const surplus = width - renderedTextWidth(line, font, size);
  const useWordGaps = words.length > 1 && surplus <= (words.length - 1) * size * 0.55;
  // Split graphemes when a Korean line has no spaces or stretching words would leave large holes.
  const parts = useWordGaps ? words : libraryGlyphs(line);
  const widths = parts.map(part => renderedTextWidth(part, font, size));
  const available = width - widths.reduce((sum, value) => sum + value, 0);
  const spaces = words.length - 1;
  const wordExtra = useWordGaps ? available / spaces : Math.min(size * 0.65, available / Math.max(1, spaces));
  const letterGaps = Math.max(0, parts.length - 1 - 2 * spaces);
  const remaining = useWordGaps ? 0 : available - wordExtra * spaces;
  const letterExtra = remaining / Math.max(1, letterGaps);
  if (parts.length < 2 || available < 0 || letterExtra > size * 0.4 || (remaining > 0.01 && letterGaps <= 0)) {
    textBox(page, font, line, x, top, width, size * 1.1, size, size, color, 1.1);
    return;
  }
  let cursor = x;
  for (const [index, part] of parts.entries()) {
    let runX = cursor;
    for (const run of pdfTextRuns(part)) {
      page.drawText(run, { x: runX, y: top - size, size, font, color });
      runX += font.widthOfTextAtSize(run, size);
    }
    const gap = useWordGaps || part === " " ? wordExtra : parts[index + 1] === " " ? 0 : letterExtra;
    cursor += widths[index] + gap;
  }
}

function libraryTitleInkBounds(face: ReturnType<typeof fontkit.create>, lines: string[], size: number, pitch: number) {
  const scale = size / face.unitsPerEm;
  let top = -Infinity, bottom = Infinity;
  for (const [index, line] of lines.entries()) {
    const baseline = -index * pitch;
    for (const run of pdfTextRuns(line)) {
      const { glyphs } = face.layout(run, { liga: false, clig: false });
      for (const { bbox } of glyphs) {
        if (!Number.isFinite(bbox.minY) || !Number.isFinite(bbox.maxY) || bbox.maxY <= bbox.minY) continue;
        top = Math.max(top, baseline + bbox.maxY * scale);
        bottom = Math.min(bottom, baseline + bbox.minY * scale);
      }
    }
  }
  if (!Number.isFinite(top)) {
    return { top: face.ascent * scale, bottom: face.descent * scale - (lines.length - 1) * pitch };
  }
  return { top, bottom };
}

function drawLibraryTitleFrame(page: PDFPage, x: number, top: number, width: number, height: number) {
  const corner = Math.min(mm(bookLabel.titleRadius), width / 2, height / 2);
  const outline = [
    "M " + corner + " 0", "L " + (width - corner) + " 0",
    "Q " + width + " 0 " + width + " " + corner,
    "L " + width + " " + (height - corner),
    "Q " + width + " " + height + " " + (width - corner) + " " + height,
    "L " + corner + " " + height, "Q 0 " + height + " 0 " + (height - corner),
    "L 0 " + corner, "Q 0 0 " + corner + " 0", "Z",
  ].join(" ");
  page.drawSvgPath(outline, { x, y: top, borderWidth: 0.6, borderColor: rgb(0.54, 0.63, 0.59) });
}

function drawLibraryTitle(page: PDFPage, font: PDFFont, face: ReturnType<typeof fontkit.create>,
  value: string, x: number, top: number, width: number) {
  const frameX = x + mm(bookLabel.titleFrameLeft);
  const frameWidth = width + mm(bookLabel.titleFrameRight - bookLabel.titleFrameLeft);
  const textX = frameX + mm(bookLabel.titlePadLeft);
  const textWidth = frameWidth - mm(bookLabel.titlePadLeft + bookLabel.titlePadRight);
  const color = rgb(0.07, 0.19, 0.15);
  const padding = mm(bookLabel.titlePadY), availableHeight = mm(bookLabel.titleFrameHeight);
  for (const [size, maxRows] of [[14.5, 1], [13.5, 2], [13, 4]] as const) {
    const lines = libraryTitleLines(value, font, size, textWidth);
    if (lines.length > maxRows && maxRows < 4) continue;

    const output = fitLibraryLines(lines, font, size, textWidth, maxRows, bookLabel.titleMaxGlyphs);
    const pitch = size * 1.1;
    const bounds = libraryTitleInkBounds(face, output, size, pitch);
    const inkHeight = bounds.top - bounds.bottom;
    const scale = Math.min(1, (availableHeight - 2 * padding) / inkHeight);
    const frameHeight = inkHeight * scale + 2 * padding;
    const frameTop = top - mm(bookLabel.titleFrameTop) - (availableHeight - frameHeight) / 2;
    drawLibraryTitleFrame(page, frameX, frameTop, frameWidth, frameHeight);

    const printSize = size * scale;
    const textTop = frameTop - padding - bounds.top * scale + printSize;
    for (const [index, line] of output.entries()) {
      const rowTop = textTop - index * pitch * scale;
      if (index < output.length - 1) {
        drawJustifiedLibraryTitleLine(page, font, line, textX, rowTop, textWidth, printSize, color);
      } else {
        textBox(page, font, line, textX, rowTop, textWidth, pitch * scale, printSize, printSize, color, 1.1);
      }
    }
    return;
  }
}

function drawBookFields(page: PDFPage, font: PDFFont, face: ReturnType<typeof fontkit.create>,
  logo: PDFImage, label: LibraryLabel, x: number, top: number) {
  const { cellWidth } = librarySheet;
  const { detailsLeft, detailsRight, qrLeft, qrTop, qrSize } = bookLabel;
  const bodyX = x + mm(detailsLeft);
  const bodyWidth = mm(cellWidth - detailsLeft - detailsRight);
  const qrX = x + mm(qrLeft), qrWidth = mm(qrSize);
  const logoTopOffset = 1.4, logoClearance = 1.4;
  const logoTop = top - mm(logoTopOffset);
  const availableLogoHeight = mm(qrTop - logoTopOffset - logoClearance);
  const logoWidth = Math.min(qrWidth, availableLogoHeight * logo.width / logo.height);
  const logoHeight = logoWidth * logo.height / logo.width;
  page.drawImage(logo, { x: qrX, y: logoTop - logoHeight, width: logoWidth, height: logoHeight });

  drawLibraryTitle(page, font, face, label.title, bodyX, top, bodyWidth);

  const fieldsTop = top - mm(bookLabel.detailsTop);
  const fieldPitch = mm(bookLabel.detailsPitch), valueInset = mm(10.7), labelSize = 9.8, valueSize = 11.15;
  const topic = label.kdcClassification ? libraryKdcPrintTopic(label.kdcClassification) : "분류 미지정";
  for (const [index, key, value, lines] of [
    [0, "출판사", label.publisher, 1],
    [1, "지은이", label.author, 1],
    [2, "주제", topic, 2],
  ] as const) {
    const fieldTop = fieldsTop - index * fieldPitch;
    libraryText(page, font, key, bodyX, fieldTop - (valueSize - labelSize), mm(10.3), labelSize, 1, muted);
    libraryText(page, font, value?.trim() || "미기재", bodyX + valueInset, fieldTop, bodyWidth - valueInset, valueSize, lines);
  }

  const registration = label.bookNumber ?? String(label.serial).padStart(4, "0");
  const baseSize = 11;
  const measuredWidth = Math.max(font.widthOfTextAtSize(registration, baseSize), renderedTextWidth(registration, font, baseSize));
  const numberSize = Math.min(baseSize, baseSize * (qrWidth - 0.1) / measuredWidth);
  centeredCellText(page, font, registration, qrX, top - mm(qrTop + qrSize + 0.2),
    qrWidth, numberSize * 1.22, numberSize, muted);
}

async function libraryPdf(labels: readonly LibraryLabel[], options: LibraryLabelPdfOptions, preview: boolean) {
  if (!labels.length || labels.length > maxInventoryPrintItems) throw new Error(`한 번에 1~${maxInventoryPrintItems}권을 선택하세요.`);
  if (new Set(labels.map(label => label.payload)).size !== labels.length) throw new Error("같은 책이 두 번 선택되었습니다.");
  const { pdf, font, fontBytes } = await createPdf(options);
  const face = fontkit.create(fontBytes);
  const logo = await institutionPrintLogo(pdf, options);
  const { scanTestedLibraryQR } = await import("./library-print-qr");
  pdf.setTitle(preview ? "도서 QR 라벨 양식 미리보기" : "도서 QR 라벨");
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  const { width, height, left, top, columns, rows, cellWidth, cellHeight } = librarySheet;
  const capacity = columns * rows;
  for (let index = 0; index < labels.length; index += capacity) {
    const page = pdf.addPage([mm(width), mm(height)]);
    if (preview) textBox(page, font, "도서 QR 라벨 양식 미리보기", mm(left), mm(height - 4), mm(160), mm(7), 10, 10, teal);
    for (const [slot, label] of labels.slice(index,index+capacity).entries()) {
      live(options);
      if (!Number.isSafeInteger(label.serial) || label.serial < 1 || !label.title.trim()) throw new Error("도서 번호와 제목을 확인하세요.");
      if (label.bookNumber !== undefined && parseLibraryBookNumber(label.bookNumber) !== label.bookNumber)
        throw new Error("도서 번호를 확인하세요.");
      if (label.classificationCode != null && !validLibraryClassification(label.classificationCode)) throw new Error("도서 분류번호를 확인하세요.");
      if (label.kdcClassification != null && !isLibraryKdcClassification(label.kdcClassification))
        throw new Error("한국십진분류번호를 확인하세요.");
      const x = mm(left + (slot % columns) * cellWidth);
      const cellTop = mm(height - top - Math.floor(slot / columns) * cellHeight);
      drawLibraryClassification(page, font, label, x, cellTop, options.classificationColors);
      drawBookFields(page, font, face, logo, label, x, cellTop);
      const qr = await qrPage(pdf, label.payload, scanTestedLibraryQR(label.payload));
      const { qrLeft, qrTop, qrSize } = bookLabel;
      page.drawPage(qr, { x: x + mm(qrLeft), y: cellTop - mm(qrTop + qrSize), width: mm(qrSize), height: mm(qrSize) });
    }
    // Draw each shared cut edge once, including unfilled slots in the final sheet.
    for (let col = 0; col <= columns; col++) {
      const x = mm(left + col * cellWidth);
      page.drawLine({ start: { x, y: mm(height - top) }, end: { x, y: mm(height - top - rows * cellHeight) }, color: muted, thickness: 0.9 });
    }
    // Detach the left strip with a straight cut and keep the QR with the book information.
    for (let col = 0; col < columns; col++) {
      const x = mm(left + col * cellWidth + bookLabel.stripWidth);
      page.drawLine({ start: { x, y: mm(height - top) }, end: { x, y: mm(height - top - rows * cellHeight) },
        color: muted, thickness: 0.55, dashArray: [2.5, 2] });
    }
    for (let row = 0; row <= rows; row++) {
      const y = mm(height - top - row * cellHeight);
      page.drawLine({ start: { x: mm(left), y }, end: { x: mm(left + columns * cellWidth), y }, color: muted, thickness: 0.9 });
    }
  }
  const bytes = await pdf.save(); live(options); return bytes;
}

export async function downloadLibraryLabelSheets(labels: readonly LibraryLabel[], options: LibraryLabelPdfOptions = {}) {
  const bytes = await generateLibraryLabelSheets(labels, options);
  download(bytes, `도서 QR 라벨 ${labels.length}권.pdf`, options);
}
