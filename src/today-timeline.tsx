import {MaterialGaps} from "./material-gaps";
import {TodayActions,TodayReview} from "./my-work-shelf";
import {useEffect,useMemo,useRef,useState} from "react";
import {seoulToday} from "./directory-presentation";
import {useAgendaClock} from "./shared-duty-row-time";
import type {SharedDuty,SharedDutyList} from "./shared-staff-duty-api";
import type {WorkflowDotPlan} from "./staff-workflow-dot-plans-api";
import {TodayTimelinePin} from "./today-timeline-pin";
import {statusToastDuration} from "./status-toast";
import {AssistantIcon,TodayAssistant,type AssistantBridge} from "./today-assistant";
import {calendarPersonalDone,dutyDeadline} from "./shared-duty-calendar-signals";
import {DueTodayMark,DutyDeadlineBadge} from "./duty-late-badge";
import {todayTimelineRows,type TodayTimelineRow} from "./today-timeline-model";
import {DutyDayItems,type RecordDutyDay} from "./shared-duty-day-check";
import {calendarWindowUrl,readCalendarView} from "./shared-duty-calendar-window";
import {useTodayTools, type TodayToolSources} from "./today-tools";
import { todayDutyHref } from "./today-overdue";
import { remainingAgenda } from "./today-agenda";
import { TodayRequestNote } from "./today-work-guide";
import { CooperationCard } from "./today-cooperation";
import type { HistoryTarget } from "./today-history";
import { TodayOrbit } from "./today-orbit";
import { TodayCelebration } from "./today-celebration";
import type { ReceivedHelpRow } from "./received-help";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import "./today-timeline.css";

type Props={
  today:string;actorId:string;tasks?:readonly SharedDuty[];revision:number;planRevision?:number;
  teams?:Pick<SharedDutyList,"actorTeam"|"assignees">;
  loadPlans:()=>Promise<WorkflowDotPlan[]>;refresh:()=>void;
  busy:boolean;saving:boolean;error:string;feedback:string;retry?:()=>void;
  handoffFilters?:()=>void;
  projectId:string; tools:TodayToolSources;
  assistant:AssistantBridge;
  finish:(row:TodayTimelineRow)=>Promise<boolean>;
  toggleDayItem?:RecordDutyDay;
  undoCompletion:(target:HistoryTarget)=>Promise<boolean>;
  resolve:(request:ReceivedHelpRow["request"])=>Promise<boolean>;
};

const dayFormat=new Intl.DateTimeFormat("ko-KR",{month:"long",day:"numeric",weekday:"long",timeZone:"Asia/Seoul"});
const dateLabel=(date:string)=>Number(date.slice(5,7))+"/"+Number(date.slice(8));
const signature=(row:TodayTimelineRow)=>JSON.stringify([row.key,row.title,row.parentTitle,row.endsSeries,
  row.kind==="plan"?row.plan.revision:row.task.revision,row.startTime,row.endTime,row.dueOn]);

function calendarHref(today:string,openedOn:string){
  const source=readCalendarView(location.href);
  const url=calendarWindowUrl(location.href,{date:source.date && source.date!==openedOn ? source.date : today,mode:source.mode??"month",range:source.range??"mine",personal:!!source.personal},true);
  const ticket=new URL(location.href).searchParams.get("calendarPrefs");
  if(ticket&&/^[a-f0-9-]{36}$/i.test(ticket))url.searchParams.set("calendarPrefs",ticket);
  return url.href;
}

function TimelineTime({row}:{row:TodayTimelineRow}){
  const {startTime:start,endTime:end}=row;
  return <div className="today-hours">
    {start?<><time>{start}</time>{end&&<time>{end}</time>}</>:end?<><time>{end}</time><small>까지</small></>:<span>시간<br/>미정</span>}
  </div>;
}

