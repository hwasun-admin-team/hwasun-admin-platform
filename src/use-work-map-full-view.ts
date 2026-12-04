import { useLayoutEffect, useRef, useState } from "react";

export function useWorkMapFullView() {
  const [expanded, setExpanded] = useState(false);
  const root = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const surface = root.current;
    if (!expanded || !surface) return;
    // Use the top layer even inside the calendar's size-query container.
    const topLayer = typeof surface.showPopover === "function";
    if (topLayer) {
      surface.setAttribute("popover", "manual");
      surface.showPopover();
    }
    const blocked: HTMLElement[] = [];
    for (let child: HTMLElement | null = surface; child?.parentElement; child = child.parentElement) {
      for (const sibling of Array.from(child.parentElement.children)) {
        if (sibling !== child && sibling instanceof HTMLElement && !sibling.inert && !sibling.matches("script,style,link")) {
          sibling.inert = true;
          blocked.push(sibling);
        }
      }
      if (child.parentElement === document.body) break;
    }
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    toggle.current?.focus({preventScroll:true});
    return () => {
      const restoreFocus = surface.contains(document.activeElement);
      for (const item of blocked) item.inert = false;
      document.body.style.overflow = overflow;
      if (topLayer) {
        if (surface.matches(":popover-open")) surface.hidePopover();
        surface.removeAttribute("popover");
      }
      if (restoreFocus) requestAnimationFrame(() => {
        if (surface.isConnected && !surface.hasAttribute("data-full-view") &&
            (surface.contains(document.activeElement) || document.activeElement === document.body)) {
          toggle.current?.focus({preventScroll:true});
        }
      });
    };
  }, [expanded]);
  return { root, toggle, expanded, setExpanded };
}
