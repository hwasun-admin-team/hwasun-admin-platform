import { useEffect, useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { InventoryGroupPage, InventoryLedgerPage } from "./inventory-ledger-page";
import { useStockDrag, type StockMoveKind as DestinationKind, type StockSelection as Selection } from "./inventory-stock-drag";
import { inspectionDate } from "./inventory-field-workspace";
import { categoryForSave, inventoryStockBand, inventoryStockRows, parseInventoryCategory, sortStockItems, stockSortOptions, type InventoryCategoryPath, type StockItem, type StockSort } from "./inventory-stock-model";
import { belongsToCategory, categoryPrefix, categoryRowsInDisplayOrder, emptyCategory, levelLabels, searchMatches, sortGroups, stockSearchText, stockSearchWords, stockMatchesWords, stockCategoryDestinations, stockCategoryTree, stockLocationGroups, stockPurposeGroups, unassignedPurposeLabel, type CategoryLevel } from "./inventory-stock-groups";
import { inventoryTabNames } from "./inventory-workflow";
import { stockDate, stockExportRows } from "./inventory-stock-export";
import { downloadInventoryCsv } from "./inventory-csv";
import { matchesStockScope, StockActivityDialog, StockDashboard, stockScopeLabels, type StockScope } from "./inventory-stock-dashboard";
import { inventoryOrderRows } from "./inventory-orders";
import { inventorySheetColumns } from "./inventory-sheet-columns";
import { StockSheetCells, StockSheetHeadings } from "./inventory-stock-sheet";
import { StockGroupEditor, StockParentEditor, type ParentMoveTarget, type StockGroupEditorTarget, type StockOrganize } from "./inventory-stock-group-editor";
import { StockPurposeEditor, type StockPurposeTarget } from "./inventory-stock-purpose-editor";
import { StockExpiry, type SaveStockExpiry } from "./inventory-stock-expiry";
import { beginStockEdit, hasStockEditChanges, StockDetailInput, type ItemDraft, type StockEdit, type StockEditField } from "./inventory-stock-detail-edit";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-stock-browser.css";

export type { StockOrganizeCommand } from "./inventory-stock-group-editor";

function formatPrice(value: number | null | undefined): string {
  return value == null ? "미기재" : value.toLocaleString("ko-KR") + "원";
}

function StockDisclosure({ className, initialOpen = false, summary, children, onSummaryClick, onOpenChange, containerProps, reveal }: {
  className: string; initialOpen?: boolean; reveal?: string; onOpenChange?: (open: boolean) => void; summary: ReactNode; children: ReactNode | (() => ReactNode); containerProps?: HTMLAttributes<HTMLElement>; onSummaryClick?: (event: MouseEvent<HTMLElement>) => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  useEffect(() => { if (reveal) setOpen(true); }, [reveal]);
  return <details {...containerProps} className={className} open={open} onToggle={event => {
    if (event.target !== event.currentTarget) return;
    setOpen(event.currentTarget.open);
    onOpenChange?.(event.currentTarget.open);
  }}>
    <summary onClick={onSummaryClick}>{summary}</summary>
    {open && (typeof children === "function" ? children() : children)}
  </details>;
}

type StockActions = {
  onSaveItem: (draft: ItemDraft) => Promise<boolean>;
  onRestock: (id: string) => void;
  onHistory?: (id: string) => void;
  onLabels?: (id?: string) => void;
  canEdit: boolean;
};

function StockItemRow({ row, snapshot, editing, onSaveExpiry, columns, initiallyFocused, inlineEdit, onBeginEdit, onDraftChange, onCancelEdit, onSaveItem, onRestock, onHistory, onLabels, canEdit, onFormalize, onOrder, openOrder, select, checked, selectionDisabled, drag, grip, arrived }: {
  row: StockItem; snapshot: InventorySnapshot; editing: boolean; onSaveExpiry: SaveStockExpiry; columns: ReturnType<typeof inventorySheetColumns>; initiallyFocused: boolean; select?: () => void; checked: boolean; selectionDisabled: boolean; drag?: HTMLAttributes<HTMLElement>; grip?: ReactNode; arrived: boolean;
  onOrder?: (itemId: string) => void; openOrder: boolean; onFormalize?: () => void;
  inlineEdit: StockEdit | null;
  onBeginEdit: (field: StockEditField) => void;
  onDraftChange: (draft: ItemDraft) => void;
  onCancelEdit: () => void;
} & StockActions) {
  const { item: { data }, category, stock, latestPurchase } = row;
  const band = inventoryStockBand(stock, data.minimumQuantity);
  const low = data.active && band !== "sufficient";
  const location = data.location.trim() || "기타 위치";
  const [expanded, setExpanded] = useState(initiallyFocused);
  const registered = expanded && row.registeredAt ? stockDate.format(new Date(row.registeredAt)) : "미확인";
  const editData = inlineEdit?.draft.data ?? data;
  const editCategory = inlineEdit?.draft.editedCategory ?? category;
  const itemChanged = inlineEdit != null && inlineEdit.draft.revision !== row.item.revision;
  const detail: [string, string, StockEditField?][] = expanded ? [
    ["관 · 항 · 목", [editCategory.gwan || "관 미지정", editCategory.hang || "항 미지정", editCategory.mok || "목 미지정"].join(" › "), "category"],
    ...(snapshot.purposeGroups ? [
      ["용도분류", row.purposeName || unassignedPurposeLabel], ["등록 구분", row.quick ? "간단 등록" : "정식 등록"],
    ] as [string, string][] : []),
    ["연번", String(row.serial ?? "미확인")], ["고유번호", row.productCode || "미확인"],
    ["보관 위치", editData.location.trim() || "기타 위치", "location"], ["등록일", registered],
    ["규격", editData.spec || "미기재", "spec"],
    ["종류", editData.kind === "loan" ? "대여품" : "소모품", "kind"],
    ["최소 재고", Number.isNaN(editData.minimumQuantity) ? "미기재" : editData.minimumQuantity.toLocaleString("ko-KR") + " " + editData.unit, "minimumQuantity"],
    ["최근 입고 단가", formatPrice(latestPurchase?.unitPrice)],
    ["재고 금액", row.latestPricedPurchase ? (BigInt(row.stock) * BigInt(row.latestPricedPurchase.unitPrice)).toLocaleString("ko-KR") + "원" : "미기재"],
    ["최근 입고일", latestPurchase?.date || "입고 이력 없음"], ["최근 입고 거래처", latestPurchase?.vendor || "미기재"],
    ["최근 입출고일", row.lastActivity || "입출고 이력 없음"], ["마지막 검수일", inspectionDate(row.lastCheckedAt)],
  ] : [];
  if (expanded && editing) detail.push(
    ["물품명", editData.name || "미기재", "name"], ["단위", editData.unit || "미기재", "unit"],
    ["사용 상태", editData.active ? "사용" : "보관 이력만 유지", "active"], ["메모", editData.notes || "미기재", "notes"],
  );
  const detailId = "si-stock-detail-" + row.item.id;
  const formId = detailId + "-form";
  const title = <details className="si-stock-item" open={expanded}
    onToggle={event => { if (event.target === event.currentTarget) setExpanded(event.currentTarget.open); }}>
    <summary {...drag} id={initiallyFocused ? "si-stock-opened-item" : undefined} aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}
      onClick={event => { if (select && !selectionDisabled && (event.ctrlKey || event.metaKey)) { event.preventDefault(); select(); } }}>
      <strong>{row.displayName}</strong>{row.quick && <span className="si-stock-quick-badge">간단</span>}
    </summary>
  </details>;
  const quantity = <span className={low ? "si-stock-item-qty is-low" : "si-stock-item-qty"}>{stock.toLocaleString("ko-KR")} {data.unit}
    {low && <small>{band === "out" ? "품절" : "최소 재고 미만"}{stock < data.minimumQuantity &&
      <> · {(data.minimumQuantity - stock).toLocaleString("ko-KR")} {data.unit} 부족</>}</small>}{!data.active && <small>보관 이력</small>}</span>;
  return <tbody className={"si-stock-row" + (checked ? " is-selected" : "")} data-item-id={row.item.id} data-move-arrived={arrived || undefined}>
    <tr {...drag}>
      {select && <td><div className="si-stock-pick">{grip}<input type="checkbox" checked={checked} onChange={select} disabled={selectionDisabled} aria-label={row.displayName + " 선택"} /></div></td>}
      <StockSheetCells columns={columns} row={row} quantity={quantity} nameContent={<>{title}
        {!columns.some(column => column.key === "location") && <small>{location}</small>}
        {low && onOrder && <button type="button" className="si-stock-order-shortcut" aria-haspopup="dialog" onClick={() => onOrder(row.item.id)}>
          {openOrder ? "진행 중 발주 보기" : "발주 작성"}</button>}</>}/>
    </tr>
    {expanded && <tr id={detailId}><td colSpan={columns.length + Number(!!select)}>
      <div className="si-stock-detail">
        <form id={formId} onSubmit={event => {
          event.preventDefault();
          if (canEdit && !itemChanged && inlineEdit && hasStockEditChanges(inlineEdit.draft, row)) void onSaveItem(inlineEdit.draft);
        }}>
          <dl>{detail.map(([label, value, field]) => {
            const active = editing && field != null && inlineEdit?.field === field;
            return <div key={label}><dt>{label}</dt><dd>
              {active && inlineEdit ? <StockDetailInput edit={inlineEdit} label={label} metadata={snapshot.itemMetadata}
                disabled={!canEdit || itemChanged} onChange={onDraftChange} />
              : editing && field != null ? <button type="button" className="si-stock-edit-value"
                aria-label={label + " 수정"} title={label + " 두 번 눌러 수정"} disabled={!canEdit || itemChanged}
                onDoubleClick={() => onBeginEdit(field)}
                onClick={event => {
                  if (event.detail === 0 || window.matchMedia("(pointer: coarse)").matches) onBeginEdit(field);
                }}>{value}</button> : value}
            </dd></div>;
          })}</dl>
        </form>
        {itemChanged && <p role="alert">다른 곳에서 물품이 수정되었습니다. 편집을 취소하고 최신 정보에서 다시 수정하세요.</p>}
        {!editing && data.notes && <p>{data.notes}</p>}
        {snapshot.stockExpiries && (editing || snapshot.stockExpiries.some(date => date.itemId === row.item.id)) && <StockExpiry snapshot={snapshot} itemId={row.item.id} name={row.displayName} unit={data.unit}
          editing={editing && data.active && snapshot.permissions.write} disabled={!canEdit} onSave={onSaveExpiry} />}
        {(onHistory || onLabels || editing && (canEdit || inlineEdit)) && <div className="si-actions">
          {onLabels && <button type="button" onClick={() => onLabels(row.item.id)}>라벨 출력 목록에 추가</button>}
          {onHistory && <button type="button" onClick={() => onHistory(row.item.id)}>이 물품 입출고 이력</button>}
          {canEdit && data.active && <button type="button" className="si-primary" onClick={() => onRestock(row.item.id)}>이 물품 재입고</button>}
          {editing && <button type="submit" form={formId} className="si-primary"
            disabled={!canEdit || itemChanged || !inlineEdit || !hasStockEditChanges(inlineEdit.draft, row)}>저장</button>}
          {editing && inlineEdit && <button type="button" disabled={!canEdit} onClick={onCancelEdit}>편집 취소</button>}
          {onFormalize && <button type="button" aria-haspopup="dialog" onClick={onFormalize}>정식 등록</button>}
        </div>}
      </div>
    </td></tr>}
  </tbody>;
}

function GroupName({ name, level, edit }: { name: string; level: string; edit?: () => void }) {
  return <><strong title={edit ? "두 번 눌러 이름 수정" : undefined}
    onDoubleClick={edit ? event => { event.preventDefault(); event.stopPropagation(); edit(); } : undefined}>{name}</strong>
    {edit && <button type="button" className="si-stock-rename" aria-label={level + " 이름 수정: " + name}
      title="이름 수정" onClick={event => { event.preventDefault(); event.stopPropagation(); edit(); }}>수정</button>}</>;
}

type StockView = DestinationKind | "all";
const views = { category: "지출분류별", purpose: "용도분류별", location: "보관 위치별", all: "전체 목록" };

export function InventoryStockBrowser({ snapshot, currentSnapshot, initialItemId, onLabels, onSaveItem, onRestock, onHistory, onViewHistory, canEdit, canExport, onOrder, onReceive, onOrganize, editing, onEditingChange, labelIds, onSelectLabel, onPrintSelection }: {
  labelIds: ReadonlySet<string>; onSelectLabel: (id: string, selected: boolean) => void; onPrintSelection: () => void;
  initialItemId?: string; snapshot: InventorySnapshot; currentSnapshot: () => InventorySnapshot | null | undefined; onReceive: () => void; onOrganize: StockOrganize; editing: boolean; onEditingChange: (editing: boolean) => void;
  onOrder?: (itemId: string) => void;
  onViewHistory: (from: string, to: string) => void;
  canExport: () => boolean;
} & StockActions) {
  const [focusedItemId, setFocusedItemId] = useState(initialItemId);
  useEffect(() => {
    if (!focusedItemId) return;
    document.getElementById("si-stock-opened-item")?.focus();
    setFocusedItemId(undefined);
  }, [focusedItemId]);
  const [stockEdit, setStockEdit] = useState<StockEdit | null>(null);
  const savingItem = useRef(false);
  const [extraColumns, setExtraColumns] = useState(false);
  const [labelMode, setLabelMode] = useState(false);
  const selectingLabels = labelMode && !editing;
  const columns = inventorySheetColumns(extraColumns);
  const [search, setSearch] = useState("");
  const closedLeaves = useRef(new Set<string>());
  const [order, setOrder] = useState<StockSort>("registered");
  const [view, setView] = useState<StockView>(initialItemId ? "all" : "category");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [quickOnly, setQuickOnly] = useState(false);
  const hasPurposes = !!snapshot.purposeGroups && !!snapshot.itemPurposes;
  const [purposeEditor, setPurposeEditor] = useState<StockPurposeTarget | null>(null);
  const [scope, setScope] = useState<StockScope>("all");
  const [locationFilter, setLocationFilter] = useState<string | null>(null);
  const [report, setReport] = useState<"locations" | "activity" | null>(null);
  const scoped = scope !== "all" || locationFilter !== null || quickOnly;
  const [revealed, setRevealed] = useState<{ id: string; kind: DestinationKind; value: string; movedItems?: Set<string> } | null>(null);
  const [editor, setEditor] = useState<StockGroupEditorTarget | null>(null);
  const [parentMove, setParentMove] = useState<ParentMoveTarget | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [moveKind, setMoveKind] = useState<DestinationKind>("category");
  const moving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const supported = snapshot.groups != null && snapshot.quarterlyAudits != null;
  const writable = editing && supported && snapshot.permissions.write && canEdit;
  const rows = useMemo(() => inventoryStockRows(snapshot), [snapshot]);
  const openOrders = useMemo(() => new Set(inventoryOrderRows(snapshot)
    .filter(row => row.current && row.remaining > 0).map(row => row.order.itemId)), [snapshot]);
  const query = search.trim().toLocaleLowerCase("ko-KR");
  const searching = query.length > 0;
  const searchIndex = useMemo(() => searching ? rows.map(stockSearchText) : null, [rows, searching]);
  const filtered = useMemo(() => {
    const words = stockSearchWords(query);
    return sortStockItems(rows.filter((row, index) => {
      const { data } = row.item;
      if (!includeInactive && !data.active || quickOnly && !row.quick || !matchesStockScope(row, scope)) return false;
      if (locationFilter !== null && data.location.trim() !== locationFilter) return false;
      return !searchIndex || stockMatchesWords(searchIndex[index], words);
    }), order);
  }, [rows, includeInactive, quickOnly, scope, locationFilter, query, order, searchIndex]);
  const categoryTree = useMemo(() => view === "category" ? stockCategoryTree(filtered, scoped ? [] : (snapshot.groups ?? [])
    .filter(group => group.kind === "category" && searchMatches(group.value, query)).map(group => group.value)) : null, [view, filtered, scoped, query, snapshot.groups]);
  const locations = useMemo(() => {
    if (view !== "location") return [];
    const saved = scoped ? [] : (snapshot.groups ?? [])
      .filter(group => group.kind === "location" && searchMatches(group.value, query)).map(group => group.value);
    const groups = stockLocationGroups(filtered, saved);
    // In the ledger, open a populated location even when an empty shelf sorts first.
    return editing ? groups : groups.sort((a, b) => Number(!a[1].length) - Number(!b[1].length));
  }, [view, filtered, scoped, query, snapshot.groups, editing]);
  const purposeGroups = useMemo(() => view === "purpose" && hasPurposes
    ? stockPurposeGroups(filtered, snapshot.purposeGroups!, !scoped, query) : [],
    [view, hasPurposes, filtered, snapshot.purposeGroups, scoped, query]);
  const firstPurposeId = purposeGroups.find(([, group]) => group.items.length)?.[0] ?? purposeGroups[0]?.[0];
  const purposeNames = useMemo(() => new Map((snapshot.purposeGroups ?? []).map(group => [group.id, group.name])), [snapshot.purposeGroups]);
  const choosingDestination = editing && selection !== null ? moveKind : null;
  const locationNames = useMemo(() => choosingDestination === "location" ? [...new Set([...rows.map(row => row.item.data.location.trim()), ...(snapshot.groups ?? [])
    .filter(group => group.kind === "location").map(group => group.value)])].filter(Boolean).sort((a, b) => a.localeCompare(b, "ko", { numeric: true })) : [],
    [choosingDestination, rows, snapshot.groups]);
  const categories = useMemo(() => choosingDestination === "category" ? sortGroups(stockCategoryDestinations(rows, (snapshot.groups ?? [])
    .filter(group => group.kind === "category").map(group => group.value))) : [], [choosingDestination, rows, snapshot.groups]);
  const stale = !!selection && selection.revision !== snapshot.revision;

  const drag = useStockDrag(writable && !busy && !stale && view !== "all", snapshot.revision, selection, move);

  function clearSelection() {
    setSelection(null); setDestination(null); setFeedback("");
  }
  function select(row: StockItem) {
    if (!writable || busy || stale) return;
    const items = new Map(selection?.items);
    if (items.has(row.item.id)) items.delete(row.item.id);
    else {
      const limit = moveKind === "purpose" ? 500 : 100;
      if (items.size >= limit) { setFeedback("한 번에 최대 " + limit + "종까지 선택할 수 있습니다."); return; }
      items.set(row.item.id, row.item.revision);
    }
    setFeedback("");
    if (!items.size) clearSelection();
    else setSelection({ revision: snapshot.revision, items });
  }
  function changeScreen(next: boolean) {
    if (next === editing) return;
    if (stockEdit?.changed && !window.confirm("저장하지 않은 물품 변경을 취소할까요?")) return;
    setStockEdit(null);
    drag.clear(); clearSelection(); setLabelMode(false); setEditor(null); setParentMove(null); setPurposeEditor(null); onEditingChange(next);
    requestAnimationFrame(() => document.getElementById(next ? "si-edit-stock" : "si-read-stock")?.focus());
  }
  function editItem(row: StockItem, field: StockEditField) {
    if (!editing || !canEdit || !snapshot.permissions.write || savingItem.current) return;
    if (stockEdit?.draft.id === row.item.id) { setStockEdit({ ...stockEdit, field }); return; }
    if (stockEdit?.changed && !window.confirm("이전 물품의 저장하지 않은 변경을 취소할까요?")) return;
    const category = snapshot.itemMetadata.find(metadata => metadata.itemId === row.item.id)?.category ?? "";
    setStockEdit(beginStockEdit(row, category, field));
  }
  async function saveEditedItem(draft: ItemDraft) {
    if (!editing || !canEdit || !snapshot.permissions.write || savingItem.current) return false;
    savingItem.current = true;
    try {
      const saved = await onSaveItem(draft);
      if (saved) setStockEdit(null);
      return saved;
    } finally {
      savingItem.current = false;
    }
  }
  function chooseView(next: StockView) {
    drag.clear(); setView(next); setMoveKind(next === "all" ? "location" : next); setDestination(null);
  }
  function showDashboardItems(next: StockScope, location: string | null = null) {
    setSearch(""); setIncludeInactive(false); setQuickOnly(false); setScope(next); setLocationFilter(location);
    chooseView("all"); setReport(null);
  }
  async function move(source: Selection, kind: DestinationKind, value: string) {
    if (!writable || moving.current) return;
    if (source.revision !== snapshot.revision) {
      setFeedback("공동 원장이 갱신되었습니다. 옮길 물품을 다시 선택하세요."); return;
    }
    if (kind !== "purpose" && source.items.size > 100) {
      setFeedback("지출분류와 보관 위치는 한 번에 100종까지 이동할 수 있습니다."); return;
    }
    const changed = rows.filter(row => {
      if (!source.items.has(row.item.id)) return false;
      if (kind === "purpose") return (row.purposeId ?? "") !== value;
      return (kind === "category" ? categoryForSave(row.category) : row.item.data.location.trim()) !== value;
    });
    if (!changed.length) { setFeedback("이미 이 곳에 있는 물품입니다."); return; }
    moving.current = true; setBusy(true); setFeedback("");
    try {
      const saved = await onOrganize(kind === "purpose" ? {
        type: "assignItemPurpose", id: crypto.randomUUID(), expectedInventoryRevision: source.revision,
        purposeId: value || null, itemIds: changed.map(row => row.item.id),
      } : { type: "moveItems", id: crypto.randomUUID(), kind, value,
        expectedInventoryRevision: source.revision, items: changed.map(row => ({ itemId: row.item.id, expectedItemRevision: source.items.get(row.item.id)! })) });
      if (saved) {
        clearSelection();
        chooseView(kind); setSearch(""); setScope("all"); setLocationFilter(null);
        setRevealed({ kind, value, id: crypto.randomUUID(), movedItems: new Set(changed.map(row => row.item.id)) });
        const targetName = kind === "purpose" ? purposeNames.get(value) || unassignedPurposeLabel : kind === "location" ? value || "기타 위치" : value.split(">").map(part => part.trim()).filter(Boolean).join(" › ") || "미지정 분류";
        setFeedback(`이동 완료 · ${changed.length}종 · ${targetName}`);
      }
    } catch {
      setFeedback("이동 결과를 확인할 수 없습니다. 공동 원장을 확인하세요.");
    } finally {
      moving.current = false; setBusy(false);
    }
  }
  function dropProps(kind: DestinationKind, value: string) {
    return { "data-stock-drop-kind": kind, "data-stock-drop-value": value } as HTMLAttributes<HTMLElement>;
  }
  function chooseMove(source: Selection) {
    setSelection(source);
    requestAnimationFrame(() => document.getElementById("si-stock-move-destination")?.focus());
  }
  const rowList = (items: StockItem[], group: string = inventoryTabNames.stock) => <InventoryLedgerPage
    key={JSON.stringify([query, order, view, scope, locationFilter, includeInactive, quickOnly, revealed?.id])}
    title={group} items={items} focusItem={focusedItemId} movedItems={revealed?.movedItems} expanded={extraColumns}
    headings={<>
      {(selectingLabels || editing && supported && snapshot.permissions.write) && <th scope="col">선택</th>}
      <StockSheetHeadings columns={columns} />
    </>} renderRow={row => <StockItemRow key={row.item.id} row={row} snapshot={snapshot} editing={editing} onSaveExpiry={onOrganize} columns={columns}
    initiallyFocused={row.item.id === focusedItemId} onLabels={editing ? undefined : onLabels}
    canEdit={editing && canEdit} inlineEdit={stockEdit?.draft.id === row.item.id ? stockEdit : null}
    onBeginEdit={field => editItem(row, field)} onDraftChange={draft => {
      setStockEdit(active => active?.draft.id === draft.id ? { ...active, draft, changed: true } : active);
    }} onCancelEdit={() => setStockEdit(null)} onSaveItem={saveEditedItem}
    onRestock={onRestock} onHistory={editing ? undefined : onHistory}
    onFormalize={row.quick && writable && hasPurposes ? () => setPurposeEditor({ action: "formalize", revision: snapshot.revision, row }) : undefined}
    openOrder={openOrders.has(row.item.id)}
    onOrder={!editing && (openOrders.has(row.item.id) || canEdit && snapshot.reorderIntents && snapshot.itemNumbers) ? onOrder : undefined}
    select={selectingLabels ? () => onSelectLabel(row.item.id, !labelIds.has(row.item.id)) :
      editing && supported && snapshot.permissions.write ? () => select(row) : undefined}
    selectionDisabled={selectingLabels ? !onLabels : !writable || busy || stale}
    checked={selectingLabels ? labelIds.has(row.item.id) : editing && (selection?.items.has(row.item.id) ?? false)}
    drag={drag.rowProps(row)} grip={drag.grip(row, chooseMove)} arrived={!!revealed?.movedItems?.has(row.item.id)} />} />;
  function categoryName(path: InventoryCategoryPath, level: CategoryLevel) {
    const label = levelLabels[level];
    const child = level === "gwan" ? "hang" : level === "hang" ? "mok" : null;
    return <><GroupName level={label} name={path[level] || label + " 미지정"} edit={writable ? () => {
      setEditor({ action: "rename", kind: "category", level, path: categoryPrefix(path, level),
        count: rows.filter(row => belongsToCategory(row.category, path, level)).length, revision: snapshot.revision });
    } : undefined} />
      {child && writable && <button type="button" className="si-stock-rename"
        aria-label={(path[level] || label + " 미지정") + " 하위 " + levelLabels[child] + " 추가"}
        onClick={event => { event.preventDefault(); event.stopPropagation(); setEditor({
          action: "create", kind: "category", level: child, path: categoryPrefix(path, level), revision: snapshot.revision }); }}>
        {levelLabels[child]} 추가</button>}
      {writable && snapshot.canMoveCategoryGroup && level !== "gwan" && path[level] &&
        <button type="button" className="si-stock-rename" aria-label={path[level] + " 상위 분류 변경"} onClick={event => {
          event.preventDefault(); event.stopPropagation();
          setParentMove({ level, path: categoryPrefix(path, level), revision: snapshot.revision,
            count: rows.filter(row => belongsToCategory(row.category, path, level)).length });
        }}>상위 변경</button>}</>;
  }
  const revealedPath = revealed?.kind === "category" ? parseInventoryCategory(revealed.value) : null;
  const hasGroups = Boolean(categoryTree?.size || locations.length || purposeGroups.length);
  const groupPageKey = JSON.stringify([query, scope, quickOnly, locationFilter, revealed?.id]);
  const smallResult = filtered.length <= 100;
  const expandMatches = Boolean(query) && smallResult;
  function exportStock() {
    if (!canExport()) return;
    let items = filtered;
    if (categoryTree) items = categoryRowsInDisplayOrder(categoryTree);
    else if (view === "location") items = locations.flatMap(([, members]) => members);
    else if (view === "purpose") items = purposeGroups.flatMap(([, group]) => group.items);
    downloadInventoryCsv(inventoryTabNames.stock + "_" + stockDate.format(new Date()) + ".csv", stockExportRows(items, hasPurposes));
  }
  return <section className="si-stock-browser" aria-labelledby="si-stock-title">
    <header className="si-stock-heading"><h2 id="si-stock-title" tabIndex={-1}>{inventoryTabNames.stock}{editing && " 수정"}</h2><span role="status">{filtered.length.toLocaleString("ko-KR")}종</span>
      <div className="si-stock-group-actions">
        {!editing && <button type="button" aria-pressed={labelMode} disabled={!onLabels}
          onClick={() => setLabelMode(!labelMode)}>라벨 선택</button>}
        {selectingLabels && <button type="button" className="si-primary" disabled={!onLabels || !labelIds.size}
          onClick={onPrintSelection}>선택 {labelIds.size}종 인쇄</button>}

        {!editing && <button type="button" disabled={!filtered.length} onClick={exportStock}>재고 목록 CSV</button>}
        {!editing && <button type="button" aria-haspopup="dialog" onClick={() => setReport("locations")}>보관 위치 요약</button>}
        {!editing && <button type="button" aria-haspopup="dialog" onClick={() => setReport("activity")}>입출고 추이</button>}

        {writable && <>
        <button type="button" onClick={() => setEditor({ action: "create", kind: "category", level: "gwan", path: emptyCategory(), revision: snapshot.revision })}>관 추가</button>
        <button type="button" onClick={() => setEditor({ action: "create", kind: "location", value: "", revision: snapshot.revision })}>위치 추가</button>
        {hasPurposes && <button type="button" aria-haspopup="dialog" onClick={() => setPurposeEditor({ action: "create", revision: snapshot.revision })}>용도분류 추가</button>}</>}

      </div>
    </header>
    <div className="si-ledger-tabs" role="tablist" aria-label={inventoryTabNames.stock + " 모드"}>
      {([false, true] as const).filter(edit => !edit || snapshot.permissions.write).map(edit =>
        <button key={String(edit)} type="button" role="tab" id={edit ? "si-edit-stock" : "si-read-stock"}
          aria-selected={editing === edit} aria-controls="si-stock-mode-panel" tabIndex={editing === edit ? 0 : -1}
          disabled={busy || (edit && !canEdit)} onClick={() => { if (edit !== editing) changeScreen(edit); }}
          onKeyDown={event => {
            if ((!snapshot.permissions.write || !canEdit || busy) || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            changeScreen(event.key === "Home" ? false : event.key === "End" ? true : !editing);
          }}>{edit ? "수정" : "조회"}</button>)}
    </div>
    <div role="tabpanel" id="si-stock-mode-panel" aria-labelledby={editing ? "si-edit-stock" : "si-read-stock"}>
    {!editing && report === "activity" && <StockActivityDialog transactions={snapshot.transactions} onClose={() => setReport(null)}
      onViewHistory={(from, to) => { setReport(null); onViewHistory(from, to); }} />}
    {!editing && <StockDashboard rows={rows} selected={includeInactive || locationFilter !== null || quickOnly ? null : scope}
      onMetric={next => showDashboardItems(next)} showLocations={report === "locations"} onCloseLocations={() => setReport(null)}
      onLocation={location => showDashboardItems("all", location)} />}
    {editing && <p className="si-stock-edit-help">물품 이름을 눌러 상세를 열고, 밑줄이 있는 값을 두 번 눌러 수정한 뒤 저장하세요.</p>}
    {editing && supported && <p className="si-stock-edit-help">{view === "all" ? "옮길 물품을 체크하고 목적지를 선택하세요." : "손잡이를 끌거나 눌러 옮길 곳을 선택하세요. 여러 물품은 체크한 뒤 함께 옮길 수 있습니다."}</p>}
    <div className="si-stock-filters">
      <label className="si-field"><span>물품 찾기</span><input id="si-stock-search" type="search" placeholder="물품명·고유번호·규격·분류·위치" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label className="si-field"><span>정렬</span><select id="si-stock-order" value={order} onChange={event => setOrder(event.target.value as StockSort)}>
        {Object.entries(stockSortOptions).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
    </div>
    <div className="si-stock-viewbar">
      <div className="si-stock-views" role="group" aria-label="재고 보기 방식">
        {(Object.keys(views) as StockView[]).filter(key => key !== "purpose" || hasPurposes).map(key => <button type="button" key={key} aria-pressed={view === key} onClick={() => chooseView(key)}>{views[key]}</button>)}
      </div>
      <button type="button" className="si-sheet-columns" aria-expanded={extraColumns}
        onClick={() => setExtraColumns(!extraColumns)}>상세 열 {extraColumns ? "숨기기" : "보기"}</button>
      {hasPurposes && <label><input type="checkbox" checked={quickOnly} onChange={event => setQuickOnly(event.target.checked)} /> 간단 등록만</label>}
      <label><input type="checkbox" checked={scope === "shortage"} onChange={event => setScope(event.target.checked ? "shortage" : "all")} /> 재고 부족만</label>
      <label><input type="checkbox" checked={scope === "all" && includeInactive} disabled={scope !== "all"} onChange={event => setIncludeInactive(event.target.checked)} /> 보관 이력 포함</label>
    </div>
    {scoped && <div className="si-stock-applied">
      <span>{[quickOnly ? "간단 등록" : "", scope !== "all" ? stockScopeLabels[scope] : "", locationFilter === null ? "" : "보관 위치 · " + (locationFilter || "기타 위치")].filter(Boolean).join(" · ")}</span>
      <button type="button" onClick={() => { setScope("all"); setQuickOnly(false); setLocationFilter(null); }}>조건 해제</button>
    </div>}
    {editing && editor && <StockGroupEditor key={JSON.stringify(editor)} target={editor} snapshot={snapshot} disabled={!writable}
      onClose={() => setEditor(current => current === editor ? null : current)}
      onSave={async command => {
        const saved = await onOrganize(command);
        if (saved && (command.type === "createGroup" || command.type === "renameGroup")) {
          chooseView(command.kind); setSearch(""); setScope("all"); setLocationFilter(null);
          setRevealed({ id: command.id, kind: command.kind, value: command.type === "createGroup" ? command.value : command.newValue });
        }
        return saved;
      }} />}
    {editing && hasPurposes && purposeEditor && <StockPurposeEditor target={purposeEditor} snapshot={snapshot} disabled={!writable}
      onClose={() => setPurposeEditor(null)} onSave={async command => {
        if (!await onOrganize(command)) return false;
        clearSelection();
        if (command.type === "createPurposeGroup") {
          chooseView("purpose"); setSearch(""); setScope("all"); setLocationFilter(null); setQuickOnly(false);
          setRevealed({ id: command.id, kind: "purpose", value: command.id });
          const latest = currentSnapshot();
          // This single revision only created an empty group. Preserve the reviewed selection.
          if (selection?.revision === command.expectedInventoryRevision && latest?.revision === selection.revision + 1 &&
            latest.purposeGroups?.some(group => group.id === command.id)) {
            setSelection({ revision: latest.revision, items: selection.items }); setDestination(command.id);
            setFeedback(command.name + " 용도분류를 추가했습니다. 선택한 물품의 용도를 지정하세요.");
          } else setFeedback(command.name + " 용도분류를 추가했습니다. 물품을 선택해 용도를 지정하세요.");
        } else if (command.type === "formalizeQuickItem") setFeedback("물품을 정식 등록했습니다.");
        return true;
      }} />}
    {editing && parentMove && <StockParentEditor target={parentMove} snapshot={snapshot} disabled={!writable} onClose={() => setParentMove(null)}
      onSave={async command => {
        if (command.type !== "moveCategoryGroup" || !await onOrganize(command)) return false;
        clearSelection(); chooseView("category"); setSearch(""); setScope("all"); setLocationFilter(null);
        setRevealed({ kind: "category", value: command.newValue, id: command.id });
        setFeedback("분류를 옮겼습니다. 변경 후 · " + command.newValue);
        return true;
      }} />}
    {editing && selection && <div className="si-stock-bulk" aria-label="선택 물품 이동">
      <strong>선택 {selection.items.size}종</strong>
      <label className="si-field"><span id="si-stock-move-kind-label">이동 기준</span>
        <select aria-labelledby="si-stock-move-kind-label" value={moveKind} disabled={!writable || busy || stale} onChange={event => { setMoveKind(event.target.value as DestinationKind); setDestination(null); }}>
          <option value="category">지출분류</option>{hasPurposes && <option value="purpose">용도분류</option>}<option value="location">보관 위치</option>
        </select></label>
      <label className="si-field"><span id="si-stock-destination-label">{moveKind === "purpose" ? "지정할 용도분류" : moveKind === "location" ? "옮길 보관 위치" : "옮길 분류"}</span>
        <select aria-labelledby="si-stock-destination-label" id="si-stock-move-destination" disabled={!writable || busy || stale} value={destination == null ? "" : JSON.stringify(destination)}
          onChange={event => setDestination(event.target.value ? JSON.parse(event.target.value) as string : null)}>
          <option value="">목적지 선택</option>
          {moveKind === "purpose" ? <><option value={JSON.stringify("")}>{unassignedPurposeLabel}</option>
            {(snapshot.purposeGroups ?? []).map(group => <option key={group.id} value={JSON.stringify(group.id)}>{group.name}</option>)}</>
            : moveKind === "location" ? ["", ...locationNames].map(name => <option key={name} value={JSON.stringify(name)}>{name || "기타 위치"}</option>)
            : categories.map(([value, label]) => <option value={JSON.stringify(value)} key={value}>{label}</option>)}
        </select></label>
      <button className="si-primary" type="button" onClick={() => destination !== null && void move(selection, moveKind, destination)} disabled={!writable || busy || stale || destination == null}>{moveKind === "purpose" ? "용도 지정" : moveKind === "category" ? "분류 이동" : "위치 이동"}</button>
      <button type="button" onClick={clearSelection} disabled={busy}>선택 해제</button>
      {stale && !busy && <p role="alert">공동 원장이 갱신되었습니다. 선택을 해제한 뒤 옮길 물품을 다시 확인하세요.</p>}
    </div>}
    <div ref={drag.preview} className="si-stock-drag-preview" aria-hidden="true" hidden><span /></div>
    {editing && feedback && <p className="si-stock-move-message" role="status">{feedback}</p>}
    {(hasGroups || filtered.length > 0) && <div className="si-stock-list" {...drag.listProps}>

      {view === "all" && rowList(filtered)}
      {view === "purpose" && <InventoryGroupPage key={groupPageKey} groups={purposeGroups} title="용도분류" reveal={revealed?.kind === "purpose" ? revealed.value : undefined}>
        {([id, group], index) => <StockDisclosure key={JSON.stringify([query, id])} className="si-stock-location si-stock-purpose"
          reveal={revealed?.kind === "purpose" && revealed.value === id ? revealed.id : undefined}
          containerProps={dropProps("purpose", id)} initialOpen={expandMatches || id === firstPurposeId || index === 0 && !!group.items.length}
          summary={<><strong>{group.name}</strong><span>{group.items.length}종</span></>}>
          {() => group.items.length ? rowList(group.items, group.name) : <p className="si-stock-empty-group">이 용도로 지정한 물품이 없습니다.</p>}
        </StockDisclosure>}</InventoryGroupPage>}
      {view === "location" && <InventoryGroupPage key={groupPageKey} groups={locations} title="보관 위치" reveal={revealed?.kind === "location" ? revealed.value : undefined}>
        {([name, items], index) => <StockDisclosure key={JSON.stringify([query, name])}
        className="si-stock-location" reveal={revealed?.kind === "location" && revealed.value === name ? revealed.id : undefined} containerProps={dropProps("location", name)} initialOpen={expandMatches || index === 0}
        summary={<><small>위치</small><GroupName level="위치" name={name || "기타 위치"} edit={writable ? () => setEditor({
          action: "rename", kind: "location", value: name, revision: snapshot.revision,
          count: rows.filter(row => row.item.data.location.trim() === name).length,
        }) : undefined} /><span>{items.length}종</span></>}>
        {() => items.length ? rowList(items, name || "기타 위치") : <p className="si-stock-empty-group">보관 중인 물품이 없습니다.</p>}
      </StockDisclosure>}</InventoryGroupPage>}
      {categoryTree && <InventoryGroupPage key={groupPageKey} groups={sortGroups(categoryTree)} title="관" reveal={revealedPath?.gwan}>
        {([gwan, g], index) =>
        <StockDisclosure className="si-stock-gwan" reveal={revealedPath?.gwan === gwan ? revealed?.id : undefined} key={JSON.stringify([query, gwan])} containerProps={dropProps("category", categoryForSave({ gwan, hang: "", mok: "" }))} initialOpen={expandMatches || index === 0}
          summary={<><small>관</small>{categoryName({ ...emptyCategory(), gwan }, "gwan")}<span>{g.count}종</span></>}>
          {() => !g.children.size ? <p className="si-stock-empty-group">분류된 물품이 없습니다.</p> :
          <InventoryGroupPage groups={sortGroups(g.children)} title={(gwan || "관 미지정") + " 하위 항"} reveal={revealedPath?.gwan === gwan ? revealedPath.hang : undefined}>
          {([hang, h], index) =>
            <StockDisclosure className="si-stock-hang" reveal={revealedPath?.gwan === gwan && revealedPath.hang === hang ? revealed?.id : undefined} key={hang} containerProps={dropProps("category", categoryForSave({ gwan, hang, mok: "" }))} initialOpen={expandMatches || index === 0}
              summary={<><small>항</small>{categoryName({ gwan, hang, mok: "" }, "hang")}<span>{h.count}종</span></>}>
              {() => !h.children.size ? <p className="si-stock-empty-group">분류된 물품이 없습니다.</p> :
              <InventoryGroupPage groups={sortGroups(h.children)} title={(hang || "항 미지정") + " 하위 목"} reveal={revealedPath?.gwan === gwan && revealedPath.hang === hang ? revealedPath.mok : undefined}>
              {([mok, m], index) => {
                const path = { gwan, hang, mok };
                const value = categoryForSave(path);
                const showDestination = revealed?.kind === "category" && revealed.value === value;
                return <StockDisclosure key={mok} className="si-stock-leaf" initialOpen={expandMatches || !closedLeaves.current.has(value) && (smallResult || index === 0)}
                  reveal={showDestination ? revealed.id : undefined} containerProps={dropProps("category", value)}
                  onOpenChange={open => {
                    if (query) return;
                    if (open) closedLeaves.current.delete(value);
                    else {
                      closedLeaves.current.add(value);
                      if (showDestination) setRevealed(null);
                    }
                  }}
                  summary={<><small>목</small>{categoryName(path, "mok")}<span>{m.count}종</span></>}>
                  {() => m.items.length ? rowList(m.items, [gwan, hang, mok].filter(Boolean).join(" › ") || "미지정 분류") : <p className="si-stock-empty-group">분류된 물품이 없습니다.</p>}
                </StockDisclosure>;
              }}</InventoryGroupPage>}
            </StockDisclosure>}</InventoryGroupPage>}
        </StockDisclosure>}</InventoryGroupPage>}
    </div>}
    {!filtered.length && (!hasGroups || !rows.length) && <div className="si-empty">
      <strong>{rows.length ? "조건에 맞는 물품이 없습니다." : "등록된 물품이 없습니다."}</strong>
      {rows.length > 0
        ? <button type="button" onClick={() => { setSearch(""); setScope("all"); setLocationFilter(null); setIncludeInactive(true); setQuickOnly(false); }}>전체 물품 보기</button>
        : editing && canEdit && <button type="button" onClick={onReceive}>첫 입고 등록</button>}
    </div>}
    </div>
  </section>;
}
