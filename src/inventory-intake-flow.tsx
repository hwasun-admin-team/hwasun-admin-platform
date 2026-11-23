import "./inventory-intake-flow.css";
import { inventorySheetColumns } from "./inventory-sheet-columns";

export type IntakeStage = "upload" | "review" | "confirm";
export const intakeStageTitles: Record<IntakeStage, string> = {
  upload: "증빙 준비",
  review: "품목 검수",
  confirm: "입고 확정",
};

export function IntakeSteps({ documents, namedLines, issueCount, saved, disabled, onOpen }: {
  documents: number; namedLines: number; issueCount: number; saved: boolean; disabled: boolean;
  onOpen: (stage: IntakeStage) => void;
}) {
  const current: IntakeStage = saved || (namedLines && !issueCount) ? "confirm" : documents || namedLines ? "review" : "upload";
  const statuses: Record<IntakeStage, string> = {
    upload: documents ? `문서 ${documents}개` : "파일·촬영·직접 입력",
    review: namedLines ? `${namedLines}행 · ${issueCount ? `확인 ${issueCount}건` : "검수 가능"}` : "물품명·수량 확인",
    confirm: saved ? "등록 완료" : "실수령 등록 · QR 라벨",
  };
  return <ol className="si-intake-stages" aria-label="재고 등록 흐름">
    {(["upload", "review", "confirm"] as const).map((stage, index) =>
      <li key={stage}><button id={"si-intake-step-" + stage} type="button" aria-haspopup="dialog" aria-current={current === stage ? "step" : undefined}
        aria-label={`${index + 1}단계 ${intakeStageTitles[stage]}`} disabled={disabled} onClick={() => onOpen(stage)}>
        <span aria-hidden="true" className="si-intake-stage-number">{index + 1}</span>
        <span><strong>{intakeStageTitles[stage]}</strong><small>{statuses[stage]}</small></span>
      </button></li>)}
  </ol>;
}

type SummaryLine = { key: string; itemId: string; newId: string; name: string; spec: string; unit: string; quantity: string; unitPrice: string };

function receiptLineAmount(line: Pick<SummaryLine, "quantity" | "unitPrice">) {
  if (!line.quantity.trim() || !line.unitPrice.trim()) return null;
  const quantity = Number(line.quantity), price = Number(line.unitPrice), amount = quantity * price;
  return Number.isSafeInteger(quantity) && quantity > 0 && Number.isSafeInteger(price) && price >= 0 && Number.isSafeInteger(amount) ? amount : null;
}

export function receiptReviewTotal(lines: readonly Pick<SummaryLine, "quantity" | "unitPrice">[]) {
  let total = 0, unpriced = 0;
  for (const line of lines) {
    const amount = receiptLineAmount(line);
    if (amount === null || !Number.isSafeInteger(total + amount)) unpriced++;
    else total += amount;
  }
  return { total, unpriced };
}

export function ReceiptPostingSummary({ lines, date, vendor, serialFor, onReview }: {
  lines: readonly SummaryLine[]; date: string; vendor: string; serialFor: (id: string) => number | undefined; onReview: () => void;
}) {
  const won = (amount: number) => amount.toLocaleString("ko-KR") + "원";
  const { total, unpriced } = receiptReviewTotal(lines);
  return <section className="si-posting-summary" aria-label="입고 확정 요약">
    <div className="si-row-heading"><h3>입고할 물품 {lines.length}행</h3><button type="button" onClick={onReview}>검수표 수정</button></div>
    <p>{date || "입고일 미입력"} · {vendor || "거래처 미입력"}</p>
    <div className="si-table-wrap" tabIndex={0} role="region" aria-label="실수령 물품 요약표"><table>
      <thead><tr>{inventorySheetColumns(false).map(({ key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
      <tbody>{lines.map(line => {
        const amount = receiptLineAmount(line);
        const serial = serialFor(line.itemId || line.newId);
        const price = Number(line.unitPrice);
        return <tr key={line.key}><td>{serial ?? (line.itemId ? "원장 확인 필요" : "등록 시 부여")}</td>
          <th scope="row">{line.name || "물품명 미입력"}</th><td>{line.spec || "미기재"}</td>
          <td>{line.quantity || "미입력"} {line.unit}</td><td>{line.unitPrice.trim() && Number.isSafeInteger(price) && price >= 0 ? won(price) : "미기재"}</td>
          <td>{amount === null ? "미확인" : won(amount)}</td></tr>;
      })}</tbody>
    </table></div>
    <p><strong>확인된 입고 금액 {won(total)}</strong>{unpriced > 0 && <small>금액 미확인 {unpriced}행 제외</small>}</p>
  </section>;
}
