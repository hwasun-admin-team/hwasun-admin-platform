import { extractReceiptMetadata } from "./receipt-metadata";
import type { ReceiptDraft, ReceiptOCRProgress, ReceiptOCRService } from "./operations-types";
import { deskewReceiptPhoto, normalizeReceiptPhoto } from "./receipt-image-perspective";
import { parseReceiptText, receiptTextLimit } from "./receipt-parser";
import { parseInventoryEvidenceText } from "./inventory-evidence-parser";
import {
  check, friendly, pending, receiptDeadline, receiptPage, withReceiptInput,
  renderReceiptPage, findReceiptContent, normalizeReceiptLighting, wholePage,
  type ReceiptImageRegion, type ReceiptPage,
} from "./receipt-image";
export { receiptOCRLimits, receiptImageSize, renderReceiptPreview, type ReceiptImageRegion } from "./receipt-image";

function pdfText(items: unknown[]): string {
  if (items.length > 20000) throw friendly();
  type Row = { y: number; cells: { x: number; width: number; text: string }[] };
  const rows: Row[] = [], rowMap = new Map<number, Row>();
  for (const item of items) {
    if (!item || typeof item !== "object" || !("str" in item) || !("transform" in item) || !Array.isArray(item.transform) || typeof item.str !== "string") continue;
    const x = Number(item.transform[4]), y = Number(item.transform[5]); if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const bucket = Math.round(y / 2.5);
    let row = [bucket, bucket - 1, bucket + 1].map(key => rowMap.get(key)).find(candidate => candidate && Math.abs(candidate.y - y) < 2.5);
    if (!row) { row = { y, cells: [] }; rows.push(row); rowMap.set(bucket, row); }
    row.cells.push({ x, width: "width" in item ? Number(item.width) || 0 : 0, text: item.str });
  }
  return rows.sort((a, b) => b.y - a.y).map(row => {
    const cells = row.cells.sort((a, b) => a.x - b.x);
    return cells.map((cell, index) => (index && cell.x - (cells[index - 1].x + cells[index - 1].width) > 12 ? "  " : " ") + cell.text).join("").trim();
  }).join("\n");
}

/** Version-pinned Tesseract 7 worker protocol. Owning the Worker from its first
 * instruction allows cancellation even while WASM/language initialization fails. */
class LocalReceiptWorker {
  private worker: Worker;
  private closed = false;
  private jobs = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  constructor(base: string, private signal: AbortSignal, onProgress: (status: string, progress: number) => void) {
    this.worker = new Worker(base + "worker.min.js");
    this.worker.onmessage = event => {
      const message = event.data;
      if (!message || typeof message !== "object") return;
      if (message.status === "progress") {
        if (typeof message.data?.status === "string" && typeof message.data?.progress === "number") onProgress(message.data.status, message.data.progress);
        return;
      }
      const job = this.jobs.get(message.jobId); if (!job) return;
      this.jobs.delete(message.jobId);
      if (message.status === "resolve") job.resolve(message.data);
      else job.reject(friendly());
    };
    this.worker.onerror = event => { event.preventDefault(); this.terminate(); };
  }
  private async run(action: string, payload: Record<string, unknown>) {
    check(this.signal);
    if (this.closed) throw friendly();
    const jobId = crypto.randomUUID();
    return pending(new Promise<unknown>((resolve, reject) => {
      this.jobs.set(jobId, { resolve, reject });
      this.worker.postMessage({ workerId: "hwasun-receipt", jobId, action, payload });
    }), this.signal);
  }
  async initialize(base: string) {
    await this.run("load", { options: { lstmOnly: true, corePath: base + "core", logging: false } });
    await this.run("loadLanguage", { langs: ["kor", "eng"], options: { langPath: base + "lang", gzip: true, cacheMethod: "none", lstmOnly: true } });
    await this.run("initialize", { langs: "kor+eng", oem: 1, config: {} });
    await this.run("setParameters", { params: { tessedit_pageseg_mode: "6", preserve_interword_spaces: "1", user_defined_dpi: "200" } });
  }
  async recognize(canvas: HTMLCanvasElement, segmentation: "3" | "6"): Promise<string> {
    await this.run("setParameters", { params: { tessedit_pageseg_mode: segmentation } });
    const blob = await pending(new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(friendly()), "image/png")), this.signal);
    const image = new Uint8Array(await pending(blob.arrayBuffer(), this.signal));
    const result = await this.run("recognize", { image, options: {}, output: { text: true, tsv: true } });
    if (!result || typeof result !== "object" || !("text" in result) || typeof result.text !== "string" || result.text.length > receiptTextLimit) throw friendly();
    if ("tsv" in result && typeof result.tsv === "string") {
      const rows = alignedWordRows(result.tsv);
      if (rows && receiptScore(rows) > receiptScore(result.text)) return rows;
    }
    return result.text;
  }
  terminate() { this.closed = true; this.worker.terminate(); for (const job of this.jobs.values()) job.reject(friendly()); this.jobs.clear(); }
}

