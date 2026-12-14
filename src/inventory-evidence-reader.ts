import type { StatementPage } from "./receipt-ruled-statement";
import { comparePdfNames } from "./receipt-pdf-check";
import { attachReceiptRowRegions, locateReceiptTableRows } from "./receipt-row-regions";
import { mappedReceiptLines, suggestedRegionSelection } from "./receipt-source-selection";
import { inventoryPdfTables } from "./inventory-evidence-pdf";
import type { ReceiptDraft, ReceiptLayoutPage, ReceiptTitleRead, ReceiptOCRProgress, ReceiptOCRService } from "./operations-types";
import { adaptReceiptDraft, InventoryReceiptItemLimitError, inventoryReceiptLimits, sheetDelimiter, type InventoryReceiptPreview } from "./inventory-receipt";
import { InventoryColumnReviewNeeded, InventoryPosBoundaryError, delimitedEvidenceRows, inventoryEvidenceColumn, parseInventoryEvidenceTables, parseInventoryEvidenceText, parseNumberedInventoryReceipt, parsePosEvidence, posReviewWarning, validateEvidenceSource, type InventoryEvidenceTable } from "./inventory-evidence-parser";
import { positionedReceiptTable, selectedReceiptTable, receiptTablePanels, receiptItemTable, receiptTextTable, receiptVisualRows, topReceiptMetadata, withReceiptHeader } from "./receipt-layout-table";
import { pdfReceiptLayoutPage } from "./receipt-pdf-layout";
import { readInventoryWorkbook } from "./inventory-evidence-workbook";
import { decodeFoundationText } from "./foundation-csv-preview";
import { overlappingReceiptWarning } from "./receipt-pos-sections";
import { assessReceiptPreview } from "./receipt-review-quality";
import { receiptOCRLimits, type BrowserReceiptOCR, type ReceiptImageRegion } from "./receipt-ocr";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

export type InventoryEvidenceReader = (file: File, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) => Promise<InventoryReceiptPreview>;
export { inventoryPdfTables } from "./inventory-evidence-pdf";
const cancel = () => new DOMException("파일 읽기를 취소했습니다.", "AbortError");
const check = (signal?: AbortSignal) => { if (signal?.aborted) throw cancel(); };

async function readPdf(file: File, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal): Promise<{ pages: ReceiptLayoutPage[]; text: string }> {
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
    const pages: ReceiptLayoutPage[] = [], text: string[] = []; let totalText = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      progress({ status: `${pageNumber}/${pdf.numPages}쪽 표 구조 읽기`, progress: pageNumber / pdf.numPages * .8 });
      const page = await pdf.getPage(pageNumber); check(signal);
      const view = page.getViewport({ scale: 1 }), content = await page.getTextContent(); check(signal);
      const layout = pdfReceiptLayoutPage(content.items, view, pageNumber, inventoryReceiptLimits);
      totalText += layout.tokens.reduce((count, token) => count + token.text.length, 0);
      if (totalText > inventoryReceiptLimits.bytes) throw new Error("PDF 문자량이 검수 한도를 넘습니다.");
      pages.push(layout);
      text.push(layout.text ?? "");
      page.cleanup();
    }
    return { pages, text: text.join("\n") };
  } catch (error) { check(signal); throw error; }
  finally { signal?.removeEventListener("abort", stop); if (loading) await loading.destroy().catch(() => {}); }
}

/** Full source cells stay on the ephemeral preview. They do not enter rawText
 * (the sanitized inventory payload), even when no column was recognized. */
function withSource(tables: InventoryEvidenceTable[], extract: () => InventoryReceiptPreview): InventoryReceiptPreview {
  validateEvidenceSource(tables);
  try {
    return { ...extract(), sourceTables: tables };
  } catch (error) {
    if (!(error instanceof InventoryColumnReviewNeeded) || !tables.some(table => table.rows.some(row => row.cells.some(Boolean)))) throw error;
    const metadata = topReceiptMetadata(tables);
    return { ...metadata, lines: [], rawText: "", sourceTables: tables, warnings: [error.message] };
  }
}

/** Follow the matched text row back to its own word boxes. Comparing the
 * three numeric cells independently prevents a faint digit from being filled
 * by arithmetic or by a clearer adjacent item. */
