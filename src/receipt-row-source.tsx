import { retainReceiptPreview } from "./receipt-image";
import { useEffect, useId, useMemo, useState } from "react";
import type { ReceiptCellMark } from "./receipt-cell-scan";
import { receiptPhotoFrame } from "./receipt-photo-frame";
import { PreviewCanvas, ReceiptRegionExcerpt, useReceiptPreview, type ReceiptRegion } from "./receipt-region-editor";

/** Framing here affects display only; the box editor and OCR still receive the original File. */
export function ReceiptSourcePreview({ file, initialPage = 1, showWhole = false }: { file: File; initialPage?: number; showWhole?: boolean }) {
  const id = useId();
  useEffect(() => retainReceiptPreview(file), [file]);
  const [chosen, setChosen] = useState({ file, page: initialPage });
  const page = chosen.file === file ? chosen.page : initialPage;
  const [attempt, setAttempt] = useState(0);
  const [zoomed, setZoomed] = useState<File | null>(null);
  const [whole, setWhole] = useState<File | null>(showWhole ? file : null);
  const { current, pageCount } = useReceiptPreview(file, page, attempt);
  const canvas = current && "preview" in current ? current.preview.canvas : null;
  const frame = useMemo(() => canvas && !/\.pdf$/iu.test(file.name) ? receiptPhotoFrame(canvas) : null, [file, canvas]);
  const clipped = !!frame && frame.width * frame.height < .999 && whole !== file;
  return <figure className="si-source-photo" aria-labelledby={id}>
    <figcaption id={id}>{file.name} · {page}쪽</figcaption>
    {pageCount > 1 && <label>원본 페이지 <select aria-label="원본 페이지" value={page} onChange={e => setChosen({ file, page: Number(e.target.value) })}>
      {Array.from({ length: pageCount }, (_, index) => <option key={index} value={index + 1}>{index + 1}쪽</option>)}</select></label>}
    {canvas && <div className="si-source-photo-stage" data-zoomed={zoomed === file} tabIndex={zoomed === file ? 0 : undefined} role="group" aria-label={page + "쪽 증빙 원본"}>
      <div className="si-source-photo-frame" style={{
        aspectRatio: String(canvas.width * (clipped ? frame.width : 1) / (canvas.height * (clipped ? frame.height : 1))),
        minWidth: zoomed === file ? canvas.width * (clipped ? frame.width : 1) : undefined,
        maxWidth: zoomed === file ? "none" : `min(100%, ${48 * canvas.width * (clipped ? frame.width : 1) / (canvas.height * (clipped ? frame.height : 1))}vh)`,
      }}>
        <div style={clipped ? { width: (100 / frame.width) + "%", left: (-100 * frame.x / frame.width) + "%",
          top: (-100 * frame.y / frame.height) + "%" } : undefined}><PreviewCanvas canvas={canvas}/></div>
      </div>
    </div>}
    {canvas && <button type="button" aria-pressed={zoomed === file} onClick={() => setZoomed(zoomed === file ? null : file)}>
      {zoomed === file ? "화면에 맞추기" : "원본 크게 보기"}</button>}
    {frame && frame.width * frame.height < .999 && <button type="button" aria-pressed={whole === file}
      onClick={() => setWhole(whole === file ? null : file)}>{clipped ? "잘린 부분 포함 전체 원본 보기" : "영수증 중심 보기"}</button>}
    {!current && <p role="status">원본을 불러오는 중입니다.</p>}
    {current && "error" in current && <p role="alert">{current.error} <button type="button" onClick={() => setAttempt(n => n + 1)}>다시 열기</button></p>}
  </figure>;
}

type RowProps = {
  file: File; lineKey: string; marks: readonly ReceiptCellMark[];
  defaultExpanded?: boolean; sourceRegion?: ReceiptRegion; sourcePage?: number; sourceRow?: number; raw?: string;
};

export function ReceiptRowSource({ file, lineKey, marks, sourceRegion, sourcePage, sourceRow, raw, defaultExpanded }: RowProps) {
  const boxes = marks.filter(mark => mark.lineKey === lineKey && !mark.suggested);
  const page = boxes.at(-1)?.region.page ?? sourceRegion?.page ?? sourcePage ?? 1;
  const samePage = boxes.map(mark => mark.region).filter(region => region.page === page);
  let area = sourceRegion;
  if (samePage.length) {
    const x = Math.min(...samePage.map(r => r.x)), y = Math.min(...samePage.map(r => r.y));
    area = { page, x, y, width: Math.max(...samePage.map(r => r.x + r.width)) - x,
      height: Math.max(...samePage.map(r => r.y + r.height)) - y };
  }
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [fullPage, setFullPage] = useState<{file: File; key: string; page: number} | null>(null);
  const showFull = fullPage?.file === file && fullPage.key === lineKey && fullPage.page === page;
  const expanded = chosen ?? (!!defaultExpanded && !!area);
  return <details className="si-row-source" open={expanded} onToggle={e => { if (e.currentTarget.open !== expanded) setChosen(e.currentTarget.open); }}>
    <summary>행 원본 보기{(sourcePage || sourceRegion || boxes.length > 0) && " · " + page + "쪽"}{sourceRow && " " + sourceRow + "행"}</summary>
    {expanded && <>
      {raw && <p className="si-row-source-text">{raw}</p>}
      {area && !showFull ? <ReceiptRegionExcerpt file={file} region={area}/> : <ReceiptSourcePreview key={page} file={file} initialPage={page} showWhole={showFull}/>}
      {area && <button type="button" aria-pressed={showFull} onClick={() => setFullPage(showFull ? null : { file, key: lineKey, page })}>
        {showFull ? "행 영역으로 돌아가기" : "이 행의 전체 원본 보기"}</button>}
    </>}
  </details>;
}
