import { useEffect, useMemo, useRef, useState } from "react";
import { useResultNotice } from "./status-toast-view";
import { seoulToday } from "./directory-presentation";
import { InventoryDialog } from "./inventory-dialog";
import { OfficePurchaseForm } from "./inventory-office-purchase-form";
import { inventoryOrders } from "./inventory-navigation";
import { InventoryOrderWorkflow, type InventoryWorkflowServices } from "./inventory-purchase-workflow";
import { InventoryPurchaseRequestDetail } from "./inventory-purchase-request-detail";
import { closeInventoryOrder, encodeInventoryOrder, inventoryOrderReceiptTarget, inventoryOrderRows, orderReference, readInventoryOrder, preparePurchaseOrders,
  type InventoryOrder, type InventoryOrderReceiptTarget, type InventoryOrderRow, type PurchaseOrderDraftLine, type PurchaseBatchResult } from "./inventory-orders";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";
import "./inventory-orders-workspace.css";

type Props = {
  workflow?: { services: InventoryWorkflowServices; active: () => boolean } | null;
  initialCaseId?: string | null; initialOrderId?: string | null;
  onOpenLedger?: (itemId: string) => void; onPrintLabel?: (itemId: string) => void; onOpenStorage?: (itemId: string) => void;
  snapshot: InventorySnapshot; canWrite: boolean; busy: boolean;
  onConfirm: (command: Extract<InventoryCommand, {type: "saveReorderIntent"}>) => Promise<boolean>;
  pendingBatch?: PurchaseOrderDraftLine[]; onPendingBatchChange?: (lines?: PurchaseOrderDraftLine[]) => void;
  onReceive?: (target: InventoryOrderReceiptTarget) => void;
  getCurrentSnapshot?: () => InventorySnapshot | null | undefined; onRetryPending?: () => Promise<void>;
  getSaveState?: () => { message: string; pending: boolean };
  onCreateItem?: (initialName?: string) => string | void; itemEditorOpen?: boolean;
  stockItemId?: string; onStockItemOpened?: () => void;
};
type Form = { order: InventoryOrder; revision: number; quantity: string };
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

