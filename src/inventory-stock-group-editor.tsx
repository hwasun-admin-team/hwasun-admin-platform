import { useRef, useState } from "react";
import { categoryForSave, parseInventoryCategory, type InventoryCategoryPath } from "./inventory-stock-model";
import { belongsToCategory, categoryLevels, levelLabels, type CategoryLevel } from "./inventory-stock-groups";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";

export type StockOrganizeCommand = Extract<InventoryCommand, { type: "createGroup" | "renameGroup" | "moveItems" }>;
export type StockOrganize = (command: StockOrganizeCommand) => Promise<boolean>;
export type StockGroupEditorTarget = (
  | { kind: "category"; level: CategoryLevel; path: InventoryCategoryPath }
  | { kind: "location"; value: string }
) & ({ action: "create" } | { action: "rename"; count: number }) & { revision: number };

export function StockGroupEditor({ target, snapshot, disabled, onClose, onSave }: {
  target: StockGroupEditorTarget; snapshot: InventorySnapshot; disabled: boolean;
  onClose: () => void; onSave: StockOrganize;
}) {
  const rename = target.action === "rename";
  const label = target.kind === "category" ? levelLabels[target.level] : "위치";
  const oldName = target.kind === "category" ? target.path[target.level] : target.value;
  const title = label + (rename ? " 이름 수정" : " 추가");
  const ancestors = target.kind === "category" ? categoryLevels.slice(0, categoryLevels.indexOf(target.level))
    .map(level => target.path[level] || levelLabels[level] + " 미지정") : [];
  const [name, setName] = useState(rename ? oldName : "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const stale = target.revision !== snapshot.revision;
  async function submit() {
    if (disabled || submitting.current || stale) return;
    const trimmed = name.trim();
    if (!trimmed || (rename && trimmed === oldName)) { setError("새 이름을 입력하세요."); return; }
    if (target.kind === "category" && /[>›]/u.test(trimmed)) { setError("이름 안에는 분류 구분 기호를 넣을 수 없습니다."); return; }
    const path = target.kind === "category" ? { ...target.path, [target.level]: trimmed } : null;
    const newValue = path ? categoryForSave(path) : trimmed;
    if (newValue.length > (target.kind === "category" ? 80 : 120)) { setError("저장할 이름이 너무 깁니다."); return; }
    const known = (snapshot.groups ?? []).filter(group => group.kind === target.kind).map(group => group.value);
    const duplicate = target.kind === "category" && path
      ? known.concat(snapshot.itemMetadata.map(item => item.category)).some(value => belongsToCategory(parseInventoryCategory(value), path, target.level))
      : known.concat(snapshot.operations.items.map(item => item.data.location.trim())).includes(trimmed);
    if (duplicate) { setError("같은 위치에 이미 이 이름이 있습니다."); return; }
    const header = { id: crypto.randomUUID(), expectedInventoryRevision: target.revision, kind: target.kind };
    const command: StockOrganizeCommand = rename
      ? { ...header, type: "renameGroup", level: target.kind === "category" ? target.level : null,
        value: target.kind === "category" ? categoryForSave(target.path) : target.value, newValue }
      : { ...header, type: "createGroup", value: newValue };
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
    {ancestors.length > 0 && <p>상위 분류 · {ancestors.join(" › ")}</p>}
    {target.action === "rename" && <p>{oldName || label + " 미지정"} · 전체 물품 {target.count}종에 적용</p>}
    <fieldset disabled={disabled || saving || stale}>
      <label className="si-field">{rename ? "새 이름" : label + " 이름"}<input autoFocus required maxLength={target.kind === "category" ? 80 : 120}
        value={name} onFocus={event => event.target.select()} onChange={event => { setName(event.target.value); setError(""); }} /></label>
      <button className="si-primary" type="submit">{rename ? "이름 저장" : target.kind === "category" ? "분류 저장" : "위치 저장"}</button>
    </fieldset>
    {stale && !saving && <p role="alert">공동 원장이 갱신되었습니다. 닫은 뒤 대상과 이름을 다시 확인하세요.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={saving} onClick={onClose}>닫기</button>
  </form>;
}
