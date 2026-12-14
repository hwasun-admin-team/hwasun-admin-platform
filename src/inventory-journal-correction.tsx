import { InventoryDialog } from "./inventory-dialog";
import { inventoryOrderRows, linkedOrderForPurchase } from "./inventory-orders";
import { itemLoanBalance, stockQuantity } from "./operations-model";
import type { InventoryCommand, InventorySnapshot, InventoryTransaction } from "./smart-inventory-types";

export type JournalCorrection = {
  entity: InventoryTransaction["entity"]; id: string; revision: number; lineIndex: number | null;
  itemId: string; quantity: string; unitPrice: string; learnerId: string; reason: string; extended: boolean;
};

function originalLine(tx: InventoryTransaction, index: number | null) {
  if (tx.entity === "movement") {
    if (index !== null) return null;
    return { ...tx.record.data, unitPrice: null };
  }
  if (index === null) return null;
  const line = tx.record.data.lines[index];
  return line && { ...line, unitPrice: tx.priceKnown[index] ? line.unitPrice : null, learnerId: null };
}

export function canCorrectJournalLine(tx: InventoryTransaction, readRecipients: boolean) {
  return !tx.voided && (tx.entity === "purchase" || (tx.record.data.kind === "adjust" && !tx.record.data.learnerId) || readRecipients);
}

export function draftJournalCorrection(tx: InventoryTransaction, index: number | null, extended: boolean): JournalCorrection | null {
  const line = originalLine(tx, index);
  return line && { entity: tx.entity, id: tx.record.id, revision: tx.record.revision, lineIndex: index, extended,
    itemId: line.itemId, quantity: String(line.quantity), unitPrice: line.unitPrice === null ? "" : String(line.unitPrice),
    learnerId: line.learnerId ?? "", reason: "" };
}

