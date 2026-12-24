import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readProgress, registerPlan, type ProgressData, type RoadmapProgress } from "./roadmap-calendar";
import { clearWeeklyDraft, RoadmapWeeklyEditor, type RoadmapWeeklyInput } from "./roadmap-weekly-editor";
import type { SheetItem } from "./roadmap-sheet-model";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import { notifyCalendarSaved } from "./shared-duty-calendar-changes";
import "./roadmap-progress.css";

type ReadState = ProgressData & { failed?:boolean };

// Fetch only counts on a calendar save, on return, or during an open meeting.
// No automatic sheet refresh: a colleague's check must not replace an editor's draft.
export function useRoadmapProgress(client:SupabaseClient|null, scope:SharedDutyScope, source?:object) {
  const {projectId,userId}=scope;
  const [data,setData]=useState<ReadState>();
  const serial=useRef(0);
  const refresh=useCallback(async()=>{
    if(!client||!source)return;
    const check=++serial.current;
    try {
      const result=await readProgress(client,{projectId,userId});
      if(check===serial.current)setData(result);
    }catch(reason){
      if(check!==serial.current)return;
      const denied=["42501","28000","PGRST301"].includes((reason as {code?:string})?.code??"");
      setData(prior=>({rows:denied?[]:prior?.rows??[],failed:true,canRegister:false}));
    }
  },[client,projectId,userId,source]);
  useEffect(()=>{
    if(!client||!source)return;
    void refresh();
    const foreground=()=>{ if(!document.hidden)void refresh(); };
    const sync=(event:StorageEvent)=>{
      if(event.key==="hwasun:calendar-changed:"+projectId+":"+userId)foreground();
    };
    window.addEventListener("storage",sync);
    window.addEventListener("focus",foreground);
    document.addEventListener("visibilitychange",foreground);
    const timer=window.setInterval(foreground,20000);
    return ()=>{
      serial.current++;
      window.clearInterval(timer);
      window.removeEventListener("storage",sync);
      window.removeEventListener("focus",foreground);
      document.removeEventListener("visibilitychange",foreground);
    };
  },[client,source,projectId,userId,refresh]);
  function registered(row:RoadmapProgress) {
    serial.current++;
    setData(old=>({canRegister:true,rows:[...(old?.rows??[]).filter(other=>other.itemId!==row.itemId),row]}));
    void refresh();
  }
  const rows=new Map(data?.rows.map(row=>[row.itemId,row]));
  function forItem(item:SheetItem) {
    const row=rows.get(item.id);
    return row?.assigneeId===item.assigneeId ? row : undefined;
  }
  return {data,forItem,refresh,registered};
}

export function ProgressRetry({refresh}:{refresh:()=>void}){
  return <div role="alert" className="rc-warning">점 업무 진행률을 확인하지 못했습니다.
    <button type="button" onClick={refresh}>진행률 다시 확인</button></div>;
}

export function ProgressLabel({row,small=false}:{row?:RoadmapProgress;small?:boolean}) {
  if(!row)return null;
  const percent=row.total ? Math.floor(row.done*100/row.total) : 0;
  const label="점 업무 "+row.done+"/"+row.total+" · "+percent+"%";
  if(small)return <small className="rc-mini">{label}</small>;
  return <div className="rc-progress">
    <div><strong>{label}</strong>
      {row.startOn&&row.dueOn&&<small>{row.startOn} ~ {row.dueOn}</small>}</div>
    <progress max={row.total||1} value={row.done} aria-label="점 업무 진행률"/>
    {row.dutyId&&<a href={"?view=common-staff-duties&resultDuty="+encodeURIComponent(row.dutyId)}
      target="_blank" rel="noopener noreferrer" title="새 창에서 열기">내 캘린더에서 열기</a>}
    {row.total>0 && row.done===row.total && <small>점 업무를 모두 마쳤습니다. 과제의 최종 완료는 별도로 확인하세요.</small>}
  </div>;
}

type EditorProps={
  client:SupabaseClient; scope:SharedDutyScope; item:SheetItem; revision:number;
  locked:boolean; onBusy:(value:boolean)=>void; onClose:()=>void;
  onSuccess:(row:RoadmapProgress)=>void; onRefresh:()=>void;
};

export function PlanRegistration({client,scope,item,revision,locked,onBusy,onSuccess,onRefresh,onClose}:EditorProps){
  const [error,setError]=useState("");
  const live=useRef(false);
  const saving=useRef(false);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  async function submit(plan:RoadmapWeeklyInput){
    if(saving.current||locked)return;
    saving.current=true;
    setError("");onBusy(true);
    try{
      const result=await registerPlan(client,scope,item,revision,plan,()=>live.current);
      notifyCalendarSaved(scope);
      if(!live.current)return;
      clearWeeklyDraft(scope,item.id);
      onSuccess(result);
    }catch(reason){
      if(!live.current)return;
      const code=(reason as {code?:string})?.code;
      const message=code==="40001"?"배분표가 변경되었습니다. 과제로 돌아가 새로고침한 후 담당자와 기한을 확인하세요.":
        code==="23505"?"이미 등록된 과제입니다. 진행률에서 업무를 열어 주세요.":
        code==="42501"?"현재 담당자와 캘린더 사용 권한을 확인하세요.":
        code==="22023"?"과제 기한과 주차별 내용을 확인하세요.":"등록 여부를 확인하지 못했습니다. 입력을 유지했습니다. 다시 시도해 주세요.";
      setError(message);
      if(code==="23505"||code==="40001")onRefresh();
    }finally{
      saving.current=false;
      onBusy(false);
    }
  }
  return <RoadmapWeeklyEditor item={item} scope={scope} error={error} busy={locked} onClose={onClose} onRegister={submit}/>;
}
