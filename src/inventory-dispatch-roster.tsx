import { useMemo, useState } from "react";
import { inventoryPackageName } from "./inventory-package-name";
import type { InventorySnapshot } from "./smart-inventory-types";
import type { SmartInventoryWorkspace } from "./smart-inventory-workspace";

const pageSize = 40;
const searchKey = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();

export function DispatchRoster({ workspace: w, snapshot, locked }: {
  workspace: SmartInventoryWorkspace;
  snapshot: InventorySnapshot;
  locked: boolean;
}) {
  const d = w.ui.scan;
  const [limit, setLimit] = useState(pageSize);
  const query = searchKey(d.rosterSearch ?? "");
  const rows = useMemo(() => snapshot.recipients
    .filter(row => !query || searchKey(row.name).includes(query) || searchKey(row.institutionNumber).includes(query))
    .sort((a, b) => a.name.localeCompare(b.name, "ko") || a.institutionNumber.localeCompare(b.institutionNumber, "ko", { numeric: true }) || a.id.localeCompare(b.id)),
    [snapshot.recipients, query]);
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
    <label className="si-field" htmlFor="si-dispatch-recipient-search"><span>이름·기관번호 검색</span>
      <input id="si-dispatch-recipient-search" type="search" autoComplete="off" maxLength={100} disabled={locked} value={d.rosterSearch ?? ""}
        onChange={event => { d.rosterSearch = event.target.value; d.recipient = null; setLimit(pageSize); w.notify(); }} />
    </label>
    <fieldset className="si-roster-picker" disabled={locked}>
      <legend>받을 사람 1명 선택</legend>
      <span role="status">{query ? "검색 결과" : "명부"} {rows.length.toLocaleString("ko-KR")}명</span>
      {!!rows.length && <div className="si-roster-options">
        {rows.slice(0, limit).map(row => <label key={row.id}>
          <input type="radio" name="si-dispatch-recipient" value={row.id} checked={current?.id === row.id}
            onChange={() => { d.recipient = row; w.notify(); }} />
          <span><strong>{row.name}</strong><small>기관번호 {row.institutionNumber}</small></span>
        </label>)}
        {rows.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>수령인 더 보기</button>}
      </div>}
      {!rows.length && <p>{query ? "일치하는 수령인이 없습니다. 이름이나 기관번호를 확인하세요." : "현재 명부에서 선택할 수 있는 수령인이 없습니다."}</p>}
    </fieldset>
    <div className="si-actions">
      <button type="button" disabled={locked} onClick={() => w.nextRecipient("recipient")}>수령인 QR로 전환</button>
      <button type="button" className="si-primary" disabled={locked || !selectedInResults} onClick={() => w.reviewRosterRecipient()}>배부 내용 확인</button>
    </div>
    <button type="button" className="si-text-button" disabled={locked} onClick={() => { d.stage = "quantity"; d.recipient = null; d.rosterSearch = ""; w.notify(); }}>← 수량으로 돌아가기</button>
  </div>;
}
