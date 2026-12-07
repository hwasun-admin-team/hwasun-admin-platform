import { calendarPortalHost } from "./shared-duty-calendar-portal";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

type Props = {
  id: string;
  title: string;
  scope: "dots" | "all";
  anchor: HTMLButtonElement;
  onDismiss: (restore: boolean) => void;
  children: ReactNode;
};

export function CalendarOverflowPopover({ id, title, scope, anchor, onDismiss, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    function position() {
      if (!panel) return;
      const box = anchor.getBoundingClientRect();
      if (!anchor.isConnected || !anchor.getClientRects().length || box.bottom < 0 || box.top > innerHeight) {
        dismiss.current(false);
        return;
      }
      const below = innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const flip = below < 120 && above > below;
      panel.style.maxHeight = Math.min(384, Math.max(48, flip ? above : below)) + "px";
      panel.style.left = Math.max(6, Math.min(box.left, innerWidth - panel.offsetWidth - 6)) + "px";
      panel.style.top = (flip ? Math.max(6, box.top - panel.offsetHeight - 5) : box.bottom + 5) + "px";
    }
    function outside(event: Event) {
      if (event.target instanceof Node && !anchor.contains(event.target) && !panel?.contains(event.target)) dismiss.current(false);
    }
    position();
    panel.querySelector<HTMLButtonElement>("li button")?.focus({ preventScroll: true });
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [anchor]);

  return createPortal(<div id={id} ref={ref} className="shared-calendar-overflow" role="dialog"
    data-calendar-overflow-panel={scope} aria-labelledby={id + "-heading"} onKeyDown={event => {
      const buttons = event.currentTarget.querySelectorAll("button");
      const boundary = event.shiftKey ? buttons[0] : buttons[buttons.length - 1];
      if (event.key === "Escape" || (event.key === "Tab" && event.target === boundary)) {
        event.preventDefault();
        event.stopPropagation();
        onDismiss(true);
      }
    }}>
    <header><strong id={id + "-heading"}>{title}</strong>
      <button type="button" aria-label="목록 닫기" onClick={() => onDismiss(true)}>×</button></header>
    {children}
  </div>, calendarPortalHost(anchor));
}
