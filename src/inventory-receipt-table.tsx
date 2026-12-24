import { useState, type ReactNode } from "react";
import { isReceiptShipping, receiptQuantity, type InventoryLineEvidence, type ReceiptCellSources } from "./inventory-receipt";
import { stockLocations } from "./inventory-stock-presets";
import { printedPackChoice } from "./receipt-review-unit";
import {
  inventorySheetColumns, inventorySheetLabels,
  type InventoryScanField, type InventorySheetColumnKey,
} from "./inventory-sheet-columns";
import "./inventory-receipt-table.css";

type ReceiptRow = {
  fromGpt?: boolean;
  inlineUnit?: boolean; unitConcern?: string; unitFromCatalog?: boolean;
  reviewOriginal?: { spec?: string; unit?: string }; cellSources?: ReceiptCellSources;
  gptCalculated?: string;
  gptCaution?: boolean;
  key: string; itemId: string; name: string; spec: string; unit: string; quantity: string; unitPrice: string;
  location: string; category: string; unitSuggested?: boolean; specNotPrinted?: boolean; evidence?: InventoryLineEvidence;
};
type EditableField = Exclude<InventoryScanField, "amount">;
type Props<T extends ReceiptRow> = {
  lines: readonly T[];
  showSourceRows?: boolean;
  actions?: ReactNode;
  locked: boolean;
  pendingReview: ReadonlySet<string>;
  onEdit: (key: string, field: EditableField, value: string) => void;
  onEditUnit?: (key: string, value: string) => void;
  onFinishIdentity: (key: string) => void;
  onUnlink?: (key: string) => void;
  numberFor?: (line: T) => { serial: number; productCode: string } | undefined;
  onScanCell?: (key: string, field: InventoryScanField) => void;
  scanDisabledReason?: string;
  activeScan?: { lineKey: string; field: InventoryScanField } | null;
  onRemove?: (line: T, index: number) => void;
  renderWarning?: (line: T, index: number) => ReactNode;
  renderSource?: (line: T, index: number) => ReactNode;
  renderDetails: (line: T, index: number) => ReactNode;
};

const numberLimits = {
  quantity: { min: 1, max: 1_000_000 },
  unitPrice: { min: 0, max: 10_000_000_000 },
} as const;

function receiptNumber(line: ReceiptRow, field: keyof typeof numberLimits) {
  const value = field === "quantity" ? receiptQuantity(line.quantity) : line[field].trim();
  if (!value) return null;
  const number = Number(value);
  const { min, max } = numberLimits[field];
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}
const won = (amount: number) => amount.toLocaleString("ko-KR") + "원";

type EvidenceField = NonNullable<InventoryLineEvidence["unconfirmedFields"]>[number];

export function receiptValueUnread(
  evidence: InventoryLineEvidence | undefined, field: EvidenceField, value: string | number | null,
) {
  return evidence?.unconfirmedFields?.includes(field) === true &&
    (value === null || (typeof value === "string" && !value.trim()));
}

function RowAmount({ line }: { line: ReceiptRow }) {
  if (isReceiptShipping(line.name)) return <small>배송비 · 입고 및 합계 제외</small>;
  const price = receiptNumber(line, "unitPrice"), quantity = receiptNumber(line, "quantity");
  const product = price === null || quantity === null ? null : price * quantity;
  const total = product !== null && Number.isSafeInteger(product) ? product : null;
  const original = line.evidence?.lineAmount ?? null;
  if (line.fromGpt && product === null && original !== null) {
    return <div className="si-sheet-total">
      <strong>GPT {won(original)}</strong>
      <small className="si-sheet-difference">검수 합계 제외</small>
    </div>;
  }
  const differs = total !== null && original !== null && total !== original;
  const matchesSupply = differs && total === line.evidence?.supplyAmount;
  return <div className="si-sheet-total">
    <strong>{total !== null ? won(total) : product === null ? "계산 대기" : "계산 확인"}</strong>
    {original !== null ? <small>{line.fromGpt ? "GPT" : "원문"} {won(original)}</small>
      : receiptValueUnread(line.evidence, "lineAmount", original) &&
        <small className="si-receipt-unread">{line.fromGpt ? line.gptCaution ? "GPT 금액 확인 필요" : "GPT 금액 미기재" : "원문 금액을 읽지 못함"}</small>}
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
  name: "물품명 입력", spec: "규격", quantity: "1", unitPrice: "미기재",
  location: "위치 입력", category: "관 > 항 > 목",
};

