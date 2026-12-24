import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { OpenShelf } from "./my-work-shelf";
import { TodayPanelHeading } from "./today-panel-heading";
import { inboxIdentity, subscribeWorkReceipts } from "./work-receipts";
import { TodayHistory, todayHistoryItems, type UndoActions } from "./today-history";
import { managementLabels, type ManagementView } from "./today-orbit";
import { RequestComparison, useCooperationDotDetail } from "./calendar-cooperation-inbox";
import { cooperationBuckets, cooperationRows } from "./calendar-cooperation-model";
import type { LoadOverdueProgress } from "./calendar-overdue-rules";
import { calendarSharedSources, receivedCalendarRows } from "./shared-duty-calendar-summary";
import { dutyCalendarOccurrences } from "./shared-duty-calendar-layout";
import { DutyDeadlineBadge } from "./duty-late-badge";
import { type DutyDeadline, dutyDeadline, calendarPersonalDone, calendarCooperation, noSignalFilters } from "./shared-duty-calendar-signals";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import { createDutySearch } from "./shared-duty-search";
import { receivedHelpRows, type ReceivedHelpRow } from "./received-help";
import { useTodayInbox, useTodayUpdates, type TodayInbox } from "./today-assignment-updates";
import { stageHelpHref } from "./staff-workflow-help-address";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { searchAssistantTasks } from "./today-assistant-search";
import type { DotPlanApi } from "./workflow-dot-plan-editor";
import { todayDutyHref, useTodayOverdue } from "./today-overdue";
import { OverdueList, TodayTrash, type TodayTrashSource } from "./today-overdue-panel";
import { RequestSteps, requestText } from "./today-work-guide";
import type { TodayTimelineRow } from "./today-timeline-model";
import { myAnswerReviews } from "./today-cooperation";

import { ReminderControl, useRequestReminders } from "./cooperation-reminder";
import type { ReminderApi } from "./staff-request-reminders";
import { completedToday } from "./today-timeline-model";
import { CalendarSettingsIcon } from "./calendar-settings-icon";
import { activeFeatureNames, choices, readTodayPreferences, TodayToolSettings, type TodayPreferences, type Tool } from "./today-tool-settings";

type View = Tool | "settings" | ManagementView;
export type TodayToolSources = {
  trash?: TodayTrashSource;
  reminderApi: ReminderApi;
  dotApi: DotPlanApi;
  loadInbox: () => Promise<StageHelpRequest[]>;
  loadProgress: () => Promise<import("./staff-workflow-map").WorkflowMapSnapshot>;
  loadCalendarProgress?: LoadOverdueProgress;
  sharedTasks: readonly SharedDuty[];
};
type Props = TodayToolSources & {
  plansFailed: boolean; storageScope: string; today: string; actorId: string; revision: number;
  tasks: readonly SharedDuty[]; plans: readonly WorkflowDotPlan[];
};
type InboxActions = {
  todayDots:Map<string,TodayTimelineRow>;
  finishDot:(row:TodayTimelineRow,button:HTMLButtonElement)=>void;
  confirmReply:(row:StageHelpRequest,button:HTMLButtonElement)=>void;
};
type Item = {update?:string; key:string; title:string; href:string; context:string; status?:string; deadline?:DutyDeadline};
type RequestEntry = ReturnType<typeof cooperationRows>[number];

function RequestDetails({entry, api}: {entry:RequestEntry; api:DotPlanApi}) {
  const detail = useCooperationDotDetail(entry.kind === "dot" ? entry.row : undefined, api);
  if (entry.kind === "stage") return <RequestComparison row={entry.row}/>;
  if (!detail) return <p role="status">제출 내용과 파일을 확인하고 있습니다.</p>;
  if (!detail.latest) return <p role="alert">{detail.error || "요청을 다시 열어 확인해 주세요."}</p>;
  return <RequestComparison row={detail.latest}/>;
}

