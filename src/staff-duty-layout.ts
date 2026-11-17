type PoolPosition = { left: number; top: number; width: number };
type BoardSize = { width: number; height: number };
type Gesture = {
  kind: "pool" | "board"; id: number; handle: HTMLElement; moved: boolean;
  startX: number; startY: number; width: number; height: number; left: number; top: number;
  previousPool: PoolPosition | null; previousBoard: BoardSize | null;
};
const bound = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value));

/** Presentation state only: never part of a duty plan, browser storage or authority. */
export class StaffDutyLayout {
  private host: HTMLElement | null = null;
  private pool: PoolPosition | null = null;
  private dockSize: { width: number; height: number } | null = null;
  private board: BoardSize | null = null;
  private listeners: AbortController | null = null;
  private pointerListeners: AbortController | null = null;
  private observer: ResizeObserver | null = null;
  private gesture: Gesture | null = null;
  constructor(private readonly canStart: () => boolean) {}

  attach(host: HTMLElement) {
    this.detach(); this.host = host; this.listeners = new AbortController();
    const signal = this.listeners.signal;
    const move = host.querySelector<HTMLButtonElement>("#dp-pool-move-handle");
    const resize = host.querySelector<HTMLButtonElement>("#dp-board-resize-handle");
    for (const [handle, kind] of [[move, "pool"], [resize, "board"]] as const) {
      if (!handle) continue;
      handle.addEventListener("pointerdown", event => this.start(event, kind, handle), { signal });
      handle.addEventListener("keydown", event => this.keyboard(event, kind), { signal });
    }
    host.querySelector("#dp-pool-reset")?.addEventListener("click", () => this.reset("pool"), { signal });
    host.querySelector("#dp-board-reset")?.addEventListener("click", () => this.reset("board"), { signal });
    window.addEventListener("resize", this.apply, { signal });
    window.visualViewport?.addEventListener("resize", this.apply, { signal });
    window.visualViewport?.addEventListener("scroll", this.apply, { signal });
    this.observer = new ResizeObserver(this.apply); this.observer.observe(host);
    this.apply();
  }
  detach() {
    this.finish(); this.listeners?.abort(); this.listeners = null;
    this.observer?.disconnect(); this.observer = null; this.host = null;
  }
  clear() { this.detach(); this.pool = null; this.dockSize = null; this.board = null; }
  private viewport() {
    const view = window.visualViewport;
    return { left: view?.offsetLeft ?? 0, top: view?.offsetTop ?? 0, width: Math.min(window.innerWidth, view?.width ?? window.innerWidth), height: Math.min(window.innerHeight, view?.height ?? window.innerHeight) };
  }
  private announce(message: string) {
    const node = this.host?.querySelector("#dp-layout-status"); if (node) node.textContent = message;
  }
  private reset(kind: "pool" | "board") {
    if (!this.canStart()) return;
    this.finish(); if (kind === "pool") this.pool = null; else this.board = null;
    this.apply(); this.announce(kind === "pool" ? "기타·미배정 창을 오른쪽 기본 위치로 돌렸습니다." : "업무분장표를 기본 크기로 돌렸습니다.");
  }
  private start(event: PointerEvent, kind: "pool" | "board", handle: HTMLElement) {
    if (event.button !== 0 || !event.isPrimary || !this.canStart() || this.gesture) return;
    const node = this.host?.querySelector<HTMLElement>(kind === "pool" ? ".dp-pool" : ".dp-board"); if (!node) return;
    const box = node.getBoundingClientRect();
    this.gesture = { kind, id: event.pointerId, handle, moved: false, startX: event.clientX, startY: event.clientY, width: box.width, height: box.height, left: box.left, top: box.top, previousPool: this.pool ? { ...this.pool } : null, previousBoard: this.board ? { ...this.board } : null };
    this.pointerListeners = new AbortController(); const signal = this.pointerListeners.signal;
    event.preventDefault(); handle.focus({ preventScroll: true });
    try { handle.setPointerCapture(event.pointerId); } catch { /* Window listeners still end the gesture. */ }
    window.addEventListener("pointermove", this.movePointer, { signal, passive: false });
    window.addEventListener("pointerup", this.endPointer, { signal });
    window.addEventListener("pointercancel", this.endPointer, { signal });
    handle.addEventListener("lostpointercapture", this.endPointer, { signal });
    window.addEventListener("keydown", this.cancelKey, { signal });
    window.addEventListener("blur", () => this.finish(), { signal });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") this.finish(); }, { signal });
  }
  private movePointer = (event: PointerEvent) => {
    const gesture = this.gesture; if (!gesture || event.pointerId !== gesture.id) return;
    if (!this.canStart() || !this.host?.isConnected) { this.finish(); return; }
    const x = event.clientX - gesture.startX, y = event.clientY - gesture.startY;
    if (!gesture.moved && Math.abs(x) + Math.abs(y) < 4) return;
    gesture.moved = true;
    if (event.cancelable) event.preventDefault();
    if (gesture.kind === "pool") this.pool = { left: gesture.left + x, top: gesture.top + y, width: gesture.width };
    else this.board = { width: gesture.width + x, height: gesture.height + y };
    this.apply();
  };
  private endPointer = (event: PointerEvent) => { if (event.pointerId === this.gesture?.id) this.finish(); };
  private cancelKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !this.gesture) return;
    event.preventDefault(); this.pool = this.gesture.previousPool; this.board = this.gesture.previousBoard;
    this.finish(); this.apply(); this.announce("크기·위치 조작을 취소했습니다.");
  };
  private finish() {
    const gesture = this.gesture; this.gesture = null;
    this.pointerListeners?.abort(); this.pointerListeners = null;
    if (gesture) { try { if (gesture.handle.hasPointerCapture(gesture.id)) gesture.handle.releasePointerCapture(gesture.id); } catch { /* Already detached. */ } }
  }
  private keyboard(event: KeyboardEvent, kind: "pool" | "board") {
    if (!this.canStart() || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") { this.reset(kind); return; }
    const node = this.host?.querySelector<HTMLElement>(kind === "pool" ? ".dp-pool" : ".dp-board"); if (!node) return;
    const box = node.getBoundingClientRect(), step = event.shiftKey ? 40 : 16;
    const x = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const y = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    if (kind === "pool") this.pool = { left: box.left + x, top: box.top + y, width: box.width };
    else this.board = { width: box.width + x, height: box.height + y };
    this.apply();
    this.announce(kind === "pool" ? "기타·미배정 창의 위치를 조정했습니다. Home 키로 기본 위치로 돌릴 수 있습니다." : "업무분장표 크기를 조정했습니다. Home 키로 기본 크기로 돌릴 수 있습니다.");
  }
  private apply = () => {
    const host = this.host; if (!host?.isConnected) return;
    const layout = host.querySelector<HTMLElement>(".dp-layout"), frame = host.querySelector<HTMLElement>(".dp-board-frame"), board = host.querySelector<HTMLElement>(".dp-board"), pool = host.querySelector<HTMLElement>(".dp-pool");
    if (!layout) return;
    layout.classList.toggle("dp-layout-sized", !!this.board);
    if (frame && board) {
      if (this.board) {
        const available = Math.max(0, layout.getBoundingClientRect().width), view = this.viewport();
        if (!available) return;
        const maximumHeight = Math.max(64, view.height - 32);
        this.board = { width: Math.round(bound(this.board.width, Math.min(200, available), available)), height: Math.round(bound(this.board.height, Math.min(160, maximumHeight), maximumHeight)) };
        frame.style.width = `${this.board.width}px`; board.style.height = `${this.board.height}px`; board.style.maxHeight = "none";
      } else { frame.style.removeProperty("width"); board.style.removeProperty("height"); board.style.removeProperty("max-height"); }
    }
    if (!pool) return;
    if (this.pool && !layout.querySelector(".dp-pool-placeholder")) {
      const dock = pool.getBoundingClientRect();
      this.dockSize ??= { width: dock.width, height: dock.height };
      const placeholder = document.createElement("div");
      placeholder.className = "dp-pool-placeholder"; placeholder.setAttribute("aria-hidden", "true");
      placeholder.style.width = `${this.dockSize.width}px`; placeholder.style.height = `${this.dockSize.height}px`;
      pool.before(placeholder);
    }
    pool.classList.toggle("dp-pool-floating", !!this.pool);
    if (!this.pool) { layout.querySelector(".dp-pool-placeholder")?.remove(); this.dockSize = null; for (const key of ["left", "top", "width", "max-height"]) pool.style.removeProperty(key); return; }
    const view = this.viewport(), margin = 8, width = Math.min(this.pool.width, Math.max(0, view.width - 2 * margin));
    pool.style.width = `${width}px`; pool.style.maxHeight = `${Math.max(48, Math.min(view.height - 2 * margin, view.height * .7, 600))}px`;
    const height = pool.getBoundingClientRect().height;
    this.pool = { width, left: bound(this.pool.left, view.left + margin, Math.max(view.left + margin, view.left + view.width - width - margin)), top: bound(this.pool.top, view.top + margin, Math.max(view.top + margin, view.top + view.height - height - margin)) };
    pool.style.left = `${this.pool.left}px`; pool.style.top = `${this.pool.top}px`;
  };
}
