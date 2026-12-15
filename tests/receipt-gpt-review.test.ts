import { describe, expect, it } from "vitest";
import { gptChecks, gptDifference, gptPriceProposal, readGptTable } from "../src/receipt-gpt-review";
import { parseGptReceipt } from "../src/receipt-gpt-import";
import { parseInventoryEvidenceTables } from "../src/inventory-evidence-parser";

const table = "물품명\t규격\t수량\t단위\t단가\t금액\n미술 준비물 3개 만들기\t2개입, 1세트\t4\t미확인\t미기재\t10000";
const footer = "#대조 원본=1 미판독=0 상품합계=10,000 배송비=800 할인=300 결제=10500";

describe("GPT 대조와 검수 단가", () => {
  it.each(["미확인", "확인 필요", "미확인/확인 필요", "판독불가", "?", "", "3?00"])(
    "keeps an uncertain price (%s) distinct from one explicitly absent, even with identical arithmetic", price => {
      const { preview } = readGptTable([
        "물품명\t규격\t수량\t단위\t단가\t금액",
        "공책\tA5\t2\t개\t미기재\t6,000", "연필\tHB\t2\t개\t" + price + "\t6,000",
        "#대조 원본=2 상품합계=12000 결제=12000 운임포함=아니오",
      ].join("\n"));
      expect(preview.lines[0]).toMatchObject({ quantity: 2, unitPrice: 3000, evidence: { lineAmount: 6000, unitPriceSource: "derived" } });
      expect(preview.lines[0].raw).not.toContain("3000");
      expect(preview.lines[1]).toMatchObject({ quantity: 2, unitPrice: null, evidence: {
        lineAmount: 6000, unitPriceSource: "missing", unconfirmedFields: expect.arrayContaining(["unitPrice"]),
      } });
      expect(preview.gptNotices).toEqual([{ row: 2, fields: ["unitPrice"], text: expect.stringMatching(/단가/u) }]);
      expect(gptPriceProposal({ fromGpt: true, quantity: "2", unitPrice: "", evidence: preview.lines[1].evidence,
        reviewOriginal: { quantity: "2", unitPrice: "", amount: "6000" } })).toBeNull();
    },
  );

  it.each(["\t", ",", "|"])("keeps warnings embedded in document labels (%#)", sep => {
    const lines = [["품명", "수량", "단가", "금액"], ["공책", "2", "미기재", "6000"], ["연필", "2", "3000", "6000"]]
      .map(cells => cells.join(sep));
    for (const text of ["영수증 1행의 단가 확인 필요", "거래명세서 1행 수량 재확인", "전표 1행의 단가 확인 요망"]) {
      for (const source of [[text, ...lines], [...lines, text], [...lines, "", text]]) {
        const { preview } = readGptTable(source.join("\n"));
        expect(preview.gptNotices).toEqual([{ text, row: null, fields: [] }]);
        expect(preview.lines.map(row => [row.quantity, row.unitPrice])).toEqual([[2, null], [2, 3000]]);
        expect(JSON.stringify([preview.rawText, preview.lines, preview.evidence])).not.toContain(text);
      }
    }
    for (const text of ["거래일: 2031-01-07 / 1행 단가 불명", "1행 단가 모름", "1행 단가 확인 요망",
      "1행 단가 3,000원은 숫자가 흐려 원본 확인 필요", "1행 | 단가 | 확인 필요"]) {
      for (const price of ["3000", "미기재"]) {
        const { preview } = readGptTable([lines[0], lines[1].replace("미기재", price), lines[2], text].join("\n"));
        expect(preview.gptNotices).toEqual([{ text, row: 1, fields: ["unitPrice"] }]);
        expect(preview.lines.map(row => row.unitPrice)).toEqual([null, 3000]);
        expect(preview.lines[0].evidence?.unconfirmedFields).toContain("unitPrice");
      }
    }
  });

  it("does not confuse a trailing caution with a vendor, document number or ordinary total", () => {
    const meta = "#증빙 거래일=2031-04-09 공급처=합성 공급상점";
    const text = "1행 단가 불명";
    const { preview } = readGptTable([meta + " / " + text, table, footer].join("\n"));
    expect(preview).toMatchObject({ date: "2031-04-09", vendor: "합성 공급상점" });
    expect(preview.gptNotices).toEqual([{ text, row: 1, fields: ["unitPrice"] }]);
    expect(preview.lines[0].unitPrice).toBeNull();
    expect(() => readGptTable([meta + " " + text, table].join("\n"))).toThrow(/주의/u);
    expect(() => readGptTable(["주문번호: A1", table, "영수증 1행 단가 미확인", "주문번호: A2"].join("\n"))).toThrow(/한 건/u);
    for (const prefix of ["카드번호: 1234", "주소: 합성로", "영수증 1행 연락처: 000-0000-0000"]) {
      expect(() => readGptTable([table, prefix + " / " + text].join("\n"))).toThrow(/개인정보/u);
    }
    const clean = readGptTable(["#증빙 거래일=미확인 공급처=미확인", table, "합계\t10000", footer].join("\n"));
    expect(clean.preview.lines[0].unitPrice).toBe(2500);
    expect(clean.preview.gptNotices).toBeUndefined();
  });

  it.each(["단가 주의: 1, 2행 구분 어려움", "확인 필요 | 1행 | 수량 | 2행의 단가도 불확실"])(
    "keeps mixed warnings visible without picking the first of two lines (%#)", text => {
      const { preview } = readGptTable(["품명,수량,단가,금액", "공책,2,미기재,6000", "연필,2,미기재,6000", text].join("\n"));
      expect(preview.gptNotices).toEqual([{ text, row: null, fields: [] }]);
      expect(preview.lines.map(row => [row.quantity, row.unitPrice])).toEqual([[2, null], [2, null]]);
    },
  );

  it.each(["확인 요청", "읽지 못함", "확실치 않음", "잘림", "불확정", "보류", "판별 어려움"])(
    "retains document row references even outside the normal caution vocabulary (%s)", reason => {
      const text = "영수증 1행 단가 " + reason;
      const { preview } = readGptTable([table, text].join("\n"));
      expect(preview.lines[0].unitPrice).toBeNull();
      expect(preview.gptNotices).toEqual([{ text, row: null, fields: [] }]);
    },
  );

  it("distinguishes a repeated field label from a second warning inside a reason", () => {
    const one = "확인 필요 | 1행 | 단가 | 인쇄된 단가가 흐립니다.";
    const two = "확인 필요 | 1행 | 단가 | 2행 가격도 확인 필요";
    const lines = ["품명,수량,단가,금액", "공책,2,3000,6000", "연필,2,미기재,6000"];
    const single = readGptTable([...lines, one].join("\n")).preview;
    expect(single.gptNotices).toEqual([{ text: one, row: 1, fields: ["unitPrice"] }]);
    expect(single.lines.map(row => row.unitPrice)).toEqual([null, 3000]);
    for (const text of [two, "확인 필요 | 1행 | 단가 | 2행도 희미", "1행 단가가 불분명, 2행 수량도 확인 필요"]) {
      const { preview } = readGptTable([...lines, text].join("\n"));
      expect(preview.gptNotices).toEqual([{ text, row: null, fields: [] }]);
      expect(preview.lines.map(row => row.unitPrice)).toEqual([3000, null]);
    }
  });

  it("keeps the metadata suffix outside the item table and rejects mixed contact or payment details", () => {
    const meta = "#증빙 거래일=2031-04-09 공급처=합성";
    const mixed = meta + " / 1행 단가 확인 필요 · 연락처: 합성번호";
    for (const note of [mixed, "확인 필요 | 1행 | 단가 | 카드번호: 합성번호", "영수증 1행 단가 불명 · test@example.invalid"]) {
      expect(() => readGptTable([table, note].join("\n"))).toThrow(/개인정보/u);
    }
    expect(() => readGptTable(["품명,수량,단가,금액", "공책,2,3000,6000",
      meta + " / 품목 단가 확인 필요,2,3000,6000"].join("\n"))).toThrow(/주의/u);
    const clean = readGptTable(["#증빙 거래일=미확인 공급처=단가상점", table].join("\n")).preview;
    expect(clean.vendor).toBe("단가상점");
    expect(clean.lines[0].unitPrice).toBe(2500);
  });

  it("keeps a conflicting price note separate from an adjacent held cell", () => {
    const text = "1행 단가가 흐려서 확인 필요";
    const { preview } = readGptTable(["품명\t수량\t단가\t금액", "공책\t2\t미기재\t6000",
      "연필\t2\t미확인\t6000", text, "#대조 운임포함=아니오"].join("\n"));
    expect(preview.lines.map(row => row.unitPrice)).toEqual([null, null]);
    expect(preview.gptNotices).toEqual(expect.arrayContaining([
      { text, row: 1, fields: ["unitPrice"] }, { text: expect.stringContaining("미확인"), row: 2, fields: ["unitPrice"] },
    ]));
  });


  it.each([
    '- 1행: "수량"과 "단가"가 불명확합니다.', "1행 ‘수량’과 ‘단가’는 흐려서 재확인이 필요합니다.",
    "확인 필요 | 1행 | 수량·단가 | 원본 2쪽 4행 좌측 번짐",
  ])("preserves a warning and its target independently of an arithmetically valid summary (%#)", text => {
    const source = table.replace("미확인\t미기재", "세트\t2500");
    for (const tail of [[text, footer], [footer, "\x60\x60\x60", text]]) {
      const { preview, summary } = readGptTable([source, ...tail].join("\n"));
      expect(preview.gptNotices).toEqual([{ text, row: 1, fields: ["quantity", "unitPrice"] }]);
      expect(preview.lines[0]).toMatchObject({ unit: "세트", quantity: null, unitPrice: null, evidence: { lineAmount: 10000 } });
      expect(summary).toMatchObject({ rows: 1, payment: 10500, items: 10000 });
      expect(JSON.stringify([preview.rawText, preview.lines, preview.evidence, summary])).not.toContain(text);
    }
  });

  it("does not make a warning a separator that permits a second document or item table", () => {
    const notes = [table, "확인 필요 | 1행 | 단가 | 인쇄 흐림", footer];
    expect(() => readGptTable([...notes, table].join("\n"))).toThrow(/한 건/u);
    expect(() => readGptTable(["주문번호: A1", ...notes, "주문번호: A2"].join("\n"))).toThrow(/한 건/u);
  });

  it.each(["", "미확인", "2500"])("never backfills an explicitly disputed price from a matching extended amount (%#)", price => {
    const row = table.replace("미확인\t미기재", "세트\t" + price);
    const text = "확인 필요 | 1행 | 단가 | 원본 하단 번짐";
    const { preview, summary } = readGptTable(["#증빙 거래일=2031-04-09 공급처=합성 공급상점", row, "", text,
      footer + " 운임포함=아니오 요청=11223344"].join("\n"));
    expect(preview.lines[0]).toMatchObject({ quantity: 4, unitPrice: null, evidence: { lineAmount: 10000, unitPriceSource: "missing" } });
    expect(preview.gptNotices).toEqual([{ text, row: 1, fields: ["unitPrice"] }]);
    expect(summary).toMatchObject({ rows: 1, items: 10000, requestId: "11223344" });
    expect(preview.rawText).not.toContain("2500");
  });

  it("withholds derived prices if a warning cannot be assigned to one row", () => {
    const text = "※ 일부 단가가 불확실합니다.";
    const { preview } = readGptTable([table, footer, "", text].join("\n"));
    expect(preview.lines[0]).toMatchObject({ quantity: 4, unitPrice: null });
    expect(preview.gptNotices).toEqual([{ text, row: null, fields: [] }]);
  });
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
    expect(preview.lines.map(line => line.unitPrice)).toEqual([null, null, 700, 0, null, null, null, null, null, null, null]);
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
    expect(gptPriceProposal({ ...line, gptCaution: true })).toBeNull();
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
