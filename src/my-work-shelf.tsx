import {useEffect,useId,useMemo,useState,useRef,useSyncExternalStore,type ReactNode} from "react";
import {ReceiptCard} from "./work-response";
import {watchCalendarClock} from "./shared-duty-clock";
import {seoulToday} from "./directory-presentation";
import {stageHelpHref} from "./staff-workflow-help-address";
import {dotAssignmentHref} from "./workflow-dot-assignment-events";
import {todayDutyHref} from "./today-overdue";
import {WorkflowActionIcon} from "./workflow-action-button";
import {currentWorkAssignee, inboxIdentity, readWorkInbox, receiptKey, receiptStatus, subscribeWorkReceipts, useWorkReceipts,
  refreshWorkReceipts,type InboxReceipt,type Receipt,type WorkInboxPage} from "./work-receipts";
import "./my-work-shelf.css";

export const workKind={dot:"점 업무 협조",shared:"공유 업무",stage:"자료 요청",offer:"인계 제안"};
export const underway=(r:Receipt)=>r.canRespond && !r.done && (r.decision==="working"||r.decision==="start");
export const workHref=(r:Receipt)=>r.kind==="stage"?stageHelpHref(r.id):r.kind==="dot"?dotAssignmentHref(r.id)
  :r.kind==="shared"?todayDutyHref(r.id,undefined,r.date??undefined):"?view=common-staff-duties&stageInbox=1";
const kstDate=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul"});
const clock=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function workDeadline(r:Receipt) {
  const at=r.dueAt?Date.parse(r.dueAt):NaN;
  const due=Number.isFinite(at)?kstDate.format(at):r.dueDate;
  const days=due?(Date.parse(due)-Date.parse(seoulToday()))/86400000:NaN;
  const time=Number.isFinite(at)?clock.format(at):"";
  const overdue=days<0||at<=Date.now();
  const label=days<0?"마감 "+(-days)+"일 지남":overdue?"마감 시간 지남":
    at-Date.now()<=1800000?"마감 30분 이내":days===0?"오늘 마감":days===1?"내일 마감":days>1?"마감 "+days+"일 전":"";
  return {due,overdue,label,time:time==="23:59"?"":time};
}
const day=(stamp?:string|null)=>stamp?Date.parse(stamp)||0:0;
const eligible=(r:Receipt)=>r.kind!=="offer"&&(r.done||r.canRespond);
const needsReview=(r:Receipt)=>r.canRespond&&!r.done&&(r.decision==="planning"||r.decision==="priority");
const prompt=(r:Receipt)=>r.canRespond&&!r.done&&r.kind!=="offer"&&(r.alert==="decision"||r.alert==="overdue"||r.alert==="difficulty");
const byDue=(a:Receipt,b:Receipt)=>Number(prompt(b))-Number(prompt(a))
  ||(a.dueDate||a.date||"9999").localeCompare(b.dueDate||b.date||"9999")
  ||Number(underway(b))-Number(underway(a))||day(b.turnAt)-day(a.turnAt)||receiptKey(a).localeCompare(receiptKey(b));
type History={scope:string;pages:WorkInboxPage[]};
export function useMyWork(){
  const scope=useSyncExternalStore(subscribeWorkReceipts,inboxIdentity);
  const current=useWorkReceipts();
  const [history,setHistory]=useState<History>();
  const [busy,setBusy]=useState(true);
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  const [older,setOlder]=useState<string[]>([]);
  useEffect(()=>{setOlder([]);setHistory(undefined);},[scope]);
  useEffect(()=>{
    let active=true;
    if(!scope)return;
    setBusy(true);
    // The inbox is only requested while visible. Reload older pages the user
    // opened too, so permission changes and completed dates never linger.
    async function load(){
      try{
        const pages=[await readWorkInbox()];
        for(const date of older){
          if(!active)return;
          pages.push(await readWorkInbox(date));
        }
        if(active&&scope===inboxIdentity()){
          setHistory({scope:scope!,pages});setFailed(false);
        }
      }catch{if(active){setHistory(undefined);setFailed(true);}}
      finally{if(active)setBusy(false);}
    }
    void load();
    return ()=>{active=false;};
  },[scope,current,retry,older]);
  useEffect(()=>{
    function resume(){if(!document.hidden)setRetry(n=>n+1);}
    window.addEventListener("focus",resume);
    return ()=>window.removeEventListener("focus",resume);
  },[]);
  const cached=scope===history?.scope?history?.pages:undefined;
  const last=cached?.[cached.length-1];
  const rows=useMemo(()=>{
    const merged=new Map<string,InboxReceipt>();
    for(const page of cached??[])for(const r of page.rows)if(!merged.has(receiptKey(r)))merged.set(receiptKey(r),r);
    for(const r of current){
      if(r.recipientId!==currentWorkAssignee())continue;
      const k=receiptKey(r);
      const original=merged.get(k);
      if(!original||r.revision>original.revision||r.revision===original.revision&&r.done===original.done){
        merged.set(k,{...original,...r});
      }
    }
    return merged;
  },[current,cached]);
  const next=last?.nextDate;
  return {rows,failed,busy,from:last?.fromDate,to:cached?.[0].toDate,refresh:()=>setRetry(n=>n+1),
    more:next&&!older.includes(next)?()=>setOlder(prev=>prev.includes(next)?prev:[...prev,next]):undefined};
}

