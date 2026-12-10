import "./inventory-intake-flow.css";
import { inventorySheetColumns } from "./inventory-sheet-columns";

export type IntakeStage = "upload" | "review" | "confirm";
export const intakeStageTitles: Record<IntakeStage, string> = {
  upload: "증빙 준비",
  review: "품목 검수",
  confirm: "입고 확정",
};

export function IntakeSteps({ stage, blockStage, onSelect }: {
  stage: IntakeStage; blockStage: (stage: IntakeStage) => string; onSelect: (stage: IntakeStage) => void;
}) {
  return <ol className="si-intake-stages" aria-label="재고 등록 흐름">
    {(["upload", "review", "confirm"] as const).map((name, index) => {
      const id = "si-intake-step-" + name, reason = blockStage(name);
      return <li key={name}>
        <button id={id} type="button" aria-current={name === stage ? "step" : undefined}
          aria-disabled={!!reason || undefined} aria-describedby={reason ? id + "-help" : undefined} onClick={() => onSelect(name)}>
          <span aria-hidden="true" className="si-intake-stage-number">{index + 1}</span>
          <strong>{intakeStageTitles[name]}</strong>
        </button>
        {reason && <span id={id + "-help"} hidden>{reason}</span>}
      </li>;
    })}
  </ol>;
}

export function ReceiptExpiryDate({ value, onChange, id, collapsible }: {
  value: string; onChange: (value: string) => void; id?: string; collapsible?: boolean;
}) {
  const field = <label className="si-field"><span>소비기한(선택)</span>
    <input id={id} type="date" min="1900-01-01" max="2200-12-31" value={value} onChange={event => onChange(event.target.value)} />
  </label>;
  return collapsible ? <details className="si-expiry-option">
    <summary>{value ? `소비기한 · ${value}` : "소비기한 추가"}</summary>{field}
  </details> : field;
}

type SummaryLine = { key: string; itemId: string; newId: string; name: string; spec: string; unit: string; quantity: string; unitPrice: string; expiresOn?: string };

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
          <th scope="row">{line.name || "물품명 미입력"}{line.expiresOn && <small>소비기한 {line.expiresOn}</small>}</th><td>{line.spec || "미기재"}</td>
          <td>{line.quantity || "미입력"} {line.unit}</td><td>{line.unitPrice.trim() && Number.isSafeInteger(price) && price >= 0 ? won(price) : "미기재"}</td>
          <td>{amount === null ? "미확인" : won(amount)}</td></tr>;
      })}</tbody>
    </table></div>
    <p><strong>확인된 입고 금액 {won(total)}</strong>{unpriced > 0 && <small>금액 미확인 {unpriced}행 제외</small>}</p>
  </section>;
}
