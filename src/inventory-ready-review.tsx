import { useState } from "react";
import type { ReceiptQuestion } from "./inventory-single-receipt";
import { receiptReviewTotal } from "./inventory-intake-flow";
import type { ReceiveDraft } from "./smart-inventory-workspace";
import "./inventory-ready-review.css";

type Props = {
  draft: ReceiveDraft; filename: string; archivesOriginal: boolean;
  question?: ReceiptQuestion; needsAnswer: boolean; onAnswer: (value: string) => void;
  disabled: boolean; saving: boolean; onEdit: () => void; onPost: () => void;
};

// Keep every item above the action. This screen is the actual receipt review,
// never a collapsed total or a second, independently editable copy.
export function ReceiptReadyReview({ draft, filename, archivesOriginal, disabled, saving, onEdit, onPost,
  question, needsAnswer, onAnswer }: Props) {
  const { lines } = draft, { total, unpriced } = receiptReviewTotal(lines);
  // Keep a single unresolved field in sight, without changing draft order or
  // moving it under the pointer after a choice. Always retain its row number.
  const order = lines.map((line, index) => ({ line, index }));
  if (question && question.row > 0) order.unshift(...order.splice(question.row, 1));
  const [invalidCount, setInvalidCount] = useState("");
  function answerCount(value: string) {
    const valid = !value || /^(?:[1-9]\d{0,5}|1000000)$/u.test(value);
    setInvalidCount(valid ? "" : value);
    onAnswer(valid ? value : "");
  }
  function pick(button: HTMLButtonElement, value: string) {
    const before = button.getBoundingClientRect();
    if (question?.field === "quantity") answerCount(value);
    else onAnswer(value);
    if (!needsAnswer) return;
    requestAnimationFrame(() => {
      const post = button.closest(".si-ready-review")?.querySelector<HTMLButtonElement>("#si-post-reviewed");
      if (!post || post.disabled || button.getAttribute("aria-pressed") !== "true") return;
      const box = post.getBoundingClientRect();
      const inset = parseFloat(getComputedStyle(post).scrollMarginBlockEnd);
      const shift = box.bottom + inset - innerHeight;
      // Reveal the action only when the choice and all intervening rows fit.
      // A second tap in the same spot must never land on the newly enabled action.
      if (shift > 0 && button.getBoundingClientRect().top - shift >= inset && box.top - shift > before.bottom + 12)
        post.scrollIntoView({ block: "nearest", behavior: "instant" });
    });
  }
  const won = (amount: number) => amount.toLocaleString("ko-KR") + "원";
  return <section className="si-ready-review" aria-labelledby="si-ready-title">
    <header>
      <div>
        <span role="status" data-status-toast="inline">판독 완료 · {lines.length}행 {needsAnswer ? "중 1행 확인 필요" : "준비됨"}</span>
        <h3 id="si-ready-title" tabIndex={-1}>{needsAnswer ? "한 칸만 확인해 주세요" : "받은 물품을 확인하세요"}</h3>
      </div>
      <button type="button" disabled={disabled} onClick={onEdit}>검수표 수정</button>
    </header>
    <div className="si-ready-source">
      <strong>{draft.vendor}</strong> · {draft.date}
      <small>{filename}{draft.reference && " · " + draft.reference}</small>
    </div>
    <ol aria-label="입고할 물품과 수량">
      {order.map(({ line, index }) => <li key={line.key}>
        <div className="si-ready-item">
          <div>
            <strong>{question && <span className="si-ready-position">{index + 1}행 </span>}{line.name}</strong>
            <small>{line.spec || "규격 미기재"} · {line.itemId ? "기존 물품" : "새 물품"} · {line.category}
              {line.categorySource === "suggested" ? " (제안)" : ""}{line.location && " · " + line.location}</small>
          </div>
          <div>
            <strong>{needsAnswer && question?.row === index
              ? question.field === "quantity" ? "수량 확인" : line.quantity + " · 단위 확인"
              : Number(line.quantity).toLocaleString("ko-KR") + " " + line.unit}</strong>
            {line.unitSuggested ? <small>기본 단위</small> : line.unitFromCatalog && <small>대장 단위</small>}
            {line.unitPrice && <small>단가 {won(Number(line.unitPrice))}</small>}
          </div>
        </div>
        {question?.row === index && <fieldset className="si-ready-choice" disabled={disabled}>
          <legend>{index + 1}행 · 실수령 {question.field === "unit" ? "단위" : "수량"}</legend>
          {question.field === "unit" ? <>
            <p>{question.original ? "원문 " + line.quantity + " " + question.original : "원문 단위 미기재"} · 포장 {line.spec}</p>
            <div>
              {question.options.map(option => <button type="button" key={option}
                aria-pressed={!needsAnswer && line.unit === option} onClick={event => pick(event.currentTarget, option)}>{line.quantity} {option}</button>)}
            </div>
          </> : <>
            <p>원문에 수량이 없습니다. 받은 수량을 고르거나 입력하세요.</p>
            <div>
              {["1", "2", "3"].map(q => <button type="button" key={q} aria-pressed={line.quantity === q}
                onClick={event => pick(event.currentTarget, q)}>{q} {line.unit}</button>)}
              <input aria-label={(index + 1) + "행 실수령 수량 (" + line.unit + ")"} type="text" inputMode="numeric"
                autoComplete="off" value={invalidCount || line.quantity} placeholder="수량"
                aria-invalid={!!invalidCount} onChange={event => answerCount(event.currentTarget.value)} />
            </div>
            {invalidCount && <p role="alert">수량은 1부터 1,000,000까지 숫자로 입력하세요.</p>}
          </>}
        </fieldset>}
      </li>)}
    </ol>
    <div className="si-ready-total">
      {unpriced ? <span>단가 미기재 · 금액은 비워 둡니다.</span>
        : <><span>입고 금액</span><strong>{won(total)}</strong></>}
    </div>
    <p id="si-ready-notice">{unpriced ? "실수령 수량·단위가 맞으면 확정하세요." : "실수령 수량·단위와 금액이 맞으면 확정하세요."}
      {archivesOriginal ? " 원본을 보관하고 재고에 반영합니다." : " 원본 보관 없이 재고에 반영합니다."}</p>
    <button type="button" id="si-post-reviewed" className="si-primary" aria-describedby="si-ready-notice"
      disabled={disabled || needsAnswer || !!invalidCount} onClick={onPost}>
      {saving ? "입고 저장 중…" : needsAnswer ? "실수령 " + (question?.field === "quantity" ? "수량을" : "단위를") + " 선택하세요" : "실수령 확인 · 입고 확정"}
    </button>
  </section>;
}