function receiptPosWeakCells(text: string, layout?: ReceiptLayoutPage) {
  if (!layout?.tokens.some(token => token.confidence !== undefined)) return;
  const key = (value: string) => value.normalize("NFKC").replace(/\s/gu, "");
  const wordsByText = new Map<string, ReturnType<typeof receiptVisualRows>>();
  for (const words of receiptVisualRows(layout.tokens)) {
    const id = key(words.map(word => word.text).join(""));
    const rows = wordsByText.get(id) ?? [];
    rows.push(words);
    wordsByText.set(id, rows);
  }
  const lines = text.split(/\r?\n/u);
  return (printedRow: number) => {
    const raw = lines[printedRow - 1]?.trim();
    if (!raw) return { numbers: [], possibleName: false };
    const parts = raw.split(/\s+/u).map(key), values = parts.slice(-3), weak = new Set<number>();
    if (values.length !== 3) return { numbers: [], possibleName: false };
    let possibleName = false;
    for (const words of wordsByText.get(key(raw)) ?? []) {
      const first = words[0];
      possibleName ||= parts.length === 4 && first && key(first.text) === parts[0] && (first.confidence ?? 100) <= 80;
      let end = words.length;
      for (let index = 2; index >= 0; index--) {
        let candidate = "", missing = false;
        while (end > 0 && candidate.length < values[index].length) {
          const word = words[--end];
          candidate = key(word.text) + candidate;
          missing ||= (word.confidence ?? 100) <= 80;
        }
        if (candidate !== values[index]) break;
        if (missing) weak.add(index);
      }
    }
    return { numbers: [...weak], possibleName,
      figures: layout.posFigures?.filter(cell => cell.valuesRow === printedRow) };
  };
}

/** Compare a positioned table with the printed POS lines from the same page.
 * Two-line retail slips and restaurant payment blocks have distinct semantics. */
function singleReceiptPreview(text: string, table: InventoryEvidenceTable, filename: string, page?: number, titleReads?: ReceiptTitleRead[], layout?: ReceiptLayoutPage) {
  const context = { filename, page: page ?? table.rows[0]?.page, format: "receipt" as const };
  const header = table.rows.find(row => row.row === table.headerRow);
  const roles = header?.cells.map(inventoryEvidenceColumn) ?? [];
  const ordinal = roles.indexOf("ordinal");
  const sameRowNumberedItems = ordinal >= 0 && table.rows.some(row => row.row > header!.row &&
    /^\d{1,8}[.)]?$/u.test(row.cells[ordinal] ?? "") &&
    (!roles.includes("quantity") || ["quantity", "unitPrice", "amount", "supply"].some(field =>
      roles.some((role, index) => role === field && !!row.cells[index]?.trim()))));
  if (sameRowNumberedItems) return parseInventoryEvidenceTables([receiptItemTable(table)], context);
  const numbered = parseNumberedInventoryReceipt(text, context, titleReads, receiptPosWeakCells(text, layout));
  if (numbered) return numbered;
  if (table.headerRow === undefined) return parseInventoryEvidenceText(text, context);
  const positioned = table.rows.some(row => row.visualLine);
  let alternative: InventoryReceiptPreview | null = null;
  if (roles[0] === "name" && roles.every(role => !role || ["name", "quantity", "unitPrice", "amount"].includes(role))) {
    try { alternative = parsePosEvidence(text, context, true); }
    catch (error) {
      // A usable column grid can still describe an item ending in a number.
      // Keep the adjacent-receipt guard when both readings are ambiguous.
      if (!(error instanceof InventoryColumnReviewNeeded || error instanceof InventoryPosBoundaryError) ||
        error.message === overlappingReceiptWarning) throw error;
    }
  }
  if (alternative?.warnings.includes(overlappingReceiptWarning)) return alternative;
  let grid: InventoryReceiptPreview;
  try { grid = parseInventoryEvidenceTables([receiptItemTable(table)], context); }
  catch (error) {
    if (alternative && error instanceof InventoryColumnReviewNeeded && !table.rows.some(row => row.uncertainCells?.length)) return alternative;
    throw error;
  }
  if (!alternative?.evidence) return grid;

  const sameAmounts = alternative.lines.length === grid.lines.length && alternative.lines.every((line, index) => {
    const other = grid.lines[index];
    return line.quantity === other.quantity && line.unitPrice === other.unitPrice && line.evidence?.lineAmount === other.evidence?.lineAmount;
  });
  // On a cropped copy, the grid may assign a total to one slip while the
  // original OCR line still spans both. Leave that unreconciled total for review.
  const ambiguousFooter = alternative.warnings.includes(posReviewWarning) &&
    alternative.evidence.documentAmount === null && grid.evidence?.reconciliation === "unavailable";
  if (sameAmounts && (ambiguousFooter || "orderAmount" in alternative.evidence ||
      alternative.evidence.discountAmount != null && alternative.evidence.documentAmount != null)) {
    // Keep positioned names, isolated rereads and their confidence warnings.
    // The POS footer also reads a horizontal block of tax and discount amounts.
    const warnings = [...new Set([...alternative.warnings, ...grid.lines.flatMap(line => line.evidence?.warnings ?? [])])];
    return { ...grid, evidence: { ...alternative.evidence, warnings }, warnings };
  }
  // Flat OCR text can omit a blank cell. Financial reconciliation cannot fill
  // a column that the positioned source left unreadable.
  if (positioned && grid.lines.some(line => line.evidence?.unconfirmedFields?.length)) return grid;
  const numeric = (result: InventoryReceiptPreview) => result.lines.filter(line => line.quantity !== null && line.unitPrice !== null && line.evidence?.lineAmount != null).length;
  const complete = numeric(grid);
  if (grid.evidence?.reconciliation === "matched" && complete === grid.lines.length) return grid;
  const recovered = numeric(alternative);
  return recovered > complete || recovered === complete && alternative.evidence.reconciliation === "matched" ? alternative : grid;
}

