import { useId, useRef, useState, type ReactNode } from "react";
import { InventorySaveConfirmation, type InventorySaveChange } from "./inventory-save-confirmation";
import { inspectionDate } from "./inventory-field-workspace";
import { stockDate } from "./inventory-stock-export";
import { StockPriceCell, type StockPriceEditor } from "./inventory-stock-price";
import type { OpsItem } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";
import { categoryForSave, type StockItem } from "./inventory-stock-model";
import { unassignedPurposeLabel } from "./inventory-stock-groups";
import { StockChoice, stockPurposeProblem, type StockDirect } from "./inventory-stock-choice";
import { locationChoices, purposeChoices } from "./inventory-stock-presets";

export type StockItemChange = {
  itemId: string;
  item?: { data: OpsItem; category: string };
  purposeId?: string | null;
  newPurposeName?: string;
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
    purposeId: row.purposeId ?? null, source, customPurpose: null as string | null,
    customLocation: null as StockDirect | null, customCategory: null as StockDirect | null,
  };
}

export function StockItemDetails({ row, snapshot, editor, priceEditor }: {
  row: StockItem; snapshot: InventorySnapshot; editor?: ItemEditor; priceEditor?: StockPriceEditor;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const [review, setReview] = useState<{ changes: InventorySaveChange[]; command: StockItemChange } | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof itemValues> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const values = draft ?? itemValues(row, snapshot);
  const { data, source, category, purposeId, customLocation, customCategory, customPurpose } = values;
  const stale = source.revision !== snapshot.revision || source.actorId !== snapshot.actorId || source.projectId !== snapshot.projectId;
  const cleaned = { ...data, name: data.name.trim(), unit: data.unit.trim(), location: data.location.trim() };
  const old = row.item.data;
  const oldCategory = categoryForSave(row.category);
  const itemChanged = category !== oldCategory ||
    (Object.keys(cleaned) as (keyof OpsItem)[]).some(key => cleaned[key] !== old[key]);
  const newPurposeName = purposeId?.startsWith("preset:") ? purposeId.slice(7) : !purposeId ? customPurpose?.trim() : undefined;
  const purposeChanged = !!newPurposeName || purposeId !== (row.purposeId ?? null);
  const busy = !!editor?.disabled || saving;
  const incomplete = (customCategory !== null && !category) || (customLocation !== null && !cleaned.location) ||
    (customPurpose !== null && !!stockPurposeProblem(customPurpose));
  const dirty = !!draft && (itemChanged || purposeChanged);

  function change(patch: Partial<typeof values>) {
    setError("");
    setDraft({ ...values, ...patch });
  }
  function update(patch: Partial<OpsItem>) { change({ data: { ...data, ...patch } }); }
  function cancel() { setDraft(null); setReview(null); setError(""); }
  function requestSave() {
    if (!editor || busy || stale || !dirty || incomplete || review || !form.current?.reportValidity()) return;
    if (!cleaned.name || !cleaned.unit) return setError("물품명과 단위를 입력하세요.");
    if (category.length > 80) return setError("80자 이내의 관 · 항 · 목 경로를 선택하세요.");
    const original = source.itemMetadata.find(meta => meta.itemId === row.item.id)?.category ?? "";
    const path = (key: string) => editor.categories.find(([value]) => value === key)?.[1] || key || "미분류";
    const kind = (value: OpsItem["kind"]) => value === "loan" ? "대여품" : "소모품";
    const changes: InventorySaveChange[] = [];
    function compare(label: string, before: string, after: string) {
      if (before !== after) changes.push({ label, before, after });
    }
    compare("물품명", old.name, cleaned.name);
    if (category !== oldCategory) changes.push({ label: "지출분류 (관 · 항 · 목)", before: path(oldCategory), after: path(category) });
    if (purposeChanged) changes.push({
      label: newPurposeName ? "용도분류 신규 추가" : "용도분류", before: row.purposeName || unassignedPurposeLabel,
      after: newPurposeName || source.purposeGroups?.find(group => group.id === purposeId)?.name || unassignedPurposeLabel,
    });
    compare("보관 위치", old.location, cleaned.location);
    compare("규격", old.spec, cleaned.spec);
    compare("종류", kind(old.kind), kind(cleaned.kind));
    compare("단위", old.unit, cleaned.unit);
    compare("최소 수량", old.minimumQuantity.toLocaleString("ko-KR"), cleaned.minimumQuantity.toLocaleString("ko-KR"));
    compare("메모", old.notes, cleaned.notes);
    setReview({
      changes,
      command: {
        itemId: row.item.id,
        ...(itemChanged ? { item: {
          data: cleaned, category: category === oldCategory ? original : category,
        } } : {}),
        ...(newPurposeName ? { newPurposeName } : purposeChanged ? { purposeId } : {}),
      },
    });
  }
  async function confirmSave() {
    if (!editor || !review || submitting.current || busy || stale || !dirty || incomplete || review.command.itemId !== row.item.id) return;
    submitting.current = true;
    setSaving(true);
    try {
      const saved = await editor.save(review.command, source);
      if (saved) cancel();
      else setError("저장 결과를 확인하고 다시 시도하세요.");
    } catch {
      setError("저장 결과를 확인하지 못했습니다. 원장의 처리 결과를 확인하세요.");
    } finally { submitting.current = false; setReview(null); setSaving(false); }
  }

  const { stock, latestPurchase, latestPricedPurchase } = row;
  const categoryLabel = [row.category.gwan || "관 미지정", row.category.hang || "항 미지정", row.category.mok || "목 미지정"].join(" › ");
  const price = latestPurchase?.unitPrice;
  const amount = latestPricedPurchase ? (BigInt(stock) * BigInt(latestPricedPurchase.unitPrice)).toLocaleString("ko-KR") + "원" : "미기재";
  function priceValue(field: "amount" | "unitPrice", text: string) {
    if (!priceEditor || !latestPurchase) return text;
    return <StockPriceCell field={field} editor={{ ...priceEditor, disabled: busy || stale || dirty }}
      row={row} amount={text} />;
  }
  const fieldId = (label: string) => formId + "-" + label.replaceAll(" ", "-");
  function cell(label: string, value: ReactNode, control?: ReactNode, className?: string) {
    return <div className={className}>
      <dt>{className === "si-stock-path" && "지출분류 · "}{control ? <label htmlFor={fieldId(label)}>{label}</label> : label}</dt>
      <dd>{control || value}</dd>
    </div>;
  }
  // Associate the inline fields with the name form without nesting the receipt correction dialog's form.
  const field = (label: string) => ({ id: fieldId(label), form: formId, disabled: busy || stale });
  return <div className={editor ? "si-stock-item-form si-record-editor" : "si-record-editor is-read-only"}>
    {editor ? <form id={formId} ref={form} aria-label={row.displayName + " 개별 물품 정보"}
      onSubmit={event => event.preventDefault()}>
      <label className="si-field si-stock-name"><span>물품명</span>
        <input required maxLength={200} disabled={busy || stale} value={data.name} onChange={e => update({ name: e.target.value })} />
      </label>
    </form> : <div className="si-stock-name"><span>물품명</span><strong>{data.name}</strong></div>}
    <dl className="si-stock-info" aria-label="물품 기본 정보">
      {cell("관 · 항 · 목", categoryLabel, editor && <StockChoice {...field("관 · 항 · 목")} kind="category"
        choices={editor.categories} value={category} direct={customCategory}
        onChange={(next, raw) => change({ category: next ?? "", customCategory: raw })} />, "si-stock-path")}
      {source.purposeGroups && cell("용도분류", row.purposeName || unassignedPurposeLabel,
        editor && source.itemPurposes && <StockChoice {...field("용도분류")} kind="purpose" value={purposeId ?? ""} direct={customPurpose}
          choices={[["", "미지정"], ...purposeChoices(source.purposeGroups)]}
          onChange={(next, raw) => change({ purposeId: next?.startsWith("preset:") && raw !== null ? null : next || null,
            customPurpose: typeof raw === "string" ? raw : null })} />, "si-stock-purpose")}
      {cell("보관 위치", data.location || "기타 위치", editor && <StockChoice {...field("보관 위치")} kind="location"
        choices={[["", "미지정"], ...locationChoices(editor.locations).map((location): [string, string] => [location, location])]}
        value={data.location.trim()} direct={customLocation}
        onChange={(next, raw) => change({ customLocation: raw, data: { ...data, location: next ?? "" } })} />, "si-stock-location-field")}
      {cell("규격", data.spec || "미기재", editor && <input {...field("규격")} maxLength={200}
        value={data.spec} placeholder="미기재" onChange={e => update({ spec: e.target.value })} />, "si-stock-spec")}
      {cell("종류", data.kind === "loan" ? "대여품" : "소모품", editor && <select {...field("종류")} value={data.kind}
        onChange={e => update({ kind: e.target.value === "loan" ? "loan" : "consumable" })}>
        <option value="consumable">소모품</option><option value="loan">대여품</option>
      </select>, "si-stock-kind")}
      {cell("단위", data.unit, editor && <input {...field("단위")} required maxLength={30}
        value={data.unit} onChange={e => update({ unit: e.target.value })} />)}
      {cell("최소 수량", data.minimumQuantity.toLocaleString("ko-KR") + " " + data.unit,
        editor && <input {...field("최소 수량")} type="number" required min={0} max={1000000} step={1}
          value={Number.isNaN(data.minimumQuantity) ? "" : data.minimumQuantity}
          onChange={e => update({ minimumQuantity: e.target.valueAsNumber })} />)}
      {cell("메모", data.notes || "미기재", editor && <textarea {...field("메모")} rows={1} maxLength={1000}
        placeholder="미기재" value={data.notes} onChange={e => update({ notes: e.target.value })} />, "si-stock-notes")}
    </dl>
    {editor && <div className="si-stock-item-actions">
      {stale && !saving ? <span role="alert">공동 원장이 갱신되었습니다. 취소를 눌러 최신 정보를 확인하세요.</span>
        : error ? <span role="alert">{error}</span>
        : <span role="status">{incomplete ? "직접 입력할 분류나 위치를 확인하세요." : dirty && !saving ? "저장하지 않은 변경 사항이 있습니다." : ""}</span>}
      <button type="button" onClick={cancel} disabled={busy || !draft}>취소</button>
      <button className="si-primary" type="button" aria-haspopup="dialog" disabled={busy || stale || !dirty || incomplete}
        onClick={event => { event.currentTarget.focus({ preventScroll: true }); requestSave(); }}>
        {saving ? "저장 중" : "변경 저장"}
      </button>
    </div>}
    {editor && review && <InventorySaveConfirmation itemName={row.item.data.name} changes={review.changes}
      disabled={busy || stale || !dirty} saving={saving}
      onCancel={() => setReview(null)} onConfirm={() => void confirmSave()} />}
    <h3 className="si-stock-record-title" id={formId + "-records"}>수량 및 입출고 기록</h3>
    <dl className="si-stock-records" aria-labelledby={formId + "-records"}>
      {cell("현재 수량", stock.toLocaleString("ko-KR") + " " + row.item.data.unit)}
      {cell("최근 입고 단가", priceValue("unitPrice", price == null ? "미기재" : price.toLocaleString("ko-KR") + "원"))}
      {cell("물품 금액", priceValue("amount", amount))}
      {cell("최근 입고일", latestPurchase?.date || "입고 이력 없음")}
      {cell("최근 입고 거래처", latestPurchase?.vendor || "미기재")}
      {cell("최근 입출고일", row.lastActivity || "입출고 이력 없음")}
      {cell("마지막 검수일", inspectionDate(row.lastCheckedAt))}
      {cell("사용 상태", data.active ? "사용 중" : "보관 이력")}
      {snapshot.itemPurposes && cell("등록 구분", row.quick ? "간단 등록" : "정식 등록")}
      {cell("등록일", row.registeredAt ? stockDate.format(new Date(row.registeredAt)) : "미확인")}
      {cell("연번", row.serial ?? "미확인")}
      {cell("고유번호", row.productCode || "미확인")}
    </dl>
  </div>;
}
