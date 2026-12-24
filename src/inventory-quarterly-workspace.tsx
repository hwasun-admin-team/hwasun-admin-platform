import { useMemo, useRef, useState } from "react";
import { StatusToast, useResultNotice } from "./status-toast-view";
import { seoulToday } from "./directory-presentation";
import { inventoryStockRows, sortStockItems, type StockItem } from "./inventory-stock-model";
import { inventorySheetColumns, InventorySheetColumnToggle } from "./inventory-sheet-columns";
import { StockSheetCells, StockSheetHeadings } from "./inventory-stock-sheet";
import { InventoryAuditReport } from "./inventory-audit-report";
import { InventoryActorLabel } from "./inventory-actor-label";
import { InventoryAuditScanner } from "./inventory-audit-scanner";
import { InventoryPlacement } from "./inventory-placement";
import type { SaveStockItem } from "./inventory-stock-item-form";
import { stockLocations } from "./inventory-stock-presets";
import { auditFinding, auditPeriod, auditScopes, methodName, periodName, presenceNames, recordPeriod, type AuditScope } from "./inventory-audit-period";
import { parseInventoryScan } from "./inventory-field-model";
import { searchMatches } from "./inventory-stock-groups";
import type { InventoryCommand, InventoryQuarterlyAudit, InventorySnapshot } from "./smart-inventory-types";
import "./inventory-quarterly-workspace.css";

