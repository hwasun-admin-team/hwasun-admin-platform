import { useEffect, useMemo, useRef, useState } from "react";
import { seoulToday } from "./directory-presentation";
import { InventoryDialog } from "./inventory-dialog";
import { officeChecklistItems, officeChecklistMatches } from "./inventory-office-checklist";
import { inventoryOrderRows, orderItemDefaults, preparePurchaseOrders, purchaseRequestCategories, type PurchaseBatchResult, type PurchaseOrderDraftLine, type PurchaseRequestCategory } from "./inventory-orders";
import { inventoryStockRows, type StockItem } from "./inventory-stock-model";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-office-purchase-form.css";

type Mode = "office" | "request";
type Entry = {
  id: string; checklistNo?: number; itemId: string; revision: number; quantity: string; vendor: string;
  unitPrice: string; remarks: string; memo: string;
};
type Props = {
  snapshot: InventorySnapshot; initialItemId?: string; initialMode?: Mode; busy: boolean; readOnly?: boolean; itemEditorOpen?: boolean;
  onCreateItem?: (initialName?: string) => string | void; onClose: () => void;
  onSubmit: (lines: PurchaseOrderDraftLine[]) => Promise<PurchaseBatchResult>;
  pending?: boolean; onRetryPending?: () => Promise<void>;
};

function newEntry(snapshot: InventorySnapshot, itemId = "", checklistNo?: number): Entry {
  const { revision, memo } = orderItemDefaults(snapshot, itemId);
  return { id: crypto.randomUUID(), checklistNo, itemId, revision, memo, quantity: "", vendor: "", unitPrice: "", remarks: "" };
}

function amount(entry: Pick<Entry, "quantity" | "unitPrice">) {
  const subtotal = Number(entry.quantity) * Number(entry.unitPrice);
  return entry.quantity !== "" && entry.unitPrice !== "" && Number.isSafeInteger(subtotal) && subtotal >= 0 ? subtotal : null;
}

const format = (value: number) => value.toLocaleString("ko-KR");
const won = (value: number) => format(value) + "원";
const searchKey = (value: string) => value.normalize("NFKC").toLocaleLowerCase("ko").replace(/\s+/gu, "");

function itemLabel(row: StockItem) {
  const { spec, location } = row.item.data;
  return [row.displayName, spec && !row.displayName.includes(spec) && spec, location, row.productCode].filter(Boolean).join(" · ");
}

