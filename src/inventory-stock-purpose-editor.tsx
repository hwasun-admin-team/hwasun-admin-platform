import { useEffect, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { unassignedPurposeLabel } from "./inventory-stock-groups";
import type { StockOrganize } from "./inventory-stock-group-editor";
import type { StockItem } from "./inventory-stock-model";
import type { InventorySnapshot } from "./smart-inventory-types";

export type StockPurposeTarget =
  | { action: "create"; revision: number }
  | { action: "formalize"; revision: number; row: StockItem };

export function StockPurposeEditor({ target, snapshot, disabled, onSave, onClose }: {
  target: StockPurposeTarget; snapshot: InventorySnapshot; disabled: boolean; onSave: StockOrganize; onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { nameInput.current?.focus(); }, []);
  const stale = snapshot.revision !== target.revision;
  const title = target.action === "create" ? "용도분류 추가" : "정식 등록";

  async function save() {
    if (disabled || inFlight.current || stale) return;
    const trimmed = name.trim();
    if (target.action === "create" && /[\u0000-\u001f\u007f]/u.test(trimmed)) {
      setError("이름에서 제어 문자를 지워 주세요."); return;
    }
    if (target.action === "create" && (!trimmed || trimmed.replaceAll(" ", "") === unassignedPurposeLabel ||
      snapshot.purposeGroups?.some(group => group.name === trimmed))) {
      setError(trimmed ? "이미 사용 중인 용도분류 이름입니다." : "용도분류 이름을 입력하세요.");
      return;
    }
    const expectedInventoryRevision = target.revision;
    inFlight.current = true; setSaving(true); setError("");
    try {
      const saved = await onSave(target.action === "create"
        ? { type: "createPurposeGroup", id: crypto.randomUUID(), name: trimmed, expectedInventoryRevision }
        : { type: "formalizeQuickItem", id: target.row.item.id, expectedInventoryRevision });
      if (saved) onClose();
      else setError("저장 상태를 확인하세요. 원장을 갱신한 뒤 다시 시도할 수 있습니다.");
    } catch {
      setError("저장 결과를 확인하지 못했습니다. 공동 원장을 확인하세요.");
    } finally {
      inFlight.current = false; setSaving(false);
    }
  }

  return <InventoryDialog title={title} onClose={onClose} closeDisabled={saving}>
    <form className="si-stock-group-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={disabled || stale || saving}>
        {target.action === "create" ? <label className="si-field">용도분류 이름
          <input ref={nameInput} required maxLength={80} value={name} onChange={event => { setName(event.target.value); setError(""); }} />
        </label> : <>
          <strong>{target.row.displayName}</strong>
          <dl className="si-stock-formal-facts">
            <div><dt>고유번호</dt><dd>{target.row.productCode || "미확인"}</dd></div>
            <div><dt>보관 위치</dt><dd>{target.row.item.data.location || "기타 위치"}</dd></div>
            <div><dt>용도분류</dt><dd>{target.row.purposeName || unassignedPurposeLabel}</dd></div>
            <div><dt>현재 수량</dt><dd>{target.row.stock.toLocaleString("ko-KR")} {target.row.item.data.unit}</dd></div>
          </dl>
          <p>같은 물품번호와 입출고 이력을 유지하고 정식 등록으로 전환합니다.</p>
        </>}
        <button type="submit" className="si-primary">{target.action === "create" ? "용도분류 저장" : "정식 등록 확정"}</button>
      </fieldset>
      {stale && !saving && <p role="alert">공동 원장이 갱신되었습니다. 창을 닫고 최신 내용을 확인하세요.</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  </InventoryDialog>;
}