function OrdersPanel({ workflow, initialCaseId = null, initialOrderId = null, onOpenLedger, onPrintLabel, onOpenStorage,
  snapshot, canWrite, busy, onConfirm, onReceive, getSaveState, getCurrentSnapshot, onRetryPending, pendingBatch, onPendingBatchChange, onCreateItem, itemEditorOpen, stockItemId, onStockItemOpened }: Props) {
  const rows = useMemo(() => inventoryOrderRows(snapshot), [snapshot]);
  const writable = canWrite && !!snapshot.reorderIntents && !!snapshot.itemNumbers;
  const [dialog, setDialog] = useState<string | null>(null);
  const openedOrder = useRef<string | null>(null);
  useEffect(() => {
    if (!initialOrderId || busy || openedOrder.current === initialOrderId || !rows.some(row => row.order.id === initialOrderId)) return;
    openedOrder.current = initialOrderId;
    setDialog(initialOrderId);
  }, [initialOrderId, rows, busy]);
  const [recoveryError, setRecoveryError] = useState("");
  const [initialItemId, setInitialItemId] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [closing, setClosing] = useState<{id: string; revision: number; received: number; reason: string} | null>(null);
  useEffect(() => {
    if (!stockItemId || busy) return;
    const item = snapshot.operations.items.find(entry => entry.id === stockItemId && entry.data.active);
    const current = rows.find(row => row.current && row.remaining > 0 && row.order.itemId === stockItemId);
    if (current) setDialog(current.order.id);
    else if (writable && item && !pendingBatch?.length) { setInitialItemId(item.id); setDialog("intake"); }
    onStockItemOpened?.();
  }, [stockItemId, busy, writable, snapshot, rows, pendingBatch, onStockItemOpened]);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState(""), [message, setMessage, toastMode] = useResultNotice();
  const [copyManually, setCopyManually] = useState(false);
  const [saving, setSaving] = useState(false);
  const posting = useRef(false);
  const [uncertain, setUncertain] = useState<{ id: string; note: string } | null>(null);
  useEffect(() => {
    if (!uncertain || !snapshot.reorderIntents?.some(entry => entry.itemId === uncertain.id && entry.note === uncertain.note)) return;
    setUncertain(null);
    setForm(previous => previous?.order.id === readInventoryOrder(uncertain.note)?.id ? null : previous);
    setMessage("공동 원장에서 발주 저장을 확인했습니다.", true);
  }, [uncertain, snapshot]);
  const locked = busy || saving;
  const selected = rows.find(row => row.order.id === dialog);
  const intent = snapshot.reorderIntents?.find(value => value.itemId === form?.order.itemId);
  const activeItem = snapshot.operations.items.find(item => item.id === form?.order.itemId);
  const stale = !!form?.order.itemId && (!activeItem?.data.active || (intent?.revision ?? 0) !== form.revision ||
    !rows.some(row => row.order.id === form.order.id && row.editableRevision === form.revision));
  const closingRow = selected && closing?.id === selected.order.id && !selected.closure ? selected : null;
  const closingStale = !!closingRow && (closingRow.closeRevision !== closing?.revision || closingRow.received !== closing?.received || !closingRow.remaining);
  const totalClosed = rows.filter(row => row.status === "closed").length;
  const pending = rows.filter(row => row.current && row.remaining > 0).length;
  const totalComplete = rows.filter(row => row.status === "complete").length;
  const search = query.trim().toLocaleLowerCase("ko-KR");
  const visible = rows.filter(row => (filter === "all" || (filter === "open" ? row.current && row.remaining > 0 : row.status === filter)) &&
    [row.itemName, row.order.vendor, orderReference(row.order)].some(text => text.toLocaleLowerCase("ko-KR").includes(search)));

  function openForm() {
    if (locked || writable && pendingBatch?.length) return;
    setError(""); setMessage(""); setInitialItemId(""); setDialog("intake");
  }
  async function submitPurchase(lines: PurchaseOrderDraftLine[]): Promise<PurchaseBatchResult> {
    const savedIds: string[] = [];
    if (!writable || locked || posting.current) return { savedIds, error: "현재 발주를 저장할 수 없습니다. 원장 상태를 확인하세요." };
    const getSource = () => {
      const source = getCurrentSnapshot ? getCurrentSnapshot() : snapshot;
      if (!mounted.current || !source?.permissions.write || source.projectId !== snapshot.projectId || source.actorId !== snapshot.actorId)
        throw Error("접속 계정 또는 프로젝트가 변경되었습니다. 원장을 다시 확인하세요.");
      return source;
    };
    posting.current = true; setSaving(true); setError("");
    let attemptedId: string | undefined;
    try {
      const source = getSource();
      const recorded = new Map(inventoryOrderRows(source).map(row => [row.order.id, row.order.itemId]));
      for (const line of lines) if (recorded.get(line.orderId) === line.itemId) savedIds.push(line.orderId);
      const day = seoulToday();
      const orders = preparePurchaseOrders(source, lines, day);
      onPendingBatchChange?.(lines);
      for (const [index, { orderId, command }] of orders.entries()) {
        if (!command) continue;
        const latest = getSource();
        if (latest !== source) {
          const line = lines[index];
          const verified = preparePurchaseOrders(latest, [{ ...line, request: line.request && { ...line.request,
            lineNo: line.request.lineNo ?? index + 1, lineCount: line.request.lineCount ?? lines.length } }], day)[0];
          if (!verified.command) { savedIds.push(orderId); continue; }
          if (verified.command.note !== command.note) throw Error("물품 정보가 변경되었습니다. 발주 내용을 다시 확인하세요.");
        }
        attemptedId = orderId;
        if (!await onConfirm(command)) {
          const state = getSaveState?.();
          return { savedIds, uncertainIds: state?.pending ? [orderId] : [],
            error: state?.message || "저장을 확인하지 못했습니다. 원장 상태와 남은 품목을 확인하세요." };
        }
        savedIds.push(orderId); attemptedId = undefined;
      }
      if (mounted.current) {
        onPendingBatchChange?.(undefined); setRecoveryError("");
        setDialog(initialCaseId && lines.some(line => line.request) ? savedIds[0] ?? null : null);
        setForm(null); setQuery(""); setFilter("open"); setMessage("발주 " + savedIds.length + "건을 원장에서 확인했습니다.", true);
      }
      return { savedIds };
    } catch (reason) {
      return { savedIds, uncertainIds: attemptedId ? [attemptedId] : [], error: (reason as Error).message || "발주 원장을 확인하세요." };
    } finally { posting.current = false; if (mounted.current) setSaving(false); }
  }
  function editForm(row: InventoryOrderRow) {
    if (!writable || locked || row.editableRevision === null || !row.active) return;
    setForm({ order: { ...row.order }, revision: row.editableRevision, quantity: String(row.order.quantity) });
    setError(""); setMessage(""); setDialog("edit");
  }
  function update(patch: Partial<InventoryOrder>) {
    setForm(value => value ? { ...value, order: { ...value.order, ...patch } } : null);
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
        setUncertain(null); setForm(null); setDialog(null); setFilter("open"); setQuery(""); setMessage(order.vendor + " 발주를 저장했습니다.", true);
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
        setClosing(null); setDialog(null); setFilter("closed"); setQuery(""); setMessage("발주의 미입고 잔량을 종결했습니다.", true);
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
    if (onReceive) { setDialog(null); onReceive(target); }
  }
  function openDetail(row: InventoryOrderRow) {
    setCopyManually(false); setError(""); setMessage(""); setDialog(row.order.id);
  }
  async function copy(row: InventoryOrderRow) {
    try {
      await navigator.clipboard.writeText(slip(row));
      setMessage("발주서를 복사했습니다.", true);
    } catch { setCopyManually(true); }
  }
  return <section className="si-purchase-orders" aria-labelledby="si-order-title">
    <div className="si-panel-heading"><div><h2 id="si-order-title">발주 관리</h2><p>거래처에 요청할 포장 수량을 등록하고, 실제 받은 수량만 입고 처리합니다.</p></div></div>
    {initialOrderId && !busy && !rows.some(row => row.order.id === initialOrderId) && <p role="status">공동 원장에서 연결한 발주를 찾을 수 없습니다.</p>}
    <ol className="si-order-flow" aria-label="발주 업무 흐름">
      <li><button type="button" className="si-primary" disabled={locked || writable && !!pendingBatch?.length} onClick={openForm} aria-haspopup="dialog">{writable ? initialCaseId ? "교육팀 구입신청서 작성" : "발주 등록" : "주간 발주표 조회"}</button></li>
      <li><button type="button" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>입고 대기 <b>{pending}건</b></button></li>
      <li><button type="button" aria-pressed={filter === "complete"} onClick={() => setFilter("complete")}>입고 완료 <b>{totalComplete}건</b></button></li>
    </ol>
    <div className="si-order-tools">
      <label className="si-field"><span>발주 찾기</span><input type="search" value={query} placeholder="물품명·거래처·발주번호" onChange={e => setQuery(e.target.value)}/></label>
      <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>전체 발주 {rows.length}건</button>
      {totalClosed > 0 && <button type="button" aria-pressed={filter === "closed"} onClick={() => setFilter("closed")}>잔량 종결 {totalClosed}건</button>}
    </div>
    {writable && !dialog && pendingBatch?.length ? <section className="si-pending">
      <h3>이어서 확인할 발주</h3>
      <ul>{pendingBatch.map(line => <li key={line.orderId}>
        {snapshot.operations.items.find(item => item.id === line.itemId)?.data.name ?? "물품 확인 필요"} · {line.vendor} · {line.quantity.toLocaleString("ko-KR")} · {rows.some(row => row.order.id === line.orderId) ? "저장 완료" : "저장 확인 필요"}
      </li>)}</ul>
      {recoveryError && <p role="alert">{recoveryError}</p>}
      <div className="si-actions"><button type="button" disabled={locked} onClick={() => {
        void submitPurchase(pendingBatch).then(result => { if (mounted.current) setRecoveryError(result.error ?? ""); });
      }}>남은 발주 확인·저장</button>
        <button type="button" disabled={locked} onClick={() => { onPendingBatchChange?.(undefined); setRecoveryError(""); setMessage("이어쓰기 목록을 닫았습니다. 저장된 발주는 아래 목록에서 확인하세요."); }}>이어쓰기 종료</button></div>
    </section> : null}
    {message && !selected && <p role="status" data-status-toast={toastMode}>{message}</p>}
    {uncertain && form && writable && !dialog && <button type="button" disabled={locked} onClick={() => { setError(""); setDialog("edit"); }}>
      저장 요청한 입력값 확인</button>}
    <div className="si-table-wrap" role="region" tabIndex={0} aria-label="발주 목록"><table>
      <thead><tr>{["물품·거래처", "발주일·납품 예정", "발주 수량", "누적 입고", "미입고", "처리"].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
      <tbody>{visible.map(row => <tr key={row.order.id}>
        <th scope="row">{row.itemName}<small>{row.order.vendor}</small>
          <small className="si-order-mobile-balances">발주 {count(row.order.quantity, row.unit)} · 누적 입고 {count(row.received, row.unit)}</small></th>
        <td>{row.order.orderedOn}{row.order.dueOn && <small>예정 {row.order.dueOn}</small>}</td>
        <td>{count(row.order.quantity, row.unit)}</td><td>{count(row.received, row.unit)}</td>
        <td>{count(row.closure ? row.order.quantity - row.closure.receivedQuantity : row.remaining, row.unit)}<small>{statusName[row.status]}</small></td>
        <td><div className="si-actions"><button type="button" aria-haspopup="dialog" onClick={() => openDetail(row)}>상세</button>
          {writable && onReceive && row.current && row.remaining > 0 && row.active && <button type="button" disabled={locked} onClick={() => startReceipt(row)}>입고 검수</button>}</div></td>
      </tr>)}</tbody></table></div>
    {!visible.length && <p className="si-empty">{rows.length ? "조건에 맞는 발주가 없습니다." : "등록된 발주가 없습니다."}</p>}
    {dialog === "intake" && <OfficePurchaseForm snapshot={snapshot} busy={locked} readOnly={!writable} initialItemId={initialItemId} initialMode={initialCaseId && writable ? "request" : undefined}
      itemEditorOpen={itemEditorOpen} onCreateItem={writable ? onCreateItem : undefined} onSubmit={submitPurchase}
      onClose={() => setDialog(null)} pending={!!getSaveState?.().pending} onRetryPending={onRetryPending} />}
    {dialog === "edit" && form && writable && <InventoryDialog title="발주 수정" closeDisabled={saving} onClose={() => setDialog(null)}>
      <form className="si-order-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset disabled={locked}><div className="si-form-grid">
          <label className="si-field"><span>물품</span><select disabled value={form.order.itemId}>
            <option value={form.order.itemId}>{form.order.itemName ?? activeItem?.data.name ?? "발주 물품"}</option></select></label>
          <label className="si-field"><span>거래처</span><input required maxLength={200} value={form.order.vendor} onChange={e => update({ vendor: e.target.value })}/></label>
          <label className="si-field"><span>발주 수량</span><input required type="number" inputMode="numeric" min={1} max={1000000} step={1} value={form.quantity} onChange={e => setForm({ ...form, quantity: e.target.value })}/></label>
          <label className="si-field"><span>발주일</span><input required type="date" disabled value={form.order.orderedOn} onChange={e => update({ orderedOn: e.target.value })}/></label>
          <label className="si-field"><span>납품 예정일</span><input type="date" value={form.order.dueOn} min={form.order.orderedOn} onChange={e => update({ dueOn: e.target.value })}/></label>
          <label className="si-field"><span>발주 메모</span><textarea maxLength={1000} value={form.order.memo} onChange={e => update({ memo: e.target.value })}/></label>
        </div>
        {stale && <div role="alert">다른 담당자가 주문 기록을 변경했습니다. 최신 목록에서 물품을 다시 선택하세요.
          <button type="button" onClick={() => { setForm(null); setDialog(null); }}>최신 발주 목록</button></div>}
        {error && <p role="alert">{error}</p>}
        <p className="si-help">저장한 발주서는 상세에서 복사해 거래처에 전달하세요. 보유 수량은 입고 확정 시 반영됩니다.</p>
        <div className="si-actions"><button type="submit" className="si-primary" disabled={stale || !activeItem}>수정 저장</button></div>
        </fieldset>
      </form></InventoryDialog>}
    {closingRow && closing && writable && <InventoryDialog title="미입고 잔량 종결" onClose={() => setClosing(null)} closeDisabled={saving}>
      <p><b>{closingRow.itemName}</b> · {closingRow.order.vendor}</p>
      <p>발주 {count(closingRow.order.quantity, closingRow.unit)} 중 {count(closingRow.received, closingRow.unit)} 입고</p>
      <p><strong>남은 {count(closingRow.remaining, closingRow.unit)}의 납품을 종료합니다.</strong> 보유 수량과 입고 내역을 유지하며, 종결 사유는 발주 이력에 남습니다.</p>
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
        ["발주 수량", count(selected.order.quantity, selected.unit)], ["누적 입고", count(selected.received, selected.unit)],
        ["미입고", count(selected.closure ? selected.order.quantity - selected.closure.receivedQuantity : selected.remaining, selected.unit)],
        ["상태", statusName[selected.status]]].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {selected.status === "archived" && <p>이전 발주의 입고 수량이 정정되었습니다. 추가 입고는 현재 발주에서 진행하세요.</p>}
      {selected.closure && <div className="si-order-closure"><h3>잔량 종결 기록</h3>
        <p>{seoulToday(new Date(selected.closure.closedAt))} · 당시 입고 {count(selected.closure.receivedQuantity, selected.unit)}
          {" · 종결 수량 "}{count(selected.order.quantity - selected.closure.receivedQuantity, selected.unit)}</p>
        <p className="si-order-memo">종결 사유 · {selected.closure.reason}</p></div>}
      {selected.order.request && <InventoryPurchaseRequestDetail row={selected} rows={rows} />}
      {selected.order.request && workflow && <InventoryOrderWorkflow key={selected.order.request.id}
        services={workflow.services} active={workflow.active} actorId={snapshot.actorId}
        requestId={selected.order.request.id} initialCaseId={initialCaseId} disabled={locked}
        hasReceipt={rows.some(row => row.order.request?.id === selected.order.request?.id && row.received > 0)}
        onLinked={caseId => {
          if (new URLSearchParams(window.location.search).get("view") !== "operations-inventory") return;
          openedOrder.current = selected.order.id;
          const url = new URL(window.location.href);
          for (const [key, value] of new URLSearchParams(inventoryOrders(caseId, selected.order.id))) url.searchParams.set(key, value);
          history.replaceState(history.state, "", url);
        }} />}
      {selected.order.memo && <p className="si-order-memo">{selected.order.memo}</p>}
      {selected.receipts.length > 0 && <details><summary>연결된 입고 {selected.receipts.length}건</summary>
        <ul>{selected.receipts.map((r,i) => <li key={i}>{r.date} · {count(r.quantity, selected.unit)}{r.voided && " · 취소됨"}</li>)}</ul></details>}
      <div className="si-actions"><button type="button" onClick={() => void copy(selected)}>발주서 복사</button>
        {writable && selected.active && selected.editableRevision !== null && <button type="button" disabled={locked} onClick={() => editForm(selected)}>발주 수정</button>}
        {writable && selected.active && selected.remaining > 0 && selected.closeRevision !== null && <button type="button" disabled={locked} onClick={() => beginClosure(selected)}>미입고 잔량 종결</button>}
        {writable && onReceive && selected.current && selected.remaining > 0 && selected.active && <button type="button" className="si-primary" disabled={locked} onClick={() => startReceipt(selected)}>입고 검수</button>}</div>
      {selected.received > 0 && <div className="si-actions">
        {onOpenLedger && <button type="button" disabled={locked} onClick={() => { setDialog(null); onOpenLedger(selected.order.itemId); }}>입고 대장 보기</button>}
        {onPrintLabel && <button type="button" disabled={locked} onClick={() => { setDialog(null); onPrintLabel(selected.order.itemId); }} aria-haspopup="dialog">QR 라벨 확인</button>}
        {onOpenStorage && <button type="button" disabled={locked} onClick={() => { setDialog(null); onOpenStorage(selected.order.itemId); }}>보관 위치 확인</button>}
      </div>}
      {message && <p role="status" data-status-toast={toastMode}>{message}</p>}{copyManually && <label className="si-field"><span>복사할 발주서</span><textarea rows={8} readOnly value={slip(selected)} onFocus={e => e.target.select()}/></label>}
    </InventoryDialog>}
  </section>;
}

export function InventoryOrdersWorkspace(props: Props) {
  return <OrdersPanel key={props.snapshot.projectId + "/" + props.snapshot.actorId} {...props}/>;
}
