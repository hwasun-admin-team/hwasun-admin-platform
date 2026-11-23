import { useMemo, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";

export type SaveStockExpiry = (command: Extract<InventoryCommand, { type: "saveStockExpiry" }>) => Promise<boolean>;
type ExpirySource = { purchaseId: string | null; lineIndex: number | null; receivedOn: string; label: string; expiresOn: string };

function sourceKey(purchaseId: string | null, lineIndex: number | null) {
  return purchaseId === null ? "item" : purchaseId + "/" + lineIndex;
}

function expirySources(snapshot: InventorySnapshot, itemId: string, unit: string) {
  const dates = new Map((snapshot.stockExpiries ?? []).filter(row => row.itemId === itemId)
    .map(row => [sourceKey(row.purchaseId, row.lineIndex), row.expiresOn]));
  const sources: ExpirySource[] = [];
  for (const tx of snapshot.transactions) {
    if (tx.entity !== "purchase" || tx.voided) continue;
    const { data, id } = tx.record;
    data.lines.forEach((line, index) => {
      if (line.itemId !== itemId) return;
      const label = [data.date + " 입고", data.vendor, line.quantity.toLocaleString("ko-KR") + " " + unit,
        data.reference, "전표 " + id.slice(-8) + " · " + (index + 1) + "행"].filter(Boolean).join(" · ");
      sources.push({ purchaseId: id, lineIndex: index, receivedOn: data.date, label, expiresOn: dates.get(sourceKey(id, index)) ?? "" });
    });
  }
  sources.sort((a, b) => b.receivedOn.localeCompare(a.receivedOn));
  sources.push({ purchaseId: null, lineIndex: null, receivedOn: "", label: "기존 재고 · 입고 전표 미지정", expiresOn: dates.get("item") ?? "" });
  return sources;
}

function ExpiryDialog({ name, itemId, sources, revision, stale, disabled, onClose, onSave }: {
  name: string; itemId: string; sources: ExpirySource[]; revision: number; stale: boolean;
  disabled: boolean; onClose: () => void; onSave: SaveStockExpiry;
}) {
  const [source, setSource] = useState(() => sources.find(row => row.expiresOn) ?? sources[0]);
  const [date, setDate] = useState(source.expiresOn);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const key = sourceKey(source.purchaseId, source.lineIndex);
  async function save() {
    if (stale || disabled || submitting.current || date === source.expiresOn) return;
    submitting.current = true;
    setSaving(true);
    try {
      const saved = await onSave({ type: "saveStockExpiry", id: itemId, purchaseId: source.purchaseId,
        lineIndex: source.lineIndex, expiresOn: date || null, expectedInventoryRevision: revision });
      if (saved) onClose();
      else setMessage("소비기한 저장을 확인하지 못했습니다. 창을 닫고 공동 원장의 처리 결과를 확인하세요.");
    } catch {
      setMessage("소비기한 저장을 확인하지 못했습니다. 창을 닫고 공동 원장의 처리 결과를 확인하세요.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  return <InventoryDialog title="소비기한 관리" closeDisabled={saving} onClose={onClose}>
    <form className="si-stock-group-editor si-stock-expiry-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <p><strong>{name}</strong></p>
      <fieldset disabled={disabled || saving || stale}>
        {sources.length > 1 ? <label className="si-field">입고 내역<select value={key} onChange={event => {
          const next = sources.find(row => sourceKey(row.purchaseId, row.lineIndex) === event.target.value);
          if (next) { setSource(next); setDate(next.expiresOn); setMessage(""); }
        }}>
          {sources.map(row => {
            const value = sourceKey(row.purchaseId, row.lineIndex);
            return <option key={value} value={value}>{row.label}{row.expiresOn && " · 소비기한 " + row.expiresOn}</option>;
          })}
        </select></label> : <p>{source.label}</p>}
        <label className="si-field">소비기한<input type="date" min="1900-01-01" max="2200-12-31" value={date}
          onChange={event => { setDate(event.target.value); setMessage(""); }} /></label>
        <div className="si-actions">
          {date && <button type="button" onClick={() => { setDate(""); setMessage(""); }}>날짜 지우기</button>}
          <button type="submit" className="si-primary" disabled={date === source.expiresOn}>소비기한 저장</button>
        </div>
      </fieldset>
      {stale && !saving && <p role="alert">공동 원장이 갱신되었습니다. 창을 닫고 입고 내역을 다시 확인하세요.</p>}
      {message && <p role="alert">{message}</p>}
    </form>
  </InventoryDialog>;
}

export function StockExpiry({ snapshot, itemId, name, unit, editing, disabled, onSave }: {
  snapshot: InventorySnapshot; itemId: string; name: string; unit: string; editing: boolean; disabled: boolean; onSave: SaveStockExpiry;
}) {
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const sources = useMemo(() => expirySources(snapshot, itemId, unit), [snapshot, itemId, unit]);
  const tracked = sources.filter(row => row.expiresOn).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  return <>
    {!!tracked.length && <div className="si-stock-expiries"><strong>소비기한</strong><ul>
      {tracked.map(row => <li key={sourceKey(row.purchaseId, row.lineIndex)}><time dateTime={row.expiresOn}>{row.expiresOn}</time> · {row.label}</li>)}
    </ul></div>}
    {editing && <button type="button" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpenedAt(snapshot.revision)}>소비기한 관리</button>}
    {editing && openedAt !== null && <ExpiryDialog name={name} itemId={itemId} sources={sources} revision={openedAt}
      stale={openedAt !== snapshot.revision} disabled={disabled} onClose={() => setOpenedAt(null)} onSave={onSave} />}
  </>;
}