type Surface="calendar"|"today"|"notifications";
const doneTime=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function QuickEditor({row,busy}:{row:InboxReceipt;busy?:boolean}){
  const live=useWorkReceipts(row.date).find(x=>receiptKey(x)===receiptKey(row));
  if(!live?.canRespond||live.done)return <p role="status">현재 응답 가능 여부를 확인 중입니다. 계속 표시되면 업무 상세에서 확인하세요.</p>;
  const adjust=(action:"schedule"|"transfer")=>window.open(dotAssignmentHref(row.id)+"&dotAction="+action,"_blank","noopener");
  return <ReceiptCard row={live} compact notificationChoice openChoiceKey={receiptKey(row)} busy={busy}
    onExtend={row.canExtend?()=>adjust("schedule"):undefined}
    onHandoff={row.canHandoff?()=>adjust("transfer"):undefined}/>;
}
function TimelineEditor({row,busy}:{row:Receipt;busy?:boolean}){
  const inbox=useMyWork();
  return <QuickEditor row={inbox.rows.get(receiptKey(row))??row} busy={busy}/>;
}
type ActionSlots={person:string;link:{href:string;title:string;label:string};finish?:ReactNode;note?:string};
function QuickResponse({r,busy,actions}:{r?:InboxReceipt;busy?:boolean;actions?:ActionSlots}){
  const [open,setOpen]=useState(false);
  const id=useId();
  const editor=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const node=editor.current;
    const view=node?.ownerDocument.defaultView;
    if(!open||!view||!node)return;
    const frame=view.requestAnimationFrame(()=>node.scrollIntoView({block:"nearest"}));
    return ()=>view.cancelAnimationFrame(frame);
  },[open]);
  const available=r?.canRespond&&!r.done&&r.kind!=="offer";
  const label=open?"응답 접기":r?.decision?"응답 변경":"응답하기";
  const toggle=available&&<button type="button" className="mw-toggle" disabled={busy} aria-expanded={open}
    aria-controls={open?id:undefined} aria-label={r.title+" "+label}
    aria-description={open?undefined:"진행 의사나 어려움을 선택합니다. 업무 완료는 별도로 처리합니다."}
    onClick={()=>setOpen(!open)}>
    {label}
    <WorkflowActionIcon icon="chevronDown"/>
  </button>;
  return <>
    {actions?<div className="today-controls">
      <div className="today-context">
        <small>{actions.person}</small>
        {available&&r.seenAt&&!open&&<span>{receiptStatus(r)}</span>}
      </div>
      <div className="today-actions">
        <a href={actions.link.href} target="_blank" rel="noopener noreferrer"
          aria-label={actions.link.title+" "+actions.link.label+" (새 창)"} title={actions.link.label+" (새 창)"}>
          {actions.link.label}<WorkflowActionIcon icon="newWindow"/>
        </a>
        {toggle}
        {actions.finish}
      </div>
    </div>:toggle}
    {available&&open&&<div className="mw-editor" id={id} ref={editor}>
      {r.requestPreview&&!actions?.note?.trim().startsWith(r.requestPreview.trim())&&<p>{r.requestPreview}</p>}
      {actions&&r.kind==="dot"?<TimelineEditor row={r} busy={busy}/>:<QuickEditor row={r} busy={busy}/>}
    </div>}
  </>;
}
type ActionTarget={kind:"dot"|"stage"|"shared";id:string;date:string|null};
export function TodayActions({target,busy,...actions}:ActionSlots&{target?:ActionTarget;busy?:boolean}){
  const rows=useWorkReceipts();
  const row=target&&rows.find(r=>r.kind===target.kind&&r.id===target.id&&r.recipientId===currentWorkAssignee()&&
    (r.date===target.date||(target.kind==="shared"&&r.date===null)));
  return <QuickResponse key={row?receiptKey(row):"none"} r={row} busy={busy} actions={actions}/>;
}
function Row({r,surface}:{r:InboxReceipt;surface:Surface}){
  const external=surface!=="notifications";
  const {due,label,time}=workDeadline(r);
  const revisit=!r.done&&(r.decision==="planning"||r.decision==="priority")&&!r.difficultyAt&&r.remindAt;
  return <li data-item={receiptKey(r)} data-working={underway(r)||undefined}>
    <a href={workHref(r)} target={external?"_blank":undefined} rel={external?"noopener":undefined}
      title={external?"새 창에서 상세 보기":"업무 상세 보기"}>
      <div>
        <div className="mw-context"><span>{workKind[r.kind]}</span><span>{r.requesterName}</span>
          {r.date&&<span>{r.date} 회차</span>}</div>
        <strong>{r.title}</strong>
        {r.parentTitle&&r.parentTitle!==r.title&&<small>{r.parentTitle}{r.stageName&&" › "+r.stageName}</small>}
      </div>
      <div className="mw-state">
        <b>{r.seenAt&&!r.done&&!r.decision?"수신 확인 · 미완료":receiptStatus(r)}</b>
        {revisit&&<time className="mw-revisit" dateTime={revisit}>{day(revisit)<=Date.now()?"다시 결정할 시간":"다시 알림 "+doneTime.format(new Date(revisit))}</time>}
        {r.done?r.completedAt&&<time dateTime={r.completedAt}>{doneTime.format(new Date(r.completedAt))}</time>
          :<span data-due={label&&!label.endsWith("일 전")?label:undefined}>{!due?"마감 미정":label&&!label.endsWith("일 전")?label:due+" 마감"} {time}</span>}
      </div>
      <WorkflowActionIcon icon={external?"newWindow":"chevronDown"}/>
    </a>
    {surface==="today"&&<QuickResponse r={r}/>}
  </li>;
}
export function MyWorkShelf({inbox,surface}:{inbox:ReturnType<typeof useMyWork>;surface:Surface}){
  const [done,setDone]=useState(false);
  const [kind,setKind]=useState("");
  const [search,setSearch]=useState("");
  const [limit,setLimit]=useState(5);
  const heading=useId();
  const matches=useMemo(()=>{
    const q=search.trim().toLocaleLowerCase().replace(/\s+/g,"");
    return [...inbox.rows.values()].filter(r=>eligible(r)&&(!kind||r.kind===kind)&&(!q||
      [r.title,r.requesterName,r.stageName,r.parentTitle,r.requestBody,r.requestPreview,r.date,receiptStatus(r)].join(" ").toLocaleLowerCase().replace(/\s+/g,"").includes(q)));
  },[inbox.rows,kind,search]);
  const todo=matches.filter(r=>!r.done).sort(byDue);
  const finished=matches.filter(r=>r.done).sort((a,b)=>day(b.completedAt)-day(a.completedAt)||day(b.date)-day(a.date)||day(b.turnAt)-day(a.turnAt));
  const list=done?finished:todo;
  const filtering=!!kind||!!search;
  const initial=inbox.busy&&!inbox.from;
  const reset=()=>{setKind("");setSearch("");setLimit(5);};
  return <section className="my-work-shelf" data-surface={surface} aria-labelledby={heading}>
    <div className="mw-toolbar">
      <h2 id={heading}><WorkflowActionIcon icon="checklist"/>내가 맡은 일</h2>
      <div className="mw-tabs" role="group" aria-label="처리 상태">
        <button type="button" aria-pressed={!done} onClick={()=>{setDone(false);setLimit(5);}}>할 일 <b>{initial?"…":todo.length}</b></button>
        <button type="button" aria-pressed={done} onClick={()=>{setDone(true);setLimit(5);}}>처리한 일 <b>{initial?"…":finished.length}</b></button>
      </div>
      <button className="mw-refresh" type="button" disabled={inbox.busy} aria-label="내가 맡은 일 새로고침" onClick={inbox.refresh}>
        <WorkflowActionIcon icon="refresh"/></button>
    </div>
    <div className="mw-filter">
      <select aria-label="받은 업무 종류" value={kind} onChange={e=>{setKind(e.target.value);setLimit(5);}}>
        <option value="">전체 종류</option>
        <option value="dot">점 업무 협조</option><option value="shared">공유 업무</option><option value="stage">자료 요청</option>
      </select>
      <input type="search" aria-label="내가 맡은 일 검색" placeholder="업무명·요청자·응답 검색" maxLength={120}
        value={search} onChange={e=>{setSearch(e.target.value);setLimit(5);}}/>
      {filtering&&<button type="button" onClick={reset}>초기화</button>}
    </div>
    {inbox.failed?<p role="alert">목록 일부를 불러오지 못했습니다. <button type="button" onClick={inbox.refresh}>다시 조회</button></p>:
      initial&&<p role="status">받은 업무를 불러오고 있습니다.</p>}
    {list.length?<ol className="mw-items">{list.slice(0,limit).map(r=><Row r={r} key={receiptKey(r)} surface={surface}/>)}</ol>
      :!initial&&!inbox.failed&&<p className="mw-empty" role="status">{filtering?"검색 조건에 맞는 업무가 없습니다.":done?"처리한 일이 없습니다.":"지금 처리할 일이 없습니다."}</p>}
    {list.length>limit&&<button className="mw-more" type="button" onClick={()=>setLimit(n=>n+10)}>더 보기 · {list.length-limit}건 남음</button>}
    {inbox.more&&<div className="mw-period">
      <button type="button" disabled={inbox.busy} onClick={inbox.more}>이전 30일 추가</button>
    </div>}
  </section>;
}
export function OpenShelf({surface}:{surface:Surface}){
  const inbox=useMyWork();
  return <MyWorkShelf inbox={inbox} surface={surface}/>;
}
export function ReceivedWork({surface}:{surface:"calendar"|"today"}){
  const [open,setOpen]=useState(false);
  const scope=useSyncExternalStore(subscribeWorkReceipts,inboxIdentity);
  const rows=useWorkReceipts();
  const waiting=rows.filter(needsReview).length;
  const reminders=rows.filter(prompt);
  if(!scope)return null;
  return <details className="mw-fold" data-surface={surface} open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><WorkflowActionIcon icon="checklist"/><strong>내가 맡은 일</strong>
      {reminders.length?<b className="mw-urgent" role="status">{reminders.every(r=>r.alert==="overdue")?"마감 알림":"지금 확인"} {reminders.length}건</b>
        :waiting?<b>다시 결정 {waiting}건</b>:<span>협조 · 공유 · 자료 요청</span>}<WorkflowActionIcon icon="chevronDown"/></summary>
    {open&&<OpenShelf key={scope} surface={surface}/>}
  </details>;
}

