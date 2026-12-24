import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import type { PDFDocumentLoadingTask, PDFPageProxy } from "pdfjs-dist";
import type { ReceiptLayoutPage, ReceiptLayoutToken } from "./operations-types";
import { aborted, check, normalizeReceiptLighting, pending, receiptOCRLimits, renderReceiptPage } from "./receipt-image";
import { pdfReceiptLayoutPage } from "./receipt-pdf-layout";

type Word = ReceiptLayoutToken;
type Header = Pick<ReceiptLayoutPage, "tokens" | "width" | "height">;
const region = { x: 0, y: 0, width: 1, height: .48 };
const bodyStart = /^(?:\d{1,2}[.)]|[가-하][.)]\s|붙\s*임|첨\s*부|귀\s*(?:기관|원|교|사)|관련\s*[:：]|담당자|문서번호|시행\s)/u;
const label = /^(?:공\s*문\s*)?[\[(【]?\s*제\s*목(?:\s*[\])】]|(?=[\s:：|_0-9「『“"[(])|$)[\s:：|_]*/u;

function rowText(line: Word[]) {
  return line.map((word, i) => {
    const previous = line[i - 1];
    const gap = previous && word.x - previous.x - previous.width;
    // Native PDFs may place every Hangul character at its own coordinate.
    const space = previous && gap > Math.min(previous.height!, word.height!) * .25;
    return (space ? " " : "") + word.text;
  }).join("").normalize("NFC").replace(/\s+/gu," ").trim();
}

function clearReading(line: Word[]) {
  const scores = line.flatMap(w => w.confidence === undefined ? [] : [w.confidence]);
  return !scores.length || scores.reduce((a,b) => a+b, 0) >= scores.length * 65;
}

/** Only a labelled row in the visible header is authoritative. Neither the
 * filename, PDF metadata nor the first large heading identifies the subject. */
export function officialTitleFromHeader(header: Header, visible = (_word: Word) => true): string {
  const { width, height, tokens } = header;
  const words = tokens.filter(w => w.x >= 0 && w.x + w.width <= width + 1 && w.y > 0 && w.y < height &&
    w.width > 0 && w.height && w.height > 0 && w.height < height / 5 && w.text.trim())
    .sort((a,b) => a.y-b.y || a.x-b.x);
  const rows: Word[][] = [];
  for (const word of words) {
    const line = rows.at(-1);
    if (line && word.y - line[0].y <= Math.min(word.height!,line[0].height!) * .55) line.push(word);
    else rows.push([word]);
  }
  for (const line of rows) line.sort((a,b) => a.x-b.x);
  for (const [i,line] of rows.entries()) {
    const start = line[0], text = rowText(line);
    if (bodyStart.test(text)) break;
    if (start.x > width * .33 || !label.test(text)) continue;
    if (line.length > 160 || !clearReading(line) || !line.every(visible)) return "";
    let title = text.replace(label,"").trim();
    // Only append a close, hanging continuation of a long subject. A normal
    // left-aligned paragraph or a numbered instruction starts the body.
    const last = line.at(-1)!, next = rows[i+1];
    if (next && next.length <= 160 && (!title || last.x + last.width > width * .72) &&
        next[0].y - start.y < 2.25 * start.height! &&
        next[0].x > start.x + start.height! && next[0].x < width * .4) {
      const more = rowText(next);
      if (!bodyStart.test(more) && !label.test(more) && clearReading(next) && next.every(visible))
        title = (title + " " + more).trim();
    }
    if (Array.from(title).length > 120 || !/\p{L}.*[\p{L}\p{N}]/u.test(title) ||
        /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ue000-\uf8ff\ufffd]/u.test(title) ||
        /^(?:없음|미정|입력|제목 없음|붙임|첨부|귀\s*기관)/u.test(title)) return "";
    return title;
  }
  return "";
}

async function embeddedHeader(page: PDFPageProxy, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const view = page.getViewport({scale:1});
  const stream = page.streamTextContent().getReader();
  const items: Awaited<ReturnType<PDFPageProxy["getTextContent"]>>["items"] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await pending(stream.read(),signal);
      if (done) break;
      for (const item of value.items) {
        if ("str" in item) length += item.str.length;
        if (items.length >= 20000 || length > 100000) return "";
        items.push(item);
      }
    }
  } finally { void stream.cancel().catch(()=>{}); }
  const {tokens} = pdfReceiptLayoutPage(items,view,1);
  if (!tokens.length) return "";
  const width = view.width, height = view.height * region.height;
  // Ignore hidden text in blank or covered fields. Only inspect the candidate words.
  const ctx = canvas.getContext("2d")!;
  return officialTitleFromHeader({tokens,width,height},word=>{
    const sx = canvas.width / width, sy = canvas.height / height;
    const x = Math.floor(word.x*sx), y = Math.max(0, Math.floor((word.y-word.height!/2)*sy));
    const w = Math.min(canvas.width-x, Math.ceil(word.width*sx));
    const h = Math.min(canvas.height-y, Math.ceil(word.height!*sy));
    if (w < 1 || h < 1) return false;
    const pixels = ctx.getImageData(x,y,w,h).data;
    let dark=255, light=0;
    for (let p=0; p<pixels.length; p+=4) {
      const gray = (pixels[p]+2*pixels[p+1]+pixels[p+2])/4;
      dark=Math.min(dark,gray); light=Math.max(light,gray);
      if (light-dark >= 16) return true;
    }
    return false;
  });
}

