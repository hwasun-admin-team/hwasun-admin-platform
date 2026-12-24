import { useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { categoryForSave, parseInventoryCategory, type InventoryCategoryPath } from "./inventory-stock-model";
import { belongsToCategory, categoryLevels, categoryPrefix, levelLabels, type CategoryLevel } from "./inventory-stock-groups";
import type { InventoryCommand, InventorySnapshot } from "./smart-inventory-types";

export type StockOrganizeCommand = Extract<InventoryCommand, { type: "createGroup" | "renameGroup" | "moveItems" | "moveCategoryGroup" | "saveStockExpiry" | "createPurposeGroup" | "assignItemPurpose" | "formalizeQuickItem" | "trashItems" | "restoreItems" }>;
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
      else setError("저장하지 못했습니다. 공동 원장을 다시 확인하세요.");
    } catch {
      setError("저장 상태를 확인할 수 없습니다. 공동 원장을 확인하세요.");
    } finally {
      submitting.current = false; setSaving(false);
    }
  }
  return <InventoryDialog title={title} onClose={onClose} closeDisabled={saving}><form className="si-stock-group-editor" aria-label={title} onSubmit={event => { event.preventDefault(); void submit(); }}
    onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing && !submitting.current) onClose(); }}>
    {ancestors.length > 0 && <p>상위 분류 · {ancestors.join(" › ")}</p>}
    {target.action === "rename" && <p>{oldName || label + " 미지정"} · 전체 물품 {target.count}종에 적용</p>}
    <fieldset disabled={disabled || saving || stale}>
      <label className="si-field">{rename ? "새 이름" : label + " 이름"}<input autoFocus required maxLength={target.kind === "category" ? 80 : 120}
        value={name} onFocus={event => event.target.select()} onChange={event => { setName(event.target.value); setError(""); }} /></label>
      <button className="si-primary" type="submit">{rename ? "이름 저장" : target.kind === "category" ? "분류 저장" : "위치 저장"}</button>
    </fieldset>
    {stale && !saving && <p role="alert">공동 원장이 갱신되었습니다. 닫은 뒤 대상과 이름을 다시 확인하세요.</p>}
    {error && <p role="alert">{error}</p>}
  </form></InventoryDialog>;
}

export type ParentMoveTarget = { path: InventoryCategoryPath; level: "hang" | "mok"; revision: number; count: number };

export function StockParentEditor({ target, snapshot, disabled, onClose, onSave }: {
  target: ParentMoveTarget; snapshot: InventorySnapshot; disabled: boolean; onClose: () => void; onSave: StockOrganize;
}) {
  const parentLevel = target.level === "hang" ? "gwan" : "hang";
  const source = categoryForSave(target.path);
  const currentParent = categoryForSave(categoryPrefix(target.path, parentLevel));
  const paths = [...snapshot.itemMetadata.map(item => item.category), ...(snapshot.groups ?? [])
    .filter(group => group.kind === "category").map(group => group.value)].map(parseInventoryCategory);
  const options = new Map<string, string>();
  const occupied = new Set(paths.map(path => categoryForSave(categoryPrefix(path, target.level))));
  for (const path of paths) {
    const parent = categoryPrefix(path, parentLevel);
    const newPath = { ...parent, [target.level]: target.path[target.level] };
    const value = categoryForSave(newPath);
    if (parent.gwan && (parentLevel === "gwan" || parent.hang) && categoryForSave(parent) !== currentParent && !occupied.has(value)) {
      options.set(value, [parent.gwan, parent.hang].filter(Boolean).join(" › "));
    }
  }
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const saving = useRef(false);
  const stale = target.revision !== snapshot.revision;
  async function save() {
    if (disabled || stale || saving.current || !options.has(value)) return;
    saving.current = true;
    setBusy(true);
    try {
      if (await onSave({ type: "moveCategoryGroup", id: crypto.randomUUID(), level: target.level, value: source,
        newValue: value, expectedInventoryRevision: target.revision })) onClose();
      else setMessage("분류를 옮기지 못했습니다. 공동 원장을 다시 확인하세요.");
    } catch {
      setMessage("이동 결과를 확인할 수 없습니다. 공동 원장을 다시 확인하세요.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <InventoryDialog title="상위 분류 변경" onClose={onClose} closeDisabled={busy}>
    <form className="si-stock-group-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
      <p>{source} · 하위 분류와 물품 {target.count}종이 함께 이동합니다.</p>
      <label className="si-field">옮길 상위 {levelLabels[parentLevel]}<select value={value} disabled={disabled || busy || stale}
        onChange={event => { setValue(event.target.value); setMessage(""); }}>
        <option value="">상위 분류 선택</option>
        {[...options].sort((a, b) => a[1].localeCompare(b[1], "ko", { numeric: true })).map(([key, label]) =>
          <option key={key} value={key}>{label}</option>)}
      </select></label>
      {!options.size && <p>옮길 수 있는 상위 {levelLabels[parentLevel]}이 없습니다. 상위 분류를 추가하거나 목적지의 같은 이름을 확인하세요.</p>}
      {value && <p>변경 후 · {value}</p>}
      {stale && !busy && <p role="alert">공동 원장이 갱신되었습니다. 닫은 뒤 옮길 분류를 다시 확인하세요.</p>}
      {message && <p role="alert">{message}</p>}
      <button type="submit" className="si-primary" disabled={!options.has(value) || busy || stale || disabled}>분류 이동 저장</button>
    </form>
  </InventoryDialog>;
}
