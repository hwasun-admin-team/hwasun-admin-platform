import { useEffect, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { draftJournalCorrection, inspectCorrection } from "./inventory-journal-correction";
import { InventorySaveConfirmation } from "./inventory-save-confirmation";
import type { StockItem } from "./inventory-stock-model";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";
import "./inventory-stock-price.css";

type PriceCommand = Extract<InventoryCommand, { type: "correctTransactionLine"; entity: "purchase" }>;
export type SaveStockPrice = (command: PriceCommand, source: InventorySnapshot) => Promise<boolean>;
export type StockPriceEditor = { snapshot: InventorySnapshot; disabled: boolean; save: SaveStockPrice };
type PriceInput = { field: "amount" | "unitPrice"; value: string };
type PriceTarget = { row: StockItem; snapshot: InventorySnapshot; field?: PriceInput["field"] };

// The opening field determines the receipt. Switching inputs only changes how the price is calculated.
function priceSource({ row, field }: PriceTarget) {
  return field === "unitPrice" ? row.latestPurchase : row.latestPricedPurchase ?? row.latestPurchase;
}

export function reviewStockPrice(target: PriceTarget, input: PriceInput, reason: string) {
  const { row, snapshot } = target;
  const source = priceSource(target);
  const transaction = snapshot.transactions.find(tx => tx.entity === "purchase" && tx.record.id === source?.id);
  const draft = source && transaction && draftJournalCorrection(transaction, source.lineIndex, true);
  const fields = { amount: "", unitPrice: "" };
  fields[input.field] = input.value;
  const reject = (problem: string) => ({ ...fields, problem, command: null });
  if (!source || !transaction || !draft || draft.itemId !== row.item.id || draft.revision !== source.revision ||
      Number(draft.quantity) !== source.quantity || draft.unitPrice !== String(source.unitPrice ?? "")) {
    return reject("입고 내역이 바뀌었습니다. 최신 전표를 다시 확인하세요.");
  }

  const value = input.value.trim();
  if (!value) return reject("");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) return reject("금액과 단가는 0원 이상의 정수로 입력하세요.");
  const stock = BigInt(row.stock);
  const entered = BigInt(value.replaceAll(",", ""));
  if (input.field === "amount") {
    if (stock <= 0n || entered % stock !== 0n) return reject("보유 수량으로 나누어떨어지는 금액이나 입고 단가를 입력하세요.");
    fields.unitPrice = String(entered / stock);
  } else {
    fields.amount = String(stock * entered);
  }
  draft.unitPrice = fields.unitPrice.replaceAll(",", "");
  draft.reason = reason;
  const { problem, command } = inspectCorrection(snapshot, transaction, draft, false);
  if (problem) return reject(problem);
  if (!reason.trim()) return reject("정정 사유를 입력하세요.");
  if (command?.type !== "correctTransactionLine" || command.entity !== "purchase") return reject("");
  return { ...fields, problem: "", command };
}

function won(price: number | null | undefined, quantity = 1) {
  return price == null ? "미기재" : (BigInt(price) * BigInt(quantity)).toLocaleString("ko-KR") + "원";
}

