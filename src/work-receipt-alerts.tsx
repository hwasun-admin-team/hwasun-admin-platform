import { useState } from "react";
import { materialSnapshot, type MaterialGap } from "./pending-materials";
import { materialReminderQueue } from "./material-deadline-reminders";
import { MaterialGaps } from "./material-gaps";
import { createRoot, type Root } from "react-dom/client";
import { helpPopupsMuted, type HelpPopupScope } from "./staff-help-popup-preference";
import { MyWorkShelf, underway, useMyWork, workHref, workKind, workDeadline } from "./my-work-shelf";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { WorkflowActionIcon } from "./workflow-action-button";
import { ReceiptCard } from "./work-response";
import { acknowledgeReceiptAlert, alertKey, receiptAlerts, receiptKey, receiptStatus, respondToWork,
  beginDifficulty, getWorkReceipt, subscribeWorkReceipts, useWorkReceipts, type Receipt } from "./work-receipts";
import "./work-receipt-alerts.css";

const messages = {
  decision:"처리 방법을 정할 시간입니다", unseen:"아직 확인하지 않았습니다",
  nudge:"수신 확인을 부탁드립니다", overdue:"마감 전 처리할 일",
  offer:"인계 응답이 필요합니다", changed:"응답이 변경됐습니다",
  question:"담당자가 질문을 보냈습니다", reply:"요청자가 답변을 보냈습니다", difficulty:"작성 중이던 요청을 다시 확인해 주세요",
};
function caption(r:Receipt) {
  if(r.alert==="overdue")return workDeadline(r).label||"처리 일정 확인";
  if(r.alert==="decision"&&r.decision)return "다시 결정할 시간입니다";
  if(r.alert==="question"&&r.kind!=="dot"&&(r.decision==="extend"||r.decision==="transfer"))return r.recipientName+" · "+receiptStatus(r);
  if(r.kind==="offer")return r.canRespond?"인계에 답할 차례입니다":"인계 응답 대기";
  if(!r.canRespond && r.alert==="changed")return r.recipientName+" · "+receiptStatus(r);
  return r.alert?messages[r.alert]:"업무 전달 현황";
}
const stamp=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const seoulDay=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"});
const seoulTime=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function AlertTime({value,compact=false}:{value:Receipt["alertAt"];compact?:boolean}){
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const at=new Date(value);
  if (!compact) return <time dateTime={value}>{stamp.format(at)}</time>;
  const date=seoulDay.format(at), time=seoulTime.format(at);
  const label=`알림 시각 ${date} ${time} (한국 시간)`;
  return <time dateTime={value} title={label}>
    <span className="wa-clock-label">{label}</span>
    {date!==seoulDay.format(Date.now())&&<span aria-hidden="true" className="wa-clock-date">{date.slice(5).replace("-",".")}</span>}
    <span aria-hidden="true" className="wa-clock-value">{time}</span>
  </time>;
}
function Target({row:r}:{row:Receipt}){
  if(r.kind==="offer"&&r.canRespond)return <button type="button" onClick={()=>{
    window.dispatchEvent(new CustomEvent("workflow-dot-offer-open",{detail:r.id}));
  }}>인계 제안 열기</button>;
  return <a href={workHref(r)} onClick={()=>acknowledgeReceiptAlert(r)}>
    {r.kind!=="dot"?"업무 상세":r.alert==="difficulty"?"이어서 결정":r.alert==="question"?"질문에 답하기":r.alert==="reply"?"답변 보기":"업무 상세"}</a>;
}

