import type { InventoryLineEvidence, InventoryReceiptIssue } from "./inventory-receipt";
import { probeLabels, type InspectionLine, type inspectReceipt } from "./receipt-inspection";

export type SheetLine = Pick<InspectionLine, "name" | "spec" | "unit" | "quantity" | "unitPrice" | "reviewOriginal"> & {
  acquisitionDate: string; unitSuggested?: boolean; evidence?: InventoryLineEvidence;
  fromGpt?: boolean; gptCaution?: boolean; gptCalculated?: string;
};
export type SheetInput = {
  fileId: string; filename: string; date: string; vendor: string; reference?: string;
  lines: readonly SheetLine[]; saved: boolean;
  issues: readonly InventoryReceiptIssue[];
  inspection?: Pick<ReturnType<typeof inspectReceipt>, "notices" | "targets">;
};
const fields: Record<InventoryReceiptIssue["field"], string> = {
  lines: "원문 대조", vendor: "거래처", date: "취득일", expiresOn: "소비기한", reference: "증빙 번호",
  name: "물품명", quantity: "수량", unit: "단위", spec: "규격", category: "구분", location: "보관 위치", unitPrice: "단가",
};
const missing = "미기재";
const number = new Intl.NumberFormat("ko-KR");
const value = (text?: string) => text?.trim() || missing;
function integer(text: string, minimum: number, maximum: number): number | null {
  const n = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(n) && n >= minimum && n <= maximum ? n : null;
}
function amountText(raw: string, amount: number | null) {
  if (amount !== null) return number.format(amount);
  return raw.trim() ? "확인 필요" : missing;
}

// Use the same, already authorized draft as the review table. This function
// never reads a file, parses another document or decides whether posting is safe.
// Print only a local document prefix. Omit raw OCR, database IDs and file URLs.
export function receiptReviewSheet(input: SheetInput) {
  const { lines, saved, inspection, issues } = input;
  const notes = new Set<string>(inspection?.notices);
  const flags = lines.map(() => new Set<string>());
  const held = new Set<number>();
  const pendingCalculation = new Set<number>();
  for (const target of inspection?.targets ?? []) {
    const label = probeLabels[target.field];
    if (target.field === "quantity" || target.field === "unitPrice") {
      for (const row of target.heading?.rows ?? [target.row]) pendingCalculation.add(row);
    }
    if (target.heading) {
      notes.add((target.region ? target.region.page + "쪽 " : "") + label + " 열 제목 " + (target.held ? "보류" : "확인 필요"));
      continue;
    }
    if (target.held) held.add(target.row);
    flags[target.row]?.add(label + (target.held ? " 보류" : " 확인"));
  }
  if (!saved) for (const { row, field, message } of issues) {
    if (row === null) notes.add(message);
    else if (field !== "lines" || !inspection) flags[row]?.add(fields[field] + " 확인");
  }
  const rows = lines.map((line, index) => {
    const q = integer(line.quantity, 1, 1_000_000);
    const price = integer(line.unitPrice, 0, 10_000_000_000);
    const caution = line.fromGpt && line.gptCaution;
    const calculated = line.fromGpt && line.gptCalculated && line.unitPrice === line.gptCalculated;
    const pending = pendingCalculation.has(index) || (caution && (q === null || price === null));
    const amount = q === null || price === null || pending ? null : q * price;
    const evidence = line.evidence, source = evidence?.source;
    const original = evidence?.lineAmount;
    const check = flags[index];
    const originalValid = original != null && Number.isSafeInteger(original) && original >= 0;
    if (original != null && !originalValid) check.add("원문 금액 확인");
    if (!line.name.trim()) check.add("물품명 확인");
    if (q === null) check.add("수량 확인");
    if (!line.unit.trim() || !saved && line.unitSuggested) check.add("단위 확인");
    if ((line.unitPrice.trim() || caution) && price === null) check.add("단가 확인");
    if (original == null && (q === null || price === null)) check.add(caution ? "금액 확인" : "금액 미기재");
    if (amount !== null && !Number.isSafeInteger(amount)) check.add("금액 확인");
    else if (amount !== null && originalValid && amount !== original) check.add("원문 금액과 차이");
    if (!source) check.add("원문 위치 없음");
    if (check.has("금액 보류")) check.delete("금액 미기재");
    for (const label of Object.values(probeLabels)) {
      if (check.has(label + " 보류")) check.delete(label + " 확인");
    }
    const changes = (["name", "spec", "quantity", "unit", "unitPrice"] as const).flatMap(field => {
      const from = line.reviewOriginal?.[field];
      if (from == null || from.trim() === line[field].trim()) return [];
      const previous = caution && !from.trim() && (field === "quantity" || field === "unitPrice") ? "미확인" : value(from);
      return [fields[field] + " " + previous + " → " + value(line[field])];
    });
    return {
      position: index + 1,
      source: source ? [source.sheet, source.page && source.page + "쪽", "원문 " + source.row + "행",
        source.printedNumber && "연번 " + source.printedNumber].filter(Boolean).join(" · ") : "미연결",
      code: value(evidence?.productCode), name: value(line.name), spec: value(line.spec),
      quantity: caution && q === null ? "확인 필요" : amountText(line.quantity, q) + (q !== null && line.unit.trim() ? " " + line.unit.trim() : ""),
      price: caution && price === null ? "확인 필요" : amountText(line.unitPrice, price) + (calculated ? " (계산)" : ""),
      total: pending ? "확인 전" : amount === null ? missing : Number.isSafeInteger(amount) ? number.format(amount) : "확인 필요",
      original: original == null ? caution ? "확인 필요" : missing : originalValid ? number.format(original) : "확인 필요",
      date: line.acquisitionDate && line.acquisitionDate !== input.date ? line.acquisitionDate : "",
      check: [...check], changes, held: held.has(index),
    };
  });
  return {
    saved, filename: input.filename, fileRef: input.fileId.match(/^[\da-f]{8}(?=-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$)/iu)?.[0] || "임시",
    date: value(input.date), vendor: value(input.vendor), reference: value(input.reference),
    notes: [...notes], rows, flagged: rows.filter(row => row.check.length).length,
    held: rows.filter(row => row.held).length, changed: rows.filter(row => row.changes.length).length,
  };
}

export type ReceiptSheet = ReturnType<typeof receiptReviewSheet>;
