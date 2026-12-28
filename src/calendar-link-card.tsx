import { useCallback, useRef, useState } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { ReadState, useRead } from "./staff-workflow-flow-panel";
import { workflowIdLabel } from "./workflow-id-label";
import "./calendar-link-card.css";

type Reader = Pick<ReturnType<typeof createStaffWorkflowApi>,"flow">;
export const linkDay = (row:Pick<WorkflowFlowLink,"wholeCase"|"occurrenceOn">) =>
  row.wholeCase ? "업무 전체" : row.occurrenceOn ? "점 업무 날짜 " + row.occurrenceOn : "날짜 미정";

export const linkIdentity = (row:Pick<WorkflowFlowLink,"dutyId"|"childIndex">) =>
  "원본 번호 " + workflowIdLabel(row.dutyId) + (row.childIndex === null ? "" : " · 체크 항목 " + (row.childIndex + 1));

export function RemoveCalendarLink({title, path, disabled, error, clear, confirm}: {
  title:string; path:string; disabled:boolean; error:string; clear:()=>void; confirm:()=>Promise<boolean>;
}) {
  const [open,setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  function back() {
    clear();
    setOpen(false);
    requestAnimationFrame(()=>button.current?.focus({preventScroll:true}));
  }
  return <>
    <button type="button" ref={button} disabled={disabled} aria-haspopup="dialog"
      onClick={()=>{clear();setOpen(true);}}>연결 해제</button>
    {open && <CalendarDrawerShell centered title="연결을 해제할까요?" blocked={disabled} onClose={back}>
      <div className="calendar-link-card">
        <strong>{title}</strong><p>{path}</p>
        <p>이 단계와의 관계만 해제합니다. 캘린더 업무와 원본 파일, 완료 기록은 삭제하지 않습니다.</p>
        {error && <p role="alert">{error}</p>}
        <div className="workflow-flow-tools">
          <button type="button" disabled={disabled} onClick={back}>취소</button>
          <button type="button" className="shared-duty-drawer-danger" disabled={disabled}
            onClick={async()=>{if(await confirm()) setOpen(false);}}>관계만 해제</button>
        </div>
      </div>
    </CalendarDrawerShell>}
  </>;
}

// Resolve the exact source and occurrence again under the signed-in account.
// The parent relation view stays mounted so a return never rebuilds its filters.
export function CalendarLinkDetail({api,task,link,disabled,titleOnly}:{
  api:Reader; task?:SharedDuty; link:WorkflowFlowLink; disabled:boolean; titleOnly?:boolean;
}) {
  const [open,setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const back = useCallback(()=>{
    setOpen(false);
    requestAnimationFrame(()=>button.current?.focus({preventScroll:true}));
  },[]);
  return <>
    <button type="button" ref={button} aria-haspopup="dialog" disabled={disabled}
      className={titleOnly ? "calendar-source-title" : undefined} onClick={()=>setOpen(true)}>{titleOnly ? <strong>{link.title}</strong> : "업무 상세 열기"}</button>
    {open && <CalendarDrawerShell taskDetail title="캘린더 업무 상세" onClose={back}>
      <SourceDetails api={api} task={task} link={link} back={back}/>
    </CalendarDrawerShell>}
  </>;
}
function SourceDetails({api,task,link,back}:{api:Reader;task?:SharedDuty;link:WorkflowFlowLink;back:()=>void}) {
  const [retry,setRetry] = useState(0);
  const flow = useRead(useCallback(()=>api.flow(null,link.dutyId),[api,link.dutyId]),retry);
  const item = flow?.value?.links.find(row=>row.id===link.id && row.dutyId===link.dutyId && row.childIndex===link.childIndex &&
    row.caseId===link.caseId && row.stepKey===link.stepKey && row.occurrenceOn===link.occurrenceOn && !!row.wholeCase===!!link.wholeCase);
  const source = item && task?.id===item.dutyId && task?.revision===item.sourceRevision ? task : undefined;
  return <article className="calendar-link-card" data-source-id={item?.dutyId}>
    {!flow?.value ? <ReadState error={flow?.error} retry={()=>setRetry(n=>n+1)} /> :
      !item ? <p role="alert">연결이 바뀌었거나 이 업무를 볼 권한이 없습니다. 연결 목록을 다시 확인해 주세요.</p> : <>
        <span>캘린더 원본 · 읽기 전용</span>
        <h3>{item.title}</h3>
        <p>{linkDay(item)} · {item.completedAt ? "수행 완료" : "진행 중"}</p>
        {item.completedAt && <p>완료 일시 {new Date(item.completedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})}</p>}
        {item.childIndex !== null && <p>{source?.title} · 체크 항목 {item.childIndex+1}</p>}
        <p>담당 {item.assigneeName || (source && dutyAssigneeLabel(source)) || "확인 불가"}</p>
        {source?.structure?.section && <p>업무 구분 {source.structure.section}</p>}
        {source?.calendar?.recurring && <p>반복 업무 · 선택한 회차 기준</p>}
        <p>연결된 자료 {item.files.length}건</p>
        <small title={item.dutyId}>원본 번호 {workflowIdLabel(item.dutyId)}</small>
        <strong>{item.caseTitle} › {item.stepTitle}</strong>
      </>}
    <button type="button" onClick={back}>연결 목록으로 돌아가기</button>
  </article>;
}
