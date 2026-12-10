import { useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { FieldWorkflowGuide } from "./field-workflow-guide";
import { inventoryPackageName } from "./inventory-package-name";
import { ReceiptExpiryDate } from "./inventory-intake-flow";
import { InventoryDialog } from "./inventory-dialog";
import { inventoryOrderReceiptTarget, inventoryOrderRows, readInventoryOrder, validateOrderReceipt, type InventoryOrderReceiptTarget } from "./inventory-orders";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-orders-workspace.css";

export type OrderDelivery = { date: string; expiresOn?: string; quantity: number; unitPrice: number | null; reference: string; category: string };

export function newOrderDeliveryFields(category: string) {
  return { date: seoulToday(), expiresOn: "", quantity: "", price: "", reference: "", category, confirmed: false };
}
export type OrderDeliveryFields = ReturnType<typeof newOrderDeliveryFields>;

const quantityText = (quantity: number, unit: string) => quantity.toLocaleString("ko-KR") + (unit ? " " + unit : "");

function OrderReceiptQuantities({ target, unit, quantity }: { target: InventoryOrderReceiptTarget; unit: string; quantity: number | null }) {
  const terms = readInventoryOrder(target.orderNote);
  if (!terms) return null;
  return <div className="si-order-quantities">
    <p>검수 시작 시 잔량 <strong>{quantityText(target.remaining, unit)}</strong></p>
    <dl aria-label="발주와 입고 수량">
      <div><dt>발주 수량</dt><dd>{quantityText(terms.quantity, unit)}</dd></div>
      <div><dt>누적 입고</dt><dd>{quantityText(terms.quantity - target.remaining, unit)}</dd></div>
      <div><dt>이번 입고</dt><dd>{quantity === null ? "—" : quantityText(quantity, unit)}</dd></div>
      <div><dt>입고 후 남을 수량</dt><dd aria-live="polite">{quantity === null ? "—" : quantityText(target.remaining - quantity, unit)}</dd></div>
    </dl>
  </div>;
}

export function OrderDeliveryDialog({ snapshot, target, category, fields, onChange, busy, pending, status, onRetry, onClose, onEvidence, onSubmit }: {
  snapshot: InventorySnapshot; target: InventoryOrderReceiptTarget; category: string; busy: boolean; pending: boolean; status: string;
  fields: OrderDeliveryFields; onChange: (patch: Partial<OrderDeliveryFields>) => void;
  onRetry: () => void; onClose: () => void; onEvidence: () => void; onSubmit: (delivery: OrderDelivery) => void;
}) {
  const { date, quantity, price, reference, category: group, confirmed } = fields;
  const item = snapshot.operations.items.find(record => record.id === target.itemId);
  const problem = useMemo(() => validateOrderReceipt(snapshot, target,
    [{ itemId: target.itemId, quantity: quantity === "" ? target.remaining : Number(quantity) }]), [snapshot, target, quantity]);
  const terms = readInventoryOrder(target.orderNote);
  const unit = terms?.unit ?? item?.data.unit ?? "";
  const spec = terms?.spec ?? item?.data.spec ?? "";
  const itemName = inventoryPackageName(terms?.itemName ?? item?.data.name ?? "물품 확인 필요", spec);
  const quantityReady = !!quantity && !problem;
  return <InventoryDialog title="발주 입고 검수" closeDisabled={busy && !pending} onClose={onClose}>
    <div className="si-order-receipt-heading">
      <h3>{itemName}{spec && !itemName.includes(spec) && " · " + spec}</h3>
      <p>{target.vendor} · {target.reference}</p>
    </div>
    <OrderReceiptQuantities target={target} unit={unit} quantity={quantityReady && !pending ? Number(quantity) : null} />
    <FieldWorkflowGuide guide="receiving" />
    <form onSubmit={event => {
        event.preventDefault();
        if (!confirmed || busy || pending || !quantityReady) return;
        onSubmit({ date, ...(fields.expiresOn ? { expiresOn: fields.expiresOn } : {}), quantity: Number(quantity), unitPrice: price ? Number(price) : null, reference: reference.trim(), category: group.trim() });
      }}>
      <fieldset disabled={busy || pending} className="si-order-form">
        <div className="si-order-receipt-quantity">
          <label className="si-field"><span>실수령 수량</span><input type="number" inputMode="numeric"
            min="1" max={target.remaining} step="1" required value={quantity}
            aria-describedby="si-order-quantity-help" onChange={e => onChange({ quantity: e.target.value, confirmed: false })} /></label>
          <button type="button" onClick={() => onChange({ quantity: String(target.remaining), confirmed: false })}>잔량 전부 입력</button>
          <p id="si-order-quantity-help" className="si-help">실제로 받은 수량을 입력하세요.{unit && ` 단위는 ${unit}입니다.`}</p>
        </div>
        {problem && <p role="alert" className="si-error">{problem}</p>}
        <div className="si-form-grid">
          <label className="si-field"><span>입고일</span><input type="date" required value={date} onChange={e => onChange({ date: e.target.value, confirmed: false })} /></label>
          <label className="si-field"><span>구매 단가</span><input type="number" inputMode="numeric" min="0" max="10000000000" step="1" value={price} placeholder="미기재" onChange={e => onChange({ price: e.target.value, confirmed: false })} /></label>
          <label className="si-field"><span>증빙번호</span><input maxLength={160} value={reference} onChange={e => onChange({ reference: e.target.value, confirmed: false })} /></label>
          {!category && <label className="si-field"><span>물품 구분</span><input required maxLength={80} value={group} onChange={e => onChange({ category: e.target.value, confirmed: false })} /></label>}
        </div>
        {snapshot.stockExpiries && <ReceiptExpiryDate value={fields.expiresOn} collapsible
          onChange={value => onChange({ expiresOn: value, confirmed: false })} />}
        <label className="admin-check-action"><input id="oi-purchase-confirm" type="checkbox" disabled={!quantityReady} checked={confirmed} onChange={e => onChange({ confirmed: e.target.checked })} />실제로 받은 물품과 수량을 확인했습니다.</label>
        <div className="si-actions si-order-receipt-actions"><button type="submit" className="si-primary" disabled={!confirmed || !quantityReady}>등록 · QR 라벨 받기</button>
          <button type="button" onClick={onEvidence}>증빙 파일로 검수</button></div>
      </fieldset>
    </form>
    {status && <p role="status">{status}</p>}
    {pending && <button type="button" onClick={onRetry}>같은 요청 결과 다시 확인</button>}
  </InventoryDialog>;
}

export function OrderLinkPicker({ snapshot, linked, receiptLines, disabled, suggestedId, allowLink, onLink, onUnlink, onDismissSuggestion }: {
  snapshot: InventorySnapshot; linked?: InventoryOrderReceiptTarget; disabled: boolean; suggestedId?: string;
  allowLink: boolean; onDismissSuggestion: () => void;
  receiptLines: ReadonlyArray<{ itemId: string; quantity: string }>;
  onLink: (target: InventoryOrderReceiptTarget) => string; onUnlink: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const linkedReference = useRef<HTMLElement>(null);
  const rows = useMemo(() => inventoryOrderRows(snapshot).filter(row => row.current && row.active && row.remaining > 0), [snapshot]);
  const showSuggestion = !!suggestedId && suggestedId !== linked?.orderId;
  const suggestion = showSuggestion ? rows.find(row => row.order.id === suggestedId) : undefined;
  const target = suggestion && inventoryOrderReceiptTarget(suggestion);
  if (!showSuggestion && (!allowLink || !linked && !rows.length)) return null;
  const ordered = suggestedId ? [...rows].sort((a,b) => Number(b.order.id === suggestedId) - Number(a.order.id === suggestedId)) : rows;
  const unit = linked ? readInventoryOrder(linked.orderNote)?.unit ?? snapshot.operations.items.find(record => record.id === linked.itemId)?.data.unit ?? "" : "";
  const lines = receiptLines.map(line => ({ itemId: line.itemId, quantity: Number(line.quantity) }));
  const quantity = linked && !validateOrderReceipt(snapshot, linked, lines) ? lines.reduce((total, line) => total + line.quantity, 0) : null;
  function connect(candidate: InventoryOrderReceiptTarget) {
    const message = onLink(candidate);
    setIssue(message);
    if (message) return;
    setOpen(false);
    requestAnimationFrame(() => linkedReference.current?.focus());
  }
  return <div className="si-order-linkbar">
    {showSuggestion && <section className="si-order-suggestion" aria-label="발주 연결 안내">
      <div>
        <strong>{suggestion ? suggestion.itemName : "선택한 발주 확인"}</strong>
        {suggestion && target && <p>{suggestion.order.vendor} · {target.reference}</p>}
        {suggestion ? <p>발주 {quantityText(suggestion.order.quantity, suggestion.unit)} · 누적 입고 {quantityText(suggestion.received, suggestion.unit)} · 잔량 {quantityText(suggestion.remaining, suggestion.unit)}</p>
          : <p>이 발주의 입고 가능 상태가 바뀌었습니다. 다른 발주를 선택하거나 일반 입고로 진행하세요.</p>}
        {suggestion && <p>{!allowLink ? "증빙을 불러온 뒤 품목과 실수령 수량을 확인하고 발주를 연결하세요."
          : linked ? "다른 발주가 연결된 검수표입니다. 여기 표시된 발주를 연결하려면 기존 연결을 해제하세요."
          : "검수표의 품목과 실수령 수량을 확인한 뒤 연결하세요."}</p>}
      </div>
      <div className="si-order-suggestion-actions">
        {allowLink && target && !linked && <button type="button" className="si-primary" disabled={disabled}
          onClick={() => connect(target)}>이 발주 연결</button>}
        <button type="button" disabled={disabled} onClick={() => { setIssue(""); onDismissSuggestion(); }}>
          {linked ? "기존 연결 유지" : "일반 입고로 계속"}
        </button>
      </div>
      {issue && !open && <p role="alert">{issue}</p>}
    </section>}
    {allowLink && (linked ? <><strong ref={linkedReference} tabIndex={-1}>{linked.reference}</strong><small>{linked.vendor}</small>
      <button type="button" disabled={disabled} onClick={onUnlink}>발주 연결 해제</button>
      <OrderReceiptQuantities target={linked} unit={unit} quantity={quantity} /></>
      : rows.length > 0 && <button type="button" aria-haspopup="dialog" disabled={disabled}
        onClick={() => { setIssue(""); setOpen(true); }}>{showSuggestion ? "다른 발주 선택" : "발주 연결"}</button>)}
    {open && <InventoryDialog title="검수표에 발주 연결" onClose={() => { setOpen(false); setIssue(""); }}>
      <p>원문의 물품·실수령 수량을 대조할 발주를 선택하세요.</p>
      <ul className="si-order-options">{ordered.map(row => <li key={row.order.id}>
        <button type="button" disabled={disabled} onClick={() => {
          const selected = inventoryOrderReceiptTarget(row);
          if (selected) connect(selected);
        }}><strong>{row.itemName}</strong> · {row.order.vendor}
          <small>발주 {quantityText(row.order.quantity, row.unit)} · 누적 입고 {quantityText(row.received, row.unit)} · 현재 잔량 {quantityText(row.remaining, row.unit)}</small>
          <small>{row.order.orderedOn} · {row.order.id.slice(0, 8).toUpperCase()}</small></button>
      </li>)}</ul>
      {issue && <p role="alert">{issue}</p>}
    </InventoryDialog>}
  </div>;
}