export function inspectCorrection(s: InventorySnapshot, tx: InventoryTransaction, draft: JournalCorrection, readRecipients: boolean) {
  const previous = originalLine(tx, draft.lineIndex);
  const item = s.operations.items.find(row => row.id === draft.itemId);
  const oldItem = s.operations.items.find(row => row.id === previous?.itemId);
  const quantity = Number(draft.quantity);
  const price = draft.unitPrice.trim() ? Number(draft.unitPrice) : null;
  const sign = tx.entity === "movement" && tx.record.data.kind === "issue" ? -1 : 1;
  const impacts = new Map<string, number>();
  if (previous && Number.isSafeInteger(quantity) && draft.quantity.trim()) {
    impacts.set(previous.itemId, -sign * previous.quantity);
    impacts.set(draft.itemId, (impacts.get(draft.itemId) ?? 0) + sign * quantity);
  }
  const stock = [...impacts].map(([id, change]) => {
    const data = s.operations.items.find(row => row.id === id)?.data;
    const before = stockQuantity(s.operations, id);
    return { id, name: data?.name ?? "물품 확인 필요", unit: data?.unit ?? "", before, after: before + change };
  });
  const linkedOrder = tx.entity === "purchase" && linkedOrderForPurchase(tx.record);
  const amount = tx.entity === "purchase" ? tx.record.data.lines.reduce((total, line, index) => total +
    (index === draft.lineIndex ? quantity * (price ?? 0) : line.quantity * line.unitPrice), 0) : 0;
  let problem = "";
  if (!s.permissions.write || !canCorrectJournalLine(tx, readRecipients) || (draft.extended && !s.lineCorrections))
    problem = "현재 이 전표를 정정할 권한이 없습니다.";
  else if (!previous || tx.record.id !== draft.id || tx.entity !== draft.entity || tx.record.revision !== draft.revision)
    problem = "전표가 변경됐습니다. 최신 내역을 다시 열어 주세요.";
  else if (!item || (!item.data.active && previous.itemId !== draft.itemId)) problem = "사용 중인 물품을 선택하세요.";
  else if (previous.itemId !== draft.itemId && linkedOrder) problem = "발주에 연결된 입고는 발주 품목을 유지해야 합니다.";
  else if (!Number.isSafeInteger(quantity) || !quantity || Math.abs(quantity) > 1_000_000 || (quantity < 0 && (tx.entity !== "movement" || tx.record.data.kind !== "adjust")))
    problem = "수량을 허용 범위의 정수로 입력하세요.";
  else if (price !== null && (!Number.isSafeInteger(price) || price < 0 || price > 10_000_000_000)) problem = "단가는 0~100억 원 사이의 정수로 입력하세요.";
  else if (!Number.isSafeInteger(amount)) problem = "정정 금액이 원장에서 처리할 수 있는 범위를 초과합니다.";
  else if (linkedOrder && quantity > previous.quantity && inventoryOrderRows(s).some(row => row.order.id === linkedOrder.order.id && row.received - previous.quantity + quantity > row.order.quantity))
    problem = "연결된 발주의 주문 수량보다 입고 수량이 많아집니다.";
  else if (stock.some(line => line.after < 0)) problem = "정정 후 보유 수량이 음수가 되는 물품이 있습니다.";
  else if (tx.entity === "movement" && tx.record.data.kind !== "adjust" && draft.extended) {
    const kind = tx.record.data.kind;
    const oldLearner = previous.learnerId;
    const newLearner = draft.learnerId || null;
    const sameLoan = oldLearner === newLearner && previous.itemId === draft.itemId;
    if (kind === "return" && item.data.kind !== "loan") problem = "반납 전표에는 대여품을 선택하세요.";
    else if (!newLearner) problem = "배부·대여·반납 전표의 수령인을 선택하세요.";
    else if (newLearner !== oldLearner && newLearner && !s.recipients.some(row => row.id === newLearner))
      problem = "현재 조회할 수 있는 수령인을 선택하세요.";
    else if (oldLearner && oldItem?.data.kind === "loan" && kind === "issue" &&
      itemLoanBalance(s.operations, previous.itemId, oldLearner) - previous.quantity + (sameLoan ? quantity : 0) < 0)
      problem = "기존 수령인의 반납 수량보다 대여 수량이 적어집니다.";
    else if (newLearner && kind === "return" && itemLoanBalance(s.operations, item.id, newLearner) + (sameLoan ? previous.quantity : 0) - quantity < 0)
      problem = "새 수령인의 미반납 수량을 초과합니다.";
  }
  const changed = previous && (draft.itemId !== previous.itemId || quantity !== previous.quantity ||
    (tx.entity === "purchase" && price !== previous.unitPrice) || (tx.entity === "movement" && (draft.learnerId || null) !== previous.learnerId));
  const common = { id: draft.id, expectedRevision: draft.revision, quantity, reason: draft.reason.trim() };
  let command: InventoryCommand | null = null;
  if (!problem && changed && common.reason && common.reason.length <= 1000) {
    if (!draft.extended) command = { type: "correctQuantity", ...common, entity: tx.entity, lineIndex: draft.lineIndex };
    else if (tx.entity === "purchase" && draft.lineIndex !== null)
      command = { type: "correctTransactionLine", ...common, entity: "purchase", lineIndex: draft.lineIndex, itemId: draft.itemId, unitPrice: price };
    else if (tx.entity === "movement")
      command = { type: "correctTransactionLine", ...common, entity: "movement", lineIndex: null, itemId: draft.itemId, learnerId: draft.learnerId || null };
  }
  return { previous, stock, command, problem, oldItem };
}

