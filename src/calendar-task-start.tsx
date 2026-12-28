import { useRef, useState, type RefObject } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import { DutyReusePicker, type CalendarReuseOptions } from "./duty-reuse-picker";
export type { CalendarReuseOptions } from "./duty-reuse-picker";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import "./calendar-task-start.css";

const normalize = (title:string)=>title.normalize("NFC").replace(/\s+/g,"").toLocaleLowerCase("ko");

// An explicit choice is required even for an identical title. Completion,
// authority and material access are checked by the server again on save.
export function previousDutyChoices(task:SharedDuty, actor:string, cases:readonly WorkflowCaseSummary[]) {
  if (task.assigneeId !== actor || task.assignedByMe===false || task.completedAt || task.visibility !== "private"
    || task.coAssignees?.length || task.sharedByStageHelp || cases.some(item=>item.dutyId===task.id)) return [];
  const name=normalize(task.title);
  const rank = (item:WorkflowCaseSummary)=>normalize(item.title)===name ? 2 :
    item.section && item.section === task.structure?.section ? 1 : 0;
  return cases.filter(item=>item.assigneeId===actor && item.dutyId!==task.id)
    .sort((a,b)=>rank(b)-rank(a) || (b.dueOn??String(b.year)).localeCompare(a.dueOn??String(a.year)));
}

type Props = {
  task: SharedDuty; child:boolean; completed:boolean; locked:boolean;
  navigation: RefObject<DrawerNavigation | null>; status?:string; retryWorkflow?:()=>void;
  start?:()=>void; complete?:()=>void; actionRef:RefObject<HTMLButtonElement|null>;
  reuse?:CalendarReuseOptions; checklist?:{count:number;done:number;open:()=>void};
};

export function CalendarTaskStart({task,child,completed,locked,status,retryWorkflow,navigation,start,complete,actionRef,reuse,checklist}:Props) {
  const [choosing, setChoosing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const pending = checklist && !completed && checklist.done < checklist.count;
  const canReuse = !child && !completed && !!reuse?.sources.length;
  const first = reuse?.sources[0];
  const sameTitle = (item?:WorkflowCaseSummary)=>!!item && normalize(item.title)===normalize(task.title);
  const suggest = canReuse && !pending && sameTitle(first);
  const choose = ()=>setChoosing(true);
  if (choosing && canReuse && reuse) return <DutyReusePicker reuse={reuse} matching={reuse.sources.filter(sameTitle)}
    navigation={navigation} locked={locked || !!status} close={()=>{
    setChoosing(false);
    requestAnimationFrame(()=>opener.current?.focus());
  }} />;
  const begin = !child && start;
  const main = pending ? checklist.open : suggest ? choose : begin || complete;
  return <section className="duty-task-start" aria-label="진행 단계">
    {status && <p role="status">{status} {retryWorkflow && <button type="button" disabled={locked} onClick={retryWorkflow}>다시 확인</button>}</p>}
    {main && <div className="duty-next-action" role="group" aria-label="다음 할 일">
      <div><small>다음 할 일</small><strong>{pending ? "남은 체크 항목 " + (checklist.count-checklist.done) + "건" :
        suggest ? "같은 이름의 이전 업무가 있어요" : begin ? "기본 절차로 시작" : child ? "체크 항목 마무리" : "업무 마무리"}</strong>
        {suggest ? <p>이전 단계와 점 업무를 확인하고 한 번에 적용하세요.</p> : begin && !pending && <p>기본 단계를 만들고 필요한 점 업무만 추가하세요.</p>}
      </div>
      <button type="button" ref={suggest ? opener : begin || pending ? undefined : actionRef} className="duty-next-primary" disabled={locked}
        aria-haspopup={main === begin ? "dialog" : undefined} onClick={()=>navigation.current?.(main)}>{pending ? "체크 항목 열기" : suggest ? "이전 업무 불러오기" : begin ? "진행 단계 연결" : "완료 확인"}</button>
    </div>}
    <div className="duty-task-choices">
      {canReuse && !suggest && <button type="button" ref={opener} disabled={locked} onClick={()=>navigation.current?.(choose)}>이전 업무 불러오기</button>}
      {(pending || suggest) && begin && <button type="button" aria-haspopup="dialog" disabled={locked} onClick={()=>navigation.current?.(begin)}>진행 단계 연결</button>}
      {!pending && begin && complete && <button type="button" ref={actionRef} disabled={locked} onClick={()=>navigation.current?.(complete)}>단계 없이 완료</button>}
      {!pending && checklist && <button type="button" disabled={locked} onClick={checklist.open}>체크 항목 {checklist.count}건</button>}
    </div>
    {!main && !status && <p>{completed ? "완료한 업무입니다." : "등록된 진행 단계가 없습니다."}</p>}
  </section>;
}
