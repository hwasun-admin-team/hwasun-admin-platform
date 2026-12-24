import init, { HwpDocument } from "@rhwp/core";
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";
import { foundationFileLimit, inspectFoundationFile } from "./foundation-file-import";

export interface HangulPage {
  page: number;
  total: number;
  image: Blob;
  text: string;
  width: number;
  height: number;
}

// A worker owns one document. Terminating it on close also releases the parser's memory.
let doc: HwpDocument | undefined;

async function readPage(request: File | number): Promise<HangulPage> {
  if (typeof request !== "number") {
    if (doc || !request.size || request.size > foundationFileLimit) throw Error();
    const bytes = new Uint8Array(await request.arrayBuffer());
    const {kind} = inspectFoundationFile(request.name, bytes);
    if (kind !== "hwp" && kind !== "hwpx") throw Error();
    await init({module_or_path: wasmUrl});
    doc = new HwpDocument(bytes);
  }
  const page = typeof request === "number" ? request : 0;
  if (!doc || !Number.isSafeInteger(page) || page < 0 || page >= doc.pageCount()) throw Error();
  const {width, height} = JSON.parse(doc.getPageInfo(page));
  if (!Number.isFinite(width + height) || Math.min(width, height) < 12 || Math.max(width, height) > 16000) throw Error();
  const scale = Math.min(2.5, Math.sqrt(5_000_000 / (width * height)), 3600 / Math.max(width, height));
  const svg = doc.renderPageSvg(page);
  if (!svg || svg.length > 20 * 1024 * 1024) throw Error();
  let text = "";
  try {
    const content = JSON.parse(doc.getPageText(page));
    if (typeof content === "string") text = content.trim().slice(0, 80_000);
  } catch { /* Some drawing-only pages have no extractable text. */ }
  return {page, total: doc.pageCount(), text, image: new Blob([svg], {type:"image/svg+xml"}),
    width: Math.ceil(width * scale), height: Math.ceil(height * scale)};
}

self.onmessage = (event: MessageEvent<File | number>) => {
  // Never expose parser diagnostics, which may contain document text.
  void readPage(event.data).then(page => self.postMessage(page), () => self.postMessage(null));
};
