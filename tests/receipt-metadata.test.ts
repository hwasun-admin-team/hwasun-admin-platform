import { describe, expect, it } from "vitest";
import { extractReceiptMetadata as read } from "../src/receipt-metadata";

describe("receipt OCR metadata", () => {
  it("reads a labeled transaction date and explicitly named shop, including OCR spacing", () => {
    expect(read("상 호 ： 문구마켓 2호점\n거래 일 시\t２０２４년 ２월 ２９일 10:35:04")).toEqual({
      date: "2024-02-29", vendor: "문구마켓 2호점",
    });
    expect(read("가맹점명\n문구마켓\n거 래 일 시\n20261118 오후 02:00").date).toBe("2026-11-18");
    expect(read("DATE: 2031-04-09\nVENDOR: Workshop Paper")).toEqual({ date: "2031-04-09", vendor: "Workshop Paper" });
    expect(read("Store name: Office Shop\nReceipt date: 2026/11/8").vendor).toBe("Office Shop");
  });
  it("prefers sale date, accepts one distinct standalone date, and refuses conflicting values", () => {
    expect(read("2026-11-01\n거래일시: 2026.11.18").date).toBe("2026-11-18");
    expect(read("2026-11-18 14:03\n2026.11.18").date).toBe("2026-11-18");
    expect(read("2026-11-17\n2026-11-18").date).toBe("");
    expect(read("거래일자: 2026-11-17\n결제일자: 2026-11-18").date).toBe("");
    expect(read("상호: 첫 상점\n공급자상호: 다른 상점").vendor).toBe("");
  });
  it("never infers fields from receipt identifiers, filenames, times alone or invalid calendar dates", () => {
    for (const evidence of ["영수증 # 20261118-00055", "2026-11-18.pdf", "14:24:33", "20261118", "거래일: 2026-02-29", "유효기간\n2026-11-18"]) {
      expect(read(evidence)).toEqual({ date: "", vendor: "" });
    }
  });
  it("rejects buyer sections and sensitive or ambiguous values on a merchant line", () => {
    expect(read("공급받는자\n상호: 구매기관\n공급자\n상호: 공급상점").vendor).toBe("공급상점");
    for (const evidence of ["구매자 상호: 학교", "공급받는자\n상호: 학교", "예금주: 개인", "상호: 은행 12 345 678", "상호: 업체 연락처 1234",
      "상호: 업체\t카드번호: 1111-xxxx", "상호: abc@company.co.kr", "상호\n품명 수량 금액", "판매자: 대표자 개인", "상호: " + "가".repeat(101)]) {
      expect(read(evidence).vendor).toBe("");
    }
  });
});
