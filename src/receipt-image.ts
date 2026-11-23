import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

export const receiptOCRLimits = { bytes: 20 * 1024 * 1024, pages: 5, imagePixels: 24_000_000, renderPixels: 6_000_000, edge: 16000, timeoutMs: 120000 } as const;
export const aborted = () => new DOMException("문서 인식을 취소했습니다.", "AbortError");
export const check = (signal: AbortSignal) => { if (signal.aborted) throw aborted(); };
export const friendly = () => new Error("문서를 인식하지 못했습니다. 선명한 PNG·JPG·WebP 또는 5쪽 이내 PDF로 다시 시도하거나 표에 직접 입력하세요.");
export function pending<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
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
/** Fractions of the visible upright page. Page numbers start at 1. */
type Rectangle = { x: number; y: number; width: number; height: number };
export type ReceiptImageRegion = Rectangle & { page: number };
export const wholePage: Rectangle = { x: 0, y: 0, width: 1, height: 1 };
type ReceiptInput = PDFDocumentProxy | ImageBitmap;
export type ReceiptPage = PDFPageProxy | ImageBitmap;
const pageCount = (input: ReceiptInput) => "numPages" in input ? input.numPages : 1;

export async function receiptDeadline<T>(signal: AbortSignal | undefined, task: (lifetime: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; stop(); }, receiptOCRLimits.timeoutMs);
  try {
    check(controller.signal);
    return await task(controller.signal);
  } catch (error) {
    if (timedOut) throw new Error("문서 읽기가 2분을 넘어 중단됐습니다. 파일을 나누거나 좁은 영역을 선택해 주세요.");
    check(controller.signal);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

export async function withReceiptInput<T>(file: File, signal: AbortSignal, task: (source: ReceiptInput, pages: number) => Promise<T>): Promise<T> {
  if (file.size < 1 || file.size > receiptOCRLimits.bytes || !/\.(?:pdf|png|jpe?g|webp)$/i.test(file.name)) throw friendly();
  const bytes = new Uint8Array(await pending(file.arrayBuffer(), signal));
  if (bytes.length !== file.size) throw friendly();

  if (!/\.pdf$/i.test(file.name)) {
    receiptImageSize(bytes);
    const decoding = createImageBitmap(new Blob([bytes], { type: file.type }));
    // If cancelled during native decoding, release the eventual result too.
    void decoding.then(image => { if (signal.aborted) image.close(); }, () => {});
    const image = await pending(decoding, signal);
    try { check(signal); return await task(image, 1); }
    finally { image.close(); }
  }

  if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw friendly();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  check(signal);
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const assets = `${import.meta.env.BASE_URL}pdfjs-assets/`;
  const loading = pdfjs.getDocument({ data: bytes, cMapUrl: assets + "cmaps/", cMapPacked: true, standardFontDataUrl: assets + "standard_fonts/", wasmUrl: assets + "wasm/", iccUrl: assets + "iccs/", enableXfa: false, useWorkerFetch: true, verbosity: pdfjs.VerbosityLevel.ERRORS });
  const stop = () => { void loading.destroy().catch(() => {}); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const pdf = await pending(loading.promise, signal);
    if (pdf.numPages > receiptOCRLimits.pages) throw new Error("PDF는 5쪽 이내로 나누어 인식하세요. 나머지 쪽을 건너뛰어 등록하지 않습니다.");
    return await task(pdf, pdf.numPages);
  } finally {
    signal.removeEventListener("abort", stop);
    await loading.destroy().catch(() => {});
  }
}

export async function receiptPage(input: ReceiptInput, number: number, signal: AbortSignal): Promise<ReceiptPage> {
  if (!Number.isInteger(number) || number < 1 || number > pageCount(input)) throw new Error("선택한 쪽을 확인하세요.");
  return "numPages" in input ? pending(input.getPage(number), signal) : input;
}

export async function renderReceiptPage(page: ReceiptPage, region: Rectangle, preview: boolean, signal: AbortSignal, pdfScale = 5, explicitSelection = false) {
  check(signal);
  const isPdf = "getViewport" in page;
  const { width, height } = isPdf ? page.getViewport({ scale: 1 }) : page;
  if (![width, height, region.x, region.y, region.width, region.height].every(Number.isFinite) ||
      width * region.width < 1 || height * region.height < 1 || region.x < 0 || region.y < 0 ||
      region.x + region.width > 1.00000001 || region.y + region.height > 1.00000001) throw new Error("쪽 안에서 품목 영역을 다시 선택하세요.");
  const selectedPhoto = !isPdf && explicitSelection && (region.x !== 0 || region.y !== 0 || region.width !== 1 || region.height !== 1);
  let left = region.x * width, top = region.y * height, cropWidth = region.width * width, cropHeight = region.height * height;
  let sourceRegion: Rectangle = { x: region.x, y: region.y, width: region.width, height: region.height };
  if (selectedPhoto) {
    // Only pixels fully enclosed by the selection may be used for a crop.
    const right = Math.floor((region.x + region.width) * width + 1e-7), bottom = Math.floor((region.y + region.height) * height + 1e-7);
    left = Math.ceil(left - 1e-7); top = Math.ceil(top - 1e-7);
    cropWidth = right - left; cropHeight = bottom - top;
    if (cropWidth < 1 || cropHeight < 1) throw new Error("쪽 안에서 글자 영역을 조금 더 크게 지정하세요.");
    sourceRegion = { x: left / width, y: top / height, width: cropWidth / width, height: cropHeight / height };
  }
  const pixels = preview ? 1_200_000 : receiptOCRLimits.renderPixels;
  const edge = preview ? 1400 : 6000;
  const maxScale = isPdf ? pdfScale : 1;
  const scale = Math.min(maxScale, Math.sqrt(pixels / (cropWidth * cropHeight)), edge / Math.max(cropWidth, cropHeight));
  if (scale < .05 || !Number.isFinite(scale)) throw friendly();
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(cropWidth * scale));
  canvas.height = Math.max(1, Math.floor(cropHeight * scale));
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw friendly();
    if (isPdf) {
      // Render the PDF page (including its clip paths), never a raw embedded JPEG.
      const scaleX = explicitSelection ? canvas.width / cropWidth : scale, scaleY = explicitSelection ? canvas.height / cropHeight : scale;
      // Map both fractional edges to the actual canvas edges. PDF crop boxes
      // and page rotation are already accounted for by the PDF.js viewport.
      const transform = [scaleX / scale, 0, 0, scaleY / scale, -region.x * width * scaleX, -region.y * height * scaleY];
      const render = page.render({ canvas, canvasContext: ctx, viewport: page.getViewport({ scale }), transform, background: "white" });
      const cancelRender = () => render.cancel();
      signal.addEventListener("abort", cancelRender, { once: true });
      try { await pending(render.promise, signal); }
      finally { signal.removeEventListener("abort", cancelRender); }
    } else {
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!selectedPhoto) {
        ctx.drawImage(page, left, top, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      } else {
        // Draw the upright bitmap just as the full-page preview does. Cropping
        // an EXIF-oriented ImageBitmap with createImageBitmap can place a
        // portrait camera selection on a different part of the stored JPEG.
        if (cropWidth === canvas.width && cropHeight === canvas.height) {
          ctx.drawImage(page, -left, -top);
        } else {
          // Isolate original pixels before downsampling so the resampling
          // filter cannot blend in a neighboring field.
          const crop = document.createElement("canvas");
          crop.width = cropWidth;
          crop.height = cropHeight;
          try {
            const cropContext = crop.getContext("2d");
            if (!cropContext) throw friendly();
            cropContext.drawImage(page, -left, -top);
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(crop, 0, 0, canvas.width, canvas.height);
          } finally { crop.width = crop.height = 0; }
        }
      }
    }
    check(signal);
    return { canvas, sourceRegion };
  } catch (error) {
    canvas.width = canvas.height = 0;
    throw error;
  }
}

