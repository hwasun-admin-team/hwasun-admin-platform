import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { inspectionDate } from "./inventory-field-workspace";
import { inventoryStockRows, sortStockItems, stockSortOptions, type InventoryCategoryPath, type StockItem, type StockSort } from "./inventory-stock-model";
import { belongsToCategory, categoryPrefix, emptyCategory, levelLabels, searchMatches, sortGroups, stockCategoryTree, stockLocationGroups, type CategoryLevel } from "./inventory-stock-groups";
import { StockGroupEditor, type StockGroupEditorTarget, type StockOrganize } from "./inventory-stock-group-editor";
import type { OpsRecord } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-stock-browser.css";

export type { StockOrganizeCommand } from "./inventory-stock-group-editor";

const registrationDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
function formatPrice(value: number | null | undefined): string {
  return value == null ? "미기재" : value.toLocaleString("ko-KR") + "원";
}

function StockDisclosure({ className, initialOpen = false, summary, children, onSummaryClick }: {
  className: string; initialOpen?: boolean; summary: ReactNode; children: ReactNode; onSummaryClick?: (event: MouseEvent<HTMLElement>) => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  return <details className={className} open={open} onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary onClick={onSummaryClick}>{summary}</summary>
    {open && children}
  </details>;
}

type StockActions = {
  onEdit: (item: OpsRecord<"item">) => void;
  onRestock: (id: string) => void;
  canEdit: boolean;
};

function StockItemRow({ row, onEdit, onRestock, canEdit, select, checked }: {
  row: StockItem; select?: () => void; checked: boolean;
} & StockActions) {
  const { item: { data }, category, stock, latestPurchase } = row;
  const low = data.active && (stock === 0 || stock < data.minimumQuantity);
  const location = data.location.trim() || "기타 위치";
  const registered = row.registeredAt ? registrationDate.format(new Date(row.registeredAt)) : "미확인";
  const detail = [
    ["관 · 항 · 목", [category.gwan || "관 미지정", category.hang || "항 미지정", category.mok || "목 미지정"].join(" › ")],
    ["연번", String(row.serial ?? "미확인")], ["고유번호", row.productCode || "미확인"],
    ["보관 위치", location], ["등록일", registered], ["규격", data.spec || "미기재"],
    ["종류", data.kind === "loan" ? "대여품" : "소모품"],
    ["최소 재고", data.minimumQuantity.toLocaleString("ko-KR") + " " + data.unit],
    ["최근 입고 단가", formatPrice(latestPurchase?.unitPrice)],
    ["최근 입고일", latestPurchase?.date || "입고 이력 없음"], ["최근 입고 거래처", latestPurchase?.vendor || "미기재"],
    ["최근 입출고일", row.lastActivity || "입출고 이력 없음"], ["마지막 검수일", inspectionDate(row.lastCheckedAt)],
  ];
  return <div className={"si-stock-row" + (select ? " is-selectable" : "") + (checked ? " is-selected" : "")}>
    {select && <label className="si-stock-select"><input type="checkbox" checked={checked} onChange={select}
      disabled={!canEdit} aria-label={data.name + " 선택"} /></label>}
    <StockDisclosure className="si-stock-item" onSummaryClick={event => {
      if (select && canEdit && (event.ctrlKey || event.metaKey)) { event.preventDefault(); select(); }
    }} summary={<>
      <span className="si-stock-item-name"><small className="si-stock-identifiers">연번 {row.serial ?? "미확인"} · {row.productCode || "고유번호 미확인"}</small><strong>{data.name}</strong><small>{[data.spec, location].filter(Boolean).join(" · ")}</small></span>
      <span className="si-stock-item-metric">{formatPrice(latestPurchase?.unitPrice)}<small>등록일 {registered}</small></span>
      <span className={low ? "si-stock-item-qty is-low" : "si-stock-item-qty"}><strong>{stock.toLocaleString("ko-KR")} {data.unit}</strong>
        {low && <small>{stock === 0 ? "품절" : "최소 재고 미만"}</small>}{!data.active && <small>보관 이력</small>}</span>
    </>}>
      <div className="si-stock-detail"><dl>{detail.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {data.notes && <p>{data.notes}</p>}
        {canEdit && <div className="si-actions">
          {data.active && <button type="button" className="si-primary" onClick={() => onRestock(row.item.id)}>이 물품 재입고</button>}
          <button type="button" onClick={() => onEdit(row.item)}>물품 정보 수정</button>
        </div>}
      </div>
    </StockDisclosure>
  </div>;
}

function GroupName({ name, level, edit }: { name: string; level: string; edit?: () => void }) {
  return <><strong title={edit ? "더블클릭하여 이름 수정" : undefined} onDoubleClick={edit ? event => { event.preventDefault(); edit(); } : undefined}>{name}</strong>
    {edit && <button type="button" className="si-stock-rename" aria-label={level + " 이름 수정: " + name}
      title="이름 수정" onClick={event => { event.preventDefault(); event.stopPropagation(); edit(); }}>수정</button>}</>;
}

type StockView = "category" | "location" | "all";
const views = { category: "분류별", location: "보관 위치별", all: "전체 목록" };
type Selection = { revision: number; items: Map<string, number> };

export function InventoryStockBrowser({ snapshot, onEdit, onRestock, canEdit, onReceive, onOrganize }: {
  snapshot: InventorySnapshot; onReceive: () => void; onOrganize: StockOrganize;
} & StockActions) {
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<StockSort>("registered");
  const [view, setView] = useState<StockView>("category");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [lowOnly, setLowOnly] = useState(false);
  const [editor, setEditor] = useState<StockGroupEditorTarget | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const supported = snapshot.groups != null && snapshot.quarterlyAudits != null;
  const writable = supported && snapshot.permissions.write && canEdit;
  const rows = useMemo(() => inventoryStockRows(snapshot), [snapshot]);
  const query = search.trim().toLocaleLowerCase("ko-KR");
  const filtered = useMemo(() => sortStockItems(rows.filter(row => {
    const { data } = row.item;
    if (!includeInactive && !data.active || lowOnly && (!data.active || (row.stock > 0 && row.stock >= data.minimumQuantity))) return false;
    return searchMatches([data.name, String(row.serial ?? ""), row.productCode || "", data.spec, data.location.trim() || "기타 위치", row.category.gwan || "관 미지정",
      row.category.hang || "항 미지정", row.category.mok || "목 미지정"].join(" "), query);
  }), order), [rows, includeInactive, lowOnly, query, order]);
  const categoryTree = useMemo(() => stockCategoryTree(filtered, lowOnly ? [] : (snapshot.groups ?? [])
    .filter(group => group.kind === "category" && searchMatches(group.value, query)).map(group => group.value)), [filtered, lowOnly, query, snapshot.groups]);
  const locations = useMemo(() => stockLocationGroups(filtered, lowOnly ? [] : (snapshot.groups ?? [])
    .filter(group => group.kind === "location" && searchMatches(group.value, query)).map(group => group.value)), [filtered, lowOnly, query, snapshot.groups]);
  const locationNames = useMemo(() => [...new Set([...rows.map(row => row.item.data.location.trim()), ...(snapshot.groups ?? [])
    .filter(group => group.kind === "location").map(group => group.value)])].filter(Boolean).sort((a, b) => a.localeCompare(b, "ko", { numeric: true })), [rows, snapshot.groups]);
  const stale = !!selection && selection.revision !== snapshot.revision;

  function clearSelection() {
    setSelection(null); setDestination(null); setFeedback("");
  }
  function select(row: StockItem) {
    if (!writable || busy || stale) return;
    const items = new Map(selection?.items);
    if (items.has(row.item.id)) items.delete(row.item.id);
    else {
      if (items.size >= 100) { setFeedback("한 번에 최대 100종까지 옮길 수 있습니다."); return; }
      items.set(row.item.id, row.item.revision);
    }
    setFeedback("");
    if (!items.size) clearSelection();
    else setSelection({ revision: snapshot.revision, items });
  }
  async function move() {
    if (!selection || !writable || busy || stale || destination == null) return;
    setBusy(true);
    try {
      if (await onOrganize({ type: "moveItems", id: crypto.randomUUID(), kind: "location", value: destination,
        expectedInventoryRevision: selection.revision, items: [...selection.items].map(([itemId, expectedItemRevision]) => ({ itemId, expectedItemRevision })) })) clearSelection();
    } catch {
      setFeedback("위치 이동 결과를 확인할 수 없습니다. 공동 원장을 확인하세요.");
    } finally {
      setBusy(false);
    }
  }
  const rowList = (items: StockItem[]) => items.map(row => <StockItemRow key={row.item.id} row={row}
    canEdit={canEdit} onEdit={onEdit} onRestock={onRestock}
    select={supported && snapshot.permissions.write && (canEdit || busy) ? () => select(row) : undefined}
    checked={selection?.items.has(row.item.id) ?? false} />);
  function categoryName(path: InventoryCategoryPath, level: CategoryLevel) {
    const label = levelLabels[level];
    return <GroupName level={label} name={path[level] || label + " 미지정"} edit={writable ? () => {
      setEditor({ action: "rename", kind: "category", level, path: categoryPrefix(path, level),
        count: rows.filter(row => belongsToCategory(row.category, path, level)).length, revision: snapshot.revision });
    } : undefined} />;
  }
  const hasGroups = view === "category" ? categoryTree.size > 0 : view === "location" && locations.length > 0;
  return <section className="si-stock-browser" aria-labelledby="si-stock-title">
    <header className="si-stock-heading"><h2 id="si-stock-title">재고 현황</h2><span role="status">{filtered.length.toLocaleString("ko-KR")}종</span>
      {writable && <div className="si-stock-group-actions">
        <button type="button" onClick={() => setEditor({ action: "create", kind: "category", revision: snapshot.revision })}>분류 추가</button>
        <button type="button" onClick={() => setEditor({ action: "create", kind: "location", revision: snapshot.revision })}>위치 추가</button>
      </div>}
    </header>
    <div className="si-stock-filters">
      <label className="si-field"><span>물품 찾기</span><input id="si-stock-search" type="search" placeholder="물품명·고유번호·규격·분류·위치" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label className="si-field"><span>정렬</span><select id="si-stock-order" value={order} onChange={event => setOrder(event.target.value as StockSort)}>
        {Object.entries(stockSortOptions).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
    </div>
    <div className="si-stock-viewbar">
      <div className="si-stock-views" role="group" aria-label="재고 보기 방식">
        {(Object.keys(views) as StockView[]).map(key => <button type="button" key={key} aria-pressed={view === key} onClick={() => setView(key)}>{views[key]}</button>)}
      </div>
      <label><input type="checkbox" checked={lowOnly} onChange={event => setLowOnly(event.target.checked)} /> 재고 부족만</label>
      <label><input type="checkbox" checked={includeInactive} onChange={event => setIncludeInactive(event.target.checked)} /> 보관 이력 포함</label>
    </div>
    {editor && <StockGroupEditor key={JSON.stringify(editor)} target={editor} snapshot={snapshot} disabled={!writable} onClose={() => setEditor(null)}
      onSave={async command => {
        const saved = await onOrganize(command);
        if (saved && command.type === "createGroup") { setView(command.kind); setSearch(""); setLowOnly(false); }
        return saved;
      }} />}
    {selection && <div className="si-stock-bulk" aria-label="선택 물품 위치 이동">
      <strong>선택 {selection.items.size}종</strong>
      <label className="si-field"><span>옮길 보관 위치</span>
        <select disabled={!writable || busy || stale} value={destination == null ? "" : JSON.stringify(destination)}
          onChange={event => setDestination(event.target.value ? JSON.parse(event.target.value) as string : null)}>
          <option value="">위치 선택</option><option value={JSON.stringify("")}>기타 위치</option>
          {locationNames.map(name => <option key={name} value={JSON.stringify(name)}>{name}</option>)}
        </select></label>
      <button className="si-primary" type="button" onClick={() => void move()} disabled={!writable || busy || stale || destination == null}>위치 이동</button>
      <button type="button" onClick={clearSelection} disabled={busy}>선택 해제</button>
      {stale && !busy && <p role="alert">공동 원장이 갱신되었습니다. 선택을 해제한 뒤 옮길 물품을 다시 확인하세요.</p>}
      {feedback && <p role="alert">{feedback}</p>}
    </div>}
    {(hasGroups || filtered.length > 0) && <div className="si-stock-list">
      <div className="si-stock-list-head" aria-hidden="true"><span>물품 · 보관 위치</span><span>최근 단가 · 등록일</span><span>현재 재고</span></div>
      {view === "all" && rowList(filtered)}
      {view === "location" && locations.map(([name, items], index) => <StockDisclosure key={JSON.stringify([query, name])}
        className="si-stock-location" initialOpen={!!query || index === 0}
        summary={<><small>위치</small><GroupName level="위치" name={name || "기타 위치"} edit={writable ? () => setEditor({
          action: "rename", kind: "location", value: name, revision: snapshot.revision,
          count: rows.filter(row => row.item.data.location.trim() === name).length,
        }) : undefined} /><span>{items.length}종</span></>}>
        {items.length ? rowList(items) : <p className="si-stock-empty-group">보관 중인 물품이 없습니다.</p>}
      </StockDisclosure>)}
      {view === "category" && sortGroups(categoryTree).map(([gwan, g], index) =>
        <StockDisclosure className="si-stock-gwan" key={JSON.stringify([query, gwan])} initialOpen={!!query || index === 0}
          summary={<><small>관</small>{categoryName({ ...emptyCategory(), gwan }, "gwan")}<span>{g.count}종</span></>}>
          {!g.children.size && <p className="si-stock-empty-group">분류된 물품이 없습니다.</p>}
          {sortGroups(g.children).map(([hang, h], index) =>
            <StockDisclosure className="si-stock-hang" key={hang} initialOpen={!!query || index === 0}
              summary={<><small>항</small>{categoryName({ gwan, hang, mok: "" }, "hang")}<span>{h.count}종</span></>}>
              {!h.children.size && <p className="si-stock-empty-group">분류된 물품이 없습니다.</p>}
              {sortGroups(h.children).map(([mok, m]) => <section key={mok} className="si-stock-leaf">
                <h3><small>목</small>{categoryName({ gwan, hang, mok }, "mok")}</h3>
                {m.items.length ? rowList(m.items) : <p className="si-stock-empty-group">분류된 물품이 없습니다.</p>}
              </section>)}
            </StockDisclosure>)}
        </StockDisclosure>)}
    </div>}
    {!filtered.length && (!hasGroups || !rows.length) && <div className="si-empty">
      <strong>{rows.length ? "조건에 맞는 물품이 없습니다." : "등록된 물품이 없습니다."}</strong>
      {rows.length > 0
        ? <button type="button" onClick={() => { setSearch(""); setLowOnly(false); setIncludeInactive(true); }}>전체 물품 보기</button>
        : canEdit && <button type="button" onClick={onReceive}>첫 입고 등록</button>}
    </div>}
  </section>;
}
