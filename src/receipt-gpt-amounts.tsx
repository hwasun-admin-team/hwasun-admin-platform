import { useState } from "react";
import { receiptReviewTotal } from "./inventory-intake-flow";
import { gptChecks, gptDifference, gptPriceProposal, type GptSummary } from "./receipt-gpt-review";
import type { ReceiveDraft } from "./smart-inventory-workspace";
import "./receipt-gpt-amounts.css";

type Props = {
  draft: ReceiveDraft;
  summary?: GptSummary;
  edit?: (work: () => void) => void;
};

const won = (value?: number | null) => value == null ? "미확인" : value.toLocaleString("ko-KR") + "원";

export function GptAmounts({ draft, summary, edit }: Props) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const { lines, evidence } = draft;
  if (!summary && !evidence) return null;
  const { total, unpriced, count } = receiptReviewTotal(lines);
  const pasted = evidence?.itemAmount ?? null;
  // A sum of item rows supplies a comparison, never an inferred payment.
  const payment = summary ? summary.payment : evidence?.documentAmount;
  const items = summary ? summary.items : pasted;
  const shipping = summary ? summary.shipping : evidence?.shippingAmount;
  const discount = summary ? summary.discount : evidence?.discountAmount;
  const notices = summary ? gptChecks(summary, pasted, lines.length) : [];
  if (!summary && evidence?.reconciliation === "mismatch") notices.push("증빙 금액에 차이가 있습니다.");
  const differences = summary ? lines.filter(gptDifference).length : 0;
  if (differences) notices.push("GPT 금액과 수량 × 단가가 다른 품목 " + differences + "행");
  if (unpriced) notices.push("단가 또는 수량 미확인 " + unpriced + "행 제외");
  else if (count && pasted != null && total !== pasted)
    notices.push((summary ? "GPT 품목 합계" : "원문 상품합계") + "와 검수 합계 차이 " + won(Math.abs(pasted - total)));

  const candidates = summary && edit && !summary.priceHold ? lines.flatMap((line, index) => {
    const price = gptPriceProposal(line);
    return price == null ? [] : [{ line, price, row: index + 1 }];
  }) : [];
  const preview = previewId === draft.id && candidates.length > 0;
  const calculated = summary ? lines.filter(line => line.gptCalculated && line.gptCalculated === line.unitPrice) : [];
  function undo() {
    edit?.(() => {
      for (const line of calculated) {
        if (!draft.lines.includes(line) || !line.gptCalculated || line.gptCalculated !== line.unitPrice) continue;
        line.unitPrice = "";
        delete line.gptCalculated;
        if (line.evidence) {
          line.evidence.unitPriceSource = "missing";
          const missing = line.evidence.unconfirmedFields ??= [];
          if (!missing.includes("unitPrice")) missing.push("unitPrice");
        }
        if (line.checkedCells) delete line.checkedCells.quantity;
      }
    });
    setPreviewId(null);
  }
  function fill() {
    edit?.(() => {
      for (const { line, price } of candidates) {
        if (!draft.lines.includes(line) || !line.evidence || gptPriceProposal(line) !== price) continue;
        line.gptCalculated = line.unitPrice = String(price);
        line.evidence.unitPriceSource = "derived";
        line.evidence.unconfirmedFields = line.evidence.unconfirmedFields?.filter(field => field !== "unitPrice");
        if (!line.evidence.unconfirmedFields?.length) delete line.evidence.unconfirmedFields;
        if (line.checkedCells) delete line.checkedCells.quantity;
      }
    });
    setPreviewId(null);
  }

  return <section id="si-gpt-totals" aria-label={summary ? "GPT 금액 대조" : "증빙 금액 요약"}>
    <dl className="si-amount-grid">
      <div><dt>실제 결제액</dt><dd>{won(payment)}</dd></div>
      <div><dt>검수 합계</dt><dd>{unpriced === count ? "계산 전" : won(total)} <small>배송비 제외</small></dd></div>
      <div><dt>상품합계</dt><dd>{won(items)}</dd></div>
      <div><dt>배송비</dt><dd>{won(shipping)}</dd></div>
      <div><dt>할인</dt><dd>{won(discount)}</dd></div>
    </dl>
    {(summary || notices.length > 0) && <div className="si-amount-details">
      <div className="si-amount-info" role="status">
        {summary && <span>GPT 품목 {summary.rows}행{pasted != null && pasted !== items && " · " + won(pasted)}</span>}
        {calculated.length > 0 && <span>단가 자동 계산 {calculated.length}행</span>}
        {notices.map(note => <span className="si-amount-notice" key={note}>{note}</span>)}
      </div>
      {candidates.length > 0 && <button type="button" id="si-gpt-price-preview" aria-expanded={preview}
        aria-controls={preview ? "si-gpt-prices" : undefined} onClick={() => setPreviewId(preview ? null : draft.id)}>
        {preview ? "계산값 닫기" : "빈 단가 " + candidates.length + "행 계산해 보기"}
      </button>}
      {edit && calculated.length > 0 && <button type="button" id="si-gpt-price-undo" onClick={undo}>계산한 단가 되돌리기</button>}
    </div>}
    {preview && <div id="si-gpt-prices">
      <p>GPT 품목 금액을 수량으로 나눈 단가입니다. 원본 단가와 할인·세금 포함 여부를 확인하세요. 배송비와 할인은 배분하지 않습니다.</p>
      <ul aria-label="단가 계산 내역" tabIndex={0}>
        {candidates.map(({ line, price, row }) => <li key={line.key}>
          <span>{row}행 {line.name}</span>
          <span>{won(line.evidence?.lineAmount)} ÷ {line.quantity} = <strong>{won(price)}</strong></span>
        </li>)}
      </ul>
      <button type="button" className="si-primary" id="si-gpt-price-fill" onClick={fill}>확인한 계산값 {candidates.length}행에 적용</button>
    </div>}
  </section>;
}
