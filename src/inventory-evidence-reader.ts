import { inventoryPdfTables, inventoryPdfRows, type EvidencePdfToken, type EvidencePdfPage } from "./inventory-evidence-pdf";
import type { ReceiptDraft, ReceiptOCRProgress, ReceiptOCRService } from "./operations-types";
import { adaptReceiptDraft, inventoryReceiptLimits, type InventoryReceiptPreview } from "./inventory-receipt";
import { parseInventoryEvidenceTables, parseInventoryEvidenceText } from "./inventory-evidence-parser";
import { readInventoryWorkbook } from "./inventory-evidence-workbook";
import { decodeFoundationText } from "./foundation-csv-preview";
import { assessReceiptPreview } from "./receipt-review-quality";
import { receiptOCRLimits, type BrowserReceiptOCR, type ReceiptImageRegion } from "./receipt-ocr";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

export type InventoryEvidenceReader = (file: File, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) => Promise<InventoryReceiptPreview>;
export { inventoryPdfTables } from "./inventory-evidence-pdf";
const cancel = () => new DOMException("파일 읽기를 취소했습니다.", "AbortError");
const check = (signal?: AbortSignal) => { if (signal?.aborted) throw cancel(); };

async function readPdf(file: File, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal): Promise<{ pages: EvidencePdfPage[]; text: string }> {
  check(signal);
  const bytes = new Uint8Array(await file.arrayBuffer()); check(signal);
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw new Error("PDF 확장자와 실제 파일 형식이 다릅니다.");
  const api = await import("pdfjs-dist/legacy/build/pdf.mjs"); check(signal);
  api.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const assets = `${import.meta.env.BASE_URL}pdfjs-assets/`;
  let loading: PDFDocumentLoadingTask | null = null, pdf: PDFDocumentProxy | null = null;
  const stop = () => { if (loading) void loading.destroy().catch(() => {}); };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    loading = api.getDocument({ data: bytes, cMapUrl: assets + "cmaps/", cMapPacked: true, standardFontDataUrl: assets + "standard_fonts/", wasmUrl: assets + "wasm/", iccUrl: assets + "iccs/", enableXfa: false, useWorkerFetch: true, verbosity: api.VerbosityLevel.ERRORS });
    pdf = await loading.promise; check(signal);
    if (pdf.numPages < 1 || pdf.numPages > receiptOCRLimits.pages) throw new Error("PDF는 5쪽 이내로 나누어 읽어 주세요. 초과한 쪽을 건너뛰지 않습니다.");
    const pages: EvidencePdfPage[] = [], text: string[] = []; let totalText = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      progress({ status: `${pageNumber}/${pdf.numPages}쪽 표 구조 읽기`, progress: pageNumber / pdf.numPages * .8 });
      const page = await pdf.getPage(pageNumber); check(signal);
      const view = page.getViewport({ scale: 1 }), content = await page.getTextContent(); check(signal);
      if (content.items.length > 20000) throw new Error("PDF 문자 항목이 너무 많습니다. 파일을 나누어 주세요.");
      const tokens: EvidencePdfToken[] = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const x = Number(item.transform[4]), y = view.height - Number(item.transform[5]), width = Number(item.width);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || item.str.length > 2000) throw new Error("PDF 문자 좌표를 확인하지 못했습니다.");
        totalText += item.str.length; if (totalText > inventoryReceiptLimits.bytes) throw new Error("PDF 문자량이 검수 한도를 넘습니다.");
        tokens.push({ text: item.str, x, y, width });
      }
      pages.push({ page: pageNumber, width: view.width, height: view.height, tokens });
      text.push(inventoryPdfRows(tokens).map(row => row.tokens.map(t => t.text).join("\t")).join("\n"));
      page.cleanup();
    }
    return { pages, text: text.join("\n") };
  } catch (error) { check(signal); throw error; }
  finally { signal?.removeEventListener("abort", stop); if (loading) await loading.destroy().catch(() => {}); }
}

function previewFromRecognition(recognized: ReceiptDraft, filename: string, page?: number): InventoryReceiptPreview {
  const preview = recognized.rawText.trim()
    ? parseInventoryEvidenceText(recognized.rawText, { filename, page, format: "receipt" })
    : adaptReceiptDraft(recognized);
  preview.ocrReview = assessReceiptPreview(preview);
  return preview;
}