function Results({rows, empty}: {rows:Item[]; empty:string}) {
  const [limit,setLimit] = useState(12);
  if (!rows.length) return <p className="tt-empty" role="status">{empty}</p>;
  return <>
    <p className="tt-count" role="status">{rows.length}건<span className="tt-accessible"> · 새 창에서 열립니다.</span></p>
    <ol className="tt-items">
      {rows.slice(0,limit).map(row => <li key={row.key} data-update={row.update}>
        <a href={row.href} target="_blank" rel="noopener noreferrer" title="새 창에서 열기">
          <span>{row.update && <b className="today-update-tag">{row.update}</b>}<strong>{row.title}</strong>
            {row.context && <small>{row.context}</small>}
            {row.status && <b>{row.status}</b>}
            {row.deadline && <DutyDeadlineBadge state={row.deadline}/>}
          </span><span aria-hidden="true">↗</span>
        </a>
      </li>)}
    </ol>
    {limit < rows.length && <button type="button" onClick={()=>setLimit(limit+12)}>더 보기</button>}
  </>;
}

function Inbox({data,refresh,marks,plans,actorId,dotApi,plansFailed,today,reminders,actions,disabled,revision}:Props & {
  actions:InboxActions; disabled:boolean;
  data?: TodayInbox; refresh:()=>void; marks:Map<string,string>;
  reminders: ReturnType<typeof useRequestReminders>;
}) {
  const [selected,setSelected] = useState("");
  const [side,setSide] = useState<"received"|"sent">("received");
  const entries = useMemo(() => cooperationRows(side,actorId,plans,data?.rows ?? [],reminders.rows,today)
    .filter(item => !item.done || completedToday(item.kind === "dot" ? item.row.completedAt : item.row.resolvedAt, today))
    .sort((a,b)=>Number(a.done)-Number(b.done)),
    [side,actorId,plans,data,today,reminders.rows]);
  const partial = plansFailed || data?.failed;
  const buckets = cooperationBuckets(entries);
  return <>
    <div className="tt-direction" onClick={()=>setSelected("")}>
      <button type="button" aria-pressed={side==="received"} onClick={()=>setSide("received")}>받은 요청</button>
      <button type="button" aria-pressed={side==="sent"} onClick={()=>setSide("sent")}>보낸 요청</button>
    </div>
    {!data ? <p role="status">협조 요청을 확인하고 있습니다.</p> : <>
      {reminders.failed && <p role="alert" className="today-warning">재요청 상태를 불러오지 못했습니다.
        <button type="button" onClick={reminders.refresh}>다시 조회</button></p>}
      {data.failed && <p role="alert" className="today-warning">단계 자료 요청을 불러오지 못했습니다.
        <button type="button" onClick={refresh}>다시 조회</button></p>}
      {plansFailed && <p className="today-warning" role="alert">점 업무를 불러오지 못했습니다. 목록에서 새로고침해 주세요.</p>}
      <p className="tt-count">{partial ? "조회된 요청 중 " : ""}내 차례 {buckets.attention.length}건 · 대기 {buckets.open.length - buckets.attention.length}건 · 오늘 완료 {buckets.done.length}건</p>
      {!entries.length && <p className="tt-empty" role="status">{partial ? "지금 표시할 요청이 없습니다." : "해당하는 요청이 없습니다."}</p>}
      <ol className="tt-inbox">
        {entries.map(item=>{
          const version=JSON.stringify([item.key,item.kind==="dot"?item.row.revision:item.row.replyRevision,item.done]);
          const opened = version===selected;
          const current = item.kind==="dot" && side==="received" ? actions.todayDots.get(item.row.id):undefined;
          const reply = item.kind==="stage" && side==="sent" && item.row.state==="answered" && item.row.canResolve ? item.row:undefined;
          const status=item.kind==="stage"&&item.row.state==="answered" ?
            side==="received"?"내 답변 제출 완료 · 요청자 확인 대기":reply?"내가 답변 확인":"답변 도착":item.state;
          const dot = item.kind==="dot" && calendarCooperation(item.row,actorId);
          const when = item.kind==="stage" ? "요청일 "+new Date(item.row.requestedAt).toLocaleDateString("ko-KR",{timeZone:"Asia/Seoul"})
            : item.row.daily ? "매일 반복 · "+item.calendarDate
            : dot && dot.date ? dot.dateLabel+" "+dot.date : "일정 미정";
          return <li key={item.key} data-update={marks.get(item.key)} data-reminded={!!item.reminder?.remindedAt || undefined}>
            {marks.has(item.key) && <span className="today-update-tag">{marks.get(item.key)}</span>}
            {item.reminder?.remindedAt && <ReminderControl key={item.key} api={reminders.api} row={item.reminder}/>}
            <div className="tt-request-info">
              <strong>{item.title}</strong>
              <small>{[item.kind==="dot" ? "점 업무 협조" : "단계 자료 요청",item.person,item.context,when].filter(Boolean).join(" · ")}</small>
              <b data-urgent={item.attention||undefined}>{item.done ? (item.kind==="dot" && item.row.checkedWithStage ? "오늘 완료 · 단계와 함께" : "오늘 완료") : status}</b>
              <DutyDeadlineBadge state={dutyDeadline(item.dueOn,today,item.done)}/>
            </div>
            {!opened && !!requestText(item.row) && <p className="tt-sent-note">{requestText(item.row)}</p>}
            {!item.done&&<RequestSteps row={item.row}/>}
            {opened && <RequestDetails entry={item} api={dotApi}/>}
            {item.reminder?.canRemind && <ReminderControl key={item.key} api={reminders.api} row={item.reminder}/>}
            <div className="tt-request-actions">
              <button type="button" aria-expanded={opened} onClick={()=>setSelected(opened?"":version)}>
                {opened ? "내용 접기" : "요청·답변 보기"}</button>
              <a href={item.kind==="dot" ? dotAssignmentHref(item.row.id) : stageHelpHref(item.row.id)}
                target="_blank" rel="noopener noreferrer" aria-label={item.title+" · "+item.action+" (새 창)"}>
                <span className="tt-accessible">{item.title}</span>{item.action} ↗</a>
              {current&&<button className="tt-finish" type="button" disabled={disabled||plansFailed} aria-label={item.title+" 완료"}
                onClick={event=>actions.finishDot(current,event.currentTarget)}>✓ 완료</button>}
              {reply&&opened&&<button className="tt-finish" type="button" disabled={disabled||data.failed||data.revision!==revision}
                onClick={event=>actions.confirmReply(reply,event.currentTarget)}>확인 완료</button>}
            </div>
          </li>;
        })}
      </ol>
    </>}
  </>;
}

