import { useRef, useState } from "react";
import { StatusToast, useResultNotice } from "./status-toast-view";
import { InventoryAuditScanner } from "./inventory-audit-scanner";
import { parseInventoryScan } from "./inventory-field-model";
import { stockPurposeProblem } from "./inventory-stock-choice";
import type { SaveStockItem, StockItemChange } from "./inventory-stock-item-form";
import type { StockItem } from "./inventory-stock-model";
import { locationChoices, purposeChoices } from "./inventory-stock-presets";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-placement.css";

type Values = { purpose: string; location: string };
type Props = {
  snapshot: InventorySnapshot; rows: StockItem[]; locations: string[]; busy: boolean;
  save: SaveStockItem; onEditing: (editing: boolean) => void;
};
const blank = { purpose: "", location: "" };

export function placementChange(source: InventorySnapshot, row: StockItem, values: Values): StockItemChange | null {
  const purpose = values.purpose.trim(), location = values.location.trim();
  const change: StockItemChange = { itemId: row.item.id };
  if (location !== row.item.data.location.trim()) {
    change.item = {
      data: { ...row.item.data, location },
      category: source.itemMetadata.find(m => m.itemId === row.item.id)?.category ?? "",
    };
  }
  if (source.purposeGroups && source.itemPurposes && purpose !== (row.purposeName || "")) {
    const existing = source.purposeGroups.find(p => p.name === purpose);
    if (purpose && !existing) change.newPurposeName = purpose;
    else change.purposeId = existing?.id ?? null;
  }
  return change.item || change.newPurposeName || change.purposeId !== undefined ? change : null;
}

