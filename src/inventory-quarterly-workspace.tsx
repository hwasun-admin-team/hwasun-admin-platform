import { useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { inventoryStockRows, sortStockItems, type StockItem } from "./inventory-stock-model";
import { inventorySheetColumns, InventorySheetColumnToggle } from "./inventory-sheet-columns";
import { StockSheetCells, StockSheetHeadings } from "./inventory-stock-sheet";
import { InventoryAuditScanner } from "./inventory-audit-scanner";
import { auditPeriod, auditScopes, methodName, periodName, recordPeriod, type AuditScope } from "./inventory-audit-period";
import { parseInventoryScan } from "./inventory-field-model";
import { searchMatches } from "./inventory-stock-groups";
import type { InventoryCommand, InventoryQuarterlyAudit, InventorySnapshot } from "./smart-inventory-types";
import "./inventory-quarterly-workspace.css";

type Audit = InventoryQuarterlyAudit;
type Confirm = Extract<InventoryCommand, { type: "quarterAudit" }>;
type Filter = "all" | "pending" | "complete" | "difference";
type Draft = {
  itemRevision: number; ledgerRevision: number; book: number; oldLocation: string;
  quantity: string; location: string; reason: string; code?: string;
};
type Props = {
  snapshot: InventorySnapshot; canWrite: boolean; busy: boolean;
  onConfirm: (command: Confirm) => Promise<boolean>;
  onRefresh: () => Promise<unknown> | void;
};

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
      <p>{methodName(audit)}</p>
      {audit.presenceOnly ? <p>실물 확인 · 수량 미실사</p> : <p>장부 {amount(audit.bookQuantity)}{unit} → 실사 {amount(audit.countedQuantity)}{unit}
        <strong>차이 {signed(audit.countedQuantity - audit.bookQuantity)}{unit}</strong></p>}
      <p>보관 위치 {audit.previousLocation === audit.location ? (audit.location || otherLocation) :
        (audit.previousLocation || otherLocation) + " → " + (audit.location || otherLocation)}</p>
      {audit.reason && <p>사유 · {audit.reason}</p>}
    </li>)}</ol>
  </details>;
}