type Overdue = ReturnType<typeof useTodayOverdue>;
function Late({overdue,refresh,today,preview,open,disabled}: {
  overdue: Overdue; refresh:()=>void; today:string; preview?:boolean; open?:(button:HTMLButtonElement)=>void; disabled:boolean;
}) {
  const {loading,failed} = overdue;
  const rows = preview ? [...overdue.rows].sort((a,b)=>Number(!!a.joint)-Number(!!b.joint)) : overdue.rows;
  return <section className={preview?"today-late-preview":"tt-late"} aria-label="기한 지난 내 업무">
    {preview && <div className="today-lane-heading">
      <h2>기한 지난 업무 {!loading && !failed && <span>{rows.length}</span>}</h2>
      {rows.length>3 && open && <button type="button" disabled={disabled} onClick={e=>open(e.currentTarget)}>전체 보기</button>}
    </div>}
    {loading ? <p role="status">완료 상태를 확인하고 있습니다.</p> : <>
      {failed && <p className="today-warning" role="alert">일부 완료 상태를 확인하지 못했습니다.
        <button type="button" disabled={disabled} onClick={refresh}>다시 조회</button></p>}
      {!rows.length && !failed && <p className="tt-empty">{overdue.excluded.length ? "표시할 업무가 없습니다." : "최근 13일간 지연 없음"}</p>}
      {!!rows.length && <p className="tt-count">최근 13일</p>}
      <OverdueList overdue={overdue} today={today} rows={preview?rows.slice(0,3):rows} disabled={disabled}/>
    </>}
  </section>;
}