export function InventoryPlacement({ snapshot, rows, locations, busy, save, onEditing }: Props) {
  const [values, setValues] = useState<Values>(blank);
  const [pins, setPins] = useState({ purpose: false, location: false });
  const [selected, setSelected] = useState<{ source: InventorySnapshot; row: StockItem } | null>(null);
  const [message, setMessage, toastMode] = useResultNotice();
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const inFlight = useRef(false);
  const locked = busy || saving;
  const enabled = !!snapshot.purposeGroups && !!snapshot.itemPurposes;
  const active = rows.filter(row => row.item.data.active);
  const matches = active.filter(row => [row.displayName, row.serial, row.productCode, row.item.data.spec].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const stale = selected && (snapshot.revision !== selected.source.revision || snapshot.actorId !== selected.source.actorId || snapshot.projectId !== selected.source.projectId);
  const change = selected && placementChange(selected.source, selected.row, values);
  const problem = (values.purpose && stockPurposeProblem(values.purpose)) ||
    (values.location.trim().length > 120 || /\p{Cc}/u.test(values.location) ? "위치를 120자 이내로 입력하세요." : "");
  function choose(row: StockItem) {
    if (locked || selected || !row.item.data.active) return;
    setSelected({ row, source: snapshot });
    onEditing(true);
    setValues({
      location: pins.location ? values.location : row.item.data.location,
      purpose: pins.purpose ? values.purpose : row.purposeName ?? "",
    });
    setMessage(""); setQuery("");
  }
  async function scan(code: string) {
    try {
      const parsed = parseInventoryScan(code, snapshot.projectId, "item");
      const id = "code" in parsed ? snapshot.labels?.find(l => l.active && l.value === parsed.value)?.itemId : parsed.value;
      const row = active.find(item => item.item.id === id);
      if (!row) throw new Error("사용 중인 물품 라벨인지 확인하세요.");
      choose(row);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "물품 라벨을 다시 확인하세요.");
    }
    return true;
  }
  function reset() {
    setSelected(null); onEditing(false);
    setValues({ location: pins.location ? values.location : "", purpose: pins.purpose ? values.purpose : "" });
    setMessage("");
  }
  async function submit() {
    if (!selected || locked || !change || stale || problem || inFlight.current) return;
    inFlight.current = true; setSaving(true); setMessage("");
    try {
      const ok = await save(change, selected.source);
      if (ok) {
        reset();
        setMessage(selected.row.displayName + " · 정보를 저장했습니다.", true);
      } else setMessage("저장 결과를 확인하세요. 일부 항목만 반영됐을 수 있습니다.");
    } catch { setMessage("최신 원장에서 저장 결과를 확인하세요."); }
    finally { inFlight.current = false; setSaving(false); }
  }
  function field(key: keyof Values, title: string, choices: string[]) {
    const id = "si-place-" + key;
    return <div className="si-place-field">
      <label htmlFor={id}>{title}</label>
      <label className="si-check"><input type="checkbox" checked={pins[key]} disabled={locked || !values[key].trim()}
        onChange={event => setPins({ ...pins, [key]: event.target.checked })} aria-label={title + " 고정"} />고정</label>
      <input id={id} list={id + "-choices"} autoComplete="off" disabled={locked} value={values[key]}
        maxLength={key === "location" ? 120 : 80} placeholder="선택 또는 직접 입력" onChange={event => {
          const value = event.target.value;
          setValues({ ...values, [key]: value });
          if (!value.trim()) setPins({ ...pins, [key]: false });
        }} />
      <datalist id={id + "-choices"}>{choices.map(name => <option key={name} value={name} />)}</datalist>
      <div className="si-place-choices">{choices.slice(0, key === "location" ? 9 : 4).map(name =>
        <button key={name} type="button" disabled={locked} aria-pressed={values[key] === name}
          onClick={() => setValues({ ...values, [key]: name })}>{name}</button>)}</div>
    </div>;
  }
  return <section className="si-placement" aria-label="물품 용도와 보관 위치">
    <p>고정한 값은 다음 물품에도 적용됩니다. 정보 저장 시 수량과 검수 이력은 그대로 유지됩니다.</p>
    <InventoryAuditScanner organizing busy={locked} paused={!!selected} location="" onRead={scan} />
    {!selected ? <div className="si-place-picker">
      <label className="si-field"><span>물품 찾기</span><input type="search" value={query} placeholder="물품명·연번·고유번호" onChange={e => setQuery(e.target.value)} /></label>
      <label className="si-field"><span>대장에서 추가</span><select value="" disabled={locked} onChange={e => {
        const row = matches.find(item => item.item.id === e.target.value);
        if (row) choose(row);
      }}><option value="">{matches.length ? "물품 선택 (" + matches.length + "종)" : "검색 결과 없음"}</option>
        {matches.map(row => <option key={row.item.id} value={row.item.id}>{row.serial && row.serial + "번 · "}{row.displayName} {row.item.data.spec}</option>)}</select></label>
    </div> : <div className="si-place-current">
      <strong>{selected.row.serial && selected.row.serial + "번 · "}{selected.row.displayName}</strong>
      <span>현재 용도 {selected.row.purposeName || "미지정"} · 위치 {selected.row.item.data.location || "미지정"}</span>
    </div>}
    <div className="si-place-fields">
      {enabled && field("purpose", "용도분류", purposeChoices(snapshot.purposeGroups!).map(([, name]) => name))}
      {field("location", "보관 위치", locationChoices(locations))}
    </div>
    {!selected && (pins.location || pins.purpose) && <button type="button" disabled={locked}
      onClick={() => { setPins({ location: false, purpose: false }); setValues(blank); }}>고정 모두 해제</button>}
    {problem && <p role="alert">{problem}</p>}
    {selected && !saving && (stale ? <p role="alert">원장이 변경되었습니다. 취소 후 물품을 다시 선택하세요.</p> :
      !change ? <p>기존 정보와 같습니다.</p> : change.newPurposeName && <p>저장하면 ‘{change.newPurposeName}’ 용도가 추가됩니다.</p>)}
    {selected && <div className="si-actions">
      <button type="button" data-mobile-back disabled={locked} onClick={reset}>취소</button>
      <button type="button" className="si-primary" disabled={locked || !change || !!problem || !!stale} onClick={() => void submit()}>정보 저장</button>
    </div>}
    {toastMode === "" && !saving ? <StatusToast message={message} /> :
      <div role="status" data-status-toast="inline">{saving ? "물품 정보를 저장하고 있습니다." : message}</div>}
  </section>;
}
