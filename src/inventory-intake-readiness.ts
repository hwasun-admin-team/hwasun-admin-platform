import { inventoryEvidenceColumn, inventoryProposalNotice, isEvidenceFooterLabel } from "./inventory-evidence-parser";
import { receiptSkuKey } from "./inventory-intake-proposals";
import { validateInventoryReceiptPreview, type InventoryLineEvidence, type InventoryReceiptIssue, type InventoryReceiptPreview } from "./inventory-receipt";
import type { InventoryTransaction } from "./smart-inventory-types";
import { assessReceiptPreview } from "./receipt-review-quality";

type PreparedRow = {
  itemId: string; name: string; spec: string; unit: string;
  quantity: string; unitPrice: string; evidence?: InventoryLineEvidence;
};

type IntakeReviewInput = {
  fileName: string; fileType?: string; documentCount: number; alreadyRecorded: boolean | undefined;
  preview: InventoryReceiptPreview; rows: readonly PreparedRow[]; issues: readonly InventoryReceiptIssue[];
};

/** A matching receipt stays editable for review, including a previously cancelled purchase. */
export function matchesRecordedIntake(preview: InventoryReceiptPreview, rows: readonly PreparedRow[], transactions: readonly InventoryTransaction[]) {
  const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/gu, "").toUpperCase();
  const vendor = normalize(preview.vendor), reference = normalize(preview.reference);
  if (!vendor || !preview.date) return false;
  const known = new Map(rows.map(row => [row.itemId, row]));
  const complete = rows.length > 0 && known.size === rows.length && rows.every(row => row.itemId && row.quantity.trim() && row.unitPrice.trim());
  return transactions.some(entry => {
    if (entry.entity !== "purchase") return false;
    const purchase = entry.record.data;
    if (purchase.date !== preview.date || normalize(purchase.vendor) !== vendor) return false;
    if (reference && reference === normalize(purchase.reference)) return true;
    if (!complete || purchase.lines.length !== rows.length || new Set(purchase.lines.map(line => line.itemId)).size !== rows.length) return false;
    return purchase.lines.every((line, index) => {
      const row = known.get(line.itemId);
      return row && entry.priceKnown[index] === true && Number(row.quantity) === line.quantity && Number(row.unitPrice) === line.unitPrice;
    });
  });
}

export function isStructuredFile({ fileName, fileType, preview }: Pick<IntakeReviewInput, "fileName" | "fileType" | "preview">) {
  const extension = fileName.split(".").pop()?.toLowerCase();
  const mime = fileType?.split(";")[0].trim().toLowerCase();
  const generic = !mime || mime === "application/octet-stream";
  if (preview.sourceReading === "pdf-text") return extension === "pdf" && (generic || mime === "application/pdf");
  if (preview.sourceReading !== "spreadsheet") return false;
  if (extension === "csv") return generic || ["text/csv", "text/plain", "application/csv", "application/vnd.ms-excel"].includes(mime);
  return extension === "xlsx" && (generic || mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

/** Convenience navigation after a full file read. This decision never confirms or writes a receipt. */
export function canSimplifyIntakeReview(input: IntakeReviewInput): boolean {
  const { preview, rows } = input;
  const evidence = preview.evidence;
  if (input.documentCount !== 1 || input.alreadyRecorded !== false || input.issues.length || !isStructuredFile(input) || !preview.vendor.trim() ||
      preview.sourceTables?.length !== 1 || rows.length !== preview.lines.length || !evidence ||
      evidence.reconciliation !== "matched" || evidence.documentAmount == null || evidence.itemAmount == null ||
      preview.ocrReview?.length || assessReceiptPreview(preview).length) return false;

  // Existing stock can provide the classification. All other original values and the prepared draft must validate.
  if (validateInventoryReceiptPreview(preview).some(issue => issue.field !== "category") ||
      [...preview.warnings, ...evidence.warnings].some(warning => warning !== inventoryProposalNotice)) return false;

  const table = preview.sourceTables[0];
  const header = table.rows.find(row => row.row === table.headerRow);
  if (!header) return false;
  const columns = header.cells.map(inventoryEvidenceColumn);
  if (!["name", "quantity", "unitPrice", "amount"].every(role => columns.some(column => column === role))) return false;
  const sourceRows = new Map(table.rows.map(row => [row.row, row]));
  if (sourceRows.size !== table.rows.length || table.rows.some(row => row.unreadableName || row.uncertainCells?.length ||
      Object.keys(row.formulaCells ?? {}).length || Object.keys(row.rereadCells ?? {}).length)) return false;

  const itemIds = new Set<string>(), keys = new Set<string>(), codes = new Set<string>(), usedRows = new Set<number>();
  for (const [index, line] of preview.lines.entries()) {
    const row = rows[index], original = line.evidence;
    if (!original || original.unitPriceSource !== "explicit" || original.warnings.length ||
        original.source.filename !== input.fileName || (original.source.sheet ?? "") !== table.sheet) return false;
    const source = sourceRows.get(original.source.row), code = original.productCode?.trim().toUpperCase();
    const key = receiptSkuKey(line);
    if (!source || source.row <= header.row || source.page !== original.source.page || usedRows.has(source.row) ||
        !row.itemId.trim() || itemIds.has(row.itemId) || keys.has(key) || (code && codes.has(code)) ||
        key !== receiptSkuKey(row) || String(line.quantity) !== row.quantity || String(line.unitPrice) !== row.unitPrice) return false;
    usedRows.add(source.row);
    itemIds.add(row.itemId);
    keys.add(key);
    if (code) codes.add(code);
  }

  // An unlinked printed row, even with a blank name or a zero amount, still needs a human decision.
  return table.rows.every(row => row.row <= header.row || usedRows.has(row.row) ||
    !row.cells.some(cell => cell.trim()) || isEvidenceFooterLabel(row.cells.find(cell => cell.trim()) ?? ""));
}