function receiptPreview(text: string, tables: InventoryEvidenceTable[], filename: string, page?: number, layout?: ReceiptLayoutPage): InventoryReceiptPreview {
  const context = { filename, page, format: "receipt" as const };
  let partialWarning = "";
  const preview = withSource(tables, () => {
    if (tables.length === 1) return singleReceiptPreview(text, tables[0], filename, page, layout?.titleReads, layout);
    if (tables.some(table => table.headerRow !== undefined)) {
      // A recognized table on page one must not conceal an unread continuation.
      const recognized = tables.filter(table => table.headerRow !== undefined);
      const parsed = parseInventoryEvidenceTables(recognized.map(receiptItemTable), context);
      const unread = tables.filter(table => !parsed.lines.some(line => line.evidence?.source.sheet === table.sheet));
      if (unread.length) {
        partialWarning = `일부 쪽에서 품목을 읽지 못했습니다. 원문 표의 ${unread.map(table => table.sheet).join(", ")}을 확인하세요.`;
        parsed.warnings.push(partialWarning);
        if (parsed.evidence) {
          parsed.evidence.warnings.push(partialWarning);
          parsed.evidence.reconciliation = "unavailable";
        }
      }
      return parsed;
    }
    if (tables.length > 1) throw new InventoryColumnReviewNeeded("쪽마다 품목 열을 확인하세요. 원문 표에 읽은 모든 쪽을 표시했습니다.");
    return parseInventoryEvidenceText(text, { ...context, page: page ?? tables[0]?.rows[0]?.page });
  });
  const metadata = topReceiptMetadata(tables);
  if (!preview.reference && metadata.reference) preview.reference = metadata.reference;
  if (!preview.vendor && metadata.vendor) preview.vendor = metadata.vendor;
  if (!preview.date && metadata.date) {
    preview.date = metadata.date;
    for (const line of preview.lines) if (!line.acquisitionDate) line.acquisitionDate = metadata.date;
  }
  preview.ocrReview = assessReceiptPreview(preview);
  if (partialWarning) preview.ocrReview.unshift(partialWarning);
  return preview;
}

function previewFromRecognition(recognized: ReceiptDraft, filename: string, page?: number): InventoryReceiptPreview {
  const first = recognized.layoutPages?.[0];
  if (!page && first && recognized.layoutPages?.length === 1 && "statementTable" in first) {
    const table = (first as StatementPage).statementTable;
    const preview = withSource([table], () => parseInventoryEvidenceTables([table], { filename, format: "table" }));
    for (const line of preview.lines) {
      const source = line.evidence?.source;
      if (source) source.region = table.rows.find(row => row.row === source.row)?.region;
    }
    preview.ocrReview = assessReceiptPreview(preview);
    return preview;
  }
  if (!recognized.rawText.trim() && !recognized.layoutPages?.length) {
    const preview = adaptReceiptDraft(recognized);
    preview.ocrReview = assessReceiptPreview(preview);
    return preview;
  }
  const pages = recognized.layoutPages?.flatMap(receiptTablePanels) ?? [];
  const tables = pages.length ? pages.map(positionedReceiptTable) : [receiptTextTable(recognized.rawText, page)];
  const singlePage = pages.length === 1 ? pages[0] : undefined;
  // Source row numbers in titleReads refer to the original page, including
  // leading blank lines. The generic receipt draft trims its text.
  return attachReceiptRowRegions(receiptPreview(singlePage?.text ?? recognized.rawText, tables, filename, page, singlePage), pages);
}

