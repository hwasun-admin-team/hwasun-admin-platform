import { useEffect, useRef, useState } from "react";
import { staffWorkflowFileAccept } from "./staff-workflow-files-api";
import { verifyFavoriteFile } from "./staff-workflow-received-plan";
import { WorkflowActionIcon as Icon } from "./workflow-action-button";

type Props = {
  label: string;
  file?: File;
  locked: boolean;
  onReading:(reading:boolean)=>void;
  onChange:(file?:File)=>void;
};

// New files stay in the editor until the private case has a creation receipt.
// Drop late results if the user removes the row or closes its draft.
export function DutyDotUpload({label,file,locked,onReading,onChange}:Props) {
  const input=useRef<HTMLInputElement>(null);
  const generation=useRef(0);
  const [error,setError]=useState("");
  useEffect(()=>()=>{generation.current++;},[]);
  async function pick(next?:File) {
    if (!next || locked) return;
    const current=++generation.current;
    setError("");
    onReading(true);
    try {
      await verifyFavoriteFile(next);
      if (current===generation.current) onChange(next);
    } catch (error) {
      if (current===generation.current) setError(error instanceof Error ? error.message : "파일을 다시 선택해 주세요.");
    } finally { onReading(false); }
  }
  return <div className="duty-dot-upload" style={{display:"flex",flexWrap:"wrap",gap:6,alignItems:"center",minWidth:0,overflowWrap:"anywhere"}}>
    <input ref={input} type="file" hidden aria-label={label+" 새 파일"} disabled={locked} accept={staffWorkflowFileAccept}
      onChange={e=>{void pick(e.currentTarget.files?.[0]);e.currentTarget.value="";}}/>
    <button type="button" disabled={locked} onClick={()=>input.current?.click()}>
      <Icon icon="attach"/>{file?"새 파일 변경":"새 파일 선택"}</button>
    {file && <><span>{file.name}</span>
      <button type="button" disabled={locked} onClick={()=>{setError("");onChange();}}>선택 취소</button></>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