function nextStep(r:Receipt) {
  if(r.done||!r.canRespond)return "";
  if(r.kind==="stage")return "업무 상세에서 답변이나 자료를 제출하세요.";
  if(r.kind==="shared")return "업무 상세에서 내 담당 단계를 처리하세요.";
  if(r.kind==="dot")return "업무 상세 하단의 ‘해당 업무 완료’로 마무리하세요.";
  return "";
}
function Alerts({rows}:{rows:Receipt[]}){
  const [more,setMore]=useState(false);
  const [pinned,pin]=useState<{key:string;index:number}[]>([]);
  const [transferError,setTransferError]=useState("");
  const active=useWorkReceipts();
  const inbox=useMyWork();
  // Keep all cards acted on in this visit. They leave the unread count once
  // acknowledged, while the personal list follows the actual completion state.
  const items=rows.slice(0,more?rows.length:3).filter(r=>!pinned.some(p=>p.key===receiptKey(r)));
  for(const {key,index} of pinned.slice().sort((a,b)=>a.index-b.index)){
    const r=active.find(x=>receiptKey(x)===key&&x.canRespond&&!x.done);
    if(r)items.splice(index,0,r);
  }
  const retainedCount=items.filter(item=>!rows.some(x=>receiptKey(x)===receiptKey(item))).length;
  async function adjust(r:Receipt,action:"schedule"|"transfer"){
    setTransferError("");
    try{
      if(!r.difficultyAt||Date.parse(r.difficultyAt)<=Date.now())await beginDifficulty(r);
      const current=getWorkReceipt("dot",r.id,r.date,r.recipientId);
      if(current?.canRespond&&receiptKey(current)===receiptKey(r)){
        window.location.assign(dotAssignmentHref(r.id)+"&dotAction="+action);
      }else setTransferError(receiptKey(r));
    }catch{setTransferError(receiptKey(r));}
  }
  return <div className="wa-workspace">
    <MaterialGaps surface="alerts"/>
    {items.length>0&&<section aria-label="업무 확인 알림" className="work-alerts wa-board">
      <h2>업무 확인 알림 <span>새 알림 {rows.length}건</span>
        {retainedCount>0&&<span className="wa-kept">이어서 처리 {retainedCount}건</span>}</h2>
      {items.map((r,index)=>{
        const key=receiptKey(r);
        const item=inbox.rows.get(key);
        const incoming=r.canRespond;
        const activeWork=underway(r);
        const deadline=workDeadline(r);
        const request=(item?.requestBody===undefined?item?.requestPreview:item.requestBody)?.trim();
        const urgent=deadline.overdue||r.alert==="overdue";
        const action=activeWork||urgent||r.alert==="decision";
        const retained=!rows.some(x=>receiptKey(x)===key);
        const path=[r.parentTitle!==r.title?r.parentTitle:null,r.stageName].filter(Boolean).join(" › ");
        return <article key={key} className="wa-task" data-working={activeWork||undefined} data-choice={incoming&&r.kind!=="offer"||undefined}>
          <div className="wa-summary">
            <div className="wa-caption">
              <span className="wa-tag"><WorkflowActionIcon icon={r.kind==="shared"?"share":r.kind==="stage"?"memo":"checklist"}/>{workKind[r.kind]}</span>
              <strong data-due={urgent||undefined}>{retained?"이어서 처리":caption(r)}</strong>
              {!retained&&<AlertTime value={r.alertAt}/>}
            </div>
            <h3>{r.title}</h3>
            {path&&<p className="wa-path">{path}</p>}
            <div className="wa-facts">
              <span>{incoming?"요청":"담당"} <b>{incoming?r.requesterName:r.recipientName}</b></span>
              {r.date&&<span>{r.date} 회차</span>}
              {r.kind!=="offer"&&<span data-due={urgent||undefined}>{deadline.due?"마감 "+deadline.due+" "+deadline.time:"마감 미정"}</span>}
              {item?.section&&<span>{item.section}</span>}
            </div>
            {incoming&&r.kind!=="offer"&&(request?<details className="wa-request">
              <summary><b>{r.kind==="shared"?"업무 내용":"요청 내용"}</b> <span>{request}</span></summary>
              <p>{request}</p>
            </details>:<p className="wa-path">{inbox.busy?"요청 내용 불러오는 중…":inbox.failed?"요청 내용을 불러오지 못했습니다. 업무 상세에서 확인하세요.":"별도 요청 내용 없음"}</p>)}
            {incoming&&r.kind!=="offer"&&action&&<p className="wa-next">{nextStep(r)}</p>}
            <div className="wa-actions"><Target row={r}/>
              <button type="button" onClick={()=>{pin(prev=>prev.filter(x=>x.key!==key));acknowledgeReceiptAlert(r);}}
                title="이 기기에서 이 알림만 닫습니다. 업무 상태는 바뀌지 않습니다.">알림만 닫기</button>
            </div>
          </div>
          {r.kind!=="offer"&&<div className="wa-response">
            <ReceiptCard row={r} compact notificationChoice={incoming}
              onResponding={()=>pin(prev=>prev.some(x=>x.key===key)?prev:[...prev,{key,index}])}
              onExtend={r.kind==="dot"&&item?.canExtend?()=>void adjust(r,"schedule"):undefined}
              onHandoff={r.kind==="dot"&&item?.canHandoff?()=>void adjust(r,"transfer"):undefined}/>
            {transferError===key&&<p role="alert">요청창을 열지 못했습니다. 업무 상세에서 다시 확인하세요.</p>}
          </div>}
        </article>;
      })}
      {rows.length>3&&<button type="button" onClick={()=>setMore(!more)}>{more?"간단히 보기":"알림 모두 보기"}</button>}
    </section>}
    <MyWorkShelf inbox={inbox} surface="notifications"/>
  </div>;
}
function PopupPicker({row:r,picker}:{row:Receipt;picker:number}){
  const item=useMyWork().rows.get(receiptKey(r));
  const open=(action:"schedule"|"transfer")=>window.location.assign(dotAssignmentHref(r.id)+"&dotAction="+action);
  return <ReceiptCard row={r} openChoiceKey={picker} compact
    onExtend={r.kind==="dot"&&item?.canExtend?()=>open("schedule"):undefined}
    onHandoff={r.kind==="dot"&&item?.canHandoff?()=>open("transfer"):undefined}/>;
}
function Prompt({row:r,close}:{row:Receipt;close:()=>void}){
  const [picker,setPicker]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  return <aside className="work-alerts work-alert-toast" aria-label="업무 응답 알림">
    <div role="status"><div className="wa-caption"><strong>{caption(r)}</strong><AlertTime value={r.alertAt} compact/></div>
      <h3>{r.title}{r.date?" · "+r.date+" 회차":""}</h3></div>
    {r.kind!=="offer"&&r.canRespond&&r.alert==="decision"?<>
      <div className="wa-actions">
        <button disabled={busy} type="button" onClick={()=>setPicker(picker+1)}>지금 선택</button>
        {r.canDefer && <button disabled={busy} type="button" onClick={()=>{
          setBusy(true);setError(false);
          const later=r.decision==="planning"||r.decision==="priority"
            ? respondToWork(r,r.decision,new Date(Date.now()+86400000).toISOString())
            : respondToWork(r,"tomorrow");
          void later.then(close,()=>{setError(true);setBusy(false);});
        }}>하루 뒤에 알림</button>}
        <button disabled={busy} type="button" onClick={close}>닫기</button>
      </div>
      {picker>0&&<PopupPicker row={r} picker={picker}/>}
      {error&&<p role="alert">예약하지 못했습니다. 알림에서 다시 확인해 주세요.</p>}
    </>:<div className="wa-actions"><Target row={r}/><button type="button" onClick={close}>닫기</button></div>}
  </aside>;
}

