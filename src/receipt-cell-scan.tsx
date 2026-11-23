import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReceiptOCRProgress } from "./operations-types";
import { inventorySheetLabels, type InventoryScanField } from "./inventory-sheet-columns";
import { ReceiptRegionEditor, ReceiptRegionExcerpt, type ReceiptRegion } from "./receipt-region-editor";
import { containsReceiptRegion, regionRelativeToFrame, regionWithinReceiptBound, sameReceiptRegion } from "./receipt-region-geometry";
import "./receipt-cell-scan.css";

export type ReceiptCellField = InventoryScanField;
export type ReceiptCellTarget = { lineKey: string; field: ReceiptCellField };
export type ReceiptCellMark = ReceiptCellTarget & { region: ReceiptRegion; suggested?: boolean };
export type ReceiptPendingCell = ReceiptCellMark & { raw: string; value: string; previous: string; previousItemId: string };
export type ReceiptCellReader = (file: File, region: ReceiptRegion, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) => Promise<string>;

type Line = {
  key: string; itemId: string; name: string; spec: string; quantity: string; unitPrice: string;
  location: string; category: string; reviewOriginal?: Partial<Record<ReceiptCellField, string>>; evidence?: { lineAmount: number | null; source?: { page?: number; region?: ReceiptRegion } };
};
type Props = {
  file: File; lines: readonly Line[]; target: ReceiptCellTarget; marks: readonly ReceiptCellMark[];
  read: ReceiptCellReader; disabled: boolean; fixedItem?: boolean;
  tableRegions: Readonly<Record<number, ReceiptRegion>>;
  onTableChange: (region: ReceiptRegion) => boolean;
  onReadTable: (region: ReceiptRegion) => void;
  pendingCells: readonly ReceiptPendingCell[];
  onPendingChange: (cell: ReceiptPendingCell) => boolean;
  onPendingRemove: (target: ReceiptCellTarget) => void;
  onTargetChange: (target: ReceiptCellTarget) => void;
  onAddLine: () => string | null;
  onMarkChange: (mark: ReceiptCellMark) => boolean;
  onApply: (cell: ReceiptPendingCell, value: string, unlinkName?: boolean) => boolean;
  onClose: () => void;
};
const fields: readonly ReceiptCellField[] = ["name", "spec", "quantity", "unitPrice", "amount", "location", "category"];
const keyOf = ({ lineKey, field }: ReceiptCellTarget) => lineKey + ":" + field;
const defaultColumnBounds: Record<ReceiptCellField, readonly [number, number]> = {
  name: [.09, .34], spec: [.44, .14], quantity: [.59, .07], unitPrice: [.68, .13],
  amount: [.83, .14], location: [.44, .24], category: [.70, .23],
};

function startingRegion(target: ReceiptCellTarget, marks: readonly ReceiptCellMark[], table: ReceiptRegion, rowRegion?: ReceiptRegion) {
  const pageMarks = marks.filter(mark => containsReceiptRegion(table, mark.region)).map(mark => ({
    ...mark, region: regionRelativeToFrame(mark.region, table),
  }));
  const sameRow = pageMarks.find(mark => mark.lineKey === target.lineKey);
  const sameField = pageMarks.filter(mark => mark.field === target.field);
  const previous = sameField.at(-1)?.region;
  const [x, width] = previous ? [previous.x, previous.width] : defaultColumnBounds[target.field];
  // Only anchor a suggestion to OCR evidence if that complete row is inside the chosen table.
  // A row box can span a product name and a second code line, so the operator still chooses the cell.
  const verifiedRow = rowRegion && containsReceiptRegion(table, rowRegion) ? regionRelativeToFrame(rowRegion, table) : undefined;
  const height = Math.min(previous?.height ?? verifiedRow?.height ?? .05, verifiedRow?.height ?? 1, .16);
  const step = height + .015;
  const start = sameRow?.region.y ?? verifiedRow?.y ?? (previous ? previous.y + previous.height + .015 : .28);
  const overlaps = (y: number) => pageMarks.some(({ region: box }) =>
    box.x < x + width && box.x + box.width > x && box.y < y + height && box.y + box.height > y);
  const maxY = 1 - height;
  let y = Math.min(start, maxY);
  if (!verifiedRow && overlaps(y)) {
    // A crowded page can run out of empty rows. Offset new boxes so their
    // borders remain reachable even before the reviewer positions them.
    y = (sameField.length * .037) % maxY;
    for (let next = .025; next <= maxY; next += step) {
      if (!overlaps(next)) { y = next; break; }
    }
  }
  return regionWithinReceiptBound(table, { x, y: Math.min(maxY, Math.round(y * 1000) / 1000), width, height });
}

