import type { ReactNode } from "react";
import type { InventoryLineEvidence } from "./inventory-receipt";
import type { ReceiptCellException, ReceiptReviewField } from "./receipt-review-quality";

type QueueLine = {
  key: string; name: string; spec: string; quantity: string; unitPrice: string; itemId: string; unit: string;
  evidence?: InventoryLineEvidence; raw: string;
};
type Props = {
  entries: { row: number; line: QueueLine; issue: ReceiptCellException }[];
  disabled: boolean;
  renderSource?: (line: QueueLine) => ReactNode;
  onEdit: (line: QueueLine, field: ReceiptReviewField) => void;
  canEdit: (line: QueueLine, field: ReceiptReviewField) => boolean;
  onScan?: (line: QueueLine, field: ReceiptReviewField | "unitPrice") => void;
  onAcknowledge: (line: QueueLine, issue: ReceiptCellException) => void;
};

export function ReceiptExceptionQueue({ entries, disabled, renderSource, onEdit, canEdit, onScan, onAcknowledge }: Props) {
  if (!entries.length) return null;
  return <section className="si-cell-exceptions" aria-label="원본 대조가 필요한 셀">
    <h3 aria-live="polite">원본과 대조할 항목 {entries.length}건</h3>
    <ul>{entries.map(({ row, line, issue }) => {
      const source = line.evidence?.source;
      const position = source && [source.sheet, source.page && source.page + "쪽", source.row + "행"].filter(Boolean).join(" · ");
      const value = issue.field === "quantity"
        ? [line.quantity && line.quantity + (line.unit || ""), line.unitPrice && Number(line.unitPrice).toLocaleString("ko-KR") + "원"].filter(Boolean).join(" × ")
        : line[issue.field];
      const fixed = !!line.itemId && (issue.field === "name" || issue.field === "spec");
      return <li key={line.key + issue.field}>
        <div><strong>{row + 1}행 {issue.label}</strong><span className="si-cell-read-value">{value || "미입력"}</span></div>
        <p>{issue.reason}</p>
        {position && !renderSource && <small>원문 {position}</small>}
        {line.evidence?.productCode && <small>상품코드 <code>{line.evidence.productCode}</code></small>}
        {renderSource ? renderSource(line) : line.raw.trim() && <details><summary>이 행의 판독 원문</summary><p className="si-raw">{line.raw}</p></details>}
        <div className="si-actions">
          {canEdit(line, issue.field) && <button type="button" disabled={disabled} onClick={() => onEdit(line, issue.field)}>{fixed ? "물품 연결 확인" : "직접 수정"}</button>}
          {onScan && !(fixed && issue.field === "spec") && <button type="button" disabled={disabled}
            onClick={() => onScan(line, issue.field)}>원본 영역 읽기</button>}
          {onScan && issue.label === "수량·단가" && <button type="button" disabled={disabled}
            onClick={() => onScan(line, "unitPrice")}>단가 영역 읽기</button>}
          {!issue.requiresEntry && <button type="button" disabled={disabled} onClick={() => onAcknowledge(line, issue)}>원본과 일치</button>}
        </div>
      </li>;
    })}</ul>
  </section>;
}
