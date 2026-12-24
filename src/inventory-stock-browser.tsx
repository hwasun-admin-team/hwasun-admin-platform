import { useEffect, useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { StatusToast, useResultNotice } from "./status-toast-view";
import { seoulToday } from "./directory-presentation";
import { longOutOfStock, stockArchiveDays } from "./inventory-stock-archive";
import { StockDestination } from "./inventory-stock-choice";
import { maxLedgerDispatchLines } from "./inventory-ledger-dispatch";
import { InventoryGroupPage, InventoryLedgerPage } from "./inventory-ledger-page";
import { useStockDrag, type StockMoveKind as DestinationKind, type StockSelection as Selection } from "./inventory-stock-drag";
import { categoryForSave, inventoryStockBand, inventoryStockRows, parseInventoryCategory, sortStockItems, stockSortOptions, type InventoryCategoryPath, type StockItem, type StockSort } from "./inventory-stock-model";
import { belongsToCategory, categoryPrefix, categoryRowsInDisplayOrder, emptyCategory, levelLabels, searchMatches, sortGroups, stockSearchText, stockSearchWords, stockMatchesWords, stockCategoryDestinations, stockCategoryTree, stockLocationGroups, stockPurposeGroups, unassignedPurposeLabel, type CategoryLevel } from "./inventory-stock-groups";
import { inventoryTabNames } from "./inventory-workflow";
import { stockDate, stockExportRows } from "./inventory-stock-export";
import { downloadInventoryCsv } from "./inventory-csv";
import { matchesStockScope, StockActivityDialog, StockDashboard, stockScopeLabels, type StockScope } from "./inventory-stock-dashboard";
import { inventoryOrderRows } from "./inventory-orders";
import { inventorySheetLabels, type InventorySheetColumnKey } from "./inventory-sheet-columns";
import { StockSheetCells } from "./inventory-stock-sheet";
import { StockGroupEditor, StockParentEditor, type ParentMoveTarget, type StockGroupEditorTarget, type StockOrganize } from "./inventory-stock-group-editor";
import { StockPurposeEditor, type StockPurposeTarget } from "./inventory-stock-purpose-editor";
import { StockItemDetails, type ItemEditor, type SaveStockItem } from "./inventory-stock-item-form";
import { StockLookupDialog, type StockCodeLookup } from "./inventory-stock-lookup";
import { canRestoreStock, InventoryTrashDialog, trashLimit, type TrashTarget } from "./inventory-trash";
import type { ChangeAlert } from "./inventory-alert-trash";
import { WorkflowActionIcon } from "./workflow-action-button";
import type { SaveStockPrice } from "./inventory-stock-price";
import { StockExpiry, type SaveStockExpiry } from "./inventory-stock-expiry";
import type { OpsRecord } from "./operations-types";
import type { InventorySnapshot } from "./smart-inventory-types";
import "./inventory-stock-browser.css";
import "./inventory-stock-columns.css";

export type { StockOrganizeCommand } from "./inventory-stock-group-editor";

// Keep the same five leading columns when the ledger expands. Receipt and audit sheets use their own order.
const stockBasicKeys: InventorySheetColumnKey[] = ["serial", "name", "spec", "quantity", "location"];
const stockDetailedKeys: InventorySheetColumnKey[] = [...stockBasicKeys, "unitPrice", "amount", "productCode", "category"];
function stockLedgerColumns(expanded: boolean) {
  const cells = (expanded ? stockDetailedKeys : stockBasicKeys).map(key => ({ key, label: inventorySheetLabels[key] }));
  return { cells, expanded, count: cells.length + Number(expanded) };
}
const basicColumns = stockLedgerColumns(false);
const detailedColumns = stockLedgerColumns(true);
type LedgerColumns = ReturnType<typeof stockLedgerColumns>;

function StockLedgerHeadings({ columns }: { columns: LedgerColumns }) {
  return <>
    {columns.cells.map(({ key, label }) => <th key={key} scope="col" data-sheet-column={key}>
      {key === "location" ? "위치" : key === "category" ? "지출분류" : label}
    </th>)}
    {columns.expanded && <th scope="col" data-sheet-column="purpose">용도분류</th>}
  </>;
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

const labelPreviewId = (id: string) => "si-stock-preview-" + id;

type StockActions = {
  onEdit: (item: OpsRecord<"item">) => void;
  onRestock?: (id: string) => void;
  onHistory?: (id: string) => void;
  onLabels?: (id?: string) => void;
  canEdit: boolean;
};

function StockItemRow({ row, archivedSince, quickRestock, snapshot, editing, itemEditor, savePrice, onSaveExpiry, columns, initiallyFocused, onEdit, onRestock, onHistory, onLabels, canEdit, onFormalize, onOrder, openOrder, onDispatch, onReviewLabel, select, selectionLabel, checked, selectionDisabled, drag, grip, arrived }: {
  archivedSince?: string; quickRestock?: () => void;
  itemEditor?: ItemEditor; savePrice?: SaveStockPrice;
  row: StockItem; snapshot: InventorySnapshot; editing: boolean; onSaveExpiry: SaveStockExpiry; columns: LedgerColumns; initiallyFocused: boolean; select?: () => void; selectionLabel?: string; checked: boolean; selectionDisabled: boolean; drag?: HTMLAttributes<HTMLElement>; grip?: ReactNode; arrived: boolean;
  onOrder?: (itemId: string) => void; openOrder: boolean; onFormalize?: () => void; onDispatch?: () => void;
  onReviewLabel?: () => void;
} & StockActions) {
  const { item: { data }, stock } = row;
  const band = inventoryStockBand(stock, data.minimumQuantity);
  const low = data.active && band !== "sufficient";
  const [expanded, setExpanded] = useState(initiallyFocused);
  const priceEditor = itemEditor && savePrice && snapshot.lineCorrections && data.active
    ? { snapshot, disabled: itemEditor.disabled, save: savePrice } : undefined;
  const detailId = "si-stock-detail-" + row.item.id;
  const title = <details className="si-stock-item" open={expanded}
    onToggle={event => { if (event.target === event.currentTarget) setExpanded(event.currentTarget.open); }}>
    <summary {...drag} id={initiallyFocused ? "si-stock-opened-item" : undefined} aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}
      onClick={event => { if (select && !selectionDisabled && (event.ctrlKey || event.metaKey)) { event.preventDefault(); select(); } }}>
      <strong>{row.displayName}</strong>{row.quick && <span className="si-stock-quick-badge">간단</span>}
    </summary>
  </details>;
  const quantity = <span className={low ? "si-stock-item-qty is-low" : "si-stock-item-qty"}>{stock.toLocaleString("ko-KR")} {data.unit}
    {low && <small>{band === "out" ? "품절" : "최소 수량 미만"}{stock < data.minimumQuantity &&
      <> · {(data.minimumQuantity - stock).toLocaleString("ko-KR")} {data.unit} 부족</>}</small>}{!data.active && <small>보관 이력</small>}</span>;
  const selectionInput = select && <input type="checkbox" checked={checked} onChange={select} disabled={selectionDisabled}
    aria-label={selectionLabel ?? row.displayName + " 선택"} />;
  return <tbody className={"si-stock-row" + (checked ? " is-selected" : "")} data-item-id={row.item.id} data-move-arrived={arrived || undefined}>
    <tr {...drag}>
      {select && <td><div className="si-stock-pick">{grip}{selectionLabel
        ? <label className="si-stock-dispatch-check">{selectionInput}</label> : selectionInput}</div></td>}
      <StockSheetCells columns={columns.cells} row={row} quantity={quantity}
        priceEditor={priceEditor}
        nameContent={<>{title}
        {archivedSince && <small className="si-archive-since">{archivedSince}부터 품절</small>}
        {quickRestock && <button type="button" className="si-stock-order-shortcut" onClick={quickRestock}>재입고</button>}
        {low && onOrder && <button type="button" className="si-stock-order-shortcut" aria-haspopup="dialog" onClick={() => onOrder(row.item.id)}>
          {openOrder ? "진행 중 발주 보기" : "발주 작성"}</button>}</>}/>
      {columns.expanded && <td data-sheet-column="purpose">{row.purposeName || "미지정"}</td>}
    </tr>
    {expanded && <tr id={detailId}><td colSpan={columns.count + Number(!!select)}>
      <div className="si-stock-detail">
        {(onDispatch || onReviewLabel) && <div className="si-actions si-stock-row-actions" role="group" aria-label={row.displayName}>
          {onDispatch && <button type="button" className="si-primary" onClick={onDispatch}>배부 입력</button>}
          {onReviewLabel && <button type="button" id={labelPreviewId(row.item.id)} aria-haspopup="dialog" onClick={onReviewLabel}>라벨 확인</button>}
        </div>}
        <StockItemDetails row={row} snapshot={snapshot} editor={itemEditor} priceEditor={priceEditor} />
        {snapshot.stockExpiries && (editing || snapshot.stockExpiries.some(date => date.itemId === row.item.id)) && <StockExpiry snapshot={snapshot} itemId={row.item.id} name={row.displayName} unit={data.unit}
          editing={editing && data.active && snapshot.permissions.write} disabled={!canEdit} onSave={onSaveExpiry} />}
        {(onHistory || onLabels || canEdit) && <div className="si-actions">
          {onLabels && <button type="button" onClick={() => onLabels(row.item.id)}>라벨 출력 목록에 추가</button>}
          {onHistory && <button type="button" onClick={() => onHistory(row.item.id)}>이 물품 입출고 이력</button>}
          {canEdit && data.active && onRestock && <button type="button" className="si-primary" onClick={() => onRestock(row.item.id)}>이 물품 재입고</button>}
          {canEdit && <button type="button" onClick={() => onEdit(row.item)}>물품 정보 수정</button>}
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
export type DispatchSourceView = {
  search: string; order: StockSort; view: StockView; showFilters: boolean; missing: DestinationKind | "";
  includeInactive: boolean; quickOnly: boolean; scope: StockScope; locationFilter: string | null;
  extraColumns: boolean; focusId: string;
};
const views = { all: "전체 목록", category: "지출분류별", purpose: "용도분류별", location: "보관 위치별" };
const missingFields = { category: "지출분류", purpose: "용도분류", location: "보관 위치" };
function missingFrom(row: StockItem, field: DestinationKind) {
  if (field === "category") return !row.category.gwan || !row.category.hang || !row.category.mok;
  return field === "purpose" ? !row.purposeId : !row.item.data.location.trim();
}
function savedView(key: string, hasPurposes: boolean): StockView {
  try {
    const mode = localStorage.getItem(key);
    if (mode === "location" || mode === "category" || (mode === "purpose" && hasPurposes)) return mode;
  } catch { /* Storage may be disabled on a shared device. */ }
  return "all";
}

function useLedgerDate() {
  const [today, setToday] = useState(() => seoulToday());
  useEffect(() => {
    const refresh = () => setToday(seoulToday());
    const midnight = Date.parse(today + "T00:00:00+09:00") + 86_400_000;
    const timer = window.setTimeout(refresh, Math.max(0, midnight - Date.now()) + 100);
    window.addEventListener("focus", refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", refresh); };
  }, [today]);
  return today;
}

function StockMore({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return <div className="si-stock-more" ref={container}
    onKeyDown={e => { if (open && e.key === "Escape") { e.stopPropagation(); close(); } }}>
    <button type="button" ref={trigger} id="si-stock-more" aria-expanded={open}
      aria-controls="si-stock-more-options" onClick={() => setOpen(!open)}>더보기</button>
    <div id="si-stock-more-options" role="group" aria-label="물품 대장 도구" hidden={!open}
      onClick={event => { if ((event.target as Element).closest("button")) close(); }}>
      {children}
    </div>
  </div>;
}
const availableForDispatch = (row?: StockItem) => !!row && row.item.data.active && row.stock > 0;

export function InventoryStockBrowser({ snapshot, currentSnapshot, lookupCode, saveStockItem, saveStockPrice, initialItemId, initialDispatch, resume, onLabels, onEdit, onRestock, onHistory, onViewHistory, canEdit, canExport, onOrder, onReceive, onDispatch, onOrganize, onAlertChange, editing, onEditingChange, labelIds, onSelectLabel, renderLabelReview }: {
  onAlertChange?: ChangeAlert;
  lookupCode?: StockCodeLookup;
  saveStockItem?: SaveStockItem; saveStockPrice?: SaveStockPrice;
  labelIds: ReadonlySet<string>; onSelectLabel: (id: string, selected: boolean) => void;
  renderLabelReview: (rows: StockItem[], onClose: () => void, singleId?: string) => ReactNode;
  initialItemId?: string; snapshot: InventorySnapshot; currentSnapshot: () => InventorySnapshot | null | undefined; onReceive?: () => void; onOrganize: StockOrganize; editing: boolean; onEditingChange: (editing: boolean) => void;
  onOrder?: (itemId: string) => void;
  onDispatch?: (itemIds: string[], source: DispatchSourceView) => void;
  resume?: { source?: DispatchSourceView; lines: number; ids: ReadonlySet<string>; onContinue: () => void };
  initialDispatch?: boolean;
  onViewHistory: (from: string, to: string) => void;
  canExport: () => boolean;
} & StockActions) {
  const source = resume?.source;
  const [focusedItemId, setFocusedItemId] = useState(initialItemId);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const panel = document.getElementById("si-panel-stock");
      if (!source) {
        // Reveal the first result only on a fresh phone entry, keeping the work tabs in reach.
        const first = panel?.querySelector(".si-stock-item > summary");
        if (!initialItemId && first && window.innerWidth <= 640 && first.getBoundingClientRect().bottom > window.innerHeight - 68) {
          panel?.closest(".si-desk-layout")?.querySelector(".si-tabs")?.scrollIntoView({ block: "start" });
        }
        return;
      }
      const row = document.querySelector<HTMLElement>(`#si-panel-stock tbody[data-item-id="${CSS.escape(source.focusId)}"] .si-stock-item > summary`);
      const target = row || document.getElementById("si-stock-search");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [source, initialItemId]);
  useEffect(() => {
    if (!focusedItemId) return;
    const target = document.getElementById("si-stock-opened-item");
    target?.focus({ preventScroll: true });
    // Fit the item name, balance and location above the mobile navigation.
    target?.scrollIntoView({ block: "center", inline: "nearest" });
    setFocusedItemId(undefined);
  }, [focusedItemId]);
  const [extraColumns, setExtraColumns] = useState(source?.extraColumns ?? false);
  const [selectionMode, setSelectionMode] = useState<"label" | "dispatch" | null>(initialDispatch && onDispatch ? "dispatch" : null);
  const [dispatchIds, setDispatchIds] = useState<Set<string>>(() => new Set());
  const [dispatchMessage, setDispatchMessage] = useState("");
  const selectingLabels = selectionMode === "label" && !editing;
  // A single-row preview must never add to or consume the shared label selection.
  const [reviewingLabels, setReviewingLabels] = useState<"selection" | { itemId: string } | null>(null);
  const labelTrigger = useRef<HTMLButtonElement>(null);
  const labelFinish = useRef<HTMLButtonElement>(null);
  function closeLabelReview() {
    setReviewingLabels(null);
    // Printing can remount the row action. Removing the last selection disables the toolbar action.
    requestAnimationFrame(() => {
      const trigger = reviewingLabels && reviewingLabels !== "selection"
        ? document.getElementById(labelPreviewId(reviewingLabels.itemId)) : labelTrigger.current;
      const target = trigger instanceof HTMLButtonElement && !trigger.disabled ? trigger
        : labelFinish.current ?? document.getElementById("si-stock-search");
      target?.focus({ preventScroll: true });
    });
  }
  const selectingDispatch = selectionMode === "dispatch" && !editing && !!onDispatch;
  const dispatchLimit = snapshot.dispatchBatch ? maxLedgerDispatchLines : 1;
  const columns = extraColumns ? detailedColumns : basicColumns;
  const [search, setSearch] = useState(source?.search ?? "");
  const closedLeaves = useRef(new Set<string>());
  const [order, setOrder] = useState<StockSort>(source?.order ?? "registered");
  const viewKey = "hwasun.stock.view." + snapshot.projectId + "." + snapshot.actorId;
  const hasPurposes = !!snapshot.purposeGroups && !!snapshot.itemPurposes;
  const [view, setView] = useState<StockView>(() => {
    if (source) return source.view === "purpose" && !hasPurposes ? "all" : source.view;
    return initialItemId || initialDispatch ? "all" : savedView(viewKey, hasPurposes);
  });
  const [showFilters, setShowFilters] = useState(source?.showFilters ?? false);
  const [missing, setMissing] = useState<DestinationKind | "">(source?.missing ?? "");
  const [includeInactive, setIncludeInactive] = useState(source?.includeInactive ?? false);
  const [quickOnly, setQuickOnly] = useState(source?.quickOnly ?? false);
  const [purposeEditor, setPurposeEditor] = useState<StockPurposeTarget | null>(null);
  const [scope, setScope] = useState<StockScope>(source?.scope ?? "all");
  const [locationFilter, setLocationFilter] = useState<string | null>(source?.locationFilter ?? null);
  const [report, setReport] = useState<"locations" | "activity" | "lookup" | null>(null);
  const scoped = scope !== "all" || locationFilter !== null || quickOnly || !!missing;
  const filterCount = Number(quickOnly) + Number(includeInactive) + Number(scope === "shortage");
  const [revealed, setRevealed] = useState<{ id: string; kind: DestinationKind; value: string; movedItems?: Set<string> } | null>(null);
  const [editor, setEditor] = useState<StockGroupEditorTarget | null>(null);
  const [parentMove, setParentMove] = useState<ParentMoveTarget | null>(null);
  const [trash, setTrash] = useState<TrashTarget | null>(null);
  const trashButton = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [moveKind, setMoveKind] = useState<DestinationKind>(view === "all" ? "location" : view);
  const moving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback, toastMode] = useResultNotice();
  const supported = snapshot.groups != null && snapshot.quarterlyAudits != null;
  const writable = editing && supported && snapshot.permissions.write && canEdit;
  const trashEnabled = editing && canRestoreStock(snapshot);
  const rows = useMemo(() => inventoryStockRows(snapshot), [snapshot]);
  const dispatchRows = useMemo(() => {
    if (!dispatchIds.size) return [];
    const selected = new Map(rows.filter(row => dispatchIds.has(row.item.id)).map(row => [row.item.id, row] as const));
    return Array.from(dispatchIds, id => ({ id, row: selected.get(id) }));
  }, [dispatchIds, rows]);
  const canSelectDispatch = !!onDispatch && canEdit && !busy;
  const remaining = dispatchLimit - (resume?.lines ?? 0);
  function openDispatch(ids: string[]) {
    const focusId = ids.at(-1);
    if (!focusId || !canSelectDispatch) return;
    onDispatch?.(ids, { search, order, view, showFilters, missing, includeInactive, quickOnly, scope,
      locationFilter, extraColumns, focusId });
  }
  const hasUnavailableDispatch = dispatchRows.some(({ row }) => !availableForDispatch(row));
  const canStartDispatch = canSelectDispatch && dispatchRows.length > 0 && dispatchRows.length <= remaining && !hasUnavailableDispatch;
  const openOrders = useMemo(() => new Set(inventoryOrderRows(snapshot)
    .filter(row => row.current && row.remaining > 0).map(row => row.order.itemId)), [snapshot]);
  const today = useLedgerDate();
  const archived = useMemo(() => longOutOfStock(rows, snapshot, openOrders, today), [rows, snapshot, openOrders, today]);
  const [archiveOpen, setArchiveOpen] = useState(() => !!initialItemId && !initialDispatch && archived.has(initialItemId));
  const currentRows = useMemo(() => rows.filter(row => !archived.has(row.item.id)), [rows, archived]);
  const query = search.trim().toLocaleLowerCase("ko-KR");
  const searching = query.length > 0;
  const searchIndex = useMemo(() => searching ? rows.map(stockSearchText) : null, [rows, searching]);
  const matched = useMemo(() => {
    const words = stockSearchWords(query);
    return sortStockItems(rows.filter((row, index) => {
      const { data } = row.item;
      if (archived.has(row.item.id) !== archiveOpen) return false;
      if (!includeInactive && !data.active || quickOnly && !row.quick || !matchesStockScope(row, scope)) return false;
      if (locationFilter !== null && data.location.trim() !== locationFilter) return false;
      return !searchIndex || stockMatchesWords(searchIndex[index], words);
    }), order);
  }, [rows, archived, archiveOpen, includeInactive, quickOnly, scope, locationFilter, query, order, searchIndex]);
  const filtered = useMemo(() => missing ? matched.filter(row => missingFrom(row, missing)) : matched, [matched, missing]);
  const missingOptions = useMemo(() => (Object.keys(missingFields) as DestinationKind[])
    .filter(key => key !== "purpose" || hasPurposes)
    .map(key => ({ key, count: matched.filter(row => missingFrom(row, key)).length })), [matched, hasPurposes]);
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
  const showDestinations = !!saveStockItem || editing;
  const locationNames = useMemo(() => showDestinations ? [...new Set([...rows.map(row => row.item.data.location.trim()), ...(snapshot.groups ?? [])
    .filter(group => group.kind === "location").map(group => group.value)])].filter(Boolean).sort((a, b) => a.localeCompare(b, "ko", { numeric: true })) : [],
    [showDestinations, rows, snapshot.groups]);
  const categories = useMemo(() => showDestinations ? sortGroups(stockCategoryDestinations(rows, (snapshot.groups ?? [])
    .filter(group => group.kind === "category").map(group => group.value))) : [], [showDestinations, rows, snapshot.groups]);
  const choices: [string, string][] = moveKind === "purpose"
    ? [["", unassignedPurposeLabel], ...purposeNames.entries()]
    : moveKind === "location" ? [["", "위치 미지정"], ...locationNames.map((name): [string, string] => [name, name])]
    : categories;
  const selectionLimit = trashEnabled ? trashLimit : moveKind === "purpose" ? 500 : 100;
  const moveLimitExceeded = moveKind !== "purpose" && (selection?.items.size ?? 0) > 100;
  const includesInactive = !!selection && moveKind === "purpose" && rows.some(row => !row.item.data.active && selection.items.has(row.item.id));
  const allSelected = !!selection && filtered.length === selection.items.size && filtered.every(row => selection.items.has(row.item.id));
  const stale = !!selection && selection.revision !== snapshot.revision;

  const drag = useStockDrag(writable && !busy && !stale && view !== "all", snapshot.revision, selection, move);

  function clearSelection() {
    setSelection(null); setDestination(null); setFeedback("");
  }
  function reviewDeletion() {
    if (!trashEnabled || !writable || busy || stale || !selection) return;
    const selected = rows.filter(({ item }) => selection.items.get(item.id) === item.revision);
    if (!selected.length || selected.length !== selection.items.size) {
      setFeedback("공동 원장이 변경되었습니다. 선택을 해제하고 삭제할 물품을 다시 확인하세요.");
      return;
    }
    setTrash({ type: "trashItems", revision: selection.revision, rows: selected });
  }
  function select(row: StockItem) {
    if (!writable || busy || stale) return;
    const items = new Map(selection?.items);
    if (items.has(row.item.id)) items.delete(row.item.id);
    else {
      if (items.size >= selectionLimit) { setFeedback("한 번에 최대 " + selectionLimit + "종까지 선택할 수 있습니다."); return; }
      items.set(row.item.id, row.item.revision);
    }
    setFeedback("");
    if (!items.size) clearSelection();
    else setSelection({ revision: snapshot.revision, items });
  }
  function clearDispatchSelection() {
    setDispatchIds(new Set());
    setDispatchMessage("");
  }
  function chooseSelectionMode(mode: "label" | "dispatch") {
    if (mode === "dispatch" && archiveOpen) chooseView("all");
    clearDispatchSelection();
    setReviewingLabels(null);
    setSelectionMode(selectionMode === mode ? null : mode);
  }
  function toggleDispatchRow(id: string) {
    if (!canSelectDispatch || resume?.ids.has(id)) return;
    const next = new Set(dispatchIds);
    if (!next.delete(id)) {
      if (next.size >= remaining) {
        setDispatchMessage(dispatchLimit === 1 ? "한 번에 한 품목씩 배부하세요. 선택한 물품을 해제하면 다른 물품을 고를 수 있습니다." : `한 번에 최대 ${dispatchLimit}종까지 선택할 수 있습니다.`);
        return;
      }
      next.add(id);
    }
    setDispatchIds(next);
    setDispatchMessage("");
  }
  function changeScreen(next: boolean) {
    setTrash(null);
    drag.clear(); clearSelection(); clearDispatchSelection(); setSelectionMode(null); setEditor(null); setParentMove(null); setPurposeEditor(null); onEditingChange(next);
    requestAnimationFrame(() => document.getElementById("si-edit-stock")?.focus());
  }
  function chooseView(next: StockView, remember = false) {
    if (remember) {
      try { localStorage.setItem(viewKey, next); } catch { /* Still change the current view. */ }
      if (next === view && !archiveOpen) return;
    }
    if (archiveOpen) { setArchiveOpen(false); clearSelection(); }
    drag.clear(); setView(next); setMoveKind(missing || (next === "all" ? "location" : next)); setDestination(null);
  }
  function toggleArchive() {
    if (archiveOpen) { chooseView("all"); return; }
    chooseView("all");
    clearSelection(); resetFilters(); setMoveKind("location"); setArchiveOpen(true);
  }
  function filterMissing(field: DestinationKind | "") {
    drag.clear(); clearSelection();
    setMissing(field);
    setMoveKind(field || (view === "all" ? "location" : view));
  }
  function resetFilters() {
    setMissing(""); setScope("all"); setLocationFilter(null); setQuickOnly(false); setIncludeInactive(false);
  }
  function showDashboardItems(next: StockScope, location: string | null = null) {
    setMissing("");
    setSearch(""); setIncludeInactive(false); setQuickOnly(false); setScope(next); setLocationFilter(location);
    chooseView("all"); setMoveKind("location"); setReport(null);
  }
  async function move(source: Selection, kind: DestinationKind, value: string) {
    if (!writable || moving.current) return;
    if (source.revision !== snapshot.revision) {
      setFeedback("공동 원장이 갱신되었습니다. 옮길 물품을 다시 선택하세요."); return;
    }
    if (kind === "purpose" && rows.some(row => !row.item.data.active && source.items.has(row.item.id))) {
      setFeedback("사용 중인 물품만 용도분류를 지정할 수 있습니다."); return;
    }
    if (kind !== "purpose" && source.items.size > 100) {
      setFeedback("지출분류와 보관 위치는 한 번에 100종까지 이동할 수 있습니다."); return;
    }
    const changed = rows.filter(row => {
      if (!source.items.has(row.item.id)) return false;
      if (kind === "purpose") return (row.purposeId ?? "") !== value;
      return (kind === "category" ? categoryForSave(row.category) : row.item.data.location.trim()) !== value;
    });
    if (!changed.length) { setFeedback("선택한 물품에 이미 같은 값이 지정되어 있습니다."); return; }
    moving.current = true; setBusy(true); setFeedback("");
    try {
      const saved = await onOrganize(kind === "purpose" ? {
        type: "assignItemPurpose", id: crypto.randomUUID(), expectedInventoryRevision: source.revision,
        purposeId: value || null, itemIds: changed.map(row => row.item.id),
      } : { type: "moveItems", id: crypto.randomUUID(), kind, value,
        expectedInventoryRevision: source.revision, items: changed.map(row => ({ itemId: row.item.id, expectedItemRevision: source.items.get(row.item.id)! })) });
      if (saved) {
        clearSelection();
        chooseView(kind); setMoveKind(kind); setSearch(""); resetFilters();
        setRevealed({ kind, value, id: crypto.randomUUID(), movedItems: new Set(changed.map(row => row.item.id)) });
        const targetName = kind === "purpose" ? purposeNames.get(value) || unassignedPurposeLabel : kind === "location" ? value || "기타 위치" : value.split(">").map(part => part.trim()).filter(Boolean).join(" › ") || "미지정 분류";
        setFeedback(`이동 완료 · ${changed.length}종 · ${targetName}`, true);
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
  const hasSelectionColumn = selectingLabels || selectingDispatch || editing && supported && snapshot.permissions.write;
  const rowList = (items: StockItem[], group: string = inventoryTabNames.stock) => <InventoryLedgerPage
    key={JSON.stringify([query, order, view, archiveOpen, scope, missing, locationFilter, includeInactive, quickOnly, revealed?.id])}
    title={group} items={items} focusItem={focusedItemId ?? source?.focusId} movedItems={revealed?.movedItems} expanded={extraColumns}
    monthColumns={view === "all" && order === "newest" ? columns.count + Number(hasSelectionColumn) : undefined}
    headings={<>
      {hasSelectionColumn && <th scope="col">{selectingDispatch ? "배부 선택" : "선택"}</th>}
      <StockLedgerHeadings columns={columns} />
    </>} renderRow={row => <StockItemRow key={row.item.id} row={row} snapshot={snapshot} editing={editing} onSaveExpiry={onOrganize} columns={columns}
    itemEditor={!selectingDispatch && saveStockItem && snapshot.permissions.write && row.item.data.active ? {
      categories, locations: locationNames, disabled: !canEdit || busy, save: saveStockItem,
    } : undefined}
    archivedSince={archived.get(row.item.id)}
    quickRestock={archiveOpen && !editing && !selectionMode && canEdit && !busy && onRestock ? () => onRestock(row.item.id) : undefined}
    savePrice={saveStockPrice}
    initiallyFocused={row.item.id === focusedItemId} onLabels={editing || selectingDispatch ? undefined : onLabels}
    canEdit={editing && canEdit} onEdit={onEdit} onRestock={onRestock} onHistory={editing || selectingDispatch ? undefined : onHistory}
    onFormalize={row.quick && writable && hasPurposes ? () => setPurposeEditor({ action: "formalize", revision: snapshot.revision, row }) : undefined}
    openOrder={openOrders.has(row.item.id)}
    onOrder={!editing && !selectingDispatch && (openOrders.has(row.item.id) || canEdit && snapshot.reorderIntents && snapshot.itemNumbers) ? onOrder : undefined}
    onDispatch={!editing && !selectionMode && canSelectDispatch && availableForDispatch(row) ? () => openDispatch([row.item.id]) : undefined}
    onReviewLabel={!editing && !selectionMode && onLabels && !busy && row.item.id
      ? () => setReviewingLabels({ itemId: row.item.id }) : undefined}
    select={selectingDispatch ? () => toggleDispatchRow(row.item.id) : selectingLabels ? () => onSelectLabel(row.item.id, !labelIds.has(row.item.id)) :
      editing && supported && snapshot.permissions.write ? () => select(row) : undefined}
    selectionLabel={selectingDispatch ? row.displayName + " 배부 선택" : undefined}
    selectionDisabled={selectingDispatch ? !canSelectDispatch || !!resume?.ids.has(row.item.id) || remaining <= 0 || !availableForDispatch(row) && !dispatchIds.has(row.item.id)
      : selectingLabels ? !onLabels : !writable || busy || stale}
    checked={selectingDispatch ? dispatchIds.has(row.item.id) || !!resume?.ids.has(row.item.id) : selectingLabels ? labelIds.has(row.item.id) : editing && (selection?.items.has(row.item.id) ?? false)}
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
  const anchor = source && filtered.find(row => row.item.id === source.focusId);
  const revealedPath = revealed?.kind === "category" ? parseInventoryCategory(revealed.value) : anchor?.category;
  const hasGroups = Boolean(categoryTree?.size || locations.length || purposeGroups.length);
  const groupPageKey = JSON.stringify([query, scope, missing, quickOnly, locationFilter, revealed?.id]);
  const smallResult = filtered.length <= 100;
  const expandMatches = Boolean(query) && smallResult;
  function exportStock() {
    if (!canExport()) return;
    let items = filtered;
    if (categoryTree) items = categoryRowsInDisplayOrder(categoryTree);
    else if (view === "location") items = locations.flatMap(([, members]) => members);
    else if (view === "purpose") items = purposeGroups.flatMap(([, group]) => group.items);
    downloadInventoryCsv((archiveOpen ? "장기 품절 보관함" : inventoryTabNames.stock) + "_" + stockDate.format(new Date()) + ".csv", stockExportRows(items, hasPurposes));
  }
  const chooseLabels = <button type="button" disabled={!onLabels} onClick={() => chooseSelectionMode("label")}>
    라벨 선택
  </button>;
  return <section className="si-stock-browser" aria-labelledby="si-stock-title" data-selecting-dispatch={selectingDispatch || undefined}>
    <header className="si-stock-heading"><h2 id="si-stock-title" tabIndex={-1}>{inventoryTabNames.stock}{editing && " 수정"}</h2><span role="status">{filtered.length.toLocaleString("ko-KR")}종</span>
      <div className="si-stock-group-actions">
        {!editing && !selectingLabels && onDispatch && <button type="button" className="si-primary" aria-pressed={selectingDispatch}
          aria-controls={selectingDispatch ? "si-stock-dispatch-selection" : undefined} disabled={!canSelectDispatch}
          onClick={() => chooseSelectionMode("dispatch")}>{selectingDispatch ? resume ? "추가 선택 닫기" : "배부 선택 취소" : "배부 선택"}</button>}
        {!editing && !selectionMode && chooseLabels}
        {!selectionMode && snapshot.permissions.write && <button type="button" id="si-edit-stock"
          aria-pressed={editing} aria-controls="si-stock-mode-panel" disabled={busy || !canEdit}
          onClick={() => changeScreen(!editing)}>{editing ? "수정 마치기" : "정보 수정"}</button>}
        {trashEnabled && <button type="button" ref={trashButton} id="si-stock-trash" aria-haspopup="dialog" disabled={!writable || busy}
          onClick={() => setTrash({ type: "restoreItems", revision: snapshot.revision })}>
          <WorkflowActionIcon icon="trash" />휴지통</button>}
        {!editing && !selectionMode && <StockMore>
          <button type="button" disabled={!filtered.length} onClick={exportStock}>엑셀용 목록 내려받기</button>
          {snapshot.permissions.read && <button id="si-stock-lookup-open" type="button"
            aria-haspopup="dialog" onClick={() => setReport("lookup")}>QR·바코드 확인</button>}
          <button type="button" aria-haspopup="dialog" onClick={() => setReport("locations")}>위치별 품목 수 보기</button>
          <button type="button" aria-haspopup="dialog" onClick={() => setReport("activity")}>입출고 내역 그래프</button>
        </StockMore>}
        {selectingLabels && <>
          {!labelIds.size && <span className="si-guide" role="status">라벨을 출력할 물품을 선택하세요.</span>}
          <button type="button" className="si-primary" disabled={!onLabels || !labelIds.size} aria-haspopup="dialog"
            ref={labelTrigger} onClick={() => setReviewingLabels("selection")}>출력 대상 확인 · {labelIds.size}종</button>
          <button type="button" ref={labelFinish} onClick={() => chooseSelectionMode("label")}>라벨 선택 마치기</button>
        </>}
        {editing && supported && snapshot.permissions.write && <StockMore>
          <button type="button" disabled={!writable || busy} onClick={() => setEditor({ action: "create", kind: "category", level: "gwan", path: emptyCategory(), revision: snapshot.revision })}>지출분류 관 추가</button>
          {hasPurposes && <button type="button" disabled={!writable || busy} aria-haspopup="dialog" onClick={() => setPurposeEditor({ action: "create", revision: snapshot.revision })}>용도분류 추가</button>}
          <button type="button" disabled={!writable || busy} onClick={() => setEditor({ action: "create", kind: "location", value: "", revision: snapshot.revision })}>보관 위치 추가</button>
        </StockMore>}
      </div>
    </header>
    <div id="si-stock-mode-panel">
    {trashEnabled && trash && <InventoryTrashDialog target={trash} snapshot={snapshot} currentSnapshot={currentSnapshot}
      openOrders={openOrders} disabled={!writable || busy} onSave={onOrganize} onAlertChange={onAlertChange} onClose={() => setTrash(null)}
      onSuccess={() => {
        setTrash(null); clearSelection();
        requestAnimationFrame(() => trashButton.current?.focus());
      }} />}
    {!editing && snapshot.permissions.read && report === "lookup" && <StockLookupDialog
      key={snapshot.actorId + ":" + snapshot.projectId + ":" + snapshot.revision}
      snapshot={snapshot} currentSnapshot={currentSnapshot} lookupCode={lookupCode} onClose={() => setReport(null)}
      onHistory={onHistory && (itemId => { setReport(null); onHistory(itemId); })} />}
    {!editing && report === "activity" && <StockActivityDialog transactions={snapshot.transactions} onClose={() => setReport(null)}
      onViewHistory={(from, to) => { setReport(null); onViewHistory(from, to); }} />}
    {!editing && !selectingDispatch && <StockDashboard rows={currentRows} selected={archiveOpen || includeInactive || locationFilter !== null || quickOnly || !!missing ? null : scope}
      onMetric={next => showDashboardItems(next)} showLocations={report === "locations"} onCloseLocations={() => setReport(null)}
      onLocation={location => showDashboardItems("all", location)} />}
    <div className="si-stock-filters">
      <label className="si-field"><span>물품 찾기</span><input id="si-stock-search" type="search" placeholder="물품명·고유번호·규격·분류·위치" value={search}
        onChange={event => { if (editing) clearSelection(); setSearch(event.target.value); }} /></label>
      <label className="si-field"><span>정렬</span><select id="si-stock-order" value={order} onChange={event => setOrder(event.target.value as StockSort)}>
        {Object.entries(stockSortOptions).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
      {(!selectionMode || !!missing) && <label className="si-field"><span>미입력 항목</span>
        <select value={missing} disabled={busy} onChange={e => filterMissing(e.target.value as DestinationKind | "")}>
          <option value="">전체</option>
          {missingOptions.map(({ key, count }) => <option key={key} value={key}>{missingFields[key]} · {count}종</option>)}
        </select></label>}
    </div>
    <div className="si-stock-viewbar">
      <div className="si-stock-views" role="group" aria-label="물품 보기 방식">
        <button type="button" aria-pressed={!archiveOpen && view === "all" && order !== "newest"}
          onClick={() => { chooseView("all", true); if (order === "newest") setOrder("registered"); }}>전체 목록</button>
        <button type="button" aria-pressed={!archiveOpen && view === "all" && order === "newest"}
          onClick={() => { chooseView("all", true); setOrder("newest"); }}>최신순</button>
        {(Object.keys(views) as StockView[]).filter(key => key !== "all" && (key !== "purpose" || hasPurposes)).map(key => <button type="button" key={key} aria-pressed={view === key}
          onClick={() => chooseView(key, true)}>{views[key]}</button>)}
      </div>
      {snapshot.permissions.read && !selectingDispatch && <button type="button" className="si-stock-archive" aria-pressed={archiveOpen}
        disabled={busy} onClick={toggleArchive}>
        <WorkflowActionIcon icon="archive" />장기 품절 보관함 <span>{archived.size.toLocaleString("ko-KR")}종</span>
      </button>}
      {(!archiveOpen || hasPurposes) && <button type="button" aria-expanded={showFilters} aria-controls="si-stock-filter-options" onClick={() => setShowFilters(!showFilters)}>
        필터{filterCount ? " " + filterCount : ""}</button>}
      <button type="button" className="si-sheet-columns" aria-expanded={extraColumns}
        onClick={() => setExtraColumns(!extraColumns)}>상세 열 {extraColumns ? "숨기기" : "보기"}</button>
    </div>
    <div className="si-stock-viewbar si-stock-filter-options" id="si-stock-filter-options" hidden={!showFilters} onChange={() => { if (editing) clearSelection(); }}>
      {hasPurposes && <label><input type="checkbox" checked={quickOnly} onChange={event => setQuickOnly(event.target.checked)} /> 간단 등록만</label>}
      {!archiveOpen && <><label><input type="checkbox" checked={scope === "shortage"} onChange={event => { setIncludeInactive(false); setScope(event.target.checked ? "shortage" : "all"); }} /> 수량 부족만</label>
      <label><input type="checkbox" checked={includeInactive} disabled={scope !== "all"} onChange={event => setIncludeInactive(event.target.checked)} /> 보관 이력 포함</label></>}
    </div>
    {archiveOpen && <div className="si-stock-archive-note">
      <strong>재고가 {stockArchiveDays}일 이상 연속으로 0인 물품</strong>
      <span>대여 중이거나 발주가 남은 물품은 제외합니다. 재입고하면 전체 목록으로 돌아갑니다.</span>
    </div>}
    {(scoped || includeInactive) && <div className="si-stock-applied">
      <span>{[missing ? (missing === "category" ? "지출분류 (관·항·목) 일부 또는 전체 미입력" : missingFields[missing] + " 미입력") : "",
        quickOnly ? "간단 등록" : "", includeInactive ? "보관 이력 포함" : "", scope !== "all" ? stockScopeLabels[scope] : "",
        locationFilter === null ? "" : "보관 위치 · " + (locationFilter || "미지정")].filter(Boolean).join(" · ")}</span>
      {missing && !editing && !selectionMode && supported && snapshot.permissions.write && <button type="button" disabled={!canEdit}
        onClick={() => changeScreen(true)}>모아서 입력</button>}
      <button type="button" onClick={() => { clearSelection(); resetFilters(); }}>조건 해제</button>
    </div>}
    {editing && supported && <div className="si-stock-edit-options">
      <p className="si-stock-edit-help">물품명을 누르면 개별 수정할 수 있습니다. {trashEnabled
        ? "여러 물품을 체크하면 분류나 위치를 함께 바꾸거나 선택한 물품을 삭제할 수 있습니다."
        : "여러 물품은 체크한 뒤 분류나 위치를 함께 바꾸세요."}</p>
      {filtered.length > 0 && filtered.length <= selectionLimit && <button type="button" disabled={!writable || busy || stale}
        onClick={() => {
          clearSelection();
          if (!allSelected) setSelection({ revision: snapshot.revision, items: new Map(filtered.map(({ item }) => [item.id, item.revision])) });
        }}>{allSelected ? "전체 선택 해제" : "목록 전체 선택 " + filtered.length + "종"}</button>}
      {filtered.length > selectionLimit && <span>한 번에 {selectionLimit}종까지 선택할 수 있습니다.</span>}
    </div>}
    {editing && editor && <StockGroupEditor key={JSON.stringify(editor)} target={editor} snapshot={snapshot} disabled={!writable}
      onClose={() => setEditor(current => current === editor ? null : current)}
      onSave={async command => {
        const saved = await onOrganize(command);
        if (saved && (command.type === "createGroup" || command.type === "renameGroup")) {
          clearSelection(); chooseView(command.kind); setMoveKind(command.kind); setSearch(""); resetFilters();
          if (command.type === "createGroup" && selection?.revision === command.expectedInventoryRevision) {
            const latest = currentSnapshot();
            if (latest?.actorId === snapshot.actorId && latest.projectId === snapshot.projectId &&
              latest.revision === selection.revision + 1 && latest.groups?.some(group => group.id === command.id)) {
              setSelection({ revision: latest.revision, items: selection.items }); setDestination(command.value);
            }
          }
          setRevealed({ id: command.id, kind: command.kind, value: command.type === "createGroup" ? command.value : command.newValue });
        }
        return saved;
      }} />}
    {editing && hasPurposes && purposeEditor && <StockPurposeEditor target={purposeEditor} snapshot={snapshot} disabled={!writable}
      onClose={() => setPurposeEditor(null)} onSave={async command => {
        if (!await onOrganize(command)) return false;
        clearSelection();
        if (command.type === "createPurposeGroup") {
          chooseView("purpose"); setMoveKind("purpose"); setSearch(""); resetFilters();
          setRevealed({ id: command.id, kind: "purpose", value: command.id });
          const latest = currentSnapshot();
          // This single revision only created an empty group. Preserve the reviewed selection.
          if (selection?.revision === command.expectedInventoryRevision && latest?.actorId === snapshot.actorId && latest.projectId === snapshot.projectId &&
            latest.revision === selection.revision + 1 && latest.purposeGroups?.some(group => group.id === command.id)) {
            setSelection({ revision: latest.revision, items: selection.items }); setDestination(command.id);
            setFeedback(command.name + " 용도분류를 추가했습니다. 선택한 물품의 용도를 지정하세요.");
          } else setFeedback(command.name + " 용도분류를 추가했습니다. 물품을 선택해 용도를 지정하세요.");
        } else if (command.type === "formalizeQuickItem") setFeedback("물품을 정식 등록했습니다.", true);
        return true;
      }} />}
    {editing && parentMove && <StockParentEditor target={parentMove} snapshot={snapshot} disabled={!writable} onClose={() => setParentMove(null)}
      onSave={async command => {
        if (command.type !== "moveCategoryGroup" || !await onOrganize(command)) return false;
        clearSelection(); chooseView("category"); setMoveKind("category"); setSearch(""); resetFilters();
        setRevealed({ kind: "category", value: command.newValue, id: command.id });
        setFeedback("분류를 옮겼습니다. 변경 후 · " + command.newValue, true);
        return true;
      }} />}
    {selectingDispatch && <section id="si-stock-dispatch-selection" className="si-stock-bulk si-stock-dispatch-selection" aria-label="배부할 물품">
      {resume && <span role="status">입력 중 {resume.ids.size}종 · 제외는 배부 입력에서</span>}
      {!dispatchIds.size && resume ? <button type="button" className="si-primary" disabled={!canSelectDispatch}
        onClick={resume.onContinue}>배부 입력 계속</button> : !dispatchIds.size ? <span role="status">{dispatchLimit === 1 ? "보유 수량이 있는 물품을 한 종류씩 선택하세요." : "보유 수량이 있는 물품을 선택하세요."}</span> : <>
        <details open={hasUnavailableDispatch || undefined}>
          <summary><span role="status">배부 선택 {dispatchIds.size}종</span></summary>
          <ul>{dispatchRows.map(({ id, row }) => <li key={id}>
            <span>{row?.displayName ?? "목록에 없는 물품"}{!availableForDispatch(row) && <small>배부 불가</small>}</span>
            <button type="button" disabled={!canSelectDispatch} aria-label={(row?.displayName ?? "목록에 없는 물품") + " 배부 선택 제거"}
              onClick={() => toggleDispatchRow(id)}>제거</button>
          </li>)}</ul>
          {dispatchIds.size > 1 && <button type="button" disabled={!canSelectDispatch} onClick={clearDispatchSelection}>배부 선택 해제</button>}
        </details>
        <button type="button" className="si-primary" disabled={!canStartDispatch}
          onClick={() => { if (canStartDispatch) openDispatch([...dispatchIds]); }}>배부 내용 입력</button>
        {hasUnavailableDispatch && <p role="alert">배부할 수 없는 물품을 선택 목록에서 제거하세요.</p>}
      </>}
      {dispatchMessage && <p role="status">{dispatchMessage}</p>}
    </section>}
    {editing && selection && <div className="si-stock-bulk" role="group" aria-label="선택 물품 관리">
      <strong>선택 {selection.items.size}종</strong>
      <label className="si-field"><span id="si-stock-move-kind-label">이동 기준</span>
        <select aria-labelledby="si-stock-move-kind-label" value={moveKind} disabled={!writable || busy || stale} onChange={event => { setMoveKind(event.target.value as DestinationKind); setDestination(null); }}>
          <option value="category">지출분류</option>{hasPurposes && <option value="purpose">용도분류</option>}<option value="location">보관 위치</option>
        </select></label>
      <StockDestination key={moveKind} kind={moveKind} choices={choices} value={destination}
        disabled={!writable || busy || stale} onChange={setDestination} />
      {moveKind === "purpose" && <button type="button" disabled={!writable || busy || stale} aria-haspopup="dialog"
        onClick={() => setPurposeEditor({ action: "create", revision: snapshot.revision })}>새 용도 입력</button>}
      <button className="si-primary" type="button" onClick={() => destination !== null && void move(selection, moveKind, destination)} disabled={!writable || busy || stale || includesInactive || moveLimitExceeded || destination == null}>{moveKind === "purpose" ? "용도 지정" : moveKind === "category" ? "분류 이동" : "위치 이동"}</button>
      <button type="button" onClick={clearSelection} disabled={busy}>선택 해제</button>
      {trashEnabled && <button type="button" aria-haspopup="dialog" className="si-trash-select" disabled={!writable || busy || stale}
        onClick={reviewDeletion}><WorkflowActionIcon icon="trash" />선택 삭제</button>}
      {moveLimitExceeded && <p>지출분류와 보관 위치는 한 번에 100종까지 이동할 수 있습니다.</p>}
      {includesInactive && <p role="alert">사용 중인 물품만 용도분류를 지정할 수 있습니다. 보관 이력 물품의 선택을 해제하세요.</p>}
      {moveKind === "category" && <p>선택한 물품의 관·항·목 전체를 같은 지출분류로 변경합니다.</p>}
      {stale && !busy && <p role="alert">공동 원장이 갱신되었습니다. 선택을 해제한 뒤 물품을 다시 확인하세요.</p>}
    </div>}
    <div ref={drag.preview} className="si-stock-drag-preview" aria-hidden="true" hidden><span /></div>
    {editing && feedback && (toastMode === "" ? <StatusToast message={feedback} /> :
      <p className="si-stock-move-message" role="status" data-status-toast="inline">{feedback}</p>)}
    {(hasGroups || filtered.length > 0) && <div className="si-stock-list" {...drag.listProps}>

      {view === "all" && rowList(filtered)}
      {view === "purpose" && <InventoryGroupPage key={groupPageKey} groups={purposeGroups} title="용도분류" reveal={revealed?.kind === "purpose" ? revealed.value : anchor?.purposeId ?? undefined}>
        {([id, group], index) => <StockDisclosure key={JSON.stringify([query, id])} className="si-stock-location si-stock-purpose"
          reveal={revealed?.kind === "purpose" && revealed.value === id ? revealed.id : undefined}
          containerProps={dropProps("purpose", id)} initialOpen={expandMatches || anchor?.purposeId === id || id === firstPurposeId || index === 0 && !!group.items.length}
          summary={<><strong>{group.name}</strong><span>{group.items.length}종</span></>}>
          {() => group.items.length ? rowList(group.items, group.name) : <p className="si-stock-empty-group">이 용도로 지정한 물품이 없습니다.</p>}
        </StockDisclosure>}</InventoryGroupPage>}
      {view === "location" && <InventoryGroupPage key={groupPageKey} groups={locations} title="보관 위치" reveal={revealed?.kind === "location" ? revealed.value : anchor?.item.data.location.trim()}>
        {([name, items], index) => <StockDisclosure key={JSON.stringify([query, name])}
        className="si-stock-location" reveal={revealed?.kind === "location" && revealed.value === name ? revealed.id : undefined} containerProps={dropProps("location", name)} initialOpen={expandMatches || index === 0 || anchor?.item.data.location.trim() === name}
        summary={<><small>위치</small><GroupName level="위치" name={name || "기타 위치"} edit={writable ? () => setEditor({
          action: "rename", kind: "location", value: name, revision: snapshot.revision,
          count: rows.filter(row => row.item.data.location.trim() === name).length,
        }) : undefined} /><span>{items.length}종</span></>}>
        {() => items.length ? rowList(items, name || "기타 위치") : <p className="si-stock-empty-group">보관 중인 물품이 없습니다.</p>}
      </StockDisclosure>}</InventoryGroupPage>}
      {categoryTree && <InventoryGroupPage key={groupPageKey} groups={sortGroups(categoryTree)} title="관" reveal={revealedPath?.gwan}>
        {([gwan, g], index) =>
        <StockDisclosure className="si-stock-gwan" reveal={revealedPath?.gwan === gwan ? revealed?.id : undefined} key={JSON.stringify([query, gwan])} containerProps={dropProps("category", categoryForSave({ gwan, hang: "", mok: "" }))} initialOpen={expandMatches || index === 0 || anchor?.category.gwan === gwan}
          summary={<><small>관</small>{categoryName({ ...emptyCategory(), gwan }, "gwan")}<span>{g.count}종</span></>}>
          {() => !g.children.size ? <p className="si-stock-empty-group">분류된 물품이 없습니다.</p> :
          <InventoryGroupPage groups={sortGroups(g.children)} title={(gwan || "관 미지정") + " 하위 항"} reveal={revealedPath?.gwan === gwan ? revealedPath.hang : undefined}>
          {([hang, h], index) =>
            <StockDisclosure className="si-stock-hang" reveal={revealedPath?.gwan === gwan && revealedPath.hang === hang ? revealed?.id : undefined} key={hang} containerProps={dropProps("category", categoryForSave({ gwan, hang, mok: "" }))} initialOpen={expandMatches || index === 0 || anchor?.category.gwan === gwan && anchor.category.hang === hang}
              summary={<><small>항</small>{categoryName({ gwan, hang, mok: "" }, "hang")}<span>{h.count}종</span></>}>
              {() => !h.children.size ? <p className="si-stock-empty-group">분류된 물품이 없습니다.</p> :
              <InventoryGroupPage groups={sortGroups(h.children)} title={(hang || "항 미지정") + " 하위 목"} reveal={revealedPath?.gwan === gwan && revealedPath.hang === hang ? revealedPath.mok : undefined}>
              {([mok, m], index) => {
                const path = { gwan, hang, mok };
                const value = categoryForSave(path);
                const showDestination = revealed?.kind === "category" && revealed.value === value;
                return <StockDisclosure key={mok} className="si-stock-leaf" initialOpen={expandMatches || !!anchor && categoryForSave(anchor.category) === value || !closedLeaves.current.has(value) && (smallResult || index === 0)}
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
      <strong>{archiveOpen && !archived.size ? "장기 품절 품목이 없습니다." : rows.length ? "조건에 맞는 물품이 없습니다." : "등록된 물품이 없습니다."}</strong>
      {archiveOpen || (archived.size > 0 && !currentRows.length && !selectingDispatch)
        ? <button type="button" onClick={() => { setSearch(""); toggleArchive(); }}>{archiveOpen ? "전체 목록으로" : "보관 품목 보기"}</button>
        : rows.length > 0
        ? <button type="button" onClick={() => { clearSelection(); setSearch(""); resetFilters(); setIncludeInactive(true); }}>전체 물품 보기</button>
        : editing && canEdit && onReceive && <button type="button" onClick={onReceive}>첫 입고 등록</button>}
    </div>}
    </div>
    {reviewingLabels === "selection"
      ? selectingLabels && renderLabelReview(rows, closeLabelReview)
      : reviewingLabels && !selectionMode && !editing && renderLabelReview(rows, closeLabelReview, reviewingLabels.itemId)}
  </section>;
}
