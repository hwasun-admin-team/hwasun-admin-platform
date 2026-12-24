import { useMemo, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { DispatchRecipientChoices, filterDispatchRecipients } from "./inventory-dispatch-roster";
import { removeLedgerRecipient, setLedgerQuantity, inspectLedgerDispatch, summarizeLedgerDispatch, type LedgerDispatchDraft, type LedgerDispatchRow } from "./inventory-ledger-dispatch";
import type { SmartInventoryWorkspace } from "./smart-inventory-workspace";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-ledger-dispatch.css";

function DispatchQuantity({ row, value, locked, onChange, label, min }: {
  row: LedgerDispatchRow; label: string; min: number; value: string; locked: boolean; onChange: (quantity: string) => void;
}) {
  const max = Math.min(row.stock - row.total + row.quantity, 1000000);
  const disabled = locked || !row.item;
  const count = /^\d+$/.test(value) ? Number(value) : NaN;
  return <div className="si-ledger-quantity">
    <button type="button" aria-label={label + " 줄이기"} disabled={disabled || !Number.isSafeInteger(count) || count <= min}
      onClick={() => onChange(String(count - 1))}>−</button>
    <input value={value} inputMode="numeric" type="number" min={min} max={max} step={1} disabled={disabled}
      aria-label={label} aria-describedby={row.item ? "si-dispatch-stock-" + row.index : undefined}
      aria-invalid={!Number.isSafeInteger(count) || count < min || count > max} onChange={event => onChange(event.target.value)} />
    <button type="button" aria-label={label + " 늘리기"} disabled={disabled || count >= max || max < 1}
      onClick={() => onChange(String(Number.isSafeInteger(count) ? count + 1 : 1))}>+</button>
  </div>;
}

function DispatchSummary({ rows, ids, names, activeId }: { rows: LedgerDispatchRow[]; ids: string[]; names: Map<string, string>; activeId?: string }) {
  const { total, people, categories } = summarizeLedgerDispatch(rows);
  const all = new Set([...ids, ...people.keys()]);
  const recipientCount = all.size;
  const pending = rows.filter(row => !row.recipient && !row.excluded);
  if (!rows.length && !all.size) return null;
  if (pending.length) all.add("");
  function amounts(group: typeof total) {
    const breakdown = [...group.units].map(([unit, count]) => count.toLocaleString("ko-KR") + unit).join(" · ");
    return group.units.size === 1 ? breakdown : <>{group.quantity.toLocaleString("ko-KR")}<small>{breakdown}</small></>;
  }
  return <section className="si-ledger-summary" aria-label="배부 요약">
    <h3 role="status">{recipientCount}명 · {total.kinds}종 · {total.count}건</h3>
    <table aria-label="수령인별 배부 내역" className="si-ledger-people">
      <thead><tr><th scope="col">수령인</th><th scope="col">물품 · 수량</th></tr></thead>
      <tbody>{[...all].map(id => {
        const entries = id ? people.get(id) ?? [] : pending;
        return <tr key={id} aria-current={activeId === id || undefined}>
          <th scope="row">{id ? names.get(id) ?? "명부 확인 필요" : "미배정"}</th>
          <td>{entries.length ? entries.map(row => <div key={row.id}>
            <span>{row.name}</span> <b>{row.quantity.toLocaleString("ko-KR")}{row.item?.data.unit}</b>
          </div>) : <span className="si-muted">미배정</span>}</td>
        </tr>;
      })}</tbody>
    </table>
    {total.count > 0 && <table aria-label="분류별 배부 합계">
      <thead><tr><th scope="col">분류</th><th scope="col">품목</th><th scope="col">수량</th></tr></thead>
      <tbody>{categories.map(group => <tr key={group.name}><th scope="row">{group.name}</th>
        <td>{group.kinds}종</td><td>{amounts(group)}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row">합계</th><td>{total.kinds}종</td><td>{amounts(total)}</td></tr></tfoot>
    </table>}
  </section>;
}

export function LedgerDispatchPanel({ workspace: w, snapshot, draft, locked }: {
  workspace: SmartInventoryWorkspace; snapshot: InventorySnapshot; draft: LedgerDispatchDraft; locked: boolean;
}) {
  const byPerson = draft.assignment === "recipients";
  const [choosingFor, setChoosingFor] = useState<string | undefined>(byPerson && !draft.activeRecipientId && !draft.lines.length ? "person" : undefined);
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState("");
  const recipients = useMemo(() => filterDispatchRecipients(snapshot.recipients, search), [snapshot.recipients, search]);
  const inspection = inspectLedgerDispatch(snapshot, draft);
  const { ready, limit, reviewKey, emptyRecipient, names, movements } = inspection;
  const rows = draft.step === "review" ? movements : inspection.rows;
  const active = snapshot.recipients.find(recipient => recipient.id === draft.activeRecipientId);
  const activeName = active && names.get(active.id);
  const products = new Map<string, LedgerDispatchRow>();
  for (const row of rows) {
    if (!products.has(row.itemId) || row.recipient?.id === active?.id) products.set(row.itemId, row);
  }
  const review = draft.step === "review";
  const needsReview = review && draft.reviewKey !== reviewKey;
  const posting = draft.step === "posting";
  const done = draft.step === "done";
  function openPicker(target: string, recipientId = "") {
    setChoosingFor(target);
    setSearch("");
    setChosen(recipientId);
  }
  function update(work: (draft: LedgerDispatchDraft) => void) {
    if (locked || w.locked() || w.ui.ledgerDispatch !== draft || !w.canLedgerDispatch()) return;
    work(draft);
    w.notify();
  }
  function changeAssignment(assignment: LedgerDispatchDraft["assignment"]) {
    update(value => {
      value.assignment = assignment;
      if (assignment === "recipients") {
        value.recipientIds = [...new Set([...value.recipientIds, ...value.lines.map(line => line.recipientId).filter(Boolean)])];
        value.activeRecipientId ??= value.recipientIds[0];
        if (!value.activeRecipientId) openPicker("person");
      }
    });
  }
  function remove(row: LedgerDispatchRow) {
    update(value => { value.lines = value.lines.filter(line => line.id !== row.id); });
  }
  function stepper(row: LedgerDispatchRow) {
    const assigned = !byPerson || row.recipient?.id === active?.id;
    const person = byPerson ? activeName : row.recipient && names.get(row.recipient.id);
    const label = row.name + (person ? " " + person : "") + " 배부 수량" + (byPerson ? "" : " " + (row.index + 1));
    return <DispatchQuantity row={assigned ? row : { ...row, quantity: 0 }} label={label} min={byPerson ? 0 : 1}
      locked={locked || (byPerson && ((!active && !!draft.activeRecipientId) || (!assigned && !row.pending && rows.length >= limit)))}
      value={assigned ? draft.lines[row.index].quantity : "0"}
      onChange={quantity => update(value => {
        if (byPerson) setLedgerQuantity(value, row.itemId, quantity);
        else value.lines[row.index].quantity = quantity;
      })} />;
  }
  if (posting) return <p role="status" className="si-posting">배부 전표와 수량 차감 결과를 확인하고 있습니다.</p>;
  if (done) return <div className="si-done">
    <h3>배부 완료</h3><p>{draft.confirmedMovementIds?.length ?? 0}건의 출고 전표를 확인했습니다.</p>
    <div className="si-actions">
      <button type="button" className="si-primary" disabled={locked} onClick={() => w.finishLedgerDispatch("stock")}>물품 대장으로</button>
      <button type="button" disabled={locked} onClick={() => w.finishLedgerDispatch("history")}>최근 입출고 보기</button>
    </div>
  </div>;
  return <div className="si-ledger-dispatch">
    {!review && <>
      {snapshot.dispatchBatch && <fieldset className="si-ledger-dispatch-assignment" disabled={locked}>
        <legend>수령인 배정 방법</legend>
        <label><input type="radio" name="si-ledger-assignment" checked={byPerson}
          onChange={() => changeAssignment("recipients")} />수령인별로 배정</label>
        <label><input type="radio" name="si-ledger-assignment" checked={!byPerson}
          onChange={() => changeAssignment("separate")} />품목별로 배정</label>
      </fieldset>}
      {byPerson && <div className="si-ledger-dispatch-common">
        <div className="si-actions">
          {draft.recipientIds.map(id => <button type="button" key={id} disabled={locked}
            aria-pressed={id === draft.activeRecipientId} onClick={() => update(value => { value.activeRecipientId = id; })}>
            {names.get(id) ?? "명부 확인 필요"}
          </button>)}
          <button type="button" disabled={locked || draft.recipientIds.length >= limit}
            onClick={() => openPicker("person")}>수령인 추가</button>
          {draft.activeRecipientId && <button type="button" className="si-text-button" disabled={locked}
            aria-label={(activeName ?? "선택한") + " 수령인 제거"}
            onClick={() => update(value => removeLedgerRecipient(value, value.activeRecipientId!))}>수령인 제거</button>}
        </div>
        <p>{active ? <><strong>{activeName}</strong>에게 줄 수량을 입력하세요. 0인 물품은 배부하지 않습니다.</>
          : draft.activeRecipientId ? "명부에서 확인할 수 없는 수령인은 제거한 뒤 다시 선택하세요."
          : "첫 수령인을 추가하면 선택한 물품이 모두 배정됩니다."}</p>
      </div>}
    </>}
    {needsReview && <p className="si-ledger-dispatch-issue" role="alert">물품이나 수령인 정보가 변경됐습니다. 배부 내용 수정에서 다시 확인하세요.</p>}
    {rows.length > limit && <p className="si-ledger-dispatch-issue" role="alert">한 번에 {limit}건까지 배부할 수 있습니다. 배부 행을 줄여 주세요.</p>}
    <div className="si-ledger-dispatch-grid">
    <div className="si-dispatch-list">
    <div className="si-dispatch-list-heading">
      <h3>{review ? "물품별 배부 수량" : byPerson && activeName ? activeName + " 배부 목록" : "배부 목록"}</h3>
      <span>{!review && byPerson && active && <>{rows.filter(row => row.recipient?.id === active.id && row.quantity > 0).length} / </>}{products.size.toLocaleString("ko-KR")}종</span>
    </div>
    {!rows.length && !byPerson && <p className="si-empty">물품 대장에서 배부할 물품을 선택하세요.</p>}
    {!!rows.length && <ol className="si-ledger-dispatch-lines" data-mode={review ? "review" : draft.assignment}>
      {review ? [...products.values()].map(row => <li key={row.itemId}>
        <strong>{row.name}</strong>
        <div><strong>{row.total.toLocaleString("ko-KR")} {row.item?.data.unit}</strong>
          <small>{row.item?.data.spec && <>{row.item.data.spec} · </>}보유 수량 {row.stock.toLocaleString("ko-KR")} {row.item?.data.unit} → 잔여 {(row.stock - row.total).toLocaleString("ko-KR")}</small></div>
      </li>) : byPerson ? [...products.values()].map(row => {
        const assigned = !!active && row.recipient?.id === active.id && !row.excluded;
        const full = row.total >= row.stock || !row.pending && rows.length >= limit;
        return <li key={row.itemId}>
          <label className="si-check">
            <input type="checkbox" checked={assigned} disabled={locked || !active || !assigned && (full || !row.item)}
              aria-label={(activeName ?? "수령인") + " " + row.name + " 배정"}
              onChange={event => update(value => setLedgerQuantity(value, row.itemId, event.target.checked ? "1" : "0"))} />
            <span><strong>{row.name}</strong>
              <small id={"si-dispatch-stock-" + row.index}>{row.item?.data.spec && <>{row.item.data.spec} · </>}보유 수량 {row.stock.toLocaleString("ko-KR")} {row.item?.data.unit} · {row.pending ? "미배정" : "전체 배정 " + row.total.toLocaleString("ko-KR") + (row.item?.data.unit ?? "")}</small>
            </span>
          </label>
          {stepper(row)}
          {row.pending && <button className="si-ledger-remove" type="button" disabled={locked}
            aria-label={row.name + " 배부 목록에서 제거"} onClick={() => remove(row)}>제거</button>}
          {row.issue && <p className="si-ledger-dispatch-issue">{row.issue}</p>}
        </li>;
      }) : rows.map((row, index) => <li key={row.id}>
      <div><strong>{row.name}</strong>{row.item && <small id={"si-dispatch-stock-" + index}>{row.item.data.spec && <>{row.item.data.spec} · </>}보유 수량 {row.stock.toLocaleString("ko-KR")} {row.item.data.unit}</small>}</div>
      {stepper(row)}
      <div className="si-actions">
        {draft.assignment === "separate" && <>
          <button type="button" disabled={locked} aria-label={row.name + " 수령인 " + (index + 1) + " 선택"}
            onClick={() => openPicker(row.id, row.recipient?.id)}>{row.recipient ? names.get(row.recipient.id) : "수령인 선택"}</button>
          {snapshot.dispatchBatch && <button type="button" disabled={locked || !row.item || draft.lines.length >= limit || row.total >= row.stock}
            onClick={() => w.addLedgerDispatchLine(draft.lines[index].itemId)}>수령인 추가</button>}
        </>}
        <button type="button" disabled={locked} aria-label={row.name + " 배부 행 " + (index + 1) + " 제거"}
          onClick={() => remove(row)}>제거</button>
      </div>
      {row.issue && <p className="si-ledger-dispatch-issue">{row.issue}</p>}
    </li>)}</ol>}
    {!review && rows.length < limit && <button type="button" className="si-ledger-more" disabled={locked}
      onClick={() => w.chooseLedgerItems()}>{rows.length ? "물품 추가" : "물품 대장에서 선택"}</button>}
    {byPerson && !review && rows.some(row => row.pending && !row.excluded) && <p role="status" className="si-help">
      미배정 물품을 수령인에게 배정하거나 목록에서 제거하세요.</p>}
    {byPerson && !review && emptyRecipient && <p className="si-help" role="status">미배정 수령인에게 물품을 배정하거나 수령인을 제거하세요.</p>}
    {byPerson && !review && rows.some(row => !!row.issue) &&
      <p className="si-ledger-dispatch-issue" role="alert">수량과 수령인을 확인하세요.{snapshot.dispatchBatch && " 품목별로 배정에서 각 배부 행을 수정할 수 있습니다."}</p>}
    </div>
    <DispatchSummary rows={rows} names={names} ids={byPerson ? draft.recipientIds : []}
      activeId={!review && byPerson ? active?.id : undefined} />
    </div>
    <div className="si-actions">
      {rows.length > 0 && <button type="button" disabled={locked} onClick={() => w.chooseLedgerItems()}>대장으로 돌아가기</button>}
      {review ? <>
        <button type="button" disabled={locked} onClick={() => update(value => { value.step = "entry"; })}>배부 내용 수정</button>
        <button type="button" className="si-primary" disabled={locked || !ready || needsReview} onClick={() => void w.confirmLedgerDispatch()}>배부 확정</button>
      </> : <>
        <button type="button" className="si-primary" disabled={locked || !ready} onClick={() => update(value => { value.reviewKey = reviewKey; value.step = "review"; })}>배부 내용 확인</button>
      </>}
      <button type="button" className="si-text-button" disabled={locked} onClick={() => w.finishLedgerDispatch("scan")}>배부 입력 취소</button>
    </div>
    {choosingFor && <InventoryDialog title="배부 수령인 선택" closeDisabled={locked} onClose={() => setChoosingFor(undefined)}>
      <DispatchRecipientChoices id="si-ledger-recipient-search" search={search} rows={recipients} selectedId={chosen} locked={locked}
        onSearch={value => { setSearch(value); setChosen(""); }} onSelect={setChosen} />
      <div className="si-actions">
        <button type="button" disabled={locked} onClick={() => {
          if (w.startLedgerRecipientScan(choosingFor)) setChoosingFor(undefined);
        }}>수령인 QR로 확인</button>
        <button type="button" className="si-primary" disabled={locked || !recipients.some(recipient => recipient.id === chosen)}
          onClick={() => { if (w.setLedgerRecipient(choosingFor, chosen)) setChoosingFor(undefined); }}>선택 적용</button>
      </div>
    </InventoryDialog>}
  </div>;
}
