import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { renderReceiptPreview, type ReceiptImageRegion } from "./receipt-ocr";
import "./receipt-region-editor.css";

export type ReceiptRegion = ReceiptImageRegion;
type Props = { file: File; onRead: (region: ReceiptRegion) => void; onClose: () => void; disabled?: boolean };
const edges = ["left", "top", "right", "bottom"] as const;
type Edge = typeof edges[number];
type Bounds = Record<Edge, number | "">;
const edgeLabels: Record<Edge, string> = { left: "왼쪽", top: "위쪽", right: "오른쪽", bottom: "아래쪽" };
const fullPage: Bounds = { left: 0, top: 0, right: 100, bottom: 100 };
type Point = { x: number; y: number };
type Preview = Awaited<ReturnType<typeof renderReceiptPreview>>;
type PreviewResult = { file: File; area: string; attempt: number } & ({ preview: Preview } | { error: string });

function toRegion(page: number, { left, top, right, bottom }: Bounds): ReceiptRegion | null {
  if (left === "" || top === "" || right === "" || bottom === "") return null;
  if (![left, top, right, bottom].every(Number.isFinite) || left < 0 || top < 0 || right > 100 || bottom > 100 || right - left < 1 || bottom - top < 1) return null;
  return { page, x: left / 100, y: top / 100, width: (right - left) / 100, height: (bottom - top) / 100 };
}

function pointerPoint(event: PointerEvent<HTMLDivElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect();
  const percent = (offset: number, length: number) => Math.round(Math.max(0, Math.min(1, offset / length)) * 1000) / 10;
  return { x: percent(event.clientX - rect.left, rect.width), y: percent(event.clientY - rect.top, rect.height) };
}

function dragBounds(first: Point, last: Point): Bounds {
  return { left: Math.min(first.x, last.x), right: Math.max(first.x, last.x), top: Math.min(first.y, last.y), bottom: Math.max(first.y, last.y) };
}

function PreviewCanvas({ canvas }: { canvas: HTMLCanvasElement }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    host.current?.replaceChildren(canvas);
    return () => canvas.remove();
  }, [canvas]);
  return <div ref={host} className="rre-image" aria-hidden="true" />;
}

function useReceiptPreview(file: File, page: number, attempt: number, region?: ReceiptRegion) {
  const { x = 0, y = 0, width = 1, height = 1 } = region ?? {};
  const area = [page, x, y, width, height].join("/");
  const [result, setResult] = useState<PreviewResult | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let rendered: HTMLCanvasElement | null = null;
    void renderReceiptPreview(file, page, controller.signal, { x, y, width, height }).then(value => {
      if (controller.signal.aborted) {
        value.canvas.width = value.canvas.height = 0;
        return;
      }
      rendered = value.canvas;
      setResult({ file, area, attempt, preview: value });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ file, area, attempt, error: error instanceof Error ? error.message : "미리보기를 열지 못했습니다." });
    });
    return () => {
      controller.abort();
      if (rendered) rendered.width = rendered.height = 0;
    };
  }, [file, page, x, y, width, height, area, attempt]);
  return {
    current: result?.file === file && result.area === area && result.attempt === attempt ? result : null,
    pageCount: result?.file === file && "preview" in result ? result.preview.pageCount : 0,
  };
}

export function ReceiptRegionExcerpt({ file, region }: { file: File; region: ReceiptRegion }) {
  const uid = useId();
  const [attempt, setAttempt] = useState(0);
  const [enlarged, setEnlarged] = useState(false);
  const { current } = useReceiptPreview(file, region.page, attempt, region);
  return <figure className="receipt-region-excerpt" aria-labelledby={uid}>
    <figcaption id={uid}>{region.page}쪽에서 선택한 원본 영역</figcaption>
    {!current ? <p role="status">원본 영역을 준비하고 있습니다.</p> : "error" in current ? <div role="alert">
      <p>{current.error}</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>원본 영역 다시 열기</button>
    </div> : <>
      <div className="rre-excerpt-scroll" data-enlarged={enlarged} tabIndex={0} role="region" aria-labelledby={uid}>
        <PreviewCanvas canvas={current.preview.canvas} />
      </div>
      <button type="button" aria-pressed={enlarged} onClick={() => setEnlarged(value => !value)}>원본 크기로 보기</button>
    </>}
  </figure>;
}

