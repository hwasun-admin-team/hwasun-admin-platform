import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { renderReceiptPreview, type ReceiptImageRegion } from "./receipt-ocr";
import "./receipt-region-editor.css";

export type ReceiptRegion = ReceiptImageRegion;
type CellSelection = {
  key: string; label: string; activation?: object;
  annotations: readonly { key: string; label: string; region: ReceiptRegion; disabled?: boolean }[];
  onActivate: (key: string) => void;
  onRegionChange: (key: string, region: ReceiptRegion) => void;
  onPageChange?: (page: number) => void;
  onSelectionInvalid?: () => void;
};
type Props = {
  file: File; onRead: (region: ReceiptRegion) => void; onClose: () => void;
  disabled?: boolean; purpose?: "items" | "metadata"; cell?: CellSelection;
};
const edges = ["left", "top", "right", "bottom"] as const;
type Edge = typeof edges[number];
type Bounds = Record<Edge, number | "">;
const cornerNames = {
  "top-left": "왼쪽 위", "top-right": "오른쪽 위",
  "bottom-left": "왼쪽 아래", "bottom-right": "오른쪽 아래",
} as const;
type Corner = keyof typeof cornerNames;
const corners = Object.keys(cornerNames) as Corner[];
type Drag = {
  pointerId: number; file: File; page: number; key?: string; origin: Point; previous: Bounds;
  mode: "draw" | "move" | "resize"; corner?: Corner; box: HTMLElement | null; surface: HTMLDivElement;
  next?: Bounds; frame?: number; keys: AbortController;
};

const edgeLabels: Record<Edge, string> = { left: "왼쪽", top: "위쪽", right: "오른쪽", bottom: "아래쪽" };
const fullPage: Bounds = { left: 0, top: 0, right: 100, bottom: 100 };
const emptyBounds: Bounds = { left: 0, top: 0, right: "", bottom: "" };

function regionBounds(region: ReceiptRegion): Bounds {
  const percent = (n: number) => Math.round(n * 1e9) / 1e7;
  return { left: percent(region.x), top: percent(region.y), right: percent(region.x + region.width), bottom: percent(region.y + region.height) };
}

type Point = { x: number; y: number };
type Preview = Awaited<ReturnType<typeof renderReceiptPreview>>;
type PreviewResult = { file: File; area: string; attempt: number } & ({ preview: Preview } | { error: string });

function toRegion(page: number, { left, top, right, bottom }: Bounds, minSpan: number): ReceiptRegion | null {
  if (left === "" || top === "" || right === "" || bottom === "") return null;
  if (![left, top, right, bottom].every(Number.isFinite) || left < 0 || top < 0 || right > 100 || bottom > 100 || right - left + 1e-8 < minSpan || bottom - top + 1e-8 < minSpan) return null;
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

function resizeCorner(previous: Bounds, corner: Corner, dx: number, dy: number, minSpan: number): Bounds {
  const horizontal = corner.endsWith("left") ? "left" : "right";
  const vertical = corner.startsWith("top") ? "top" : "bottom";
  const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)) * 10) / 10;
  return { ...previous,
    [horizontal]: clamp(Number(previous[horizontal]) + dx, horizontal === "left" ? 0 : Number(previous.left) + minSpan, horizontal === "left" ? Number(previous.right) - minSpan : 100),
    [vertical]: clamp(Number(previous[vertical]) + dy, vertical === "top" ? 0 : Number(previous.top) + minSpan, vertical === "top" ? Number(previous.bottom) - minSpan : 100),
  };
}

function draggedBounds(drag: Drag, point: Point, minSpan: number) {
  const dx = point.x - drag.origin.x, dy = point.y - drag.origin.y;
  if (drag.corner) return resizeCorner(drag.previous, drag.corner, dx, dy, minSpan);
  return drag.mode === "move" ? moveBounds(drag.previous, dx, dy) : dragBounds(drag.origin, point);
}

function moveBounds(previous: Bounds, dx: number, dy: number): Bounds {
  const left = Number(previous.left), top = Number(previous.top), right = Number(previous.right), bottom = Number(previous.bottom);
  const x = Math.max(-left, Math.min(100 - right, dx)), y = Math.max(-top, Math.min(100 - bottom, dy));
  return { left: left + x, right: right + x, top: top + y, bottom: bottom + y };
}

function position(region: ReceiptRegion) {
  return { left: region.x * 100 + "%", top: region.y * 100 + "%", width: region.width * 100 + "%", height: region.height * 100 + "%" };
}