function TaskName({row,today,now,next}:{row:TodayTimelineRow;today:string;now:string;next:boolean}){
  const current=!row.done&&row.startTime&&row.endTime&&row.startTime<=now&&now<row.endTime;
  return <>
    {row.parentTitle&&<small className="today-parent">{row.parentTitle}</small>}
    <strong className="today-name">{row.title}</strong>
    <span className="today-tags">
      {current?<b>진행 시간</b>:next?<b>다음 일정</b>:null}
      {row.important&&<span className="today-urgent">중요</span>}
      {row.shared&&<span className="today-category">{row.kind==="plan"?"받은 협조":row.task.coAssignees?.length?"공동 담당":"팀 공유"}</span>}
      {row.kind==="duty"&&calendarPersonalDone(row.task,row.childIndex)&&<span>내 담당 완료 · 전체 마감 전</span>}
      {row.recurring&&<span>반복</span>}
      {!row.done&&row.dueOn&&row.dueOn!==today&&<span>{dateLabel(row.dueOn)} 마감</span>}
      <DutyDeadlineBadge state={dutyDeadline(row.dueOn,today,row.done)}/>
    </span>
    {row.blockedReason&&<small className="today-reason">{row.blockedReason}</small>}
  </>;
}

export function TodayTimeline({today,actorId,tasks,teams,revision,planRevision=revision,loadPlans,refresh,busy,saving,error,feedback,retry,finish,toggleDayItem,undoCompletion,resolve,handoffFilters,projectId,tools,assistant}:Props){
  const [chat,setChat]=useState(false);
  const launch=useRef<HTMLButtonElement>(null);
  const [planIntent,requestPlan]=useState(0);
  const chatOrigin=useRef<HTMLButtonElement|null>(null);
  const [planData,setPlanData]=useState<{rows:WorkflowDotPlan[];revision:number;failed:boolean}>();
  const [checked,setChecked]=useState("");
  const [message,setMessage]=useState("");
  const [posting,setPosting]=useState("");
  const [success,celebrate]=useState<{key:string;title:string;origin:{x:number;y:number};remaining:number|null;id:number}>();
  const [leaving,leave]=useState("");
  useEffect(()=>{
    if(!success)return;
    const fade=window.setTimeout(()=>leave(""),500);
    const end=window.setTimeout(()=>celebrate(undefined),2400);
    return ()=>{window.clearTimeout(fade);window.clearTimeout(end);};
  },[success]);
  useEffect(()=>{celebrate(undefined);leave("");},[today]);
  const writing=useRef(false);
  const clock=useAgendaClock(true)??"";
  const waiting=planData?.revision!==planRevision;
  const locked=busy||saving||!!posting||!!retry;
  const rows=useMemo(()=>tasks?todayTimelineRows(tasks,planData?.rows??[],actorId,today,teams):[],[tasks,planData,actorId,today,teams]);
  const pending=rows.filter(row=>!row.done);
  const personal=pending.filter(row=>!row.shared);
  const selected=checked&&pending.find(row=>row.canComplete&&signature(row)===checked);
  const next=pending.find(row=>row.canComplete&&row.startTime&&row.startTime>clock);
  const lastSync=useRef(Date.now());
  // A Today window opened from today's cell should still return to today after midnight.
  const [openedOn]=useState(today);
  const date=useRef(today);
  const deferred=useRef(false);
  const blocked=useRef(true);
  const panel=useRef<HTMLDivElement>(null);
  const stream=useRef<HTMLDivElement>(null);
  const warning=useRef<HTMLDivElement>(null);

  useEffect(()=>{
    const prior=document.title;
    document.title="오늘의 업무 · 내 캘린더";
    return ()=>{document.title=prior;};
  },[]);
  useEffect(()=>{
    let active=true;
    lastSync.current=Date.now();
    void loadPlans().then(plans=>{
      if(active)setPlanData({rows:plans,revision:planRevision,failed:false});
    }).catch(()=>{
      if(active)setPlanData({rows:[],revision:planRevision,failed:true});
    });
    return ()=>{active=false;};
  },[planRevision,loadPlans]);
  useEffect(()=>{
    if(date.current!==today){
      date.current=today;
      deferred.current=true;
      setChecked("");
    }
    blocked.current=locked||waiting||!!selected;
    if(deferred.current&&!blocked.current){deferred.current=false;refresh();}
  },[today,locked,waiting,selected,refresh]);
  useEffect(()=>{
    function sync(){
      if(blocked.current || Date.now()-lastSync.current<30_000)return;
      const host=stream.current?.ownerDocument.defaultView;
      if(!document.hidden||(host && host!==window && !host.closed))refresh();
    }
    const timer=window.setInterval(sync,60_000);
    // Assignment events, focus and reconnects are covered by the scoped
    // calendar subscription. Poll only as a fallback for blocked sockets.
    return ()=>window.clearInterval(timer);
  },[refresh]);
  useEffect(()=>{
    if(!checked)return;
    if(!selected&&!busy&&!waiting)setChecked("");
    else panel.current?.scrollIntoView({block:"nearest"});
  },[checked,selected,waiting,busy]);
  useEffect(()=>{
    setMessage(feedback);
    if(!feedback)return;
    const timer=window.setTimeout(()=>setMessage(""),statusToastDuration);
    return ()=>window.clearTimeout(timer);
  },[feedback]);
  useEffect(()=>{
    if(error){
      warning.current?.scrollIntoView({block:"nearest"});
      warning.current?.focus({preventScroll:true});
    }
  },[error]);

  // Only an acknowledged mutation earns a success state. Reading a reply,
  // opening a task or refreshing another window must never trigger it.
  async function apply(key:string,title:string,button:HTMLButtonElement,save:()=>Promise<boolean>,counted=true) {
    if(writing.current||locked||waiting)return;
    if(seoulToday()!==today){setChecked("");refresh();return;}
    const rect=button.getBoundingClientRect();
    const origin={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
    const keyboard=button.matches(":focus-visible");
    writing.current=true;setPosting(key);setMessage("");
    try{
      if(!await save()||date.current!==today)return;
      setChecked("");leave(key);
      const left=remaining-(counted?1:0);
      celebrate({key,title,origin,id:Date.now(),remaining:failed||!inbox||inbox.failed||(!counted&&!left)?null:Math.max(0,left)});
      if(keyboard)(button.ownerDocument.querySelector<HTMLElement>(".tt-panel #tt-title")??stream.current)?.focus({preventScroll:true});
    }finally{writing.current=false;setPosting("");}
  }
  async function undo(target:HistoryTarget,key:string) {
    if(writing.current||locked||waiting)return false;
    if(seoulToday()!==today){refresh();return false;}
    writing.current=true;
    setPosting("undo:"+key);
    setMessage("");setChecked("");celebrate(undefined);leave("");
    try{return await undoCompletion(target);}
    finally{writing.current=false;setPosting("");}
  }
  function helpEntry(item:ReceivedHelpRow){
    return <CooperationCard key={item.key} item={item} actor={actorId} today={today} update={marks.get(item.key)}
      priority={reminderTimes.has(item.key)} locked={locked||waiting||inbox?.revision!==revision}
      saving={posting===item.key} resolve={(request,button)=>void apply(item.key,item.title,button,()=>resolve(request),!item.waiting)}/>;
  }
  function entry(row:TodayTimelineRow){
    const update=marks.get(row.kind==="plan" ? "dot:"+row.plan.id : "duty:"+row.task.id);
    const selectedRow=selected===row;
    const confirm=row.endsSeries||(row.kind==="duty"&&row.childIndex===undefined&&!!row.dueOn&&row.dueOn>today);
    const sending=posting===row.key;
    const complete=(button:HTMLButtonElement)=>void apply(row.key,row.title,button,()=>finish(row));
    const current=!!(!row.done&&row.startTime&&row.endTime&&row.startTime<=clock&&clock<row.endTime);
    const label=<TaskName row={row} today={today} now={clock} next={row===next}/>;
    const groupActions=row.shared&&!row.done;
    const finishLabel=row.dailyCheck?"오늘 완료":!groupActions?"완료":row.kind==="plan"?"협조 완료":
      row.endsSeries?"반복 종료":row.childIndex!==undefined?"항목 완료":"업무 완료";
    const finishButton=row.canComplete&&<button type="button" className="today-finish" aria-label={row.title+" "+finishLabel}
      aria-expanded={confirm?selectedRow:undefined} aria-busy={sending||undefined} disabled={locked||waiting||row.key===leaving}
      onClick={e=>{
        if(confirm){setChecked(selectedRow?"":signature(row));setMessage("");}
        else complete(e.currentTarget);
      }}>
      <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m4 10 4 4 8-9"/></svg>
      {sending?"저장 중":row.key===leaving?"완료됨":finishLabel}
    </button>;
    return <li key={row.key} className="today-entry" data-update={update} data-shape={row.shape} data-current={current||undefined} data-selected={selectedRow||undefined} data-leaving={!row.done&&leaving===row.key||undefined}>
      <TimelineTime row={row}/>
      <div className="today-point" aria-hidden="true"><i style={!row.done && row.markerColor ? {
        backgroundColor:row.markerColor, borderBottomColor:row.markerAccent ?? undefined,
        borderBottomWidth:row.markerAccent ? 2 : undefined,
      } : undefined}/></div>
      <div className="today-item">
        {update && <b className="today-update-tag">{update}</b>}
        {priorityOf(row)>0&&<span className="coop-reminder-label">재요청 · 우선 처리</span>}
        <div className="today-task"><span>{label}</span>
          {!groupActions&&finishButton}
          {row.done&&<b className="today-done" aria-label="완료">✓</b>}
        </div>
        {row.kind==="duty" && row.dailyCheck && !row.done && <DutyDayItems task={row.task} date={today} disabled={locked||waiting}
          onChange={row.task.assigneeId === actorId && toggleDayItem
            ? (date,done,index)=>toggleDayItem(row.task,date,done,index) : undefined}/>}
        {row.shared&&row.kind==="plan"&&!row.done&&row.canComplete&&<div className="today-guide">
          {row.plan.note.trim()&&<TodayRequestNote text={row.plan.note}/>}
          {(row.plan.response.trim() || row.plan.files.length>0) && <p>제출한 내용이 있습니다.</p>}
        </div>}
        {groupActions&&<TodayActions busy={locked||waiting} finish={finishButton}
          person={row.kind==="plan"?"요청 "+row.plan.requesterName:"담당 "+dutyAssigneeLabel(row.task)}
          note={row.kind==="plan"&&row.canComplete?row.plan.note:undefined}
          target={row.kind==="plan"?{kind:"dot",id:row.plan.id,date:row.plan.occurrenceOn}
            :row.childIndex===undefined?{kind:"shared",id:row.task.id,date:today}:undefined}
          link={{title:row.title,label:row.kind==="plan"?"요청 상세":"업무 상세",
            href:row.kind==="plan"?dotAssignmentHref(row.plan.id):todayDutyHref(row.task.id,row.childIndex,row.recurring?today:undefined)}}/>
        }
        {selectedRow&&<div ref={panel} className="today-confirm">
          {row.endsSeries&&<p role="alert">최종 완료하면 이후 반복 일정도 끝납니다.</p>}
          {!row.endsSeries&&row.dueOn&&row.dueOn>today&&<p>{dateLabel(row.dueOn)} 마감인 업무 전체를 완료합니다.</p>}
          <div><button type="button" disabled={locked} onClick={()=>{
            panel.current?.parentElement?.querySelector<HTMLButtonElement>(".today-finish")?.focus();
            setChecked("");
          }}>취소</button>
          <button type="button" className="today-save" disabled={locked||waiting} onClick={e=>{if(signature(row)===checked)complete(e.currentTarget);}}>
            {sending?"저장 중…":row.endsSeries?"반복 종료 및 완료":"미리 완료"}</button></div>
        </div>}
      </div>
    </li>;
  }
  const ready=!!tasks&&!!planData;
  const chatting=chat && ready && !error && !retry;
  const failed=!!planData?.failed;
  const {start,workEnabled,historyOpen,finished,settings,shortcuts,panel:toolPanel,close:closeTool,late,overdue,inboxAction,sharedAction,teamPreview,priority,help,reviews,inbox,marks,notice:updated,assistantEnabled}=useTodayTools({
    ...tools,today,actorId,revision,planRevision,refresh,plansFailed:failed,
    undoActions:{undo,disabled:locked||waiting,pendingId:posting.startsWith("undo:")?posting.slice(5):""},
    actions:{
      todayDots:new Map(pending.flatMap(row=>row.kind==="plan"&&row.canComplete?[[row.plan.id,row] as const]:[])),
      finishDot:(row,button)=>void apply(row.key,row.title,button,()=>finish(row)),
      confirmReply:(row,button)=>void apply("stage:"+row.id,row.caseTitle,button,()=>resolve(row)),
    },
    storageScope:"hwasun:staff-duty-calendar-date:"+projectId+":"+actorId,
    tasks:tasks??[],plans:planData?.rows??[],disabled:!ready||locked||!!error||waiting,
  });
  const reminderTimes=new Map(priority.map(row=>[row.source+":"+row.id, Date.parse(row.remindedAt!)]));
  const priorityOf=(row:TodayTimelineRow)=>row.kind==="plan" ? reminderTimes.get("dot:"+row.plan.id) ?? 0 : 0;
  const activeHelp=help.filter(item=>!item.done && !item.waiting);
  const awaiting=help.filter(item=>item.waiting);
  const toReview=reviews.filter(item=>!item.done);
  const shared=pending.filter(row=>row.shared&&row.kind==="duty");
  const assigned=pending.filter(row=>row.shared&&row.kind==="plan");
  const cooperation=[
    ...activeHelp.map(item=>({priority:reminderTimes.get(item.key)??0,item})),
    ...assigned.map(item=>({priority:priorityOf(item),item})),
    ...toReview.map(item=>({priority:0,item})),
  ].sort((a,b)=>b.priority-a.priority);
  const agenda=remainingAgenda(pending,activeHelp,toReview,actorId,today);
  const cooperationCount=agenda.filter(item=>item.cooperation).length;
  const remaining=agenda.length;
  const dueCount=agenda.filter(item=>item.due===today).length;
  function laneHeader(title:string,count:string|number,action?:React.ReactNode) {
    return <div className="today-lane-heading">
      <h2>{title} <span>{count}</span></h2>
      {action&&<div className="today-lane-actions">{action}</div>}
    </div>;
  }
  const total=remaining + finished;
  // A concurrent change can invalidate an undo. Keep the current history
  // selection visible so its refreshed permissions and retry are actionable.
  useEffect(()=>{ if(!historyOpen && (error || retry)) closeTool(); },[error,retry,historyOpen]);
  const warningPanel=error&&<div role="alert" ref={warning} tabIndex={-1} className="today-warning">{error}
    {retry&&<button type="button" onClick={retry}>같은 요청 다시 보내기</button>}</div>;
  return <TodayTimelinePin>{(pin,pinned,notice)=>
    <section className="today-timeline" aria-label="오늘 내 업무 타임라인">
      {success&&<TodayCelebration key={success.id} title={success.title} origin={success.origin} remaining={success.remaining}/>}
      <div className="today-top">
        <div className="today-heading">
          <div><h1>오늘의 업무</h1><p><time dateTime={today}>{dayFormat.format(new Date(today+"T12:00:00+09:00"))}</time> · <time>{clock}</time></p></div>
          <div className="tt-controls">{!chatting&&settings}{pin}</div>
        </div>
        {ready&&!chatting&&!toolPanel&&<div className="today-counts">
          <div className="today-count-summary">
            <span>남은 업무 <b>{remaining}</b>건</span>
            {dueCount>0&&<span className="today-due-count"><DueTodayMark/>오늘 마감 {dueCount}건</span>}
          </div>
          <span>완료 {finished} / {total}</span>
          <progress aria-label="오늘 완료한 업무" value={finished} max={total||1}/>
        </div>}
        {notice}
        {updated && ready && !error && <div role="status" aria-live="polite" className="today-update-notice">{updated}</div>}
      </div>
      {historyOpen&&warningPanel}
      {toolPanel}
      {ready&&<TodayAssistant {...assistant} planIntent={planIntent} visible={chatting} pinned={pinned}
        pending={agenda} lateState={!late?"disabled":overdue.loading?"loading":overdue.failed?"partial":"ready"}
        inboxPartial={!inbox || inbox.failed || inbox.revision!==revision}
        today={today} actorId={actorId} tasks={tasks} plans={planData.rows} rows={rows} next={next}
        analysis={{load:tools.loadProgress,requests:inbox?.rows,priority,late:overdue.rows,
          incomplete:failed||!!inbox?.failed||!inbox||overdue.failed||overdue.loading}}
        locked={locked||waiting} partial={failed} revision={revision}
        back={()=>{setChat(false);requestAnimationFrame(()=>chatOrigin.current?.focus({preventScroll:true}));}}/>}
      <div hidden={chatting||!!toolPanel} className="today-stream" ref={stream} tabIndex={0} aria-label="업무 목록" role="region">
        {shortcuts}
        {ready&&<MaterialGaps surface="today" disabled={locked||waiting}/>}
        {ready&&workEnabled&&<TodayReview disabled={locked||waiting||!!error} open={button=>start("work",button)}/>}
        {!historyOpen&&warningPanel}
        {tasks&&inbox?.failed&&<div role="alert" className="today-warning">받은 자료 요청을 확인할 수 없습니다.
          <button type="button" disabled={locked} onClick={refresh}>다시 조회</button></div>}
        {tasks&&failed&&<div role="alert" className="today-warning">점 업무 일부를 불러오지 못했습니다.
          <button type="button" disabled={locked} onClick={refresh}>다시 시도</button></div>}
        {message&&!error&&!success&&<div role="status" data-status-toast="" className="today-success">{message}</div>}
        {!ready&&!error&&<p role="status" className="today-empty">오늘의 업무를 확인하고 있습니다.</p>}
        {ready&&<>
          <div className="today-columns">
            <section className="today-personal" aria-label="내 업무">
              {laneHeader("내 업무",personal.length)}
              {personal.length ? <ol className="today-list" aria-label="남은 업무">{personal.map(entry)}</ol> :
                !failed&&!error&&!inbox?.failed&&<div className="today-empty" role="status">
                  <strong>{remaining || awaiting.length || shared.length || cooperation.length?"남은 업무 없음":finished?"오늘의 업무를 모두 마쳤습니다.":"예정된 업무 없음"}</strong>
                </div>}
            </section>
            <div className="today-together">
              <section className="today-cooperation" aria-label="협조 업무">
                {laneHeader("협조 업무",cooperationCount,inboxAction)}
                {cooperation.length?<ol className="today-list" aria-label="처리할 협조">{cooperation.map(({item})=>"request" in item?helpEntry(item):entry(item))}</ol>:
                  !failed&&!error&&!inbox?.failed&&<p className="today-empty">처리할 협조 없음</p>}
                {!!awaiting.length&&<details className="today-help-waiting">
                  <summary>내 답변 제출 완료 <b>{awaiting.length}건</b><small>요청자 확인 대기</small></summary>
                  <ol className="today-list" aria-label="답변을 보낸 협조">{awaiting.map(helpEntry)}</ol>
                </details>}
              </section>
              <section className="today-shared" aria-label="공유 업무">
                {laneHeader("공유 업무","담당 "+shared.length+"건",sharedAction)}
                {shared.length?<ol className="today-list" aria-label="공유 업무 목록">{shared.map(entry)}</ol>:
                  !teamPreview&&!error&&<p className="today-empty">공유 업무 없음</p>}
                {teamPreview}
              </section>
            </div>
            {late}
          </div>
        </>}
      </div>
      <TodayOrbit onManage={start} workEnabled={workEnabled} hidden={chatting||!!toolPanel} disabled={!ready||locked||waiting||!!error}
        onPlan={assistantEnabled?button=>{chatOrigin.current=button;requestPlan(n=>n+1);setChat(true);}:undefined}>
        <a href={calendarHref(today,openedOn)} target="_blank" rel="noopener" title="캘린더를 새 창으로 열기" aria-disabled={saving||!!retry||undefined}
          onAuxClick={e=>{if(e.button===1)handoffFilters?.();}}
          onClick={e=>{
            if(saving||retry)e.preventDefault();
            else handoffFilters?.();
          }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4"/></svg>캘린더 보기</a>
        {assistantEnabled && <button ref={launch} type="button" className="ta-launch" disabled={!ready||!!error||!!retry||saving||!!posting}
          onClick={()=>{chatOrigin.current=launch.current;setChat(true);}}><AssistantIcon/>업무 도우미</button>}
        <button type="button" disabled={locked||waiting} onClick={refresh} aria-label="새로고침">
          <span aria-hidden="true">↻</span><span>{saving?"저장 중":waiting||busy?"확인 중":"새로고침"}</span></button>
      </TodayOrbit>
    </section>
  }</TodayTimelinePin>;
}
