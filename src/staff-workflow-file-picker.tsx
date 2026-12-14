import { useEffect, useId, useRef } from "react";
import { staffWorkflowFileAccept } from "./staff-workflow-files-api";
import { WorkflowFileDrop } from "./workflow-file-drop";

export function WorkflowFilePicker({ label, selected, disabled, onChange, externalDrop, accept = staffWorkflowFileAccept }: {
  externalDrop?: boolean;
  accept?: string;
  label: string;
  selected: string | null;
  disabled: boolean;
  onChange: (file: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const description = useId();
  useEffect(() => {
    if (!selected && input.current) input.current.value = "";
  }, [selected]);
  const picker = <div className="workflow-upload-picker">
    <input ref={input} aria-label={label} type="file" accept={accept}
      hidden disabled={disabled} onChange={event => onChange(event.currentTarget.files?.[0] ?? null)} />
    <button type="button" disabled={disabled} aria-label={label + " 선택"} aria-describedby={description}
      onClick={() => input.current?.click()}>파일 선택</button>
    <span id={description} aria-live="polite">{selected ?? "선택한 파일 없음"}</span>
  </div>;
  return externalDrop ? picker : <WorkflowFileDrop disabled={disabled} onFiles={files => onChange(files[0])}>{picker}</WorkflowFileDrop>;
}
