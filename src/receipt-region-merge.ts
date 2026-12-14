import type { InventoryReceiptLine } from "./inventory-receipt";
import type { ReceiptImageRegion } from "./receipt-image";
import { printedKey, probeText, samePrintedRow, type InspectionLine } from "./receipt-inspection";

const clean = (text: string) => text.normalize("NFKC").replace(/\s+/gu, "").toUpperCase();
const fields = ["name", "spec", "unit", "quantity", "unitPrice"] as const;

/** Compare within one file. IDs from the stock catalogue are never used to
 * identify a printed row. The same product may occur more than once. */
function overlaps(a: InventoryReceiptLine | InspectionLine, b: InventoryReceiptLine | InspectionLine) {
  const x = a.evidence?.source, y = b.evidence?.source;
  if (x?.page && y?.page && x.page !== y.page) return false;
  if (samePrintedRow(x?.region, y?.region)) return true;
  if (x?.printedNumber && y?.printedNumber) return printedKey(x.printedNumber) === printedKey(y.printedNumber);
  if (x?.region && y?.region) return false;
  if (x?.page && x.page === y?.page && x.sheet === y.sheet && x.row === y.row && x.sheet) {
    // A cropped table restarts at row one. Do not use a relative index by itself.
    if (a.evidence?.productCode && a.evidence?.productCode === b.evidence?.productCode) return true;
  }
  return !!a.name && clean(a.name) === clean(b.name);
}

export function receiptMergePlan(current: readonly InspectionLine[], proposed: readonly InventoryReceiptLine[]) {
  const additions: number[] = [];
  const overlapsFound: { next: number; previous: number[]; changed: (typeof fields)[number][]; repeated: boolean }[] = [];
  for (const [next, line] of proposed.entries()) {
    const previous = current.flatMap((old, index) => overlaps(old, line) ? [index] : []);
    const repeated = proposed.slice(0, next).some(other => {
      const a = other.evidence?.source, b = line.evidence?.source;
      // Rows from this one selection share the same frame of reference.
      // Identical titles can be different purchases even without coordinates.
      if (a?.sheet && a.sheet === b?.sheet && a.page === b.page && a.row !== b.row &&
          !(a.printedNumber && b.printedNumber) && !(a.region && b.region)) return false;
      return overlaps(other, line);
    });
    if (!previous.length && !repeated) { additions.push(next); continue; }
    const changed = fields.filter(field => previous.some(i => {
      const a = String(current[i][field] ?? ""), b = String(line[field] ?? "");
      return clean(a) !== clean(b);
    }));
    overlapsFound.push({ next, previous, changed, repeated });
  }
  return { additions, overlaps: overlapsFound };
}

/** Insert only into a demonstrated page or ordinal gap. Preserve the relative
 * order of every existing row and keep user-entered rows in place. */
export function mergeReceiptRows<T extends InspectionLine>(current: readonly T[], additions: readonly T[]) {
  const result = current.slice();
  for (const line of additions) {
    const next = line.evidence?.source;
    let before = -1;
    if (next?.page) {
      const onPage = result.filter(other => other.evidence?.source.page === next.page);
      const ascending = onPage.every((other, index) => {
        const value = Number(other.evidence?.source.printedNumber);
        return Number.isSafeInteger(value) && (!index || value > Number(onPage[index - 1].evidence?.source.printedNumber));
      });
      before = result.findIndex(other => {
        const old = other.evidence?.source;
        return !!old?.page && (old.page > next.page! || old.page === next.page && ascending &&
          !!next.printedNumber && Number(old.printedNumber) > Number(next.printedNumber));
      });
    }
    if (before < 0) result.push(line);
    else result.splice(before, 0, line);
  }
  return result;
}

/** Attach a conflicting reading as a choice, never as a stock value. A single
 * overlapping row and a literal cell from the same physical row are required.
 * Preserve explicit edits, prior decisions and any independent earlier probe. */
export function tableReadings(current: readonly InspectionLine[], proposed: readonly InventoryReceiptLine[],
  plan: ReturnType<typeof receiptMergePlan>) {
  const suggestions: { row: number; field: (typeof fields)[number]; reading: { region: ReceiptImageRegion; raw: string } }[] = [];
  for (const { next, previous, changed, repeated } of plan.overlaps) {
    if (repeated || previous.length !== 1 || !changed.length) continue;
    const row = previous[0], old = current[row], incoming = proposed[next];
    if (plan.overlaps.some(match => match.next !== next && match.previous.includes(row))) continue;
    const a = old.evidence?.source, b = incoming.evidence?.source;
    if (!a?.page || a.page !== b?.page || !samePrintedRow(a.region, b.region) ||
        a.printedNumber && b.printedNumber && printedKey(a.printedNumber) !== printedKey(b.printedNumber)) continue;
    for (const field of changed) {
      const cell = incoming.cellSources?.[field];
      if (!cell?.raw || cell.region.page !== a.page || cell.weak || cell.ambiguous || cell.header || cell.otherReading ||
          field === "unit" && incoming.unitSuggested || field === "unitPrice" && incoming.evidence?.unitPriceSource !== "explicit") continue;
      if (!old.reviewOriginal || old.reviewOriginal[field] !== old[field] || old.inspection?.[field] ||
          old.tableChoices?.[field] || old.itemId && (field === "name" || field === "spec" || field === "unit") ||
          old.specNotPrinted && field === "spec" || old.checkedCells?.[field === "unit" || field === "unitPrice" ? "quantity" : field]) continue;
      const value = probeText(field, cell.raw);
      if (!value || clean(value) !== clean(String(incoming[field] ?? "")) || clean(value) === clean(old[field])) continue;
      suggestions.push({ row, field, reading: { raw: value, region: cell.region } });
    }
  }
  return suggestions;
}
