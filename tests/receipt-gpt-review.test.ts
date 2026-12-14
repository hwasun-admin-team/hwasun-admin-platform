import { describe, expect, it } from "vitest";
import { gptChecks, gptDifference, gptPriceProposal, readGptTable } from "../src/receipt-gpt-review";
import { parseGptReceipt } from "../src/receipt-gpt-import";
import { parseInventoryEvidenceTables } from "../src/inventory-evidence-parser";

const table = "물품명\t규격\t수량\t단위\t단가\t금액\n미술 준비물 3개 만들기\t2개입, 1세트\t4\t미확인\t미확인\t10000";
const footer = "#대조 원본=1 미판독=0 상품합계=10,000 배송비=800 할인=300 결제=10500";

describe("GPT 대조와 검수 단가", () => {
  it("reads a printed trading date and supplier, without treating them as stock or accepting invalid values", () => {
    const meta = "#증빙 거래일=2031-04-09 공급처=합성 공급상점";
    const { preview } = readGptTable([meta, table, footer].join("\n"));
    expect(preview).toMatchObject({ date: "2031-04-09", vendor: "합성 공급상점" });
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0].unitPrice).toBe(2500);
    expect(readGptTable("#증빙 거래일=2031-02-31 공급처==SUM(A1)\n" + table).preview).toMatchObject({ date: "", vendor: "" });
    expect(() => readGptTable([meta, table, meta].join("\n"))).toThrow(/여러 건/u);
  });
  it("keeps one item and the original quantity, separate from the payment and the pack size", () => {
    const { preview, summary } = readGptTable(["설명", "\x60\x60\x60tsv", table, footer, "\x60\x60\x60", "원본 품목 1행"].join("\r\n"));
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0]).toMatchObject({ quantity: 4, unitPrice: 2500, unit: "", evidence: { lineAmount: 10000, unitPriceSource: "derived" } });
    expect(preview.lines[0].evidence?.unconfirmedFields ?? []).not.toContain("unitPrice");
    expect(preview.warnings.join()).not.toContain("단가가 미확인");
    expect(preview.lines[0].raw).not.toContain("2500");
    expect(summary).toEqual({ rows: 1, original: 1, unread: 0, items: 10000, shipping: 800, discount: 300, payment: 10500 });
    expect(preview.rawText).not.toContain("10500");
    expect(gptChecks(summary, 10000, 1)).toEqual([]);
    expect(gptChecks(summary, 10000, 0).join()).toContain("검수표 0행");
    expect(gptChecks({ ...summary, unread: 1 }, 9000, 1)).toHaveLength(2);
    expect(gptChecks({ ...summary, payment: 10000 }, 10000, 1)).toHaveLength(1);
  });
  it("requests a detailed statement for a card slip with only a truncated title", () => {
    expect(() => readGptTable("품목 내역 없음. 신용카드 매출전표입니다.")).toThrow(/거래명세표/u);
    expect(() => readGptTable("물품명\t수량\t금액\n수업교구...\t미확인\t45000")).toThrow(/주문 상세/u);
  });
  it("accepts legacy input and never treats an unprinted fee as zero", () => {
    expect(readGptTable(table).summary).toEqual({ rows: 1 });
    const { summary } = readGptTable(table + "\n#대조 상품합계=10000 결제=9900 배송비=미확인 할인=0");
    expect(summary.shipping).toBeUndefined();
    expect(gptChecks(summary, 10000, 1)).toEqual([]);
  });
  it.each(["#대조 원본=1 원본=2", "#대조 원본=1\n#대조 원본=2", "#대조 결제=-1", "#대조 할인=1,50", "#대조 원본=2\t기타\t200"])("rejects malformed metadata %s", note => {
    expect(() => readGptTable(table + "\n" + note)).toThrow();
  });
  it("matches the automatic receipt reader on per-item amounts without a price column", () => {
    const cells = [["물품명", "규격", "수량", "단위", "금액"], ["볼펜", "검정", "2", "자루", "3,000"],
      ["공책", "A5", "3", "권", "1500"], ["색연필", "12색", "3", "통", "2000"]];
    const automatic = parseInventoryEvidenceTables([{ sheet: "합성", rows: cells.map((values, i) => ({ row: i + 1, cells: values })) }], { format: "receipt" });
    const { preview } = readGptTable(cells.map(row => row.join("\t")).join("\n") + "\n#대조 운임포함=아니오 상품합계=6500 결제=7000 배송비=500 할인=0");
    const facts = (p: typeof preview) => p.lines.map(line => [line.name, line.spec, line.quantity, line.unit, line.unitPrice, line.evidence?.lineAmount, line.evidence?.unitPriceSource]);
    expect(facts(preview)).toEqual(facts(automatic));
    expect(preview.lines.map(line => line.unitPrice)).toEqual([1500, 500, null]);
    expect(preview.evidence?.itemAmount).toBe(6500);
    expect(preview.warnings.join()).toContain("나누어떨어지지");
  });
  it("uses only literal positive integer line values, never a payment total or a malformed price", () => {
    const { preview } = readGptTable([
      "품명\t수량\t단가\t금액", "공책\t2\t미확인\t1000", "연필\t2\t\t1000", "물감\t2\t700\t1000", "지우개\t2\t0\t0",
      "컵\t미확인\t미확인\t3000", "거울\t3\t미확인\t미확인", "수첩\t2\t미확인\t0", "달력\t2\t3?00\t6000",
      "가위\t1.5\t미확인\t3000", "색종이\t2\t판독불가\t600", "자\t2원\t미확인\t800", "#대조 결제=56000 요청=01234567",
    ].join("\n"));
    expect(preview.lines.map(line => line.unitPrice)).toEqual([500, 500, 700, 0, null, null, null, null, null, null, null]);
    expect(preview.lines[2].evidence?.unitPriceSource).toBe("explicit");
    expect(preview.lines[2].evidence?.warnings.join()).toContain("단가×수량");
    expect(preview.lines[7].evidence?.unconfirmedFields).toContain("unitPrice");
    expect(preview.rawText).not.toContain("56000");
  });
  it.each(["운임포함=예", "운임포함=미확인", "배송비=500 결제=10000", "상품합계=9500 배송비=500", "상품합계=9500 배송비=800 할인=300",
    "상품합계=9000 배송비=1200 할인=200 결제=10000", "상품합계=9000 배송비=미확인 결제=10000 운임포함=아니오"])(
    "holds a missing price if the item amount may include freight, %s", note => {
      const { preview, summary } = readGptTable(table + "\n#대조 " + note);
      expect(summary.priceHold).toMatch(/보류/u);
      expect(gptChecks(summary, 10000, 1)).toContain(summary.priceHold);
      expect(preview.lines[0].unitPrice).toBeNull();
      expect(preview.lines[0].evidence?.unitPriceSource).toBe("missing");
      expect(gptPriceProposal({ fromGpt: true, quantity: "4", unitPrice: "", evidence: preview.lines[0].evidence,
        reviewOriginal: { quantity: "4", unitPrice: "", amount: "10000" } })).toBeNull();
    });
  it("does not derive a price from a payment copied into one line of an incomplete table", () => {
    const { preview, summary } = readGptTable(table + "\n연필\tHB\t2\t개\t미확인\t미확인\n#대조 상품합계=9500 배송비=500 결제=10000");
    expect(preview.evidence?.itemAmount).toBeNull();
    expect(summary.priceHold).toContain("배송비");
    expect(preview.lines.map(line => line.unitPrice)).toEqual([null, null]);
  });
  it("preserves explicit prices with freight and supports optional bounded hexadecimal request IDs", () => {
    const { preview, summary } = readGptTable("품명\t수량\t단가\t금액\n종이컵\t2\t500\t1000\n#대조 운임포함=예 요청=ABcd1234");
    expect(preview.lines[0]).toMatchObject({ unitPrice: 500, evidence: { unitPriceSource: "explicit" } });
    expect(summary).toMatchObject({ requestId: "abcd1234", freightIncluded: true });
    expect(preview.rawText).not.toMatch(/abcd1234/iu);
    const exact = readGptTable(table + "\n#대조 운임포함=아니오 요청=" + "f".repeat(32));
    expect(exact.summary).toMatchObject({ requestId: "f".repeat(32), freightIncluded: false });
    expect(exact.preview.lines[0].unitPrice).toBe(2500);
    expect(readGptTable(table).preview.lines[0].unitPrice).toBe(2500);
  });
  it.each(["요청=abcdef0", "요청=1324xyzb", "요청=" + "a".repeat(33), "요청=12345678 요청=87654321", "운임포함=아니요",
    "운임포함=미확인 운임포함=아니오", "미판독=예"])("rejects invalid request or freight metadata %s", value => {
    expect(() => readGptTable(table + "\n#대조 " + value)).toThrow();
  });
  it("keeps the manual proposal for unchanged missing values and rejects modified, free or partial amounts", () => {
    const preview = parseGptReceipt(table);
    const line = { fromGpt: true, quantity: "4", unitPrice: "", evidence: preview.lines[0].evidence!,
      reviewOriginal: { quantity: "4", unitPrice: "", amount: "10000" } };
    expect(gptPriceProposal(line)).toBe(2500);
    expect(gptPriceProposal({ ...line, quantity: "2" })).toBeNull();
    expect(gptPriceProposal({ ...line, fromGpt: false })).toBeNull();
    expect(gptPriceProposal({ ...line, unitPrice: "2000" })).toBeNull();
    expect(gptPriceProposal({ ...line, reviewOriginal: { ...line.reviewOriginal, unitPrice: "3000" } })).toBeNull();
    for (const value of [0, 10001, -1, 100000000000]) {
      expect(gptPriceProposal({ ...line, evidence: { ...line.evidence, lineAmount: value },
        reviewOriginal: { ...line.reviewOriginal, amount: String(value) } })).toBeNull();
    }
    expect(gptDifference({ ...line, unitPrice: "2000" })).toBe(true);
    expect(gptDifference({ ...line, unitPrice: "2500" })).toBe(false);
    expect(gptDifference(line)).toBe(false);
  });
});
