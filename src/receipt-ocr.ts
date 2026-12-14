import { statementGrid } from "./receipt-ruled-grid";
import { readRuledStatement } from "./receipt-ruled-statement";
import { increasePaperContrast, numberedTableSignal, preferNumberedTable } from "./receipt-numbered-contrast";
import { receiptProbeLimit, unsupportedGlyph, type ReceiptProbe, type ReceiptProbeReading } from "./receipt-inspection";
import { extractReceiptMetadata, extractSelectedReceiptMetadata, type ReceiptMetadata } from "./receipt-metadata";
import { pdfReceiptLayoutPage, selectedPdfLayout } from "./receipt-pdf-layout";
import { clearReceiptCell, numberedReceiptFigures, numberedReceiptTitleRegions, preservesTitleAnchors, receiptDescriptionWords } from "./receipt-layout-table";
import type { ReceiptDraft, ReceiptLayoutPage, ReceiptLayoutToken, ReceiptTitleRead, ReceiptOCRProgress, ReceiptOCRService } from "./operations-types";
import { alignReceiptText } from "./receipt-text-rotation";
import { deskewReceiptPhoto, normalizeReceiptPhoto, receiptPaperPerspective } from "./receipt-image-perspective";
import { parseReceiptText, receiptTextLimit } from "./receipt-parser";
import { parseInventoryEvidenceText, posReviewWarning } from "./inventory-evidence-parser";
import {
  check, friendly, pending, receiptDeadline, receiptPage, withReceiptInput,
  renderReceiptPage, findReceiptContent, normalizeReceiptLighting, wholePage,
  type ReceiptImageRegion, type ReceiptPage,
} from "./receipt-image";
export { receiptOCRLimits, receiptImageSize, renderReceiptPreview, type ReceiptImageRegion } from "./receipt-image";

type PageReading = ReceiptLayoutPage & { text: string };