function revealRegion(viewport: HTMLDivElement, region: ReceiptRegion, onlyIfOutside: boolean) {
  function offset(start: number, span: number, total: number, visible: number, current: number) {
    const first = start * total, last = (start + span) * total;
    if (onlyIfOutside && first >= current && last <= current + visible) return current;
    return last - first >= visible ? first - 12 : (first + last - visible) / 2;
  }
  viewport.scrollLeft = offset(region.x, region.width, viewport.scrollWidth, viewport.clientWidth, viewport.scrollLeft);
  viewport.scrollTop = offset(region.y, region.height, viewport.scrollHeight, viewport.clientHeight, viewport.scrollTop);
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

export function ReceiptRegionEditor({ file, onRead, onClose, disabled = false, purpose = "items", cell }: Props) {
  const uid = useId();
  const target = cell?.key;
  const activation = cell?.activation;
  const activeMark = cell?.annotations.find(mark => mark.key === target);
  const [pageSelection, setPageSelection] = useState({ file, target, activation, page: activeMark?.region.page ?? 1 });
  const sameTarget = pageSelection.file === file && pageSelection.target === target && pageSelection.activation === activation;
  const page = sameTarget ? pageSelection.page : activeMark?.region.page ?? (pageSelection.file === file ? pageSelection.page : 1);
  const reportedPage = useRef<{file: File; page: number} | null>(null);
  useLayoutEffect(() => {
    if (!sameTarget) setPageSelection({ file, target, activation, page });
    if (reportedPage.current?.file !== file || reportedPage.current.page !== page) {
      reportedPage.current = { file, page };
      cell?.onPageChange?.(page);
    }
  }, [file, target, activation, page, sameTarget, cell]);
  const [attempt, setAttempt] = useState(0);
  const { current, pageCount } = useReceiptPreview(file, page, attempt);
  const storedRegion = activeMark?.region.page === page ? activeMark.region : undefined;
  const sourceBounds = storedRegion ? regionBounds(storedRegion) : cell ? emptyBounds : fullPage;
  const source = edges.map(edge => sourceBounds[edge]).join("/");
  // Only incomplete coordinate input and the standalone item/metadata crop are local.
  const [selection, setSelection] = useState<{file: File; page: number; target?: string; activation?: object; source: string; bounds: Bounds} | null>(null);
  const bounds = selection?.file === file && selection.page === page && selection.target === target && selection.activation === activation && selection.source === source ? selection.bounds : sourceBounds;
  const drag = useRef<Drag | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const zoomRegion = useRef<ReceiptRegion | null>(null);
  const canvasActivation = useRef<string | undefined>(undefined);
  const revealed = useRef<{ file: File; key?: string; activation?: object } | null>(null);
  const [enlarged, setEnlarged] = useState(false);
  const [touchDraw, setTouchDraw] = useState(false);
  const subject = cell?.label ?? (purpose === "metadata" ? "거래일·거래처" : "품목");
  const isMetadata = purpose === "metadata";
  const preview = current && "preview" in current ? current.preview : null;
  // A digit on a long receipt may occupy much less than one percent of the page.
  const minSpan = cell ? 0.1 : 1;
  const region = toRegion(page, bounds, minSpan);
  const locked = disabled || !preview;
  const clearDrag = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    d.keys.abort();
    if (d.frame !== undefined) cancelAnimationFrame(d.frame);
    if (ghost.current) ghost.current.hidden = true;
    d.box?.removeAttribute("data-moving");
    if (d.surface.hasPointerCapture(d.pointerId)) d.surface.releasePointerCapture(d.pointerId);
  }, []);
  useLayoutEffect(() => {
    const d = drag.current;
    if (d && (locked || d.file !== file || d.page !== page || d.key !== target ||
      (d.mode !== "draw" && cell && (!activeMark || activeMark.disabled)))) clearDrag();
  }, [file, page, target, locked, cell, activeMark, clearDrag]);
  useLayoutEffect(() => clearDrag, [clearDrag]);
  const standalonePage = cell ? undefined : page;
  useEffect(() => { zoomRegion.current = null; setEnlarged(false); setTouchDraw(false); }, [file, standalonePage, attempt]);
  useLayoutEffect(() => {
    const viewport = view.current, area = zoomRegion.current;
    if (!viewport || !enlarged || !area) return;
    revealRegion(viewport, area, false);
  }, [enlarged]);

  useLayoutEffect(() => {
    if (!preview || !target) return;
    const last = revealed.current;
    if (last?.file === file && last.key === target && last.activation === activation) return;
    revealed.current = { file, key: target, activation };
    const viaCanvas = canvasActivation.current === target;
    canvasActivation.current = undefined;
    if (!viaCanvas && enlarged && view.current && storedRegion) revealRegion(view.current, storedRegion, true);
  }, [file, target, activation, preview, enlarged, storedRegion]);

  function activateOnCanvas(key: string) {
    if (!cell || key === target) return;
    canvasActivation.current = key;
    cell.onActivate(key);
  }

  function update(next: Bounds, key = target) {
    const nextRegion = toRegion(page, next, minSpan);
    if (cell && key && nextRegion) {
      setSelection(null);
      const previous = cell.annotations.find(mark => mark.key === key);
      if (previous?.disabled) return;
      const before = previous?.region.page === page ? regionBounds(previous.region) : emptyBounds;
      if (edges.some(edge => before[edge] !== next[edge])) cell.onRegionChange(key, nextRegion);
    } else {
      if (cell && !nextRegion) cell.onSelectionInvalid?.();
      setSelection({ file, page, target, activation, source, bounds: next });
    }
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (locked || !event.isPrimary || event.button !== 0 || drag.current) return;
    const hit = event.target as HTMLElement;
    const wrapper = hit.closest<HTMLElement>("[data-region-key]");
    const key = wrapper?.dataset.regionKey ?? target;
    const mark = cell?.annotations.find(entry => entry.key === key);
    if (mark?.disabled) return;
    const corner = hit.closest<HTMLElement>("[data-corner]")?.dataset.corner as Corner | undefined;
    const mode = corner ? "resize" : hit.closest("[data-edge], [data-region-key] > .rre-caption") ? "move" : "draw";
    if (cell && key && key !== target) {
      activateOnCanvas(key);
      if (mode === "draw") return; // Click the interior to select, or drag a border to move.
    }
    if (enlarged && event.pointerType === "touch" && mode === "draw" && !touchDraw) return;
    const surface = event.currentTarget;
    const keys = new AbortController();
    drag.current = {
      pointerId: event.pointerId, file, page, key, origin: pointerPoint(event), mode, corner, keys,
      previous: mark?.region.page === page ? regionBounds(mark.region) : bounds,
      box: wrapper ?? surface.querySelector(".rre-selection"), surface,
    };
    surface.setPointerCapture(event.pointerId);
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); clearDrag(); }
    }, { signal: keys.signal });
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || locked || d.pointerId !== event.pointerId) return;
    d.next = draggedBounds(d, pointerPoint(event), minSpan);
    if (d.frame !== undefined) return;
    // A pointer can send many events per frame. Move only a preview element until release.
    d.frame = requestAnimationFrame(() => {
      d.frame = undefined;
      if (drag.current !== d || !d.next || !ghost.current) return;
      const next = toRegion(d.page, d.next, minSpan);
      ghost.current.hidden = !next;
      if (!next) { d.box?.removeAttribute("data-moving"); return; }
      Object.assign(ghost.current.style, position(next));
      d.box?.setAttribute("data-moving", "true");
    });
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    const next = draggedBounds(d, pointerPoint(event), minSpan);
    clearDrag();
    if (!cancelled && !locked && d.page === page && d.file === file && d.key === target && toRegion(page, next, minSpan)) update(next, d.key);
  }

  function nudge(event: KeyboardEvent<HTMLButtonElement>, previous: Bounds, key = target, corner?: Corner) {
    const mark = cell?.annotations.find(entry => entry.key === key);
    if (locked || mark?.disabled || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    if (key) activateOnCanvas(key);
    const step = event.shiftKey ? 5 : 1;
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    update(corner ? resizeCorner(previous, corner, dx, dy, minSpan) : moveBounds(previous, dx, dy), key);
  }

  function cornerControls(previous: Bounds) {
    return corners.map(corner => <button type="button" key={corner} data-corner={corner} className="rre-corner" disabled={locked}
      aria-label={cornerNames[corner] + " 모서리 조정"} aria-describedby={uid + "-keyboard"}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" onKeyDown={event => nudge(event, previous, target, corner)} />);
  }

  return <section className="receipt-region-editor" aria-labelledby={`${uid}-heading`}>
    <header className="rre-heading">
      <div><h3 id={`${uid}-heading`}>{subject} 영역 선택</h3>
        {cell && <small className="rre-file">원본 · {file.name}</small>}
      </div>
      <button type="button" onClick={onClose}>{cell ? "셀 스캔 닫기" : "닫기"}</button>
    </header>
    <p id={`${uid}-help`}>{cell ? "읽을 글자를 네모로 감싸세요. 박스를 누르면 선택하고, 테두리를 끌면 이동합니다. 모서리로 크기를 조정하세요." : (isMetadata ? "거래일·거래처가 보이게" : "품명·수량·단가·금액이 함께 보이게") + " 네 모서리를 움직이세요. 원본 위를 드래그하면 새 범위를 그릴 수 있습니다."}</p>
    {pageCount > 1 && <label className="rre-pages">문서 페이지
      <select value={page} disabled={disabled} onChange={event => {
        const nextPage = Number(event.target.value);
        setPageSelection({ file, target, activation, page: nextPage });
        clearDrag();
        setSelection(null);
      }}>{Array.from({ length: pageCount }, (_, i) => <option key={i} value={i + 1}>{i + 1} / {pageCount}쪽</option>)}</select>
    </label>}
    {!current && <p role="status">원본 미리보기를 준비하고 있습니다.</p>}
    {current && "error" in current && <div role="alert" className="rre-error"><p>{current.error}</p>
      <button type="button" disabled={disabled} onClick={() => setAttempt(value => value + 1)}>미리보기 다시 열기</button>
      {page > 1 && <button type="button" disabled={disabled} onClick={() => setPageSelection({ file, target, activation, page: 1 })}>첫 페이지로</button>}
    </div>}
    {preview && <>
      <div className="rre-view-tools"><button type="button" aria-pressed={enlarged}
        onClick={() => { zoomRegion.current = region; setEnlarged(value => !value); }}>원본 확대</button>
        {enlarged && cell && <button type="button" className="rre-touch-tool" aria-pressed={touchDraw}
          onClick={() => setTouchDraw(value => !value)}>터치로 영역 그리기</button>}
        {enlarged && <span>{cell && touchDraw ? "원본을 끌어 범위를 그리세요." : "화면을 밀어 이동하고 모서리를 끌어 조정하세요."}</span>}
      </div>
      <div ref={view} className="rre-view" role="group" aria-label={`${page}쪽 원본과 ${subject} 선택 범위`} aria-describedby={`${uid}-help`} data-enlarged={enlarged} data-touch-draw={!!cell && touchDraw} tabIndex={enlarged ? 0 : undefined}>
        <div className="rre-surface" style={{ width: enlarged ? `max(160%, ${preview.canvas.width}px)` : `min(100%, ${65 * preview.canvas.width / preview.canvas.height}vh)` }}
          onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event, false)} onPointerCancel={event => finish(event, true)}
          onLostPointerCapture={event => { if (event.pointerId === drag.current?.pointerId) clearDrag(); }}>
          <PreviewCanvas canvas={preview.canvas} />
          {cell ? cell.annotations.filter(mark => mark.region.page === page).map(mark => {
            const active = mark.key === target;
            const inactive = locked || mark.disabled;
            const framing = regionBounds(mark.region);
            return <div key={mark.key} data-region-key={mark.key} data-active={active}
              className={active ? "rre-selection rre-cell-selection" : "rre-annotation"} style={position(mark.region)}>
              <button type="button" className="rre-box-body" aria-pressed={active} disabled={inactive}
                aria-label={mark.label + " 영역 선택 및 이동"} aria-describedby={uid + "-keyboard"}
                aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
                onClick={() => activateOnCanvas(mark.key)}
                onKeyDown={event => nudge(event, framing, mark.key)} />
              {edges.map(edge => <span key={edge} className="rre-edge" data-edge={edge} aria-hidden="true" />)}
              <span className="rre-caption" data-inside={mark.region.y < .08} data-align-end={mark.region.x > .65}>{mark.label}</span>
              {active && !mark.disabled && cornerControls(framing)}
            </div>;
          }) : region && <div className="rre-selection" style={position(region)}>{cornerControls(bounds)}</div>}
          <div ref={ghost} className="rre-drag-preview" aria-hidden="true" hidden>
            {cell && <span className="rre-caption">{cell.label}</span>}
          </div>
        </div>
      </div>
      <details className="rre-coordinates"><summary>선택 범위 조정 (%)</summary>
        <p id={`${uid}-keyboard`}>{cell ? "박스에 초점을 두면 방향키로 이동하고 모서리에 초점을 두면 크기를 조정합니다. 방향키는 1%, Shift와 방향키는 5%씩 움직입니다." : "모서리에 초점을 두고 방향키로 1%, Shift와 방향키로 5%씩 조정할 수도 있습니다."}</p>
        <fieldset disabled={locked}><legend>페이지 왼쪽 위에서부터의 위치 (%)</legend>
          <div>{edges.map(edge => <label key={edge}>{edgeLabels[edge]}<input type="number" inputMode="decimal" step="0.1" min="0" max="100" value={bounds[edge]}
            onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
            onChange={event => update({ ...bounds, [edge]: event.target.value === "" ? "" : Number(event.target.value) })} /></label>)}</div>
        </fieldset>
      </details>
      {!region && !(cell && bounds.right === "" && bounds.bottom === "") && <p className="rre-error" role="status">0~100% 사이에서 오른쪽과 아래쪽 끝을 시작점보다 {minSpan}% 이상 크게 지정하세요.</p>}
      <div className="rre-actions"><button type="button" disabled={locked} onClick={() => update(fullPage)}>전체 영역 선택</button>
        <button type="button" className="si-primary" disabled={locked || !region} onClick={() => { if (!locked && region) onRead(region); }}>{cell ? "선택 영역 글자 읽기" : "선택 영역 다시 읽기"}</button>
      </div>
    </>}
  </section>;
}
