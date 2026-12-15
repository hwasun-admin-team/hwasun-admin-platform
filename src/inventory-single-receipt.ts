import { inventoryEvidenceColumn, inventoryProposalNotice, missingQuantityNotice, printedReceiptTotal } from "./inventory-evidence-parser";
import { receiptSkuKey } from "./inventory-intake-proposals";
import { isStructuredFile } from "./inventory-intake-readiness";
import type { InventoryReceiptPreview } from "./inventory-receipt";
import { inventoryPackageName } from "./inventory-package-name";
import { incompleteAmountNotice, missingTotalNotice, receiptNameNeedsReview } from "./receipt-review-quality";
import type { InventoryTransaction } from "./smart-inventory-types";
import { printedPackChoice } from "./receipt-review-unit";

export type ReceiptQuestion =
  | { row: number; field: "unit"; options: string[]; original: string }
  | { row: number; field: "quantity" };

type Row = {
  itemId: string; name: string; spec: string; quantity: string; unitPrice: string; unit: string;
  unitConcern?: string; unitSuggested?: boolean; unitFromCatalog?: boolean;
  reviewOriginal?: { spec?: string; unit?: string };
};
const normalize = (text: string) => text.normalize("NFKC").trim().replace(/\s+/gu, " ").toUpperCase();
const referenceKey = (text: string) => normalize(text).replaceAll(" ", "");

// A missing price or an as-yet unlinked item cannot be used to rule out a repeat.
// Keep potentially related receipts in the existing review, even after cancellation.
export function needsHistoryReview(source: Pick<InventoryReceiptPreview, "date" | "vendor" | "reference">,
  transactions: readonly InventoryTransaction[]) {
  const vendor = referenceKey(source.vendor), ref = referenceKey(source.reference);
  return transactions.some(entry => {
    if (entry.entity !== "purchase") return false;
    const previous = entry.record.data;
    if (referenceKey(previous.vendor) !== vendor) return false;
    const other = referenceKey(previous.reference);
    return ref && other ? ref === other : previous.date === source.date;
  });
}

function matchesInteger(text: string, value: number | null) {
  const plain = text.normalize("NFKC").trim();
  return /^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/u.test(plain) &&
    Number.isSafeInteger(value) && Number(plain.replaceAll(",", "")) === value;
}

/**
 * Identify an original grid that can be reviewed on one screen. This never
 * approves a value. The regular receipt validators still run at display and save.
 * In particular an unreadable price is different from a form with no cost fields.
 */