export function InventoryReceiptTable<T extends ReceiptRow>({
  lines, showSourceRows, actions, locked, pendingReview, onEdit, onEditUnit, onFinishIdentity, onUnlink, numberFor, onScanCell, scanDisabledReason, activeScan,
  onRemove, renderWarning, renderDetails, renderSource,
}: Props<T>) {
  const [panel, setPanel] = useState<{ key: string; kind: "details" | "warning" } | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const columns = inventorySheetColumns(true).filter(({ key }) => showDetails || (key !== "productCode" && key !== "location"));
  const columnCount = columns.length + 1;
  const unnamed = lines.filter(line => !line.itemId && !line.name.trim());
  const breaks = lines.flatMap((line, index) => {
    const previous = lines[index - 1]?.evidence?.source, here = line.evidence?.source;
    if (!previous?.printedNumber || !here?.printedNumber || previous.page !== here.page ||
        previous.sheet !== here.sheet || previous.filename !== here.filename ||
        Number(here.printedNumber) === Number(previous.printedNumber) + 1) return [];
    return [`${previous.printedNumber} → ${here.printedNumber}`];
  });
  return <>
    <datalist id="si-receipt-locations">{stockLocations.map(value => <option key={value} value={value} />)}</datalist>
    <div className="si-receipt-table-tools">
      <div className="si-receipt-names">
        <h3 id="si-receipt-heading" tabIndex={-1}>물품 검수 {lines.length}행</h3>
        <span>물품명 입력 {lines.length - unnamed.length}/{lines.length}행</span>
        {unnamed.length > 0 && <button type="button" disabled={locked}
          onClick={() => document.getElementById("si-line-" + unnamed[0].key + "-name")?.focus()}>
          빈 물품명 {unnamed.length}행 확인
        </button>}
      </div>
      <button type="button" id="si-receipt-columns" className="si-sheet-columns" aria-expanded={showDetails}
        onClick={() => setShowDetails(value => !value)}>고유번호·보관 위치 {showDetails ? "숨기기" : "보기"}</button>
      {actions}
    </div>
    {breaks.length > 0 && <p className="si-ordinal-review" role="status">
      원문 연번이 이어지지 않습니다. {breaks.slice(0, 3).join(", ")}{breaks.length > 3 && ` 외 ${breaks.length - 3}곳`} · 원본과 대조하세요.
    </p>}
    <div className="si-table-wrap si-receipt-table-wrap" role="region" aria-label="증빙 품목 검수표" tabIndex={0}>
      <table className="si-receipt-summary-table" data-details={showDetails}>
        <colgroup>{columns.map(({ key }) => <col key={key} className={`si-sheet-${key}-col`} />)}<col className="si-sheet-actions-col" /></colgroup>
        <thead><tr>{columns.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}<th scope="col">관리</th></tr></thead>
        {lines.map((line, index) => {
          const warning = renderWarning?.(line, index);
          const expanded = panel?.key === line.key && panel.kind === "details";
          const showingWarning = !!warning && panel?.key === line.key && panel.kind === "warning";
          const prefix = "si-line-" + line.key + "-";
          const rowLabel = String(index + 1) + "행";
          const pack = printedPackChoice(line);
          const hasChoice = pack && pack !== line.unit;
          function chooseUnit(value: string, keyboard: boolean) {
            if (locked || !onEditUnit || line.itemId) return;
            onEditUnit(line.key, value);
            // Keep keyboard focus on this line without summoning a virtual keyboard after a tap.
            const input = document.getElementById(prefix + "unit");
            (keyboard ? input : input?.closest("tr"))?.focus({ preventScroll: true });
          }
          const itemNumber = numberFor?.(line);
          const pendingNumber = line.itemId ? "원장 확인 필요" : "등록 시 부여";
          const printedNumber = line.evidence?.source.printedNumber;

          function cell(field: InventorySheetColumnKey): ReactNode {
            if (field === "serial") return <>
              <button id={prefix + "details"} type="button" className="si-receipt-toggle" data-disclosure="" aria-expanded={expanded}
                aria-label={rowLabel + (expanded ? " 상세 닫기" : " 상세 보기")} aria-controls={expanded ? prefix + "panel" : undefined}
                onClick={() => setPanel(expanded ? null : { key: line.key, kind: "details" })}>{rowLabel} 상세</button>
              {showSourceRows && line.evidence?.source.page && <small className="si-sheet-source-location">
                {line.evidence.source.page}쪽 {line.evidence.source.row}행</small>}
              {printedNumber && <small className="si-sheet-source-number">원문 연번 {printedNumber}</small>}
              {(!printedNumber || itemNumber || line.itemId) &&
                <span className={itemNumber ? "si-sheet-id" : "si-sheet-pending"}>{itemNumber?.serial ?? pendingNumber}</span>}
            </>;
            if (field === "productCode") return <span className={itemNumber ? "si-sheet-id" : "si-sheet-pending"}>{itemNumber?.productCode ?? pendingNumber}</span>;
            const numeric = field === "unitPrice" || field === "quantity";
            const unread = (field === "name" || field === "spec" || numeric) &&
              (field !== "spec" || !line.specNotPrinted) && receiptValueUnread(line.evidence, field, line[field]);
            const unreadId = prefix + field + "-unread";
            const disputed = line.fromGpt && line.gptCaution && numeric;
            const unreadLabel = line.fromGpt
              ? "GPT " + inventorySheetLabels[field] + (disputed ? " 확인 필요" : " 미기재")
              : "원문에서 읽지 못함";
            // Replenishments keep the existing identity, specification and storage location.
            if (line.itemId && (field === "spec" || field === "location")) {
              return <><span className="si-sheet-linked-name">{line[field] || "미기재"}</span>
                {unread && <small className="si-receipt-unread">{unreadLabel}</small>}</>;
            }
            const scanLabel = `${index + 1}번 ${inventorySheetLabels[field]} 스캔`;
            const pending = pendingReview.has(line.key + "/" + field);
            const control = field === "amount" ? <RowAmount line={line} /> :
               field === "name" && line.itemId ? <span className="si-sheet-linked-name">{line.name}</span> :
                <input id={prefix + field} type={numeric ? "number" : "text"} inputMode={numeric ? "numeric" : undefined}
                  min={numeric ? numberLimits[field].min : undefined} max={numeric ? numberLimits[field].max : undefined}
                  step={numeric ? 1 : undefined}
                  maxLength={numeric ? undefined : field === "location" ? 120 : field === "category" ? 80 : 200}
                  aria-label={fieldLabels[field]} title={numeric ? undefined : line[field] || undefined}
                  aria-invalid={field === "name" && unread || (numeric && line[field] !== "" && receiptNumber(line, field) === null) || undefined}
                  aria-describedby={unread ? unreadId : pending && warning ? prefix + "warning" : undefined}
                  data-review={pending || undefined}
                  list={field === "location" ? "si-receipt-locations" : undefined}
                  required={field === "name"}
                  disabled={locked} placeholder={disputed && field === "unitPrice" ? "미확인" : fieldPlaceholders[field]} value={line[field]}
                  onBlur={field === "name" || field === "spec" ? () => onFinishIdentity(line.key) : undefined}
                  onChange={event => onEdit(line.key, field, event.target.value)} />;
            return <>
              {field === "category" ? <div className="si-receipt-category">
                {control}
                {!!warning && <button type="button" className="si-row-warning" id={prefix + "warning"} aria-label={rowLabel + " 원본 확인"}
                  title={rowLabel + " 원본 확인"} aria-expanded={showingWarning} aria-controls={showingWarning ? prefix + "checks" : undefined}
                  onClick={() => setPanel(showingWarning ? null : { key: line.key, kind: "warning" })}>!</button>}
              </div> : (line.fromGpt || showSourceRows) && !line.itemId && (field === "name" || field === "spec")
                ? <span className="si-sheet-wrapped">{control}<span aria-hidden="true">{line[field]}</span></span>
                : control}
              {field === "name" && line.evidence?.productCode && <small className="si-sheet-source-code">매장 상품코드 {line.evidence.productCode}</small>}
              {field === "unitPrice" && line.gptCalculated && line.unitPrice === line.gptCalculated && <small>계산 단가</small>}
              {unread ? <small id={unreadId} className="si-receipt-unread">{unreadLabel}</small>
                : pending && !warning && <small className="si-sheet-spelling">원본 대조 필요</small>}
              {field === "quantity" && ((line.fromGpt || line.inlineUnit) && !line.itemId ? <>
                <input id={prefix + "unit"} type="text" data-field="unit" aria-label="단위" placeholder="단위" maxLength={30}
                  value={line.unit} disabled={locked || !onEditUnit} title={line.unit || undefined}
                  aria-invalid={!!line.unitConcern || undefined}
                  aria-describedby={line.unitConcern || line.unitSuggested || line.unitFromCatalog ? prefix + "unit-note" : undefined}
                  onChange={event => onEditUnit?.(line.key, event.target.value)} />
                {!line.unitConcern && (line.unitSuggested || line.unitFromCatalog) && <small className="si-unit-origin" id={prefix + "unit-note"}>
                  {line.unitSuggested ? "기본값 · 수정 가능" : "대장 단위"}
                </small>}
              </> : line.unit ? <small>{line.unit}{line.unitFromCatalog ? " · 대장" : line.unitSuggested && " · 기본값"}</small> :
                receiptValueUnread(line.evidence, "unit", line.unit) &&
                  <small className="si-receipt-unread">{line.fromGpt ? line.gptCaution ? "GPT 단위 확인 필요" : "GPT 단위 미기재" : "단위를 읽지 못함"}</small>)}
              {(expanded || activeScan) && !scanDisabledReason && onScanCell && <button type="button" className="si-cell-scan" data-scan-field={field} aria-label={scanLabel}
                aria-controls="si-receipt-region-workspace" aria-pressed={activeScan?.lineKey === line.key && activeScan.field === field}
                title={scanLabel}
                disabled={locked}
                onClick={() => onScanCell?.(line.key, field)}>영역</button>}
            </>;
          }

          return <tbody key={line.key} className="si-receipt-line" aria-label={rowLabel}>
            <tr className="si-receipt-summary-row" tabIndex={-1} data-expanded={expanded || showingWarning} onKeyDown={event => {
              if (!(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing ||
                  event.altKey || event.metaKey || event.ctrlKey || !["Enter", "ArrowUp", "ArrowDown"].includes(event.key)) return;
              const field = event.target.closest<HTMLElement>("[data-field]")?.dataset.field;
              if (!field) return;
              const step = event.key === "ArrowUp" || event.key === "Enter" && event.shiftKey ? -1 : 1;
              for (let row = index + step; row >= 0 && row < lines.length; row += step) {
                const next = document.getElementById("si-line-" + lines[row].key + "-" + field);
                if (!(next instanceof HTMLInputElement) || next.disabled) continue;
                event.preventDefault(); next.focus(); next.select(); return;
              }
              event.preventDefault();
              if (event.key === "Enter") event.target.blur();
            }}>
              {columns.map(({ key, label }) => {
                const Tag = key === "name" ? "th" : "td";
                return <Tag key={key} scope={Tag === "th" ? "row" : undefined} data-field={key} data-label={label}
                  className={key === "quantity" || key === "unitPrice" ? "si-sheet-number" : undefined}>{cell(key)}</Tag>;
              })}
              <td className="si-receipt-actions">
                <button type="button" className="si-receipt-delete" id={prefix + "delete"} aria-label={rowLabel + " 삭제"}
                  disabled={locked || !onRemove} onClick={() => onRemove?.(line, index)}>삭제</button>
              </td>
            </tr>
            {line.unitConcern && (line.fromGpt || line.inlineUnit) && !line.itemId &&
              <tr className="si-receipt-warning-row"><td colSpan={columnCount}>
                <div className="si-unit-resolution" role="group" aria-label={rowLabel + " 단위 대조"}>
                  <span id={prefix + "unit-note"}>{hasChoice && <b>규격 {line.spec} · </b>}{line.unitConcern}</span>
                  {hasChoice && <button type="button" className="si-check-unit" disabled={locked || !onEditUnit}
                    aria-label={rowLabel + " 규격의 " + pack + " 선택"} onClick={event => chooseUnit(pack, event.detail === 0)}>{pack} 선택</button>}
                  {line.unit && <button type="button" className="si-check-unit" disabled={locked || !onEditUnit}
                    aria-label={rowLabel + (hasChoice ? " " + line.unit + " 유지" : " 단위 확인")} onClick={event => chooseUnit(line.unit, event.detail === 0)}>
                    {hasChoice ? line.unit + " 유지" : "단위 확인"}</button>}
                </div>
              </td></tr>}
            {showingWarning && <tr className="si-receipt-warning-row"><td colSpan={columnCount} id={prefix + "checks"}
              onKeyDown={event => {
                if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
                setPanel(null);
                document.getElementById(prefix + "warning")?.focus();
              }}>
              {warning}
            </td></tr>}
            {expanded && <tr className="si-receipt-expanded-row"><td colSpan={columnCount} id={prefix + "panel"}>
              {line.itemId && !locked && onUnlink && <button type="button" onClick={() => {
                onUnlink(line.key);
                requestAnimationFrame(() => document.getElementById(prefix + "name")?.focus());
              }}>연결 해제 후 품명 수정</button>}
              {renderDetails(line, index)}
              {renderSource?.(line, index)}
            </td></tr>}
          </tbody>;
        })}
      </table>
    </div>
  </>;
}