export function InventoryQuarterlyWorkspace({ snapshot, canWrite, busy, onConfirm, onRefresh }: Props) {
  const today = seoulToday(), thisYear = Number(today.slice(0, 4));
  const thisQuarter = Math.ceil(Number(today.slice(5, 7)) / 3) as Audit["quarter"];
  const [scope, setScope] = useState<AuditScope>("quarter");
  const thisPeriod = auditPeriod(scope, thisYear, thisQuarter, today);
  const [pastPeriod, setPastPeriod] = useState("");
  const period = pastPeriod || thisPeriod;
  const [method, setMethod] = useState("all");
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
  const manualAllowed = snapshot.auditPolicy ? snapshot.auditPolicy.manualApproval : canWrite;
  const locked = busy || submitting;
  const rows = useMemo(() => sortStockItems(inventoryStockRows(snapshot), "name"), [snapshot]);
  const { periods, history } = useMemo(() => {
    const options = new Set<string>([thisPeriod]);
    for (let year = thisYear - 1; year <= thisYear; year++) {
      for (let quarter = 1; quarter <= 4; quarter++) {
        const key = auditPeriod(scope, year, quarter, today);
        if (key <= thisPeriod) options.add(key);
      }
    }
    const history = new Map<string, Audit[]>();
    for (const audit of snapshot.quarterlyAudits ?? []) {
      if ((audit.auditScope ?? "quarter") !== scope) continue;
      const key = recordPeriod(audit);
      options.add(key);
      if (key !== period) continue;
      const entries = history.get(audit.itemId);
      if (entries) entries.push(audit); else history.set(audit.itemId, [audit]);
    }
    for (const group of history.values()) group.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return { periods: [...options].sort().reverse(), history };
  }, [snapshot.quarterlyAudits, scope, thisYear, today, thisPeriod, period]);
  const current = thisPeriod === period;
  const scopeRows = rows.filter(row => current && row.item.data.active || history.has(row.item.id));
  const completed = scopeRows.filter(row => history.has(row.item.id)).length;
  const completeWithDifference = scopeRows.filter(row => {
    const last = history.get(row.item.id)?.[0];
    return last && hasDifference(last);
  }).length;
  const recordsFor = (itemId: string) => {
    const records = history.get(itemId) ?? [];
    return method === "all" ? records : records.filter(audit => (audit.method ?? "legacy") === method);
  };
  const query = search.trim().toLocaleLowerCase("ko-KR");
  const visible = scopeRows.filter(row => {
    const audit = recordsFor(row.item.id)[0], data = row.item.data;
    if (method !== "all" && !audit) return false;
    if (filter === "pending" && audit || filter === "complete" && !audit || filter === "difference" && (!audit || !hasDifference(audit))) return false;
    const haystack = [row.serial, row.productCode, row.displayName, data.name, data.spec, current ? data.location : audit?.location, row.category.gwan, row.category.hang, row.category.mok].join(" ");
    return searchMatches(haystack, query);
  });
  const displayed = visible.slice(0, visibleCount);
  const editingRow = scopeRows.find(row => row.item.id === editing);
  const draftKey = (id: string) => scope + ":" + period + ":" + id;
  const editingKey = draftKey(editing);
  const locations = useMemo(() => [...new Set([
    ...rows.map(row => row.item.data.location), ...(snapshot.groups ?? []).filter(group => group.kind === "location").map(group => group.value),
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko-KR")), [rows, snapshot.groups]);
  const change = (key: string, patch: Partial<Draft>) => {
    setDrafts(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }));
    setMessage("");
  };
  function start(row: StockItem) {
    const key = draftKey(row.item.id);
    setDrafts(prev => prev[key] && !prev[key].code ? prev : { ...prev, [key]: emptyDraft(row, snapshot.revision) });
    setEditing(row.item.id); setMessage("");
    requestAnimationFrame(() => document.getElementById("si-quarterly-count")?.focus());
  }
  const close = (key: string) => {
    setDrafts(prev => { const next = { ...prev }; delete next[key]; return next; });
    setEditing("");
  };
  async function record(row: StockItem, draft: Draft, key: string) {
    const presenceOnly = !!draft.code && draft.book > 0 && draft.quantity === "";
    const counted = presenceOnly ? draft.book : readQuantity(draft.quantity), location = draft.location.trim(), reason = draft.reason.trim();
    if (locked || inFlight.current || !canWrite || (!draft.code && !manualAllowed) || !available || !current ||
      !row.item.data.active || counted === null || draft.itemRevision !== row.item.revision ||
      draft.ledgerRevision !== snapshot.revision || draft.book !== row.stock || Math.abs(draft.book - counted) > maxAdjustment ||
      (draft.book !== counted || draft.oldLocation !== location) && !reason) return false;
    inFlight.current = true; setSubmitting(true); setMessage(""); setFailed(false);
    try {
      const ok = await onConfirm({
        type: "quarterAudit", id: crypto.randomUUID(), itemId: row.item.id, year: thisYear, quarter: thisQuarter,
        expectedItemRevision: draft.itemRevision, expectedInventoryRevision: draft.ledgerRevision, bookQuantity: draft.book,
        countedQuantity: counted, location, reason,
        ...(snapshot.auditPolicy && { auditScope: scope, method: draft.code ? "scan" as const : "manual" as const,
          presenceOnly, ...(draft.code && { code: draft.code }) }),
      });
      if (ok) {
        close(key);
        setMessage(row.displayName + (presenceOnly ? " · 실물 확인을 기록했습니다." : " 검수를 기록했습니다."));
        if (!draft.code) requestAnimationFrame(() => status.current?.focus({ preventScroll: true }));
      } else { setFailed(true); setMessage("검수 결과를 확인한 뒤 최신 원장과 입력값을 다시 확인하세요."); }
      return ok;
    } catch {
      setFailed(true); setMessage("저장 결과를 확인하지 못했습니다. 최신 원장에서 검수 이력을 확인하세요.");
      return false;
    } finally { inFlight.current = false; setSubmitting(false); }
  }

  async function scan(code: string, review: boolean) {
    if (locked || inFlight.current || !snapshot.auditPolicy || !canWrite || !current || editingRow) return false;
    try {
      const parsed = parseInventoryScan(code, snapshot.projectId, "item");
      const id = "code" in parsed ? snapshot.labels?.find(label => label.active && label.value === parsed.value)?.itemId : parsed.value;
      const row = rows.find(entry => entry.item.id === id && entry.item.data.active);
      if (!row) throw new Error("등록된 물품 라벨을 찾지 못했습니다. 최신 원장과 라벨을 확인하세요.");
      setFailed(false);
      if (!review && history.get(row.item.id)?.some(audit => audit.method === "scan")) {
        setMessage(row.displayName + " · 이 기간에 이미 스캔했습니다. 변경이 있으면 ‘스캔 후 위치·수량 확인’을 선택하세요.");
        return true;
      }
      const key = draftKey(row.item.id), draft = { ...emptyDraft(row, snapshot.revision), code };
      if (review || row.stock === 0) {
        setDrafts(prev => ({ ...prev, [key]: draft }));
        setEditing(row.item.id); setMessage(row.stock === 0 ? "장부 수량이 0입니다. 실물과 수량을 확인하세요." : "");
        requestAnimationFrame(() => document.getElementById("si-quarterly-location")?.focus());
        return true;
      }
      return await record(row, draft, key);
    } catch (error) {
      setFailed(true); setMessage(error instanceof Error ? error.message : "물품 라벨을 다시 확인하세요.");
      return false;
    }
  }
  function form(row: StockItem, key: string, draft: Draft) {
    const { unit, location } = row.item.data;
    const presenceOnly = !!draft.code && draft.book > 0 && draft.quantity === "";
    const counted = presenceOnly ? draft.book : readQuantity(draft.quantity), difference = counted === null ? null : counted - draft.book;
    const reasonRequired = difference !== null && difference !== 0 || draft.location.trim() !== draft.oldLocation;
    const oversized = difference !== null && Math.abs(difference) > maxAdjustment;
    const stale = draft.itemRevision !== row.item.revision || draft.ledgerRevision !== snapshot.revision || draft.book !== row.stock;
    return <form className="si-quarterly-form" aria-label={row.displayName + " 실사 입력"} onSubmit={event => { event.preventDefault(); void record(row, draft, key); }}>
      <fieldset disabled={locked || !canWrite || !row.item.data.active}>
        <legend>{row.displayName} · {draft.code ? "스캔 후 확인" : snapshot.auditPolicy ? "관리자 수동 승인" : "실사 입력"}</legend>
        {stale && <div className="si-quarterly-stale" role="alert"><strong>입력 중 원장이 바뀌었습니다.</strong>
          <p>최신 장부 {amount(row.stock)}{unit} · 보관 위치 {location || otherLocation}. 입력한 실사 수량과 대조하세요.</p>
          <button type="button" id="si-quarterly-rebase" onClick={() => change(key, {
            itemRevision: row.item.revision, ledgerRevision: snapshot.revision, book: row.stock, oldLocation: location,
            location: draft.location === draft.oldLocation ? location : draft.location,
          })}>최신 장부값으로 계속</button></div>}
        <div className="si-quarterly-inputs">
          <label className="si-field"><span>실사 수량 ({unit}){draft.code && draft.book > 0 && " · 선택"}</span><input id="si-quarterly-count" type="number" inputMode="numeric" min="0" step="1" required={!draft.code || draft.book === 0} placeholder={draft.code && draft.book > 0 ? "비우면 실물만 확인" : undefined}
            value={draft.quantity} onChange={e => change(key, { quantity: e.target.value })} /></label>
          <label className="si-field"><span>보관 위치</span><input id="si-quarterly-location" type="text" list="si-quarterly-locations" maxLength={120}
            placeholder="기타 위치 또는 직접 입력" value={draft.location} onChange={e => change(key, { location: e.target.value })} /></label>
          <label className="si-field si-quarterly-reason"><span>검수 사유 {reasonRequired ? "(필수)" : "(선택)"}</span><input id="si-quarterly-reason"
            type="text" required={reasonRequired} maxLength={1000} value={draft.reason} onChange={e => change(key, { reason: e.target.value })} /></label>
        </div>
        <div className="si-quarterly-comparison" aria-live="polite"><span>장부 <b>{amount(draft.book)}{unit}</b></span>
          <span>실사 <b>{presenceOnly ? "실물만 확인" : counted === null ? "미입력" : amount(counted) + unit}</b></span>
          <span>조정 수량 <b>{difference === null ? "—" : signed(difference) + unit}</b></span></div>
        {oversized && <p role="alert">검수 한 건의 조정 수량은 1,000,000 이하여야 합니다. 실제 수량과 장부를 다시 확인하세요.</p>}
        <div className="si-quarterly-form-actions"><button type="button" onClick={() => change(key, { quantity: String(draft.book) })}>장부와 같음</button>
          <div><button type="button" onClick={() => { close(key); setMessage(""); }}>취소</button>
            <button type="submit" id="si-quarterly-confirm" className="si-primary" disabled={stale || oversized || counted === null || reasonRequired && !draft.reason.trim()}>{draft.code ? "저장하고 다음 스캔" : snapshot.auditPolicy ? "관리자 승인 저장" : "검수 확정"}</button></div></div>
      </fieldset></form>;
  }

  function resetView() {
    setEditing(""); setMessage(""); setFilter("all"); setMethod("all"); setVisibleCount(pageSize);
  }
  return <section id="si-quarterly" className="si-quarterly" aria-labelledby="si-quarterly-title">
    <header className="si-quarterly-header"><h2 id="si-quarterly-title">{snapshot.auditPolicy ? "재고 검수" : "분기별 재고파악"}</h2>
      <div className="si-audit-periods">
        {snapshot.auditPolicy && <label className="si-field"><span>검수 구분</span><select value={scope} disabled={locked}
          onChange={e => { setScope(e.target.value as AuditScope); setPastPeriod(""); resetView(); }}>
          {Object.entries(auditScopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>}
        <label className="si-field"><span>{scope === "quarter" ? "검수 분기" : scope === "annual" ? "검수 연도" : scope === "semester" ? "검수 학기" : "점검일"}</span>
          <select id="si-quarterly-period" value={period} disabled={locked}
            onChange={e => { setPastPeriod(e.target.value === thisPeriod ? "" : e.target.value); resetView(); }}>
            {periods.map(p => <option key={p} value={p}>{periodName(p)}{p === thisPeriod && scope === "quarter" ? " · 이번 분기" : ""}</option>)}
          </select></label>
      </div></header>
    {!available ? <p className="si-notice" role="status">재고 검수 원장을 연결한 후 이용할 수 있습니다.</p> : <>
      <div className="si-quarterly-progress" aria-label={auditScopes[scope] + " 현황"}>
        {current ? <><div><strong>검수 완료 {amount(completed)} / {amount(scopeRows.length)}종</strong>
          <progress aria-label={auditScopes[scope] + " 진행"} value={completed} max={scopeRows.length || 1} /></div>
          <span>미검수 <b>{amount(scopeRows.length - completed)}종</b></span></> :
          <strong>이 기간의 검수 물품 {amount(completed)}종</strong>}
        <span>차이·위치 변경 <b>{amount(completeWithDifference)}종</b></span>
      </div>
      {current && canWrite && snapshot.auditPolicy && <InventoryAuditScanner key={scope + ":" + period} busy={locked} paused={!!editingRow} onRead={scan} />}
      <div className="si-quarterly-filters">
        <label className="si-field"><span>물품 찾기</span><input type="search" id="si-quarterly-search" placeholder="물품명·연번·고유번호·규격·분류·위치"
          value={search} onChange={e => { setSearch(e.target.value); setVisibleCount(pageSize); }} /></label>
        <label className="si-field"><span>검수 상태</span><select id="si-quarterly-filter" value={filter} onChange={e => { setFilter(e.target.value as Filter); setVisibleCount(pageSize); }}>
          <option value="all">전체</option>{current && <option value="pending">미검수</option>}<option value="complete">검수 완료</option><option value="difference">차이·위치 변경</option></select></label>
        {snapshot.auditPolicy && <label className="si-field"><span>확인 방법</span><select value={method} onChange={e => { setMethod(e.target.value); setVisibleCount(pageSize); }}>
          <option value="all">모든 방법</option><option value="scan">QR·바코드 확인</option><option value="manual">관리자 수동 승인</option><option value="legacy">확인 방법 미기록</option>
        </select></label>}
      </div>
      <p className="si-quarterly-message" ref={status} tabIndex={-1} role="status">{message}
        {message && failed && <button type="button" disabled={locked} onClick={() => void onRefresh()}>최신 원장 확인</button>}</p>
      <datalist id="si-quarterly-locations">{locations.map(value => <option key={value} value={value} />)}</datalist>
      {current && canWrite && editingRow?.item.data.active && drafts[editingKey] && (manualAllowed || drafts[editingKey].code) && form(editingRow, editingKey, drafts[editingKey])}
      <div className="si-sheet-options">
        {!current && <small>장부 수량과 위치는 검수 당시 기록입니다.{showDetails && " 규격과 분류는 현재 등록 정보입니다."}</small>}
        <InventorySheetColumnToggle expanded={showDetails} onChange={setShowDetails} id="si-quarterly-columns" />
      </div>
      <div className="si-table-wrap" role="region" aria-label={scope === "quarter" ? "분기별 검수 표" : auditScopes[scope] + " 표"} tabIndex={0}>
        <table className="si-stock-sheet"><caption>{periodName(period)} 재고파악 {visible.length}종</caption>
          <thead><tr><StockSheetHeadings columns={columns} /><th scope="col">검수 상태</th></tr></thead>
          {displayed.map(row => {
            const { item } = row, { unit } = item.data;
            const records = recordsFor(item.id), last = records[0], draft = drafts[draftKey(item.id)];
            return <tbody key={item.id} data-quarterly-item={item.id}>
              <tr><StockSheetCells columns={columns} row={row} historical={current ? undefined : last}
                quantity={<div className="si-quarterly-ledger"><small>{current ? "현재 장부" : "검수 당시 장부"}</small>
                  <strong>{amount(current ? row.stock : last.bookQuantity)}{unit}</strong></div>} />
                <td className="si-quarterly-state"><span className={"si-badge " + (last ? hasDifference(last) ? "si-warning" : "" : "si-muted")}>
                  {last ? "검수 완료" : "미검수"}</span>
                  {last && <small className="si-audit-method" data-method={last.method}>{methodName(last)}</small>}
                  {current && canWrite && manualAllowed && item.data.active && <button type="button" data-quarterly-edit disabled={locked} aria-expanded={editing === item.id}
                    onClick={() => start(row)}>{draft && !draft.code && editing !== item.id ? "이어서 입력" : snapshot.auditPolicy ? "수동 승인" : last ? "재검수" : "검수 입력"}</button>}
                  {last && (last.presenceOnly ? <small>실물 확인 · 수량 미실사</small> : <small>실사 {amount(last.countedQuantity)}{unit} · 차이 {signed(last.countedQuantity - last.bookQuantity)}{unit}</small>)}
                </td>
              </tr>
              {records.length > 0 && <tr><td colSpan={columns.length + 1} className="si-quarterly-details"><History records={records} actorId={snapshot.actorId} unit={unit} /></td></tr>}
            </tbody>;
          })}
          {!visible.length && <tbody><tr><td colSpan={columns.length + 1}><div className="si-empty">
            <strong>{!scopeRows.length ? current ? "검수할 물품이 없습니다." : "이 기간에 기록한 검수가 없습니다." : "조건에 맞는 물품이 없습니다."}</strong>
            {!!scopeRows.length && <button type="button" onClick={() => { setFilter("all"); setMethod("all"); setSearch(""); }}>전체 물품 보기</button>}
          </div></td></tr></tbody>}
        </table>
      </div>
      {visibleCount < visible.length && <button className="si-quarterly-more" type="button" onClick={() => setVisibleCount(n => n + pageSize)}>
        물품 더 보기 ({visibleCount}/{visible.length}종)</button>}
    </>}
  </section>;
}