type OcrWord = { x: number; y: number; width: number; height: number; text: string };
/** Some segmenters output the four receipt columns as separate blocks. Restore
 * visual row order from observed word boxes, never invent text or numbers. */
function alignedWordRows(tsv: string): string {
  if (tsv.length > 2_000_000) return "";
  const words: OcrWord[] = [];
  for (const line of tsv.split("\n")) {
    const fields = line.split("\t");
    if (fields[0] !== "5" || fields.length !== 12 || !fields[11].trim()) continue;
    const [x, y, width, height] = fields.slice(6, 10).map(Number);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
    words.push({ x, y, width, height, text: fields[11].trim() });
  }
  if (words.length > 20000) return "";
  const middle = (w: OcrWord) => w.y + w.height * .5;
  words.sort((a, b) => middle(a) - middle(b) || a.x - b.x);
  const rows: OcrWord[][] = [];
  for (const word of words) {
    const row = rows.at(-1);
    if (!row || Math.abs(middle(word) - middle(row[0])) > Math.max(2, Math.max(word.height, row[0].height) * .48)) rows.push([word]);
    else row.push(word);
  }
  const text = rows.map(row => {
    row.sort((a, b) => a.x - b.x);
    let result = row[0].text;
    for (let i = 1; i < row.length; i++) {
      const previous = row[i - 1], next = row[i];
      const gap = next.x - previous.x - previous.width;
      const height = Math.max(previous.height, next.height);
      const closeHangul = /[가-힣]$/u.test(previous.text) && /^[가-힣]/u.test(next.text);
      const closeNumber = /[\d,]$/u.test(previous.text) && /^[\d,]/u.test(next.text);
      const adjacent = (closeHangul || closeNumber) && gap < Math.max(2, height * .25);
      result += (adjacent ? "" : gap > height * 1.2 ? "\t" : " ") + next.text;
    }
    return result;
  }).join("\n");
  return text.length <= receiptTextLimit ? text : "";
}

/** Compare readings using explicit receipt headers and arithmetically coherent
 * printed rows. This only chooses an OCR reading and does not assign columns. */
function receiptScore(text: string): number {
  let score = 0;
  for (const row of text.split("\n")) {
    const compact = row.replace(/\s+/gu, "");
    const headers = ["품명", "상품명", "수량", "단가", "금액", "quantity", "price", "amount"].filter(h => compact.toLowerCase().includes(h));
    if (headers.length >= 2) score += headers.length * 2;
    const line = row.replace(/(\d),\s+(?=\d{3}(?:\D|$))/gu, "$1,");
    const numbers = [...line.matchAll(/(?<![\p{L}\d])[\d,]+(?=$|\s|원)/gu)].map(m => Number(m[0].replace(/,/gu, "")));
    if (!/[\p{L}]/u.test(line) || numbers.length !== 3) continue;
    const [a, b, amount] = numbers;
    if (a > 0 && b > 0 && a * b === amount && Number.isSafeInteger(amount)) score += 12;
  }
  return score;
}

// A visually plausible heading can still fail to map its numbers into the
// inventory columns. Prefer readings that survive the intake form's own parser.
function evaluateReading(text: string) {
  let verified = 0;
  try {
    const preview = parseInventoryEvidenceText(text, { format: "receipt" });
    verified = preview.lines.filter(line => line.quantity !== null && line.unitPrice !== null &&
      line.evidence?.lineAmount != null && line.quantity * line.unitPrice === line.evidence.lineAmount).length;
  } catch {
    // An unstructured photo can still contain useful text for manual review.
  }
  return { text, verified, layout: receiptScore(text) };
}

function betterReading(first: ReturnType<typeof evaluateReading>, second: ReturnType<typeof evaluateReading>) {
  if (first.verified !== second.verified) return first.verified > second.verified ? first : second;
  return second.layout > first.layout || !first.text.trim() ? second : first;
}

type Progress = (progress: ReceiptOCRProgress) => void;

/** Files remain in this browser. Read the original text for searchable PDFs,
 * otherwise crop and normalize a working copy of the visible page. */