// Keep the quick route visible only while a decision or reminder is outstanding.
export function TodayReview({open,disabled}:{open:(button:HTMLButtonElement)=>void;disabled:boolean}){
  const scope=useSyncExternalStore(subscribeWorkReceipts,inboxIdentity);
  const rows=useWorkReceipts();
  const alerts=rows.filter(prompt);
  const waiting=rows.filter(needsReview);
  const count=alerts.length||waiting.length;
  const label=!alerts.length?"다시 결정":alerts.every(r=>r.alert==="overdue")?"마감 알림":"지금 확인";
  const fold=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!scope)return;
    // The opener's notification timer sleeps when minimized. Poll through
    // the visible pinned window's clock without duplicating foreground reads.
    let last=0;
    return watchCalendarClock(now=>{
      const host=fold.current?.ownerDocument;
      if(host&&host!==document&&!host.hidden&&document.hidden&&now.getTime()-last>=10000){
        last=now.getTime();
        refreshWorkReceipts();
      }
      return now.getTime()+60000;
    });
  },[scope]);
  return <div ref={fold} className="mw-review" hidden={!count}>
    {count>0&&<button type="button" disabled={disabled} onClick={e=>open(e.currentTarget)}
      data-urgent={alerts.length>0||undefined}>
      <WorkflowActionIcon icon="bellOn"/><b aria-live="polite">{label} {count}건</b>
      <span>내가 맡은 일</span><WorkflowActionIcon icon="chevronDown"/>
    </button>}
  </div>;
}