async function scanHeader(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const {LocalReceiptWorker} = await pending(import("./receipt-ocr"),signal);
  check(signal);
  const base = new URL(import.meta.env.BASE_URL+"receipt-ocr/",location.origin).href;
  const worker = new LocalReceiptWorker(base,signal,()=>{});
  try {
    await worker.initialize(base);
    const first = await worker.recognize(canvas,"6",1);
    const title = officialTitleFromHeader(first);
    if (title || !first.tokens.length) return title;
    check(signal);
    normalizeReceiptLighting(canvas);
    return officialTitleFromHeader(await worker.recognize(canvas,"6",1));
  } finally { worker.terminate(); }
}

async function firstPage(file: File, signal: AbortSignal) {
  const bytes = new Uint8Array(await pending(file.arrayBuffer(),signal));
  if (bytes.length !== file.size || String.fromCharCode(...bytes.subarray(0,5)) !== "%PDF-") return "";
  const pdfjs = await pending(import("pdfjs-dist/legacy/build/pdf.mjs"),signal);
  check(signal);
  const base = import.meta.env.BASE_URL+"pdfjs-assets/";
  let canvas: HTMLCanvasElement | undefined;
  try {
    // A private port keeps cancellation independent of open viewers and receipt OCR.
    const port = new Worker(pdfWorkerUrl,{type:"module"});
    let loading: PDFDocumentLoadingTask | undefined;
    let worker: ReturnType<typeof pdfjs.PDFWorker.create> | undefined;
    try {
      worker = pdfjs.PDFWorker.create({port,verbosity:pdfjs.VerbosityLevel.ERRORS});
      loading = pdfjs.getDocument({
        data:bytes, worker, cMapUrl:base+"cmaps/", cMapPacked:true, standardFontDataUrl:base+"standard_fonts/",
        wasmUrl:base+"wasm/", iccUrl:base+"iccs/", enableXfa:false, useWorkerFetch:true,
        maxImageSize:receiptOCRLimits.imagePixels, canvasMaxAreaInBytes:32*1024*1024, verbosity:pdfjs.VerbosityLevel.ERRORS,
      });
      const doc = await pending(loading.promise,signal);
      const page = await pending(doc.getPage(1),signal);
      const {width,height} = page.getViewport({scale:1});
      const scale = Math.min(200/72,2000/width,1800/(height*region.height));
      canvas = (await renderReceiptPage(page,region,false,signal,scale,true)).canvas;
      const title = await embeddedHeader(page,canvas,signal).catch(()=>{check(signal);return "";});
      if (title) return title;
    } finally {
      // Release decoded PDF images before allocating the language model on mobile.
      try {
        if (loading) {
          const close = loading.destroy().catch(()=>{});
          if (!signal.aborted) await pending(close,signal);
        }
      } finally {
        worker?.destroy();
        port.terminate();
      }
    }
    check(signal);
    return await scanHeader(canvas,signal);
  } finally {
    if (canvas) canvas.width=canvas.height=0;
  }
}

/** Return a suggestion for an editable field. No network upload or storage. */
export async function extractOfficialTitle(file: File, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw aborted();
  if (!file.size || file.size > receiptOCRLimits.bytes || !/\.pdf$/i.test(file.name)) return "";
  const lifetime = new AbortController();
  const stop = () => lifetime.abort();
  signal?.addEventListener("abort",stop,{once:true});
  const timer = setTimeout(stop,30000);
  try {
    const result = await firstPage(file,lifetime.signal);
    check(lifetime.signal);
    return result;
  } catch {
    if (signal?.aborted) throw aborted();
    return "";
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort",stop);
  }
}