type Audit = InventoryQuarterlyAudit;
type Confirm = Extract<InventoryCommand, { type: "quarterAudit" }>;
const statusLabels = {
  all: "모든 상태", present: "실물 존재 확인", absent: "실물 없음", pending: "실물 미확인",
  counted: "수량 실사 완료", uncounted: "수량 미실사", difference: "차이·위치 변경",
} as const;
type Filter = keyof typeof statusLabels;
const methodLabels = { all: "모든 방법", scan: "QR·바코드 확인", manual: "관리자 수동 승인", legacy: "확인 방법 미기록" } as const;
type Draft = {
  itemRevision: number; ledgerRevision: number; book: number; oldLocation: string;
  quantity: string; location: string; reason: string; code?: string;
};
type Props = {
  savePlacement?: SaveStockItem;
  snapshot: InventorySnapshot; canWrite: boolean; canExport: () => boolean; busy: boolean;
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
const emptyDraft = (row: StockItem, revision: number): Draft => ({
  itemRevision: row.item.revision, ledgerRevision: revision, book: row.stock, oldLocation: row.item.data.location,
  quantity: "", location: row.item.data.location, reason: "",
});

function History({ records, unit, snapshot }: { records: Audit[]; unit: string; snapshot: InventorySnapshot }) {
  return <details className="si-quarterly-history" data-quarterly-history>
    <summary>검수 이력 {records.length}건</summary>
    <ol>{records.map(audit => <li key={audit.id}>
      <p><time dateTime={audit.at}>{checkedTime.format(new Date(audit.at))}</time></p>
      <div className="si-audit-actor">검수자 <InventoryActorLabel snapshot={snapshot} actorId={audit.actorId} /></div>
      <p>{methodName(audit)}</p>
      {audit.presenceOnly ? <p>실물 확인 · 수량 미실사</p> : <p>장부 {amount(audit.bookQuantity)}{unit} → 실사 {amount(audit.countedQuantity)}{unit}
        <strong>차이 {signed(audit.countedQuantity - audit.bookQuantity)}{unit}</strong></p>}
      <p>보관 위치 {audit.previousLocation === audit.location ? (audit.location || otherLocation) :
        (audit.previousLocation || otherLocation) + " → " + (audit.location || otherLocation)}</p>
      {audit.reason && <p>사유 · {audit.reason}</p>}
    </li>)}</ol>
  </details>;
}

export function InventoryQuarterlyWorkspace({ snapshot, canWrite, canExport, busy, onConfirm, onRefresh, savePlacement }: Props) {
  const [placing, setPlacing] = useState(false);
  const [placementOpen, setPlacementOpen] = useState(false);
  const today = seoulToday(), thisYear = Number(today.slice(0, 4));
  const thisQuarter = Math.ceil(Number(today.slice(5, 7)) / 3) as Audit["quarter"];
  const [scope, setScope] = useState<AuditScope>("quarter");
  const thisPeriod = auditPeriod(scope, thisYear, thisQuarter, today);
  const [pastPeriod, setPastPeriod] = useState("");
  const period = pastPeriod || thisPeriod;
  const [method, setMethod] = useState<keyof typeof methodLabels>("all");
  const [locationScope, setLocationScope] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [editing, setEditing] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const columns = inventorySheetColumns(showDetails);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [message, setMessage, toastMode] = useResultNotice();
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
  const itemLocation = (row: StockItem) => current ? row.item.data.location : history.get(row.item.id)?.[0]?.location ?? "";
  const scopeLocations = [...new Set([
    ...scopeRows.map(itemLocation),
    ...(current ? (snapshot.groups ?? []).filter(group => group.kind === "location").map(group => group.value) : []),
    ...(locationScope ? [locationScope.slice("location:".length)] : []),
  ])].sort((a, b) => a.localeCompare(b, "ko-KR"));
  const locationRows = locationScope ? scopeRows.filter(row => "location:" + itemLocation(row) === locationScope) : scopeRows;
  const targets = current ? locationRows.filter(row => row.item.data.active) : locationRows;
  const findings = new Map(scopeRows.map(row => [row.item.id, auditFinding(history.get(row.item.id) ?? [])]));
  const totals = { present: 0, absent: 0, counted: 0, changed: 0 };
  for (const row of targets) {
    const result = findings.get(row.item.id)!;
    if (result.presence !== "unknown") totals[result.presence]++;
    if (result.count) totals.counted++;
    if (result.changed) totals.changed++;
  }
  const locationTitle = locationScope ? locationScope.slice("location:".length) || otherLocation : "전체 위치";
  const targetTitle = current ? locationTitle + " · 현재 사용 중 " + targets.length + "종" :
    locationTitle + " · 검수 기록 " + targets.length + "종 · 당시 전체 대상 미기록";
  const reportSummary = targetTitle + " · 실물 존재 확인 " + totals.present + "종 · 실물 없음 " + totals.absent + "종 · 수량 실사 완료 " + totals.counted + "종";
  const query = search.trim().toLocaleLowerCase("ko-KR");
  const visible = locationRows.filter(row => {
    const records = history.get(row.item.id) ?? [], finding = findings.get(row.item.id)!, data = row.item.data;
    if (method !== "all" && !records.some(record => (record.method ?? "legacy") === method)) return false;
    const matches = { all: true, present: finding.presence === "present", absent: finding.presence === "absent",
      pending: finding.presence === "unknown", counted: !!finding.count, uncounted: !finding.count, difference: finding.changed };
    const haystack = [row.serial, row.productCode, row.displayName, data.name, data.spec, itemLocation(row), row.category.gwan, row.category.hang, row.category.mok].join(" ");
    return matches[filter] && searchMatches(haystack, query);
  });
  const displayed = visible.slice(0, visibleCount);
  const editingRow = current && canWrite ? scopeRows.find(row => row.item.id === editing && row.item.data.active) : undefined;
  const draftKey = (id: string) => scope + ":" + period + ":" + id;
  const editingKey = draftKey(editing);
  const editingDraft = drafts[editingKey];
  const scanReview = !!editingRow && !!editingDraft?.code;
  const scopeLocked = locked || scanReview || placementOpen;
  const locations = useMemo(() => [...new Set([
    ...rows.map(row => row.item.data.location), ...(snapshot.groups ?? []).filter(group => group.kind === "location").map(group => group.value),
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko-KR")), [rows, snapshot.groups]);
  const change = (key: string, patch: Partial<Draft>) => {
    setDrafts(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }));
    setMessage("");
  };
  // The editor can mount before the next frame. Respect a field chosen in that gap.
  function focusAfterUpdate(target: () => HTMLElement | null, preventScroll = false) {
    const previous = document.activeElement;
    requestAnimationFrame(() => {
      if (!status.current?.isConnected || (document.activeElement !== previous && document.activeElement !== document.body)) return;
      target()?.focus({ preventScroll });
    });
  }
  function start(row: StockItem) {
    if (scanReview) return;
    const key = draftKey(row.item.id);
    setDrafts(prev => prev[key] && !prev[key].code ? prev : { ...prev, [key]: emptyDraft(row, snapshot.revision) });
    setEditing(row.item.id); setMessage("");
    focusAfterUpdate(() => document.getElementById("si-quarterly-count"));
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
        const unit = row.item.data.unit;
        const summary = presenceOnly ? "실물 확인을 기록했습니다." : "수량 실사를 기록했습니다.";
        const adjustment = counted !== draft.book ? "장부 " + amount(draft.book) + unit + " → " + amount(counted) + unit : "";
        const relocation = location !== draft.oldLocation ? "보관 위치 " + (location || otherLocation) + " 반영" : "";
        setMessage([row.displayName, summary, adjustment, relocation].filter(Boolean).join(" · "), true);
        if (!draft.code) focusAfterUpdate(() => status.current, true);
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
      const differentLocation = !!locationScope && "location:" + row.item.data.location !== locationScope;
      if (!review && !differentLocation && history.get(row.item.id)?.[0]?.method === "scan") {
        setMessage(row.displayName + " · 이 기간에 이미 스캔했습니다. 변경이 있으면 ‘스캔 후 위치·수량 확인’을 선택하세요.");
        return true;
      }
      const key = draftKey(row.item.id), draft = { ...emptyDraft(row, snapshot.revision), code };
      if (review || row.stock === 0 || differentLocation) {
        if (differentLocation) draft.location = locationScope.slice("location:".length);
        setDrafts(prev => ({ ...prev, [key]: draft }));
        setEditing(row.item.id); setMessage(differentLocation ? "선택한 위치가 장부와 다릅니다. 실물 위치를 확인하고 변경 사유를 입력하세요." : row.stock === 0 ? "장부 수량이 0입니다. 실물과 수량을 확인하세요." : "");
        focusAfterUpdate(() => document.getElementById(differentLocation ? "si-quarterly-location" : "si-quarterly-count"));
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
    const changedLocation = draft.location.trim() !== draft.oldLocation;
    const reasonRequired = difference !== null && difference !== 0 || changedLocation;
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
          <span>조정 수량 <b>{difference === null ? "—" : signed(difference) + unit}</b></span>
          {counted !== null && !stale && !oversized && <p className="si-quarterly-effect">
            {difference === 0 ? "저장 후 장부 수량은 " + amount(draft.book) + unit + "로 유지됩니다."
              : "저장하면 장부 수량이 " + amount(draft.book) + unit + "에서 " + amount(counted) + unit + "로 바뀝니다."}
            {changedLocation && " 보관 위치 변경 " + (draft.oldLocation || otherLocation) + " → " + (draft.location.trim() || otherLocation) + "."}
          </p>}
        </div>
        {oversized && <p role="alert">검수 한 건의 조정 수량은 1,000,000 이하여야 합니다. 실제 수량과 장부를 다시 확인하세요.</p>}
        <div className="si-quarterly-form-actions"><button type="button" onClick={() => change(key, { quantity: String(draft.book) })}>장부와 같음</button>
          <div><button type="button" data-mobile-back onClick={() => { close(key); setMessage(""); }}>취소</button>
            <button type="submit" id="si-quarterly-confirm" className="si-primary" disabled={stale || oversized || counted === null || reasonRequired && !draft.reason.trim()}>{draft.code ? "저장하고 다음 스캔" : snapshot.auditPolicy ? "관리자 승인 저장" : "검수 확정"}</button></div></div>
      </fieldset></form>;
  }

  function resetView() {
    setEditing(""); setMessage(""); setFilter("all"); setMethod("all"); setLocationScope(""); setVisibleCount(pageSize);
  }
  function selectStatus(next: Filter) {
    setFilter(next);
    setVisibleCount(pageSize);
  }
  return <section id="si-quarterly" className="si-quarterly" aria-labelledby="si-quarterly-title">
    <header className="si-quarterly-header"><h2 id="si-quarterly-title">{snapshot.auditPolicy ? "물품 검수" : "분기별 물품 검수"}</h2>
      <div className="si-audit-periods">
        {snapshot.auditPolicy && <label className="si-field"><span>검수 구분</span><select value={scope} disabled={scopeLocked}
          onChange={e => { setScope(e.target.value as AuditScope); setPastPeriod(""); resetView(); }}>
          {Object.entries(auditScopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>}
        <label className="si-field"><span>{scope === "quarter" ? "검수 분기" : scope === "annual" ? "검수 연도" : scope === "semester" ? "검수 학기" : "점검일"}</span>
          <select id="si-quarterly-period" value={period} disabled={scopeLocked}
            onChange={e => { setPastPeriod(e.target.value === thisPeriod ? "" : e.target.value); resetView(); }}>
            {periods.map(p => <option key={p} value={p}>{periodName(p)}{p === thisPeriod && scope === "quarter" ? " · 이번 분기" : ""}</option>)}
          </select></label>
      </div></header>
    {!available ? <p className="si-notice" role="status">물품 검수 원장을 연결한 후 이용할 수 있습니다.</p> : <>
      {current && canWrite && savePlacement && <div className="si-audit-mode" role="group" aria-label="물품 검수 작업">
        <button type="button" aria-pressed={!placing} disabled={scopeLocked} onClick={() => { setPlacing(false); setMessage(""); }}>실물·수량 검수</button>
        <button type="button" aria-pressed={placing} disabled={scopeLocked || !!editingRow} onClick={() => { setPlacing(true); setMessage(""); }}>용도·위치 지정</button>
      </div>}
      {current && canWrite && placing && savePlacement && <InventoryPlacement snapshot={snapshot} rows={rows} locations={locations}
        busy={locked} save={savePlacement} onEditing={setPlacementOpen} />}
      {current && canWrite && !placing && snapshot.auditPolicy && <InventoryAuditScanner key={scope + ":" + period}
        busy={locked} paused={!!editingRow} location={locationTitle} onRead={scan} />}
      {toastMode === "" && !submitting ? <StatusToast message={message} className="si-quarterly-message" /> :
        <p className="si-quarterly-message" role="status" data-status-toast="inline">{submitting ? "검수 내용을 저장하고 있습니다." : message}
          {message && failed && <button type="button" disabled={locked} onClick={() => void onRefresh()}>최신 원장 확인</button>}</p>}
      <datalist id="si-quarterly-locations">{[...new Set([...stockLocations, ...locations])].map(value => <option key={value} value={value} />)}</datalist>
      {editingRow && editingDraft && (manualAllowed || editingDraft.code) && form(editingRow, editingKey, editingDraft)}
      <div className="si-quarterly-progress" aria-label={auditScopes[scope] + " 현황"}>
        <p className="si-audit-target" ref={status} tabIndex={-1}>{targetTitle}</p>
        {([["실물 존재 확인", totals.present], ["수량 실사 완료", totals.counted]] as const).map(([label, value]) =>
          <div className="si-audit-metric" key={label}><span>{label}</span><strong>{amount(value)}{current && " / " + amount(targets.length)}종</strong>
            {current && <progress aria-label={label} value={value} max={targets.length || 1} />}</div>)}
        <div className="si-audit-followup">
          <p className="si-audit-other">실물 없음 {amount(totals.absent)}종 · 차이·위치 변경 이력 {amount(totals.changed)}종</p>
          <button type="button" aria-pressed={filter === "difference"} aria-controls="si-quarterly-results"
            onClick={() => selectStatus(filter === "difference" ? "all" : "difference")}>차이·위치 변경 이력만 보기</button>
        </div>
      </div>
      <div className="si-quarterly-filters">
        <label className="si-field"><span>물품 찾기</span><input type="search" id="si-quarterly-search" placeholder="물품명·연번·고유번호·규격·분류·위치"
          value={search} onChange={e => { setSearch(e.target.value); setVisibleCount(pageSize); }} /></label>
        <label className="si-field"><span>검수 상태</span><select id="si-quarterly-filter" value={filter} onChange={e => selectStatus(e.target.value as Filter)}>
          {Object.entries(statusLabels).filter(([key]) => current || key !== "pending").map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
        <label className="si-field"><span>보관 위치</span><select id="si-quarterly-place" value={locationScope} disabled={scopeLocked}
          onChange={e => { setLocationScope(e.target.value); setVisibleCount(pageSize); setEditing(""); setMessage(""); }}>
          <option value="">전체 위치</option>
          {scopeLocations.map(value => <option key={value} value={"location:" + value}>{value || otherLocation}</option>)}
        </select></label>
        {snapshot.auditPolicy && <label className="si-field"><span>확인 방법</span><select id="si-quarterly-method" value={method} onChange={e => { setMethod(e.target.value as keyof typeof methodLabels); setVisibleCount(pageSize); }}>
          {Object.entries(methodLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>}
      </div>
      <div className="si-sheet-options">
        {!current && <small>장부 수량과 위치는 검수 당시 기록입니다.{showDetails && " 규격과 분류는 현재 등록 정보입니다."}</small>}
        <InventoryAuditReport snapshot={snapshot} canExport={canExport} rows={visible} history={history} current={current}
          title={periodName(period) + " " + auditScopes[scope] + " 결과"} filters={[locationTitle, statusLabels[filter], methodLabels[method], search.trim() && ("검색어 " + search.trim())].filter(Boolean).join(" · ")}
          summary={reportSummary} />
        <InventorySheetColumnToggle expanded={showDetails} onChange={setShowDetails} id="si-quarterly-columns" />
      </div>
      <div id="si-quarterly-results" className="si-table-wrap" role="region" aria-label={scope === "quarter" ? "분기별 검수 표" : auditScopes[scope] + " 표"} tabIndex={0}>
        <table className="si-stock-sheet si-audit-sheet" data-details={showDetails}><caption>{periodName(period)} 물품 검수 {visible.length}종</caption>
          <thead><tr><StockSheetHeadings columns={columns} /><th scope="col">검수 상태</th></tr></thead>
          {displayed.map(row => {
            const { item } = row, { unit } = item.data;
            const records = history.get(item.id) ?? [], { latest: last, presence, count, changed } = findings.get(item.id)!, draft = drafts[draftKey(item.id)];
            return <tbody key={item.id} data-quarterly-item={item.id}>
              <tr><StockSheetCells columns={columns} row={row} historical={current ? undefined : last}
                quantity={<div className="si-quarterly-ledger"><small>{current ? "현재 장부" : "검수 당시 장부"}</small>
                  <strong>{amount(current ? row.stock : last.bookQuantity)}{unit}</strong></div>} />
                <td className="si-quarterly-state">
                  <span className={"si-badge " + (presence === "unknown" ? "si-muted" : presence === "absent" ? "si-warning" : "")}>{presenceNames[presence]}</span>
                  {last && <small className="si-audit-method" data-method={last.method}>{methodName(last)}</small>}
                  <small className="si-audit-count">{count ? "실사 " + amount(count.countedQuantity) + unit + " · 차이 " + signed(count.countedQuantity - count.bookQuantity) + unit : "수량 미실사"}</small>
                  {changed && <small className="si-warning si-audit-finding">차이·위치 변경 이력 있음</small>}
                  {count && last !== count && <small>{methodName(count)} · {checkedTime.format(new Date(count.at))}</small>}
                  {!item.data.active && current && <small>보관 이력 · 현재 대상 제외</small>}
                  {current && canWrite && !placing && manualAllowed && item.data.active && <button type="button" data-quarterly-edit disabled={scopeLocked} aria-expanded={editing === item.id}
                    onClick={() => start(row)}>{draft && !draft.code && editing !== item.id ? "이어서 입력" : snapshot.auditPolicy ? "수동 승인" : last ? "재검수" : "검수 입력"}</button>}
                </td>
              </tr>
              {records.length > 0 && <tr><td colSpan={columns.length + 1} className="si-quarterly-details"><History records={records} snapshot={snapshot} unit={unit} /></td></tr>}
            </tbody>;
          })}
          {!visible.length && <tbody><tr><td colSpan={columns.length + 1}><div className="si-empty">
            <strong>{!scopeRows.length ? current ? "검수할 물품이 없습니다." : "이 기간에 기록한 검수가 없습니다." : "조건에 맞는 물품이 없습니다."}</strong>
            {!!scopeRows.length && <button type="button" onClick={() => {
              selectStatus("all"); setMethod("all"); setSearch("");
              if (!scopeLocked) setLocationScope("");
            }}>{scopeLocked && locationScope ? "이 위치의 검색 조건 지우기" : "전체 물품 보기"}</button>}
          </div></td></tr></tbody>}
        </table>
      </div>
      {visibleCount < visible.length && <button className="si-quarterly-more" type="button" onClick={() => setVisibleCount(n => n + pageSize)}>
        물품 더 보기 ({visibleCount}/{visible.length}종)</button>}
    </>}
  </section>;
}
