import type { ReceiptDraft, ReceiptOCRProgress, ReceiptOCRService } from "./operations-types";
import { parseReceiptText, receiptTextLimit } from "./receipt-parser";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";

export const receiptOCRLimits = { bytes: 20 * 1024 * 1024, pages: 5, imagePixels: 24_000_000, renderPixels: 6_000_000, edge: 16000, timeoutMs: 120000 } as const;
const aborted = () => new DOMException("문서 인식을 취소했습니다.", "AbortError");
const check = (signal: AbortSignal) => { if (signal.aborted) throw aborted(); };
const friendly = () => new Error("문서를 인식하지 못했습니다. 선명한 PNG·JPG·WebP 또는 5쪽 이내 PDF로 다시 시도하거나 표에 직접 입력하세요.");
function pending<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const stop = () => reject(aborted()); signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}
/** Check dimensions before allocating decoded image memory. No SVG or remote image URL is accepted. */
export function receiptImageSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0;
  if (bytes.length >= 24 && bytes[0] === 137 && String.fromCharCode(...bytes.subarray(1, 4)) === "PNG" && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82) {
    width = view.getUint32(16); height = view.getUint32(20);
  } else if (bytes.length >= 12 && bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2, steps = 0;
    while (offset + 4 < bytes.length && steps++ < 5000) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 7) { height = view.getUint16(offset + 3); width = view.getUint16(offset + 5); break; }
      offset += length;
    }
  } else if (bytes.length >= 30 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16));
    if (chunk === "VP8X") { width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16); height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16); }
    else if (chunk === "VP8L" && bytes[20] === 47) { width = 1 + bytes[21] + ((bytes[22] & 0x3f) << 8); height = 1 + (bytes[22] >> 6) + (bytes[23] << 2) + ((bytes[24] & 15) << 10); }
    else if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) { width = view.getUint16(26, true) & 0x3fff; height = view.getUint16(28, true) & 0x3fff; }
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > receiptOCRLimits.edge || height > receiptOCRLimits.edge || width * height > receiptOCRLimits.imagePixels) throw friendly();
  return { width, height };
}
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
  async recognize(canvas: HTMLCanvasElement): Promise<string> {
    const blob = await pending(new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(friendly()), "image/png")), this.signal);
    const image = new Uint8Array(await pending(blob.arrayBuffer(), this.signal));
    const result = await this.run("recognize", { image, options: {}, output: { text: true } });
    if (!result || typeof result !== "object" || !("text" in result) || typeof result.text !== "string" || result.text.length > receiptTextLimit) throw friendly();
    return result.text;
  }
  terminate() { this.closed = true; this.worker.terminate(); for (const job of this.jobs.values()) job.reject(friendly()); this.jobs.clear(); }
}

