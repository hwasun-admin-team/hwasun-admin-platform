import { useState, type ReactNode } from "react";
import type { InventoryLineEvidence } from "./inventory-receipt";
import { receiptNameNeedsReview, receiptSpecNeedsReview } from "./receipt-review-quality";
import {
  inventorySheetColumns, inventorySheetLabels, InventorySheetColumnToggle,
  type InventoryScanField, type InventorySheetColumnKey,
} from "./inventory-sheet-columns";
import "./inventory-receipt-table.css";

type ReceiptRow = {
  key: string; itemId: string; name: string; spec: string; unit: string; quantity: string; unitPrice: string;
  location: string; category: string; evidence?: InventoryLineEvidence;
};
type EditableField = Exclude<InventoryScanField, "amount">;
type Props<T extends ReceiptRow> = {
  lines: readonly T[];
  locked: boolean;
  onEdit: (key: string, field: EditableField, value: string) => void;
  onFinishIdentity: (key: string) => void;
  onUnlink?: (key: string) => void;
  numberFor?: (line: T) => { serial: number; productCode: string } | undefined;
  onScanCell?: (key: string, field: InventoryScanField) => void;
  scanDisabledReason?: string;
  activeScan?: { lineKey: string; field: InventoryScanField } | null;
  renderDetails: (line: T, index: number) => ReactNode;
};

const numberLimits = {
  quantity: { min: 1, max: 1_000_000 },
  unitPrice: { min: 0, max: 10_000_000_000 },
} as const;

function receiptNumber(line: ReceiptRow, field: keyof typeof numberLimits) {
  const value = line[field].trim();
  if (!value) return null;
  const number = Number(value);
  const { min, max } = numberLimits[field];
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}
const won = (amount: number) => amount.toLocaleString("ko-KR") + "원";

