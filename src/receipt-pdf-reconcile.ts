import type { InventoryReceiptPreview } from "./inventory-receipt";
import type { GptNotice } from "./receipt-gpt-import";
import { PdfReviewError } from "./receipt-pdf-reader";

const fields = ["quantity", "unit", "unitPrice", "lineAmount"] as const;
const normalized = (text: string) => text.normalize("NFKC").toUpperCase().replace(/\s+/gu, "");

/** Never turn an unresolved local reading into a confirmed value by replacing the table. */
export function reconcilePdfRows(preview: InventoryReceiptPreview, local: InventoryReceiptPreview | null, unread: number,
  heldUnits: ReadonlySet<number> = new Set()) {
  const notices: GptNotice[] = [];
  if (unread) notices.push({ row: null, fields: [], text: "미판독 " + unread + "행 · 다른 증빙 또는 원본을 확인하세요." });
  const used = new Set<number>();
  const oldRows = local?.lines ?? [];
  for (const [index, line] of preview.lines.entries()) {
    const evidence = line.evidence!, position = evidence.source;
    const matches = oldRows.flatMap((old, i) => {
      const at = old.evidence?.source;
      if (used.has(i) || at?.page && at.page !== position.page) return [];
      const sameNumber = at?.printedNumber && position.printedNumber && at.printedNumber === position.printedNumber;
      const sameName = normalized(old.name) === normalized(line.name);
      return sameNumber || sameName || at?.page && at.row === position.row ? [i] : [];
    });
    const byRow = matches.filter(i => oldRows[i].evidence?.source.row === position.row);
    const id = matches.length === 1 ? matches[0] : byRow.length === 1 ? byRow[0] : undefined;
    if (id == null && matches.length) throw new PdfReviewError("result");
    const held = new Set(fields.filter(k => evidence.unconfirmedFields?.includes(k)));
    if (id != null) {
      used.add(id);
      if (heldUnits.has(id)) held.add("unit");
      const old = oldRows[id], previous = old.evidence;
      if (old.name && normalized(old.name) !== normalized(line.name) ||
          old.spec && line.spec && normalized(old.spec) !== normalized(line.spec) ||
          previous?.source.printedNumber && position.printedNumber && previous.source.printedNumber !== position.printedNumber) {
        // A shared location or serial alone does not prove that these are the same item.
        // In particular, never transfer a previous BOX unit to a different product.
        for (const field of fields) held.add(field);
        notices.push({ row: null, fields: [], text: position.page + "쪽 " + position.row + "행 · 처음 읽은 품명·규격·연번을 대조하세요." });
      }
      for (const key of fields) {
        const before = key === "lineAmount" ? previous?.lineAmount : old[key];
        const next = key === "lineAmount" ? evidence.lineAmount : line[key];
        if (key === "unit" && old.unitSuggested) continue;
        if (previous?.unconfirmedFields?.includes(key) ||
            (before != null && before !== "" && next != null && next !== "" && normalized(String(before)) !== normalized(String(next)))) {
          held.add(key);
        }
      }
      if (!held.has("unit") && !line.unit && old.unit && !old.unitSuggested) line.unit = old.unit;
    }
    if (held.size) {
      if (held.has("quantity")) line.quantity = null;
      if (held.has("unitPrice")) { line.unitPrice = null; evidence.unitPriceSource = "missing"; }
      if (held.has("lineAmount")) evidence.lineAmount = null;
      if (held.has("unit")) line.unit = "";
      evidence.unconfirmedFields = [...held];
      notices.push({ row: index + 1, fields: [...held],
        text: position.page + "쪽 " + position.row + "행 · 흐리거나 판독값이 달라 확인이 필요합니다." });
    }
  }
  if (oldRows.some((row, index) => !used.has(index) && row.name.trim()))
    notices.push({ row: null, fields: [], text: "처음 읽은 품목 중 일치하지 않는 행이 있습니다. 보관한 검수표와 대조하세요." });
  return notices;
}
