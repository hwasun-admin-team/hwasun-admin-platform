import { useState, useEffect, useLayoutEffect, useRef, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { seoulToday } from "./directory-presentation";
import { type RequestTopic, beginDifficulty, dotThread, dotTurnKey, sendDotMessage, type DotMessage, type Receipt } from "./work-receipts";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./dot-conversation.css";

const topics={question:"질문",extend:"일정 변경",transfer:"업무 인계"};
type Draft = {proposal?:string; body:string; messageId:string};
function readDraft(key:string):Draft {
  try {
    const saved=JSON.parse(sessionStorage.getItem(key)??"null");
    if(typeof saved?.body==="string" && typeof saved.messageId==="string")return saved;
  } catch { /* Keep drafts in memory when browser storage is disabled. */ }
  return {body:"",messageId:""};
}
const stamp=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});

function QuestionWindow({receipt,close,saving,children,title,owner}:{title:string;owner?:Document;receipt:Receipt;close:()=>void;saving:boolean;children:ReactNode}){
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useId();
  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>("input,textarea")?.focus();
    return ()=>{if(node.open)node.close();};
  },[]);
  return createPortal(<dialog ref={dialog} className="dot-question-window" aria-labelledby={heading}
      onKeyDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}
      onCancel={e=>{e.preventDefault();e.stopPropagation();if(!saving)close();}}>
    <header><h2 id={heading}>{title}</h2>
      <button type="button" aria-label="질문창 닫기" disabled={saving} onClick={close}>×</button>
    </header>
    <div className="dq-body">
      <strong>{receipt.title}</strong>
      <p>{receipt.date && receipt.date+" 회차 · "}요청자 {receipt.requesterName}</p>
      {children}
    </div>
  </dialog>,(owner??document).body);
}