export function JournalCorrectionDialog({ snapshot, transaction, draft, readRecipients, locked, message, onChange, onSubmit, onClose }: {
  snapshot: InventorySnapshot; transaction?: InventoryTransaction; draft: JournalCorrection; readRecipients: boolean;
  locked: boolean; message: string; onChange: (patch: Partial<JournalCorrection>) => void; onSubmit: () => void; onClose: () => void;
}) {
  const view = transaction && inspectCorrection(snapshot, transaction, draft, readRecipients);
  const previous = view?.previous;
  const stale = !transaction || !view || !previous || transaction.voided || transaction.record.revision !== draft.revision;
  const permitted = transaction && (!draft.extended || snapshot.lineCorrections) && canCorrectJournalLine(transaction, readRecipients);
  const codes = new Map(snapshot.itemNumbers?.map(item => [item.itemId, item.productCode]));
  const purchase = transaction?.entity === "purchase";
  const signed = transaction?.entity === "movement" && transaction.record.data.kind === "adjust";
  const orderLocked = purchase && !!linkedOrderForPurchase(transaction.record);
  const recipients = readRecipients ? snapshot.recipients : [];
  const number = (n: number) => n.toLocaleString("ko-KR");
  return <InventoryDialog title={draft.extended ? "전표 내용 정정" : "전표 수량 정정"} wide closeDisabled={locked} onClose={onClose}>
    {stale || !previous ? <p role="alert">전표가 변경됐습니다. 최신 내역을 다시 열어 주세요.</p> : !permitted ? <p role="alert">현재 이 전표를 정정할 권한이 없습니다.</p> : <>
      <p>{transaction.record.data.date} · {purchase ? "입고 " + ((draft.lineIndex ?? 0) + 1) + "행" : ({ issue: "배부·대여", return: "반납", adjust: "수량 정정" })[transaction.record.data.kind]} · 버전 {draft.revision}</p>
      <form onSubmit={e => { e.preventDefault(); if (!locked && view.command) onSubmit(); }}>
        <fieldset className="si-journal-editor" disabled={locked}>
          <div className="si-form-grid">
            {draft.extended ? <label className="si-field"><span>정정할 물품</span><select aria-label="정정할 물품" value={draft.itemId} disabled={orderLocked}
              onChange={e => onChange({ itemId: e.target.value })}>{snapshot.operations.items.filter(row => row.data.active || row.id === previous.itemId).map(row =>
                <option key={row.id} value={row.id}>{[row.data.name, row.data.spec, row.data.location, codes.get(row.id)].filter(Boolean).join(" · ")}</option>)}</select>
              <small>기존 물품 · {view.oldItem?.data.name ?? "물품 확인 필요"}{orderLocked && " · 발주 연결"}</small></label> : <p>{view.oldItem?.data.name}</p>}
            <label className="si-field"><span>수정 수량</span><input required type="number" step="1" min={signed ? -1000000 : 1} max="1000000"
              value={draft.quantity} aria-label="수정 수량" onChange={e => onChange({ quantity: e.target.value })}/><small>기존 수량 · {number(previous.quantity)} {view.oldItem?.data.unit}</small></label>
            {draft.extended && purchase && <label className="si-field"><span>수정 단가(원)</span><input type="number" min="0" max="10000000000" step="1" placeholder="미기재"
              aria-label="수정 단가(원)" value={draft.unitPrice} onChange={e => onChange({ unitPrice: e.target.value })}/><small>기존 단가 · {previous.unitPrice === null ? "미기재" : number(previous.unitPrice) + "원"}</small></label>}
            {draft.extended && !purchase && !signed && readRecipients && <label className="si-field"><span>정정할 수령인</span>
              <select aria-label="정정할 수령인" value={draft.learnerId} onChange={e => onChange({ learnerId: e.target.value })}>
                <option value="">수령인 선택</option>{previous.learnerId && !recipients.some(row => row.id === previous.learnerId) && <option value={previous.learnerId}>기존 수령인</option>}
                {recipients.map(row => <option key={row.id} value={row.id}>{[row.name, row.institutionNumber].filter(Boolean).join(" · ")}</option>)}</select>
              <small>기존 수령인 · {previous.learnerId ? recipients.find(row => row.id === previous.learnerId)?.name ?? "기존 수령인" : "미지정"}</small></label>}
          </div>
          <section className="si-correction-impact" aria-label="정정 후 보유 수량"><h3>보유 수량 → 정정 후</h3>
            {view.stock.map(row => <p key={row.id}><strong>{row.name}</strong><span>{number(row.before)} → {number(row.after)} {row.unit}</span></p>)}
          </section>
          <label className="si-field"><span>정정 사유</span><input required maxLength={1000} value={draft.reason} onChange={e => onChange({ reason: e.target.value })}/></label>
          {view.problem && <p role="alert" className="si-error">{view.problem}</p>}
          {message && <p role="alert">{message}</p>}
          <div className="si-actions"><button type="button" onClick={onClose}>닫기</button><button className="si-primary" type="submit" disabled={!view.command}>
            {draft.extended ? "정정 저장" : "수량 수정·보유 수량 재계산"}</button></div>
        </fieldset>
      </form>
    </>}
  </InventoryDialog>;
}