// The page preview and visible row excerpts can render together. They share a
// decoded original but own their small canvases and individual abort signals.
type OpenPreview = {
  source: Promise<{ input: ReceiptInput; pages: number }>;
  release: () => void; users: number; idle?: ReturnType<typeof setTimeout>;
};
const previewInputs = new WeakMap<File, OpenPreview>();

function openPreview(file: File): OpenPreview {
  const controller = new AbortController();
  let finish!: () => void;
  const released = new Promise<void>(resolve => { finish = resolve; });
  const source = new Promise<{ input: ReceiptInput; pages: number }>((resolve, reject) => {
    void withReceiptInput(file, controller.signal, (input, pages) => {
      resolve({ input, pages });
      return released;
    }).catch(reject);
  });
  return { source, users: 0, release: () => { finish(); controller.abort(); } };
}

function acquirePreview(file: File) {
  const shared = previewInputs.get(file) ?? openPreview(file);
  if (!previewInputs.has(file)) {
    previewInputs.set(file, shared);
    void shared.source.catch(() => { if (previewInputs.get(file) === shared) previewInputs.delete(file); });
  }
  clearTimeout(shared.idle);
  shared.users++;
  return shared;
}

function releasePreview(file: File, shared: OpenPreview) {
  if (--shared.users === 0) shared.idle = setTimeout(() => {
    if (previewInputs.get(file) === shared) previewInputs.delete(file);
    shared.release();
  }, 250);
}

