import { InventoryDialog } from "./inventory-dialog";
import "./inventory-save-confirmation.css";

export type InventorySaveChange = { label: string; before: string; after: string };

export function InventorySaveConfirmation({ itemName, changes, context, onCancel, onConfirm, saving, disabled }: {
  itemName: string;
  changes: InventorySaveChange[];
  context?: string;
  onCancel: () => void;
  onConfirm: () => void;
  saving: boolean;
  disabled: boolean;
}) {
  return <InventoryDialog title="저장하시겠습니까?" onClose={onCancel} closeDisabled={saving}>
    <div className="si-save-review">
      <strong>{itemName}</strong>
      {context && <p>{context}</p>}
      <div className="si-save-review-head" aria-hidden="true">
        <span>항목</span><span>변경 전</span><span>변경 후</span>
      </div>
      <ul aria-label="변경 내용">
        {changes.map(({ label, before, after }) => <li key={label}>
          <strong>{label}</strong>
          <div><span>변경 전</span><bdi>{before || "미기재"}</bdi></div>
          <div><span>변경 후</span><bdi>{after || "미기재"}</bdi></div>
        </li>)}
      </ul>
      {disabled && !saving && <p role="alert">지금은 저장할 수 없습니다. 창을 닫고 최신 정보를 확인하세요.</p>}
      <div className="si-save-review-actions">
        <button type="button" disabled={saving} onClick={onCancel}>취소</button>
        <button type="button" className="si-primary" disabled={disabled || saving || !changes.length}
          onClick={onConfirm}>{saving ? "저장 중" : "저장"}</button>
      </div>
    </div>
  </InventoryDialog>;
}
