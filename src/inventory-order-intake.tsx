import { useMemo, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { inventoryPackageName } from "./inventory-package-name";
import { ReceiptExpiryDate } from "./inventory-intake-flow";
import { InventoryDialog } from "./inventory-dialog";
import { inventoryOrderReceiptTarget, inventoryOrderRows, readInventoryOrder, validateOrderReceipt, type InventoryOrderReceiptTarget } from "./inventory-orders";
import type { InventorySnapshot } from "./smart-inventory-types";

export type OrderDelivery = { date: string; expiresOn?: string; quantity: number; unitPrice: number | null; reference: string; category: string };

export function newOrderDeliveryFields(remaining: number, category: string) {
  return { date: seoulToday(), expiresOn: "", quantity: String(remaining), price: "", reference: "", category, confirmed: false };
}
export type OrderDeliveryFields = ReturnType<typeof newOrderDeliveryFields>;

export function OrderDeliveryDialog({ snapshot, target, category, fields, onChange, busy, pending, status, onRetry, onClose, onEvidence, onSubmit }: {
  snapshot: InventorySnapshot; target: InventoryOrderReceiptTarget; category: string; busy: boolean; pending: boolean; status: string;
  fields: OrderDeliveryFields; onChange: (patch: Partial<OrderDeliveryFields>) => void;
  onRetry: () => void; onClose: () => void; onEvidence: () => void; onSubmit: (delivery: OrderDelivery) => void;
}) {
  const { date, quantity, price, reference, category: group, confirmed } = fields;
  const item = snapshot.operations.items.find(record => record.id === target.itemId);
  const problem = useMemo(() => validateOrderReceipt(snapshot, target, [{ itemId: target.itemId, quantity: Number(quantity) }]),
    [snapshot, target, quantity]);
  const terms = readInventoryOrder(target.orderNote);
  const unit = terms?.unit ?? item?.data.unit ?? "";
  const spec = terms?.spec ?? item?.data.spec ?? "";
  const itemName = inventoryPackageName(terms?.itemName ?? item?.data.name ?? "물품 확인 필요", spec);
  return <InventoryDialog title="발주 입고 검수" closeDisabled={busy && !pending} onClose={onClose}>
    <p><strong>{itemName}{spec && !itemName.includes(spec) && " · " + spec}</strong><br/>{target.vendor} · {target.reference} · 미입고 {target.remaining.toLocaleString("ko-KR")}{unit}</p>
    <form onSubmit={event => {
        event.preventDefault();
        if (!confirmed || busy || pending || problem) return;
        onSubmit({ date, ...(fields.expiresOn ? { expiresOn: fields.expiresOn } : {}), quantity: Number(quantity), unitPrice: price ? Number(price) : null, reference: reference.trim(), category: group.trim() });
      }}>
      <fieldset disabled={busy || pending} className="si-order-form">
        <div className="si-form-grid">
          <label className="si-field"><span>입고일</span><input type="date" required value={date} onChange={e => onChange({ date: e.target.value, confirmed: false })} /></label>
          <label className="si-field"><span>실수령 수량</span><input type="number" min="1" max={target.remaining} step="1" required value={quantity} onChange={e => onChange({ quantity: e.target.value, confirmed: false })} /></label>
          <label className="si-field"><span>구매 단가</span><input type="number" min="0" max="10000000000" step="1" value={price} placeholder="미기재" onChange={e => onChange({ price: e.target.value, confirmed: false })} /></label>
          <label className="si-field"><span>증빙번호</span><input maxLength={160} value={reference} onChange={e => onChange({ reference: e.target.value, confirmed: false })} /></label>
          {!category && <label className="si-field"><span>물품 구분</span><input required maxLength={80} value={group} onChange={e => onChange({ category: e.target.value, confirmed: false })} /></label>}
        </div>
        {snapshot.stockExpiries && <ReceiptExpiryDate value={fields.expiresOn} collapsible
          onChange={value => onChange({ expiresOn: value, confirmed: false })} />}
        {problem ? <p role="alert" className="si-error">{problem}</p> : <p>이번 입고 후 발주 잔량 <strong>{(target.remaining - Number(quantity)).toLocaleString("ko-KR")}{unit}</strong></p>}
        <label className="admin-check-action"><input id="oi-purchase-confirm" type="checkbox" checked={confirmed} onChange={e => onChange({ confirmed: e.target.checked })} />실제로 받은 물품과 수량을 확인했습니다.</label>
        <div className="si-actions"><button type="submit" className="si-primary" disabled={!confirmed || !!problem}>등록 · QR 라벨 받기</button>
          <button type="button" onClick={onEvidence}>증빙 파일로 검수</button></div>
      </fieldset>
    </form>
    {status && <p role="status">{status}</p>}
    {pending && <button type="button" onClick={onRetry}>같은 요청 결과 다시 확인</button>}
  </InventoryDialog>;
}

export function OrderLinkPicker({ snapshot, linked, disabled, suggestedId, onLink, onUnlink }: {
  snapshot: InventorySnapshot; linked?: InventoryOrderReceiptTarget; disabled: boolean; suggestedId?: string;
  onLink: (target: InventoryOrderReceiptTarget) => string; onUnlink: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const rows = useMemo(() => inventoryOrderRows(snapshot).filter(row => row.current && row.active && row.remaining > 0), [snapshot]);
  if (!linked && !rows.length) return null;
  const ordered = suggestedId ? [...rows].sort((a,b) => Number(b.order.id === suggestedId) - Number(a.order.id === suggestedId)) : rows;
  return <div className="si-order-linkbar">
    {linked ? <><strong>{linked.reference}</strong><small>{linked.vendor} · 미입고 {linked.remaining.toLocaleString("ko-KR")}</small>
      <button type="button" disabled={disabled} onClick={onUnlink}>발주 연결 해제</button></>
      : <button type="button" aria-haspopup="dialog" disabled={disabled} onClick={() => { setIssue(""); setOpen(true); }}>발주 연결</button>}
    {open && <InventoryDialog title="검수표에 발주 연결" onClose={() => setOpen(false)}>
      <p>원문의 물품·실수령 수량을 대조할 발주를 선택하세요.</p>
      <ul className="si-order-options">{ordered.map(row => <li key={row.order.id}>
        <button type="button" disabled={disabled} onClick={() => {
          const target = inventoryOrderReceiptTarget(row);
          if (!target) return;
          const message = onLink(target);
          setIssue(message);
          if (!message) setOpen(false);
        }}><strong>{row.itemName}</strong> · {row.order.vendor} · 잔량 {row.remaining.toLocaleString("ko-KR")}{row.unit}<small>{row.order.orderedOn} · {row.order.id.slice(0, 8).toUpperCase()}</small></button>
      </li>)}</ul>
      {issue && <p role="alert">{issue}</p>}
    </InventoryDialog>}
  </div>;
}