/** Keep the current document available while a reviewer compares several rows. */
export function retainReceiptPreview(file: File): () => void {
  const shared = acquirePreview(file);
  // The visible preview handles the same parse error and provides its retry action.
  void shared.source.catch(() => {});
  return () => releasePreview(file, shared);
}

async function previewPage(file: File, page: number, region: Rectangle, signal: AbortSignal) {
  const shared = acquirePreview(file);
  try {
    const { input, pages } = await pending(shared.source, signal);
    const source = await receiptPage(input, page, signal);
    return { ...await renderReceiptPage(source, region, true, signal, undefined, region !== wholePage), pageCount: pages };
  } finally {
    releasePreview(file, shared);
  }
}

export function renderReceiptPreview(file: File, page: number, signal?: AbortSignal, region: Rectangle = wholePage) {
  return receiptDeadline(signal, lifetime => previewPage(file, page, region, lifetime));
}

/** Retain every visibly non-white mark with a small safety margin. Only remove
 * blank outside margins; do not guess at the receipt edge inside a photograph. */
export function findReceiptContent(canvas: HTMLCanvasElement): Rectangle {
  const { width, height } = canvas;
  const context = canvas.getContext("2d")!;
  const pixels = context.getImageData(0, 0, width, height).data;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) >= 248) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < left || bottom < top) return wholePage;
  const margin = Math.max(2, Math.ceil(Math.min(width, height) * .006));
  left = Math.max(0, left - margin); right = Math.min(width, right + 1 + margin);
  top = Math.max(0, top - margin); bottom = Math.min(height, bottom + 1 + margin);
  if ((right - left) * (bottom - top) > .94 * width * height) return wholePage;
  return { x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height };
}

/** Locally normalize paper brightness. A coarse grid of bright pixel levels
 * estimates the paper under text without binarizing the original document. */
export function normalizeReceiptLighting(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const context = canvas.getContext("2d")!;
  const frame = context.getImageData(0, 0, width, height);
  const pixels = frame.data;
  const tile = Math.max(24, Math.round(Math.min(width, height) / 18));
  const cols = Math.ceil(width / tile), rows = Math.ceil(height / tile);
  const paper = new Uint8Array(cols * rows);
  const hist = new Uint32Array(256);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      hist.fill(0);
      let n = 0;
      for (let y = row * tile; y < Math.min(height, (row + 1) * tile); y += 3) {
        for (let x = col * tile; x < Math.min(width, (col + 1) * tile); x += 3) {
          const i = (y * width + x) * 4;
          hist[(pixels[i] * 77 + pixels[i + 1] * 150 + pixels[i + 2] * 29) >> 8]++;
          n++;
        }
      }
      let level = 0, count = hist[0];
      while (level < 255 && count < n * .85) count += hist[++level];
      paper[row * cols + col] = Math.max(32, level);
    }
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(rows - 1, (y + .5) / tile - .5));
    const y0 = Math.floor(fy), y1 = Math.min(rows - 1, y0 + 1), dy = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, Math.min(cols - 1, (x + .5) / tile - .5));
      const x0 = Math.floor(fx), x1 = Math.min(cols - 1, x0 + 1), dx = fx - x0;
      const bg = (1 - dy) * ((1 - dx) * paper[y0 * cols + x0] + dx * paper[y0 * cols + x1]) +
        dy * ((1 - dx) * paper[y1 * cols + x0] + dx * paper[y1 * cols + x1]);
      const i = (y * width + x) * 4;
      const gray = (pixels[i] * 77 + pixels[i + 1] * 150 + pixels[i + 2] * 29) >> 8;
      const out = Math.max(0, Math.min(255, 255 - (bg - gray) * 1.65));
      pixels[i] = pixels[i + 1] = pixels[i + 2] = out;
    }
  }
  context.putImageData(frame, 0, 0);
}