class ReceiptOCRStartupError extends Error {
  constructor() {
    super("문서 인식기를 시작하지 못했습니다. 문서 다시 읽기를 선택하세요. 계속 실패하면 보류하고 선명한 사진이나 다른 증빙을 준비하세요.");
  }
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
  async recognize(canvas: HTMLCanvasElement, segmentation: "3" | "6" | "7" | "13", page: number, compareItems = false, digits = false): Promise<PageReading> {
    await this.run("setParameters", { params: { tessedit_pageseg_mode: segmentation, tessedit_char_whitelist: digits ? "0123456789,.-+" : "" } });
    const blob = await pending(new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(friendly()), "image/png")), this.signal);
    const image = new Uint8Array(await pending(blob.arrayBuffer(), this.signal));
    const result = await this.run("recognize", { image, options: {}, output: { text: true, tsv: true } });
    if (!result || typeof result !== "object" || !("text" in result) || typeof result.text !== "string" || result.text.length > receiptTextLimit) throw friendly();
    const tokens = "tsv" in result && typeof result.tsv === "string" ? parseWordBoxes(result.tsv) : [];
    const aligned = alignedWordRows(tokens);
    let text = result.text;
    if (aligned && aligned !== text.trim()) {
      text = compareItems
        ? betterReading(evaluateReading(text), evaluateReading(aligned)).text
        : receiptScore(aligned) > receiptScore(text) ? aligned : text;
    }
    return { page, width: canvas.width, height: canvas.height, text, tokens };
  }
  // Use only the pixels already inside an unresolved POS name cell. Size
  // changes can separate a short Hangul syllable from a Latin initial.
  async compareShortTitle(source: HTMLCanvasElement, page: number) {
    const view = document.createElement("canvas");
    const sizes: NonNullable<ReceiptProbeReading["sizes"]> = [];
    try {
      for (const [mode, scale] of [["13", 1], ["13", .5], ["7", .5], ["7", .75]] as const) {
        check(this.signal);
        const width = source.width - 24, height = source.height - 24;
        view.width = Math.ceil(width * scale) + 24;
        view.height = Math.ceil(height * scale) + 24;
        const ctx = view.getContext("2d");
        if (!ctx) throw friendly();
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, view.width, view.height);
        ctx.drawImage(source, 12, 12, width, height, 12, 12, view.width - 24, view.height - 24);
        const read = await this.recognize(view, mode, page);
        const raw = read.text.trim();
        sizes.push({ mode, scale, raw, clear: clearReceiptCell(read.tokens, raw) });
      }
      return sizes;
    } finally { view.width = view.height = 0; }
  }
  /** Re-read only the title line paired by the POS parser, from the same
   * canvas as its word boxes. A different spelling needs positive pixel
   * evidence; numeric agreement says nothing about product identity. */
  async rereadNumberedTitles(source: HTMLCanvasElement, page: PageReading,
    original?: { image: ImageBitmap; bounds: Pick<ReceiptImageRegion, "x" | "y" | "width" | "height"> }) {
    const crop = document.createElement("canvas");
    try {
      const readCrop = async (x: number, y: number, w: number, h: number, scale: number, mode: "6" | "7") => {
        crop.width = Math.ceil(w * scale) + 32;
        crop.height = Math.ceil(h * scale) + 32;
        const ctx = crop.getContext("2d");
        if (!ctx) throw friendly();
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, crop.width, crop.height);
        if (original) {
          // Restore the original anti-aliased strokes for a weak title after
          // lighting normalization. A rectified page stays on its own canvas.
          const { image, bounds } = original;
          const sx = image.width * bounds.width / source.width, sy = image.height * bounds.height / source.height;
          ctx.drawImage(image, bounds.x * image.width + x * sx, bounds.y * image.height + y * sy,
            w * sx, h * sy, 16, 16, w * scale, h * scale);
        } else {
          ctx.drawImage(source, x, y, w, h, 16, 16, w * scale, h * scale);
        }
        return this.recognize(crop, mode, page.page);
      };
      const figures = numberedReceiptFigures(page);
      if (figures.length) page.posFigures = figures;
      // Only resolve a weak thousands separator if two readings support
      // the same printed digits. Quantities are never promoted here.
      for (const cell of figures.filter(cell => cell.field !== "quantity").slice(0, 6)) {
        if (!/^\d{1,3}(?:[.,]\d{3})+$/u.test(cell.text)) continue;
        const { left: x, top: y, width: w, height: h } = cell;
        if (x < 0 || y < 0 || x + w > source.width || y + h > source.height || w > 560 || h > 160) continue;
        const values: string[] = [];
        for (const [mode, scale] of [["7", 1], ["6", 1.6]] as const) {
          const isolated = await readCrop(x, y, w, h, scale, mode);
          const value = isolated.text.trim();
          if (isolated.tokens.length !== 1 || (isolated.tokens[0].confidence ?? 0) <= 80 ||
              isolated.tokens[0].text !== value || !/^[1-9]\d{0,2}(?:,\d{3})+$/u.test(value) ||
              value !== cell.text.replaceAll(".", ",")) break;
          values.push(value);
        }
        if (values.length === 2 && values[0] === values[1]) cell.corroborated = values[0];
      }
      const regions = numberedReceiptTitleRegions(page);
      if (!regions.length) return;
      const readings: ReceiptTitleRead[] = regions.map(({ row, left, top, width, height, previewOnly, shape }) =>
        ({ row, left, top, width, height, uncertain: !previewOnly, ...(shape ? { shape } : {}) }));
      page.titleReads = readings;
      let attempted = 0;
      for (const [index, region] of regions.entries()) {
        const { left, top, width, height } = region;
        const reading = readings[index];
        if (width < 4 || height < 5 || height > 160 || width > 1800) continue;
        // Unreadable symbols retain their preview for inspection. They do
        // not consume the limited attempts for legible but uncertain titles.
        if (region.unreadable || region.previewOnly) continue;
        if (attempted >= 8) break;
        attempted++;
        // Native strokes are often more legible than a magnified thermal
        // print. Retry a weak or conflicting line with a different block mode.
        const attempts = [["7", 1, .2, .24], ["6", 1.6, .2, .24]] as ["7" | "6", number, number, number][];
        // Overlapping boxes around a printed multiplier can cut its closing
        // bracket. Widen the crop only for those unresolved pack titles.
        if (/[x×]\s*\d+/iu.test(region.original)) attempts.push(["6", 1.6, .25, .25]);
        for (const [mode, zoom, marginX, marginY] of attempts) {
          const padX = Math.max(3, Math.round(height * marginX)), padY = Math.max(3, Math.round(height * marginY));
          const x = Math.max(0, left - padX), y = Math.max(0, top - padY);
          const w = Math.min(source.width, left + width + padX) - x, h = Math.min(source.height, top + height + padY) - y;
          const scale = Math.min(zoom, 2200 / w, 160 / h);
          const isolated = await readCrop(x, y, w, h, scale, mode);
          const text = isolated.text.trim();
          if (!text || text.includes("\n") || text.length > 400 || !/\p{L}/u.test(text) || /^[A-Za-z]$/u.test(text)) continue;
          const confidence = isolated.tokens.map(t => t.confidence ?? 0);
          if (!confidence.length || Math.min(...confidence) < 55 ||
            confidence.reduce((sum, score) => sum + score, 0) / confidence.length < 84) continue;
          const key = (value: string) => value.normalize("NFKC").replace(/\s/gu, "").toUpperCase().replace(/×/gu, "X");
          if (key(text) === key(region.original)) {
            reading.uncertain = Math.min(...confidence) <= 80;
            if (reading.uncertain) continue;
            break;
          }
          if (!preservesTitleAnchors(region.words, text)) continue;
          const multipliers = [...region.original.matchAll(/[x×]\s*(\d+)/giu)];
          const observed = [...text.matchAll(/[x×]\s*(\d+)/giu)];
          if (multipliers.some(match => !observed.some(next => next[1] === match[1]))) continue;
          reading.candidate = text.replace(/([x×])(\s*\d+)/giu, (value, _sign, count: string) =>
            multipliers.find(match => match[1] === count.trim())?.[0] ?? value);
          break;
        }
        // A changed reading is a proposal. The original is still available
        // even when every word in the new crop scored highly.
      }
    } catch {
      check(this.signal);
    } finally {
      crop.width = crop.height = 0;
    }
  }
  /** Read a few uncertain description words in isolation. Keep the original
   * OCR for the source grid and expose a stronger reading only as a proposal. */
  async rereadDescriptions(source: HTMLCanvasElement, page: PageReading): Promise<void> {
    const words = receiptDescriptionWords(page).filter(word => word.confidence !== undefined && word.confidence < 75 &&
      word.width >= 4 && word.width <= 512 && (word.height ?? 0) >= 5 && (word.height ?? 0) <= 160)
      .sort((a, b) => a.confidence! - b.confidence!).slice(0, 4);
    if (!words.length) return;
    const crop = document.createElement("canvas");
    try {
      for (const word of words) {
        const h = word.height!, w = word.width;
        crop.width = Math.ceil(w) + 30;
        crop.height = Math.ceil(h) + 30;
        const ctx = crop.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, crop.width, crop.height);
        ctx.drawImage(source, word.x - 1, word.y - h / 2 - 1, w + 2, h + 2, 14, 14, w + 2, h + 2);
        const isolated = await this.recognize(crop, "7", page.page);
        const [candidate] = isolated.tokens;
        if (isolated.tokens.length !== 1 || candidate.confidence === undefined ||
          candidate.confidence < 92 || candidate.confidence - word.confidence! < 15 ||
          !/\p{L}/u.test(candidate.text) ||
          !/^[\p{L}\p{N}./-]{1,64}$/u.test(candidate.text) ||
          isolated.text.trim() !== candidate.text) continue;
        word.reread = candidate.text;
      }
    } catch {
      // An optional reread must not discard the full-page result. Cancellation
      // still ends the enclosing operation, including when a worker is stopped.
      check(this.signal);
    } finally {
      crop.width = crop.height = 0;
    }
  }
  terminate() { this.closed = true; this.worker.terminate(); for (const job of this.jobs.values()) job.reject(friendly()); this.jobs.clear(); }
}

