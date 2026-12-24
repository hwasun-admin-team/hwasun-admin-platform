import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import "./inventory-workflow.css";
import { WorkflowActionIcon } from "./workflow-action-button";

export function InventoryDialog({ title, onClose, children, closeDisabled = false, wide = false }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  closeDisabled?: boolean;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);
  return <dialog className={"si-dialog" + (wide ? " si-dialog-wide" : "")} ref={ref}
    aria-labelledby={heading} onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!closeDisabled) onClose();
    }}>
    <div className="si-dialog-head">
      <h2 id={heading}>{title}</h2>
      <button className="si-dialog-close" type="button" aria-label={title + " 닫기"} onClick={onClose}
        title="닫기" disabled={closeDisabled}><WorkflowActionIcon icon="close" /></button>
    </div>
    <div className="si-dialog-content">{children}</div>
  </dialog>;
}
