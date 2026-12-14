import type { InventoryLineEvidence, ReceiptCellSources, ReceiptProbeField } from "./inventory-receipt";
import type { ReceiptImageRegion } from "./receipt-image";
import type { ReceiptOCRProgress } from "./operations-types";
import type { ReceiptCellException } from "./receipt-review-quality";

export const receiptProbeLimit = 8;

// A decision removes a cell from the queue. Don't start a fresh worker for
// one extra cell at each tap while the current batch is still being reviewed.
// Jumping to an unread cell, or explicitly asking for more, loads its batch.
export function receiptProbeBatch<T>(eligible: readonly T[], unread: readonly T[], current: T | undefined, more: boolean): T[] {
  const index = current === undefined ? -1 : unread.indexOf(current);
  if (index < 0 && unread.length < eligible.length && !more) return [];
  const next = unread.slice(0, receiptProbeLimit);
  if (index >= receiptProbeLimit) next.splice(receiptProbeLimit - 1, 1, unread[index]);
  return next;
}
export type ReceiptProbe = { id: string; region: ReceiptImageRegion; shortTitle?: boolean };
export type ReceiptProbeReading = {
  id: string;
  reads: { mode: "6" | "7"; raw: string; clear: boolean }[];
  sizes?: { mode: "7" | "13"; scale: 1 | .75 | .5; raw: string; clear: boolean }[];
};
export type ReceiptProbeReader = (file: File, requests: readonly ReceiptProbe[],
  progress: (progress: ReceiptOCRProgress) => void, signal?: AbortSignal) => Promise<ReceiptProbeReading[]>;

export type InspectionLine = {
  key: string; itemId: string; name: string; spec: string; unit: string; quantity: string; unitPrice: string;
  evidence?: InventoryLineEvidence; cellSources?: ReceiptCellSources;
  reviewOriginal?: { name: string; spec: string; quantity?: string; unitPrice?: string; amount?: string; unit?: string };
  specNotPrinted?: boolean;
  checkedCells?: Partial<Record<"name" | "spec" | "quantity", string>>;
  tableChoices?: Partial<Record<ReceiptProbeField, { region: ReceiptImageRegion; raw: string }>>;
  headers?: Partial<Record<ReceiptProbeField, { signature: string; held: boolean }>>;
  inspection?: Partial<Record<ReceiptProbeField, { stamp: string; choice: "keep" | "hold" }>>;
};
export type ReviewTarget = {
  heading?: { signature: string; rows: number[] };
  id: string; key: string; row: number; field: ReceiptProbeField; reason: string; value: string;
  source?: ReceiptImageRegion; region?: ReceiptImageRegion; stamp: string; held: boolean;
  pdfReads?: ReceiptProbeReading["reads"]; pdfTitle?: string;
  printedInitial?: boolean; shortTitle?: boolean; titleShape?: boolean;
  badGlyph?: boolean; raw: string; tableReading?: string; otherReading?: string; otherWeak?: boolean; ambiguous: boolean; fixed: boolean; originalNumber?: string;
};
export const probeLabels: Record<ReceiptProbeField, string> = {
  name: "물품명", spec: "규격", quantity: "수량", unitPrice: "단가", unit: "단위", amount: "금액", ordinal: "원문 연번",
};
const fields = Object.keys(probeLabels) as ReceiptProbeField[];
// A malformed font map can turn a Korean word separator into a radical.
export const unsupportedGlyph = (text: string) => /[\u2E80-\u2FDF\uE000-\uF8FF\uFFFD]/u.test(text);
// Keep the exact spelling in evidence. Compare only the numeric part for duplicate checks.
export const printedKey = (value: string) => value.replace(/^0+(?=\d)/u, "");
const printed = (line: InspectionLine) => line.evidence?.source.printedNumber;
export const probeValue = (line: InspectionLine, field: ReceiptProbeField) => field === "amount" ?
  String(line.evidence?.lineAmount ?? "") : field === "ordinal" ? printed(line) ?? "" : line[field];
