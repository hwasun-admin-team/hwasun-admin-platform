import { useMemo, useState } from "react";
import type { InventoryEvidenceTable, InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import type { InventoryReceiptLine } from "./inventory-receipt";
import { downloadInventoryCsv } from "./inventory-csv";
import {
  receiptLayoutKey, recallReceiptLayout, rememberReceiptLayout,
  type ReceiptLayoutField, type ReceiptLayoutMapping, type ReceiptLayoutScope,
} from "./receipt-layout-memory";
import {
  canMapReceiptRows, mappedReceiptLines, receiptSourceHeader, receiptSourceMapping, receiptSourceWidth, receiptSupportingHeaders,
  sourceFieldNames, sourceRowIsProtected, suggestedReceiptRows,
} from "./receipt-source-selection";
import "./receipt-source-grid.css";

type TableDraft = {
  mapping?: ReceiptLayoutMapping;
  selected?: number[];
  changes?: Record<number, Record<number, string>>;
  width?: number;
  page?: number;
  editing?: boolean;
  remember?: boolean;
};
export type ReceiptSourceGridDraft = { tableIndex: number; sheets: Record<number, TableDraft> };
type Props = {
  tables: readonly InventoryEvidenceTable[];
  filename: string;
  date: string;
  vendor: string;
  scope: ReceiptLayoutScope | null;
  disabled: boolean;
  initiallyOpen?: boolean;
  regionPage?: number;
  initialDraft?: ReceiptSourceGridDraft;
  onDraft?: (draft: ReceiptSourceGridDraft) => void;
  onEditTable?: (table: InventoryEvidenceTable) => void;
  onApply: (lines: InventoryReceiptLine[], table: InventoryEvidenceTable, replace?: boolean) => boolean;
  allowReplace?: boolean;
};
const pageSize = 24;
const fieldKeys = Object.keys(sourceFieldNames) as ReceiptLayoutField[];
const columnLetter = (index: number) => index < 26 ? String.fromCharCode(65 + index) : "A" + String.fromCharCode(65 + index - 26);
const selectName = (table: InventoryEvidenceTable, index: number) => table.sheet || (table.rows[0]?.page ? table.rows[0].page + "쪽" : "표 " + (index + 1));
const originalCell = (row: InventoryEvidenceTableRow, col: number) => row.formulaCells?.[col] ? "=" + row.formulaCells[col].expression.replace(/^=/u, "") : row.cells[col] ?? "";

function effectiveRow(row: InventoryEvidenceTableRow, changes: Record<number, string> | undefined) {
  if (!changes) return row;
  const cells = [...row.cells], formulaCells = { ...row.formulaCells };
  for (const [column, text] of Object.entries(changes)) {
    const index = Number(column);
    while (cells.length <= index) cells.push("");
    cells[index] = text;
    delete formulaCells[index];
  }
  return { ...row, cells, formulaCells, uncertainCells: row.uncertainCells?.filter(index => !Object.hasOwn(changes, index)) };
}

function SourceSheet({ tables, filename, date, scope, vendor, disabled, onApply, allowReplace, initialDraft, onDraft, onEditTable, regionPage }: Props) {
  const [draft, setDraft] = useState<ReceiptSourceGridDraft>(() => initialDraft ?? { tableIndex: 0, sheets: {} });
  const [notice, setNotice] = useState("");
  const tableIndex = Math.min(draft.tableIndex, tables.length - 1);
  const source = tables[tableIndex], sheet = draft.sheets[tableIndex] ?? {};
  const originalWidth = useMemo(() => receiptSourceWidth(source), [source]);
  const width = Math.max(originalWidth, sheet.width ?? 0);
  const header = useMemo(() => receiptSourceHeader(source), [source]);
  const key = useMemo(() => receiptLayoutKey(scope, vendor, header?.cells ?? [], originalWidth),
    [scope?.userId, scope?.projectId, vendor, header, originalWidth]);
  const remembered = useMemo(() => recallReceiptLayout(key), [key]);
  const mapping = useMemo(() => sheet.mapping ?? remembered ?? receiptSourceMapping(header, width, regionPage ? source : undefined),
    [sheet.mapping, remembered, header, width, regionPage, source]);
  const supporting = useMemo(() => receiptSupportingHeaders(header), [header]);
  const table = useMemo(() => sheet.changes
    ? { ...source, rows: source.rows.map((row, index) => effectiveRow(row, sheet.changes?.[index])) }
    : source, [source, sheet.changes]);
  const selected = useMemo(() => sheet.selected ?? suggestedReceiptRows(table, mapping, header, !!regionPage),
    [sheet.selected, table, mapping, header, regionPage]);
  const canMap = canMapReceiptRows(header, mapping, !!regionPage);
  const destination = regionPage ? "임시 품목표" : "검수표";
  const page = Math.min(sheet.page ?? 0, Math.max(0, Math.ceil(table.rows.length / pageSize) - 1));
  const start = page * pageSize, end = Math.min(start + pageSize, table.rows.length);
  const rememberable = !!key && width === originalWidth && canMap && mapping.includes("quantity") && (mapping.includes("amount") || mapping.includes("unitPrice"));
  function update(next: ReceiptSourceGridDraft) {
    setDraft(next); onDraft?.(next); setNotice("");
  }
  function patch(partial: Partial<TableDraft>) {
    update({ ...draft, sheets: { ...draft.sheets, [tableIndex]: { ...sheet, ...partial } } });
  }
  function edit(partial: Partial<TableDraft>) {
    patch(partial);
    onEditTable?.(source);
  }
  function changeCell(row: number, col: number, value: string) {
    const changes = { ...sheet.changes }, edited = { ...changes[row] };
    if (value === originalCell(source.rows[row], col)) delete edited[col];
    else edited[col] = value;
    if (Object.keys(edited).length) changes[row] = edited;
    else delete changes[row];
    edit({ changes });
  }
  function assign(index: number, field: ReceiptLayoutField | undefined) {
    const next = Array.from({ length: width }, (_, i) => i === index ? field : regionPage && field === mapping[i] ? undefined : mapping[i]);
    const retain = regionPage && next.indexOf("name") !== mapping.indexOf("name") ? undefined :
      sheet.selected?.filter(row => !sourceRowIsProtected(source.rows[row], header, next));
    edit({ mapping: next, selected: retain });
  }
  function apply(replace = false) {
    if (disabled || !canMap || !selected.length) return;
    try {
      const lines = mappedReceiptLines(table, mapping, [...selected].sort((a, b) => a - b), filename, date, source, !!regionPage);
      if (!onApply(lines, source, replace)) { setNotice("기존 검수표를 유지했습니다."); return; }
      let result = lines.length + "개 품목을 " + destination + "에 적용했습니다.";
      if (sheet.remember && rememberable) result += rememberReceiptLayout(key, mapping)
        ? " 이 브라우저에 열 배치를 기억했습니다." : " 열 배치를 저장하지 못했습니다.";
      setNotice(result);
    } catch (error) { setNotice(error instanceof Error ? error.message : "선택한 행과 열을 확인하세요."); }
  }
  return <div className="si-source-body">
    {regionPage
      ? <p>품명 열과 가져올 행을 확인하세요. 적용하면 물품 검수표에 바로 추가됩니다.</p>
      : <p>물품명 열을 확인하고 검수표에 넣을 행을 선택하세요. 수량이 불명확하면 보류한 뒤 실제 받은 수량과 단위를 확인하세요.</p>}
    <div className="si-source-controls">
      {tables.length > 1 && <label>원문 표<select aria-label="원문 표 선택" value={tableIndex} onChange={e => update({ ...draft, tableIndex: Number(e.target.value) })}>
        {tables.map((t, i) => <option key={i} value={i}>{selectName(t, i)} · {t.rows[0]?.row}–{t.rows.at(-1)?.row}행</option>)}</select></label>}
      <button type="button" aria-pressed={!!sheet.editing} disabled={disabled} onClick={() => patch({ editing: !sheet.editing })}>
        {sheet.editing ? "셀 수정 마치기" : "셀 수정"}</button>
      {sheet.editing && <button type="button" disabled={disabled || width >= 40} onClick={() => edit({ width: width + 1, mapping: [...mapping, undefined] })}>빈 열 추가</button>}
      {regionPage && <button type="button" disabled={disabled} onClick={() => {
        const rows = table.rows.map(row => Array.from({ length: width }, (_, col) => originalCell(row, col)));
        downloadInventoryCsv(`선택영역-${regionPage}쪽-${tableIndex + 1}.csv`, rows);
      }}>이 영역 표 CSV 받기</button>}
      {remembered && !sheet.mapping && <small>기억한 열 배치 적용</small>}
    </div>
    <div className="si-source-scroll" role="region" aria-label={regionPage ? "선택 영역 원문 셀" : "영수증 원문 표"} tabIndex={0}>
      <table className="si-source-table">
        <thead><tr><th scope="col">품목 행</th>{Array.from({ length: width }, (_, col) => <th key={col} scope="col" data-name={mapping[col] === "name"}>
          <label>{columnLetter(col)}열<select aria-label={columnLetter(col) + "열 항목"} disabled={disabled} value={mapping[col] ?? ""}
            onChange={e => assign(col, (e.target.value || undefined) as ReceiptLayoutField | undefined)}>
            <option value="">{supporting[col] ? "원문 " + supporting[col] + " 유지" : "가져오지 않음"}</option>{fieldKeys.map(field => <option key={field} value={field}
              disabled={!regionPage && mapping.includes(field) && mapping[col] !== field}>{sourceFieldNames[field]}</option>)}
          </select></label>
        </th>)}</tr></thead>
        <tbody>{table.rows.slice(start, end).map((row, offset) => {
          const index = start + offset, original = source.rows[index];
          const protectedRow = sourceRowIsProtected(original, header, mapping);
          const label = (row.page ? row.page + "쪽 " : "") + row.row + "행";
          const hasName = !!row.cells[mapping.indexOf("name")]?.trim();
          return <tr key={index} data-selected={selected.includes(index)}><th scope="row"><label>
            <input type="checkbox" aria-label={label + " 품목 선택"} checked={selected.includes(index)} disabled={disabled || protectedRow}
              onChange={e => edit({ selected: e.target.checked ? [...selected, index] : selected.filter(i => i !== index) })} />
            {label}</label>{!protectedRow && hasName && !selected.includes(index) && <small>적용 제외</small>}</th>
            {Array.from({ length: width }, (_, col) => {
              const raw = originalCell(original, col), changed = sheet.changes?.[index]?.[col], value = changed ?? raw;
              return <td key={col} data-name={mapping[col] === "name"}>{sheet.editing && !protectedRow
                ? <input aria-label={label + " " + columnLetter(col) + "열 수정"} maxLength={2000} value={value} disabled={disabled}
                    onChange={e => changeCell(index, col, e.target.value)} />
                : <span>{value}</span>}
                {changed !== undefined && <small>인식값 {raw || "(빈칸)"}</small>}
                {row.uncertainCells?.includes(col) && <small className="si-source-uncertain">인식 불확실 · 원본 대조</small>}
              </td>;
            })}</tr>;
        })}</tbody>
      </table>
    </div>
    {table.rows.length > pageSize && <div className="si-source-pages" aria-label="원문 표 행 이동">
      <button type="button" disabled={!page} onClick={() => patch({ page: page - 1 })}>이전 행</button>
      <span>{start + 1}–{end} / {table.rows.length}행</span>
      <button type="button" disabled={end >= table.rows.length} onClick={() => patch({ page: page + 1 })}>다음 행</button>
    </div>}
    <div className="si-source-apply">
      {rememberable && <label><input type="checkbox" checked={!!sheet.remember} disabled={disabled}
        onChange={e => patch({ remember: e.target.checked })} /> 이 거래처의 열 배치 기억</label>}
      <button type="button" className="si-primary" disabled={disabled || !canMap || !selected.length || selected.length > 100}
        onClick={() => apply()}>선택한 {selected.length}행 {destination}에 적용</button>
      {allowReplace && <button type="button" id="si-region-replace"
        disabled={disabled || !canMap || !selected.length || selected.length > 100}
        onClick={() => apply(true)}>품목 행 교체</button>}
    </div>
    {!canMap && <p>{regionPage ? "열 제목에서 ‘품명’을 선택하세요." : "품명 열을 지정하고 원문 연번을 유지하거나 수량 열을 지정하세요."}</p>}
    {regionPage && canMap && !selected.length && <p role="status">가져올 품목 행을 체크하세요. 잘못 읽힌 품명은 ‘셀 수정’으로 고칠 수 있습니다.</p>}
    {selected.length > 100 && <p>한 번에 100행까지 적용할 수 있습니다.</p>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}

export function ReceiptSourceGrid(props: Props) {
  const [open, setOpen] = useState(!!props.initiallyOpen);
  const [visited, setVisited] = useState(open);
  if (!props.tables.length) return null;
  return <details className="si-source-grid" open={open} onToggle={e => {
    const opened = e.currentTarget.open;
    setOpen(opened);
    if (opened) setVisited(true);
  }}>
    <summary>{props.regionPage ? "선택 영역 원문 표" : "영수증 원문 표 · 열 직접 지정"}</summary>
    {visited && <SourceSheet {...props} />}
  </details>;
}
