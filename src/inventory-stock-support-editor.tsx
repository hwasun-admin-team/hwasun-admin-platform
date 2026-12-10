import { useId, useRef, useState } from "react";
import type { SaveStockSupport } from "./inventory-stock-item-form";
import type { InventorySnapshot, InventorySupportSource } from "./smart-inventory-types";

type SupportDraft = {
  supported: boolean;
  kind: "" | InventorySupportSource["kind"];
  name: string;
  source: InventorySnapshot;
};

export function StockSupportEditor({ itemId, support, snapshot, disabled, otherDraft, save }: {
  itemId: string;
  support?: InventorySupportSource;
  snapshot: InventorySnapshot;
  disabled: boolean;
  otherDraft: boolean;
  save: SaveStockSupport;
}) {
  const fieldId = useId();
  const submitting = useRef(false);
  const [draft, setDraft] = useState<SupportDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current: SupportDraft = {
    supported: !!support,
    kind: support?.kind ?? "",
    name: support?.kind === "other" ? support.name : "",
    source: snapshot,
  };
  const value = draft ?? current;
  const stale = value.source.revision !== snapshot.revision ||
    value.source.projectId !== snapshot.projectId || value.source.actorId !== snapshot.actorId;
  const name = value.name.trim();
  const next: InventorySupportSource | null = !value.supported ? null
    : value.kind === "educationOffice" || (value.kind === "other" && name === "교육청") ? { kind: "educationOffice" }
    : value.kind === "other" && name ? { kind: "other", name } : null;
  const changed = current.supported !== value.supported ||
    (value.supported && (support?.kind !== next?.kind ||
      (support?.kind === "other" && next?.kind === "other" && support.name !== next.name)));
  const locked = disabled || saving;
  const unavailable = locked || stale || otherDraft;

  function change(patch: Partial<SupportDraft>) {
    setDraft({ ...value, ...patch });
    setError("");
  }

  function reset() {
    setDraft(null);
    setError("");
  }

  async function submit() {
    if (submitting.current || unavailable || !changed) return;
    if (value.supported && !value.kind) return setError("지원처를 선택하세요.");
    if (value.supported && value.kind === "other" && (!name || name.length > 80 || /\p{Cc}/u.test(name))) {
      return setError("지원기관명을 80자 이내로 입력하세요.");
    }
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      if (await save(itemId, next, value.source)) reset();
      else setError("지원 정보 저장 결과를 확인하세요.");
    } catch {
      setError("지원 정보 저장 결과를 확인하지 못했습니다.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return <form className="si-field" aria-label="지원 정보" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <label className="si-check">
      <input type="checkbox" checked={value.supported} disabled={unavailable}
        onChange={event => change({ supported: event.target.checked })} />
      지원물품
    </label>
    {value.supported && <>
      <div className="si-field">
        <label htmlFor={fieldId + "-issuer"}>지원처</label>
        <select id={fieldId + "-issuer"} required value={value.kind} disabled={unavailable} onChange={event => {
          const kind = event.target.value;
          change({ kind: kind === "educationOffice" || kind === "other" ? kind : "" });
        }}>
          <option value="">지원처 선택</option>
          <option value="educationOffice">교육청</option>
          <option value="other">기타(직접 입력)</option>
        </select>
      </div>
      {value.kind === "other" && <div className="si-field">
        <label htmlFor={fieldId + "-name"}>지원기관명</label>
        <input id={fieldId + "-name"} required maxLength={80} value={value.name} disabled={unavailable}
          onChange={event => change({ name: event.target.value })} />
      </div>}
    </>}
    {draft && <div className="si-stock-item-actions">
      {stale && !saving ? <span role="alert">공동 원장이 갱신되었습니다. 취소 후 최신 지원 정보를 확인하세요.</span>
        : otherDraft ? <span role="status">먼저 물품 정보 변경을 저장하거나 취소하세요.</span>
        : error ? <span role="alert">{error}</span> : null}
      <button type="button" onClick={reset} disabled={locked}>취소</button>
      <button className="si-primary" type="submit" disabled={unavailable || !changed}>
        {saving ? "저장 중" : "지원 정보 저장"}
      </button>
    </div>}
  </form>;
}