function MaterialPrompt({rows,close,open}:{rows:MaterialGap[];close:()=>void;open:(event:MouseEvent)=>void}) {
  const first=rows[0];
  const title=first.escalated ? "재등록 지연 안내" :
    (first.status==="review" ? "자료 검토" : "자료 재등록")+
    (first.followUp==="late" ? " 기한 지남" : first.followUp==="soon" ? " 마감 임박" : " 오늘 마감");
  return <aside className="work-alerts work-alert-toast" aria-label="자료 기한 알림">
    <div role="status">
      <div className="wa-caption"><strong>{title}</strong>{rows.length>1 && <span>외 {rows.length-1}건</span>}<AlertTime value={first.remindAt??null} compact/></div>
      <h3>{first.dotTitle}{first.occurrenceOn?" · "+first.occurrenceOn+" 회차":""}</h3>
      <span>{first.escalated?first.assigneeName+"님 재등록 대기 · ":"기한 "}{first.deadlineOn} 17:00</span>
    </div>
    <div className="wa-actions">
      <button type="button" onClick={e=>{close();open(e.nativeEvent);}}>확인하기</button>
      <button type="button" onClick={close}>닫기</button>
    </div>
  </aside>;
}

// Keep these roots outside the legacy list, which replaces its own children on refresh.
export function receiptNoticeSurface(scope:HelpPopupScope,valid:()=>boolean,onChange:()=>void,openMaterials:(event:MouseEvent)=>void){
  let list:Root|undefined, listNode:HTMLElement|undefined, toast:Root|undefined, toastNode:HTMLElement|undefined;
  let showing="", disposed=false, scheduled=false;
  let prompted:Receipt|undefined;
  const queue=materialReminderQueue(scope);
  const storage="hwasun.work.prompt:"+scope.projectId+":"+scope.userId;
  let shown:string[]=[];
  try{const data=JSON.parse(localStorage.getItem(storage)||"[]");if(Array.isArray(data))shown=data.slice(-100);}catch{/* in memory */}
  function close(){
    showing="";
    prompted=undefined;
    queue.close();
    toast?.render(null);
  }
  function display(host:HTMLElement|null){
    if(disposed||!valid())return;
    const alerts=receiptAlerts();
    if(listNode && (!host||host.previousElementSibling!==listNode)){
      list?.unmount();list=undefined;listNode.remove();listNode=undefined;
    }
    if(host && host.parentElement && !listNode){
      listNode=document.createElement("div");host.before(listNode);
      list=createRoot(listNode);
    }
    list?.render(<Alerts rows={alerts}/>);
    if(helpPopupsMuted(scope)){if(showing||queue.visible())close();return;}
    const live=alerts.find(r=>alertKey(r)===showing);
    // Opening the difficulty choices replaces the pending decision alert.
    // Keep its editor mounted only while this same assignment is still active.
    if(!live && prompted && prompted.alert==="decision"){
      const r=getWorkReceipt(prompted.kind,prompted.id,prompted.date,prompted.recipientId);
      if(r?.canRespond && r.difficultyAt && receiptKey(r)===receiptKey(prompted) && r.revision===prompted.revision){
        toast?.render(<Prompt key={showing} row={{...r,alert:"decision",alertAt:prompted.alertAt}} close={close}/>);
        return;
      }
    }
    if(showing&&!live)close();
    if(!live&&(document.hidden||document.querySelector("dialog[open]")||host)){
      if(queue.visible()) close();
      return;
    }
    const row=live??alerts.find(r=>(r.canRespond || r.alert==="question" || r.alert==="reply") && !shown.includes(alertKey(r)));
    // Work decisions and material deadlines share one toast slot. Do not
    // displace a decision editor or cover an already visible reminder.
    const batch=(!row || queue.visible()) ? queue.next(materialSnapshot()) : [];
    if(!row&&!batch.length){
      if(queue.visible())close();
      return;
    }
    if(!toast){
      toastNode=document.createElement("div");document.body.append(toastNode);toast=createRoot(toastNode);
    }
    if(batch.length){
      toast.render(<MaterialPrompt rows={batch} open={openMaterials} close={close}/>);
      return;
    }
    if(!row)return;
    queue.close();
    showing=alertKey(row);
    prompted=row;
    if(!live){
      shown=[...shown.slice(-99),showing];
      try{localStorage.setItem(storage,JSON.stringify(shown));}catch{/* in memory */}
    }
    toast.render(<Prompt key={showing} row={row} close={close}/>);
  }
  const off=subscribeWorkReceipts(()=>{
    if(scheduled)return;
    scheduled=true;queueMicrotask(()=>{scheduled=false;if(!disposed&&valid())onChange();});
  });
  return {
    display,dispose(){disposed=true;off();list?.unmount();toast?.unmount();listNode?.remove();toastNode?.remove();},
  };
}
