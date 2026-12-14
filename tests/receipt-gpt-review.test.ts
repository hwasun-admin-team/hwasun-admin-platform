import { describe, expect, it } from "vitest";
import { gptChecks, gptDifference, gptPriceProposal, readGptTable } from "../src/receipt-gpt-review";

const table = "물품명\t규격\t수량\t단위\t단가\t금액\n미술 준비물 3개 만들기\t2개입, 1세트\t4\t미확인\t미확인\t10000";
const footer = "#대조 원본=1 미판독=0 상품합계=10,000 배송비=800 할인=300 결제=10500";

describe("GPT 대조와 검수 단가", () => {
  it("keeps one item and the original quantity, separate from the payment and the pack size", () => {
    const { preview, summary } = readGptTable(["설명", "\x60\x60\x60tsv", table, footer, "\x60\x60\x60", "원본 품목 1행"].join("\r\n"));
    expect(preview.lines).toHaveLength(1);
    expect(preview.lines[0]).toMatchObject({ quantity: 4, unitPrice: null, unit: "", evidence: { lineAmount: 10000 } });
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
  it("does not infer prices for modified quantities, overwritten prices, free goods or partial amounts", () => {
    const { preview } = readGptTable(table);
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
