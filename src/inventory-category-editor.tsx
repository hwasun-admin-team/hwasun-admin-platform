import { useMemo } from "react";
import { parseInventoryCategory, type InventoryCategoryPath } from "./inventory-stock-model";
import type { InventorySnapshot } from "./smart-inventory-types";

const levels = [
  { key: "gwan", label: "관" }, { key: "hang", label: "항" }, { key: "mok", label: "목" },
] as const;

export function InventoryCategoryEditor({ parts, metadata, onChange, idPrefix = "oi-item", focusFirst }: {
  parts: InventoryCategoryPath;
  metadata: InventorySnapshot["itemMetadata"];
  onChange: (parts: InventoryCategoryPath) => void;
  idPrefix?: string;
  focusFirst?: boolean;
}) {
  const categories = useMemo(() => metadata.map(item => parseInventoryCategory(item.category)), [metadata]);
  return <fieldset className="si-category-editor">
    <legend>물품 분류</legend>
    <div className="si-form-grid">{levels.map(({ key, label }) => {
      const matches = categories.filter(row =>
        (key === "gwan" || !parts.gwan || row.gwan === parts.gwan.trim()) &&
        (key !== "mok" || !parts.hang || row.hang === parts.hang.trim()));
      const options = [...new Set(matches.map(row => row[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
      const id = idPrefix + "-" + key;
      return <label key={key} className="si-field"><span>{label}</span>
        <input id={id} autoFocus={focusFirst && key === "gwan"} list={id + "-options"} maxLength={80}
          value={parts[key]} onChange={event => onChange({ ...parts, [key]: event.target.value })} />
        <datalist id={id + "-options"}>{options.map(name => <option key={name} value={name} />)}</datalist>
      </label>;
    })}</div>
  </fieldset>;
}
