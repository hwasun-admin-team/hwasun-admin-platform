import { useState } from "react";
import type { InventoryReceiptPreview } from "./inventory-receipt";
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
};

/** Crop cells and corrections live only with this document's pending region result. */
export function ReceiptRegionSourceSheet({ candidate, filename, page, date, disabled, current, notify }: Props) {
  const [reset, setReset] = useState(0);
  const tables = candidate.preview.sourceTables;
  if (!tables?.some(table => table.rows.length)) return null;
  return <>
    <ReceiptSourceGrid key={reset} regionPage={page} tables={tables} filename={filename} date={date}
      vendor="" scope={null} disabled={disabled} initiallyOpen initialDraft={candidate.sourceDraft}
      onDraft={draft => { if (current()) candidate.sourceDraft = draft; }}
      onEditTable={() => {
        if (!current() || candidate.sourcePending) return;
        candidate.sourcePending = true;
        notify();
      }}
      onApply={lines => {
        if (!current()) return false;
        candidate.preview.lines = lines;
        candidate.sourcePending = false;
        notify();
        return true;
      }} />
    {candidate.sourcePending && <div className="si-actions" role="status">
      <span>선택한 행을 임시 품목표에 적용한 뒤 입고 초안으로 옮기세요.</span>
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