export class BrowserReceiptOCR implements ReceiptOCRService {
  recognize(file: File, onProgress: Progress, signal?: AbortSignal): Promise<ReceiptDraft> {
    return this.readText(file, undefined, onProgress, signal).then(parseReceiptText);
  }
  recognizeRegion(file: File, region: ReceiptImageRegion, onProgress: Progress, signal?: AbortSignal): Promise<ReceiptDraft> {
    return this.readText(file, region, onProgress, signal).then(parseReceiptText);
  }
  async recognizeMetadataRegion(file: File, region: ReceiptImageRegion, onProgress: Progress, signal?: AbortSignal) {
    const raw = await this.readText(file, region, onProgress, signal, true);
    return extractReceiptMetadata(raw);
  }
  private readText(file: File, region: ReceiptImageRegion | undefined, onProgress: Progress, signal?: AbortSignal, metadata = false) {
    return receiptDeadline(signal, async lifetime => {
      let worker: LocalReceiptWorker | undefined;
      let current = 0, total = 1;
      const report = (status: string, fraction: number) => {
        if (!lifetime.aborted) onProgress({ status, progress: Math.max(0, Math.min(1, (current + fraction) / total)) });
      };
      const stop = () => worker?.terminate();
      lifetime.addEventListener("abort", stop, { once: true });
      const recognizePage = async (page: ReceiptPage) => {
        let bounds: typeof wholePage | undefined = region;
        if (!bounds) {
          const sample = await renderReceiptPage(page, wholePage, true, lifetime);
          try { bounds = findReceiptContent(sample); }
          finally { sample.width = sample.height = 0; }
        }
        const canvas = await renderReceiptPage(page, bounds, false, lifetime);
        let rectified: HTMLCanvasElement | null = null;
        let primary = canvas;
        try {
          rectified = deskewReceiptPhoto(canvas);
          if (rectified) {
            primary = normalizeReceiptPhoto(rectified);
            rectified.width = rectified.height = 0;
          } else {
            normalizeReceiptLighting(canvas);
          }
          check(lifetime);
          if (!worker) {
            const base = new URL(`${import.meta.env.BASE_URL}receipt-ocr/`, window.location.origin).href;
            worker = new LocalReceiptWorker(base, lifetime, (status, progress) => {
              const statusText = metadata ? "거래일·거래처 읽는 중" : "영수증 문자·품목 행 읽는 중";
              report(status === "recognizing text" ? statusText : "한국어·영어 인식기 준비 중", status === "recognizing text" ? progress * .9 : 0);
            });
            await worker.initialize(base);
          }
          if (metadata) {
            const text = await worker.recognize(primary, "6");
            const fields = extractReceiptMetadata(text);
            if (fields.date && fields.vendor) return text;
            // Let the extractor compare both readings. Conflicting values must
            // remain blank, including when only the second pass found a label.
            return text + "\n---\n" + await worker.recognize(primary, "3");
          }
          const first = evaluateReading(await worker.recognize(primary, rectified ? "3" : "6"));
          if (first.verified >= 3 && first.layout >= 42) return first.text;
          if (rectified) normalizeReceiptLighting(canvas);
          const second = evaluateReading(await worker.recognize(canvas, rectified ? "6" : "3"));
          let best = betterReading(first, second);
          if (rectified && best.verified === 0) {
            // Compare the unwarped layout too when neither reading usable so
            // far contains a complete, arithmetically consistent item row.
            best = betterReading(best, evaluateReading(await worker.recognize(canvas, "3")));
          }
          return best.text;
        } finally {
          canvas.width = canvas.height = 0;
          if (rectified) rectified.width = rectified.height = 0;
          if (primary !== canvas) primary.width = primary.height = 0;
        }
      };
      try {
        report("문서 형식 확인 중", 0);
        return await withReceiptInput(file, lifetime, async (input, pages) => {
          const pageNumbers = region ? [region.page] : Array.from({ length: pages }, (_, index) => index + 1);
          total = pageNumbers.length;
          let raw = "";
          for (const pageNumber of pageNumbers) {
            check(lifetime);
            report(`${pageNumber}/${pages}쪽 확인 중`, 0);
            const page = await receiptPage(input, pageNumber, lifetime);
            try {
              let text = "";
              if (!region && "getTextContent" in page) {
                const content = await pending(page.getTextContent(), lifetime);
                const native = pdfText(content.items);
                if (native.length >= 80 && (native.match(/[\p{L}]/gu)?.length || 0) >= 20) text = native;
              }
              raw += (text || await recognizePage(page)) + "\n";
              if (raw.length > receiptTextLimit) throw friendly();
              current++;
            } finally { if ("cleanup" in page) page.cleanup(); }
          }
          check(lifetime);
          onProgress({ status: metadata ? "거래정보 판독을 마쳤습니다" : "확인할 품목 제안을 준비했습니다", progress: 1 });
          return raw;
        });
      } catch (error) {
        check(lifetime);
        if (error instanceof Error && /^(?:PDF는 5쪽|선택한 쪽|쪽 안에서)/u.test(error.message)) throw error;
        throw friendly();
      } finally {
        lifetime.removeEventListener("abort", stop);
        stop();
      }
    });
  }
}