export type InventoryEvidenceRegionReader = (file: File, region: ReceiptImageRegion, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) => Promise<InventoryReceiptPreview>;
export function createInventoryRegionReader(ocr: Pick<BrowserReceiptOCR, "recognizeRegion">): InventoryEvidenceRegionReader {
  return async (file, region, progress, signal) => {
    const recognized = await ocr.recognizeRegion(file, region, progress, signal);
    check(signal);
    const preview = previewFromRecognition(recognized, file.name, region.page);
    if (!preview.lines.length) throw new Error("선택한 영역에서 품목을 찾지 못했습니다. 품명과 숫자 열이 함께 보이도록 범위를 조정하세요.");
    return preview;
  };
}

/** All extraction stays in this window. Parsing is a proposal, never a stock write. */
export function createInventoryEvidenceReader(ocr: ReceiptOCRService): InventoryEvidenceReader {
  const read: InventoryEvidenceReader = async (file, progress, signal) => {
    check(signal);
    if (!file || file.size < 1 || file.size > receiptOCRLimits.bytes) throw new Error("파일당 20MB 이내의 원본을 선택하세요.");
    const extension = file.name.split(".").pop()?.toLowerCase(); let preview: InventoryReceiptPreview;
    if (extension === "xlsx") {
      progress({ status: "Excel 시트와 날짜·금액 읽기", progress: .1 });
      const bytes = new Uint8Array(await file.arrayBuffer()); check(signal);
      preview = parseInventoryEvidenceTables(await readInventoryWorkbook(bytes, signal), { filename: file.name });
    } else if (extension === "csv") {
      const decoded = decodeFoundationText(new Uint8Array(await file.arrayBuffer()), inventoryReceiptLimits.bytes); check(signal);
      preview = parseInventoryEvidenceText(decoded.text, { filename: file.name, format: "table" });
      if (decoded.encoding !== "UTF-8") preview.warnings.push(`${decoded.encoding} 표를 문자 변환해 읽었습니다. 원문과 대조하세요.`);
    } else if (extension === "pdf") {
      const document = await readPdf(file, progress, signal); check(signal);
      const tables = inventoryPdfTables(document.pages);
      if (tables) preview = parseInventoryEvidenceTables(tables, { filename: file.name, format: "coupang" });
      else if (document.pages.every(page => page.tokens.map(t => t.text).join("").length >= 80)) {
        preview = parseInventoryEvidenceText(document.text, { filename: file.name });
        if (preview.evidence?.format === "receipt") preview.ocrReview = assessReceiptPreview(preview);
      } else {
        const recognized = await ocr.recognize(file, progress, signal); check(signal);
        preview = previewFromRecognition(recognized, file.name);
      }
    } else if (["png", "jpg", "jpeg", "webp"].includes(extension ?? "")) {
      const recognized = await ocr.recognize(file, progress, signal); check(signal);
      preview = previewFromRecognition(recognized, file.name);
    } else if (extension === "tsv") throw new Error("TSV 파일은 표 붙여 넣기를 사용하거나 Excel에서 CSV로 저장한 뒤 올려 주세요.");
    else throw new Error("PDF·XLSX·CSV·JPG·PNG·WebP를 선택하세요. XLS·XLSM은 Excel에서 XLSX로 저장한 뒤 올려 주세요.");
    check(signal);
    if (!preview.lines.length) throw new Error("품목 표를 확인하지 못했습니다. 원본을 대조해 표를 붙여 넣거나 수기로 검수 행을 추가하세요.");
    progress({ status: "품목·수량·금액 제안을 준비했습니다", progress: 1 });
    return preview;
  };
  return async (file, progress, signal) => {
    const lifetime = new AbortController(); let timedOut = false;
    const stop = () => lifetime.abort();
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    const timer = setTimeout(() => { timedOut = true; stop(); }, receiptOCRLimits.timeoutMs);
    try { return await read(file, value => { if (!lifetime.signal.aborted) progress(value); }, lifetime.signal); }
    catch (error) { if (timedOut) throw new Error("문서 읽기가 2분을 넘어 중단됐습니다. 파일을 나누어 다시 올려 주세요."); check(lifetime.signal); throw error; }
    finally { clearTimeout(timer); signal?.removeEventListener("abort", stop); }
  };
}