export function OfficePurchaseForm({ snapshot, initialMode, initialItemId, busy, readOnly = false, onSubmit, onClose,
  onCreateItem, itemEditorOpen, pending, onRetryPending }: Props) {
  const stocks = useMemo(() => inventoryStockRows(snapshot).filter(row => row.item.data.active)
    .sort((a, b) => a.displayName.localeCompare(b.displayName, "ko")), [snapshot]);
  const byId = useMemo(() => new Map(stocks.map(row => [row.item.id, row])), [stocks]);
  const openItems = useMemo(() => new Set(inventoryOrderRows(snapshot).filter(row => row.current && row.remaining > 0)
    .map(row => row.order.itemId)), [snapshot]);
  const template = useMemo(() => officeChecklistItems.map((entry, i) => ({ ...entry, no: i + 1,
    matches: officeChecklistMatches(entry, snapshot.operations.items).map(item => item.id) })), [snapshot.operations.items]);
  const [initial] = useState(() => {
    const existing = initialItemId && byId.has(initialItemId) ? initialItemId : "";
    const matches = existing ? template.filter(row => row.matches.includes(existing)) : [];
    const office = initialMode !== "request" && matches.length === 1 ? [newEntry(snapshot, existing, matches[0].no)] : [];
    const mode: Mode = initialMode ?? (existing && !office.length ? "request" : "office");
    return { mode, office,
      request: [newEntry(snapshot, office.length ? "" : existing)], groupId: crypto.randomUUID() };
  });
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [office, setOffice] = useState(initial.office);
  const [request, setRequest] = useState(initial.request);
  const [orderedOn, setOrderedOn] = useState(seoulToday);
  const [dueOn, setDueOn] = useState("");
  const [vendor, setVendor] = useState("");
  const [requestedOn, setRequestedOn] = useState(seoulToday);
  const [requester, setRequester] = useState("");
  const [category, setCategory] = useState<PurchaseRequestCategory>(purchaseRequestCategories[0]);
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const [awaitingItem, setAwaitingItem] = useState<{ line: string; item: string; mode: Mode } | null>(null);
  const [review, setReview] = useState<PurchaseOrderDraftLine[] | null>(null);
  const [lockedReview, setLockedReview] = useState(false);
  const [saved, setSaved] = useState(new Set<string>());
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const posting = useRef(false);
  const locked = readOnly || busy || working || !!pending;
  const lines = mode === "office" ? office : request;
  const setLines = mode === "office" ? setOffice : setRequest;
  const requestStarted = request.some(line => saved.has(line.id));
  const selectedOffice = new Map(office.map(line => [line.checklistNo, line]));
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const failedMessage = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (review) reviewHeading.current?.focus(); }, [review]);
  useEffect(() => { if (error) failedMessage.current?.focus(); }, [error]);

  useEffect(() => {
    if (!awaitingItem || !byId.has(awaitingItem.item)) return;
    const id = awaitingItem.item;
    const update = awaitingItem.mode === "office" ? setOffice : setRequest;
    update(previous => previous.map(line => line.id === awaitingItem.line
      ? { ...line, itemId: id, ...orderItemDefaults(snapshot, id) } : line));
    setAwaitingItem(null);
  }, [awaitingItem, snapshot, byId]);

  function change(line: Entry, patch: Partial<Entry>) {
    setLines(previous => previous.map(candidate => candidate.id === line.id ? { ...candidate, ...patch } : candidate));
    setError("");
  }
  function switchMode(next: Mode) { setMode(next); setError(""); }
  function toggleOffice(no: number, preferred = "") {
    setOffice(previous => previous.some(line => line.checklistNo === no) ? previous.filter(line => line.checklistNo !== no)
      : [...previous, newEntry(snapshot, preferred, no)]);
    setError("");
  }
  function pickItem(line: Entry, id: string) {
    change(line, { itemId: id, ...orderItemDefaults(snapshot, id) });
  }
  function selectControl(line: Entry, label: string, suggested?: string[]) {
    const options = (rows: StockItem[]) => rows.map(row => <option key={row.item.id} value={row.item.id}
      disabled={openItems.has(row.item.id)}>{itemLabel(row)}{openItems.has(row.item.id) && " · 입고 대기"}</option>);
    const matches = suggested ? stocks.filter(row => suggested.includes(row.item.id)) : [];
    return <select aria-label={label} value={line.itemId} onChange={e => pickItem(line, e.target.value)}>
      <option value="">{matches.length > 1 ? "동일 품명 중 선택" : "등록 물품 선택"}</option>
      {line.itemId && !byId.has(line.itemId) && <option value={line.itemId}>사용 종료된 물품</option>}
      {matches.length > 0 && <optgroup label="대장과 일치">{options(matches)}</optgroup>}
      {!suggested && options(stocks)}
    </select>;
  }
  function createItem(line: Entry, label: string, proposedName?: string) {
    return onCreateItem && !readOnly && <button type="button" className="op-link" aria-label={label + " 신규 물품 등록"}
      onClick={() => {
        const id = onCreateItem(proposedName);
        if (id) setAwaitingItem({ line: line.id, item: id, mode });
      }}>신규 물품 등록</button>;
  }
  function memoField(line: Entry, label: string) {
    return <details className="op-note" open={line.memo ? true : undefined}><summary>{label} 발주 메모</summary>
      <textarea aria-label={label + " 발주 메모"} maxLength={1000} value={line.memo} onChange={e => change(line, { memo: e.target.value })}/>
    </details>;
  }
  const named = (line: Entry, index: number) => mode === "request" ? (index + 1) + "번" : template[(line.checklistNo ?? 1) - 1].name;
  function prepare() {
    if (locked) return;
    let issue = "";
    if (!lines.length) issue = "발주할 품목을 하나 이상 선택하세요.";
    else if (!orderedOn || (dueOn && dueOn < orderedOn)) issue = "발주일과 납품 예정일을 확인하세요.";
    else if (mode === "request" && (!requester.trim() || !requestedOn)) issue = "구입신청서의 신청자와 신청일자를 입력하세요.";
    const checked = new Set<string>();
    const ready: PurchaseOrderDraftLine[] = [];
    let total = 0;
    for (const [index, line] of lines.entries()) {
      if (issue || saved.has(line.id)) continue;
      const label = named(line, index);
      const quantity = Number(line.quantity);
      const supplier = line.vendor.trim() || vendor.trim();
      const subtotal = amount(line);
      if (!byId.has(line.itemId)) issue = label + "의 등록 물품을 선택하세요. 처음 구입하는 물품은 신규 물품 등록으로 연결하세요.";
      else if (openItems.has(line.itemId)) issue = label + "에는 입고 대기 발주가 있습니다. 기존 발주를 확인하세요.";
      else if (checked.has(line.itemId)) issue = label + "의 물품이 중복되었습니다. 같은 물품은 한 줄에 수량을 합쳐 주세요.";
      else if (line.revision !== orderItemDefaults(snapshot, line.itemId).revision) issue = label + "의 발주 기록이 바뀌었습니다. 등록 물품을 다시 선택하세요.";
      else if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) issue = label + "의 발주 수량을 1~1,000,000 사이 정수로 입력하세요.";
      else if (!supplier) issue = label + "의 구입처 또는 기본 구입처를 입력하세요.";
      else if (mode === "request" && (subtotal === null || !Number.isSafeInteger(Number(line.unitPrice)) || Number(line.unitPrice) < 0 || !Number.isSafeInteger(total + subtotal))) issue = label + "의 단가와 예상금액을 확인하세요.";
      if (issue) break;
      if (subtotal !== null) total += subtotal;
      checked.add(line.itemId);
      ready.push({ orderId: line.id, itemId: line.itemId, revision: line.revision, vendor: supplier, quantity,
        orderedOn, dueOn, memo: line.memo.trim(), checklistNo: line.checklistNo, request: mode === "request"
          ? { id: initial.groupId, category, requestedOn, requester: requester.trim(), lineNo: index + 1, lineCount: request.length, remarks: line.remarks.trim(), unitPrice: Number(line.unitPrice) } : undefined });
    }
    if (issue) { setError(issue); return; }
    try {
      preparePurchaseOrders(snapshot, ready, seoulToday());
      setError(""); setReview(ready);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "발주 내용을 확인하세요.");
    }
  }

  async function submit() {
    if (!review?.length || locked || posting.current) return;
    posting.current = true; setWorking(true); setError("");
    try {
      const result = await onSubmit(review);
      const confirmed = new Set([...saved, ...result.savedIds]);
      setSaved(confirmed);
      const remaining = review.filter(line => !confirmed.has(line.orderId));
      if (remaining.length) {
        setReview(remaining); setLockedReview(!!result.uncertainIds?.length);
        setError(result.error || "남은 품목의 발주를 확인하세요.");
      }
    } catch {
      setLockedReview(true); setError("저장 결과를 확인할 수 없습니다. 같은 내용으로 다시 확인하세요.");
    } finally { posting.current = false; setWorking(false); }
  }

  if (itemEditorOpen) return null;
  const term = searchKey(query);
  const shown = template.filter(entry => {
    if (onlySelected && !selectedOffice.has(entry.no)) return false;
    if (!term) return true;
    const labels = [entry.name, ...(entry.aliases ?? [])];
    for (const id of entry.matches) {
      const stock = byId.get(id);
      if (stock) labels.push(stock.displayName, stock.item.data.spec);
    }
    return labels.some(label => searchKey(label).includes(term));
  });
  const total = request.reduce((sum, line) => sum + (amount(line) ?? 0), 0);
  const modes = <div className="op-switch" role="group" aria-label="발주 방식">
    <button type="button" aria-pressed={mode === "office"} onClick={() => switchMode("office")}>사무용품 체크리스트</button>
    <button type="button" aria-pressed={mode === "request"} onClick={() => switchMode("request")}>서식 외 구입신청서</button>
  </div>;
  return <InventoryDialog title={readOnly ? "발주 서식 조회" : "발주 등록"} closeDisabled={working || busy && !pending} onClose={onClose} wide>
    <div className="si-office-purchase">
      {review ? <>
        <h3 ref={reviewHeading} tabIndex={-1}>{mode === "office" ? "체크리스트 발주 확인" : "구입신청서 확인"}</h3>
        <p>{mode === "request" && <>{category} · 신청자 {requester} · 신청일 {requestedOn}<br/></>}
          발주일 {orderedOn}{dueOn && " · 납품 예정일 " + dueOn}</p>
        <div className="op-scroll" role="region" aria-label="발주 내용 확인" tabIndex={0}><table>
          <thead><tr>{["품명", "구입처", "수량", ...(mode === "request" ? ["단가", "예상금액", "비고"] : [])].map(text => <th key={text} scope="col">{text}</th>)}</tr></thead>
          <tbody>{review.map(line => <tr key={line.orderId}><th scope="row">{byId.get(line.itemId)?.displayName ?? "물품 확인 필요"}
            {line.memo && <small>{line.memo}</small>}</th><td>{line.vendor}</td><td>{format(line.quantity)} {byId.get(line.itemId)?.item.data.unit}</td>
            {line.request && <><td>{won(line.request.unitPrice)}</td><td>{won(line.request.unitPrice * line.quantity)}</td><td>{line.request.remarks || "—"}</td></>}</tr>)}</tbody>
        </table></div>
        {mode === "request" && <p className="op-total">예상금액 합계 <strong>{won(review.reduce((sum, line) => sum + line.quantity * (line.request?.unitPrice ?? 0), 0))}</strong></p>}
      </> : <>
        {modes}
        {mode === "office" ? <>
          <p className="op-help">주간 비품 대장에서 필요한 품목을 체크하고 이번에 구입할 수량을 입력하세요.</p>
          <div className="op-tools"><label className="si-field"><span>대장 품목 찾기</span><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="품명 또는 규격"/></label>
            <label className="si-check"><input type="checkbox" checked={onlySelected} onChange={e => setOnlySelected(e.target.checked)}/>선택 품목만</label></div>
        </> : <p className="op-help">주간 비품 대장에 없는 물품은 구입신청서에 작성하세요. 신청자와 신청일자는 모든 행에 적용됩니다.</p>}
        {readOnly && <p className="si-permission" role="status">조회 권한으로 서식과 현재 재고를 확인할 수 있습니다.</p>}
        <fieldset className="op-fields" disabled={locked}>
          {mode === "request" && <div className="op-meta"><label className="si-field"><span>구분</span>
            <select value={category} disabled={requestStarted} onChange={e => setCategory(e.target.value as PurchaseRequestCategory)}>
              {purchaseRequestCategories.map(value => <option key={value}>{value}</option>)}</select></label>
            <label className="si-field"><span>신청일자</span><input type="date" value={requestedOn} disabled={requestStarted} onChange={e => setRequestedOn(e.target.value)}/></label>
            <label className="si-field"><span>신청자</span><input value={requester} maxLength={100} disabled={requestStarted} onChange={e => setRequester(e.target.value)}/></label></div>}
          <div className="op-meta"><label className="si-field"><span>기본 구입처</span><input maxLength={200} value={vendor} placeholder="여러 품목의 구입처가 같을 때" onChange={e => setVendor(e.target.value)}/></label>
            <label className="si-field"><span>발주일</span><input type="date" value={orderedOn} onChange={e => setOrderedOn(e.target.value)}/></label>
            <label className="si-field"><span>납품 예정일</span><input type="date" value={dueOn} min={orderedOn} onChange={e => setDueOn(e.target.value)}/></label></div>
          {mode === "office" ? <div className="op-scroll op-checklist" role="region" aria-label="사무실 비품 체크리스트" tabIndex={0}>
            <table><thead><tr>{["대장 품목", "등록 물품", "현재 재고", "발주 수량", "구입처"].map(text => <th scope="col" key={text}>{text}</th>)}</tr></thead>
              <tbody>{shown.map(entry => {
                const line = selectedOffice.get(entry.no);
                const finished = !!line && saved.has(line.id);
                const unique = entry.matches.length === 1 ? entry.matches[0] : "";
                const stock = byId.get(line ? line.itemId : unique);
                const wait = !!stock && openItems.has(stock.item.id);
                return <tr key={entry.id} data-selected={!!line}>
                  <th scope="row"><label className="op-pick"><input type="checkbox" aria-label={entry.name + " 발주 선택"} checked={!!line}
                    disabled={finished} onChange={() => toggleOffice(entry.no, unique)}/>{entry.name}</label></th>
                  <td className="op-sku" data-title="등록 물품">{line && !finished ? <>{selectControl(line, entry.name + " 등록 물품", entry.matches)}
                    {!stock && createItem(line, entry.name, entry.name)}{memoField(line, entry.name)}</>
                    : stock?.displayName || (entry.matches.length ? "등록 물품 선택 필요" : "연결 필요")}{wait && <small>입고 대기</small>}</td>
                  <td className="op-stock" data-title="현재 재고">{stock ? format(stock.stock) + " " + stock.item.data.unit : "—"}</td>
                  <td className="op-qty" data-title="발주 수량">{line ? <input type="number" min={1} max={1000000} step={1} aria-label={entry.name + " 발주 수량"}
                    value={line.quantity} disabled={finished} onChange={e => change(line, { quantity: e.target.value })}/> : "—"}</td>
                  <td className="op-vendor" data-title="구입처">{line ? <><input aria-label={entry.name + " 구입처"} value={line.vendor} disabled={finished} maxLength={200}
                    placeholder={vendor || "구입처"} onChange={e => change(line, { vendor: e.target.value })}/>{finished && <small>저장 완료</small>}</> : "—"}</td>
                </tr>;
              })}</tbody></table>
            {!shown.length && <p className="op-empty">조건에 맞는 품목이 없습니다.</p>}
          </div> : <div className="op-request" aria-label="구입신청 품목">
            {request.map((line, i) => {
              const label = (i + 1) + "번";
              const finished = saved.has(line.id);
              const subtotal = amount(line);
              const stock = byId.get(line.itemId);
              return <fieldset key={line.id} disabled={finished} className="op-request-line"><legend>{label} 품목{finished && " · 저장 완료"}</legend>
                <div className="op-request-item"><label className="si-field"><span>품명</span>{selectControl(line, label + " 품명")}</label>
                  {createItem(line, label)}{stock && <small>현재 재고 {format(stock.stock)} {stock.item.data.unit}</small>}</div>
                <div className="op-numbers"><label className="si-field"><span>단가(원)</span><input type="number" min={0} step={1} aria-label={label + " 단가"} value={line.unitPrice} onChange={e => change(line, { unitPrice: e.target.value })}/></label>
                  <label className="si-field"><span>신청 수량{stock?.item.data.unit && " (" + stock.item.data.unit + ")"}</span><input type="number" min={1} max={1000000} step={1}
                    aria-label={label + " 신청 수량"} value={line.quantity} onChange={e => change(line, { quantity: e.target.value })}/></label>
                  <div className="si-field"><span>예상금액</span><output aria-label={label + " 예상금액"}>{subtotal === null ? "—" : won(subtotal)}</output></div></div>
                <div className="op-request-notes"><label className="si-field"><span>구입처</span><input aria-label={label + " 구입처"} maxLength={200} value={line.vendor}
                  placeholder={vendor || "구입처"} onChange={e => change(line, { vendor: e.target.value })}/></label>
                  <label className="si-field"><span>비고</span><input aria-label={label + " 비고"} maxLength={500} value={line.remarks} onChange={e => change(line, { remarks: e.target.value })}/></label></div>
                <div className="op-row-actions">{memoField(line, label)}
                  {request.length > 1 && !requestStarted && <button type="button" className="op-link" aria-label={label + " 삭제"} onClick={() => setRequest(old => old.filter(entry => entry.id !== line.id))}>행 삭제</button>}</div>
              </fieldset>;
            })}
            {!readOnly && !requestStarted && <button type="button" onClick={() => setRequest(old => [...old, newEntry(snapshot)])}>품목 추가</button>}
            <p className="op-total">예상금액 합계 <strong>{Number.isSafeInteger(total) ? won(total) : "금액 확인 필요"}</strong></p>
          </div>}
        </fieldset>
      </>}
      {error && <p role="alert" className="op-error" ref={failedMessage} tabIndex={-1}>{error}</p>}
      {!readOnly && <div className="op-footer"><strong>{saved.size > 0 && "저장 완료 " + saved.size + "건 · "}{review ? "확인" : "선택"} {review?.length ?? lines.filter(line => !saved.has(line.id)).length}품목</strong>
        {review ? <><button type="button" disabled={locked || lockedReview} onClick={() => { setReview(null); setError(""); }}>다시 작성</button>
          {pending && onRetryPending ? <button type="button" className="si-primary" disabled={working} onClick={() => void onRetryPending()}>같은 요청 결과 다시 확인</button>
          : <button type="button" className="si-primary" disabled={locked} onClick={() => void submit()}>{lockedReview ? "같은 내용으로 결과 확인" : "발주 등록 확정"}</button>}</>
          : <button type="button" className="si-primary" disabled={locked || !lines.some(line => !saved.has(line.id))} onClick={prepare}>발주 내용 확인</button>}
      </div>}
    </div>
  </InventoryDialog>;
}
