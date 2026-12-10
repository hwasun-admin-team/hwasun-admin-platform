import { inventoryReceiptLimits, type InventoryReceiptLine, type InventoryReceiptPreview } from "./inventory-receipt";
import type { InventoryEvidenceTable } from "./inventory-evidence-parser";
import { recallReceiptLayout, receiptLayoutKey, type ReceiptLayoutScope } from "./receipt-layout-memory";
import { mappedReceiptLines, receiptSourceHeader, receiptSourceWidth, sourceRowIsProtected, suggestedReceiptRows } from "./receipt-source-selection";
import { assessReceiptPreview } from "./receipt-review-quality";

function sourceRow(line: InventoryReceiptLine): string | undefined {
  const source = line.evidence?.source;
  if (source) return JSON.stringify([source.sheet, source.page, source.row]);
}

function confirmedHeader(table: InventoryEvidenceTable, vendor: string, scope: ReceiptLayoutScope) {
  const header = receiptSourceHeader(table);
  if (!header) return;
  const width = receiptSourceWidth(table);
  const key = receiptLayoutKey(scope, vendor, header.cells, width);
  const mapping = recallReceiptLayout(key);
  if (!mapping) return;
  // Reordered quantity and price still multiply to the same total. Require
  // every printed item heading on this sheet to describe the same columns.
  for (const row of table.rows) {
    if (row !== header && receiptSourceHeader({ sheet: table.sheet, rows: [row] }) &&
        receiptLayoutKey(scope, vendor, row.cells, width) !== key) return;
  }
  return { header, mapping };
}

/** Used once when a fresh document becomes a draft. Ambiguous matches stay in manual review. */
export function applyKnownReceiptLayout(preview: InventoryReceiptPreview, scope: ReceiptLayoutScope | null, filename = ""): InventoryReceiptPreview {
  if (!scope || !preview.vendor || !preview.sourceTables?.length) return preview;
  // A remembered column order cannot recover unreadable characters.
  if (preview.lines.some(line => line.evidence?.unconfirmedFields?.length) ||
      (preview.sourceReading === "ocr" && !preview.lines.length &&
        preview.sourceTables.some(table => table.rows.some(row => row.uncertainCells?.length)))) return preview;
  const lines: InventoryReceiptLine[] = [];
  for (const table of preview.sourceTables) {
    const match = confirmedHeader(table, preview.vendor, scope);
    if (!match) return preview;
    const { header, mapping } = match;
    const selected = suggestedReceiptRows(table, mapping, header);
    if (!selected.length || lines.length + selected.length > inventoryReceiptLimits.rows) return preview;
    // A missing quantity, wrapped name, or second body after a footer needs a human decision.
    const selectedSet = new Set(selected);
    const headerIndex = table.rows.indexOf(header);
    const ambiguous = table.rows.some((row, index) =>
      index > headerIndex && !selectedSet.has(index) && !sourceRowIsProtected(row, header, mapping) &&
      mapping.some((field, col) => field && row.cells[col]?.trim()));
    if (ambiguous) return preview;
    try {
      lines.push(...mappedReceiptLines(table, mapping, selected, filename, preview.date));
    } catch {
      return preview;
    }
  }

  const bySource = new Map(lines.map(line => [sourceRow(line), line]));
  if (bySource.size !== lines.length || bySource.has(undefined)) return preview;
  if (new Set(preview.lines.map(sourceRow)).size !== preview.lines.length) return preview;
  let sameAmounts = lines.length === preview.lines.length;
  for (const previous of preview.lines) {
    const corresponding = bySource.get(sourceRow(previous));
    if (!corresponding) return preview;
    if (previous.acquisitionDate) corresponding.acquisitionDate = previous.acquisitionDate;
    if (previous.categorySource === "explicit") {
      corresponding.category = previous.category;
      corresponding.categorySource = "explicit";
      corresponding.categoryReason = previous.categoryReason;
    }
    if (previous.quantity === corresponding.quantity && previous.unitPrice === corresponding.unitPrice &&
        previous.evidence && corresponding.evidence && previous.evidence.lineAmount === corresponding.evidence.lineAmount) {
      corresponding.evidence = {
        ...previous.evidence, productCode: corresponding.evidence.productCode,
        warnings: [...new Set([...previous.evidence.warnings, ...corresponding.evidence.warnings])],
      };
    } else {
      sameAmounts = false;
    }
  }
  const warning = "같은 거래처에서 확인한 열 순서로 품목을 읽었습니다. 원본과 대조한 뒤 입고를 확정하세요.";
  const result: InventoryReceiptPreview = { ...preview, lines, warnings: [...new Set([...preview.warnings, warning])] };
  if (result.evidence && !sameAmounts) {
    const amounts = lines.map(line => line.evidence?.lineAmount ?? null);
    const itemAmount = amounts.every((amount): amount is number => amount !== null) ? amounts.reduce((sum, amount) => sum + amount, 0) : null;
    result.evidence = { ...result.evidence, itemAmount, reconciliation: "unavailable" };
  }
  if (preview.ocrReview) result.ocrReview = assessReceiptPreview(result);
  return result;
}