export function inspectionStamp(line: InspectionLine, field: ReceiptProbeField) {
  // Confirming that a whole receipt has no specification column does not
  // edit a previously reviewed name. A printed, uncertain or edited spec
  // still invalidates the linked review, as does a changed source or item.
  const absentSpec = !line.spec && !line.reviewOriginal?.spec && !line.cellSources?.spec &&
    !line.tableChoices?.spec && !line.evidence?.unconfirmedFields?.includes("spec");
  const group = field === "name" || field === "spec" ?
    [line.name, line.spec, field === "name" && absentSpec ? undefined : line.specNotPrinted] :
    field === "ordinal" ? printed(line) : [
      line.quantity, line.unitPrice, line.evidence?.lineAmount,
      // A missing unit is supplied at the physical stock check. It did not
      // participate in an earlier comparison of the printed money cells.
      field === "unit" || field === "quantity" || line.reviewOriginal?.unit || line.cellSources?.unit?.raw ? line.unit : undefined,
    ];
  return JSON.stringify([line.key, field, line.itemId, group, line.cellSources?.[field], line.tableChoices?.[field], line.evidence?.source]);
}

/** A common location is evidence of a possible duplicate, never authority to discard one.
 * Intersect in both axes so that adjacent panels with matching baselines stay separate. */
export function samePrintedRow(a?: ReceiptImageRegion, b?: ReceiptImageRegion) {
  if (!a || !b || a.page !== b.page) return false;
  const overlap = (left: number, size: number, other: number, width: number) =>
    Math.min(left + size, other + width) - Math.max(left, other) > .55 * Math.min(size, width);
  return overlap(a.x, a.width, b.x, b.width) && overlap(a.y, a.height, b.y, b.height);
}