function canEdit(line: Line, field: ReceiptCellField) {
  return !line.itemId || (field !== "spec" && field !== "location");
}

function currentValue(line: Line, field: ReceiptCellField) {
  return field === "amount" ? String(line.evidence?.lineAmount ?? "") : line[field];
}
export function receiptCandidateIsStale(cell: ReceiptPendingCell, line: Line) {
  return cell.previous !== currentValue(line, cell.field) || cell.previousItemId !== line.itemId;
}

// Accept only a complete number. Two adjacent amounts or broken thousands separators
// remain visible for review instead of being concatenated into a different price.
function cellValue(field: ReceiptCellField, raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (field !== "amount" && field !== "unitPrice" && field !== "quantity") {
    const limit = field === "category" ? 80 : field === "location" ? 120 : 200;
    return text.length <= limit ? text : null;
  }
  const numberText = text.normalize("NFKC");
  const match = field === "quantity"
    ? /^([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\s*(?:개|매|권|장|세트|박스|통|봉|EA))?$/iu.exec(numberText)
    : /^(?:₩\s*)?([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\s*원)?$/u.exec(numberText);
  if (!match) return null;
  const n = Number(match[1].replace(/,/g, ""));
  if (!Number.isSafeInteger(n) || (field === "quantity" && (n < 1 || n > 1_000_000)) || (field === "unitPrice" && n > 10_000_000_000)) return null;
  return String(n);
}

export function ReceiptCellScanEditor({ file, lines, target, marks, read, disabled, fixedItem = false,
  tableRegions, onTableChange, onReadTable, pendingCells, onPendingChange, onPendingRemove,
  onTargetChange, onMarkChange, onAddLine, onApply, onClose }: Props) {
  const key = keyOf(target);
  const [pageChoice, setPageChoice] = useState<{ file: File; target: ReceiptCellTarget; page: number } | null>(null);
  const [editingTable, setEditingTable] = useState<{ file: File; page: number } | null>(null);
  const [invalidSelection, setInvalidSelection] = useState<{ file: File; target: ReceiptCellTarget; page: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState("");
  const job = useRef<AbortController | null>(null);
  const previewInput = useRef<HTMLInputElement>(null);
  const buttonList = useRef<HTMLDivElement>(null);
  const rowShortcut = useRef<HTMLButtonElement>(null);
  const rowPositions = new Map(lines.map((line, index) => [line.key, index]));
  const rowIndex = rowPositions.get(target.lineKey) ?? -1;
  const row = lines[rowIndex];
  const editable = !!row && !disabled && canEdit(row, target.field);
  const presentValue = row ? currentValue(row, target.field) : "";
  const prefix = useId();
  const marksByKey = new Map(marks.map(mark => [keyOf(mark), mark]));
  const activeMark = marksByKey.get(key);
  const page = pageChoice?.file === file && pageChoice.target === target ? pageChoice.page :
    activeMark?.region.page ?? row?.evidence?.source?.page ?? (pageChoice?.file === file ? pageChoice.page : undefined) ??
    marks.at(-1)?.region.page ?? 1;
  const table = tableRegions[page];
  const choosingTable = !table || (editingTable?.file === file && editingTable.page === page);
  const newMark = !choosingTable && !activeMark && editable ? { ...target, suggested: true, region: startingRegion(target, marks, table, row?.evidence?.source?.region) } : null;
  const region = activeMark?.region ?? newMark?.region;
  const currentInvalid = invalidSelection?.file === file && invalidSelection.target === target && invalidSelection.page === page;
  const selectedRegion = !choosingTable && !currentInvalid && region && containsReceiptRegion(table, region) ? region : undefined;
  const candidate = selectedRegion ? pendingCells.find(cell => keyOf(cell) === key && sameReceiptRegion(cell.region, selectedRegion)) : undefined;
  const tableKey = table && [page, table.x, table.y, table.width, table.height].join("/");

  useLayoutEffect(() => {
    if (newMark) onMarkChange(newMark);
  }, [newMark, onMarkChange]);

  useLayoutEffect(() => {
    setReading(false);
    setMessage("");
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [file, key, editable, row?.itemId, page, choosingTable, tableKey, region?.page, region?.x, region?.y, region?.width, region?.height]);

  useLayoutEffect(() => {
    const list = buttonList.current, button = rowShortcut.current;
    if (!list || !button || list.scrollHeight <= list.clientHeight) return;
    const viewport = list.getBoundingClientRect(), item = button.getBoundingClientRect();
    if (item.top < viewport.top + 4) list.scrollTop += item.top - viewport.top - 4;
    else if (item.bottom > viewport.bottom - 4) list.scrollTop += item.bottom - viewport.bottom + 4;
  }, [target, lines.length]);

  if (!row) return null;
  const label = (rowIndex + 1) + "번 " + inventorySheetLabels[target.field];
  if (newMark) marksByKey.set(key, newMark);
  const annotations = Array.from(marksByKey.values()).flatMap(mark => {
    const position = rowPositions.get(mark.lineKey);
    return position === undefined || !table || !containsReceiptRegion(table, mark.region) ? [] : [{
      key: keyOf(mark), label: (position + 1) + "번 " + inventorySheetLabels[mark.field], region: mark.region,
      disabled: !canEdit(lines[position], mark.field),
    }];
  });
  const cancel = () => {
    job.current?.abort();
    job.current = null;
    setReading(false);
  };
  function editableMark(boxKey: string) {
    const mark = marksByKey.get(boxKey);
    const position = mark && rowPositions.get(mark.lineKey);
    return !disabled && mark && position !== undefined && canEdit(lines[position], mark.field) ? mark : undefined;
  }

  function showPage(next: number) {
    if (page === next) return;
    cancel();
    setPageChoice({ file, target, page: next });
    setEditingTable(null);
  }
  function confirmTable(bound: ReceiptRegion) {
    if (disabled || bound.page !== page || !onTableChange(bound)) return;
    setPageChoice({ file, target, page: bound.page });
    setEditingTable(null);
  }
  async function readBox(requested: ReceiptRegion) {
    const region = selectedRegion;
    if (!editable || job.current || !region || !sameReceiptRegion(region, requested)) return;
    if (!onMarkChange({ ...target, region })) {
      setMessage("현재 문서의 행과 선택 영역을 다시 확인하세요.");
      return;
    }
    const controller = new AbortController();
    const previousItemId = row.itemId;
    job.current = controller;
    setReading(true);
    setMessage(label + " 읽는 중");
    try {
      const raw = await read(file, region, value => {
        if (!controller.signal.aborted) setMessage(value.status);
      }, controller.signal);
      if (controller.signal.aborted) return;
      const text = raw.trim().replace(/\s+/gu, " ");
      if (!text && candidate?.value.trim()) {
        setMessage("다시 읽은 글자가 없어 기존 판독 대기값을 유지했습니다.");
        return;
      }
      const stored = onPendingChange({ ...target, region, previous: presentValue, previousItemId, raw, value: text });
      if (!stored) { setMessage("원본이나 셀이 변경되었습니다. 영역을 다시 읽으세요."); return; }
      setMessage(text ? "" : "읽은 글자가 없습니다. 영역을 조정하거나 원본을 보고 값을 입력하세요.");
      requestAnimationFrame(() => { if (!controller.signal.aborted) previewInput.current?.focus(); });
    } catch (error) {
      if (!controller.signal.aborted) {
        if (!candidate) onPendingChange({ ...target, region, previous: presentValue, previousItemId, raw: "", value: "" });
        setMessage((error instanceof Error ? error.message + " " : "") + "영역을 다시 읽거나 원본을 보고 값을 입력하세요.");
      }
    } finally {
      if (job.current === controller) { job.current = null; setReading(false); }
    }
  }
  const proposed = candidate ? cellValue(target.field, candidate.value) : null;
  const initialValue = row.reviewOriginal?.[target.field];
  const comparisonKey = (value: string) => cellValue(target.field, value.normalize("NFKC").replace(/\s+/gu, " ").trim());
  const initialKey = initialValue ? comparisonKey(initialValue) : null;
  const readKey = candidate?.raw ? comparisonKey(candidate.raw) : null;
  const stale = !!candidate && receiptCandidateIsStale(candidate, row);
  const unlinkName = !!row.itemId && target.field === "name" && proposed !== null && proposed !== row.name;
  function apply() {
    if (!editable || reading || !candidate || proposed === null || stale || choosingTable || !table ||
        !containsReceiptRegion(table, candidate.region) || (unlinkName && fixedItem)) return;
    if (onApply(candidate, proposed, unlinkName)) {
      setMessage(label + "에 반영했습니다.");
    } else {
      setMessage("현재 문서에서 적용할 행과 입력값을 다시 확인하세요.");
    }
  }

  const boundaryEditor = <ReceiptRegionEditor key={"table-" + page} file={file} disabled={disabled}
    purpose="table" initialPage={page} initialRegion={table} regionForPage={next => tableRegions[next]}
    requireSelection onPageChange={showPage} actionLabel="표 범위 확정" fullPageAction={confirmTable}
    onRead={confirmTable} onClose={() => { if (table) setEditingTable(null); else onClose(); }} />;
  return <section className="receipt-cell-scan" aria-label="표 셀 원본 스캔">
    {choosingTable ? boundaryEditor : <>
    <div className="rcs-table-tools"><strong>{page}쪽 품목표</strong>
      <button type="button" disabled={disabled} onClick={() => { cancel(); setEditingTable({ file, page }); }}>표 범위 변경</button>
      <button type="button" disabled={disabled || reading} onClick={() => onReadTable(table)}>표 전체 품목 읽기</button>
    </div>
    <div className="rcs-box-list">
      <div className="rcs-box-heading">
        <h3>물품명 박스</h3>
        <button type="button" className="rcs-add" disabled={disabled || fixedItem || lines.length >= 100}
          title={fixedItem ? "발주에 연결된 입고는 같은 물품만 등록합니다." : lines.length >= 100 ? "한 입고 건에는 최대 100개 행을 추가할 수 있습니다." : "새 물품 행과 이름을 읽을 박스를 함께 추가"}
          onClick={() => {
            const lineKey = onAddLine();
            if (lineKey) onTargetChange({ lineKey, field: "name" });
          }}><span aria-hidden="true">＋</span> 물품명 박스 추가</button>
      </div>
      <p>물품 번호를 누르면 해당 박스가 열립니다. 새 박스는 원본의 글자 위로 옮겨 크기를 맞추세요.</p>
      <div className="rcs-row-buttons" ref={buttonList} role="group" aria-label="행별 물품명 박스">
        {lines.map((line, index) => {
          const box = marksByKey.get(keyOf({ lineKey: line.key, field: "name" }));
          const buttonLabel = (index + 1) + "번 물품명";
          return <button key={line.key} ref={line.key === target.lineKey ? rowShortcut : undefined}
            type="button" aria-label={buttonLabel} disabled={disabled}
            aria-pressed={line.key === target.lineKey && target.field === "name"}
            title={(line.name || buttonLabel) + (box ? " · " + box.region.page + "쪽 박스 선택" : " · 박스 만들기")}
            onClick={() => onTargetChange({ lineKey: line.key, field: "name" })}>
            {buttonLabel}{box && <small aria-hidden="true">{box.region.page}쪽</small>}
          </button>;
        })}
      </div>
    </div>
    <div className="rre-targets">
      <label>대상 행
        <select value={target.lineKey} disabled={disabled} onChange={event => {
          const next = lines.find(line => line.key === event.target.value);
          if (next) onTargetChange({ lineKey: next.key, field: canEdit(next, target.field) ? target.field : "quantity" });
        }}>
          {lines.map((line, index) => <option key={line.key} value={line.key}>{index + 1}번 · {line.name || "물품명 미입력"}</option>)}
        </select>
      </label>
      <label>대상 항목
        <select value={target.field} disabled={disabled} onChange={event => onTargetChange({ lineKey: row.key, field: event.target.value as ReceiptCellField })}>
          {fields.map(field => <option key={field} disabled={!canEdit(row, field)} value={field}>{inventorySheetLabels[field]}</option>)}
        </select>
      </label>
    </div>
    <div className="rcs-row-buttons" role="group" aria-label={(rowIndex + 1) + "번 재판독할 항목"}>
      {fields.slice(0, 5).map(field => <button key={field} type="button" aria-pressed={target.field === field}
        disabled={disabled || !canEdit(row, field)} onClick={() => onTargetChange({ lineKey: row.key, field })}>
        {inventorySheetLabels[field]} 영역
      </button>)}
    </div>
    <ReceiptRegionEditor file={file} initialPage={page} limitRegion={table} limitForPage={next => tableRegions[next]}
      disabled={!editable || reading} cell={{
      key, label, annotations, activation: target,
      onActivate: nextKey => {
        const mark = editableMark(nextKey);
        if (mark) onTargetChange({ lineKey: mark.lineKey, field: mark.field });
      },
      onRegionChange: (nextKey, nextRegion) => {
        const mark = editableMark(nextKey);
        if (mark) onMarkChange({ lineKey: mark.lineKey, field: mark.field, region: nextRegion });
      },
      onSelectionInvalid: () => {
        cancel(); setInvalidSelection({ file, target, page }); setMessage("");
      },
      onSelectionValid: () => setInvalidSelection(null),
      onPageChange: showPage,
    }}
      onRead={region => void readBox(region)} onClose={() => { cancel(); onClose(); }} />
    {reading && <button type="button" onClick={() => { cancel(); setMessage("글자 읽기를 취소했습니다."); }}>글자 읽기 취소</button>}
    {selectedRegion && <div className="rre-review" role="group" aria-labelledby={prefix + "-review"}>
      <strong id={prefix + "-review"}>{selectedRegion.page}쪽 · {label} {candidate ? "판독 결과" : (activeMark ?? newMark)?.suggested ? "제안 영역" : "판독할 영역"}</strong>
      <div className="rcs-compare">
        <ReceiptRegionExcerpt file={file} region={selectedRegion} />
        {candidate && <div className="rcs-compare-value">
          <p aria-label="자동 추출값 대조"><strong>{initialKey === null ? "자동 추출값 미확인" : readKey === null ? "영역 판독값 미확인" :
            initialKey === readKey ? "자동 추출값과 일치" : "자동 추출값과 다름"}</strong>
            {initialValue && <> · 최초 {initialValue}</>}{candidate.raw && <> · 재판독 {candidate.raw}</>}</p>
          <p>현재 검수표 · {presentValue || "미입력"}</p>
          <label>판독값 수정
            <input ref={previewInput} value={candidate.value} disabled={!editable || reading} autoComplete="off"
              aria-invalid={!!candidate.value && proposed === null} aria-describedby={prefix + "-hint"}
              onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
              onChange={event => onPendingChange({ ...candidate, value: event.target.value })} />
          </label>
          <small id={prefix + "-hint"}>{stale ? "검수표 값이 바뀌었습니다. 최신 값과 대조해 영역을 다시 읽으세요."
            : candidate.value && proposed === null ? (target.field === "quantity" ? "1~1,000,000 사이의 정수 수량을 입력하세요." : target.field === "unitPrice" || target.field === "amount" ? "해당 칸의 금액 하나를 원 단위로 입력하세요." : "셀에 들어갈 글자의 길이를 확인하세요.")
            : "원본과 대조한 뒤 이 셀에 반영하세요."}</small>
        </div>}
      </div>
      {unlinkName && <p className="rcs-unlink-note">{fixedItem ? "발주에 연결된 물품명은 유지됩니다. 원본과 일치하는 값을 확인하세요." : <>반영하면 이 입고 행을 새 물품으로 등록할 수 있습니다. 원장에 있는 ‘{row.name}’의 기록은 그대로 유지됩니다.</>}</p>}
      {candidate && <button type="button" className="si-primary" disabled={!editable || reading || proposed === null || stale || (fixedItem && unlinkName)} onClick={apply}>
        {unlinkName && !fixedItem ? "연결 해제 후 표에 반영" : "표에 반영"}
      </button>}
    </div>}
    </>}
    {!!pendingCells.length && <div className="rcs-pending">
      <table aria-label="판독 대기 셀"><caption>판독 대기 셀 {pendingCells.length}개</caption>
        <thead><tr><th scope="col">행 · 항목</th><th scope="col">판독 원문</th><th scope="col">검수 값</th><th scope="col">처리</th></tr></thead>
        <tbody>{pendingCells.map(cell => {
          const position = rowPositions.get(cell.lineKey);
          if (position === undefined) return null;
          const line = lines[position], cellLabel = (position + 1) + "번 " + inventorySheetLabels[cell.field];
          const current = keyOf(cell) === key && !choosingTable && cell.region.page === page;
          return <tr key={keyOf(cell)}><th scope="row">{cellLabel}<small>{cell.region.page}쪽</small></th>
            <td>{cell.raw || "판독되지 않음"}</td>
            <td><input aria-label={cellLabel + " 대기값"} value={cell.value} disabled={disabled || !canEdit(line, cell.field) || reading && current}
              onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
              onChange={event => onPendingChange({ ...cell, value: event.target.value })} />
              {receiptCandidateIsStale(cell, line) && <small>검수표 값 변경 · 다시 읽기 필요</small>}
            </td>
            <td><button type="button" disabled={disabled} onClick={() => {
              cancel(); setEditingTable(null); setInvalidSelection(null);
              const next = { lineKey: cell.lineKey, field: cell.field };
              setPageChoice({ file, target: next, page: cell.region.page }); onTargetChange(next);
              requestAnimationFrame(() => previewInput.current?.focus());
            }}>원본 대조</button>
            <button type="button" disabled={disabled} aria-label={cellLabel + " 판독값 제외"} onClick={() => {
              if (current) cancel();
              onPendingRemove(cell);
            }}>제외</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {message && <p role="status" className="rre-status">{message}</p>}
  </section>;
}