type OcrWord = ReceiptLayoutToken & { height: number };
function parseWordBoxes(tsv: string): OcrWord[] {
  if (tsv.length > 2_000_000) return [];
  const words: OcrWord[] = [];
  for (const line of tsv.split("\n")) {
    const fields = line.split("\t");
    if (fields[0] !== "5" || fields.length !== 12 || !fields[11].trim()) continue;
    const [x, y, width, height] = fields.slice(6, 10).map(Number);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
    const confidence = Number.parseFloat(fields[10]);
    const word: OcrWord = { x, y: y + height / 2, width, height, text: fields[11].trim() };
    if (Number.isFinite(confidence) && confidence >= 0 && confidence <= 100) word.confidence = confidence;
    words.push(word);
    if (words.length > 20000) return [];
  }
  return words.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** OCR may split a single printed row across several text blocks. */
function alignedWordRows(words: OcrWord[]): string {
  const rows: OcrWord[][] = [];
  for (const word of words) {
    const row = rows.at(-1);
    if (!row || Math.abs(word.y - row[0].y) > Math.max(2, Math.max(word.height, row[0].height) * .48)) rows.push([word]);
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
  let verified = 0, named = 0;
  let completeRows = false, balanced = false, mismatch = false;
  try {
    const preview = parseInventoryEvidenceText(text, { format: "receipt" });
    const verifiedRows = preview.lines.filter(line => line.quantity !== null && line.unitPrice !== null &&
      line.evidence?.lineAmount != null && line.quantity * line.unitPrice === line.evidence.lineAmount);
    verified = verifiedRows.length;
    named = verifiedRows.filter(line => /\p{L}/u.test(line.name) && !line.name.includes("\uFFFD")).length;
    completeRows = named > 0 && named === preview.lines.length && !preview.warnings.includes(posReviewWarning);
    balanced = completeRows && preview.evidence?.reconciliation === "matched";
    mismatch = preview.evidence?.reconciliation === "mismatch";
  } catch {
    // An unstructured photo can still contain useful text for manual review.
  }
  return { text, verified, named, completeRows, balanced, mismatch, layout: receiptScore(text) };
}

function betterReading(first: ReturnType<typeof evaluateReading>, second: ReturnType<typeof evaluateReading>) {
  // An extra copy can add arithmetically valid rows while breaking the receipt total.
  if (first.balanced !== second.balanced) return first.balanced ? first : second;
  if (first.verified !== second.verified) return first.verified > second.verified ? first : second;
  if (first.named !== second.named) return first.named > second.named ? first : second;
  return second.layout > first.layout || !first.text.trim() ? second : first;
}

type Progress = (progress: ReceiptOCRProgress) => void;

/** Files remain in this browser. Read the original text for searchable PDFs,
 * otherwise crop and normalize a working copy of the visible page. */
export class BrowserReceiptOCR implements ReceiptOCRService {
  recognize(file: File, onProgress: Progress, signal?: AbortSignal): Promise<ReceiptDraft> {
    return this.readPages(file, undefined, onProgress, signal).then(pages => this.draft(pages));
  }
  recognizeRegion(file: File, region: ReceiptImageRegion, onProgress: Progress, signal?: AbortSignal): Promise<ReceiptDraft> {
    return this.readPages(file, { ...region }, onProgress, signal).then(pages => this.draft(pages));
  }
  async recognizeCellRegion(file: File, region: ReceiptImageRegion, onProgress: Progress, signal?: AbortSignal): Promise<string> {
    const pages = await this.readPages(file, { ...region }, onProgress, signal, "cell");
    return pages[0].text.trim();
  }
  /** One local worker for a small batch. Read the original pixels twice,
   * changing both segmentation and lighting. Never read a neighbouring cell. */
  compareReceiptCells(file: File, requests: readonly ReceiptProbe[], onProgress: Progress, signal?: AbortSignal) {
    return receiptDeadline(signal, async lifetime => {
      if (!requests.length || requests.length > receiptProbeLimit) throw friendly();
      let worker: LocalReceiptWorker | undefined;
      const stop = () => worker?.terminate();
      lifetime.addEventListener("abort", stop, { once: true });
      try {
        return await withReceiptInput(file, lifetime, async (input, pages) => {
          const output: ReceiptProbeReading[] = [];
          for (const request of requests) {
            check(lifetime);
            const { region, id } = request;
            if (!Number.isInteger(region.page) || region.page < 1 || region.page > pages) throw friendly();
            onProgress({ status: `원본 ${region.page}쪽 · ${output.length + 1}/${requests.length}칸 대조 중`, progress: output.length / requests.length });
            const page = await receiptPage(input, region.page, lifetime);
            const result: ReceiptProbeReading = { id, reads: [] };
            try {
              const { canvas } = await renderReceiptPage(page, region, false, lifetime, 5, true);
              const crop = document.createElement("canvas");
              try {
                // A modest white border helps Tesseract read isolated glyphs.
                const scale = Math.min(3, Math.max(1, 80 / canvas.height), 1800 / canvas.width, 480 / canvas.height);
                crop.width = Math.ceil(canvas.width * scale) + 24;
                crop.height = Math.ceil(canvas.height * scale) + 24;
                const ctx = crop.getContext("2d", { willReadFrequently: true });
                if (!ctx) throw friendly();
                ctx.fillStyle = "white";
                ctx.fillRect(0, 0, crop.width, crop.height);
                ctx.drawImage(canvas, 12, 12, crop.width - 24, crop.height - 24);
                const pixels = ctx.getImageData(12, 12, crop.width - 24, crop.height - 24).data;
                let dark = 255, light = 0;
                for (let i = 0; i < pixels.length && light - dark < 16; i += 4) {
                  const gray = (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4;
                  dark = Math.min(dark, gray); light = Math.max(light, gray);
                }
                if (light - dark >= 16) {
                  if (!worker) {
                    const base = new URL(`${import.meta.env.BASE_URL}receipt-ocr/`, window.location.origin).href;
                    worker = new LocalReceiptWorker(base, lifetime, () => {});
                    await worker.initialize(base);
                  }
                  if (request.shortTitle && crop.width - 24 <= (crop.height - 24) * 2) {
                    result.sizes = await worker.compareShortTitle(crop, region.page);
                  }
                  for (const mode of ["7", "6"] as const) {
                    check(lifetime);
                    if (mode === "6") normalizeReceiptLighting(crop);
                    const read = await worker.recognize(crop, mode, region.page);
                    const raw = read.text.trim();
                    const clear = clearReceiptCell(read.tokens, raw);
                    result.reads.push({ mode, raw, clear });
                  }
                }
              } finally {
                canvas.width = canvas.height = crop.width = crop.height = 0;
              }
            } finally { if ("cleanup" in page) page.cleanup(); }
            output.push(result);
          }
          check(lifetime);
          return output;
        });
      } finally {
        lifetime.removeEventListener("abort", stop);
        stop();
      }
    });
  }
  async recognizeMetadataRegion(file: File, region: ReceiptImageRegion, onProgress: Progress, signal?: AbortSignal, field?: keyof ReceiptMetadata) {
    if (field) return extractSelectedReceiptMetadata(await this.recognizeCellRegion(file, region, onProgress, signal), field);
    const pages = await this.readPages(file, { ...region }, onProgress, signal, "metadata");
    return extractReceiptMetadata(pages[0].text);
  }
  private draft(pages: PageReading[]): ReceiptDraft {
    return { ...parseReceiptText(pages.map(page => page.text).join("\n")), layoutPages: pages };
  }
  private readPages(file: File, region: ReceiptImageRegion | undefined, onProgress: Progress, signal?: AbortSignal, purpose: "items" | "metadata" | "cell" = "items") {
    return receiptDeadline(signal, async lifetime => {
      let worker: LocalReceiptWorker | undefined;
      let current = 0, total = 1;
      const report = (status: string, fraction: number) => {
        if (!lifetime.aborted) onProgress({ status, progress: Math.max(0, Math.min(1, (current + fraction) / total)) });
      };
      const stop = () => worker?.terminate();
      lifetime.addEventListener("abort", stop, { once: true });
      const recognizePage = async (page: ReceiptPage, pageNumber: number) => {
        let bounds: typeof wholePage | undefined = region;
        if (!bounds) {
          const { canvas: sample } = await renderReceiptPage(page, wholePage, true, lifetime);
          try { bounds = findReceiptContent(sample); }
          finally { sample.width = sample.height = 0; }
        }
        // Render a single PDF field at the worker's 200 dpi to retain legible strokes.
        const { canvas, sourceRegion } = await renderReceiptPage(page, bounds, false, lifetime, purpose === "cell" ? 200 / 72 : undefined, !!region);
        let rectified: HTMLCanvasElement | null = null;
        let rotated: ReturnType<typeof alignReceiptText> = null;
        let primary = canvas;
        let contrast: HTMLCanvasElement | undefined;
        try {
          const grid = !region && total === 1 && purpose === "items" && "getViewport" in page ? statementGrid(canvas) : null;
          rectified = purpose === "cell" || grid ? null : deskewReceiptPhoto(canvas);
          if (rectified) {
            primary = normalizeReceiptPhoto(rectified);
            rectified.width = rectified.height = 0;
          } else {
            if (purpose === "items" && !("getViewport" in page)) rotated = alignReceiptText(canvas);
            primary = rotated?.canvas ?? canvas;
            normalizeReceiptLighting(primary);
          }
          check(lifetime);
          if (region) {
            // Empty fields can produce a spurious single letter in line OCR.
            // Test the selected pixels before passing them to either reading.
            const image = primary.getContext("2d")!.getImageData(0, 0, primary.width, primary.height);
            const pixels = image.data;
            let dark = 255, light = 0;
            for (let i = 0; i < pixels.length && light - dark < 6; i += 4) {
              const gray = (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4;
              dark = Math.min(dark, gray); light = Math.max(light, gray);
            }
            if (light - dark < 6) return { page: pageNumber, width: primary.width, height: primary.height, text: "", tokens: [] };
            if (purpose === "items" && primary === canvas && "getTextContent" in page) {
              try {
                const content = await pending(page.getTextContent(), lifetime);
                const native = pdfReceiptLayoutPage(content.items, page.getViewport({ scale: 1 }), pageNumber);
                const selection = selectedPdfLayout(native, region, image);
                if (selection && !unsupportedGlyph(selection.text)) return selection;
              } catch {
                // A damaged or oversized text layer can still have readable pixels.
                check(lifetime);
              }
            }
          }
          if (!worker) {
            const base = new URL(`${import.meta.env.BASE_URL}receipt-ocr/`, window.location.origin).href;
            try {
              worker = new LocalReceiptWorker(base, lifetime, (status, progress) => {
                const statusText = purpose === "cell" ? "선택한 글자 읽는 중" : purpose === "metadata" ? "거래일·거래처 읽는 중" : "영수증 문자·품목 행 읽는 중";
                report(status === "recognizing text" ? statusText : "한국어·영어 인식기 준비 중", status === "recognizing text" ? progress * .9 : 0);
              });
              await worker.initialize(base);
            } catch {
              throw new ReceiptOCRStartupError();
            }
          }
          if (purpose === "cell") {
            const singleLine = await worker.recognize(primary, "7", pageNumber);
            return singleLine.text.trim() ? singleLine : worker.recognize(primary, "6", pageNumber);
          }
          if (purpose === "metadata") {
            const first = await worker.recognize(primary, "6", pageNumber);
            const fields = extractReceiptMetadata(first.text);
            if (fields.date && fields.vendor) return first;
            // Let the extractor compare both readings. Conflicting values must
            // remain blank, including when only the second pass found a label.
            const second = await worker.recognize(primary, "3", pageNumber);
            return { ...first, text: first.text + "\n---\n" + second.text };
          }
          if (grid) {
            const result = await readRuledStatement(canvas, grid, pageNumber, sourceRegion, async (crop, digits) =>
              (await worker!.recognize(crop, digits ? "7" : "6", pageNumber, false, digits)).text);
            if (result) return result;
          }
          const readItems = async (pixels: HTMLCanvasElement, segmentation: "3" | "6") => {
            const reading = await worker!.recognize(pixels, segmentation, pageNumber, true);
            return { reading, pixels, score: evaluateReading(reading.text) };
          };
          const initial = await readItems(primary, rectified ? "3" : "6");
          let best = initial;
          const first = best.score;
          const usable = first.verified >= 3 &&
            (first.balanced || (region && first.completeRows && !first.mismatch && first.layout >= 42));
          if (!usable) {
            if (rectified || rotated) normalizeReceiptLighting(canvas);
            const other = await readItems(canvas, rectified ? "6" : "3");
            if (betterReading(best.score, other.score) === other.score) best = other;
            if (rectified && best.score.verified === 0) {
              const unwarped = await readItems(canvas, "3");
              if (betterReading(best.score, unwarped.score) === unwarped.score) best = unwarped;
            }
          }
          // Keep typed, repeated headers and numbered rows ahead of a flat
          // POS parse. A second image is useful only when the first lacks evidence.
          const signal = numberedTableSignal(initial.reading);
          if (!rectified && signal && !signal.ready) {
            check(lifetime);
            const second = await renderReceiptPage(page, bounds, false, lifetime, 5, !!region);
            contrast = second.canvas;
            increasePaperContrast(contrast);
            const straight = !("getViewport" in page) ? alignReceiptText(contrast) : null;
            if (straight) {
              contrast.width = contrast.height = 0;
              contrast = straight.canvas;
            }
            normalizeReceiptLighting(contrast);
            const candidate = await readItems(contrast, "6");
            if (preferNumberedTable(initial.reading, candidate.reading)) {
              best = candidate;
              if (straight) best.reading.toSource = straight.toSource;
            }
          }
          if (total === 1) {
            const original = !region && best.pixels === canvas && !("getViewport" in page) ? { image: page, bounds } : undefined;
            await worker.rereadNumberedTitles(best.pixels, best.reading, original);
          }
          await worker.rereadDescriptions(best.pixels, best.reading);
          best.reading.sourceFrame = sourceRegion;
          if (rectified && best.pixels !== canvas) best.reading.perspective = receiptPaperPerspective(rectified);
          if (rotated && best.pixels === rotated.canvas) best.reading.toSource = rotated.toSource;
          return best.reading;
        } finally {
          canvas.width = canvas.height = 0;
          if (rectified) rectified.width = rectified.height = 0;
          if (primary !== canvas) primary.width = primary.height = 0;
          if (contrast) contrast.width = contrast.height = 0;
        }
      };
      try {
        report("문서 형식 확인 중", 0);
        return await withReceiptInput(file, lifetime, async (input, pages) => {
          const pageNumbers = region ? [region.page] : Array.from({ length: pages }, (_, index) => index + 1);
          total = pageNumbers.length;
          const readings: PageReading[] = [];
          let characters = 0;
          for (const pageNumber of pageNumbers) {
            check(lifetime);
            report(`${pageNumber}/${pages}쪽 확인 중`, 0);
            const page = await receiptPage(input, pageNumber, lifetime);
            try {
              let reading: PageReading | undefined;
              if (!region && "getTextContent" in page) {
                const content = await pending(page.getTextContent(), lifetime);
                const native = pdfReceiptLayoutPage(content.items, page.getViewport({ scale: 1 }), pageNumber);
                if (native.text.length >= 80 && (native.text.match(/[\p{L}]/gu)?.length || 0) >= 20) reading = native;
              }
              reading ??= await recognizePage(page, pageNumber);
              characters += reading.text.length + 1;
              if (characters > receiptTextLimit) throw friendly();
              readings.push(reading);
              current++;
            } finally { if ("cleanup" in page) page.cleanup(); }
          }
          check(lifetime);
          onProgress({ status: purpose === "cell" ? "선택한 글자를 확인하세요" : purpose === "metadata" ? "거래정보 판독을 마쳤습니다" : "확인할 품목 제안을 준비했습니다", progress: 1 });
          return readings;
        });
      } catch (error) {
        check(lifetime);
        if (error instanceof ReceiptOCRStartupError) throw error;
        if (error instanceof Error && /^(?:PDF는 5쪽|선택한 쪽|쪽 안에서)/u.test(error.message)) throw error;
        throw friendly();
      } finally {
        lifetime.removeEventListener("abort", stop);
        stop();
      }
    });
  }
}