export function inspectReceipt(lines: readonly InspectionLine[],
  exceptions: readonly { row: number; issue: ReceiptCellException }[], warnings: readonly string[] = []) {
  const targets: ReviewTarget[] = [];
  const headings = new Map<string, ReviewTarget>();
  const notices = new Set<string>();
  const flagged = new Set<number>();
  let skipped = 0;
  const byRow = new Map<number, Map<ReceiptProbeField, string>>();
  for (const { row, issue } of exceptions) {
    const m = byRow.get(row) ?? new Map();
    m.set(issue.field, issue.reason);
    byRow.set(row, m);
  }
  const printedIds = new Set<string>();
  for (const [row, line] of lines.entries()) {
    const source = line.evidence?.source, prior = lines[row - 1]?.evidence?.source;
    const n = source?.printedNumber, before = prior?.printedNumber;
    const anotherPage = source?.page !== prior?.page;
    if (source && n) {
      const id = [source.page, printedKey(n)].join("/");
      if (printedIds.has(id)) {
        flagged.add(row);
        notices.add("원문 연번 " + n + " 중복 · 두 위치를 대조하세요.");
      } else if (row === 0 && Number(n) > 1 && Number.isSafeInteger(Number(n))) {
        notices.add("원문 " + n + "번부터 읽혔습니다. 앞쪽에 다른 품목이 있는지 확인하세요.");
        flagged.add(row);
      } else if (before && !(anotherPage && Number(n) === 1)) {
        const delta = Number(n) - Number(before);
        if (delta > 1) {
          const first = Number(before) + 1;
          notices.add("원문 연번 " + first + (delta > 2 ? "–" + (Number(n) - 1) : "") + " 누락 가능 · " + before + "번과 " + n + "번 사이");
          flagged.add(row);
          skipped += delta - 1;
        } else if (delta < 1) {
          notices.add("원문 연번 순서 확인 · " + before + "번 다음 " + n + "번");
          flagged.add(row);
        }
      }
      printedIds.add(id);
    }
    if (source?.region && lines.slice(0, row).some(previous => samePrintedRow(source.region, previous.evidence?.source.region))) {
      notices.add((row + 1) + "행이 앞서 읽은 위치와 겹칩니다.");
      flagged.add(row);
    }
    const issues = byRow.get(row);
    for (const field of fields) {
      const cell = line.cellSources?.[field];
      const value = probeValue(line, field);
      if (cell?.header && cell.raw) {
        const { region, raw } = cell.header;
        const signature = JSON.stringify([field, raw, region]);
        const decision = line.headers?.[field];
        if (decision?.signature !== signature || decision.held) {
          const entry = headings.get(signature);
          if (entry?.heading) entry.heading.rows.push(row);
          else headings.set(signature, { id: line.key + "/heading/" + field, key: line.key, row, field, region,
            raw, value: raw, stamp: signature, fixed: false, ambiguous: false,
            reason: "이 열 제목이 흐립니다. 열 제목만 확인하며 개별 수치와 실수령 확인은 별도입니다.",
            held: decision?.signature === signature && decision.held, heading: { signature, rows: [row] } });
        }
      }
      const stamp = inspectionStamp(line, field);
      const decision = line.inspection?.[field];
      const held = decision?.choice === "hold";
      const exception = issues?.get(field);
      if (!held && !exception && decision?.stamp === stamp) continue;
      if (field === "spec" && line.specNotPrinted && !held) continue;
      const original = field === "ordinal" ? undefined : line.reviewOriginal?.[field];
      const badGlyph = (field === "name" || field === "spec") && unsupportedGlyph(value);
      if (!badGlyph && !exception && !held && original !== undefined && original !== value) continue;
      let reason = exception;
      if (!reason && cell?.ambiguous && cell.raw) reason = "열 경계나 제목이 불명확합니다.";
      if (!reason && field === "name" && value && line.evidence?.unconfirmedFields?.includes("name")) {
        reason = "흐리게 읽힌 물품명입니다. 원본과 대조하세요.";
      }
      if (!reason && cell?.weak && cell.raw) reason = "이 칸이 흐리게 읽혔습니다.";
      if (!reason && cell && !value && (field === "name" || field === "quantity" || cell.raw)) {
        reason = "해당 칸의 값을 판독하지 못했습니다.";
      }
      if (field === "quantity" && !value) reason = "원본 수량이 불명확합니다. 실수령 수량을 따로 확인하세요.";
      if (field === "name" && !value) reason = "물품명이 비어 있습니다.";
      if (field === "quantity" && line.evidence?.warnings.some(w => w.startsWith("원문 단가×수량과"))) {
        reason = "수량과 단가를 곱한 값이 원문 금액과 다릅니다.";
      }
      if (cell?.otherReading) reason = (field === "unitPrice" || field === "amount") && cell.weak
        ? "금액을 두 방식으로 다시 읽었습니다. 원문의 숫자와 쉼표를 대조하세요."
        : "원본과 명암 보정 후 읽은 값이 다릅니다.";
      const table = line.tableChoices?.[field];
      if (table) reason = value ? "기존 값과 새 표가 다릅니다. 원본과 대조하세요." : "새 표에서 빈칸의 후보를 찾았습니다.";
      const pdf = !table && field === "name" && cell?.pdfReads &&
        (!badGlyph || cell.raw === value) ? cell : undefined;
      if (pdf?.pdfTitle === value && value) reason = "PDF 글자와 두 번 읽은 원본의 띄어쓰기를 대조하세요.";
      if (badGlyph) reason = "문자 정보가 깨져 있습니다. 원본 그림과 다시 읽은 후보를 대조하세요.";
      const shortTitle = !!(field === "name" && !value && !line.spec && !table && !source?.sheet && n &&
        line.evidence?.productCode && cell?.region && !cell.ambiguous && !cell.otherReading && !badGlyph && !pdf &&
        cell.weak && /^[A-Za-z]?$/u.test(cell.raw));
      const printedInitial = shortTitle && !!cell?.raw;
      const titleShape = field === "name" && line.evidence?.warnings.some(w => w.startsWith("품명 글자 확인 필요. 글자"));
      if (printedInitial) reason = "영문 한 글자로 읽혔습니다. 한글과 혼동하지 않았는지 확인하세요.";
      if (!reason && !held) continue;
      flagged.add(row);
      targets.push({ key: line.key, id: line.key + "/" + field, row, field, reason: reason ?? "검수 보류",
        pdfReads: pdf?.pdfReads, pdfTitle: pdf?.pdfTitle, printedInitial, shortTitle, titleShape,
        source: source?.region, region: table?.region ?? cell?.region, tableReading: table?.raw, stamp, held, value, badGlyph, raw: badGlyph || cell?.ambiguous ? "" : cell?.raw ?? "",
        otherReading: cell?.ambiguous ? undefined : cell?.otherReading, otherWeak: cell?.otherWeak, ambiguous: !table && !!cell?.ambiguous, originalNumber: n, fixed: field === "ordinal" ||
          !!line.itemId && (field === "name" || field === "spec" || field === "unit") });
    }
  }
  const overlaps = warnings.some(w => /겹치|여러 장|전표 두 장|여러 개의 전표/u.test(w));
  if (overlaps) notices.add("여러 전표가 겹칠 수 있습니다. 한 장의 표만 선택하세요.");
  const needTable = !lines.length || overlaps || (flagged.size + skipped) * 2 >= lines.length + skipped;
  for (const entry of headings.values()) {
    entry.stamp = JSON.stringify([entry.heading!.signature, entry.heading!.rows.map(index => lines[index].key)]);
    targets.push(entry);
  }
  return { targets, notices: [...notices], count: flagged.size, headingCount: headings.size, needTable };
}

