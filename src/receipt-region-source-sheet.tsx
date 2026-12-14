import { useMemo, useState } from "react";
import type { InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import type { InventoryReceiptLine, InventoryReceiptPreview } from "./inventory-receipt";
import { suggestedRegionSelection } from "./receipt-source-selection";
import { receiptItemTable } from "./receipt-layout-table";
import { ReceiptSourceGrid, type ReceiptSourceGridDraft } from "./receipt-source-review";

type RegionCandidate = {
  preview: InventoryReceiptPreview;
  sourceDraft?: ReceiptSourceGridDraft;
  sourcePending?: boolean;
};

type Props = {
  candidate: RegionCandidate;
  filename: string;
  page: number;
  date: string;
  disabled: boolean;
  current: () => boolean;
  notify: () => void;
  allowReplace: boolean;
  onApply: (lines: InventoryReceiptLine[], replace: boolean) => boolean;
};

/** Keep the raw crop intact. Only join lines the parser actually attributed
 * to one item. Retain other source rows for manual column and row selection. */
export function regionReviewTables(preview: InventoryReceiptPreview) {
  const tables = preview.sourceTables ?? [];
  // A POS receipt can print the title, code and figures on separate lines.
  // Expose the already paired values for selection, and keep the raw grid available.
  // Keep the original table first if it identifies additional titles, even
  // when a missing quantity prevented the POS parser from pairing one of them.
  if (tables.length === 1 && suggestedRegionSelection(tables[0]).indices.length <= preview.lines.length &&
      preview.lines.some(line => line.quantity != null && line.unitPrice != null) &&
      preview.lines.every(line => line.evidence && !line.evidence.source.sheet && line.name && line.evidence.source.row > 0)) {
    const rows: InventoryEvidenceTableRow[] = preview.lines.map(line => {
      const { row, page, region, printedNumber } = line.evidence!.source;
      return { row, page, region, printedNumber, cells: [line.name, line.spec, String(line.quantity ?? ""),
        line.unitSuggested ? "" : line.unit, String(line.unitPrice ?? ""), String(line.evidence!.lineAmount ?? "")] };
    });
    if (new Set(rows.map(row => row.row)).size === rows.length) {
      rows.unshift({ row: 0, cells: ["품명", "규격", "수량", "단위", "단가", "금액"] });
      return [{ sheet: "영수증 품목", headerRow: 0, rows }, ...tables];
    }
  }
  return tables.map(table => {
    const sources = preview.lines.flatMap(line => {
      const source = line.evidence?.source;
      return source?.sheet === table.sheet ? [source] : [];
    });
    if (!sources.length) return table;
    const key = (row: { page?: number; row: number }) => [row.page, row.row].join(":");
    const positions = new Map(sources.map(source => [key(source), source]));
    const replacements = new Map<string, InventoryEvidenceTableRow>();
    const joined = new Set<string>();
    if (sources.some(source => source.continuationRows?.length) || table.rows.some(row => row.rereadCells)) {
      for (const row of receiptItemTable(table).rows) {
        const source = positions.get(key(row));
        if (!source || row.continuationRows?.join() !== source.continuationRows?.join()) continue;
        if (row.continuationRows?.length || row.rereadCells) replacements.set(key(row), row);
        for (const id of row.continuationRows ?? []) joined.add(key({ page: row.page, row: id }));
      }
    }
    const rows = table.rows.flatMap(raw => {
      const id = key(raw);
      if (joined.has(id)) return [];
      const row = replacements.get(id) ?? raw;
      const region = positions.get(id)?.region;
      return [region ? { ...row, region } : row];
    });
    return { ...table, rows };
  });
}

/** Crop cells and corrections live only with this document's pending region result. */
export function ReceiptRegionSourceSheet({ candidate, filename, page, date, disabled, current, notify, allowReplace, onApply }: Props) {
  const [reset, setReset] = useState(0);
  const tables = useMemo(() => regionReviewTables(candidate.preview), [candidate.preview]);
  if (!tables.some(table => table.rows.length)) return null;
  return <>
    <ReceiptSourceGrid key={reset} regionPage={page} tables={tables} filename={filename} date={date}
      vendor="" scope={null} disabled={disabled} initiallyOpen initialDraft={candidate.sourceDraft} allowReplace={allowReplace}
      onDraft={draft => { if (current()) candidate.sourceDraft = draft; }}
      onEditTable={() => {
        if (!current() || candidate.sourcePending) return;
        candidate.sourcePending = true;
        notify();
      }}
      onApply={(lines, table, replace) => {
        if (!current()) return false;
        // A row selection alone must not discard the parser's literal cell coordinates,
        // wrapped titles or uncertain readings. Explicit remapping and edits take precedence.
        const draft = candidate.sourceDraft?.sheets[tables.indexOf(table)];
        const selected = lines.map(line => {
          const source = line.evidence?.source;
          if (!source || draft?.mapping) return line;
          const index = table.rows.findIndex(row => row.row === source.row && row.page === source.page);
          if (index < 0 || draft?.changes?.[index]) return line;
          const matches = candidate.preview.lines.filter(proposal => {
            const original = proposal.evidence?.source;
            return original && original.page === source.page && original.row === source.row &&
              (tables.length === 1 || original.sheet === table.sheet || !original.sheet && table === tables[0]) && proposal.name === line.name;
          });
          return matches.length === 1 ? matches[0] : line;
        });
        return onApply(selected, !!replace);
      }} />
    {candidate.sourcePending && <div className="si-actions" role="status">
      <button type="button" disabled={disabled} onClick={() => {
        if (!current()) return;
        delete candidate.sourceDraft;
        candidate.sourcePending = false;
        setReset(value => value + 1);
        notify();
      }}>원문 표 수정 취소</button>
    </div>}
  </>;
}
