import { useState } from "react";
import type { OpsItem } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";
import { categoryForSave, type StockItem } from "./inventory-stock-model";
import { unassignedPurposeLabel } from "./inventory-stock-groups";

export type StockItemChange = {
  itemId: string;
  item?: { data: OpsItem; category: string };
  purposeId?: string | null;
};
export type SaveStockItem = (change: StockItemChange, source: InventorySnapshot) => Promise<boolean>;
export type ItemEditor = {
  categories: [string, string][];
  locations: string[];
  disabled: boolean;
  save: SaveStockItem;
};

function itemValues(row: StockItem, source: InventorySnapshot) {
  return {
    data: { ...row.item.data }, category: categoryForSave(row.category),
    purposeId: row.purposeId, source, customLocation: false,
  };
}

export function StockItemForm({ row, snapshot, editor }: { row: StockItem; snapshot: InventorySnapshot; editor: ItemEditor }) {
  const [draft, setDraft] = useState<ReturnType<typeof itemValues> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const values = draft ?? itemValues(row, snapshot);
  const { data, source, category, purposeId, customLocation } = values;
  const stale = source.revision !== snapshot.revision;
  const itemChanged = category !== categoryForSave(row.category) ||
    (Object.keys(data) as (keyof OpsItem)[]).some(key => data[key] !== row.item.data[key]);
  const purposeChanged = purposeId !== row.purposeId;
  const busy = editor.disabled || saving;

  function change(patch: Partial<typeof values>) {
    setError("");
    setDraft({ ...values, ...patch });
  }
  function update(patch: Partial<OpsItem>) { change({ data: { ...data, ...patch } }); }
  function cancel() { setDraft(null); setError(""); }
  async function save() {
    if (busy || stale || (!itemChanged && !purposeChanged)) return;
    if (!data.name.trim() || !data.unit.trim()) return setError("물품명과 단위를 입력하세요.");
    if (category.length > 80) return setError("80자 이내의 관 · 항 · 목 경로를 선택하세요.");
    const original = source.itemMetadata.find(meta => meta.itemId === row.item.id)?.category ?? "";
    setSaving(true);
    try {
      const saved = await editor.save({
        itemId: row.item.id,
        ...(itemChanged ? { item: {
          data: { ...data, name: data.name.trim(), unit: data.unit.trim(), location: data.location.trim() },
          category: category === categoryForSave(row.category) ? original : category,
        } } : {}),
        ...(purposeChanged ? { purposeId } : {}),
      }, source);
      if (saved) cancel();
      else setError("저장 결과를 확인하고 다시 시도하세요.");
    } finally { setSaving(false); }
  }

  return <form className="si-stock-item-form" aria-label={row.displayName + " 개별 물품 정보"}
    onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={busy || stale}>
      <label className="si-field si-stock-name"><span>물품명</span>
        <input required maxLength={200} value={data.name} onChange={e => update({ name: e.target.value })} />
      </label>
      <label className="si-field si-stock-spec"><span>규격</span>
        <input maxLength={200} value={data.spec} placeholder="미기재" onChange={e => update({ spec: e.target.value })} />
      </label>
      <label className="si-field si-stock-path"><span>관 · 항 · 목</span>
        <select value={category} onChange={e => change({ category: e.target.value })}>
          {editor.categories.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </label>
      {source.purposeGroups && source.itemPurposes && <label className="si-field si-stock-purpose"><span>용도분류</span>
        <select value={purposeId ?? ""} onChange={e => change({ purposeId: e.target.value || null })}>
          <option value="">{unassignedPurposeLabel}</option>
          {source.purposeGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select>
      </label>}
      <label className="si-field"><span>보관 위치</span>
        <select value={customLocation ? "custom" : JSON.stringify(data.location.trim())} onChange={e => {
          if (e.target.value === "custom") change({ customLocation: true, data: { ...data, location: "" } });
          else change({ customLocation: false, data: { ...data, location: JSON.parse(e.target.value) } });
        }}>
          <option value={JSON.stringify("")}>기타 위치</option>
          {editor.locations.map(location => <option key={location} value={JSON.stringify(location)}>{location}</option>)}
          <option value="custom">직접 입력</option>
        </select>
      </label>
      {customLocation && <label className="si-field"><span>보관 위치 직접 입력</span>
        <input autoFocus required maxLength={120} value={data.location} onChange={e => update({ location: e.target.value })} />
      </label>}
      <label className="si-field"><span>종류</span>
        <select value={data.kind} onChange={e => update({ kind: e.target.value === "loan" ? "loan" : "consumable" })}>
          <option value="consumable">소모품</option><option value="loan">대여품</option>
        </select>
      </label>
      <label className="si-field"><span>단위</span>
        <input required maxLength={30} value={data.unit} onChange={e => update({ unit: e.target.value })} />
      </label>
      <label className="si-field"><span>최소 재고</span>
        <input type="number" required min={0} max={1000000} step={1} value={Number.isNaN(data.minimumQuantity) ? "" : data.minimumQuantity}
          onChange={e => update({ minimumQuantity: e.target.valueAsNumber })} />
      </label>
      <label className="si-field si-stock-notes"><span>메모</span>
        <textarea rows={1} maxLength={1000} value={data.notes} onChange={e => update({ notes: e.target.value })} />
      </label>
    </fieldset>
    <div className="si-stock-item-actions">
      {stale && !saving ? <span role="alert">공동 원장이 갱신되었습니다. 취소를 눌러 최신 정보를 확인하세요.</span>
        : error && <span role="alert">{error}</span>}
      <button type="button" onClick={cancel} disabled={busy || !draft}>취소</button>
      <button className="si-primary" type="submit" disabled={busy || stale || !(itemChanged || purposeChanged)}>
        {saving ? "저장 중" : "변경 저장"}
      </button>
    </div>
  </form>;
}
