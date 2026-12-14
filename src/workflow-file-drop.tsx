import { useState, type ReactNode } from "react";
import "./workflow-file-drop.css";

/** A drop only chooses files. The caller owns validation, draft state and submission. */
export function WorkflowFileDrop({ disabled, multiple, onFiles, children }: {
  disabled?: boolean; multiple?: boolean; onFiles: (files: File[]) => void; children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  return <div className="workflow-file-drop" data-dragging={over && !disabled || undefined}
    onChangeCapture={() => setError("")}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      const enabled = !disabled && !!event.currentTarget.querySelector('input[type="file"]:enabled');
      event.dataTransfer.dropEffect = enabled ? "copy" : "none";
      setOver(enabled);
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false);
    }}
    onDrop={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(false);
      const input = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]:enabled');
      if (!input || disabled) return;
      const files = Array.from(event.dataTransfer.files);
      if (!files.length || !multiple && files.length !== 1) {
        setError(multiple ? "첨부할 파일을 선택해 주세요." : "파일을 한 개씩 끌어놓아 주세요.");
        return;
      }
      setError("");
      input.value = "";
      onFiles(files);
    }}>
    {children}
    <small>{multiple ? "또는 파일을 여기로 끌어놓으세요 · 개당 20 MB 이하" : "또는 파일 한 개를 여기로 끌어놓으세요"}</small>
    {error && <span role="alert">{error}</span>}
  </div>;
}
