import { WorkReceiptPanel } from "./work-receipt-panel";
import { useState, useRef } from "react";
import { beginDifficulty, currentWorkAssignee, type RequestTopic } from "./work-receipts";
import { DotConversation } from "./dot-conversation";
import { useWorkReceipts, receiptStatus, matchesReceipt, receiptKey, nudgeWork, respondToWork, type Receipt } from "./work-receipts";

type Target = { kind: Receipt["kind"]; id:string; date?:string|null; recipient?:string|null };
function relevant(r:Receipt,target:Target) {
  if(target.kind==="offer")return matchesReceipt(r,target.kind,target.id,undefined,target.recipient);
  if(target.kind==="shared" && r.date===null)return matchesReceipt(r,target.kind,target.id,null,target.recipient);
  return matchesReceipt(r,target.kind,target.id,target.date??null,target.recipient);
}
export function WorkReceiptMark(target:Target) {
  const matches=useWorkReceipts().filter(r=>relevant(r,target));
  if(!matches.length)return null;
  const first=matches[0];
  return <span className="work-receipt-mark" data-state={first.done?"done":first.decision|| (first.seenAt?"seen":"waiting")}>
    {matches.length>1? "확인 "+matches.filter(m=>m.seenAt).length+"/"+matches.length+"명":receiptStatus(first)}
  </span>;
}
type Extras = {
  busy?:boolean; compact?:boolean; period?:string; scope?:string;
  inlineChoice?:boolean; notificationChoice?:boolean; onQuestion?:()=>void;
  onResponding?:()=>void;
  onExtend?:()=>void; onHandoff?:()=>void; openChoiceKey?:string|number;
};
function period(r:Pick<Receipt,"startDate"|"dueDate">) {
  if(r.startDate && r.dueDate && r.startDate!==r.dueDate)return r.startDate+" ~ "+r.dueDate;
  return r.dueDate? r.dueDate+" 마감":r.startDate?r.startDate+" 시작":"일정 미정";
}
export function ReceiptCard({row:r,...props}:Extras & {row:Receipt}){
  // Keep the exact date in scope after its last unread alert is answered.
  useWorkReceipts(props.notificationChoice?r.date:undefined);
  const identity=receiptKey(r);
  const [topic,setTopic]=useState<RequestTopic>();
  const host=useRef<HTMLSpanElement>(null);
  const proposal=(r.kind==="shared"||r.kind==="stage")&&r.canRespond&&r.canMessage;
  const conversation=(r.kind==="shared"||r.kind==="stage") && r.canViewThread && !!r.lastMessageAt;
  const mine=r.recipientId===currentWorkAssignee();
  const [failed,setFailed]=useState(false);
  const difficulty=()=>{
    props.onResponding?.();
    setFailed(false);
    void beginDifficulty(r).catch(()=>setFailed(true));
  };
  const scope=props.scope ?? (r.kind==="shared"?"내 담당 범위에 답합니다. 전체 업무는 대표 담당자가 마무리합니다."
    :r.kind==="stage"?"요청 자료 제출 · 요청자가 제출 결과를 확인합니다."
    :"배정받은 점 업무 · 완료 처리는 별도로 진행합니다.");
  return <><span hidden ref={host}/><WorkReceiptPanel key={identity} identity={identity} compact={props.compact}
    inlineChoice={props.inlineChoice} notificationChoice={props.notificationChoice} difficultyAt={r.difficultyAt}
    onDifficulty={r.kind!=="offer" && r.canRespond?difficulty:undefined}
    onQuestion={r.canMessage && r.canRespond ? props.onQuestion??(()=>setTopic("question")) : undefined}
    questionBlocked={r.kind==="dot"&&!r.canMessage ? "요청자와 대화할 수 있는 배정 기록이 필요합니다." : undefined}
    kind={r.kind} dueDate={r.dueDate} dueAt={r.dueAt} canDefer={r.canDefer} revision={r.revision} decidedAt={r.decidedAt}
    title={r.title} parentTitle={r.parentTitle??undefined} stage={r.stageName??undefined}
    scope={scope} requester={r.requesterName} assignee={r.recipientName}
    doneLabel={r.done ? receiptStatus(r) : undefined}
    parentPeriod={r.parentTitle || r.date ? period({startDate:r.parentStartDate??null,dueDate:r.parentDueDate??null}) : undefined}
    period={r.date?r.date+" 회차":props.period??period(r)}
    openChoiceKey={props.openChoiceKey}
    decision={r.decision} seenAt={r.seenAt} remindAt={r.remindAt} done={r.done}
    disabled={props.busy} readOnly={!r.canRespond}
    onRespond={r.canRespond?(action,revisitAt)=>{props.onResponding?.();return respondToWork(r,action,revisitAt);}:undefined}
    onNudge={r.canNudge?()=>nudgeWork(r):undefined}
    onExtend={proposal?()=>setTopic("extend"):r.kind==="dot"&&r.canRespond?props.onExtend:undefined}
    onHandoff={proposal?()=>setTopic("transfer"):r.kind==="dot"&&r.canRespond?props.onHandoff:undefined}/>
    {failed&&<p role="alert">재알림을 예약하지 못했습니다. <button type="button" onClick={difficulty}>다시 예약</button></p>}
    {conversation&&<button type="button" className="dq-thread-open" disabled={props.busy} onClick={()=>setTopic("question")}>
      {r.canMessage&&!mine&&!r.done?"대화 보기 · 답변하기":"대화 보기"}</button>}
    {topic&&r.canViewThread&&<DotConversation key={identity+topic} receipt={r} actorId={currentWorkAssignee()??""}
      topic={topic} owner={host.current?.ownerDocument} popupOnly asking onClose={()=>setTopic(undefined)}/>}
  </>;
}
export function WorkResponses(props: Target & Extras) {
  const rows=useWorkReceipts(props.date).filter(r=>relevant(r,props));
  if(!rows.length)return null;
  const cards=rows.map(r=><ReceiptCard key={receiptKey(r)} {...props} row={r}/>);
  return rows.length===1 ? cards[0] : <details className="work-receipt-group">
    <summary>담당자별 전달 현황 · {rows.filter(r=>r.seenAt).length}/{rows.length}명 확인</summary>{cards}
  </details>;
}
