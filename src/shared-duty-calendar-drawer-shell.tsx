import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./shared-duty-calendar-drawer.css";

type ShellProps = { title: string; onClose: () => void; onEscape?: () => void; blocked?: boolean; children: ReactNode };

export function CalendarDrawerShell({ title, onClose, onEscape, blocked = false, children }: ShellProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    heading.current?.focus();
    return () => { if (node.open) node.close(); };
  }, []);

  return createPortal(<dialog ref={dialog} className="shared-duty-calendar-drawer" aria-labelledby={titleId}
    onCancel={event => {
      event.preventDefault(); event.stopPropagation();
      if (onEscape) onEscape();
      else if (!blocked) onClose();
    }}>
    <header className="shared-duty-calendar-drawer-heading">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      <button type="button" disabled={blocked} onClick={onClose}>닫기</button>
    </header>
    <div className="shared-duty-workspace shared-duty-calendar-drawer-body">{children}</div>
  </dialog>, document.body);
}