/** Reject payment metadata, isolated codes, unsafe formulas and ambiguous numbers.
 * A quantity must appear literally in that cell. Never derive it from costs. */
export function probeText(field: ReceiptProbeField, raw: string): string {
  if (unsupportedGlyph(raw)) return "";
  const value = raw.normalize("NFKC").trim();
  if (!value || value.length > 200 || /[\u0000-\u001F\uFFFD]/u.test(value)) return "";
  if (field === "ordinal") return "";
  if (field === "unit") return /^(?:개|개입|장|통|대|묶음|세트|상자|박스|병|권|봉지|봉|자루|매|포|갑|팩|쌍|kg|g|mL|L)$/iu.test(value) ? value : "";
  if (field === "name" || field === "spec") {
    if (/^[!=+@-]|(?:카드번호|카드결제|사업자등록|승인번호|승인금액|결제금액|과세금액|부가세|합계|연락처|전화번호|영수증|거래명세서|대표자|예금주|입금계좌)|(?:\d[- ]?){9,}|@|https?:|[|_~]{2}|[\u1100-\u11ff\uA960-\uA97F\uD7B0-\uD7FFㄱ-ㅎㅏ-ㅣ]/iu.test(value)) return "";
    if (field === "name" && (/^[a-z]$/iu.test(value) || !/\p{L}/u.test(value) || /^(?:카드|단가|수량|금액|상품명|물품명|품목명|합계|합계금액|TEL)$/iu.test(value))) return "";
    if (field === "spec" && !/\p{L}|\d/u.test(value)) return "";
    return value.replace(/ +/gu, " ");
  }
  if (!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/u.test(value)) return "";
  const n = Number(value.replace(/,/gu, ""));
  return (field === "quantity" ? n > 0 && n <= 1_000_000 : n <= 10_000_000_000) ? String(n) : "";
}

// A malformed PDF separator sometimes leaves both words intact. The PDF
// comparison is attached only to an anchored row and two original crops.
// If just one weak crop literally has those words and a space, make that
// reading available for a single visual decision. Never repair arbitrary
// text, derive a number, update the line, or include it in a batch.
function pdfWordChoice(target: ReviewTarget, reads: ReceiptProbeReading["reads"]) {
  if (target.field !== "name" || !target.badGlyph || !target.region || !target.pdfReads ||
      target.tableReading || reads.length !== 2 || target.pdfReads.length !== 2 ||
      !["6", "7"].every(mode => reads.some(r => r.mode === mode)) ||
      !reads.every((r, index) => {
        const original = target.pdfReads![index];
        return original.mode === r.mode && original.raw === r.raw && original.clear === r.clear;
      })) return;
  const words = /^([가-힣]{2,})[\u2E80-\u2FDF\uE000-\uF8FF\uFFFD]([가-힣]{2,})$/u.exec(target.value);
  if (!words) return;
  const value = words[1] + " " + words[2];
  return reads.find(r => r.raw.trim() === value);
}

