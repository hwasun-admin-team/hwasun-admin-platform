import { EvidenceAccessControl } from "./staff-evidence-access-control";
import { useEffect, useRef, useState } from "react";
import type { DutyAttachmentApi, DutyOriginal } from "./shared-duty-attachment-api";
import { staffWorkflowFileAccept, staffWorkflowFileMaxBytes, workflowFileContentType } from "./staff-workflow-files-api";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import { WorkflowFileDrop } from "./workflow-file-drop";

export function DutyAttachmentPicker({files, onChange, disabled,onPendingChange}: {
  files: File[]; onChange: (files: File[]) => void; disabled?: boolean; onPendingChange?: (busy:boolean) => void;
}) {
  const [error,setError] = useState("");
  const [reading,setReading] = useState(false);
  const generation = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(onPendingChange);
  pending.current = onPendingChange;
  useEffect(() => () => { generation.current++; pending.current?.(false); },[]);
  async function choose(batch: File[]) {
    if (!batch.length || disabled || reading) return;
    const seq = ++generation.current;
    setReading(true); pending.current?.(true);
    try {
      const next = [...files];
      for (const file of batch) {
        if (file.size < 1 || file.size > staffWorkflowFileMaxBytes) throw new Error("각 파일은 1바이트 이상, 20 MB 이하여야 합니다.");
        workflowFileContentType(file.name,new Uint8Array(await file.arrayBuffer()));
        if (!next.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) next.push(file);
      }
      if (seq === generation.current) { onChange(next); setError(""); }
    } catch (cause) { if (seq === generation.current) setError(cause instanceof Error ? cause.message : "원본 파일을 확인해 주세요."); }
    finally { if (seq === generation.current) { setReading(false); pending.current?.(false); } }
  }
  return <section className="duty-attachment-picker" aria-label="새 첨부 파일">
    <WorkflowFileDrop disabled={disabled || reading} multiple onFiles={choose}>
      <input ref={input} hidden aria-label="첨부 파일 선택" type="file" multiple accept={staffWorkflowFileAccept} disabled={disabled || reading}
        onChange={e => { const selected = Array.from(e.target.files ?? []); e.target.value = ""; void choose(selected); }} />
      <div className="workflow-upload-picker">
        <button type="button" disabled={disabled || reading} onClick={() => input.current?.click()}>첨부 파일 선택</button>
        {!!files.length && <span role="status">{files.length}개 선택</span>}
      </div>
    </WorkflowFileDrop>
    {reading && <span role="status">파일 확인 중</span>}
    {error && <p role="alert">{error}</p>}
    {files.length > 0 && <ul>{files.map((file,index) => <li key={index}>{file.name} <button type="button" disabled={disabled || reading}
      aria-label={file.name+" 첨부 제외"} onClick={() => onChange(files.filter((_,i) => i !== index))}>제외</button></li>)}</ul>}
  </section>;
}

export function DutyAttachmentList({api,dutyId, prior}: {api: DutyAttachmentApi; dutyId: string; prior?: boolean}) {
  const [rows,setRows] = useState<DutyOriginal[]>([]);
  const [error,setError] = useState("");
  const [open,setOpen] = useState(false);
  const [retry,setRetry] = useState(0);
  const [loaded,setLoaded] = useState(false);
  const scope = useRef(0);
  useEffect(() => {
    setRows([]); setLoaded(false); setError("");
    const seq = ++scope.current;
    if (open) void api.list(dutyId).then(items => {
      if (seq === scope.current) { setRows(items); setLoaded(true); }
    }).catch(() => { if (seq === scope.current) setError("첨부 자료를 조회할 수 없습니다."); });
    return () => { scope.current++; };
  },[api,dutyId,open,retry]);
  async function download(file: DutyOriginal) {
    const seq = scope.current;
    try { const data = await api.download(dutyId,file); if (seq === scope.current) saveWorkflowFile(data,file.name); }
    catch { if (seq === scope.current) setError("파일을 받을 수 없습니다. 자료 열람 권한을 확인해 주세요."); }
  }
  return <details className="duty-registration-sharing" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{prior ? "이전 업무 첨부파일 받기" : "업무 원본 첨부"}</summary>
    {open && (error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(n => n+1)}>다시 조회</button></p>
      : !loaded ? <p role="status">조회 중</p> : rows.length
      ? <ul>{rows.map(file => <li key={file.id}><button type="button" onClick={() => void download(file)}>{file.name}</button>
          {!prior && <EvidenceAccessControl api={api.access} source="duty" parentId={dutyId} fileId={file.id} fileName={file.name} file={file} />}
        </li>)}</ul>
      : <p>첨부된 원본이 없습니다.</p>)}
  </details>;
}
