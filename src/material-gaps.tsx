import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { gapKey, gapTiming, materialNeedsAlert, materialSnapshot, registerMaterial, retryMaterials, watchMaterials } from "./pending-materials";
import { staffWorkflowFileAccept, staffWorkflowFileMaxBytes } from "./staff-workflow-files-api";
import { WorkflowActionIcon as Icon } from "./workflow-action-button";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import "./material-gaps.css";

type Props = {surface:"calendar"|"today"|"alerts"; disabled?:boolean};
export function MaterialGaps(props:Props){
  const snapshot=useSyncExternalStore(watchMaterials,materialSnapshot);
  return <ScopedList key={snapshot.scope} {...props} snapshot={snapshot}/>;
}
type Selection={key:string;file:File;id:string};
function ScopedList({surface,disabled,snapshot}:{snapshot:ReturnType<typeof materialSnapshot>}&Props){
  const id=useId();
  const alert=surface==="alerts";
  const [open,setOpen]=useState(alert);
  const [limit,setLimit]=useState(5);
  const [query,setQuery]=useState("");
  const [following,follow]=useState(false);
  const [choice,choose]=useState<Selection>();
  const [saving,save]=useState(false);
  const [notice,announce]=useState("");
  const [error,report]=useState("");
  const heading=useRef<HTMLButtonElement>(null);
  const inFlight=useRef(false);
  const {scope,today,rows,failed}=snapshot;
  const urgent=rows.filter(r=>materialNeedsAlert(r,today));
  const available=alert?urgent:rows;
  const mine=available.filter(r=>r.canUpload);
  const watching=available.filter(r=>!r.canUpload);
  const monitor=!!watching.length&&(following||!mine.length);
  const all=monitor?watching:mine;
  function switchList(next:boolean) {
    follow(next); setLimit(5); setQuery(""); report("");
  }
  const title=mine.length?"자료 등록 필요":"자료 제출 대기";
  const priority=!mine.length ? "" : watching.length ? "제출 대기 "+watching.length+"건" : urgent.length && !alert
    ? urgent.length===1 ? gapTiming(urgent[0],today).label
      : urgent.every(r=>r.done) ? "완료 후 "+urgent.length+"건" : "먼저 등록 "+urgent.length+"건"
    : "";
  const search=query.trim().toLowerCase();
  const matches=all.filter(r=>!search||[r.caseTitle,r.dotTitle,r.hint,r.stepTitle,r.assigneeName,r.ownerName,r.occurrenceOn??""].some(v=>v.toLowerCase().includes(search)));
  const target=choice && mine.find(r=>gapKey(r)===choice.key);
  const visible=matches.slice(0,limit);
  if(target && !visible.includes(target))visible.unshift(target);
  const locked=disabled||saving;
  useEffect(()=>{
    if(!notice)return;
    const timer=window.setTimeout(()=>announce(""),5000);
    return ()=>window.clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(choice&&!target&&!failed&&!inFlight.current){
      choose(undefined);report("");announce("이 항목은 등록 대상에서 빠졌습니다.");
    }
  },[choice,target,failed]);
  useEffect(()=>{
    if(!rows.length&&!failed){setQuery("");setLimit(5);setOpen(alert);follow(false);}
  },[rows.length,failed,alert]);
  useEffect(()=>{
    if (!watching.length&&!failed) follow(false);
    if (!failed && (!watching.length || !mine.length)) { setQuery("");setLimit(5); }
  },[!!watching.length,!!mine.length,failed]);
  async function submit(){
    if(!choice||!target||locked||inFlight.current)return;
    inFlight.current=true;
    save(true);report("");announce("");
    try{
      await registerMaterial(scope,target,choice.file,choice.id);
      choose(undefined);
      announce((target.occurrenceOn?target.occurrenceOn+" · ":"")+"‘"+target.dotTitle+"’ 자료 등록 완료");
      requestAnimationFrame(()=>heading.current?.focus({preventScroll:true}));
    }catch(err){
      report(err instanceof Error?err.message:"등록하지 못했습니다. 다시 시도해 주세요.");
    }finally{inFlight.current=false;save(false);}
  }
  const receipt=notice&&<p className="mg-notice" role="status"><Icon icon="check"/>{notice}</p>;
  if(failed)return <div className="mg-failed"><span>미등록 자료 조회 실패</span>
    <button type="button" onClick={()=>void retryMaterials()}>다시 조회</button></div>;
  if(!all.length)return receipt||null;
  return <>{receipt}<section aria-label="자료 등록 필요" className="material-gaps" data-surface={surface} data-urgent={!!urgent.length||undefined}>
    <button type="button" className="mg-toggle" aria-label={title+" "+(mine.length||watching.length)+"건"} disabled={saving}
      aria-controls={id} aria-expanded={open} aria-describedby={priority?id+"-reason":undefined}
      ref={heading} onClick={()=>setOpen(!open)}>
      <Icon icon="attach"/><b>{title}</b><span className="mg-total">{mine.length||watching.length}건</span>
      {priority&&<span className="mg-priority" id={id+"-reason"}>{priority}</span>}
      <Icon icon={open?"chevronUp":"chevronDown"}/>
    </button>
    <div hidden={!open} id={id} className="mg-body">
      {!!mine.length&&!!watching.length&&<div role="group" aria-label="자료 담당 구분" className="mg-switch">
        <button type="button" aria-pressed={!monitor} disabled={!!choice||saving} onClick={()=>switchList(false)}>내가 등록 {mine.length}</button>
        <button type="button" aria-pressed={monitor} disabled={!!choice||saving} onClick={()=>switchList(true)}>제출 대기 {watching.length}</button>
      </div>}
      {(all.length>5||query)&&<input type="search" placeholder="업무·담당자·날짜 검색" aria-label="미등록 자료 검색"
        disabled={!!choice||locked} value={query} onChange={e=>{setQuery(e.currentTarget.value);setLimit(5);}}/>}
      {!matches.length&&<p>검색 결과가 없습니다.</p>}
      {visible.map(r=>{
        const key=gapKey(r), selected=choice?.key===key;
        const {label,priority}=gapTiming(r,today);
        const rowTitle=(r.occurrenceOn?r.occurrenceOn+" · ":"")+r.dotTitle;
        return <article className="mg-row" key={key} aria-label={rowTitle} data-priority={priority}>
          <div className="mg-summary">
            <div className="mg-caption">
              <b>{label}</b>
              {r.occurrenceOn?<time className="mg-date" dateTime={r.occurrenceOn}>{r.occurrenceOn} 회차</time>:<span>업무당 한 번</span>}
              {r.dueOn && r.dueOn!==r.occurrenceOn && <time dateTime={r.dueOn}>마감 {r.dueOn}</time>}
            </div>
            <strong>{r.dotTitle}</strong>
            <span>{r.caseTitle} › {r.stepTitle}</span>
            <span className="mg-person">{monitor ? r.assigneeName+"님 등록 대기"
              : r.role==="delegate" ? "내가 등록 · 업무 담당 "+r.ownerName : "내가 등록"}</span>
            {r.hint && <span className="mg-hint"><Icon icon="attach"/>{r.hint}</span>}
          </div>
          {monitor ? r.planId && <a className="mg-track" href={dotAssignmentHref(r.planId)}>협조 보기</a> : <div className="mg-tools">
            <input type="file" hidden aria-label={rowTitle+" 파일 선택"} accept={staffWorkflowFileAccept}
              disabled={locked||!!choice&&!selected}
              onChange={e=>{
                const file=e.currentTarget.files?.[0];e.currentTarget.value="";
                if(!file)return;
                report("");announce("");
                if(!file.size||file.size>staffWorkflowFileMaxBytes){report("1바이트 이상, 20 MB 이하의 파일을 선택해 주세요.");return;}
                choose({key,file,id:crypto.randomUUID()});
              }}/>
            <button type="button" disabled={locked||!!choice&&!selected}
              onClick={e=>e.currentTarget.parentElement?.querySelector("input")?.click()}>
              {selected?"파일 변경":"자료 등록"}</button>
          </div>}
          {selected&&<div className="mg-confirm">
            <span>{r.occurrenceOn&&<b>{r.occurrenceOn} 회차 · </b>}{choice.file.name}</span>
            <button type="button" disabled={saving} onClick={()=>{choose(undefined);report("");}}>취소</button>
            <button type="button" disabled={locked} onClick={()=>void submit()}>{saving?"등록 중…":"등록하기"}</button>
            {error&&<span role="alert">{error}</span>}
          </div>}
        </article>;
      })}
      {!choice&&error&&<span role="alert">{error}</span>}
      {matches.length>limit&&<button type="button" onClick={()=>setLimit(limit+10)}>더 보기 · {matches.length-limit}건</button>}
    </div>
  </section></>;
}