/** Files remain in this browser. Worker, WASM, fonts and language data are all same-origin assets. */
export class BrowserReceiptOCR implements ReceiptOCRService {
  async recognize(file: File, onProgress: (progress: ReceiptOCRProgress) => void, signal?: AbortSignal): Promise<ReceiptDraft> {
    if (file.size < 1 || file.size > receiptOCRLimits.bytes || !/\.(?:pdf|png|jpe?g|webp)$/i.test(file.name)) throw friendly();
    const lifetime = new AbortController();
    const stop = () => lifetime.abort(); signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) lifetime.abort();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stop(); }, receiptOCRLimits.timeoutMs);
    let worker: LocalReceiptWorker | null = null, creating: Promise<void> | null = null, pdf: PDFDocumentProxy | null = null, loading: PDFDocumentLoadingTask | null = null, rendering: RenderTask | null = null;
    const report = (status: string, progress: number) => { if (!lifetime.signal.aborted) onProgress({ status, progress: Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0 }); };
    const releaseOnAbort = () => { rendering?.cancel(); if (loading) void loading.destroy().catch(() => {}); if (worker) worker.terminate(); };
    lifetime.signal.addEventListener("abort", releaseOnAbort);
    let progressIndex = 0, progressTotal = 1;
    const recognizeCanvas = async (canvas: HTMLCanvasElement, index: number, total: number) => {
      check(lifetime.signal); progressIndex = index; progressTotal = total;
      if (!worker) {
        const base = new URL(`${import.meta.env.BASE_URL}receipt-ocr/`, window.location.origin).href;
        worker = new LocalReceiptWorker(base, lifetime.signal, (status, progress) => report(status === "recognizing text" ? `${progressIndex + 1}/${progressTotal}쪽 문자 인식 중` : "한국어·영어 인식기 준비 중", (progressIndex + (status === "recognizing text" ? progress * .9 : 0)) / progressTotal));
        creating = worker.initialize(base);
      }
      await pending(creating!, lifetime.signal);
      const text = await pending(worker.recognize(canvas), lifetime.signal);
      check(lifetime.signal);
      return text;
    };
    try {
      check(lifetime.signal); report("문서 형식 확인 중", 0);
      const bytes = new Uint8Array(await pending(file.arrayBuffer(), lifetime.signal));
      if (bytes.length !== file.size) throw friendly();
      let raw = "";
      if (/\.pdf$/i.test(file.name)) {
        if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw friendly();
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs"); check(lifetime.signal);
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const assets = `${import.meta.env.BASE_URL}pdfjs-assets/`;
        loading = pdfjs.getDocument({ data: bytes, cMapUrl: assets + "cmaps/", cMapPacked: true, standardFontDataUrl: assets + "standard_fonts/", wasmUrl: assets + "wasm/", iccUrl: assets + "iccs/", enableXfa: false, useWorkerFetch: true, verbosity: pdfjs.VerbosityLevel.ERRORS });
        pdf = await pending(loading.promise, lifetime.signal);
        if (pdf.numPages > receiptOCRLimits.pages) throw new Error("PDF는 5쪽 이내로 나누어 인식하세요. 나머지 쪽을 건너뛰어 등록하지 않습니다.");
        for (let index = 0; index < pdf.numPages; index++) {
          check(lifetime.signal); report(`${index + 1}/${pdf.numPages}쪽 확인 중`, index / pdf.numPages);
          const page = await pending(pdf.getPage(index + 1), lifetime.signal);
          const content = await pending(page.getTextContent(), lifetime.signal);
          const text = pdfText(content.items);
          if (text.length >= 80 && (text.match(/[\p{L}]/gu)?.length || 0) >= 20) raw += text + "\n";
          else {
            const unscaled = page.getViewport({ scale: 1 });
            if (!Number.isFinite(unscaled.width * unscaled.height) || unscaled.width < 1 || unscaled.height < 1) throw friendly();
            const scale = Math.min(2.5, Math.sqrt(receiptOCRLimits.renderPixels / (unscaled.width * unscaled.height)), 6000 / Math.max(unscaled.width, unscaled.height));
            if (scale < .05) throw friendly();
            const viewport = page.getViewport({ scale }), canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext("2d", { willReadFrequently: true }); if (!context) throw friendly();
            try { rendering = page.render({ canvas, canvasContext: context, viewport }); await pending(rendering.promise, lifetime.signal); raw += await recognizeCanvas(canvas, index, pdf.numPages) + "\n"; }
            finally { rendering = null; canvas.width = 0; canvas.height = 0; }
          }
          page.cleanup();
          if (raw.length > receiptTextLimit) throw friendly();
        }
      } else {
        const dimensions = receiptImageSize(bytes);
        const image = await pending(createImageBitmap(new Blob([bytes], { type: /\.png$/i.test(file.name) ? "image/png" : /\.webp$/i.test(file.name) ? "image/webp" : "image/jpeg" })), lifetime.signal);
        const canvas = document.createElement("canvas");
        try {
          check(lifetime.signal);
          const scale = Math.min(1, Math.sqrt(receiptOCRLimits.renderPixels / (dimensions.width * dimensions.height)), 6000 / Math.max(dimensions.width, dimensions.height));
          canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext("2d", { willReadFrequently: true }); if (!context) throw friendly();
          context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
          raw = await recognizeCanvas(canvas, 0, 1);
        } finally { image.close(); canvas.width = 0; canvas.height = 0; }
      }
      check(lifetime.signal); report("인식 결과를 표로 정리 중", .98);
      const draft = parseReceiptText(raw); report("확인할 품목 제안을 준비했습니다", 1); return draft;
    } catch (error) {
      if (timedOut) throw new Error("문서 인식이 2분을 넘어 중단했습니다. 파일을 나누거나 작은 이미지로 다시 시도하세요.");
      if (lifetime.signal.aborted || error instanceof DOMException && error.name === "AbortError") throw aborted();
      if (error instanceof Error && error.message.startsWith("PDF는 5쪽")) throw error;
      throw friendly();
    } finally {
      clearTimeout(timer); signal?.removeEventListener("abort", stop); lifetime.signal.removeEventListener("abort", releaseOnAbort);
      const finalRendering = rendering as RenderTask | null, finalWorker = worker as LocalReceiptWorker | null;
      if (finalRendering) finalRendering.cancel();
      if (finalWorker) finalWorker.terminate();
      if (loading) await loading.destroy().catch(() => {});
    }
  }
}
