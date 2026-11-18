import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import JsBarcode from "jsbarcode";
import { encodeInventoryItemQR, encodeInventoryRecipientQR } from "./smart-inventory-model";
import inventoryFontUrl from "./assets/inventory/NotoSansKR-Regular.ttf?url";
import inventoryFontLicense from "./assets/inventory/NotoSansKR-OFL.txt?raw";

export type InventoryLabelCode = { kind: "qr" | "barcode"; value: string };
export type InventoryLabelInput = {
  projectId: string;
  itemId: string;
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
export type InventoryPdfOptions = { fontBytes?: Uint8Array; signal?: AbortSignal };

export type InventoryLabelLayout = "rack" | "detail";
type InventoryLabelPdfOptions = InventoryPdfOptions & { layout?: InventoryLabelLayout };
export const rackLabelsPerPage = 10;

const mm = (value: number) => value * 72 / 25.4;
const pageWidth = mm(210), pageHeight = mm(297);
const teal = rgb(0.08, 0.29, 0.30), ink = rgb(0.08, 0.12, 0.14), muted = rgb(0.32, 0.37, 0.39);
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
    input.quantity < (quantityType === "received" ? 1 : 0) || input.quantity > 1_000_000)
    throw new Error("물품 라벨의 수량을 확인하세요.");
  actualDate(input.acquiredOn);
  return {
    projectId: input.projectId.toLowerCase(), itemId: input.itemId.toLowerCase(),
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
  return { pdf, font };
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
    for (const run of row.match(/\p{L}[\p{L}\p{M}]*|\p{N}+|[^\p{L}\p{M}\p{N}]+/gu) ?? []) {
      page.drawText(run, { x: cursor, y: top - size - index * size * spacing, size, font, color });
      cursor += font.widthOfTextAtSize(run, size);
    }
  });
}

async function qrPage(pdf: PDFDocument, payload: string) {
  const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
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
  textBox(page, font, "확정한 물품 정보를 표시합니다 · QR로 최신 재고 확인", mm(15), top - mm(20), mm(180), mm(7), 9, 8, muted);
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
  textBox(page, font, "등록된 바코드로 최신 재고 확인 · 기관 내부 물품 라벨", mm(15), top - mm(20), mm(180), mm(5.5), 8.5, 7.5, muted);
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

/** Shelf labels use the permanent item QR even when the product also has a replaceable supplier code. */
export function inventoryRackItems(inputs: readonly InventoryLabelInput[]) {
  const items = new Map<string, InventoryLabelInput>();
  for (const input of inputs) {
    validateItemIds(input);
    const key = encodeInventoryItemQR(input.projectId.toLowerCase(), input.itemId.toLowerCase());
    if (!items.has(key)) items.set(key, input);
  }
  return [...items.values()];
}

async function rackLabelsPDF(inputs: readonly InventoryLabelInput[], options: InventoryPdfOptions) {
  const labels = inventoryRackItems(inputs).map(input => {
    return {
      qr: encodeInventoryItemQR(input.projectId.toLowerCase(), input.itemId.toLowerCase()),
      name: value(input.name, 200, "물품명", true).replace(/\s+/gu, " "),
      spec: value(input.spec, 200, "규격").replace(/\s+/gu, " "),
      location: value(input.location ?? "", 120, "보관 위치").replace(/\s+/gu, " "),
    };
  });
  const { pdf, font } = await createPdf(options);
  pdf.setTitle("스피드랙 물품 QR 라벨");
  const cellWidth = mm(97), cellHeight = mm(55.4), padding = mm(3);
  const innerWidth = cellWidth - padding * 2, qrSize = mm(31);
  for (let offset = 0; offset < labels.length; offset += rackLabelsPerPage) {
    const page = pdf.addPage([pageWidth, pageHeight]);
    for (const [slot, label] of labels.slice(offset, offset + rackLabelsPerPage).entries()) {
      live(options);
      const left = mm(8) + (slot % 2) * cellWidth;
      const top = pageHeight - mm(10) - Math.floor(slot / 2) * cellHeight;
      const bottom = top - cellHeight;
      page.drawRectangle({ x: left, y: bottom, width: cellWidth, height: cellHeight,
        borderColor: rgb(0.65, 0.72, 0.72), borderWidth: 0.5 });
      const titleTop = top - padding;
      const titleHeight = mm(17.5);
      textBox(page, font, label.name, left + padding, titleTop, innerWidth, titleHeight, 15, 7, ink, 1.12);
      const details = [label.spec && `규격  ${label.spec}`, label.location && `위치  ${label.location}`].filter(Boolean);
      if (details.length) {
        const detailsTop = titleTop - titleHeight - mm(1);
        textBox(page, font, details.join("\n"), left + padding, detailsTop, innerWidth - qrSize - mm(2),
          detailsTop - bottom - padding, 10.5, 5.5, muted, 1.12);
      }
      const qr = await qrPage(pdf, label.qr);
      live(options);
      page.drawPage(qr, { x: left + cellWidth - padding - qrSize, y: bottom + padding, width: qrSize, height: qrSize });
    }
  }
  const bytes = await pdf.save(); live(options); return bytes;
}

/** Rack sheets hold ten distinct entries. Detailed product sheets retain two copies of the selected code. */
export async function generateInventoryLabelsPDF(inputs: readonly InventoryLabelInput[], options: InventoryLabelPdfOptions = {}): Promise<Uint8Array> {
  live(options);
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 100) throw new Error("물품 라벨은 한 번에 1~100개까지 만들 수 있습니다.");
  if (options.layout === "rack") return rackLabelsPDF(inputs, options);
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

function download(bytes: Uint8Array, name: string, options: InventoryPdfOptions) {
  live(options);
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = name; anchor.hidden = true;
  try { live(options); document.body.append(anchor); anchor.click(); }
  finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}
export async function downloadInventoryLabelsPDF(inputs: readonly InventoryLabelInput[], options: InventoryLabelPdfOptions = {}): Promise<void> {
  const bytes = await generateInventoryLabelsPDF(inputs, options);
  if (options.layout === "rack") {
    download(bytes, `스피드랙 QR 라벨 ${inventoryRackItems(inputs).length}개.pdf`, options);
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
