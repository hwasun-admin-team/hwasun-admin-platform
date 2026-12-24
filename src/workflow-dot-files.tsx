import { useId, useRef, useState } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { staffWorkflowFileAccept, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { WorkflowActionButton } from "./workflow-action-button";
import { WorkflowFileDrop } from "./workflow-file-drop";

function splitName(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? { base: name, extension: "" } : { base: name.slice(0, dot), extension: name.slice(dot) };
}

function nameError(base: string, extension: string) {
  if (!base.trim() || /^\.+$/.test(base.trim())) return "파일 이름을 입력해 주세요.";
  if (/[/\\\u0000-\u001f\u007f]/.test(base)) return "파일 이름에서 경로 구분자나 제어 문자를 빼 주세요.";
  if (base.trim().length + extension.length > 200) return "확장자를 포함해 200자 이내로 입력해 주세요.";
  return "";
}

function NameField({ original, value, disabled, autoFocus, onChange }: {
  original: string;
  value: string;
  disabled: boolean;
  autoFocus?: boolean;
  onChange: (value: string) => void;
}) {
  const { extension } = splitName(original);
  const error = nameError(value, extension);
  const errorId = useId();
  return <>
    <label className="workflow-dot-file-name">
      <input type="text" autoFocus={autoFocus} aria-label={original + " 파일 이름"} value={value}
        aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
        maxLength={Math.max(1, 200 - extension.length)} disabled={disabled}
        onChange={event => onChange(event.currentTarget.value)} />
      <span>{extension}</span>
    </label>
    {error && <small role="alert" id={errorId} className="workflow-upload-error">{error}</small>}
  </>;
}

export function DotFileRename({ file, busy, locked, onRename }: {
  file: StaffWorkflowFile;
  busy: boolean;
  locked: boolean;
  onRename: (file: StaffWorkflowFile, name: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const { base, extension } = splitName(file.name);
  const dirty = value !== null && value.trim() !== base;
  const canSave = dirty && !busy && !nameError(value ?? "", extension);
  function cancel() {
    setValue(null);
    setError("");
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  async function save() {
    if (!canSave || value === null) return false;
    try {
      if (!await onRename(file, value.trim() + extension)) return false;
      cancel();
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : "파일 이름을 저장하지 못했습니다.");
      return false;
    }
  }
  useCalendarDrawerDraft({ dirty, busy: dirty && busy, label: "파일 이름 저장", canSave, save, discard: cancel });
  return value === null
    ? <button type="button" ref={trigger} disabled={locked} aria-label={file.name + " 이름 변경"} onClick={() => setValue(base)}>이름 변경</button>
    : <div className="workflow-dot-rename">
      <NameField original={file.name} value={value} disabled={busy || locked && !dirty} autoFocus
        onChange={name => { setValue(name); setError(""); }} />
      <button type="button" disabled={busy} onClick={cancel}>취소</button>
      <button type="button" className="workflow-primary" disabled={!canSave} aria-label="파일 이름 저장" onClick={save}>저장</button>
      {error && <small role="alert" className="workflow-upload-error">{error}</small>}
    </div>;
}

export type DotUploadItem = { file: File; requestId: string };
type PendingFile = DotUploadItem & { base: string; error?: string; uncertain?: boolean };

export function DotFileUpload({ label, location, busy, locked, onUpload }: {
  label: string;
  location: string;
  busy: boolean;
  locked: boolean;
  onUpload: (items: DotUploadItem[], settled: (id: string, error?: string, uncertain?: boolean) => void) => Promise<boolean>;
}) {
  const [pending, setPending] = useState<PendingFile[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const description = useId();
  const dirty = pending.length > 0;
  const disabled = busy || !dirty && locked;
  const valid = (item: PendingFile) => !nameError(item.base, splitName(item.file.name).extension);
  const canSave = dirty && !disabled && pending.every(valid);

  function add(files: File[]) {
    const entries = files.map(file => ({ file, requestId: crypto.randomUUID(), base: splitName(file.name).base }));
    setPending(current => [...current, ...entries]);
  }
  function remove(id: string) {
    setPending(current => current.filter(item => item.requestId !== id));
  }
  function save(items = pending) {
    if (disabled || !items.length || !items.every(valid)) return false;
    return onUpload(items.map(({ requestId, file, base }) => {
      const name = base.trim() + splitName(file.name).extension;
      return { requestId, file: file.name === name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified }) };
    }), (id, error, uncertain) => {
      if (!error) remove(id);
      else setPending(current => current.map(item => item.requestId === id ? { ...item, error, uncertain } : item));
    });
  }
  useCalendarDrawerDraft({ dirty, busy: dirty && busy, label: "점 업무 자료 저장", canSave, save: () => save(), discard: () => setPending([]) });
  return <div className="workflow-dot-upload" role="group" aria-label={location}>
    <WorkflowFileDrop multiple disabled={disabled} onFiles={add}>
      <div className="workflow-upload-picker">
        <input ref={input} aria-label={label} type="file" accept={staffWorkflowFileAccept} multiple hidden disabled={disabled}
          onChange={event => {
            add(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }} />
        <button type="button" aria-label={label + " 선택"} aria-describedby={description} disabled={disabled}
          onClick={() => input.current?.click()}>파일 선택</button>
        <span id={description} aria-live="polite">{dirty ? pending.length + "개 선택" : "여러 파일 선택 가능"}</span>
      </div>
    </WorkflowFileDrop>
    {pending.map(item => <div key={item.requestId} className="workflow-dot-pending">
      <NameField original={item.file.name} value={item.base} disabled={disabled || !!item.uncertain}
        onChange={base => setPending(current => current.map(row => row === item ? { ...row, base, error: "" } : row))} />
      <WorkflowActionButton icon="remove" label={item.file.name + " 선택 취소"} disabled={disabled} onClick={() => remove(item.requestId)} />
      {item.error && <div className="workflow-dot-retry">
        <small role="alert" className="workflow-upload-error">{item.error}</small>
        <button type="button" disabled={disabled || !valid(item)} aria-label={item.file.name + " 파일 저장 다시 시도"}
          onClick={() => save([item])}>다시 시도</button>
      </div>}
    </div>)}
    {dirty && <button type="button" className="workflow-primary" disabled={!canSave} onClick={() => save()}>
      점 업무 자료 저장{pending.length > 1 ? " · " + pending.length + "개" : ""}
    </button>}
  </div>;
}
