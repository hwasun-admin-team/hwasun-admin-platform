import { useRef, useState } from "react";
import { InventoryCategoryEditor } from "./inventory-category-editor";
import { categoryForSave, type InventoryCategoryPath } from "./inventory-stock-model";
import { categoryLevels, emptyCategory, levelLabels, type CategoryLevel } from "./inventory-stock-groups";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";

export type StockOrganizeCommand = Extract<InventoryCommand, { type: "createGroup" | "renameGroup" | "moveItems" }>;
export type StockOrganize = (command: StockOrganizeCommand) => Promise<boolean>;
export type StockGroupEditorTarget =
  | { action: "create"; kind: "category" | "location"; revision: number }
  | { action: "rename"; kind: "category"; level: CategoryLevel; path: InventoryCategoryPath; revision: number; count: number }
  | { action: "rename"; kind: "location"; value: string; revision: number; count: number };

export function StockGroupEditor({ target, snapshot, disabled, onClose, onSave }: {
  target: StockGroupEditorTarget; snapshot: InventorySnapshot; disabled: boolean;
  onClose: () => void; onSave: StockOrganize;
}) {
  const category = target.kind === "category";
  const rename = target.action === "rename";
  const oldName = rename ? (target.kind === "category" ? target.path[target.level] : target.value) : "";
  const title = rename ? (target.kind === "category" ? levelLabels[target.level] : "보관 위치") + " 이름 수정" : (category ? "분류" : "위치") + " 추가";
  const [name, setName] = useState(oldName);
  const [parts, setParts] = useState(emptyCategory);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const stale = target.revision !== snapshot.revision;
  async function submit() {
    if (disabled || submitting.current || stale) return;
    const trimmed = name.trim();
    let value: string;
    let command: StockOrganizeCommand;
    const header = { id: crypto.randomUUID(), expectedInventoryRevision: target.revision };
    if (rename) {
      if (!trimmed || trimmed === oldName) { setError("변경할 이름을 입력하세요."); return; }
      if (target.kind === "category" && /[>›]/u.test(trimmed)) { setError("분류 이름 안에는 구분 기호를 넣을 수 없습니다."); return; }
      value = target.kind === "category" ? categoryForSave(target.path) : target.value;
      const newValue = target.kind === "category" ? categoryForSave({ ...target.path, [target.level]: trimmed }) : trimmed;
      if (newValue.length > (category ? 80 : 120)) { setError("저장할 이름이 너무 깁니다."); return; }
      command = { ...header, type: "renameGroup", kind: target.kind, level: target.kind === "category" ? target.level : null, value, newValue };
    } else {
      if (category && categoryLevels.some(level => /[>›]/u.test(parts[level]))) { setError("관·항·목은 각각의 칸에 입력하세요."); return; }
      value = category ? categoryForSave(parts) : trimmed;
      if (!value || value.length > (category ? 80 : 120)) { setError(category ? "관·항·목 중 한 칸 이상 입력하고 전체 분류를 80자 이내로 작성하세요." : "위치 이름을 입력하세요."); return; }
      command = { ...header, type: "createGroup", kind: target.kind, value };
    }
    setError(""); submitting.current = true; setSaving(true);
    try {
      if (await onSave(command)) onClose();
    } catch {
      setError("저장 상태를 확인할 수 없습니다. 공동 원장을 확인하세요.");
    } finally {
      submitting.current = false; setSaving(false);
    }
  }
  return <form className="si-stock-group-editor" aria-label={title} onSubmit={event => { event.preventDefault(); void submit(); }}
    onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing && !submitting.current) onClose(); }}>
    <h3>{title}</h3>
    {rename && <p>{target.kind === "category" ? categoryLevels.slice(0, categoryLevels.indexOf(target.level) + 1)
      .map(level => target.path[level] || levelLabels[level] + " 미지정").join(" › ") : target.value || "기타 위치"} · 전체 물품 {target.count}종에 적용</p>}
    <fieldset disabled={disabled || saving || stale}>
      {category && !rename
        ? <InventoryCategoryEditor parts={parts} metadata={snapshot.itemMetadata.concat((snapshot.groups ?? []).filter(group => group.kind === "category").map(group => ({ itemId: group.id, category: group.value })))} onChange={setParts} />
        : <label className="si-field">{rename ? "새 이름" : "위치 이름"}<input autoFocus required maxLength={category ? 80 : 120}
          value={name} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} /></label>}
      <button className="si-primary" type="submit">{rename ? "이름 저장" : category ? "분류 저장" : "위치 저장"}</button>
    </fieldset>
    {stale && !saving && <p role="alert">공동 원장이 갱신되었습니다. 닫은 뒤 대상과 이름을 다시 확인하세요.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={saving} onClick={onClose}>닫기</button>
  </form>;
}
