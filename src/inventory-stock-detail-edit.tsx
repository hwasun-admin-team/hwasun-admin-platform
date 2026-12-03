import { InventoryCategoryEditor } from "./inventory-category-editor";
import { categoryForSave, parseInventoryCategory, type InventoryCategoryPath, type StockItem } from "./inventory-stock-model";
import type { OpsItem } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";

export type ItemDraft = {
  id: string;
  revision: number;
  data: OpsItem;
  category: string;
  editedCategory?: InventoryCategoryPath;
};

export type StockEditField = keyof OpsItem | "category";
export type StockEdit = { draft: ItemDraft; field: StockEditField; changed: boolean };

export function beginStockEdit(row: StockItem, category: string, field: StockEditField): StockEdit {
  return { draft: { id: row.item.id, revision: row.item.revision, data: { ...row.item.data }, category }, field, changed: false };
}

export function StockDetailInput({ edit, label, metadata, disabled, onChange }: {
  edit: StockEdit;
  label: string;
  metadata: InventorySnapshot["itemMetadata"];
  disabled: boolean;
  onChange: (draft: ItemDraft) => void;
}) {
  const { draft, field } = edit;
  const { data } = draft;
  const update = (values: Partial<OpsItem>) => onChange({ ...draft, data: { ...data, ...values } });
  if (field === "category") return <fieldset className="si-stock-inline-category" disabled={disabled}>
    <InventoryCategoryEditor idPrefix={"si-stock-" + draft.id} focusFirst
      parts={draft.editedCategory ?? parseInventoryCategory(draft.category)} metadata={metadata}
      onChange={editedCategory => onChange({ ...draft, editedCategory })} />
  </fieldset>;
  if (field === "kind") return <select aria-label={label} autoFocus disabled={disabled}
    value={data.kind} onChange={event => update({ kind: event.target.value === "loan" ? "loan" : "consumable" })}>
    <option value="consumable">소모품</option><option value="loan">대여품</option>
  </select>;
  if (field === "active") return <select aria-label={label} autoFocus disabled={disabled}
    value={String(data.active)} onChange={event => update({ active: event.target.value === "true" })}>
    <option value="true">사용</option><option value="false">보관 이력만 유지</option>
  </select>;
  if (field === "minimumQuantity") return <input aria-label={label} type="number" autoFocus min={0} max={1000000} step={1}
    value={Number.isNaN(data.minimumQuantity) ? "" : data.minimumQuantity} disabled={disabled}
    onChange={event => update({ minimumQuantity: event.target.valueAsNumber })} />;
  if (field === "notes") return <textarea aria-label={label} autoFocus disabled={disabled} maxLength={1000} rows={2}
    value={data.notes} onChange={event => update({ notes: event.target.value })} />;
  return <input aria-label={label} autoFocus disabled={disabled} maxLength={200} value={data[field]}
    onChange={event => update({ [field]: event.target.value })} />;
}

export function hasStockEditChanges(draft: ItemDraft, row: StockItem) {
  const data = row.item.data;
  return (draft.editedCategory != null && (
    categoryForSave(draft.editedCategory) !== categoryForSave(row.category) ||
    Object.values(draft.editedCategory).some(name => /[>›]/u.test(name))
  )) || (Object.keys(data) as (keyof OpsItem)[]).some(field => data[field] !== draft.data[field]);
}
