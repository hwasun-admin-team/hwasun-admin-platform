import type { InventoryReceiptPreview } from "./inventory-receipt";
import { printedKey, probeText, receiptProbeLimit, samePrintedRow, unsupportedGlyph,
  type ReceiptProbeReader } from "./receipt-inspection";
import type { ReceiptOCRProgress } from "./operations-types";

/** A damaged PDF character map may substitute a radical for a word separator.
 * Preserve the native text and amounts. Accept only a substitution of spaces
 * within an unambiguous title, supported by BOTH views of its original pixels.
 * Every proposed title still requires explicit human confirmation. */
export async function comparePdfNames(preview: InventoryReceiptPreview, file: File,
  read: ReceiptProbeReader, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) {
  const lines = preview.lines;
  const group = lines.flatMap((line, index) => {
    const evidence = line.evidence;
    if (!evidence) return [];
    const source = evidence.source;
    const cell = line.cellSources?.name, ordinal = line.cellSources?.ordinal, quantity = line.cellSources?.quantity;
    if (!source.page || !source.printedNumber || source.continuationRows?.length ||
        !cell || cell.raw !== line.name || !unsupportedGlyph(cell.raw) || cell.region.page !== source.page ||
        !samePrintedRow(source.region, cell.region) || !ordinal || !quantity || !line.quantity ||
        [cell, ordinal, quantity].some(c => c.ambiguous || c.header || c.otherReading || c.weak || c.region.page !== source.page) ||
        ordinal.raw.replace(/[.)]$/u, "") !== source.printedNumber ||
        probeText("quantity", quantity.raw) !== String(line.quantity)) return [];
    const n = printedKey(source.printedNumber);
    if (lines.some(other => {
      const next = other.evidence?.source;
      return other !== line && next && next.page === source.page &&
        (printedKey(next.printedNumber ?? "") === n || samePrintedRow(next.region, source.region));
    })) return [];
    return [{ id: [source.page, n, index].join("/"), cell, line, evidence }];
  }).slice(0, receiptProbeLimit);
  if (!group.length || signal?.aborted) return;
  const results = await read(file, group.map(({ id, cell }) => ({ id, region: cell.region })), progress, signal);
  if (signal?.aborted) return;
  for (const { id, cell, line, evidence } of group) {
    const hits = results.filter(r => r.id === id);
    if (hits.length !== 1 || hits[0].reads.length !== 2) continue;
    const { reads } = hits[0];
    if (!["6", "7"].every(mode => reads.some(r => r.mode === mode))) continue;
    cell.pdfReads = reads;
    const proposed = probeText("name", reads[0].raw);
    if (!proposed || !reads.every(r => r.clear && probeText("name", r.raw) === proposed)) continue;
    const spaced = cell.raw.replace(/(?<=[가-힣])[\u2E80-\u2FDF\uE000-\uF8FF\uFFFD](?=[가-힣])/gu, " ");
    if (unsupportedGlyph(spaced) || proposed !== spaced) continue;
    cell.pdfTitle = proposed;
    line.name = proposed;
    evidence.warnings.push("품명 글자 확인 필요. PDF 글자와 원본에서 두 번 읽은 띄어쓰기를 대조하세요.");
  }
}