export function probeChoices(target: ReviewTarget, result?: ReceiptProbeReading) {
  const votes = new Map<string, Set<string>>();
  const add = (raw: string, label: string) => {
    const value = probeText(target.field, raw);
    if (!value || target.shortTitle && /^[a-z]{1,3}$/iu.test(value)) return;
    const same = votes.get(value) ?? new Set<string>();
    same.add(label);
    votes.set(value, same);
  };
  const reads = result?.id === target.id ? result.reads : [];
  if (!target.ambiguous && !target.fixed && !target.heading) {
    // A lone initial normally looks like an item code. An exact, numbered
    // POS title crop may offer it for one explicit decision only. Never
    // promote a letter found solely by the fallback OCR.
    if (target.shortTitle && !target.held && target.field === "name" && target.originalNumber && target.region &&
        !target.value && !target.tableReading && !target.otherReading && !target.badGlyph &&
        reads.length === 2 && new Set(reads.map(r => r.mode)).size === 2) {
      // Keep scaled readings separate from the PDF and financial comparisons.
      // A high score on a glyph alone cannot authorize a replacement.
      const sizes = result?.sizes ?? [];
      const agreed = (mode: "7" | "13", scale: 1 | .75) => {
        const pair = sizes.filter(s => s.mode === mode && (s.scale === .5 || s.scale === scale));
        return pair.length === 2 && pair[0].scale !== pair[1].scale &&
          pair.every(r => r.clear && r.raw === pair[0].raw) ? pair[0].raw : "";
      };
      const line = agreed("7", .75), single = agreed("13", 1);
      if (target.printedInitial && /^[A-Za-z]$/u.test(target.raw) &&
          (reads.every(r => r.clear && r.raw.trim() === target.raw) || line === target.raw && single === target.raw)) {
        votes.set(target.raw, new Set(["원문과 반복 일치 · 개별 확인"]));
      }
      for (const candidate of [line, single]) {
        if (/^[가-힣]$/u.test(candidate)) add(candidate, "두 배율 일치 · 개별 확인");
      }
    }
    if (target.tableReading) add(target.tableReading, "새 표");
    add(target.raw, "원문 표");
    if (target.pdfTitle && target.field === "name" && target.pdfTitle === target.value) add(target.pdfTitle, "PDF 글자 대조");
    if (target.otherReading && (!target.otherWeak || reads.some(r =>
      r.clear && probeText(target.field, r.raw) === probeText(target.field, target.otherReading!)))) {
      add(target.otherReading, "다른 판독");
    }
    for (const read of reads) {
      const text = probeText(target.field, read.raw);
      const critical = target.field === "quantity" || target.field === "unitPrice" || target.field === "amount" || target.field === "unit";
      if (critical && text !== probeText(target.field, target.raw) && (!read.clear || !reads.some(r =>
          r.mode !== read.mode && r.clear && text === probeText(target.field, r.raw)))) continue;
      if (read.clear || text === probeText(target.field, target.raw) ||
          reads.some(r => r.mode !== read.mode && text === probeText(target.field, r.raw))) add(read.raw, read.mode === "7" ? "한 줄" : "명암 보정");
    }
    const match = pdfWordChoice(target, reads);
    if (match && !votes.has(match.raw.trim())) {
      add(match.raw, "PDF 글자와 " + (match.mode === "7" ? "한 줄" : "명암 보정") + " 일치 · 개별 확인");
    }
  }
  const candidates = [...votes].map(([value, methods]) => ({ value, methods: [...methods] }));
  const choice = candidates[0];
  // Never bulk-confirm a number, unit, conflicting reading, or a replacement for an edited value.
  const unanimous = candidates.length === 1 && !target.shortTitle && !target.titleShape && (target.field === "name" || target.field === "spec") &&
    !(target.field === "name" && /^[A-Za-z가-힣]$/u.test(choice.value)) &&
    !target.held && !target.badGlyph && !target.otherReading && !target.tableReading && choice.methods.length === 3 && reads.length === 2 && reads.every(r => r.clear) &&
    (!target.value || target.value === choice.value);
  return { candidates, unanimous };
}
