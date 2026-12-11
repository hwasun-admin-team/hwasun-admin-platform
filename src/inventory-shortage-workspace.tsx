import { useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { orderReference, readInventoryOrder, readOrderClosureNote } from "./inventory-orders";
import { searchMatches } from "./inventory-stock-groups";
import { inventoryStockBand, inventoryStockRows, type StockItem } from "./inventory-stock-model";
import type { InventoryCommand, InventoryReorderIntent, InventoryReorderStatus, InventorySnapshot } from "./smart-inventory-types";
import "./inventory-shortage-workspace.css";

type Band = "out" | "low" | "sufficient";
type ShortageRow = {
  row: StockItem; band: Band; current: boolean; transitionDate: string; lastChange: number; code: string; intent?: InventoryReorderIntent;
};
type ReorderCommand = Extract<InventoryCommand, { type: "saveReorderIntent" }>;
type Props = { snapshot: InventorySnapshot; canWrite: boolean; busy: boolean; onConfirm: (command: ReorderCommand) => Promise<boolean>; onRestock?: (id: string) => void; onOrder?: (id: string) => void };
const statusName: Record<InventoryReorderStatus, string> = { planned: "주문 예정", hold: "보류", ordered: "주문 완료" };
const number = (value: number) => value.toLocaleString("ko-KR");
const signed = (value: number) => (value > 0 ? "+" : "") + number(value);
const changesPerPage = 30;

export function inventoryShortageRows(snapshot: InventorySnapshot): ShortageRow[] {
  const intents = new Map((snapshot.reorderIntents ?? []).map(intent => [intent.itemId, intent]));
  const candidates = inventoryStockRows(snapshot).filter(({ item, stock }) =>
    item.data.active && inventoryStockBand(stock, item.data.minimumQuantity) !== "sufficient" || intents.has(item.id));
  const days = new Map(candidates.map(({ item }) => [item.id, new Map<string, number>()]));
  function add(id: string, date: string, delta: number) {
    const changes = days.get(id);
    if (changes) changes.set(date, (changes.get(date) ?? 0) + delta);
  }
  for (const entry of snapshot.transactions) {
    if (entry.voided) continue;
    if (entry.entity === "purchase") {
      const receipt = entry.record.data;
      for (const line of receipt.lines) add(line.itemId, receipt.date, line.quantity);
    } else {
      const move = entry.record.data;
      add(move.itemId, move.date, move.kind === "issue" ? -move.quantity : move.quantity);
    }
  }
  const result = candidates.map(row => {
    const { id, data } = row.item, band = inventoryStockBand(row.stock, data.minimumQuantity);
    let stock = 0, lastChange = 0, transitionDate = "", previous: Band | undefined;
    // Use daily closing balances. A corrected or voided historical record changes the rest of the timeline.
    const dates = [...days.get(id)!.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [day, delta] of dates) {
      stock += delta; lastChange = delta;
      const next = inventoryStockBand(stock, data.minimumQuantity);
      if (previous !== next) transitionDate = day;
      previous = next;
    }
    if (!dates.length && row.registeredAt) transitionDate = seoulToday(new Date(row.registeredAt));
    return { row, band, current: data.active && band !== "sufficient", transitionDate, lastChange, intent: intents.get(id), code: row.productCode ?? "" };
  });
  return result.sort((a, b) => b.transitionDate.localeCompare(a.transitionDate) || b.row.lastActivity.localeCompare(a.row.lastActivity)
    || a.row.item.data.name.localeCompare(b.row.item.data.name, "ko-KR", { numeric: true }) || a.row.item.id.localeCompare(b.row.item.id));
}

type Draft = { id: string; revision: number; status: InventoryReorderStatus | ""; note: string };
const draftFor = ({ row, intent }: ShortageRow): Draft => ({
  id: row.item.id, revision: intent?.revision ?? 0, status: intent && !readOrderClosureNote(intent.note) ? intent.status : "",
  note: intent && !readOrderClosureNote(intent.note) ? intent.note : "",
});

export function InventoryShortageWorkspace({ snapshot, canWrite, busy, onConfirm, onRestock, onOrder }: Props) {
  const [view, setView] = useState<"current" | "saved">("current");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(changesPerPage);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const rows = useMemo(() => inventoryShortageRows(snapshot), [snapshot]);
  const current = rows.filter(row => row.current);
  const saved = rows.filter(row => !row.current && row.intent).sort((a, b) => Date.parse(b.intent!.at) - Date.parse(a.intent!.at));
  const visible = (view === "current" ? current : saved).filter(entry => {
    const { data } = entry.row.item;
    return searchMatches([data.name, data.spec, data.location, entry.code, entry.intent && (readInventoryOrder(entry.intent.note)?.memo ?? readOrderClosureNote(entry.intent.note)?.reason ?? entry.intent.note)].join(" "), query.trim().toLocaleLowerCase("ko-KR"));
  });
  const writable = canWrite && !!snapshot.reorderIntents && !!snapshot.itemNumbers;
  const locked = busy || saving;
  const edit = (entry: ShortageRow) => {
    setDraft(draftFor(entry)); setMessage("");
    requestAnimationFrame(() => document.getElementById("si-reorder-status")?.focus());
  };
  async function save(entry: ShortageRow) {
    if (!draft || draft.id !== entry.row.item.id || !draft.status || draft.revision !== (entry.intent?.revision ?? 0) ||
      draft.status === "ordered" && entry.intent?.status !== "ordered" ||
      !entry.row.item.data.active || !writable || locked || inFlight.current || (entry.intent && readInventoryOrder(entry.intent.note))) return;
    if (readInventoryOrder(draft.note.trim()) || readOrderClosureNote(draft.note.trim())) {
      setMessage("발주 등록과 잔량 종결은 발주 관리에서 처리하세요.");
      return;
    }
    inFlight.current = true; setSaving(true); setMessage("");
    try {
      const ok = await onConfirm({ type: "saveReorderIntent", id: draft.id, expectedRevision: draft.revision, status: draft.status, note: draft.note.trim() });
      if (ok) { setDraft(null); setMessage(entry.row.item.data.name + " 주문 기록을 저장했습니다."); }
      else setMessage("공동 원장의 최신 주문 기록을 확인하세요.");
    } catch { setMessage("주문 기록의 저장 결과를 확인하지 못했습니다. 공동 원장을 다시 확인하세요."); }
    finally { inFlight.current = false; setSaving(false); }
  }
  return <section id="si-shortage" className="si-shortage" aria-labelledby="si-shortage-title">
    <header><h2 id="si-shortage-title">부족 재고와 추가 주문</h2>
      <p>현재 최소 재고와 날짜별 입출고를 기준으로 최근 품절·부족해진 물품을 먼저 표시합니다.</p></header>
    <div className="si-shortage-filters">
      <label className="si-field"><span>물품 찾기</span><input type="search" id="si-shortage-search" value={query} placeholder="품명·상품 번호·위치·메모"
        onChange={e => { setQuery(e.target.value); setLimit(changesPerPage); }} /></label>
      <label className="si-field"><span>표시할 물품</span><select value={view} id="si-shortage-view"
        onChange={e => { setView(e.target.value as typeof view); setLimit(changesPerPage); }}>
        <option value="current">현재 부족 재고 ({current.length}종)</option><option value="saved">지난 주문 기록 ({saved.length}종)</option>
      </select></label>
    </div>
    <div role="status" className="si-shortage-message">{message}</div>
    {!visible.length ? <div className="si-empty"><strong>{query ? "조건에 맞는 물품이 없습니다." :
      view === "current" ? "현재 부족한 물품이 없습니다." : "보충되었거나 보관 이력으로 전환된 물품의 주문 기록이 없습니다."}</strong></div> :
      <ul className="si-shortage-list">{visible.slice(0, limit).map(entry => {
        const { row, intent, transitionDate, lastChange, band } = entry, { id, data } = row.item, unit = data.unit;
        const order = intent && readInventoryOrder(intent.note);
        const closure = intent && readOrderClosureNote(intent.note);
        const editing = writable && !order && draft?.id === id, stale = editing && draft.revision !== (intent?.revision ?? 0);
        return <li key={id} data-shortage-item={id}>
          <div className="si-shortage-line"><div className="si-shortage-product"><strong>{data.name}</strong>
            <span className={"si-badge" + (entry.current ? " si-warning" : " si-muted")}>{!data.active ? "보관 이력" : band === "out" ? "품절" : band === "low" ? "부족" : "보충됨"}</span>
            <small>{[entry.code, data.spec, data.location || "기타 위치"].filter(Boolean).join(" · ")}</small></div>
            <div className="si-shortage-qty"><strong>현재 {number(row.stock)}{unit}</strong><small>최소 {number(data.minimumQuantity)}{unit}</small></div>
            <div className="si-shortage-date">{transitionDate && <strong>{!row.lastActivity ? "등록" : band === "out" ? "품절" : band === "low" ? "부족" : "보충"} {transitionDate}</strong>}
              <small>{row.lastActivity ? "최근 입출고 " + row.lastActivity + " · 당일 " + signed(lastChange) + unit : "입출고 기록 없음"}</small></div>
          </div>
          <div className="si-shortage-order"><div><b>{order ? "발주 등록 · " + orderReference(order) : closure ? "발주 잔량 종결" : intent ? statusName[intent.status] : "주문 여부 미결정"}</b>
            {order ? <p>{order.vendor} · {number(order.quantity)}{unit} 발주{order.memo && " · " + order.memo}</p> : closure ? <p>종결 사유 · {closure.reason}</p> : intent?.note && <p>{intent.note}</p>}</div>
            <div>{writable && data.active && !order && <button type="button" data-reorder-edit disabled={locked || editing} onClick={() => edit(entry)}>{intent ? "주문 기록 수정" : "주문 여부 기록"}</button>}
              {writable && data.active && !order && onOrder && <button type="button" disabled={locked} onClick={() => onOrder(id)}>발주 등록</button>}
              {order && <small>연결된 발주의 입고는 발주 관리에서 진행하세요.</small>}{!order && canWrite && data.active && onRestock && <button type="button" data-shortage-restock disabled={locked} onClick={() => onRestock(id)}>재입고</button>}</div></div>
          {editing && <form className="si-shortage-editor" onSubmit={e => { e.preventDefault(); void save(entry); }}>
            <fieldset disabled={locked || !data.active}>
              {stale && <div role="alert" className="si-shortage-stale"><strong>다른 검토자가 주문 기록을 바꿨습니다.</strong>
                <p>{closure ? "잔량 종결 · " + closure.reason : intent ? statusName[intent.status] + (intent.note ? " · " + intent.note : "") : "주문 기록 없음"}</p>
                <button type="button" onClick={() => setDraft({ ...draft, revision: intent?.revision ?? 0 })}>최신 기록 확인 · 내 입력 유지</button></div>}
              <div className="si-shortage-fields"><label className="si-field"><span>추가 주문 여부</span>
                <select required id="si-reorder-status" value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as Draft["status"] })}>
                  <option value="">선택하세요</option>{Object.entries(statusName).filter(([value]) => value !== "ordered" || intent?.status === "ordered").map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
                <label className="si-field"><span>추가 주문 메모</span><textarea id="si-reorder-note" rows={2} maxLength={1000} value={draft.note}
                  onChange={e => setDraft({ ...draft, note: e.target.value })} /></label></div>
              <div className="si-actions"><button type="button" onClick={() => setDraft(null)}>취소</button>
                <button type="submit" className="si-primary" id="si-reorder-save" disabled={stale || !draft.status}>주문 기록 저장</button></div>
            </fieldset></form>}
        </li>;
      })}</ul>}
    {limit < visible.length && <button type="button" className="si-shortage-more" onClick={() => setLimit(limit + changesPerPage)}>물품 더 보기 ({limit}/{visible.length}종)</button>}
  </section>;
}
