import { useState, type ReactNode } from "react";
import type { InventoryLineEvidence } from "./inventory-receipt";
import { receiptNameNeedsReview, receiptSpecNeedsReview } from "./receipt-review-quality";
import "./inventory-receipt-table.css";

type ReceiptRow = {
  key: string; itemId: string; name: string; spec: string; unit: string; quantity: string; unitPrice: string;
  evidence?: InventoryLineEvidence;
};
type EditableField = "name" | "spec" | "unitPrice" | "quantity";
type Props<T extends ReceiptRow> = {
  lines: readonly T[];
  locked: boolean;
  onEdit: (key: string, field: EditableField, value: string) => void;
  onUnlink: (key: string) => void;
  renderDetails: (line: T, index: number) => ReactNode;
};

function integer(value: string, minimum: number) {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum ? number : null;
}
const won = (amount: number) => amount.toLocaleString("ko-KR") + "원";

function RowAmount({ line }: { line: ReceiptRow }) {
  const price = integer(line.unitPrice, 0), quantity = integer(line.quantity, 1);
  const product = price === null || quantity === null ? null : price * quantity;
  const total = product !== null && Number.isSafeInteger(product) ? product : null;
  const original = line.evidence?.lineAmount ?? null;
  const differs = total !== null && original !== null && total !== original;
  const matchesSupply = differs && total === line.evidence?.supplyAmount;
  return <div className="si-sheet-total">
    <strong>{total !== null ? won(total) : product === null ? "계산 대기" : "계산 확인"}</strong>
    {original !== null ? <small>원문 {won(original)}</small>
      : line.evidence && <small className="si-sheet-difference">원문 금액 확인 필요</small>}
    {differs && <small className={matchesSupply ? undefined : "si-sheet-difference"}>
      {matchesSupply ? "공급가액 일치" : "차이 " + won(Math.abs(total - original))}
    </small>}
  </div>;
}

export function InventoryReceiptTable<T extends ReceiptRow>({ lines, locked, onEdit, onUnlink, renderDetails }: Props<T>) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  return <div className="si-table-wrap si-receipt-table-wrap" role="region" aria-label="증빙 품목 검수표">
    <table className="si-receipt-summary-table">
      <colgroup><col className="si-sheet-name-col" /><col className="si-sheet-price-col" /><col className="si-sheet-quantity-col" /><col className="si-sheet-amount-col" /></colgroup>
      <thead><tr><th scope="col">품명 · 규격</th><th scope="col">단가 (원)</th><th scope="col">수량</th><th scope="col">금액 (원)</th></tr></thead>
      {lines.map((line, index) => {
        const expanded = expandedKey === line.key;
        const prefix = "si-line-" + line.key + "-";
        const rowLabel = String(index + 1) + "행";
        return <tbody key={line.key} className="si-receipt-line" aria-label={rowLabel}>
          <tr className="si-receipt-summary-row" data-expanded={expanded} onKeyDown={event => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
              event.preventDefault(); event.target.blur();
            }
          }}>
            <th scope="row">
              {line.itemId ? <span className="si-sheet-linked-name">{line.name}</span>
                : <input id={prefix + "name"} aria-label="물품명" disabled={locked} placeholder="품명 입력" maxLength={200} required value={line.name}
                    onChange={event => onEdit(line.key, "name", event.target.value)} />}
              {line.itemId
                ? <small className="si-sheet-spec">{line.spec || "규격 미기재"}</small>
                : <input id={prefix + "spec"} className="si-sheet-spec" aria-label="규격" disabled={locked} placeholder="규격 미기재" maxLength={200} value={line.spec}
                    onChange={event => onEdit(line.key, "spec", event.target.value)} />}
              {line.evidence?.productCode && <small className="si-sheet-source-code">코드 {line.evidence.productCode}</small>}
              {!line.itemId && line.evidence && (receiptNameNeedsReview(line.name, line.evidence.warnings) || receiptSpecNeedsReview(line.evidence.warnings)) &&
                <small className="si-sheet-spelling">품명·규격을 원본과 대조하세요</small>}
              <button id={prefix + "details"} type="button" className="si-receipt-toggle" aria-expanded={expanded}
                aria-label={rowLabel + (expanded ? " 상세 닫기" : " 상세 보기")} aria-controls={expanded ? prefix + "panel" : undefined}
                onClick={() => setExpandedKey(expanded ? null : line.key)}>{rowLabel} · {expanded ? "접기" : "상세"} <span aria-hidden="true">{expanded ? "▴" : "▾"}</span></button>
            </th>
            {(["unitPrice", "quantity"] as const).map(field => {
              const isQuantity = field === "quantity";
              const value = line[field];
              const invalid = value !== "" && integer(value, isQuantity ? 1 : 0) === null;
              return <td key={field} className="si-sheet-number">
                <input id={prefix + field} type="number" inputMode="numeric" min={isQuantity ? 1 : 0} step={1}
                  aria-label={isQuantity ? "수량" : "단가(선택)"} aria-invalid={invalid || undefined}
                  required={isQuantity} disabled={locked} placeholder={isQuantity ? "수량" : "미기재"} value={value}
                  onChange={event => onEdit(line.key, field, event.target.value)} />
                {isQuantity && line.unit && <small>{line.unit}</small>}
              </td>;
            })}
            <td className="si-sheet-amount"><RowAmount line={line} /></td>
          </tr>
          {expanded && <tr className="si-receipt-expanded-row"><td colSpan={4} id={prefix + "panel"}>
            {line.itemId && !locked && <button type="button" onClick={() => {
              onUnlink(line.key);
              requestAnimationFrame(() => document.getElementById(prefix + "name")?.focus());
            }}>연결 해제 후 품명 수정</button>}
            {renderDetails(line, index)}
          </td></tr>}
        </tbody>;
      })}
    </table>
  </div>;
}