function PriceDialog({ target, editor, close }: { target: PriceTarget; editor: StockPriceEditor; close: () => void }) {
  const { row, snapshot } = target;
  const source = priceSource(target)!;
  const focusUnit = target.field === "unitPrice" || row.stock <= 0;
  const [input, setInput] = useState<PriceInput>({ field: "unitPrice", value: String(source.unitPrice ?? "") });
  const [reason, setReason] = useState("물품 대장 입고 단가 정정");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<PriceCommand | null>(null);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const initial = useRef<HTMLInputElement>(null);
  useEffect(() => { initial.current?.focus(); initial.current?.select(); }, []);
  const stale = editor.snapshot.revision !== snapshot.revision;
  const blocked = stale || editor.disabled || saving;
  const { amount, unitPrice, problem, command } = reviewStockPrice(target, input, reason);
  const unit = row.item.data.unit;
  const original = won(source.unitPrice, source.quantity);
  const previous = source.id !== row.latestPurchase?.id || source.lineIndex !== row.latestPurchase.lineIndex;
  async function submit() {
    if (blocked || submitting.current || !pending) return;
    submitting.current = true;
    setSaving(true);
    try {
      if (await editor.save(pending, snapshot)) return close();
    } catch { /* A rejected request also needs a fresh review before retrying. */ }
    setMessage("정정 결과를 확인하지 못했습니다. 창을 닫고 원장의 처리 결과를 확인하세요.");
    setPending(null);
    submitting.current = false;
    setSaving(false);
  }
  return <InventoryDialog title="물품 금액 수정" onClose={close} closeDisabled={saving}>
    <form className="si-stock-price" onSubmit={event => event.preventDefault()}>
      <p><strong>{row.displayName}</strong> · 보유 수량 {row.stock.toLocaleString("ko-KR")} {unit}</p>
      <p>단가 적용 전표 · {source.date} · {source.vendor || "거래처 미기재"} · {source.lineIndex + 1}행</p>
      <p>기존 입고 단가 {won(source.unitPrice)} · 수량은 그대로 유지됩니다.</p>
      {previous && <p>최근 입고 단가가 비어 있어 단가가 기록된 이전 입고 내역을 정정합니다.</p>}
      {target.field === "unitPrice" && <p>{source.unitPrice === null && row.latestPricedPurchase &&
        <>보유 수량에는 {row.latestPricedPurchase.date} 입고 단가 {row.latestPricedPurchase.unitPrice.toLocaleString("ko-KR")}원이 적용됩니다. </>}
        저장하면 최근 입고 단가로 물품 금액을 다시 계산합니다.</p>}
      <fieldset disabled={blocked}>
        <label className="si-field">물품 금액(원)
          <input inputMode="numeric" ref={focusUnit ? undefined : initial} value={amount} maxLength={38}
            readOnly={row.stock <= 0} placeholder="미기재" onChange={event => setInput({ field: "amount", value: event.target.value })} />
        </label>
        <label className="si-field">입고 단가(원)
          <input inputMode="numeric" ref={focusUnit ? initial : undefined} value={unitPrice} maxLength={38}
            placeholder="미기재" onChange={event => setInput({ field: "unitPrice", value: event.target.value })} />
        </label>
        {row.stock === 0 && <p>보유 수량가 0이므로 입고 단가만 수정할 수 있습니다.</p>}
        <p aria-live="polite">이 전표의 입고 금액({source.quantity.toLocaleString("ko-KR")} {unit}) · {original}
          {command?.unitPrice != null && <strong> → {won(command.unitPrice, source.quantity)}</strong>}</p>
        <label className="si-field">정정 사유
          <input required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
        <button type="button" className="si-primary" disabled={!command} aria-haspopup="dialog" onClick={event => {
          if (!command || blocked || pending) return;
          event.currentTarget.focus({ preventScroll: true });
          setMessage("");
          setPending(command);
        }}>{saving ? "저장 중…" : "단가 정정 저장"}</button>
      </fieldset>
      {stale && !saving ? <p role="alert">원장이 갱신되었습니다. 창을 닫고 최신 수량와 입고 전표를 확인하세요.</p>
        : (problem || message) && <p role="alert">{problem || message}</p>}
    </form>
    {pending && <InventorySaveConfirmation itemName={row.displayName} disabled={blocked} saving={saving}
      changes={[
        { label: "입고 단가", before: won(source.unitPrice), after: won(pending.unitPrice) },
        { label: "물품 금액", before: won(row.latestPricedPurchase?.unitPrice, row.stock), after: won(pending.unitPrice, row.stock) },
        { label: "전표 입고 금액", before: original, after: won(pending.unitPrice, source.quantity) },
      ].filter(change => change.before !== change.after)}
      context={stale && !saving ? "원장이 갱신되었습니다. 취소하고 최신 전표를 확인하세요."
        : `${source.date} · ${source.vendor || "거래처 미기재"} · ${source.lineIndex + 1}행 · 정정 사유 ${pending.reason}`}
      onCancel={() => { if (!submitting.current) setPending(null); }} onConfirm={() => void submit()} />}
  </InventoryDialog>;
}

export function StockPriceCell({ editor, row, amount, field }: {
  editor: StockPriceEditor; row: StockItem; amount: string; field?: PriceInput["field"];
}) {
  const [target, setTarget] = useState<PriceTarget | null>(null);
  const { snapshot } = editor;
  if (!row.latestPurchase || !snapshot.permissions.write || !snapshot.lineCorrections) return <>{amount}</>;
  const label = field === "unitPrice" ? "최근 입고 단가 정정" : field === "amount" ? "물품 금액 정정" : row.displayName + " 물품 금액 수정";
  return <>
    <button type="button" className={field ? "si-stock-price-open si-stock-price-inline" : "si-stock-price-open"}
      disabled={editor.disabled} aria-haspopup="dialog" aria-label={label} aria-description={amount}
      onClick={() => setTarget({ row, snapshot, field })}>{amount}</button>
    {target && target.snapshot.projectId === snapshot.projectId && target.snapshot.actorId === snapshot.actorId &&
      target.row.item.id === row.item.id && <PriceDialog target={target} editor={editor} close={() => setTarget(null)} />}
  </>;
}
