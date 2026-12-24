import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SharedDutyScope } from "./shared-staff-duty-api";
import { staffSheet, type StaffSheet } from "./roadmap-calendar";
import { PlanRegistration, ProgressLabel, ProgressRetry, useRoadmapProgress } from "./roadmap-progress";
import { useResultNotice } from "./status-toast-view";
import "./roadmap-staff.css";

type Props={client:SupabaseClient; scope:SharedDutyScope; blocked:boolean; onSaved:()=>void};

// Regular staff don't need developer membership to select their own task.
// The staff endpoint excludes other people's assignments and account details.
export function StaffRoadmap({client,scope,blocked,onSaved}:Props){
  const [sheet,setSheet]=useState<StaffSheet>();
  const [mineOnly,filter]=useState(false);
  const [selected,select]=useState<string>(()=>window.history.state?.roadmapStaff?.selected??"");
  const [planning,plan]=useState(()=>window.history.state?.roadmapStaff?.planning===true);
  useEffect(()=>{
    const state=window.history.state;
    if(state?.roadmapStaff)window.history.replaceState({...state,roadmapStaff:{...state.roadmapStaff,selected,planning}},"");
  },[selected,planning]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice,toastMode]=useResultNotice();
  const progress=useRoadmapProgress(client,scope,sheet);
  const detail=useRef<HTMLElement>(null);
  const request=useRef(0);
  const working=blocked||busy;
  const tasks=sheet?.items.filter(row=>!mineOnly||row.assigneeId===scope.userId)??[];
  const item=tasks.find(i=>i.id===selected)??tasks[0];
  const mine=!!item?.assigneeId;
  const current=item&&progress.forItem(item);

  function focusDetail(){
    requestAnimationFrame(()=>{
      detail.current?.focus({preventScroll:true});
      detail.current?.scrollIntoView({block:"nearest"});
    });
  }
  async function load(claim?:{id:string;release:boolean;revision:number}){
    const call=++request.current;
    setError("");setBusy(true);setNotice("");
    try{
      const result=await staffSheet(client,scope,claim);
      if(call!==request.current)return;
      setSheet(result);
      if(sheet||claim)plan(false);
      if(claim){
        select(claim.id);
        if(claim.release){
          filter(false);setNotice("배정을 해제했습니다.",true);
        }else{
          plan(true);setNotice("내 과제로 저장했습니다. 주차별 계획을 작성하세요.",true);
        }
      }
    }catch(e){
      if(call!==request.current)return;
      const code=(e as {code?:string})?.code;
      if(code==="42501"||code==="28000"||code==="PGRST301"){
        setSheet(undefined);plan(false);setError("기관 과제와 내 캘린더의 접근 권한을 확인하세요.");
      }else if(code==="40001")setError("배분표가 변경됐습니다. 새로고침한 뒤 담당자를 확인하세요.");
      else if(code==="23505")setError("이미 등록된 계획이 있습니다. 새로고침해 진행률을 확인하세요.");
      else setError("배분표를 확인하지 못했습니다. 새로고침해 배정 상태를 다시 확인하세요.");
    }finally{if(call===request.current)setBusy(false);}
  }
  useEffect(()=>{void load();return ()=>{request.current++;};},[]);
  const mineCount=sheet?.items.filter(i=>i.assigneeId).length??0;

  return <section className="rc-staff" aria-label="기관 과제 선택">
    <div className="rc-toolbar">
      <div><h3>기관 과제</h3><p>미배정 과제와 내가 맡은 과제만 보입니다.</p></div>
      <button type="button" disabled={working} onClick={()=>void load()}>과제 새로고침</button>
    </div>
    {error&&<p role="alert" className="rc-warning">{error}</p>}
    {busy&&!sheet&&<p role="status">배분표를 불러오고 있습니다.</p>}
    {notice&&<p role="status" data-status-toast={toastMode} className="rc-message">{notice}</p>}
    {progress.data?.failed&&<ProgressRetry refresh={progress.refresh}/>}
    {sheet&&<div className="rc-split">
      <div className="rc-pick" inert={busy}>
        <div className="rc-pick-tabs" role="group" aria-label="과제 범위">
          <button type="button" aria-pressed={!mineOnly} onClick={()=>{filter(false);plan(false);}}>전체 {sheet.items.length}</button>
          <button type="button" aria-pressed={mineOnly} onClick={()=>{filter(true);plan(false);}}>내 과제 {mineCount}</button>
        </div>
        <div className="rc-choices" aria-label="선택 가능한 기관 과제" role="group">
          {tasks.map(i=><button key={i.id} type="button" aria-pressed={item?.id===i.id}
            onClick={()=>{select(i.id);plan(false);setNotice("");focusDetail();}}>
            <small>{[i.assigneeId?"내 과제":"미배정",i.team||"팀 미정",i.priority].join(" · ")}</small>
            <strong>{i.title}</strong>
            <ProgressLabel row={progress.forItem(i)} small/>
          </button>)}
        </div>
      </div>
      <section ref={detail} tabIndex={-1} className="rc-detail" aria-label="선택한 기관 과제">
        {!item ? <p>{mineOnly?"아직 맡은 과제가 없습니다. 전체에서 과제를 선택하세요.":"현재 선택할 수 있는 과제가 없습니다."}</p>
        : planning&&mine&&item.id===selected&&!current&&item.status!=="완료" ?
          <PlanRegistration key={item.id} client={client} scope={scope} item={item} revision={sheet.revision}
            locked={working} onBusy={setBusy} onClose={()=>{plan(false);setNotice("");focusDetail();}}
            onRefresh={progress.refresh} onSuccess={row=>{
              progress.registered(row);plan(false);setNotice("내 캘린더에 등록했습니다.",true);
              onSaved();focusDetail();
            }}/>
        : <>
          <p>{[sheet.categories.find(c=>c.id===item.categoryId)?.title,item.team,item.status,
            item.dueOn?"기한 "+item.dueOn:"기한 미정"].filter(Boolean).join(" · ")}</p>
          <h3>{item.title}</h3>
          {item.idea&&<p className="rc-idea">{item.idea}</p>}
          <ProgressLabel row={current}/>
          {!current&&item.status!=="완료"&&<div className="rc-next">
            {mine ? <>
              <button className="january-primary" type="button" disabled={working||!progress.data?.canRegister}
                onClick={()=>{select(item.id);plan(true);setNotice("");}}>주차별 계획 작성</button>
              <button type="button" disabled={working||!progress.data?.canRegister}
                onClick={()=>void load({id:item.id,release:true,revision:sheet.revision})}>내 배정 해제</button>
            </> : <>
              <p>‘내가 맡기’를 누르면 배분표에 담당자로 저장됩니다. 계획을 작성한 뒤 내 캘린더에 등록하세요.</p>
              <button className="january-primary" type="button" disabled={working}
                onClick={()=>void load({id:item.id,release:false,revision:sheet.revision})}>내가 맡기</button>
            </>}
          </div>}
        </>}
      </section>
    </div>}
  </section>;
}
