import { useMemo, useRef, useState, type FormEvent } from "react";
import { seoulToday } from "./directory-presentation";
import { inventoryStockRows, sortStockItems, type StockItem } from "./inventory-stock-model";
import { inventorySheetColumns, InventorySheetColumnToggle } from "./inventory-sheet-columns";
import { StockSheetCells, StockSheetHeadings } from "./inventory-stock-sheet";
import { searchMatches } from "./inventory-stock-groups";
import type { InventoryCommand, InventoryQuarterlyAudit, InventorySnapshot } from "./smart-inventory-types";
import "./inventory-quarterly-workspace.css";

type Audit = InventoryQuarterlyAudit;
type Confirm = Extract<InventoryCommand, { type: "quarterAudit" }>;
type Filter = "all" | "pending" | "complete" | "difference";
type Draft = {
  itemRevision: number; ledgerRevision: number; book: number; oldLocation: string;
  quantity: string; location: string; reason: string;
};
type Props = {
  snapshot: InventorySnapshot; canWrite: boolean; busy: boolean;
  onConfirm: (command: Confirm) => Promise<boolean>;
  onRefresh: () => Promise<unknown> | void;
};

const auditPeriod = (year: number, quarter: number) => year + "-Q" + quarter;
const periodName = (period: string) => period.slice(0, 4) + "년 " + period.slice(-1) + "분기";
const amount = (value: number) => value.toLocaleString("ko-KR");
const signed = (value: number) => (value > 0 ? "+" : "") + amount(value);
const checkedTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const readQuantity = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const maxAdjustment = 1_000_000;
const pageSize = 40;
const otherLocation = "기타 위치";
const hasDifference = (audit: Audit) => audit.bookQuantity !== audit.countedQuantity || audit.location !== audit.previousLocation;
const emptyDraft = (row: StockItem, revision: number): Draft => ({
  itemRevision: row.item.revision, ledgerRevision: revision, book: row.stock, oldLocation: row.item.data.location,
  quantity: "", location: row.item.data.location, reason: "",
});

function History({ records, unit, actorId }: { records: Audit[]; unit: string; actorId: string }) {
  return <details className="si-quarterly-history" data-quarterly-history>
    <summary>검수 이력 {records.length}건</summary>
    <ol>{records.map(audit => <li key={audit.id}>
      <p><time dateTime={audit.at}>{checkedTime.format(new Date(audit.at))}</time>
        <span title={audit.actorId}>검수자 {audit.actorId === actorId ? "내 계정" : audit.actorId}</span></p>
      <p>장부 {amount(audit.bookQuantity)}{unit} → 실사 {amount(audit.countedQuantity)}{unit}
        <strong>차이 {signed(audit.countedQuantity - audit.bookQuantity)}{unit}</strong></p>
      <p>보관 위치 {audit.previousLocation === audit.location ? (audit.location || otherLocation) :
        (audit.previousLocation || otherLocation) + " → " + (audit.location || otherLocation)}</p>
      {audit.reason && <p>사유 · {audit.reason}</p>}
    </li>)}</ol>
  </details>;
}

