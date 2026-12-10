import { useMemo, useState } from "react";
import { inventoryPackageName } from "./inventory-package-name";
import type { InventorySnapshot } from "./smart-inventory-types";
import type { SmartInventoryWorkspace } from "./smart-inventory-workspace";

const pageSize = 40;
const searchKey = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();

export function filterDispatchRecipients(recipients: InventorySnapshot["recipients"], search: string) {
  const query = searchKey(search);
  return recipients.filter(row => !query || searchKey(row.name).includes(query) || searchKey(row.institutionNumber).includes(query))
    .sort((a, b) => a.name.localeCompare(b.name, "ko") || a.institutionNumber.localeCompare(b.institutionNumber, "ko", { numeric: true }) || a.id.localeCompare(b.id));
}

export function DispatchRecipientChoices({ id, groupName, search, rows, selectedId, locked, onSearch, onSelect }: {
  id: string; groupName?: string; search: string; rows: InventorySnapshot["recipients"]; selectedId?: string; locked: boolean;
  onSearch: (value: string) => void; onSelect: (id: string) => void;
}) {
  const [limit, setLimit] = useState(pageSize);
  const query = searchKey(search);
  return <>
    <label className="si-field" htmlFor={id}><span>이름·기관번호 검색</span>
      <input id={id} type="search" autoComplete="off" maxLength={100} disabled={locked} value={search}
        onChange={event => { onSearch(event.target.value); setLimit(pageSize); }} />
    </label>
    <fieldset className="si-roster-picker" disabled={locked}>
      <legend>받을 사람 1명 선택</legend>
      <span role="status">{query ? "검색 결과" : "명부"} {rows.length.toLocaleString("ko-KR")}명</span>
      {!!rows.length && <div className="si-roster-options">
        {rows.slice(0, limit).map(row => <label key={row.id}>
          <input type="radio" name={groupName ?? id + "-choice"} value={row.id} checked={selectedId === row.id}
            onChange={() => onSelect(row.id)} />
          <span><strong>{row.name}</strong><small>기관번호 {row.institutionNumber}</small></span>
        </label>)}
        {rows.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>수령인 더 보기</button>}
      </div>}
      {!rows.length && <p>{query ? "일치하는 수령인이 없습니다. 이름이나 기관번호를 확인하세요." : "현재 명부에서 선택할 수 있는 수령인이 없습니다."}</p>}
    </fieldset>
  </>;
}

export function DispatchRoster({ workspace: w, snapshot, locked }: {
  workspace: SmartInventoryWorkspace;
  snapshot: InventorySnapshot;
  locked: boolean;
}) {
  const d = w.ui.scan;
  const search = d.rosterSearch ?? "";
  const rows = useMemo(() => filterDispatchRecipients(snapshot.recipients, search), [snapshot.recipients, search]);
  if (!d.item) return null;
  const itemName = inventoryPackageName(d.item.item.data.name, d.item.item.data.spec);
  const quantity = d.quantity + " " + d.item.item.data.unit;
  const current = snapshot.recipients.find(row => row.id === d.recipient?.id);
  if (d.stage === "review") {
    const verified = current && current.name === d.recipient?.name && current.institutionNumber === d.recipient.institutionNumber;
    return <div className="si-roster-review">
      <dl>
        <div><dt>물품</dt><dd>{itemName}</dd></div>
        <div><dt>배부 수량</dt><dd>{quantity}</dd></div>
        {verified && <div><dt>수령인</dt><dd>{current.name}<small>기관번호 {current.institutionNumber}</small></dd></div>}
      </dl>
      {!verified && <p role="alert">명부가 변경되었습니다. 수령인을 다시 선택하세요.</p>}
      <div className="si-actions"><button type="button" disabled={locked} onClick={() => w.nextRecipient("roster")}>수령인 다시 선택</button>
        <button type="button" className="si-primary" disabled={locked || !verified} onClick={() => void w.confirmRosterDispatch()}>배부 확정</button></div>
    </div>;
  }
  const selectedInResults = !!current && rows.some(row => row.id === current.id);
  return <div className="si-roster">
    <p className="si-scan-mini"><b>{itemName}</b><span>{quantity}</span></p>
    <DispatchRecipientChoices id="si-dispatch-recipient-search" groupName="si-dispatch-recipient" search={search} rows={rows} selectedId={current?.id} locked={locked}
      onSearch={value => { d.rosterSearch = value; d.recipient = null; w.notify(); }}
      onSelect={id => { d.recipient = rows.find(row => row.id === id) ?? null; w.notify(); }} />
    <div className="si-actions">
      <button type="button" disabled={locked} onClick={() => w.nextRecipient("recipient")}>수령인 QR로 전환</button>
      <button type="button" className="si-primary" disabled={locked || !selectedInResults} onClick={() => w.reviewRosterRecipient()}>배부 내용 확인</button>
    </div>
    <button type="button" className="si-text-button" disabled={locked} onClick={() => { d.stage = "quantity"; d.recipient = null; d.rosterSearch = ""; w.notify(); }}>← 수량으로 돌아가기</button>
  </div>;
}