/** A user-selected list of names has no obligation to contain a printed
 * quantity. Leave ambiguous text in the grid for explicit column selection. */
function proposeRegionNames(preview: InventoryReceiptPreview, table: InventoryEvidenceTable, filename: string) {
  if (preview.lines.some(line => line.quantity != null || line.unitPrice != null ||
    line.evidence?.lineAmount != null || line.evidence?.source.sheet)) return;
  const { header, mapping, indices } = suggestedRegionSelection(table);
  if (!indices.length || indices.length > inventoryReceiptLimits.rows) return;
  // One unlabelled cell could be a shop name or a fragment picked for
  // correction. Keep it selectable in the source without creating an item.
  if (!header) {
    const descriptive = indices.filter(i => !/^[A-Z\d._/-]*\d[A-Z\d._/-]*$/iu.test(table.rows[i].cells[mapping.indexOf("name")]));
    if (descriptive.length < 2) return;
  }
  try {
    const lines = mappedReceiptLines(table, mapping, indices, filename, preview.date, table, "preview");
    preview.lines = lines;
    preview.rawText = lines.map(line => line.raw).join("\n");
    preview.warnings = [...new Set(lines.flatMap(line => line.evidence?.warnings ?? []))];
    preview.ocrReview = assessReceiptPreview(preview);
  } catch {
    // Do not lose the editable grid when an inferred column cannot be applied.
  }
}

export type InventoryEvidenceRegionReader = (file: File, region: ReceiptImageRegion, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) => Promise<InventoryReceiptPreview>;
export function createInventoryRegionReader(ocr: Pick<BrowserReceiptOCR, "recognizeRegion">): InventoryEvidenceRegionReader {
  return async (file, region, progress, signal) => {
    const recognized = await ocr.recognizeRegion(file, region, progress, signal);
    check(signal);
    const pages = recognized.layoutPages ?? [];
    const layout = pages[0];
    if (pages.length > 1 || layout && layout.page !== region.page) throw new Error("선택한 쪽과 판독한 쪽이 다릅니다. 범위를 다시 선택하세요.");
    if (layout && receiptTablePanels(layout).length === 2) return previewFromRecognition(recognized, file.name, region.page);
    const positioned = layout?.tokens.length ? selectedReceiptTable(layout) : undefined;
    if (positioned && layout) locateReceiptTableRows(positioned, layout);
    const text = layout ? layout.text ?? positioned?.rows.map(row => row.cells.join("\t")).join("\n") ?? "" : recognized.rawText;
    const printed = receiptTextTable(text, region.page, true);
    const hasText = (source: InventoryEvidenceTable) => source.rows.some(row => row.cells.some(cell => /[\p{L}\p{N}]/u.test(cell)));
    const table = positioned && hasText(positioned) ? positioned : printed;
    if (!hasText(table)) {
      throw new Error("선택한 영역에서 읽을 글자를 찾지 못했습니다. 원본에서 범위를 다시 지정하세요.");
    }
    let preview: InventoryReceiptPreview;
    try {
      preview = receiptPreview(text, [table], file.name, region.page, layout);
      proposeRegionNames(preview, table, file.name);
    } catch (error) {
      // withSource has validated the full crop. Unclassified cells and
      // excess item rows stay available for explicit subset selection.
      if (!(error instanceof InventoryReceiptItemLimitError || error instanceof InventoryPosBoundaryError)) throw error;
      const message = error instanceof InventoryReceiptItemLimitError
        ? "선택 영역의 품목이 100행을 넘습니다. 원문 표에서 이번에 입고할 행을 선택하세요."
        : "선택 영역의 열을 구분하지 못했습니다. 원문 표에서 품명 열과 적용할 행을 지정하세요.";
      return { ...topReceiptMetadata([table]), lines: [], rawText: "", sourceTables: [table], warnings: [message], ocrReview: [message] };
    }
    // Text-based POS parsers count printed lines (including blank lines).
    // If a row was split/merged by the position grid, show its true source
    // on the same numbered text row rather than linking the next item.
    const textRows = preview.lines.flatMap(line => line.evidence && !line.evidence.source.sheet ? [line.evidence.source.row] : []);
    if (layout?.tokens.length && textRows.length) {
      const cells = (source: InventoryEvidenceTable, row: number) =>
        source.rows.find(entry => entry.row === row)?.cells.join("").normalize("NFKC").replace(/\s/gu, "");
      if (textRows.some(row => cells(printed, row) !== cells(table, row))) {
        validateEvidenceSource([printed]);
        preview.sourceTables = [printed];
      }
    }
    return attachReceiptRowRegions(preview, pages);
  };
}

