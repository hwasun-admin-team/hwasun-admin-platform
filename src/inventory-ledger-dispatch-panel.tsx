import { useMemo, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { DispatchRecipientChoices, filterDispatchRecipients } from "./inventory-dispatch-roster";
import { inspectLedgerDispatch, maxLedgerDispatchLines, type LedgerDispatchDraft } from "./inventory-ledger-dispatch";
import type { SmartInventoryWorkspace } from "./smart-inventory-workspace";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-ledger-dispatch.css";

export function LedgerDispatchPanel({ workspace: w, snapshot, draft, locked }: {
  workspace: SmartInventoryWorkspace; snapshot: InventorySnapshot; draft: LedgerDispatchDraft; locked: boolean;
}) {
  const [choosingFor, setChoosingFor] = useState<string>();
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState("");
  const recipients = useMemo(() => filterDispatchRecipients(snapshot.recipients, search), [snapshot.recipients, search]);
  const { rows, ready } = inspectLedgerDispatch(snapshot, draft);
  const commonRecipient = snapshot.recipients.find(recipient => recipient.id === draft.recipientId);
  const review = draft.step === "review";
  const posting = draft.step === "posting";
  const done = draft.step === "done";
  function openPicker(target: string, recipientId = "") {
    setChoosingFor(target);
    setSearch("");
    setChosen(recipientId);
  }
  function update(work: (draft: LedgerDispatchDraft) => void) {
    if (locked) return;
    work(draft);
    w.notify();
  }
  if (posting) return <p role="status" className="si-posting">배부 전표와 재고 차감 결과를 확인하고 있습니다.</p>;
  if (done) return <div className="si-done">
    <h3>배부 완료</h3><p>{draft.confirmedMovementIds?.length ?? 0}건의 출고 전표를 확인했습니다.</p>
    <div className="si-actions">
      <button type="button" className="si-primary" disabled={locked} onClick={() => w.finishLedgerDispatch("stock")}>물품 대장으로</button>
      <button type="button" disabled={locked} onClick={() => w.finishLedgerDispatch("history")}>최근 입출고 보기</button>
    </div>
  </div>;
  return <div className="si-ledger-dispatch">
    {!review && <>
      <fieldset className="si-ledger-dispatch-assignment" disabled={locked}>
        <legend>수령인 배정 방법</legend>
        <label><input type="radio" name="si-ledger-assignment" checked={draft.assignment === "one"}
          onChange={() => update(value => { value.assignment = "one"; })} />한 사람에게 모두</label>
        <label><input type="radio" name="si-ledger-assignment" checked={draft.assignment === "separate"}
          onChange={() => update(value => { value.assignment = "separate"; })} />품목별로 배정</label>
      </fieldset>
      {draft.assignment === "one" && <div className="si-actions si-ledger-dispatch-common">
        <strong>{commonRecipient?.name ?? "전체 수령인 미선택"}</strong>
        {commonRecipient && <small>기관번호 {commonRecipient.institutionNumber}</small>}
        <button type="button" disabled={locked} onClick={() => openPicker("all", commonRecipient?.id)}>수령인 선택</button>
      </div>}
    </>}
    {!rows.length && <p className="si-empty">물품 대장에서 배부할 물품을 선택하세요.</p>}
    {!!rows.length && <ol className="si-ledger-dispatch-lines">{rows.map((row, index) => <li key={row.id}>
      <div><strong>{row.name}</strong>{row.item && <small>현재 재고 {row.stock.toLocaleString("ko-KR")} {row.item.data.unit}</small>}</div>
      {review ? <div><strong>{row.quantity} {row.item?.data.unit}</strong>
        {row.recipient && <small>{row.recipient.name} · 기관번호 {row.recipient.institutionNumber}</small>}</div> :
        <label className="si-field"><span>배부 수량</span>
          <input value={draft.lines[index].quantity} inputMode="numeric" type="number" min={1}
            max={Math.min(row.stock, 1000000)} step={1} disabled={locked || !row.item}
            aria-label={row.name + " 배부 수량 " + (index + 1)} aria-invalid={!!row.issue && !row.quantity}
            onChange={e => update(value => { value.lines[index].quantity = e.target.value; })} />
        </label>}
      {!review && <div className="si-actions">
        {draft.assignment === "separate" && <>
          <button type="button" disabled={locked} aria-label={row.name + " 수령인 " + (index + 1) + " 선택"}
            onClick={() => openPicker(row.id, row.recipient?.id)}>{row.recipient ? row.recipient.name : "수령인 선택"}</button>
          {row.recipient && <small>기관번호 {row.recipient.institutionNumber}</small>}
          <button type="button" disabled={locked || !row.item || draft.lines.length >= maxLedgerDispatchLines}
            onClick={() => w.addLedgerDispatchLine(draft.lines[index].itemId)}>수령인 추가</button>
        </>}
        <button type="button" disabled={locked} aria-label={row.name + " 배부 행 " + (index + 1) + " 제거"}
          onClick={() => update(value => { value.lines = value.lines.filter(line => line.id !== row.id); })}>제거</button>
      </div>}
      {row.issue && <p className="si-ledger-dispatch-issue">{row.issue}</p>}
    </li>)}</ol>}
    <div className="si-actions">
      {review ? <>
        <button type="button" disabled={locked} onClick={() => update(value => { value.step = "entry"; })}>배부 내용 수정</button>
        <button type="button" className="si-primary" disabled={locked || !ready} onClick={() => void w.confirmLedgerDispatch()}>배부 확정</button>
      </> : <>
        <button type="button" disabled={locked || draft.lines.length >= maxLedgerDispatchLines} onClick={() => w.openWorkspaceTab("stock")}>물품 대장에서 더 선택</button>
        <button type="button" className="si-primary" disabled={locked || !ready} onClick={() => update(value => { value.step = "review"; })}>배부 내용 확인</button>
      </>}
      <button type="button" disabled={locked} onClick={() => w.finishLedgerDispatch("scan")}>선택 취소하고 물품 QR로 돌아가기</button>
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
