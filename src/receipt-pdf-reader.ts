import { isPosFooter, isReceiptIdentityLine } from "./receipt-pos-sections";
import type { InventoryReceiptPreview, InventoryReceiptUnconfirmedField } from "./inventory-receipt";

export const pdfReviewLimits = { bytes: 20 * 1024 * 1024, pages: 5, rows: 100, timeoutMs: 60_000 } as const;

/** No endpoint, credential, account metadata or local filename in the request. */
export type PdfReviewRequest = { requestId: string; documentId: string; digest: string; pdf: Blob };
export type PdfReviewReader = {
  service: string;
  mode: "institution" | "synthetic";
  read: (input: PdfReviewRequest, signal: AbortSignal) => Promise<unknown>;
};
export class PdfReviewError extends Error {
  constructor(readonly code: "file" | "access" | "timeout" | "result" | "empty" | "unavailable") {
    super({
      file: "5쪽·20MB 이내의 정상 PDF를 선택하세요. 암호가 걸린 파일은 읽을 수 없습니다.",
      access: "판독 권한 또는 기관 연결을 확인하세요. 기존 초안은 유지했습니다.",
      timeout: "판독 시간이 초과됐습니다. 기존 초안을 유지했습니다. 다시 시도할 수 있습니다.",
      result: "결과의 원본 위치나 품목을 확인할 수 없습니다. 기존 초안을 유지했습니다.",
      empty: "품목 내역이 없습니다. 결제 전표 대신 거래명세서나 주문 상세를 확인하세요.",
      unavailable: "판독을 마치지 못했습니다. 기존 초안을 유지했습니다. 다시 시도할 수 있습니다.",
    }[code]);
  }
}
export function pdfFileEligible(file: File) {
  return /\.pdf$/iu.test(file.name) && (!file.type || /^(application\/pdf|application\/octet-stream)$/i.test(file.type))
    && file.size > 0 && file.size <= pdfReviewLimits.bytes;
}
export async function pdfDigest(pdf: Blob) {
  if (pdf.type !== "application/pdf" || pdf.size > pdfReviewLimits.bytes || pdf.size < 12 ||
      !/^%PDF-\d\.\d/u.test(await pdf.slice(0, 9).text()) || !/%%EOF\s*$/u.test(await pdf.slice(-1024).text())) {
    throw new PdfReviewError("file");
  }
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await pdf.arrayBuffer())),
    byte => byte.toString(16).padStart(2, "0")).join("");
}

const heldFields = ["quantity", "unit", "unitPrice", "lineAmount"] as const;
type Held = typeof heldFields[number];
export type PdfRow = {
  page: number; row: number; ordinal: string | null; quote: string; name: string; spec: string | null;
  quantity: number | null; unit: string | null; unitPrice: number | null; lineAmount: number | null; uncertain: Held[];
};
export type PdfReading = {
  kind: "items" | "payment_only" | "unreadable";
  date: string | null; vendor: string | null; unread: number; rows: PdfRow[];
};