export function singleReceiptFacts(file: Pick<File, "name" | "type">, preview: InventoryReceiptPreview, rows: readonly Row[]) {
  const { evidence, sourceTables, lines } = preview;
  if (!isStructuredFile({ fileName: file.name, fileType: file.type, preview }) || sourceTables?.length !== 1 ||
      !evidence || !preview.vendor.trim() || !preview.date || !lines.length || lines.length !== rows.length ||
      [...preview.warnings, ...evidence.warnings].some(note => note !== inventoryProposalNotice && note !== missingQuantityNotice)) return;
  const table = sourceTables[0];
  // A two-column native PDF (name and quantity) can lack a parser header index.
  // Accept only one literal header, with every column and row accounted for.
  const candidates = table.rows.filter(row => {
    const fields = row.cells.map(inventoryEvidenceColumn);
    return fields.includes("name") && fields.includes("quantity");
  });
  if (candidates.length !== 1) return;
  const header = candidates[0], fields = header.cells.map(inventoryEvidenceColumn);
  if (table.headerRow != null && table.headerRow !== header.row ||
      fields.includes(undefined) || new Set(fields).size !== fields.length ||
      new Set(table.rows.map(row => row.row)).size !== table.rows.length ||
      table.rows.some(row => row.unreadableName || row.uncertainCells?.length || row.nameRoleNeedsReview ||
        Object.keys(row.formulaCells ?? {}).length || Object.keys(row.rereadCells ?? {}).length)) return;
  const noPrices = !fields.some(f => f === "unitPrice" || f === "amount" || f === "supply" || f === "tax");
  if (noPrices) {
    if (evidence.reconciliation !== "unavailable" || evidence.documentAmount != null || evidence.itemAmount != null ||
        evidence.orderAmount != null || evidence.taxAmount != null || evidence.supplyAmount != null ||
        (preview.ocrReview ?? []).some(note => note !== missingTotalNotice && note !== incompleteAmountNotice(lines.length))) return;
  } else if (!fields.includes("unitPrice") || !fields.includes("amount") || evidence.reconciliation !== "matched" ||
      preview.ocrReview?.length || evidence.itemAmount == null || evidence.documentAmount !== evidence.itemAmount) return;
  if (evidence.shippingAmount || evidence.discountAmount ||
      table.rows.some(row => row.row < header.row && row.cells.filter(text => text.trim()).length > 2)) return;
  const body = table.rows.filter(row => row.row > header.row && row.cells.some(text => text.trim()));
  const ids = new Set<string>(), keys = new Set<string>(), codes = new Set<string>();
  let sum = 0;
  let question: ReceiptQuestion | undefined;
  for (const [index, line] of lines.entries()) {
    const source = line.evidence, original = body[index], row = rows[index];
    if (!source || !original || original.row !== source.source.row || original.page !== source.source.page ||
        source.source.filename !== file.name || source.source.sheet && source.source.sheet !== table.sheet ||
        source.source.continuationRows?.length || original.cells.length !== fields.length || !row.name.trim() ||
        Object.values(line.cellSources ?? {}).some(cell => cell.ambiguous || cell.weak || cell.otherReading || cell.header || cell.pdfReads) ||
        receiptNameNeedsReview(row.name, source.warnings, source.productCode)) return;
    const cell = (role: NonNullable<typeof fields[number]>) => (original.cells[fields.indexOf(role)] ?? "").trim();
    const unit = cell("unit");
    if (normalize(inventoryPackageName(cell("name"), cell("spec"))) !== normalize(row.name) ||
        normalize(cell("spec")) !== normalize(row.spec) ||
        source.source.printedNumber && Number(source.source.printedNumber) !== index + 1) return;

    // A genuinely blank count is different from bad digits. Keep the source
    // blank and ask once for what arrived. No cost or pack size can fill it.
    if (preview.sourceReading === "spreadsheet" && noPrices && !question && !cell("quantity") &&
        line.quantity === null && !row.quantity && source.unconfirmedFields?.length === 1 &&
        source.unconfirmedFields[0] === "quantity" && source.warnings.length === 1 && source.warnings[0] === missingQuantityNotice) {
      question = { row: index, field: "quantity" };
    } else if (source.unconfirmedFields?.length || source.warnings.length ||
        !matchesInteger(cell("quantity"), line.quantity) || row.quantity !== String(line.quantity) || (line.quantity ?? 0) < 1) return;

    if (row.unitConcern) {
      const pack = printedPackChoice({ ...row, evidence: source, cellSources: line.cellSources });
      if (question || row.itemId || !pack || preview.sourceReading !== "spreadsheet" || normalize(unit) !== normalize(row.unit) ||
          unit && normalize(unit) === normalize(pack)) return;
      question = { row: index, field: "unit", options: unit ? [unit, pack] : [pack], original: unit };
    } else if (!row.unit.trim() || (unit ? normalize(unit) !== normalize(row.unit) :
        !(row.unitSuggested && row.unit === "개" || row.unitFromCatalog))) return;
    if (noPrices) {
      if (line.unitPrice != null || row.unitPrice !== "" || source.lineAmount != null || source.unitPriceSource !== "missing") return;
    } else {
      if (source.unitPriceSource !== "explicit" || row.unitPrice !== String(line.unitPrice) ||
          !matchesInteger(cell("unitPrice"), line.unitPrice) || !matchesInteger(cell("amount"), source.lineAmount) ||
          line.unitPrice == null || line.quantity == null || line.quantity * line.unitPrice !== source.lineAmount) return;
      sum += source.lineAmount;
      if (!Number.isSafeInteger(sum)) return;
    }
    // A unit change must never merge two previously distinct printed rows.
    const key = receiptSkuKey({ ...row, unit: "" }), code = referenceKey(source.productCode ?? "");
    if (keys.has(key) || row.itemId && ids.has(row.itemId) || code && codes.has(code)) return;
    keys.add(key);
    if (row.itemId) ids.add(row.itemId);
    if (code) codes.add(code);
  }
  const rest = body.slice(lines.length);
  if (noPrices ? rest.length : (sum !== evidence.itemAmount || rest.length !== 1 || printedReceiptTotal(rest[0].cells)?.amount !== sum)) return;
  if (question?.field !== "quantity" && [...preview.warnings, ...evidence.warnings].includes(missingQuantityNotice)) return;
  return { noPrices, question };
}