export function ReceiptRegionEditor({ file, onRead, onClose, disabled = false }: Props) {
  const uid = useId();
  const [pageSelection, setPageSelection] = useState({ file, page: 1 });
  const page = pageSelection.file === file ? pageSelection.page : 1;
  const [attempt, setAttempt] = useState(0);
  const { current, pageCount } = useReceiptPreview(file, page, attempt);
  const [selection, setSelection] = useState({ file, page, bounds: fullPage });
  const drag = useRef<{ pointerId: number; origin: Point; previous: Bounds } | null>(null);
  const preview = current && "preview" in current ? current.preview : null;
  const bounds = selection.file === file && selection.page === page ? selection.bounds : fullPage;
  const region = toRegion(page, bounds);
  const locked = disabled || !preview;

  useEffect(() => { drag.current = null; }, [file, page, attempt]);

  const update = (next: Bounds) => setSelection({ file, page, bounds: next });
  function start(event: PointerEvent<HTMLDivElement>) {
    if (locked || !event.isPrimary || event.button !== 0 || drag.current) return;
    drag.current = { pointerId: event.pointerId, origin: pointerPoint(event), previous: bounds };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    if (locked || drag.current?.pointerId !== event.pointerId) return;
    const next = dragBounds(drag.current.origin, pointerPoint(event));
    if (toRegion(page, next)) update(next);
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    if (drag.current?.pointerId !== event.pointerId) return;
    const next = dragBounds(drag.current.origin, pointerPoint(event));
    update(cancelled || locked || !toRegion(page, next) ? drag.current.previous : next);
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return <section className="receipt-region-editor" aria-labelledby={`${uid}-heading`}>
    <header className="rre-heading">
      <h3 id={`${uid}-heading`}>품목 영역 선택</h3>
      <button type="button" onClick={onClose}>닫기</button>
    </header>
    <p id={`${uid}-help`}>품명·단가·수량·금액의 머리글과 품목 행을 함께 드래그하세요. 아래에서 선택 범위를 숫자로 조정할 수 있습니다.</p>
    {pageCount > 1 && <label className="rre-pages">문서 페이지
      <select value={page} disabled={disabled} onChange={event => {
        const nextPage = Number(event.target.value);
        setPageSelection({ file, page: nextPage });
        setSelection({ file, page: nextPage, bounds: fullPage });
      }}>{Array.from({ length: pageCount }, (_, i) => <option key={i} value={i + 1}>{i + 1} / {pageCount}쪽</option>)}</select>
    </label>}
    {!current && <p role="status">원본 미리보기를 준비하고 있습니다.</p>}
    {current && "error" in current && <div role="alert" className="rre-error"><p>{current.error}</p>
      <button type="button" disabled={disabled} onClick={() => setAttempt(value => value + 1)}>미리보기 다시 열기</button>
      {page > 1 && <button type="button" disabled={disabled} onClick={() => setPageSelection({ file, page: 1 })}>첫 페이지로</button>}
    </div>}
    {preview && <>
      <div className="rre-view" role="group" aria-label={`${page}쪽 원본과 품목 선택 범위`} aria-describedby={`${uid}-help`}>
        <div className="rre-surface" style={{ width: `min(100%, ${65 * preview.canvas.width / preview.canvas.height}vh)` }}
          onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event, false)} onPointerCancel={event => finish(event, true)}
          onLostPointerCapture={event => { if (event.pointerId === drag.current?.pointerId) { update(drag.current.previous); drag.current = null; } }}>
          <PreviewCanvas canvas={preview.canvas} />
          {region && <div className="rre-selection" aria-hidden="true" style={{ left: `${bounds.left}%`, top: `${bounds.top}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%` }} />}
        </div>
      </div>
      <details className="rre-coordinates"><summary>선택 범위 조정 (%)</summary>
        <fieldset disabled={locked}><legend>페이지 왼쪽 위에서부터의 위치 (%)</legend>
          <div>{edges.map(edge => <label key={edge}>{edgeLabels[edge]}<input type="number" inputMode="decimal" step="0.1" min="0" max="100" value={bounds[edge]}
            onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
            onChange={event => update({ ...bounds, [edge]: event.target.value === "" ? "" : Number(event.target.value) })} /></label>)}</div>
        </fieldset>
      </details>
      {!region && <p className="rre-error" role="status">0~100% 사이에서 오른쪽과 아래쪽 끝을 시작점보다 1% 이상 크게 지정하세요.</p>}
      <div className="rre-actions"><button type="button" disabled={locked} onClick={() => update(fullPage)}>전체 영역 선택</button>
        <button type="button" className="si-primary" disabled={locked || !region} onClick={() => { if (!locked && region) onRead(region); }}>선택 영역 다시 읽기</button>
      </div>
    </>}
  </section>;
}