function RowAmount({ line }: { line: ReceiptRow }) {
  const price = receiptNumber(line, "unitPrice"), quantity = receiptNumber(line, "quantity");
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

const fieldLabels: Record<EditableField, string> = {
  name: "물품명", spec: "규격(선택)", quantity: "수량", unitPrice: "단가(선택)",
  location: "보관 위치(선택)", category: "구분(분류)",
};
const fieldPlaceholders: Record<EditableField, string> = {
  name: "물품명 입력", spec: "규격", quantity: "수량", unitPrice: "미기재",
  location: "위치 입력", category: "관 > 항 > 목",
};

export function InventoryReceiptTable<T extends ReceiptRow>({
  lines, locked, onEdit, onFinishIdentity, onUnlink, numberFor, onScanCell, scanDisabledReason, activeScan, renderDetails,
}: Props<T>) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const columns = inventorySheetColumns(showDetails);
  return <>
    <div className="si-receipt-table-tools">
      <span>포장 규격은 물품명에 표시합니다. 10개입 상품을 2팩 샀다면 수량은 2, 단가는 1팩 가격입니다.</span>
      <InventorySheetColumnToggle id="si-receipt-columns" expanded={showDetails} onChange={setShowDetails} />
    </div>
    <div className="si-table-wrap si-receipt-table-wrap" role="region" aria-label="증빙 품목 검수표" tabIndex={0}>
      <table className="si-receipt-summary-table" data-details={showDetails}>
        <colgroup>{columns.map(({ key }) => <col key={key} className={`si-sheet-${key}-col`} />)}</colgroup>
        <thead><tr>{columns.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
        {lines.map((line, index) => {
          const expanded = expandedKey === line.key;
          const prefix = "si-line-" + line.key + "-";
          const rowLabel = String(index + 1) + "행";
          const itemNumber = numberFor?.(line);
          const pendingNumber = line.itemId ? "원장 확인 필요" : "등록 시 부여";

          function cell(field: InventorySheetColumnKey): ReactNode {
            if (field === "serial") return <>
              <span className={itemNumber ? "si-sheet-id" : "si-sheet-pending"}>{itemNumber?.serial ?? pendingNumber}</span>
              <button id={prefix + "details"} type="button" className="si-receipt-toggle" aria-expanded={expanded}
                aria-label={rowLabel + (expanded ? " 상세 닫기" : " 상세 보기")} aria-controls={expanded ? prefix + "panel" : undefined}
                onClick={() => setExpandedKey(expanded ? null : line.key)}>{rowLabel} {expanded ? "접기" : "상세"}</button>
            </>;
            if (field === "productCode") return <span className={itemNumber ? "si-sheet-id" : "si-sheet-pending"}>{itemNumber?.productCode ?? pendingNumber}</span>;
            // Replenishments keep the existing identity, specification and storage location.
            if (line.itemId && (field === "spec" || field === "location")) {
              return <span className="si-sheet-linked-name">{line[field] || "미기재"}</span>;
            }
            const numeric = field === "unitPrice" || field === "quantity";
            const scanLabel = `${index + 1}번 ${inventorySheetLabels[field]} 스캔`;
            return <>
              {field === "amount" ? <RowAmount line={line} /> :
               field === "name" && line.itemId ? <span className="si-sheet-linked-name">{line.name}</span> :
                <input id={prefix + field} type={numeric ? "number" : "text"} inputMode={numeric ? "numeric" : undefined}
                  min={numeric ? numberLimits[field].min : undefined} max={numeric ? numberLimits[field].max : undefined}
                  step={numeric ? 1 : undefined}
                  maxLength={numeric ? undefined : field === "location" ? 120 : field === "category" ? 80 : 200}
                  aria-label={fieldLabels[field]}
                  aria-invalid={numeric && line[field] !== "" && receiptNumber(line, field) === null || undefined}
                  required={field === "name" || field === "quantity" || field === "category"}
                  disabled={locked} placeholder={fieldPlaceholders[field]} value={line[field]}
                  onBlur={field === "name" || field === "spec" ? () => onFinishIdentity(line.key) : undefined}
                  onChange={event => onEdit(line.key, field, event.target.value)} />}
              {field === "name" && line.evidence?.productCode && <small className="si-sheet-source-code">코드 {line.evidence.productCode}</small>}
              {field === "name" && !line.itemId && line.evidence && (receiptNameNeedsReview(line.name, line.evidence.warnings) || receiptSpecNeedsReview(line.evidence.warnings)) &&
                <small className="si-sheet-spelling">품명·규격을 원본과 대조하세요</small>}
              {field === "quantity" && line.unit && <small>{line.unit}</small>}
              <button type="button" className="si-cell-scan" data-scan-field={field} aria-label={scanLabel}
                aria-controls="si-receipt-region-workspace" aria-pressed={activeScan?.lineKey === line.key && activeScan.field === field}
                title={scanDisabledReason || (onScanCell ? scanLabel : "이미지 또는 PDF 원본을 먼저 선택하세요.")}
                disabled={locked || !onScanCell || !!scanDisabledReason}
                onClick={() => onScanCell?.(line.key, field)}>스캔</button>
            </>;
          }

          return <tbody key={line.key} className="si-receipt-line" aria-label={rowLabel}>
            <tr className="si-receipt-summary-row" data-expanded={expanded} onKeyDown={event => {
              if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
                event.preventDefault(); event.target.blur();
              }
            }}>
              {columns.map(({ key, label }) => {
                const Tag = key === "name" ? "th" : "td";
                return <Tag key={key} scope={Tag === "th" ? "row" : undefined} data-field={key} data-label={label}
                  className={key === "quantity" || key === "unitPrice" ? "si-sheet-number" : undefined}>{cell(key)}</Tag>;
              })}
            </tr>
            {expanded && <tr className="si-receipt-expanded-row"><td colSpan={columns.length} id={prefix + "panel"}>
              {line.itemId && !locked && onUnlink && <button type="button" onClick={() => {
                onUnlink(line.key);
                requestAnimationFrame(() => document.getElementById(prefix + "name")?.focus());
              }}>연결 해제 후 품명 수정</button>}
              {renderDetails(line, index)}
            </td></tr>}
          </tbody>;
        })}
      </table>
    </div>
  </>;
}