export function InventoryQuarterlyWorkspace({ snapshot, canWrite, busy, onConfirm, onRefresh }: Props) {
  const today = seoulToday(), thisYear = Number(today.slice(0, 4));
  const thisPeriod = auditPeriod(thisYear, Math.ceil(Number(today.slice(5, 7)) / 3));
  const [period, setPeriod] = useState(thisPeriod);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [editing, setEditing] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const columns = inventorySheetColumns(showDetails);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const [failed, setFailed] = useState(false);
  const available = snapshot.quarterlyAudits !== undefined;
  const locked = busy || submitting;
  const rows = useMemo(() => sortStockItems(inventoryStockRows(snapshot), "name"), [snapshot]);
  const { periods, history } = useMemo(() => {
    const options = new Set<string>([thisPeriod]);
    for (let year = thisYear - 1; year <= thisYear; year++) {
      for (let quarter = 1; quarter <= 4; quarter++) {
        const key = auditPeriod(year, quarter);
        if (key <= thisPeriod) options.add(key);
      }
    }
    const history = new Map<string, Audit[]>();
    for (const audit of snapshot.quarterlyAudits ?? []) {
      const key = auditPeriod(audit.year, audit.quarter);
      options.add(key);
      if (key !== period) continue;
      const entries = history.get(audit.itemId);
      if (entries) entries.push(audit); else history.set(audit.itemId, [audit]);
    }
    for (const group of history.values()) group.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return { periods: [...options].sort().reverse(), history };
  }, [snapshot.quarterlyAudits, thisYear, thisPeriod, period]);
  const current = thisPeriod === period;
  const scopeRows = rows.filter(row => current && row.item.data.active || history.has(row.item.id));
  const completed = scopeRows.filter(row => history.has(row.item.id)).length;
  const completeWithDifference = scopeRows.filter(row => {
    const last = history.get(row.item.id)?.[0];
    return last && hasDifference(last);
  }).length;
  const query = search.trim().toLocaleLowerCase("ko-KR");
  const visible = scopeRows.filter(row => {
    const audit = history.get(row.item.id)?.[0], data = row.item.data;
    if (filter === "pending" && audit || filter === "complete" && !audit || filter === "difference" && (!audit || !hasDifference(audit))) return false;
    const haystack = [row.serial, row.productCode, row.displayName, data.name, data.spec, current ? data.location : audit?.location, row.category.gwan, row.category.hang, row.category.mok].join(" ");
    return searchMatches(haystack, query);
  });
  const displayed = visible.slice(0, visibleCount);
  const editingRow = displayed.find(row => row.item.id === editing);
  const editingKey = period + ":" + editing;
  const locations = useMemo(() => [...new Set([
    ...rows.map(row => row.item.data.location), ...(snapshot.groups ?? []).filter(group => group.kind === "location").map(group => group.value),
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko-KR")), [rows, snapshot.groups]);
  const change = (key: string, patch: Partial<Draft>) => {
    setDrafts(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }));
    setMessage("");
  };
  function start(row: StockItem) {
    const key = period + ":" + row.item.id;
    setDrafts(prev => prev[key] ? prev : { ...prev, [key]: emptyDraft(row, snapshot.revision) });
    setEditing(row.item.id); setMessage("");
    requestAnimationFrame(() => document.getElementById("si-quarterly-count")?.focus());
  }
  const close = (key: string) => {
    setDrafts(prev => { const next = { ...prev }; delete next[key]; return next; });
    setEditing("");
  };
  async function submit(event: FormEvent, row: StockItem, key: string, draft: Draft) {
    event.preventDefault();
    const counted = readQuantity(draft.quantity), location = draft.location.trim(), reason = draft.reason.trim();
    if (locked || inFlight.current || !canWrite || !available || !current || !row.item.data.active || counted === null ||
      draft.itemRevision !== row.item.revision || draft.ledgerRevision !== snapshot.revision || draft.book !== row.stock || Math.abs(draft.book - counted) > maxAdjustment ||
      (draft.book !== counted || draft.oldLocation !== location) && !reason) return;
    inFlight.current = true; setSubmitting(true); setMessage(""); setFailed(false);
    try {
      const ok = await onConfirm({
        type: "quarterAudit", id: crypto.randomUUID(), itemId: row.item.id, year: Number(period.slice(0, 4)), quarter: Number(period.slice(-1)) as Audit["quarter"],
        expectedItemRevision: draft.itemRevision, expectedInventoryRevision: draft.ledgerRevision, bookQuantity: draft.book,
        countedQuantity: counted, location, reason,
      });
      if (ok) {
        close(key);
        setMessage(row.displayName + " 검수를 기록했습니다.");
        requestAnimationFrame(() => status.current?.focus({ preventScroll: true }));
      } else { setFailed(true); setMessage("검수 결과를 확인한 뒤 최신 원장과 입력값을 다시 확인하세요."); }
    } catch {
      setFailed(true); setMessage("저장 결과를 확인하지 못했습니다. 최신 원장에서 검수 이력을 확인하세요.");
    } finally { inFlight.current = false; setSubmitting(false); }
  }
  function form(row: StockItem, key: string, draft: Draft) {
    const { unit, location } = row.item.data;
    const counted = readQuantity(draft.quantity), difference = counted === null ? null : counted - draft.book;
    const reasonRequired = difference !== null && difference !== 0 || draft.location.trim() !== draft.oldLocation;
    const oversized = difference !== null && Math.abs(difference) > maxAdjustment;
    const stale = draft.itemRevision !== row.item.revision || draft.ledgerRevision !== snapshot.revision || draft.book !== row.stock;
    return <form className="si-quarterly-form" aria-label={row.displayName + " 실사 입력"} onSubmit={event => void submit(event, row, key, draft)}>
      <fieldset disabled={locked || !canWrite || !row.item.data.active}>
        <legend>{row.displayName} 실사 입력</legend>
        {stale && <div className="si-quarterly-stale" role="alert"><strong>입력 중 원장이 바뀌었습니다.</strong>
          <p>최신 장부 {amount(row.stock)}{unit} · 보관 위치 {location || otherLocation}. 입력한 실사 수량과 대조하세요.</p>
          <button type="button" id="si-quarterly-rebase" onClick={() => change(key, {
            itemRevision: row.item.revision, ledgerRevision: snapshot.revision, book: row.stock, oldLocation: location,
            location: draft.location === draft.oldLocation ? location : draft.location,
          })}>최신 장부값으로 계속</button></div>}
        <div className="si-quarterly-inputs">
          <label className="si-field"><span>실사 수량 ({unit})</span><input id="si-quarterly-count" type="number" inputMode="numeric" min="0" step="1" required
            value={draft.quantity} onChange={e => change(key, { quantity: e.target.value })} /></label>
          <label className="si-field"><span>보관 위치</span><input id="si-quarterly-location" type="text" list="si-quarterly-locations" maxLength={120}
            placeholder="기타 위치 또는 직접 입력" value={draft.location} onChange={e => change(key, { location: e.target.value })} /></label>
          <label className="si-field si-quarterly-reason"><span>검수 사유 {reasonRequired ? "(필수)" : "(선택)"}</span><input id="si-quarterly-reason"
            type="text" required={reasonRequired} maxLength={1000} value={draft.reason} onChange={e => change(key, { reason: e.target.value })} /></label>
        </div>
        <div className="si-quarterly-comparison" aria-live="polite"><span>장부 <b>{amount(draft.book)}{unit}</b></span>
          <span>실사 <b>{counted === null ? "미입력" : amount(counted) + unit}</b></span>
          <span>조정 수량 <b>{difference === null ? "—" : signed(difference) + unit}</b></span></div>
        {oversized && <p role="alert">검수 한 건의 조정 수량은 1,000,000 이하여야 합니다. 실제 수량과 장부를 다시 확인하세요.</p>}
        <div className="si-quarterly-form-actions"><button type="button" onClick={() => change(key, { quantity: String(draft.book) })}>장부와 같음</button>
          <div><button type="button" onClick={() => { close(key); setMessage(""); }}>취소</button>
            <button type="submit" id="si-quarterly-confirm" className="si-primary" disabled={stale || oversized || counted === null || reasonRequired && !draft.reason.trim()}>검수 확정</button></div></div>
      </fieldset></form>;
  }

  return <section id="si-quarterly" className="si-quarterly" aria-labelledby="si-quarterly-title">
    <header className="si-quarterly-header"><div><h2 id="si-quarterly-title">분기별 재고파악</h2>
      <p>실물 수량을 확인하고 장부와의 차이를 기록하세요.</p></div>
      <label className="si-field"><span>검수 분기</span><select id="si-quarterly-period" value={period} disabled={locked}
        onChange={e => { setPeriod(e.target.value); setEditing(""); setMessage(""); setFilter("all"); setVisibleCount(pageSize); }}>
        {periods.map(p => <option key={p} value={p}>{periodName(p)}{p === thisPeriod ? " · 이번 분기" : ""}</option>)}</select></label></header>
    {!available ? <p className="si-notice" role="status">분기별 검수 원장을 연결한 후 이용할 수 있습니다.</p> : <>
      <div className="si-quarterly-progress" aria-label="분기 검수 현황">
        {current ? <><div><strong>검수 완료 {amount(completed)} / {amount(scopeRows.length)}종</strong>
          <progress aria-label="분기 검수 진행" value={completed} max={scopeRows.length || 1} /></div>
          <span>미검수 <b>{amount(scopeRows.length - completed)}종</b></span></> :
          <strong>이 분기의 검수 물품 {amount(completed)}종</strong>}
        <span>차이·위치 변경 <b>{amount(completeWithDifference)}종</b></span>
      </div>
      <div className="si-quarterly-filters">
        <label className="si-field"><span>물품 찾기</span><input type="search" id="si-quarterly-search" placeholder="물품명·연번·고유번호·규격·분류·위치"
          value={search} onChange={e => { setSearch(e.target.value); setVisibleCount(pageSize); }} /></label>
        <label className="si-field"><span>검수 상태</span><select id="si-quarterly-filter" value={filter} onChange={e => { setFilter(e.target.value as Filter); setVisibleCount(pageSize); }}>
          <option value="all">전체</option>{current && <option value="pending">미검수</option>}<option value="complete">검수 완료</option><option value="difference">차이·위치 변경</option></select></label>
      </div>
      <p className="si-quarterly-message" ref={status} tabIndex={-1} role="status">{message}
        {message && failed && <button type="button" disabled={locked} onClick={() => void onRefresh()}>최신 원장 확인</button>}</p>
      <datalist id="si-quarterly-locations">{locations.map(value => <option key={value} value={value} />)}</datalist>
      {current && canWrite && editingRow?.item.data.active && drafts[editingKey] && form(editingRow, editingKey, drafts[editingKey])}
      <div className="si-sheet-options">
        <small>{current ? "금액은 현재 장부 수량에 최근 확인한 입고 단가를 곱한 값입니다." : "지난 분기는 검수 당시의 장부 수량과 보관 위치를 표시합니다. 단가·금액은 당시 검수 기록에 없습니다."}
          {showDetails && !current && " 규격과 분류는 현재 등록 정보입니다."}</small>
        <InventorySheetColumnToggle expanded={showDetails} onChange={setShowDetails} id="si-quarterly-columns" />
      </div>
      <div className="si-table-wrap" role="region" aria-label="분기별 검수 표" tabIndex={0}>
        <table className="si-stock-sheet"><caption>{periodName(period)} 재고파악 {visible.length}종</caption>
          <thead><tr><StockSheetHeadings columns={columns} /><th scope="col">검수 상태</th></tr></thead>
          {displayed.map(row => {
            const { item } = row, { unit } = item.data;
            const records = history.get(item.id) ?? [], last = records[0], draft = drafts[period + ":" + item.id];
            return <tbody key={item.id} data-quarterly-item={item.id}>
              <tr><StockSheetCells columns={columns} row={row} historical={current ? undefined : last}
                quantity={<div className="si-quarterly-ledger"><small>{current ? "현재 장부" : "검수 당시 장부"}</small>
                  <strong>{amount(current ? row.stock : last.bookQuantity)}{unit}</strong></div>} />
                <td className="si-quarterly-state"><span className={"si-badge " + (last ? hasDifference(last) ? "si-warning" : "" : "si-muted")}>
                  {last ? "검수 완료" : "미검수"}</span>
                  {current && canWrite && item.data.active && <button type="button" data-quarterly-edit disabled={locked} aria-expanded={editing === item.id}
                    onClick={() => start(row)}>{draft && editing !== item.id ? "이어서 입력" : last ? "재검수" : "검수 입력"}</button>}
                  {last && <small>실사 {amount(last.countedQuantity)}{unit} · 차이 {signed(last.countedQuantity - last.bookQuantity)}{unit}</small>}
                </td>
              </tr>
              {records.length > 0 && <tr><td colSpan={columns.length + 1} className="si-quarterly-details"><History records={records} actorId={snapshot.actorId} unit={unit} /></td></tr>}
            </tbody>;
          })}
          {!visible.length && <tbody><tr><td colSpan={columns.length + 1}><div className="si-empty">
            <strong>{!scopeRows.length ? current ? "검수할 물품이 없습니다." : "이 분기에 기록한 검수가 없습니다." : "조건에 맞는 물품이 없습니다."}</strong>
            {!!scopeRows.length && <button type="button" onClick={() => { setFilter("all"); setSearch(""); }}>전체 물품 보기</button>}
          </div></td></tr></tbody>}
        </table>
      </div>
      {visibleCount < visible.length && <button className="si-quarterly-more" type="button" onClick={() => setVisibleCount(n => n + pageSize)}>
        물품 더 보기 ({visibleCount}/{visible.length}종)</button>}
    </>}
  </section>;
}
