import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { WorkflowActionButton } from "./workflow-action-button";
import "./shared-duty-calendar-drawer.css";

type ShellProps = { title: string; onClose: () => void; onEscape?: () => void; blocked?: boolean; centered?: boolean; taskDetail?: boolean; editorAction?: ReactNode; children: ReactNode };

export function CalendarDrawerShell({ title, onClose, onEscape, blocked = false, centered = false, taskDetail = false, editorAction, children }: ShellProps) {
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

  return createPortal(<dialog ref={dialog} className={"shared-duty-calendar-drawer" + (centered ? " shared-duty-centered-dialog" : "")
      + (taskDetail ? " shared-duty-task-drawer" : "")} aria-labelledby={titleId}
    onCancel={event => {
      event.preventDefault(); event.stopPropagation();
      if (onEscape) onEscape();
      else if (!blocked) onClose();
    }}>
    <header className={"shared-duty-calendar-drawer-heading" + (editorAction !== undefined ? " duty-editor-heading" : "")}>
      {editorAction !== undefined && <WorkflowActionButton icon="close" label="닫기" disabled={blocked} onClick={onClose} />}
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      {editorAction !== undefined ? editorAction : <WorkflowActionButton icon="close" label="닫기" disabled={blocked} onClick={onClose} />}
    </header>
    <div className="shared-duty-workspace shared-duty-calendar-drawer-body">{children}</div>
  </dialog>, document.body);
}