const invalid = (): never => { throw new PdfReviewError("result"); };
function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) invalid();
}
function integer(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
function label(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= limit &&
    !/[\p{Cc}\p{Cf}<>]|^\s*[=+@-]|(?:\w+:\/\/|javascript:|data:|www\.|\S+@\S+)|(?:\d[ -]?){13,}|(?:01[016789]|0[2-6]\d?)[- ]\d{3,4}[- ]\d{4}/iu.test(value);
}
const compact = (text: string) => text.normalize("NFKC").replace(/\s|,(?=\d{3})/gu, "").toLowerCase();
const nonItem = /^(?:물품명|품목명|상품명|배송비|운임|합계|총계|소계|할인|부가세|공급가액|총결제|결제금액|총액|과세금액|면세금액|지불금액|수령액|체크카드|카드(?:승인|결제|번호|매출)|승인번호|전화번호|입금액|현금영수증|신용카드|매출전표|주문번호|미확인|확인필요|판독불가)/u;
const keys = ["page", "row", "ordinal", "quote", "name", "spec", ...heldFields, "uncertain"];
/** A pack size, SKU or printed serial is not a quantity, even if its digits match. */
function transactionFields(row: PdfRow) {
  let text = row.quote.normalize("NFKC").toLowerCase().replace(/(?<=\d),(?=\d{3}(?:\D|$))/gu, "");
  if (row.ordinal && text.trimStart().startsWith(row.ordinal + " ")) text = text.trimStart().slice(row.ordinal.length);
  for (const label of [row.name, row.spec]) {
    if (!label) continue;
    const target = compact(label);
    // Ignore spacing differences without losing boundaries between numeric cells.
    const positions: number[] = [];
    let joined = "";
    for (let i = 0; i < text.length; i++) if (!/\s/u.test(text[i])) {
      positions.push(i);
      joined += text[i];
    }
    const start = joined.indexOf(target);
    if (start < 0) continue; // A specification may already be included in the name.
    text = text.slice(0, positions[start]) + " " + text.slice(positions[start + target.length - 1] + 1);
  }
  return text.replace(/\d+\s*(?:매|개|장|권|입)\s*\/\s*(?:box|pack|팩|갑|묶음|박스|세트)/gu, " ");
}

/** Validate at both trust boundaries. Schema-valid answers can still contain contradictions. */
export function parsePdfReading(value: unknown, pages: number): PdfReading {
  exact(value, ["kind", "date", "vendor", "unread", "rows"]);
  if (!integer(pages, 1, pdfReviewLimits.pages) ||
      !["items", "payment_only", "unreadable"].some(k => k === value.kind) ||
      !integer(value.unread, 0, pdfReviewLimits.rows) ||
      !Array.isArray(value.rows) || value.rows.length > pdfReviewLimits.rows ||
      (value.kind === "items") !== (value.rows.length > 0) ||
      !(value.vendor === null || label(value.vendor, 100)) ||
      !(value.date === null || (label(value.date, 10) && /^(?:19|20|21|22)\d\d-\d\d-\d\d$/.test(value.date) &&
        Number.isFinite(Date.parse(value.date)) && new Date(value.date).toISOString().slice(0, 10) === value.date))) return invalid();

  let page = 0, row = 0;
  const rows = value.rows.map((entry: unknown): PdfRow => {
    exact(entry, keys);
    const r = entry as PdfRow;
    if (!integer(r.page, 1, pages) || !integer(r.row, 1, 10000) || r.page < page || (r.page === page && r.row <= row) ||
        !(r.ordinal === null || typeof r.ordinal === "string" && /^\d{1,8}$/u.test(r.ordinal)) ||
        !label(r.name, 200) || !/\p{L}/u.test(r.name) || nonItem.test(compact(r.name)) || isPosFooter(r.name) ||
        (isReceiptIdentityLine(r.name) && !/^(?:영수증\s*용지|테이블)(?:\s|$)/u.test(r.name)) ||
        !label(r.quote, 450) ||
        !(r.spec === null || label(r.spec, 200)) || !(r.unit === null || label(r.unit, 30)) ||
        !(r.quantity === null || integer(r.quantity, 1, 1_000_000)) ||
        !(r.unitPrice === null || integer(r.unitPrice, 0, 10_000_000_000)) ||
        !(r.lineAmount === null || integer(r.lineAmount, 0, Number.MAX_SAFE_INTEGER)) ||
        !Array.isArray(r.uncertain) || r.uncertain.length > heldFields.length ||
        r.uncertain.some(k => !heldFields.includes(k))) return invalid();
    page = r.page; row = r.row;
    const source = compact(r.quote);
    if (!source.includes(compact(r.name)) || r.spec && !source.includes(compact(r.spec))) return invalid();
    const hold = new Set(r.uncertain);
    const fields = transactionFields(r);
    const numbers = fields.match(/(?<![-+\d,.])\d+(?:\.\d+)?(?![\d,.])/gu) ?? [];
    const numeric = ["quantity", "unitPrice", "lineAmount"] as const;
    for (const k of numeric) {
      if (r[k] === null) continue;
      const matching = numbers.filter(n => n === String(r[k])).length;
      if (matching < numeric.filter(other => r[other] === r[k]).length) hold.add(k);
    }
    if (r.unit && (!/\p{L}/u.test(r.unit) || !fields.match(/[\p{L}]+/gu)?.includes(compact(r.unit)))) hold.add("unit");
    if (r.quantity != null && r.unitPrice != null && r.lineAmount != null && r.quantity * r.unitPrice !== r.lineAmount) {
      hold.add("quantity"); hold.add("unitPrice"); hold.add("lineAmount");
    }
    const safe = { ...r, uncertain: [...hold] };
    for (const field of hold) safe[field] = null;
    return safe;
  });
  return { kind: value.kind, date: value.date, vendor: value.vendor, unread: value.unread, rows } as PdfReading;
}

export function verifiedPdfPreview(reply: unknown, request: PdfReviewRequest) {
  exact(reply, ["requestId", "documentId", "digest", "pages", "reading"]);
  if (reply.requestId !== request.requestId || reply.documentId !== request.documentId ||
      reply.digest !== request.digest || typeof reply.pages !== "number") return invalid();
  const data = parsePdfReading(reply.reading, reply.pages);
  if (data.kind !== "items") throw new PdfReviewError(data.kind === "payment_only" ? "empty" : "result");
  const preview: InventoryReceiptPreview = {
    date: data.date ?? "", vendor: data.vendor ?? "", reference: "", rawText: "",
    warnings: data.unread ? ["읽지 못한 원문 " + data.unread + "행을 원본과 대조하세요."] : [],
    lines: data.rows.map(r => ({
      category: "", categorySource: "missing", categoryReason: "", acquisitionDate: "",
      name: r.name, spec: r.spec ?? "", unit: r.unit ?? "", raw: r.quote,
      quantity: r.quantity, unitPrice: r.unitPrice,
      evidence: {
        source: { page: r.page, row: r.row, printedNumber: r.ordinal ?? undefined },
        lineAmount: r.lineAmount, supplyAmount: null, taxAmount: null, amountBasis: "unspecified",
        unitPriceSource: r.unitPrice == null ? "missing" : "explicit",
        unconfirmedFields: [...r.uncertain] as InventoryReceiptUnconfirmedField[], warnings: [],
      },
    })),
  };
  return { preview, unread: data.unread };
}

/** Check actual pages on-device before any hand-off. The server validates independently. */
export async function preflightPdf(file: File) {
  if (!pdfFileEligible(file)) throw new PdfReviewError("file");
  const pdf = file.slice(0, file.size, "application/pdf");
  const digest = await pdfDigest(pdf);
  try {
    const { PDFDocument } = await import("pdf-lib");
    const document = await PDFDocument.load(await pdf.arrayBuffer(), { updateMetadata: false, throwOnInvalidObject: true });
    const pages = document.getPageCount();
    if (document.isEncrypted || pages < 1 || pages > pdfReviewLimits.pages) throw new Error();
    return { digest, pdf, pages };
  } catch { throw new PdfReviewError("file"); }
}

export async function readPdfUntil(reader: PdfReviewReader, request: PdfReviewRequest,
  pages: number, cancel: AbortSignal) {
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), pdfReviewLimits.timeoutMs);
  const signal = AbortSignal.any([cancel, timer.signal]);
  let rejectOnAbort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    rejectOnAbort = () => reject(new PdfReviewError("timeout"));
    signal.addEventListener("abort", rejectOnAbort, { once: true });
  });
  try {
    signal.throwIfAborted();
    const reply = await Promise.race([reader.read(request, signal), cancelled]);
    signal.throwIfAborted();
    if ((reply as { pages?: unknown } | null)?.pages !== pages) return invalid();
    return verifiedPdfPreview(reply, request);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", rejectOnAbort!);
  }
}
