import { TodayActions } from "./my-work-shelf";
import { TodayRequestNote, requestText } from "./today-work-guide";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import type { ReceivedHelpRow } from "./received-help";
import { RequestComparison } from "./calendar-cooperation-inbox";
import { stageHelpHref } from "./staff-workflow-help-address";
import { isMaterialHandoff } from "./staff-workflow-help-presentation";
import { completedToday } from "./today-timeline-model";

// A sender owns the review, not the recipient's assignment. Never turn a
// pending outbound request into a new job for the sender.
export function myAnswerReviews(requests:readonly StageHelpRequest[],actor:string,today:string) {
  const reviews=new Map<string,ReceivedHelpRow>();
  for(const request of requests){
    if(!actor||request.senderId!==actor||request.recipientId===actor)continue;
    const done=request.state==="resolved"&&completedToday(request.resolvedAt,today);
    if(!done && !(request.state==="answered"&&request.canResolve))continue;
    const at=Date.parse(request.answeredAt||request.requestedAt);
    if(!Number.isFinite(at))continue;
    const date=new Date(at+9*3600000).toISOString().slice(0,10);
    if(date>today)continue;
    const key="stage:"+request.id;
    reviews.set(key,{key,request,date,title:request.caseTitle,done,waiting:false,
      context:[...new Set([request.stepTitle,request.dotTitle,request.material].filter(Boolean))].join(" · "),
      completedOn:done?today:null,status:done?"확인 완료":"내가 답변 확인",action:done?"결과 보기":"답변 확인"});
  }
  return [...reviews.values()].sort((a,b)=>b.date.localeCompare(a.date));
}

type Props={
  item:ReceivedHelpRow; today:string; actor:string; priority:boolean; update?:string;
  locked:boolean; saving:boolean; resolve:(row:StageHelpRequest,button:HTMLButtonElement)=>void;
};

export function CooperationCard({item,today,actor,priority,update,locked,saving,resolve}:Props) {
  const {request:row,key,title,context,date,done,waiting}=item;
  const sent=row.senderId===actor;
  const review=sent&&!done;
  const handoff=isMaterialHandoff(row);
  const person=sent?row.recipientName:row.senderName;
  const comparison=<RequestComparison row={row}/>;
  const action=done?"결과 보기":waiting||review?"대화·파일 열기":!row.canAnswer?"요청 보기":handoff?"자료 보내기":"답변하기";
  return <li className="today-entry" data-shape="dot" data-help={row.id} data-update={update}>
    <div className="today-hours"><span>{date===today?"오늘":Number(date.slice(5,7))+"/"+Number(date.slice(8))}<br/>{sent?"회신":"요청"}</span></div>
    <div className="today-point" aria-hidden="true"><i/></div>
    <div className="today-item">
      {priority&&<span className="coop-reminder-label">재요청 · 우선 처리</span>}
      <div className="today-task"><span>
        {update&&<b className="today-update-tag">{update}</b>}
        <strong className="today-name">{title}</strong>
        <small className="today-parent">{context}</small>
        <span className="today-tags"><span className="today-category">{sent?"보낸 요청":"받은 협조"}</span>
          <span className={!done&&!waiting?"today-urgent":undefined}>{waiting?"요청자가 확인할 차례":item.status}</span>
        </span>
      </span>{done&&<b className="today-done" aria-label="완료">✓</b>}</div>
      {!done&&<div className="today-guide">
        {!waiting&&!review&&<TodayRequestNote text={requestText(row)||row.material||""}/>}
        {(waiting||review)&&<details className="today-compare" key={key+":"+row.replyRevision}>
          <summary>{review?"답변 검토하기":"요청과 내 답변 보기"}{row.files.length>0?" · 파일 "+row.files.length+"개":""}</summary>
          {comparison}
          {row.canResolve&&<div className="today-review">
            {!sent&&<p>요청자와 합의한 경우에만 대신 종료하세요.</p>}
            <button className="today-save" type="button" disabled={locked} onClick={e=>resolve(row,e.currentTarget)}>
              {saving?"처리 중…":sent?"확인 완료":"대신 확인하고 요청 종료"}</button>
          </div>}
        </details>}
      </div>}
      <TodayActions person={(sent?"답변 ":"요청 ")+person} busy={locked}
        target={!done&&!sent&&!waiting?{kind:"stage",id:row.id,date:null}:undefined}
        note={requestText(row)||row.material||""}
        link={{href:stageHelpHref(row.id),title:[title,context].filter(Boolean).join(" "),label:action}}/>
    </div>
  </li>;
}