/** All extraction stays in this window. Parsing is a proposal, never a stock write. */
export function createInventoryEvidenceReader(ocr: ReceiptOCRService & Partial<Pick<BrowserReceiptOCR, "compareReceiptCells">>): InventoryEvidenceReader {
  const read: InventoryEvidenceReader = async (file, progress, signal) => {
    check(signal);
    if (!file || file.size < 1 || file.size > receiptOCRLimits.bytes) throw new Error("파일당 20MB 이내의 원본을 선택하세요.");
    const extension = file.name.split(".").pop()?.toLowerCase(); let preview: InventoryReceiptPreview;
    if (extension === "xlsx") {
      progress({ status: "Excel 시트와 날짜·금액 읽기", progress: .1 });
      const bytes = new Uint8Array(await file.arrayBuffer()); check(signal);
      const tables = (await readInventoryWorkbook(bytes, signal)).map(withReceiptHeader);
      preview = withSource(tables, () => parseInventoryEvidenceTables(tables, { filename: file.name }));
      preview.sourceReading = "spreadsheet";
    } else if (extension === "csv") {
      const decoded = decodeFoundationText(new Uint8Array(await file.arrayBuffer()), inventoryReceiptLimits.bytes); check(signal);
      // Spreadsheet exports may be tab-separated even with a .csv suffix.
      const table = withReceiptHeader({ sheet: "", rows: delimitedEvidenceRows(decoded.text, sheetDelimiter(decoded.text)) });
      preview = withSource([table], () => parseInventoryEvidenceTables([table], { filename: file.name, format: "table" }));
      preview.sourceReading = "spreadsheet";
      if (decoded.encoding !== "UTF-8") preview.warnings.push(`${decoded.encoding} 표를 문자 변환해 읽었습니다. 원문과 대조하세요.`);
    } else if (extension === "pdf") {
      const document = await readPdf(file, progress, signal); check(signal);
      const tables = inventoryPdfTables(document.pages);
      const panels = tables ? document.pages : document.pages.flatMap(receiptTablePanels);
      const source = panels.map(positionedReceiptTable);
      if (tables) {
        preview = attachReceiptRowRegions(withSource(source, () => parseInventoryEvidenceTables(tables, {
          filename: file.name, format: "coupang",
        })), document.pages);
        preview.sourceReading = "pdf-text";
      } else if (panels.every((page, index) => page.tokens.length && ((page.text?.length ?? 0) >= 80 || source[index].headerRow !== undefined))) {
        preview = attachReceiptRowRegions(receiptPreview(document.text, source, file.name), panels);
        preview.sourceReading = "pdf-text";
        if (ocr.compareReceiptCells) {
          try {
            await comparePdfNames(preview, file, ocr.compareReceiptCells.bind(ocr), event =>
              progress({ status: event.status, progress: .8 + .19 * event.progress }), signal);
          } catch {
            // Optional raster comparison must not discard the native document.
            check(signal);
          }
        }
      } else {
        const recognized = await ocr.recognize(file, progress, signal); check(signal);
        preview = previewFromRecognition(recognized, file.name);
        preview.sourceReading = "ocr";
      }
    } else if (["png", "jpg", "jpeg", "webp"].includes(extension ?? "")) {
      const recognized = await ocr.recognize(file, progress, signal); check(signal);
      preview = previewFromRecognition(recognized, file.name);
      preview.sourceReading = "ocr";
    } else if (extension === "tsv") throw new Error("TSV 파일은 표 붙여 넣기를 사용하거나 Excel에서 CSV로 저장한 뒤 올려 주세요.");
    else throw new Error("PDF·XLSX·CSV·JPG·PNG·WebP를 선택하세요. XLS·XLSM은 Excel에서 XLSX로 저장한 뒤 올려 주세요.");
    check(signal);
    if (!preview.lines.length && !preview.sourceTables?.some(table => table.rows.length)) throw new Error(
      preview.sourceReading === "spreadsheet" ? "품목 표를 확인하지 못했습니다. 원본을 대조해 표를 붙여 넣거나 수기로 검수 행을 추가하세요." :
        "품목을 확인하지 못했습니다. 품목표를 다시 읽거나 더 선명한 다른 증빙을 확인하세요.");
    progress({ status: preview.lines.length ? "품목·수량·금액 제안을 준비했습니다" : "읽은 원문에서 품목 열을 지정해 주세요", progress: 1 });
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
