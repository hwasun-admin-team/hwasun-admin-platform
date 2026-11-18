import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { renderReceiptPreview, type ReceiptImageRegion } from "./receipt-ocr";
import "./receipt-region-editor.css";

export type ReceiptRegion = ReceiptImageRegion;
type Props = { file: File; onRead: (region: ReceiptRegion) => void; onClose: () => void; disabled?: boolean; purpose?: "items" | "metadata" };
const edges = ["left", "top", "right", "bottom"] as const;
type Edge = typeof edges[number];
type Bounds = Record<Edge, number | "">;
const cornerNames = {
  "top-left": "왼쪽 위", "top-right": "오른쪽 위",
  "bottom-left": "왼쪽 아래", "bottom-right": "오른쪽 아래",
} as const;
type Corner = keyof typeof cornerNames;
const corners = Object.keys(cornerNames) as Corner[];
type Drag = { pointerId: number; origin: Point; previous: Bounds; corner?: Corner };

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

function resizeCorner(previous: Bounds, corner: Corner, dx: number, dy: number): Bounds {
  const horizontal = corner.endsWith("left") ? "left" : "right";
  const vertical = corner.startsWith("top") ? "top" : "bottom";
  const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)) * 10) / 10;
  return { ...previous,
    [horizontal]: clamp(Number(previous[horizontal]) + dx, horizontal === "left" ? 0 : Number(previous.left) + 1, horizontal === "left" ? Number(previous.right) - 1 : 100),
    [vertical]: clamp(Number(previous[vertical]) + dy, vertical === "top" ? 0 : Number(previous.top) + 1, vertical === "top" ? Number(previous.bottom) - 1 : 100),
  };
}

function draggedBounds(drag: Drag, point: Point) {
  return drag.corner ? resizeCorner(drag.previous, drag.corner, point.x - drag.origin.x, point.y - drag.origin.y) : dragBounds(drag.origin, point);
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

export function ReceiptRegionEditor({ file, onRead, onClose, disabled = false, purpose = "items" }: Props) {
  const uid = useId();
  const [pageSelection, setPageSelection] = useState({ file, page: 1 });
  const page = pageSelection.file === file ? pageSelection.page : 1;
  const [attempt, setAttempt] = useState(0);
  const { current, pageCount } = useReceiptPreview(file, page, attempt);
  const [selection, setSelection] = useState({ file, page, bounds: fullPage });
  const drag = useRef<Drag | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const zoomRegion = useRef<ReceiptRegion | null>(null);
  const [enlarged, setEnlarged] = useState(false);
  const subject = purpose === "metadata" ? "거래일·거래처" : "품목";
  const isMetadata = purpose === "metadata";
  const preview = current && "preview" in current ? current.preview : null;
  const bounds = selection.file === file && selection.page === page ? selection.bounds : fullPage;
  const region = toRegion(page, bounds);
  const locked = disabled || !preview;

  useEffect(() => { drag.current = null; zoomRegion.current = null; setEnlarged(false); }, [file, page, attempt]);
  useLayoutEffect(() => {
    const viewport = view.current, area = zoomRegion.current;
    if (!viewport || !enlarged || !area) return;
    const offset = (start: number, span: number, total: number, visible: number) =>
      span * total >= visible ? start * total - 12 : (start + span / 2) * total - visible / 2;
    viewport.scrollLeft = offset(area.x, area.width, viewport.scrollWidth, viewport.clientWidth);
    viewport.scrollTop = offset(area.y, area.height, viewport.scrollHeight, viewport.clientHeight);
  }, [enlarged]);

  const update = (next: Bounds) => setSelection({ file, page, bounds: next });
  function start(event: PointerEvent<HTMLDivElement>) {
    if (locked || !event.isPrimary || event.button !== 0 || drag.current) return;
    const corner = (event.target as HTMLElement).closest<HTMLElement>("[data-corner]")?.dataset.corner as Corner | undefined;
    if (enlarged && event.pointerType === "touch" && !corner) return;
    drag.current = { pointerId: event.pointerId, origin: pointerPoint(event), previous: bounds, corner };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    if (locked || drag.current?.pointerId !== event.pointerId) return;
    const next = draggedBounds(drag.current, pointerPoint(event));
    if (toRegion(page, next)) update(next);
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    if (drag.current?.pointerId !== event.pointerId) return;
    const next = draggedBounds(drag.current, pointerPoint(event));
    update(cancelled || locked || !toRegion(page, next) ? drag.current.previous : next);
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function nudge(event: KeyboardEvent<HTMLButtonElement>, corner: Corner) {
    if (locked || !region || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    update(resizeCorner(bounds, corner, dx, dy));
  }

  return <section className="receipt-region-editor" aria-labelledby={`${uid}-heading`}>
    <header className="rre-heading">
      <h3 id={`${uid}-heading`}>{subject} 영역 선택</h3>
      <button type="button" onClick={onClose}>닫기</button>
    </header>
    <p id={`${uid}-help`}>{isMetadata ? "거래일·거래처가 보이게" : "품명·수량·단가·금액이 함께 보이게"} 네 모서리를 움직이세요. 원본 위를 드래그하면 새 범위를 그릴 수 있습니다.</p>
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
      <div className="rre-view-tools"><button type="button" aria-pressed={enlarged}
        onClick={() => { zoomRegion.current = region; setEnlarged(value => !value); }}>원본 확대</button>
        {enlarged && <span>화면을 밀어 이동하고 모서리를 끌어 조정하세요.</span>}
      </div>
      <div ref={view} className="rre-view" role="group" aria-label={`${page}쪽 원본과 ${subject} 선택 범위`} aria-describedby={`${uid}-help`} data-enlarged={enlarged} tabIndex={enlarged ? 0 : undefined}>
        <div className="rre-surface" style={{ width: enlarged ? `max(160%, ${preview.canvas.width}px)` : `min(100%, ${65 * preview.canvas.width / preview.canvas.height}vh)` }}
          onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event, false)} onPointerCancel={event => finish(event, true)}
          onLostPointerCapture={event => { if (event.pointerId === drag.current?.pointerId) { update(drag.current.previous); drag.current = null; } }}>
          <PreviewCanvas canvas={preview.canvas} />
          {region && <div className="rre-selection" style={{ left: `${bounds.left}%`, top: `${bounds.top}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%` }}>
            {corners.map(corner => <button type="button" key={corner} data-corner={corner} className="rre-corner" disabled={locked}
              aria-label={cornerNames[corner] + " 모서리 조정"} aria-describedby={`${uid}-keyboard`}
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" onKeyDown={event => nudge(event, corner)} />)}
          </div>}
        </div>
      </div>
      <details className="rre-coordinates"><summary>선택 범위 조정 (%)</summary>
        <p id={`${uid}-keyboard`}>모서리에 초점을 두고 방향키로 1%, Shift와 방향키로 5%씩 조정할 수도 있습니다.</p>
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