function sharedItems({tasks,sharedTasks,today,actorId}:Props) {
  const sources = calendarSharedSources(tasks,sharedTasks,actorId);
  const rows = receivedCalendarRows(sources,actorId,today,"today",noSignalFilters,
    task => !calendarPersonalDone(task) || completedToday(task.personalCompletedAt,today));
  // The calendar inbox intentionally only includes open tasks. Keep today's
  // finished work after the actionable rows, without reviving a future repeat.
  for (const task of sources) {
    if (task.assigneeId === actorId || !completedToday(task.completedAt,today)) continue;
    const occurrence = task.calendar?.repeat
      ? dutyCalendarOccurrences(task,undefined,{start:today,end:today},today).find(day=>day.from<=today && today<=day.through)
      : undefined;
    rows.push({entry:{task,title:task.title},interval:{dueOn:occurrence?.dueOn ?? task.dueOn,occurrenceOn:occurrence?.occurrenceOn}});
  }
  return rows;
}

function Shared({rows,actorId,today,marks}:{rows: ReturnType<typeof sharedItems>; actorId:string; today:string; marks:Map<string,string>}) {
  const [assigned,setAssigned] = useState(false);
  const mine = rows.filter(({entry:{task}})=>isDutyAssignedTo(task,actorId));
  return <>
    <div className="tt-direction">
      <button type="button" aria-pressed={!assigned} onClick={()=>setAssigned(false)}>받은 업무 {rows.length}</button>
      <button type="button" aria-pressed={assigned} onClick={()=>setAssigned(true)}>공동 담당 {mine.length}</button>
    </div>
    <Results key={String(assigned)} empty={assigned ? "표시할 공동 담당 업무가 없습니다." : "표시할 공유 업무가 없습니다."} rows={(assigned?mine:rows).map(({entry:{task},interval})=>{
      const joint = isDutyAssignedTo(task,actorId);
      const personal = calendarPersonalDone(task);
      const deadline = dutyDeadline(interval.dueOn,today,personal || !!task.completedAt);
      const signal = personal ? "오늘 내 담당 완료 · 전체 마감 전" : task.completedAt ? "오늘 완료" : "";
      const when = interval.dueOn ? interval.dueOn+" 마감" : interval.occurrenceOn ? interval.occurrenceOn+" 회차" : "마감 미정";
      return {key:task.id,update:marks.get("duty:"+task.id),title:task.title,href:todayDutyHref(task.id,undefined,interval.occurrenceOn),
        context:"담당 "+dutyAssigneeLabel(task)+" · "+when, deadline,
        status:[joint?"공동 담당":"팀 공유 · 열람 전용",signal,joint&&!task.completedAt&&!personal&&"대표 담당자가 전체 완료"]
          .filter(Boolean).join(" · ") };
    })}/>
  </>;
}

function Search({tasks,sharedTasks,plans,actorId,today,help}:Props & {help:ReceivedHelpRow[]}) {
  const [query,setQuery] = useState("");
  const find = createDutySearch(query);
  const requests = help.filter(item=>find?.(item.title,item.context,item.request.senderName,item.date))
    .map(item=>({key:item.key,title:item.title,href:stageHelpHref(item.request.id),
      context:[item.context,item.request.senderName,item.status].join(" · ")}));
  const matches = query.trim() && searchAssistantTasks(
    [...tasks.filter(task=>isDutyAssignedTo(task,actorId)),...sharedTasks], plans, query, today, actorId);
  return <>
    <input type="search" aria-label="업무명 또는 초성" placeholder="업무명 또는 초성" value={query}
      maxLength={120} onChange={e=>setQuery(e.currentTarget.value)}/>
    {matches ? <Results key={query} empty="일치하는 업무가 없습니다." rows={requests.concat(matches.map(row=>{
      const [source,id] = row.key.split(":");
      return { key:row.key, title:row.title, href:source==="plan" ? dotAssignmentHref(id) : todayDutyHref(id),
        context:[row.parentTitle,row.date].filter(Boolean).join(" · ") };
    }))}/> : <p className="tt-count">검색 예시 · 지난달 지출</p>}
  </>;
}

