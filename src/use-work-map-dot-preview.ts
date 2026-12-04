import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";

export function useWorkMapDotPreview(enabled: boolean, scope: string, detail: RefObject<HTMLElement | null>) {
  const [target, setTarget] = useState<HTMLButtonElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const panelId = useId();
  const hold = useCallback(() => window.clearTimeout(timer.current), []);
  const dismiss = useCallback(() => { hold(); setTarget(null); }, [hold]);
  useEffect(() => { dismiss(); return hold; }, [enabled, scope, dismiss, hold]);
  function offer(button: HTMLButtonElement) {
    hold();
    if (!enabled) return;
    timer.current = window.setTimeout(() => { if (button.isConnected) setTarget(button); }, 260);
  }
  function leave() {
    hold();
    timer.current = window.setTimeout(() => {
      if (!detail.current?.matches(":hover, :focus-within")) {
        setTarget(current => current?.matches(":hover, :focus-visible") ? current : null);
      }
    }, 700);
  }

  const anchor = enabled ? target : null;
  useLayoutEffect(() => {
    const panel = detail.current;
    const dock = panel?.parentElement;
    if (!anchor || !panel || !dock || !panel.hasAttribute("data-dot-preview")) return;
    // Keep the hovered card in place and clickable, even at the right edge.
    function place() {
      if (!anchor || !dock || !panel) return;
      const bounds = dock.getBoundingClientRect(), card = anchor.getBoundingClientRect();
      const top = Math.max(bounds.top, 6), bottom = Math.min(bounds.bottom, window.innerHeight - 6);
      if (card.bottom < top || card.top > bottom || !anchor.isConnected) { dismiss(); return; }
      let y = top, height = bottom - top;
      if (card.right > bounds.right - panel.offsetWidth - 8) {
        const above = card.top - top - 8, below = bottom - card.bottom - 8;
        if (below >= above) { y = card.bottom + 8; height = below; }
        else { height = above; }
      }
      panel.style.top = Math.max(0, y - bounds.top + dock.scrollTop) + "px";
      panel.style.maxHeight = Math.max(0, height) + "px";
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing ||
          document.querySelector("dialog[open],[aria-modal=true]")) return;
      event.preventDefault();
      dismiss();
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !panel!.contains(event.target)) dismiss();
    }
    place();
    const resize = new ResizeObserver(place);
    resize.observe(dock);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      panel.style.removeProperty("top");
      panel.style.removeProperty("max-height");
      resize.disconnect();
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [anchor, detail, dismiss]);
  return {anchor, panelId, offer, leave, hold, dismiss};
}
export type MapDotPreview = ReturnType<typeof useWorkMapDotPreview>;