type Props={
  receipt:Receipt; actorId:string; asking:boolean; onClose:()=>void;
  topic?:RequestTopic; owner?:Document; popupOnly?:boolean; busy?:boolean; children?:ReactNode;
  onBusy?:(saving:boolean)=>void;
  onDraft?:(active:boolean)=>void;
};
export function DotConversation({receipt:r,actorId,asking,onClose,busy,onBusy,onDraft,popupOnly,children,topic="question",owner}:Props){
  const mine=r.recipientId===actorId;
  const proposing=mine && (r.kind==="stage"||r.kind==="shared") && topic!=="question";
  const key="hwasun.dot.question.v1:"+dotTurnKey(r)+(proposing?":"+topic:"");
  const [draft,setDraft]=useState(()=>readDraft(key));
  const [compose,setCompose]=useState(!mine||!!draft.body);
  const [messages,setMessages]=useState<DotMessage[]>([]);
  const [refresh,setRefresh]=useState(0);
  const [failed,setFailed]=useState(false);
  const [feedback,setFeedback]=useState("");
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [memoryOnly,setMemoryOnly]=useState(false);
  const inflight=useRef(false);
  const mounted=useRef(false);
  const log=useRef<HTMLOListElement>(null);
  const active=useRef(r);
  active.current=r;
  const formId=useId();
  const ask=asking && !!r.canViewThread && (popupOnly || !!r.canMessage&&!r.done);
  const proposal=draft.proposal?.trim()??"";
  const schedule=topic==="extend";
  const proposalValid=!proposing||!!proposal&&(schedule?proposal>=seoulToday()&&proposal!==r.dueDate:proposal!==r.recipientName);
  const dialogueTitle=r.done||!r.canMessage?"대화 기록":proposing?topics[topic]+" 제안":mine?"질문 하기":"담당자에게 답변";
  const chatting=!!r.canMessage && !r.done && (compose || !children);
  const locked=saving || busy;
  useLayoutEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const drafting=!!r.canMessage&&!r.done&&!!draft.body.trim();
  useLayoutEffect(()=>{
    onDraft?.(drafting);
    return ()=>onDraft?.(false);
  },[drafting,onDraft]);
  useEffect(()=>{
    if(!r.canViewThread)return;
    let current=true;
    setFailed(false);
    void dotThread(active.current).then(rows=>{
      if(current)setMessages(rows);
    },()=>{if(current){setFailed(true);setMessages([]);}});
    return ()=>{current=false;};
  },[key,r.lastMessageAt,r.canViewThread,refresh]);
  useLayoutEffect(()=>{
    if(log.current)log.current.scrollTop=log.current.scrollHeight;
  },[messages,ask]);

  function change(body:string,value=draft.proposal??""){
    const next={body,proposal:value,messageId:body?crypto.randomUUID():""};
    setDraft(next);setError("");setFeedback("");
    try {
      if(body||value)sessionStorage.setItem(key,JSON.stringify(next));
      else sessionStorage.removeItem(key);
      setMemoryOnly(false);
    }catch{setMemoryOnly(true);}
  }
  function openComposer(){
    setCompose(true);setFeedback("");
    if(mine && (!r.difficultyAt||Date.parse(r.difficultyAt)<=Date.now()))void beginDifficulty(r).catch(()=>{
      if(mounted.current)setError("재알림을 예약하지 못했습니다. 질문은 여기서 보낼 수 있습니다.");
    });
  }
  async function send(){
    if(locked||inflight.current||!proposalValid||!draft.body.trim()||!r.canMessage)return;
    inflight.current=true;
    setSaving(true);onBusy?.(true);setError("");
    try{
      const body=(proposing?(schedule?"희망 마감일 · ":"인계 희망 동료 · ")+proposal+"\n":"")+draft.body.trim();
      await sendDotMessage(r,body,draft.messageId,topic);
      // A successful response can remove its own notification and composer.
      if(!mounted.current){
        if(readDraft(key).messageId===draft.messageId){
          try{sessionStorage.removeItem(key);}catch{/* The browser may disallow session storage. */}
        }
        return;
      }
      change("","");
      setRefresh(n=>n+1);
      setFeedback(mine?"요청자에게 질문을 보냈습니다.":"담당자에게 답변을 보냈습니다.");
      if(ask)onClose();
      setCompose(true);
    }catch{
      if(mounted.current)setError("전송을 확인하지 못했습니다. 대화를 확인한 뒤 다시 보내세요.");
    }finally{
      inflight.current=false;
      onBusy?.(false);
      if(mounted.current)setSaving(false);
    }
  }
  const history=failed?<p role="alert">대화를 불러오지 못했습니다. <button type="button"
    onClick={()=>setRefresh(n=>n+1)}>다시 조회</button></p>:messages.length>0&&
    <ol ref={log} className="dq-thread" aria-label="질문과 답변" aria-live="polite" tabIndex={0}>
      {messages.map(m=><li key={m.id} data-own={m.authorId===actorId}>
        <div><b>{m.authorId===actorId?"나":m.authorName}</b> · {m.kind==="question"?topics[m.topic??"question"]:"답변"} <time dateTime={m.sentAt}>{stamp.format(new Date(m.sentAt))}</time></div>
        <p>{m.body}</p>
      </li>)}
    </ol>;
  const editor=<div className="dq-compose">
    {proposing&&<>
      <p className="dq-advice">요청자에게 제안을 보냅니다. {schedule?"마감일은 요청자가 일정을 수정해야 바뀝니다.":"담당자가 실제로 바뀔 때까지 내 담당으로 남습니다."}</p>
      <label htmlFor={formId+"-proposal"}>{schedule?"희망 마감일":"인계 희망 동료 이름"}</label>
      <input id={formId+"-proposal"} required disabled={locked} type={schedule?"date":"text"} maxLength={70}
        min={schedule?seoulToday():undefined} value={draft.proposal??""} onChange={e=>change(draft.body,e.target.value)}/>
      {!!proposal&&!proposalValid&&<small role="alert">{schedule?"오늘 이후 날짜 중 현재 마감일과 다른 날을 선택하세요.":"본인이 아닌 동료 이름을 적어 주세요."}</small>}
    </>}
    <label htmlFor={formId}>{proposing?"제안 사유":mine?"요청자에게 질문":"협조 담당자에게 답변"}</label>
    <textarea id={formId} disabled={locked} maxLength={proposing?1900:2000} rows={ask?4:2}
      placeholder={proposing?"변경이 필요한 이유를 적어 주세요.":mine?"어디에서 막혔나요? 필요한 설명이나 자료를 구체적으로 적어 주세요.":"담당자가 이어서 처리할 수 있도록 답변을 적어 주세요."}
      value={draft.body} onChange={e=>change(e.target.value)}/>
    <div className="dq-send">
      <small>{memoryOnly?"창을 닫으면 초안이 사라질 수 있습니다.":draft.body||proposal?"이 탭에 임시 저장됨":"대화는 수행 결과와 별도로 전달됩니다."}</small>
      {(draft.body||proposal)&&<button className="dq-draft-clear" type="button" disabled={locked} onClick={()=>change("","")}>초안 지우기</button>}
      <button type="button" disabled={!proposalValid||!draft.body.trim()||locked} onClick={()=>void send()}>
        {saving?"보내는 중…":proposing?"제안 보내기":mine?"질문 보내기":"답변 보내기"}</button>
    </div>
    {error&&<p role="alert">{error}</p>}
  </div>;
  return <>
    {!popupOnly&&<div className="dq-area">
      {!ask&&history}
      {!!r.canMessage&&mine&&children&&!r.done&&<div className="dq-modes" role="group" aria-label="작성할 내용">
        <button type="button" aria-pressed={!compose} disabled={locked} onClick={()=>{setCompose(false);setFeedback("");}}>
          <WorkflowActionIcon icon="memo"/>수행 내용</button>
        <button type="button" aria-pressed={compose} disabled={locked} onClick={openComposer}>
          <WorkflowActionIcon icon="help"/>질문 하기{draft.body&&!compose?" · 초안":""}</button>
      </div>}
      {chatting&&!ask&&editor}
      {children&&<div hidden={chatting}>{children}</div>}
      {feedback&&<p className="dq-feedback" role="status" data-status-toast="inline">{feedback}</p>}
    </div>}
    {ask&&<QuestionWindow receipt={r} owner={owner} title={dialogueTitle} close={onClose} saving={saving}>
      {history}{r.canMessage&&!r.done&&editor}
    </QuestionWindow>}
  </>;
}
