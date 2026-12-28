import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  downloadMaterial, gapKey, gapTiming, materialNeedsAlert, materialSnapshot, registerMaterial,
  retryMaterials, reviewMaterial, watchMaterials, type MaterialGap
} from "./pending-materials";
import { staffWorkflowFileAccept, staffWorkflowFileMaxBytes } from "./staff-workflow-files-api";
import { WorkflowActionIcon as Icon } from "./workflow-action-button";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import "./material-gaps.css";

const fileTime = new Intl.DateTimeFormat("ko-KR", { dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Seoul" });
const rowKey=gapKey;
const caption=(r:MaterialGap)=>(r.occurrenceOn?r.occurrenceOn+" · ":"")+r.dotTitle;
function reviewLabel(r:MaterialGap) {
  if (r.status==="approved") return "검토 완료";
  if (r.status==="correction" && r.escalated) return "재등록 지연";
  if (r.status==="correction") return r.canUpload?"보완 요청":"재등록 대기";
  return r.reason?"재검토 대기":"검토 대기";
}

const weekday = new Intl.DateTimeFormat("ko-KR",{weekday:"short",timeZone:"Asia/Seoul"});
type ReviewDraft={key:string; decision:"approve"|"return"; reason:string; returnOn?:string};
function invalidDeadline(r:MaterialGap,draft:ReviewDraft) {
  // The list can move at midnight or after a holiday correction. Never silently
  // substitute another deadline for an already open return request.
  return draft.decision==="return" && (r.returnDates!==undefined || draft.returnOn!==undefined)
    && !(draft.returnOn && r.returnDates?.includes(draft.returnOn));
}
function useReview(scope:string, afterDecision:(message:string)=>void) {
  const [draft,edit]=useState<ReviewDraft>();
  const [error,report]=useState<{key:string; message:string}>();
  const [busy,setBusy]=useState<"download"|"decision">();
  const inFlight=useRef(false);
  const trigger=useRef<HTMLButtonElement|null>(null);
  function cancel(restore=true) {
    edit(undefined);report(undefined);
    if(restore)requestAnimationFrame(()=>trigger.current?.focus());
  }
  function begin(button:HTMLButtonElement, row:MaterialGap, decision:ReviewDraft["decision"]) {
    trigger.current=button;
    const dates=row.returnDates;
    edit({key:rowKey(row),decision,reason:"",returnOn:decision==="return"?dates?.[1]??dates?.[0]:undefined});
    report(undefined);
  }
  async function run(row:MaterialGap,action:"download"|"decision") {
    const key=rowKey(row);
    if(inFlight.current)return;
    if(action==="decision"&&(!row.canReview||draft?.key!==key||
        (draft.decision==="return"&&!draft.reason.trim())||invalidDeadline(row,draft)))return;
    inFlight.current=true;
    setBusy(action);report(undefined);
    try {
      if(action==="download") await downloadMaterial(scope,row);
      else if(draft){
        await reviewMaterial(scope,row,draft.decision,draft.reason.trim(),draft.returnOn);
        cancel(false);
        afterDecision(caption(row)+(draft.decision==="approve"?" · 자료 검토 완료":" · 재등록 요청을 보냈습니다."));
      }
    }catch(err) {
      report({key,message:err instanceof Error?err.message:"처리하지 못했습니다. 다시 시도해 주세요."});
    }finally{inFlight.current=false;setBusy(undefined);}
  }
  return {draft,edit,busy,error,begin,cancel,run};
}
type ReviewActions=ReturnType<typeof useReview>;

function ReviewDeadline({row:r}:{row:MaterialGap}) {
  if (!r.deadlineOn || r.status==="approved") return null;
  const late=r.followUp==="overdue"||r.followUp==="late";
  const badge=late?"기한 경과":r.followUp==="soon"?"마감 임박":r.followUp==="due"?"오늘 마감":"";
  return <div className="mg-deadline" data-phase={r.followUp}>
    <strong><Icon icon={late?"alert":"clock"}/>{r.status==="correction"?"재등록 기한":"검토 기한"}</strong>
    <time dateTime={r.deadlineOn+"T17:00:00+09:00"}>{r.deadlineOn} 17:00</time>
    {badge&&<b>{badge}</b>}
    {r.escalated&&<span>재등록은 {r.assigneeName}님이 맡고 있습니다. 지연 안내만 받으셨습니다.</span>}
  </div>;
}

function ReviewMeta({row:r}:{row:MaterialGap}) {
  return <><div className="mg-caption">
    <b className="mg-status" data-state={r.status}>{reviewLabel(r)}</b>
    <span className="mg-work">{r.done?"업무 완료":"업무 미완료"}</span>
    {r.occurrenceOn?<time className="mg-date" dateTime={r.occurrenceOn}>{r.occurrenceOn} 회차</time>:<span>업무당 한 번</span>}
    {r.dueOn && (r.deadlineOn || r.returnDates || r.dueOn!==r.occurrenceOn) &&
      <time dateTime={r.dueOn}>{r.deadlineOn || r.returnDates ? "업무 마감" : "마감"} {r.dueOn}</time>}
  </div><ReviewDeadline row={r}/></>;
}

function ReviewBlock({row:r,actions,disabled}:{row:MaterialGap;actions:ReviewActions;disabled?:boolean}) {
  const id=useId();
  const key=rowKey(r);
  const {draft,busy,error}=actions;
  const current=draft?.key===key?draft:undefined;
  const approved=r.status==="approved";
  const correction=r.status==="correction";
  const blocked=disabled||!!busy||!!draft&&!current;
  const reason=current?.decision==="return";
  const invalid=!!current&&invalidDeadline(r,current);
  const responder=r.reviewerName||r.ownerName;
  return <div className="mg-review">
    <div className="mg-file">
      <div>
        <strong id={id+"-file"}><Icon icon="attach"/>{r.fileName}</strong>
        <small>최신 제출본 · {r.assigneeName}{r.submittedAt&&<time dateTime={r.submittedAt}> · {fileTime.format(new Date(r.submittedAt))}</time>}</small>
        {(correction||approved)&&<small>{responder} {approved?"검토 완료":"보완 요청"}{r.reviewedAt&&<time dateTime={r.reviewedAt}> · {fileTime.format(new Date(r.reviewedAt))}</time>}</small>}
        {r.status==="review"&&!r.canReview&&<small>{responder} 검토 예정</small>}
      </div>
      <button type="button" aria-describedby={id+"-file"} disabled={blocked} onClick={()=>void actions.run(r,"download")}>파일 받기</button>
    </div>
    {r.reason&&(correction
      ? <div className="mg-reason"><strong>보완 사유</strong>{r.reason}</div>
      : <details className="mg-earlier" open={r.canReview}><summary>이전 보완 사유</summary><div>{r.reason}</div></details>)}
    {r.canReview&&r.status==="review"&&<>
      <div className="mg-decisions" hidden={!!current}>
        <button type="button" disabled={blocked} onClick={e=>actions.begin(e.currentTarget,r,"return")}><Icon icon="undo"/>보완 요청</button>
        <button type="button" className="mg-main" disabled={blocked} onClick={e=>actions.begin(e.currentTarget,r,"approve")}><Icon icon="check"/>검토 완료</button>
      </div>
      {current&&<div className="mg-editor" onKeyDown={e=>{
        if(e.key==="Escape"&&!e.nativeEvent.isComposing&&!busy){e.stopPropagation();e.preventDefault();actions.cancel();}
      }}>
        {reason?<><label htmlFor={id}><strong>보완 사유</strong><span>{current.reason.length}/500</span></label>
          <textarea id={id} aria-label="보완 사유" required autoFocus maxLength={500} rows={3} aria-describedby={id+"-note"}
            value={current.reason} placeholder="어떤 부분을 어떻게 고쳐야 할지 적어 주세요." disabled={blocked}
            onChange={e=>actions.edit({...current,reason:e.currentTarget.value})}/>
          {(r.returnDates || current.returnOn)&&<div className="mg-deadline-picker">
            <label htmlFor={id+"-deadline"}><strong>재등록 기한</strong>
              <small>기본 2근무일 후</small>
            </label>
            <select id={id+"-deadline"} aria-label="재등록 기한" required disabled={blocked}
              value={current.returnOn??""} aria-invalid={invalid||undefined}
              aria-describedby={id+"-deadline-hint"} onChange={e=>actions.edit({...current,returnOn:e.currentTarget.value})}>
              {invalid&&<option value={current.returnOn??""} disabled>{current.returnOn||"기한 선택"} · 선택 불가</option>}
              {r.returnDates?.map(date=><option key={date} value={date}>{date}({weekday.format(new Date(date+"T00:00:00+09:00"))}) 17:00</option>)}
            </select>
            {invalid?<span id={id+"-deadline-hint"} role="alert">기한을 다시 선택해 주세요.</span>
              :<span id={id+"-deadline-hint"}>업무 마감과 별개로 오늘 이후 근무일을 선택하세요.</span>}
          </div>}
          <span id={id+"-note"}>{r.assigneeName}님에게 {r.returnDates?"사유와 기한을":"사유를"} 보냅니다. 업무 상태는 유지됩니다.</span></>
          : <span>이 자료의 검토를 마칠까요? 업무 상태는 유지됩니다.</span>}
        <div className="mg-decisions">
          <button type="button" autoFocus={!reason} disabled={!!busy} onClick={()=>actions.cancel()}>취소</button>
          <button type="button" className="mg-main" disabled={blocked||invalid||reason&&!current.reason.trim()}
            onClick={()=>void actions.run(r,"decision")}>{busy==="decision"?"처리 중…":reason?"재등록 요청 보내기":"완료 확정"}</button>
        </div>
      </div>}
    </>}
    {error?.key===key&&<span role="alert">{error.message}</span>}
    {r.deadlineOn&&!approved&&<details className="mg-reminders">
      <summary><Icon icon="bellOn"/>다시 알림 기준</summary>
      <p>{correction||reason?"재등록은 협조 담당자":"검토는 요청자"}에게 기한 당일 09시와 15시에 다시 알립니다.
        기한이 지나면 다음 근무일부터 두 근무일마다 09시에 알립니다.</p>
      {(correction||reason)&&<p>재등록이 늦으면 기한 다음 근무일 09시에 요청자에게도 한 번 알립니다.</p>}
    </details>}
  </div>;
}

export function MaterialReviewDetail({row,scope,disabled}:{row:MaterialGap;scope:string;disabled?:boolean}) {
  return row.status?<ScopedReview key={scope+rowKey(row)} row={row} scope={scope} disabled={disabled}/>:null;
}

function ScopedReview({row,scope,disabled}:{row:MaterialGap;scope:string;disabled?:boolean}) {
  const [notice,announce]=useState("");
  const actions=useReview(scope,announce);
  return <section aria-label="자료 검토" className="material-gaps mg-detail">
    <ReviewMeta row={row}/>
    <ReviewBlock row={row} actions={actions} disabled={disabled}/>
    {notice&&<span role="status">{notice}</span>}
  </section>;
}

type Props = {surface:"calendar"|"today"|"alerts"; disabled?:boolean};
export function MaterialGaps(props:Props){
  const snapshot=useSyncExternalStore(watchMaterials,materialSnapshot);
  return <ScopedList key={snapshot.scope} {...props} snapshot={snapshot}/>;
}
type Selection={key:string;file:File;id:string};
function ScopedList({surface,disabled,snapshot}:{snapshot:ReturnType<typeof materialSnapshot>}&Props){
  const id=useId();
  const alert=surface==="alerts";
  const [expanded,setExpanded]=useState<boolean>();
  const [limit,setLimit]=useState(5);
  const [query,setQuery]=useState("");
  const [group,setGroup]=useState("");
  const [choice,choose]=useState<Selection>();
  const [saving,save]=useState(false);
  const [notice,announce]=useState("");
  const [error,report]=useState("");
  const heading=useRef<HTMLButtonElement>(null);
  const inFlight=useRef(false);
  const {scope,today,rows,failed}=snapshot;
  function success(message:string) {
    announce(message);
    requestAnimationFrame(()=>heading.current?.focus({preventScroll:true}));
  }
  const actions=useReview(scope,success);
  const urgent=rows.filter(r=>materialNeedsAlert(r,today));
  const available=alert?urgent:rows;
  const active=available.filter(r=>r.status&&(r.canReview||r.canUpload));
  const mine=[...active,...available.filter(r=>!r.status&&r.canUpload)];
  const watching=available.filter(r=>!r.status&&!r.canUpload);
  const delayed=available.filter(r=>r.escalated);
  const history=rows.filter(r=>r.status&&!r.canReview&&!r.canUpload&&!r.escalated);
  const historyOnly=!mine.length&&!watching.length&&!delayed.length;
  const open=expanded??(alert&&!historyOnly);
  const groups=[
    {key:"act",label:active.length?"내가 처리":"내가 등록",items:mine},
    {key:"delayed",label:"재등록 지연",items:delayed},
    {key:"monitor",label:"제출 대기",items:watching},
    {key:"history",label:"검토 기록",items:history}
  ].filter(tab=>tab.items.length);
  const selectedGroup=groups.find(tab=>tab.key===group)??groups[0];
  const all=selectedGroup?.items??[];
  const monitor=selectedGroup?.key==="monitor";
  const editing=!!choice||!!actions.draft;
  const busy=saving||!!actions.busy;
  const locked=disabled||busy;
  function switchList(next:string) {
    setGroup(next); setLimit(5); setQuery(""); report("");
  }
  const title=historyOnly?"검토 기록":!mine.length&&delayed.length?"재등록 지연":!mine.length?"자료 제출 대기":!active.length?"자료 등록 필요":
    mine.every(r=>r.canReview)?"자료 검토 필요":mine.every(r=>r.status==="correction")?"자료 보완 필요":"자료 등록·검토";
  const total=mine.length||delayed.length||watching.length||history.length;
  const late=active.filter(r=>r.followUp==="overdue"||r.followUp==="late").length;
  const soon=active.filter(r=>r.followUp==="soon").length;
  const priority=!mine.length ? "" : delayed.length ? "재등록 지연 "+delayed.length+"건"
    : late ? "기한 경과 "+late+"건" : soon ? "마감 임박 "+soon+"건"
    : watching.length ? "제출 대기 "+watching.length+"건"
    : active.length ? (mine.length>active.length?"검토·보완 "+active.length+"건":"")
    : urgent.length && !alert
    ? urgent.length===1 ? gapTiming(urgent[0],today).label
      : urgent.every(r=>r.done) ? "완료 후 "+urgent.length+"건" : "먼저 등록 "+urgent.length+"건"
    : "";
  const search=query.trim().toLowerCase();
  const matches=all.filter(r=>!search||[r.caseTitle,r.dotTitle,r.hint,r.stepTitle,r.assigneeName,r.ownerName,r.occurrenceOn,
    r.fileName,r.reason,r.reviewerName,r.deadlineOn].some(v=>v?.toLowerCase().includes(search)));
  const draftKey=actions.draft?.key;
  const target=choice && mine.find(r=>r.canUpload&&rowKey(r)===choice.key);
  const reviewing=draftKey&&active.find(r=>r.canReview&&rowKey(r)===draftKey);
  const visible=matches.slice(0,limit);
  const pinned=target||reviewing;
  if(pinned&&!visible.includes(pinned))visible.unshift(pinned);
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
    if(draftKey&&!reviewing&&!failed&&!actions.busy){
      actions.cancel(false);announce("검토 대상이 변경되었습니다. 최신 제출 자료를 확인해 주세요.");
    }
  },[draftKey,reviewing,failed,actions.busy]);
  useEffect(()=>{
    if(failed)return;
    if(!rows.length)setExpanded(undefined);
    if(!selectedGroup||group&&selectedGroup.key!==group) switchList("");
  },[rows.length,failed,selectedGroup?.key,group]);
  useEffect(()=>{
    if(!failed&&historyOnly){setExpanded(undefined);switchList("");}
  },[failed,historyOnly]);
  async function submit(){
    if(!choice||!target||locked||inFlight.current)return;
    inFlight.current=true;
    save(true);report("");announce("");
    try{
      await registerMaterial(scope,target,choice.file,choice.id);
      choose(undefined);
      success(caption(target)+(target.status==="correction"?" · 자료 재등록 완료 · 재검토 대기":" · 자료 등록 완료"));
    }catch(err){
      report(err instanceof Error?err.message:"등록하지 못했습니다. 다시 시도해 주세요.");
    }finally{inFlight.current=false;save(false);}
  }
  const receipt=notice&&<p className="mg-notice" role="status"><Icon icon="check"/>{notice}</p>;
  if(failed)return <div className="mg-failed"><span>자료 목록 조회 실패</span>
    <button type="button" onClick={()=>void retryMaterials()}>다시 조회</button></div>;
  if(!all.length)return receipt||null;
  return <>{receipt}<section aria-label={active.length||delayed.length||historyOnly?"자료 검토 및 보완":"자료 등록 필요"} className="material-gaps" data-surface={surface} data-urgent={!!urgent.length||undefined}>
    <button type="button" className="mg-toggle" aria-label={title+" "+total+"건"} disabled={busy}
      aria-controls={id} aria-expanded={open} aria-describedby={priority?id+"-reason":undefined}
      ref={heading} onClick={()=>{if(open&&!editing)switchList("");setExpanded(!open);}}>
      <Icon icon={!mine.length&&delayed.length?"alert":active.length||historyOnly?"checklist":"attach"}/><b>{title}</b><span className="mg-total">{total}건</span>
      {priority&&<span className="mg-priority" id={id+"-reason"}>{priority}</span>}
      <Icon icon={open?"chevronUp":"chevronDown"}/>
    </button>
    <div hidden={!open} id={id} className="mg-body">
      {groups.length>1&&<div role="group" aria-label="자료 담당 구분" className="mg-switch">
        {groups.map(tab=><button key={tab.key} type="button" aria-pressed={tab.key===selectedGroup?.key} disabled={editing||busy}
          onClick={()=>switchList(tab.key)}>{tab.label} {tab.items.length}{(tab.key==="history"||tab.key==="delayed")&&"건"}</button>)}
      </div>}
      {(all.length>5||query)&&<input type="search" placeholder="업무·담당자·날짜 검색" aria-label="자료 검색"
        disabled={editing||locked} value={query} onChange={e=>{setQuery(e.currentTarget.value);setLimit(5);}}/>}
      {!matches.length&&<p>검색 결과가 없습니다.</p>}
      {visible.map(r=>{
        const key=rowKey(r), selected=choice?.key===key;
        const {label,priority}=gapTiming(r,today);
        const rowTitle=caption(r);
        return <article className="mg-row" key={key} aria-label={rowTitle} data-priority={r.status?undefined:priority} data-status={r.status} data-escalated={r.escalated||undefined}>
          <div className="mg-summary">
            {r.status?<ReviewMeta row={r}/>:<div className="mg-caption">
              <b>{label}</b>
              {r.occurrenceOn?<time className="mg-date" dateTime={r.occurrenceOn}>{r.occurrenceOn} 회차</time>:<span>업무당 한 번</span>}
              {r.dueOn && r.dueOn!==r.occurrenceOn && <time dateTime={r.dueOn}>마감 {r.dueOn}</time>}
            </div>}
            <strong>{r.dotTitle}</strong>
            <span>{r.caseTitle} › {r.stepTitle}</span>
            {!r.status&&<span className="mg-person">{monitor ? r.assigneeName+"님 등록 대기"
              : r.role==="delegate" ? "내가 등록 · 업무 담당 "+r.ownerName : "내가 등록"}</span>}
            {r.hint && <span className="mg-hint"><Icon icon="attach"/>{r.hint}</span>}
          </div>
          {r.status&&<ReviewBlock row={r} actions={actions} disabled={disabled||saving||!!choice}/>}
          {monitor&&r.planId&&<a className="mg-track" href={dotAssignmentHref(r.planId)}>협조 보기</a>}
          {r.canUpload&&<div className="mg-tools">
            <input type="file" hidden aria-label={rowTitle+" 파일 선택"} accept={staffWorkflowFileAccept}
              disabled={locked||editing&&!selected}
              onChange={e=>{
                const file=e.currentTarget.files?.[0];e.currentTarget.value="";
                if(!file)return;
                report("");announce("");
                if(!file.size||file.size>staffWorkflowFileMaxBytes){report("1바이트 이상, 20 MB 이하의 파일을 선택해 주세요.");return;}
                choose({key,file,id:crypto.randomUUID()});
              }}/>
            <button type="button" disabled={locked||editing&&!selected}
              onClick={e=>e.currentTarget.parentElement?.querySelector("input")?.click()}>
              {selected?"파일 변경":r.status==="correction"?"자료 재등록":"자료 등록"}</button>
          </div>}
          {selected&&<div className="mg-confirm">
            <span>{r.occurrenceOn&&<b>{r.occurrenceOn} 회차 · </b>}{choice.file.name}</span>
            <button type="button" disabled={saving} onClick={()=>{choose(undefined);report("");}}>취소</button>
            <button type="button" disabled={locked} onClick={()=>void submit()}>{saving?"등록 중…":r.status==="correction"?"재등록하기":"등록하기"}</button>
            {error&&<span role="alert">{error}</span>}
          </div>}
        </article>;
      })}
      {!choice&&error&&<span role="alert">{error}</span>}
      {matches.length>limit&&<button type="button" onClick={()=>setLimit(limit+10)}>더 보기 · {matches.length-limit}건</button>}
    </div>
  </section></>;
}
