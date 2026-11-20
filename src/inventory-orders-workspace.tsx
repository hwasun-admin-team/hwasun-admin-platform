import { useEffect, useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { InventoryDialog } from "./inventory-dialog";
import { inventoryPackageName } from "./inventory-package-name";
import { closeInventoryOrder, encodeInventoryOrder, inventoryOrderReceiptTarget, inventoryOrderRows, orderReference, readInventoryOrder, readOrderClosureNote,
  type InventoryOrder, type InventoryOrderReceiptTarget, type InventoryOrderRow } from "./inventory-orders";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";
import "./inventory-orders-workspace.css";

type Props = {
  snapshot: InventorySnapshot; canWrite: boolean; busy: boolean;
  onConfirm: (command: Extract<InventoryCommand, {type: "saveReorderIntent"}>) => Promise<boolean>;
  onReceive: (target: InventoryOrderReceiptTarget) => void;
  getSaveState?: () => { message: string; pending: boolean };
  onCreateItem?: () => string | void; itemEditorOpen?: boolean;
  stockItemId?: string; onStockItemOpened?: () => void;
};
type Form = { order: InventoryOrder; revision: number; quantity: string; editing?: boolean };
type Filter = "all" | "open" | "complete" | "closed";
const statusName = { open: "입고 대기", partial: "부분 입고", complete: "입고 완료", over: "초과 입고", closed: "잔량 종결", archived: "과거 발주 · 수량 정정" };
const count = (n: number, unit: string) => n.toLocaleString("ko-KR") + (unit ? " " + unit : "");

function slip(row: InventoryOrderRow) {
  const { order } = row;
  return ["화순장애인평생교육원 발주서", orderReference(order), "발주일 " + order.orderedOn,
    "거래처 " + order.vendor, "물품 " + row.itemName, row.spec && "규격 " + row.spec, "발주 수량 " + count(order.quantity, row.unit),
    order.dueOn && "납품 예정일 " + order.dueOn, order.memo && "발주 메모 " + order.memo,
    row.closure && "잔량 종결일 " + seoulToday(new Date(row.closure.closedAt)),
    row.closure && "종결 수량 " + count(order.quantity - row.closure.receivedQuantity, row.unit),
    row.closure && "종결 사유 " + row.closure.reason].filter(Boolean).join("\n");
}

function orderItemDefaults(snapshot: InventorySnapshot, itemId: string) {
  const intent = snapshot.reorderIntents?.find(entry => entry.itemId === itemId);
  const memo = intent && !readInventoryOrder(intent.note) && !readOrderClosureNote(intent.note) ? intent.note : "";
  return { revision: intent?.revision ?? 0, memo };
}

function newOrderForm(snapshot: InventorySnapshot, itemId = ""): Form {
  const { revision, memo } = orderItemDefaults(snapshot, itemId);
  return { order: { id: crypto.randomUUID(), itemId, orderedOn: seoulToday(), dueOn: "", vendor: "", quantity: 0, memo },
    quantity: "", revision };
}

function OrdersPanel({ snapshot, canWrite, busy, onConfirm, onReceive, getSaveState, onCreateItem, itemEditorOpen, stockItemId, onStockItemOpened }: Props) {
  const rows = useMemo(() => inventoryOrderRows(snapshot), [snapshot]);
  const openItems = new Set(rows.filter(row => row.current && row.remaining > 0).map(row => row.order.itemId));
  const writable = canWrite && !!snapshot.reorderIntents && !!snapshot.itemNumbers;
  const requestedItem = !busy && stockItemId && snapshot.operations.items.find(item => item.id === stockItemId && item.data.active);
  const requestedOrder = requestedItem && rows.find(row => row.current && row.remaining > 0 && row.order.itemId === requestedItem.id);
  const createForItem = requestedItem && writable && !requestedOrder ? requestedItem.id : "";
  const [dialog, setDialog] = useState<string | null>(() => requestedOrder ? requestedOrder.order.id : createForItem ? "create" : null);
  const [form, setForm] = useState<Form | null>(() => createForItem ? newOrderForm(snapshot, createForItem) : null);
  useEffect(() => { if (stockItemId) onStockItemOpened?.(); }, [stockItemId, onStockItemOpened]);
  const [closing, setClosing] = useState<{id: string; revision: number; received: number; reason: string} | null>(null);
  const [awaitingItem, setAwaitingItem] = useState("");
  const items = snapshot.operations.items.filter(item => item.data.active &&
    (!openItems.has(item.id) || form?.editing && form.order.itemId === item.id))
    .sort((a, b) => a.data.name.localeCompare(b.data.name, "ko"));
  useEffect(() => {
    if (awaitingItem && snapshot.operations.items.some(item => item.id === awaitingItem && item.data.active)) {
      setForm(old => old ? { ...old, revision: 0, order: { ...old.order, id: crypto.randomUUID(), itemId: awaitingItem } } : old);
      setAwaitingItem("");
    }
  }, [awaitingItem, snapshot]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const [copyManually, setCopyManually] = useState(false);
  const [saving, setSaving] = useState(false);
  const posting = useRef(false);
  const [uncertain, setUncertain] = useState<{ id: string; note: string } | null>(null);
  useEffect(() => {
    if (!uncertain || !snapshot.reorderIntents?.some(entry => entry.itemId === uncertain.id && entry.note === uncertain.note)) return;
    setUncertain(null);
    setForm(previous => previous?.order.id === readInventoryOrder(uncertain.note)?.id ? null : previous);
    setMessage("공동 원장에서 발주 저장을 확인했습니다.");
  }, [uncertain, snapshot]);
  const locked = busy || saving;
  const selected = rows.find(row => row.order.id === dialog);
  const intent = snapshot.reorderIntents?.find(value => value.itemId === form?.order.itemId);
  const activeItem = items.find(item => item.id === form?.order.itemId);
  const stale = !!form?.order.itemId && (!activeItem || (intent?.revision ?? 0) !== form.revision ||
    form.editing && !rows.some(row => row.order.id === form.order.id && row.editableRevision === form.revision));
  const closingRow = selected && closing?.id === selected.order.id && !selected.closure ? selected : null;
  const closingStale = !!closingRow && (closingRow.closeRevision !== closing?.revision || closingRow.received !== closing?.received || !closingRow.remaining);
  const totalClosed = rows.filter(row => row.status === "closed").length;
  const pending = rows.filter(row => row.current && row.remaining > 0).length;
  const totalComplete = rows.filter(row => row.status === "complete").length;
  const search = query.trim().toLocaleLowerCase("ko-KR");
  const visible = rows.filter(row => (filter === "all" || (filter === "open" ? row.current && row.remaining > 0 : row.status === filter)) &&
    [row.itemName, row.order.vendor, orderReference(row.order)].some(text => text.toLocaleLowerCase("ko-KR").includes(search)));

  function openForm() {
    if (!writable || locked) return;
    setError(""); setMessage(""); setDialog("create");
    if (!form || form.editing) setForm(newOrderForm(snapshot));
  }
  function editForm(row: InventoryOrderRow) {
    if (!writable || locked || row.editableRevision === null || !row.active) return;
    setForm({ order: { ...row.order }, revision: row.editableRevision, quantity: String(row.order.quantity), editing: true });
    setError(""); setMessage(""); setDialog("create");
  }
  function update(patch: Partial<InventoryOrder>) {
    setForm(value => value ? { ...value, order: { ...value.order, ...patch } } : null);
  }
  function selectItem(id: string) {
    if (!form) return;
    const { revision, memo } = orderItemDefaults(snapshot, id);
    setForm({ ...form, revision, order: { ...form.order, id: crypto.randomUUID(), itemId: id, memo } });
    setError("");
  }
  async function save() {
    if (!form || !activeItem || !writable || locked || posting.current || stale) return;
    const order = { ...form.order, vendor: form.order.vendor.trim(), memo: form.order.memo.trim(), quantity: Number(form.quantity),
      itemName: form.order.itemName ?? activeItem.data.name, spec: form.order.spec ?? activeItem.data.spec, unit: form.order.unit ?? activeItem.data.unit };
    let note: string;
    try { note = encodeInventoryOrder(order); }
    catch (reason) { setError((reason as Error).message); return; }
    posting.current = true; setSaving(true); setError("");
    try {
      const ok = await onConfirm({ type: "saveReorderIntent", id: order.itemId, expectedRevision: form.revision, status: "ordered", note });
      if (ok) {
        setUncertain(null); setForm(null); setDialog(null); setFilter("open"); setQuery(""); setMessage(order.vendor + " 발주를 저장했습니다.");
      } else {
        setUncertain({ id: order.itemId, note }); setDialog(null); setMessage("공동 원장의 저장 결과를 확인하세요.");
      }
    } catch {
      setUncertain({ id: order.itemId, note }); setDialog(null); setMessage("발주 저장 결과를 확인할 수 없습니다. 공동 원장을 새로고침하세요.");
    } finally { posting.current = false; setSaving(false); }
  }
  function beginClosure(row: InventoryOrderRow) {
    if (!writable || locked || row.closeRevision === null || !row.remaining || !row.active) return;
    setClosing(old => ({ id: row.order.id, revision: row.closeRevision!, received: row.received,
      reason: old?.id === row.order.id ? old.reason : "" }));
    setError(""); setMessage("");
  }
  async function saveClosure() {
    if (!closingRow || !closing || closingStale || locked || !writable || posting.current) return;
    let command: ReturnType<typeof closeInventoryOrder>;
    try { command = closeInventoryOrder(closingRow, closing.reason); }
    catch (reason) { setError((reason as Error).message); return; }
    posting.current = true; setSaving(true); setError("");
    try {
      const success = await onConfirm(command);
      if (success) {
        setClosing(null); setDialog(null); setFilter("closed"); setQuery(""); setMessage("발주의 미입고 잔량을 종결했습니다.");
      } else {
        const result = getSaveState?.();
        if (result && !result.pending) setError(result.message || "종결 요청이 반영되지 않았습니다. 최신 잔량을 확인하세요.");
        else {
          setDialog(null);
          setMessage(result?.message || "공동 원장의 종결 처리 결과를 확인하세요.");
        }
      }
    } catch { setDialog(null); setMessage("종결 처리 결과를 확인할 수 없습니다. 공동 원장을 새로고침하세요."); }
    finally { posting.current = false; setSaving(false); }
  }
  function startReceipt(row: InventoryOrderRow) {
    const target = inventoryOrderReceiptTarget(row);
    if (!writable || locked || !target) return;
    setDialog(null); onReceive(target);
  }
  function openDetail(row: InventoryOrderRow) {
    setCopyManually(false); setError(""); setMessage(""); setDialog(row.order.id);
  }
  async function copy(row: InventoryOrderRow) {
    try {
      await navigator.clipboard.writeText(slip(row));
      setMessage("발주서를 복사했습니다.");
    } catch { setCopyManually(true); }
  }
  return <section className="si-purchase-orders" aria-labelledby="si-order-title">
    <div className="si-panel-heading"><div><h2 id="si-order-title">발주 관리</h2><p>거래처에 요청할 포장 수량을 등록하고, 실제 받은 수량만 입고 처리합니다.</p></div></div>
    <ol className="si-order-flow" aria-label="발주 업무 흐름">
      <li>{writable ? <button type="button" className="si-primary" disabled={locked} onClick={openForm} aria-haspopup="dialog">발주 등록</button> : <span>발주 등록</span>}</li>
      <li><button type="button" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>입고 대기 <b>{pending}건</b></button></li>
      <li><button type="button" aria-pressed={filter === "complete"} onClick={() => setFilter("complete")}>입고 완료 <b>{totalComplete}건</b></button></li>
    </ol>
    <div className="si-order-tools">
      <label className="si-field"><span>발주 찾기</span><input type="search" value={query} placeholder="물품명·거래처·발주번호" onChange={e => setQuery(e.target.value)}/></label>
      <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>전체 발주 {rows.length}건</button>
      {totalClosed > 0 && <button type="button" aria-pressed={filter === "closed"} onClick={() => setFilter("closed")}>잔량 종결 {totalClosed}건</button>}
    </div>
    {message && !selected && <p role="status">{message}</p>}
    {uncertain && form && writable && !dialog && <button type="button" disabled={locked} onClick={() => { setError(""); setDialog("create"); }}>
      저장 요청한 입력값 확인</button>}
    <div className="si-table-wrap" role="region" tabIndex={0} aria-label="발주 목록"><table>
      <thead><tr>{["물품·거래처", "발주일·납품 예정", "발주 수량", "입고", "미입고", "처리"].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
      <tbody>{visible.map(row => <tr key={row.order.id}>
        <th scope="row">{row.itemName}<small>{row.order.vendor}</small></th>
        <td>{row.order.orderedOn}{row.order.dueOn && <small>예정 {row.order.dueOn}</small>}</td>
        <td>{count(row.order.quantity, row.unit)}</td><td>{count(row.received, row.unit)}</td>
        <td>{count(row.closure ? row.order.quantity - row.closure.receivedQuantity : row.remaining, row.unit)}<small>{statusName[row.status]}</small></td>
        <td><div className="si-actions"><button type="button" aria-haspopup="dialog" onClick={() => openDetail(row)}>상세</button>
          {writable && row.current && row.remaining > 0 && row.active && <button type="button" disabled={locked} onClick={() => startReceipt(row)}>입고 검수</button>}</div></td>
      </tr>)}</tbody></table></div>
    {!visible.length && <p className="si-empty">{rows.length ? "조건에 맞는 발주가 없습니다." : "등록된 발주가 없습니다."}</p>}
    {dialog === "create" && form && writable && !itemEditorOpen && <InventoryDialog title={form.editing ? "발주 수정" : "발주 등록"} closeDisabled={saving} onClose={() => setDialog(null)}>
      <form className="si-order-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset disabled={locked}><div className="si-form-grid">
          <label className="si-field"><span>물품</span><select required disabled={form.editing} value={form.order.itemId} onChange={e => selectItem(e.target.value)}>
            <option value="">물품 선택</option>{stale && !activeItem && <option value={form.order.itemId}>발주 가능 상태가 바뀐 물품</option>}
            {items.map(item => <option key={item.id} value={item.id}>{inventoryPackageName(item.data.name, item.data.spec)}{item.data.spec && !inventoryPackageName(item.data.name, item.data.spec).includes(item.data.spec) && " · " + item.data.spec}{item.data.location && " · " + item.data.location}</option>)}</select></label>
          <label className="si-field"><span>거래처</span><input required maxLength={200} value={form.order.vendor} onChange={e => update({ vendor: e.target.value })}/></label>
          <label className="si-field"><span>발주 수량</span><input required type="number" inputMode="numeric" min={1} max={1000000} step={1} value={form.quantity} onChange={e => setForm({ ...form, quantity: e.target.value })}/></label>
          <label className="si-field"><span>발주일</span><input required type="date" disabled={form.editing} value={form.order.orderedOn} onChange={e => update({ orderedOn: e.target.value })}/></label>
          <label className="si-field"><span>납품 예정일</span><input type="date" value={form.order.dueOn} min={form.order.orderedOn} onChange={e => update({ dueOn: e.target.value })}/></label>
          <label className="si-field"><span>발주 메모</span><textarea maxLength={1000} value={form.order.memo} onChange={e => update({ memo: e.target.value })}/></label>
        </div>
        {!form.editing && onCreateItem && <button type="button" onClick={() => {
          const newItemId = onCreateItem();
          if (typeof newItemId === "string") setAwaitingItem(newItemId);
        }}>신규 물품 등록</button>}
        {!items.length && <p role="status">발주할 수 있는 물품이 없습니다. 신규 물품을 등록하거나 진행 중인 발주를 확인하세요.</p>}
        {stale && <div role="alert">다른 담당자가 주문 기록을 변경했습니다. 최신 목록에서 물품을 다시 선택하세요.
          <button type="button" onClick={() => { setForm(null); setDialog(null); }}>최신 발주 목록</button></div>}
        {error && <p role="alert">{error}</p>}
        <p className="si-help">저장한 발주서는 상세에서 복사해 거래처에 전달하세요. 재고는 입고 확정 시 반영됩니다.</p>
        <div className="si-actions"><button type="submit" className="si-primary" disabled={stale || !activeItem}>{form.editing ? "수정 저장" : "발주 저장"}</button></div>
        </fieldset>
      </form></InventoryDialog>}
    {closingRow && closing && writable && <InventoryDialog title="미입고 잔량 종결" onClose={() => setClosing(null)} closeDisabled={saving}>
      <p><b>{closingRow.itemName}</b> · {closingRow.order.vendor}</p>
      <p>발주 {count(closingRow.order.quantity, closingRow.unit)} 중 {count(closingRow.received, closingRow.unit)} 입고</p>
      <p><strong>남은 {count(closingRow.remaining, closingRow.unit)}의 납품을 종료합니다.</strong> 현재 재고와 입고 내역을 유지하며, 종결 사유는 발주 이력에 남습니다.</p>
      {closingStale && <p role="alert">입고 수량이나 발주 내용이 변경됐습니다. 상세에서 최신 잔량을 확인하세요.</p>}
      <form onSubmit={event => { event.preventDefault(); void saveClosure(); }}>
        <label className="si-field"><span>종결 사유</span><textarea required maxLength={500} disabled={locked} value={closing.reason}
          onChange={event => setClosing({ ...closing, reason: event.target.value })}/></label>
        {error && <p role="alert">{error}</p>}
        <div className="si-actions"><button type="button" disabled={saving} onClick={() => setClosing(null)}>상세로</button>
          <button type="submit" className="si-primary" disabled={locked || closingStale || !closing.reason.trim()}>잔량 종결 확정</button></div>
      </form>
    </InventoryDialog>}
    {selected && !closingRow && <InventoryDialog title="발주 상세" onClose={() => setDialog(null)}>
      <h3>{selected.itemName}</h3>{selected.spec && <p>{selected.spec}</p>}<p>{selected.order.vendor} · {orderReference(selected.order)}</p>
      <dl className="si-order-detail">{[["발주일", selected.order.orderedOn], ["납품 예정일", selected.order.dueOn || "미지정"],
        ["발주 수량", count(selected.order.quantity, selected.unit)], ["실입고", count(selected.received, selected.unit)],
        ["미입고", count(selected.remaining, selected.unit)], ["상태", statusName[selected.status]]].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {selected.status === "archived" && <p>이전 발주의 입고 수량이 정정되었습니다. 추가 입고는 현재 발주에서 진행하세요.</p>}
      {selected.closure && <div className="si-order-closure"><h3>잔량 종결 기록</h3>
        <p>{seoulToday(new Date(selected.closure.closedAt))} · 당시 입고 {count(selected.closure.receivedQuantity, selected.unit)}
          {" · 종결 수량 "}{count(selected.order.quantity - selected.closure.receivedQuantity, selected.unit)}</p>
        <p className="si-order-memo">종결 사유 · {selected.closure.reason}</p></div>}
      {selected.order.memo && <p className="si-order-memo">{selected.order.memo}</p>}
      {selected.receipts.length > 0 && <details><summary>연결된 입고 {selected.receipts.length}건</summary>
        <ul>{selected.receipts.map((r,i) => <li key={i}>{r.date} · {count(r.quantity, selected.unit)}{r.voided && " · 취소됨"}</li>)}</ul></details>}
      <div className="si-actions"><button type="button" onClick={() => void copy(selected)}>발주서 복사</button>
        {writable && selected.active && selected.editableRevision !== null && <button type="button" disabled={locked} onClick={() => editForm(selected)}>발주 수정</button>}
        {writable && selected.active && selected.remaining > 0 && selected.closeRevision !== null && <button type="button" disabled={locked} onClick={() => beginClosure(selected)}>미입고 잔량 종결</button>}
        {writable && selected.current && selected.remaining > 0 && selected.active && <button type="button" className="si-primary" disabled={locked} onClick={() => startReceipt(selected)}>입고 검수</button>}</div>
      {message && <p role="status">{message}</p>}{copyManually && <label className="si-field"><span>복사할 발주서</span><textarea rows={8} readOnly value={slip(selected)} onFocus={e => e.target.select()}/></label>}
    </InventoryDialog>}
  </section>;
}

export function InventoryOrdersWorkspace(props: Props) {
  return <OrdersPanel key={props.snapshot.projectId + "/" + props.snapshot.actorId} {...props}/>;
}