// Share a single authorized overdue read between the summary and the full list.
export function useTodayTools(props: Props & {planRevision:number; refresh:()=>void; disabled:boolean; actions:InboxActions; undoActions:UndoActions}) {
  const [view,setView] = useState<View>();
  const [restoring,setRestoring] = useState(false);
  const scope = useSyncExternalStore(subscribeWorkReceipts,inboxIdentity);
  const [preferences, setPreferences] = useState(() => readTodayPreferences(props.storageScope));
  const {enabled} = preferences;
  const activeNames = activeFeatureNames(preferences);
  const overdue = useTodayOverdue({ ...props, revision: props.planRevision, loadProgress: props.loadCalendarProgress ?? props.loadProgress }, enabled.late || view==="trash");
  const reminders = useRequestReminders(props.reminderApi, enabled.inbox, props.planRevision);
  const priority = useMemo(() => reminders.rows.filter(row => row.direction==="received" && row.remindedAt), [reminders.rows]);
  // The inbox shortcut is optional. Assignments belong on the daily list even when it is off.
  const inbox = useTodayInbox(props.loadInbox, props.revision);
  const help = useMemo(() => receivedHelpRows(inbox?.rows ?? [],props.actorId,props.today)
    .filter(item=>!item.done || item.completedOn===props.today),[inbox,props.actorId,props.today]);
  const reviews=useMemo(()=>myAnswerReviews(inbox?.rows??[],props.actorId,props.today),[inbox,props.actorId,props.today]);
  const tracked=useMemo(()=>[...help,...reviews],[help,reviews]);
  const {marks,notice} = useTodayUpdates(props,tracked,priority,
    !props.disabled && !props.plansFailed && inbox?.revision===props.revision && !inbox.failed);
  const priorityLabel = !!priority.length && <span className="coop-reminder-label">재요청 {priority.length}건</span>;
  const {tasks,sharedTasks,today,actorId,plans} = props;
  const day = useMemo(()=>todayHistoryItems({today,actorId,tasks,plans,requests:inbox?.rows},"day"),
    [today,actorId,tasks,plans,inbox]);
  const received = useMemo(() => enabled.shared ? sharedItems(props) : [], [enabled.shared,tasks,sharedTasks,today,actorId]);
  const team = useMemo(()=>received.filter(({entry:{task}})=>!isDutyAssignedTo(task,actorId) &&
    dutyCalendarOccurrences(task,undefined,{start:today,end:today}).some(day=>day.from<=today&&today<=day.through)),[received,actorId,today]);
  const [temporary,setTemporary] = useState(false);
  const opener = useRef<HTMLButtonElement|null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const start = (next:View,button:HTMLButtonElement)=>{ opener.current=button;setView(next); };
  const closingBlocked = restoring || (view==="history" && !!props.undoActions.pendingId);
  const close = ()=>{if(!closingBlocked)setView(undefined);};
  useEffect(()=>{ if(view==="work"&&!scope)setView(undefined); },[view,scope]);
  useLayoutEffect(()=>{
    if (view) heading.current?.focus();
    else if (opener.current) { opener.current.focus({preventScroll:true}); opener.current=null; }
  },[view]);
  const save = (next: TodayPreferences) => {
    try { localStorage.setItem(props.storageScope + ":today-tools:v2", JSON.stringify(next)); setTemporary(false); }
    catch { setTemporary(true); }
    setPreferences(next);
  };
  const status = activeNames.length ? "사용 중 · " + activeNames.join(", ") : "선택 기능 모두 꺼짐";
  const settings = <button type="button" className="tt-settings" aria-label="오늘의 업무 설정"
    aria-expanded={view === "settings"} aria-description={status}
    title={view === "settings" ? "설정 닫기" : "오늘의 업무 설정\n" + status}
    disabled={props.disabled || (!!view && view !== "settings")}
    onClick={e => view === "settings" ? close() : start("settings",e.currentTarget)}>
    <CalendarSettingsIcon />
  </button>;
  const topTools = choices.filter(({id}) => enabled[id] && (id === "search" || preferences.shortcuts.includes(id)));
  const shortcuts = <>
    {!!topTools.length && <div className="tt-shortcuts" role="group" aria-label="추가 기능">
      {topTools.map(item=><button type="button" data-view={item.id} key={item.id}
        disabled={props.disabled} onClick={e=>start(item.id,e.currentTarget)}>{item.label}{item.id==="inbox" && priorityLabel}</button>)}
    </div>}
    {temporary && <p className="tt-count" role="status">설정을 저장하지 못해 이 창에서만 적용합니다.</p>}
  </>;
  // Each tool has one entry point. Moving a button leaves its preview and personal assignments intact.
  const below = (id: TodayPreferences["shortcuts"][number]) => enabled[id] && !preferences.shortcuts.includes(id);
  const late = enabled.late && <Late overdue={overdue} refresh={props.refresh} today={today} disabled={props.disabled}
    preview open={below("late") ? button=>start("late",button) : undefined}/>;
  const inboxAction = below("inbox") && <button type="button" disabled={props.disabled} onClick={e=>start("inbox",e.currentTarget)}>협조 요청 보기{priorityLabel}</button>;
  const sharedAction = below("shared") && <button type="button" disabled={props.disabled} onClick={e=>start("shared",e.currentTarget)}>공유 업무 보기</button>;
  const teamPreview = !!team.length && <div className="tt-team">
    <h3>팀 공유 · 열람 {team.length}건{team.length>3 && " 중 3건"}</h3>
    {[...team].sort((a,b) => Number(marks.has("duty:"+b.entry.task.id))-Number(marks.has("duty:"+a.entry.task.id))).slice(0,3).map(({entry:{task},interval})=>
      <a key={task.id} data-update={marks.get("duty:"+task.id)} href={todayDutyHref(task.id,undefined,interval.occurrenceOn)} target="_blank" rel="noopener noreferrer">
        <span>{marks.has("duty:"+task.id) && <b className="today-update-tag">{marks.get("duty:"+task.id)}</b>}{task.title}<small>{task.completedAt && "오늘 완료 · "}담당 {dutyAssigneeLabel(task)}</small>
          <DutyDeadlineBadge state={dutyDeadline(interval.dueOn,today,!!task.completedAt || calendarPersonalDone(task))}/></span> ↗
      </a>)}
  </div>;
  const panel = view && <section className="tt-panel" data-view={view} aria-labelledby="tt-title"
    onKeyDown={e=>{if (e.key==="Escape" && !e.nativeEvent.isComposing && !e.defaultPrevented) {e.preventDefault(); close();}}}>
    <TodayPanelHeading className="tt-heading" onBack={close} disabled={closingBlocked} mobileBack>
      <h2 id="tt-title" tabIndex={-1} ref={heading}>{view==="settings" ? "오늘의 업무 설정" : view==="inbox" ? "협조 업무" :
        view==="work"||view==="history"||view==="trash" ? managementLabels[view] : choices.find(item=>item.id===view)?.label}</h2>
    </TodayPanelHeading>
    {view==="settings" ? <TodayToolSettings preferences={preferences} onChange={save} temporary={temporary}/> :
      <div className="tt-results">
        {view==="work" ? scope && <OpenShelf key={scope} surface="today"/> :
          view==="history" ? <TodayHistory key={today} today={today} actorId={actorId} tasks={tasks} plans={plans}
            requests={inbox?.rows} day={day} partial={props.plansFailed || !!inbox?.failed} plansFailed={props.plansFailed} actions={props.undoActions}/> :
          view==="trash" ? <TodayTrash overdue={overdue} trash={props.trash} disabled={props.disabled} onPending={setRestoring} refresh={props.refresh}/> :
          view==="inbox" ? <Inbox {...props} data={inbox} marks={marks} reminders={reminders}/> : view==="late" ? <Late overdue={overdue} today={today} refresh={props.refresh} disabled={props.disabled}/> :
          view==="shared" ? <Shared rows={received} actorId={actorId} today={today} marks={marks}/> : <Search {...props} help={help}/>}
      </div>}
  </section>;
  return {start,workEnabled:!!scope,historyOpen:view==="history",finished:day.length,settings,shortcuts,panel,close,late,overdue,inboxAction,sharedAction,teamPreview,priority,help,reviews,inbox,marks,notice,assistantEnabled:enabled.assistant};
}
