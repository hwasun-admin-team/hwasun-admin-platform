import { useRef, useState } from "react";
import { categoryLevels, emptyCategory, levelLabels, searchMatches, unassignedPurposeLabel } from "./inventory-stock-groups";
import { categoryForSave, parseInventoryCategory, type InventoryCategoryPath } from "./inventory-stock-model";
import "./inventory-stock-choice.css";

const kindNames = { category: "지출분류", location: "보관 위치", purpose: "용도분류" };
const destinationNames = { category: "옮길 분류", location: "옮길 보관 위치", purpose: "지정할 용도분류" };
const pageSize = 30;
type ChoiceProps = {
  kind: keyof typeof kindNames;
  choices: [string, string][];
  value: string | null;
  disabled: boolean;
};
export type StockDirect = InventoryCategoryPath | string;

export function stockPurposeProblem(input: string) {
  if (/\p{Cc}/u.test(input)) return "용도분류 이름에서 제어 문자를 지워 주세요.";
  const name = input.trim();
  if (!name || name.length > 80) return "용도분류 이름을 80자 이내로 입력하세요.";
  const compact = name.replace(/\s/g, "");
  return compact === unassignedPurposeLabel || compact === "미지정" ? "미지정 용도와 다른 이름을 입력하세요." : "";
}

function directValue(input: StockDirect) {
  if (typeof input === "string") return input.trim() || null;
  const path = categoryForSave(input);
  if (path.length > 80 || categoryLevels.some(level => /[>›]/u.test(input[level]))) return null;
  return path || null;
}

export function StockChoice({ id, form, kind, choices, disabled, value, direct, onChange }: ChoiceProps & {
  id: string; form?: string; direct?: StockDirect | null;
  onChange: (value: string | null, direct: StockDirect | null) => void;
}) {
  const [search, setSearch] = useState<string | null>(null);
  const [limit, setLimit] = useState(pageSize);
  const select = useRef<HTMLSelectElement>(null);
  const bulk = !form;
  const title = kindNames[kind];
  const allowDirect = kind !== "purpose" || !bulk;
  const customPurpose = kind === "purpose" && typeof direct === "string" ? direct : null;
  const purposeProblem = customPurpose === null ? "" : stockPurposeProblem(customPurpose);
  const existingPurpose = customPurpose !== null && !!value;
  const encode = (key: string) => bulk || kind === "location" ? JSON.stringify(key) : key;
  const customKey = !bulk && kind === "category" && choices.some(([key]) => key === "custom") ? "custom-" + id : "custom";
  const results = search === null ? [] : choices.filter(([, label]) => searchMatches(label, search));
  function choose(next: string | null) {
    setSearch(null);
    onChange(next, null);
    select.current?.focus({ preventScroll: true });
  }
  function type(next: StockDirect) {
    setSearch(null);
    if (kind === "purpose" && typeof next === "string") {
      const existing = choices.find(([id, name]) => id && name === next.trim());
      onChange(existing?.[0] ?? null, next);
      return;
    }
    onChange(directValue(next), next);
  }
  function startDirect() {
    if (kind !== "category") type("");
    else type(!bulk && value ? parseInventoryCategory(value) : emptyCategory());
  }
  return <div className="si-stock-choice">
    <div className="si-stock-choice-controls">
      <select id={id} ref={select} form={form} disabled={disabled}
        title={direct == null ? choices.find(([key]) => key === value)?.[1] : undefined}
        aria-label={bulk ? destinationNames[kind] : undefined}
        value={direct != null && !existingPurpose ? customKey : value === null ? "" : encode(value)}
        onChange={event => {
          const selected = event.target.value;
          if (selected === customKey) startDirect();
          else choose(choices.find(([key]) => encode(key) === selected)?.[0] ?? null);
        }}>
        {bulk && <option value="">목적지 선택</option>}
        {allowDirect && <option value={customKey}>직접 입력</option>}
        {choices.map(([key, label]) => <option key={key} value={encode(key)}>{label}</option>)}
      </select>
      <button type="button" aria-label={title + " 검색"} title={title + " 검색"} disabled={disabled}
        aria-expanded={search !== null} aria-controls={search !== null ? id + "-search" : undefined}
        onClick={() => { setSearch(search === null ? "" : null); setLimit(pageSize); }}>검색</button>
      {allowDirect && direct == null && <button type="button" aria-label={title + " 새로 입력"}
        title={title + " 직접 입력"} disabled={disabled} onClick={startDirect}>직접 입력</button>}
    </div>
    {search !== null && <div id={id + "-search"} className="si-stock-choice-search"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.key !== "Escape") return;
        event.stopPropagation(); event.preventDefault(); setSearch(null); select.current?.focus();
      }}>
      <input autoFocus type="search" autoComplete="off" aria-label={title + " 검색"} placeholder={title + " 검색"}
        disabled={disabled} value={search} onChange={e => { setSearch(e.target.value); setLimit(pageSize); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.key !== "Enter") return;
          event.preventDefault();
          if (results.length === 1) choose(results[0][0]);
        }} />
      <div role="group" aria-label={title + " 검색 결과"} className="si-stock-choice-results">
        {results.slice(0, limit).map(([key, label]) => <button type="button" key={key} disabled={disabled}
          aria-pressed={direct == null && key === value} onClick={() => choose(key)}>{label}</button>)}
        {!results.length && <p role="status">일치하는 {title} 항목이 없습니다.</p>}
        {results.length > limit && <button type="button" disabled={disabled}
          onClick={() => setLimit(limit + pageSize)}>검색 결과 더 보기</button>}
      </div>
    </div>}
    {typeof direct === "string" && <input aria-label={title + " 직접 입력"} placeholder={title + " 직접 입력"}
      autoFocus required disabled={disabled} form={form} maxLength={kind === "purpose" ? 80 : 120}
      aria-invalid={!!customPurpose && !!purposeProblem} value={direct} onChange={e => type(e.target.value)} />}
    {!!customPurpose && (purposeProblem ? <p role="alert">{purposeProblem}</p>
      : <small role="status">{existingPurpose ? "기존 용도분류를 선택했습니다." : "저장하면 새 용도분류가 추가됩니다."}</small>)}
    {direct != null && typeof direct !== "string" && <>
      <div className="si-stock-choice-path">
        {categoryLevels.map(level => <label key={level}>
          <span>{levelLabels[level]}</span>
          <input autoFocus={level === "gwan"} disabled={disabled} form={form}
            aria-label={levelLabels[level] + " 직접 입력"} maxLength={80}
            value={direct[level]} onChange={e => type({ ...direct, [level]: e.target.value })} />
        </label>)}
      </div>
      {categoryLevels.some(level => /[>›]/u.test(direct[level])) ?
        <p role="alert">구분 기호 없이 관·항·목을 각 칸에 입력하세요.</p> :
        categoryForSave(direct).length > 80 && <p role="alert">관·항·목은 구분 기호를 포함해 80자까지 입력할 수 있습니다.</p>}
    </>}
  </div>;
}

export function StockDestination({ kind, choices, disabled, value, onChange }: ChoiceProps & {
  onChange: (value: string | null) => void;
}) {
  const [direct, setDirect] = useState<StockDirect | null>(null);
  return <div className="si-field si-stock-destination">
    <label id="si-stock-destination-label" htmlFor="si-stock-move-destination">{destinationNames[kind]}</label>
    <StockChoice id="si-stock-move-destination" kind={kind} disabled={disabled} choices={choices}
      value={value} direct={direct !== null && directValue(direct) === value ? direct : null}
      onChange={(next, raw) => { setDirect(raw); onChange(next); }} />
  </div>;
}
