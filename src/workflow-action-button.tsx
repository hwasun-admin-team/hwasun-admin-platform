import type { ComponentPropsWithRef } from "react";
import "./workflow-action-button.css";

const paths = {
  chevronDown: "m5 9 7 7 7-7",
  chevronUp: "m5 15 7-7 7 7",
  back: "M20 12H4m7-7-7 7 7 7",
  newWindow: "M13 3h8v8m-1-7-10 10M10 5H4v15h15v-6",
  returnWindow: "M4 4h16v16H4ZM4 8h16M9 12l-2 2 2 2m-2-2h7",
  refresh: "M20 7v5h-5M19.4 10a7.5 7.5 0 1 0-1.6 7",
  bellOff: "M3 3l18 18M9 4.8A6 6 0 0 1 18 10v2l1 2M6.4 7.6C6 8.4 6 9.2 6 10v2.5L3.8 16a.7.7 0 0 0 .6 1h12.5M10 20a2.6 2.6 0 0 0 4 0",
  bellOn: "M6 10a6 6 0 0 1 12 0v2.5l2.2 3.5a.7.7 0 0 1-.6 1H4.4a.7.7 0 0 1-.6-1L6 12.5ZM10 20a2.6 2.6 0 0 0 4 0",
  checklist: "m3 6 1.5 1.5L7 4.5M10 6h10M3 12l1.5 1.5L7 10.5M10 12h10M3 18l1.5 1.5L7 16.5M10 18h10",
  clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2",
  alert: "M12 3 2 20h20L12 3ZM12 9v4m0 3v.25",
  settings: "M4 6h9m4 0h3M4 12h3m4 0h9M4 18h9m4 0h3M13 3v6m-6 0v6m6 0v6",
  filter: "M3 5h18l-7 8v5l-4 2v-7Z",
  check: "m4 12 5 5L20 6",
  undo: "M4 10h10a6 6 0 0 1 0 12M4 10l5-5m-5 5 5 5",
  edit: "m14.5 5.5 4 4 M4 20l4.5-1 12-12a2 2 0 0 0-4-4l-12 12L4 20Z",
  more: "M4 12h1M11.5 12h1M19 12h1",
  move: "M8 12V6a1.4 1.4 0 0 1 2.8 0v5-7a1.4 1.4 0 0 1 2.8 0v7-5a1.4 1.4 0 0 1 2.8 0v6-3a1.4 1.4 0 0 1 2.8 0v5c0 4.8-2.3 7.5-6.5 7.5-2.4 0-4-1.1-5.4-3L3.9 13a1.5 1.5 0 0 1 2.2-2Z",
  payment: "M3 6h18v12H3ZM3 10h18M6 15h4",
  palette: "M12 3a9 9 0 1 0 0 18h1.25a1.75 1.75 0 0 0 1.37-2.85 1.75 1.75 0 0 1 1.38-2.85h1.6A3.4 3.4 0 0 0 21 12a9 9 0 0 0-9-9ZM7 12h.01M8.5 8.5h.01M12 7h.01M15.5 8.5h.01",
  share: "M8.7 10.4l6.6-3.8m-6.6 7 6.6 3.8M21 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM9 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  remove: "m6 6 12 12M18 6 6 18",
  close: "m6 6 12 12M18 6 6 18",
  memo: "M5 3h14v13l-5 5H5ZM14 21v-6h5M8 8h8M8 11h6",
  attach: "m8 13 6.5-6.5a2.1 2.1 0 0 1 3 3l-8 8a4.2 4.2 0 0 1-6-6L13 2.9a5.7 5.7 0 0 1 8 8L11 21",
  link: "m9 15 6-6m-3-2 2.5-2.5a4 4 0 0 1 5.7 5.7L17.5 13m-5 4L10 19.5a4 4 0 0 1-5.7-5.7L7 11",
  progress: "M6 4v16M12 4v16M18 4v16M3 8h6M9 15h6M15 10h6",
  approve: "m12 3 8 3v5c0 5.8-5 9-8 10-3-1-8-4.2-8-10V6Zm-4 9 2.5 2.5 5-5",
  add: "M12 4v16M4 12h16",
  expand: "m8 5 7 7-7 7",
  collapse: "m5 8 7 7 7-7",
  maximize: "M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6",
  minimize: "M3 9h6V3m6 0v6h6M3 15h6v6m12-6h-6v6",
  calendar: "M4 5h16v15H4ZM8 3v4m8-4v4M4 10h16",
  map: "m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2Zm6-2v15m6-12v15",
  parent: "M18 18h-5a5 5 0 0 1-5-5V4m-5 5 5-5 5 5",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  camera: "M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  gallery: "M3 4h18v16H3ZM3 17l5-5 4 4 3-3 6 6M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0",
  folder: "M3 5h7l2 2h9v12H3ZM3 10h18",
  scan: "M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M3 12h18M7 7v2m4-2v2m6-2v2M7 15v2m6-2v2m4-2v2",
  archive: "M3 4h18v5H3ZM5 9v11h14V9M9 13h6",
  help: "M3 4h18v13H9l-5 4v-4H3Zm4 5h10m-10 4h6",
};

export function WorkflowActionIcon({ icon }: { icon: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[icon]} /></svg>;
}

export function WorkflowActionButton({ icon, label, caption, tooltip = label, className = "", ...props }: {
  icon: keyof typeof paths;
  label: string;
  caption?: string;
  tooltip?: string;
} & Omit<ComponentPropsWithRef<"button">, "children" | "aria-label" | "title">) {
  return <button type="button" {...props} className={"workflow-action-icon " + (caption ? "workflow-action-labelled " : "") + className}
    aria-label={label} title={tooltip} data-icon={icon} data-tooltip={tooltip}>
    <WorkflowActionIcon icon={icon} />
    {caption && <span className="workflow-action-caption" aria-hidden="true">{caption}</span>}
  </button>;
}
