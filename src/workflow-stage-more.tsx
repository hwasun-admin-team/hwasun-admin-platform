import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";

type Action = {
  label: string;
  name: string;
  icon: "checklist" | "attach" | "memo" | "trash" | "edit" | "link";
  disabled?: boolean;
  pressed?: boolean;
  hint?: string;
  className?: string;
  run: (opener: HTMLButtonElement) => void;
};

/** The trigger survives closing the popover. Secondary drawers return focus to it. */
export function WorkflowStageMore({title, actions, children, attention}: {
  title: string; actions: Action[]; children?: ReactNode; attention?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const lastOnOpen = useRef(false);
  // Browsers can coalesce a fast close and reopen into one "open" event.
  // Each opening must restore position and focus even if the previous state was open.
  const [opening, setOpening] = useState<{ focusLast: boolean } | null>(null);
  useLayoutEffect(() => {
    const button = trigger.current, menu = panel.current;
    if (!opening || !button || !menu?.matches(":popover-open")) return;
    function position() {
      if (!menu || !button) return;
      const rect = button.getBoundingClientRect();
      const gap = 6;
      const height = menu.offsetHeight;
      const maxTop = window.innerHeight - height - gap;
      const top = rect.bottom + gap <= maxTop ? rect.bottom + gap
        : rect.top - height - gap >= gap ? rect.top - height - gap
        : (window.innerHeight - height) / 2;
      menu.style.left = Math.max(gap, Math.min(rect.right, document.documentElement.clientWidth - gap) - menu.offsetWidth) + "px";
      menu.style.top = Math.max(gap, top) + "px";
      menu.dataset.positioned = "";
    }
    position();
    const items = menu.querySelectorAll<HTMLButtonElement>("button:enabled");
    const initial = items.length ? items[opening.focusLast ? items.length - 1 : 0] : menu;
    menu.scrollTop = opening.focusLast ? menu.scrollHeight : 0;
    initial.focus({preventScroll:true});
    if (initial !== menu && initial.offsetTop + initial.offsetHeight > menu.clientHeight)
      menu.scrollTop = initial.offsetTop + initial.offsetHeight - menu.clientHeight + 5;
    const observer = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) menu.hidePopover(); });
    observer.observe(button);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [opening]);
  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus({preventScroll:true});
  }
  return <>
    <WorkflowActionButton ref={trigger} className="workflow-stage-more" icon="more" label={title + " 단계 더보기"}
      tooltip="단계 더보기" popoverTarget={id} aria-expanded={!!opening} aria-controls={id}
      data-attention={attention || undefined} aria-description={attention}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          lastOnOpen.current = event.key === "ArrowUp";
          panel.current?.showPopover();
        }
      }}/>
    <div id={id} ref={panel} popover="auto" role="group" aria-label={title + " 단계 추가 도구"}
      className="workflow-stage-popover" tabIndex={-1}
      onBeforeToggle={event => { delete event.currentTarget.dataset.positioned; }}
      onToggle={event => {
        setOpening(event.newState === "open" ? { focusLast: lastOnOpen.current } : null);
        lastOnOpen.current = false;
      }}
      onBlur={event => {
        if (event.relatedTarget && event.relatedTarget !== trigger.current && !event.currentTarget.contains(event.relatedTarget))
          panel.current?.hidePopover();
      }}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "Tab") {
          if (event.shiftKey && index <= 0) { event.preventDefault(); close(); }
          else if (!event.shiftKey && index === items.length - 1) close();
          return;
        }
        if (!items.length || !["ArrowDown","ArrowUp","Home","End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
        items[next].focus();
      }}>
      <div className="workflow-stage-context"><strong>{title}</strong>{children}</div>
      {actions.map(action => <button key={action.icon} type="button" className={action.className}
        aria-label={action.name} disabled={action.disabled} title={action.hint} aria-pressed={action.pressed}
        aria-haspopup={action.icon === "trash" ? "dialog" : undefined}
        data-destructive={action.icon === "trash" || undefined}
        onClick={() => {
          const opener = trigger.current;
          if (!opener) return;
          close();
          action.run(opener);
        }}>
        <WorkflowActionIcon icon={action.icon}/>{action.label}
      </button>)}
    </div>
  </>;
}
export type StageSecondaryAction = Action;
