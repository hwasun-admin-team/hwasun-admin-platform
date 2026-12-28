import { workflowIdLabel } from "./workflow-id-label";
import { useEffect, useState } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import type { SharedDuty } from "./shared-staff-duty-api";
import { workflowProcedures, type WorkflowProcedureTemplate } from "./staff-workflow-model";
import { findMapWorkflowProcedure } from "./staff-workflow-procedures-api";
import "./workflow-attach-preview.css";

export function attachProcedure(task:SharedDuty, procedures:readonly WorkflowProcedureTemplate[]) {
  const section=task.structure?.section.trim() ?? "";
  const map=findMapWorkflowProcedure(procedures,{section:section || "미지정",middleTitle:task.title,boardTaskId:task.boardSource?.taskId});
  if (map) return map;
  const matches=procedures.filter(item=>!item.middleTitle && item.section===section);
  return matches.length===1 ? matches[0] : undefined;
}

// Only a pending local outline can be undone as a group. Once saved, removing
// recorded stages remains subject to the timeline, evidence and history guards.
export function WorkflowAttachPreview({task,load,status,disabled,onCancel,onSave}:{
  task:SharedDuty; load:()=>Promise<WorkflowProcedureTemplate[]>; status:string;
  disabled:boolean; onCancel:()=>void; onSave:()=>void;
}) {
  const [included,setIncluded]=useState(true);
  const [procedures,setProcedures]=useState<WorkflowProcedureTemplate[]>();
  const [issue,setIssue]=useState("");
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let current=true;
    setProcedures(undefined);
    setIssue("");
    void load().then(rows=>{ if(current) setProcedures(rows); }).catch(()=>{
      if(current) setIssue("절차를 확인할 수 없습니다. 저장 전 다시 조회해 주세요.");
    });
    return ()=>{current=false;};
  },[load,retry]);
  const loading=!procedures && !issue;
  const error=status || issue;
  const procedure=attachProcedure(task,procedures ?? []);
  const steps=procedure?.steps ?? workflowProcedures.general.steps;
  const hasWork=steps.some(step=>step.subtasks?.length);
  return <CalendarDrawerShell centered title="진행 단계 미리보기" onClose={onCancel}>
    <div className="workflow-attach-preview">
      <strong>{task.title}</strong>
      <p>{task.dueOn ?? "날짜 미정"} · 업무 {workflowIdLabel(task.id)}</p>
      {loading ? <p role="status">업무에 맞는 절차를 확인하고 있습니다.</p> : error ? <p role="alert">{error} {issue && <button type="button" onClick={()=>setRetry(value=>value+1)}>절차 다시 조회</button>}</p> : <>
        <p role="status">{included ? (procedure ? "표준 절차 "+procedure.revision+"판" : "기본 절차")+" · "+steps.length+"단계 초안" :
          "단계 초안을 되돌렸습니다."} · 아직 저장되지 않음</p>
        {included && <ol>{steps.map(step=><li key={step.key}>{step.title}
          {!!step.subtasks?.length && <small> · 점 업무 {step.subtasks.length}개</small>}
        </li>)}</ol>}
        <p>현재 업무에만 연결합니다. 일정과 공유 범위는 유지됩니다. 저장 후에는 필수 단계와 자료·요청이 있는 단계가 보호됩니다.</p>
        <button type="button" onClick={()=>setIncluded(value=>!value)}>{included ?
          hasWork ? "절차 초안 되돌리기" : "빈 단계 되돌리기" : "절차 다시 적용"}</button>
      </>}
      <div>
        <button type="button" onClick={onCancel}>취소</button>
        <button className="workflow-attach-confirm" type="button" disabled={!included || loading || !!error || disabled}
          onClick={onSave}>단계 연결 저장</button>
      </div>
    </div>
  </CalendarDrawerShell>;
}
