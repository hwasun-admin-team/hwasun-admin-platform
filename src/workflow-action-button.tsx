import type { ComponentPropsWithRef } from "react";
import "./workflow-action-button.css";

const paths = {
  check: "m4 12 5 5L20 6",
  edit: "m14.5 5.5 4 4 M4 20l4.5-1 12-12a2 2 0 0 0-4-4l-12 12L4 20Z",
  move: "M8 12V6a1.4 1.4 0 0 1 2.8 0v5-7a1.4 1.4 0 0 1 2.8 0v7-5a1.4 1.4 0 0 1 2.8 0v6-3a1.4 1.4 0 0 1 2.8 0v5c0 4.8-2.3 7.5-6.5 7.5-2.4 0-4-1.1-5.4-3L3.9 13a1.5 1.5 0 0 1 2.2-2Z",
  remove: "m6 6 12 12M18 6 6 18",
  close: "m6 6 12 12M18 6 6 18",
  memo: "M5 3h14v13l-5 5H5ZM14 21v-6h5M8 8h8M8 11h6",
  attach: "m8 13 6.5-6.5a2.1 2.1 0 0 1 3 3l-8 8a4.2 4.2 0 0 1-6-6L13 2.9a5.7 5.7 0 0 1 8 8L11 21",
  progress: "M6 4v16M12 4v16M18 4v16M3 8h6M9 15h6M15 10h6",
  approve: "m12 3 8 3v5c0 5.8-5 9-8 10-3-1-8-4.2-8-10V6Zm-4 9 2.5 2.5 5-5",
  add: "M12 4v16M4 12h16",
  expand: "m8 5 7 7-7 7",
  collapse: "m5 8 7 7 7-7",
  calendar: "M4 5h16v15H4ZM8 3v4m8-4v4M4 10h16",
  map: "m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2Zm6-2v15m6-12v15",
  parent: "M18 18h-5a5 5 0 0 1-5-5V4m-5 5 5-5 5 5",
  archive: "M3 4h18v5H3ZM5 9v11h14V9M9 13h6",
  help: "M3 4h18v13H9l-5 4v-4H3Zm4 5h10m-10 4h6",
};

export function WorkflowActionIcon({ icon }: { icon: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[icon]} /></svg>;
}

export function WorkflowActionButton({ icon, label, tooltip = label, className = "", ...props }: {
  icon: keyof typeof paths;
  label: string;
  tooltip?: string;
} & Omit<ComponentPropsWithRef<"button">, "children" | "aria-label" | "title">) {
  return <button type="button" {...props} className={"workflow-action-icon " + className}
    aria-label={label} title={tooltip} data-icon={icon} data-tooltip={tooltip}>
    <WorkflowActionIcon icon={icon} />
  </button>;
}
