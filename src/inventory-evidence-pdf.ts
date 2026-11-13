import { inventoryReceiptLimits } from "./inventory-receipt";
import type { InventoryEvidenceTable } from "./inventory-evidence-parser";

export type EvidencePdfToken = { text: string; x: number; y: number; width: number };
export type EvidencePdfPage = { page: number; width: number; height: number; tokens: EvidencePdfToken[] };
const compact = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "");
const center = (token: EvidencePdfToken) => token.x + token.width / 2;
const numberText = (value: string) => /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:원)?$/u.test(compact(value));
const footerLabels = ["총 거래액 합계", "배송비 합계", "할인금액", "실제 총 결제 금액"] as const;
export function inventoryPdfRows(tokens: EvidencePdfToken[]) {
  const rows: { y: number; tokens: EvidencePdfToken[] }[] = [];
  for (const token of [...tokens].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let row = rows.at(-1);
    if (!row || Math.abs(row.y - token.y) > 2.5) { row = { y: token.y, tokens: [] }; rows.push(row); }
    row.tokens.push(token);
  }
  return rows.map(row => ({ ...row, tokens: row.tokens.sort((a, b) => a.x - b.x) }));
}
const joined = (tokens: EvidencePdfToken[]) => inventoryPdfRows(tokens).map(row => row.tokens.map(t => t.text).join(" ")).join(" ").trim();

/** Restore the actual column geometry; wrapped names are attached to quantity rows. */
export function inventoryPdfTables(pages: EvidencePdfPage[]): InventoryEvidenceTable[] | null {
  const tables: InventoryEvidenceTable[] = [];
  for (const page of pages) {
    if (page.tokens.length > 20000 || !Number.isFinite(page.width) || page.width <= 0) throw new Error("PDF 표의 허용 크기를 넘었습니다.");
    const names = page.tokens.filter(t => compact(t.text) === "상품명");
    let profile: { name: EvidencePdfToken; date: EvidencePdfToken; quantity: EvidencePdfToken; amount: EvidencePdfToken; note: EvidencePdfToken; taxIncluded: boolean } | null = null;
    for (const name of names) {
      const near = page.tokens.filter(t => Math.abs(t.y - name.y) <= 14);
      const date = near.find(t => compact(t.text) === "거래일시"), quantity = near.find(t => compact(t.text) === "수량");
      const amount = near.find(t => /^거래액/u.test(compact(t.text))), note = near.find(t => compact(t.text) === "비고");
      if (date && quantity && amount && note && center(date) < center(name) && center(name) < center(quantity) && center(quantity) < center(amount) && center(amount) < center(note)) { profile = { name, date, quantity, amount, note, taxIncluded: /vat포함|부가세포함/iu.test(compact(near.map(t => t.text).join(" "))) }; break; }
    }
    // Mixing an understood table with an unread page must not silently lose rows.
    if (!profile) return null;
    const qx = center(profile.quantity), ax = center(profile.amount), nx = center(profile.note), dx = center(profile.date);
    const halfQuantity = Math.min((ax - qx) * .30, (qx - dx) * .10);
    const dateEnd = dx + (qx - dx) * .10;
    const amountStart = (qx + ax) / 2, amountEnd = ax + (nx - ax) * .60;
    const rows = inventoryPdfRows(page.tokens), headerEnd = Math.max(profile.date.y, profile.name.y, profile.quantity.y, profile.amount.y) + 12;
    const summaries = rows.map(row => ({ ...row, text: compact(row.tokens.map(t => t.text).join(" ")) })).filter(row => row.y > headerEnd && footerLabels.some(label => row.text.includes(compact(label))));
    const footerStart = summaries.length ? Math.min(...summaries.map(row => row.y)) : page.height;
    const anchors = page.tokens.filter(t => t.y > headerEnd && t.y < footerStart - 5 && Math.abs(center(t) - qx) <= halfQuantity && /^\d+(?:,\d{3})*$/u.test(compact(t.text))).sort((a, b) => a.y - b.y);
    const unique = anchors.filter((t, i) => !i || Math.abs(t.y - anchors[i - 1].y) > 2.5);
    if (!unique.length || unique.length > inventoryReceiptLimits.rows) return null;
    const result: InventoryEvidenceTable = { sheet: `PDF ${page.page}`, rows: [] };
    const supplierLabels = page.tokens.filter(t => compact(t.text) === "상호" && t.y < headerEnd && t.x < page.width / 2).sort((a, b) => a.x - b.x);
    const supplier = supplierLabels[0];
    if (supplier) {
      const labelEnd = page.tokens.filter(t => Math.abs(t.y - supplier.y) < 3 && t.x > supplier.x && /^(?:성명|성\s+명)$/u.test(t.text.trim())).sort((a, b) => a.x - b.x)[0]?.x ?? page.width / 2;
      const value = joined(page.tokens.filter(t => Math.abs(t.y - supplier.y) < 3 && t.x >= supplier.x + supplier.width - 1 && t.x < labelEnd));
      if (value) result.rows.push({ row: 1, page: page.page, cells: ["공급자상호", value] });
    }
    result.rows.push({ row: 2, page: page.page, cells: ["거래일시", "상품명", "수량", profile.taxIncluded ? "거래액(VAT포함 원화)" : "거래액", "비고"] });
    for (let index = 0; index < unique.length; index++) {
      const anchor = unique[index];
      const nextGap = index + 1 < unique.length ? unique[index + 1].y - anchor.y : 40;
      const previousGap = index > 0 ? anchor.y - unique[index - 1].y : 40;
      const before = index ? (unique[index - 1].y + anchor.y) / 2 : Math.max(headerEnd, anchor.y - nextGap / 2);
      const after = index + 1 < unique.length ? (anchor.y + unique[index + 1].y) / 2 : Math.min(footerStart - 4, anchor.y + previousGap / 2);
      const band = page.tokens.filter(t => t.y >= before && t.y < after);
      const date = joined(band.filter(t => center(t) <= dateEnd));
      const name = joined(band.filter(t => center(t) > dateEnd && t.x < qx - halfQuantity));
      const amount = joined(band.filter(t => center(t) >= amountStart && center(t) < amountEnd));
      const note = joined(band.filter(t => t.x >= amountEnd));
      if (!name || !numberText(amount)) return null;
      result.rows.push({ row: index + 3, page: page.page, cells: [date, name, compact(anchor.text), amount, note] });
    }
    for (const row of summaries) {
      const label = footerLabels.find(value => row.text.includes(compact(value)))!;
      const value = [...row.tokens].reverse().find(t => numberText(t.text));
      if (value) result.rows.push({ row: result.rows.length + 2, page: page.page, cells: [label, value.text] });
    }
    tables.push(result);
  }
  return tables;
}

