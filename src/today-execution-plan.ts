import type { AnalysisIntent } from "./today-analysis-intent";
import type { TodayTimelineRow } from "./today-timeline-model";
import type { WorkflowMapSnapshot } from "./staff-workflow-map";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import type { StaffReminder } from "./staff-request-reminders";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { isDutyAssignedTo } from "./shared-duty-assignees";
import { calendarPersonalDone } from "./shared-duty-calendar-signals";
import { todayDutyHref, type useTodayOverdue } from "./today-overdue";
import { stageHelpHref } from "./staff-workflow-help-address";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { nextAction } from "./today-work-guide";
import { dutyDateAdd } from "./staff-duty-progress";

export type AnalysisSources = {
  today:string; actorId:string; rows:readonly TodayTimelineRow[]; tasks:readonly SharedDuty[];
  plans:readonly WorkflowDotPlan[]; requests?: readonly StageHelpRequest[]; priority:readonly StaffReminder[];
  late:ReturnType<typeof useTodayOverdue>["rows"];
};

export type PlanItem = {
  id:string; title:string; href:string; role:string; next:string; facts:string[];
  caseId?:string; due?:string|null; wait?:boolean; review?:boolean; caution?:boolean; important?:boolean;
  reminder?:boolean; unlocks:number; linked:string[]; needs:string[];
};
const compact=(s:string)=>s.toLocaleLowerCase("ko").replace(/[^a-z0-9가-힣]/g,"");
const clip=(s:string)=>s.length>120?s.slice(0,119)+"…":s;
const incomplete=/아직|미발급|발급\s*전|안\s*(나|왔|됐|되)|없[어요습]|못했|불가|보류|준비\s*중/;

// Only explicit links establish dependencies. Matching names never grants access to another case.
export function executionPlan(s:AnalysisSources, intent:AnalysisIntent, snapshot?:WorkflowMapSnapshot) {
  const {actorId,today}=s;
  const items=new Map<string,PlanItem>();
  const reminders=new Set(s.priority.filter(r=>r.remindedAt && r.direction==="received").map(r=>r.source+":"+r.id));
  function put(item:Omit<PlanItem,"unlocks"|"linked"|"needs">){
    if(!items.has(item.id))items.set(item.id,{...item,reminder:reminders.has(item.id),unlocks:0,linked:[],needs:[]});
  }
  const mine=new Map(s.tasks.filter(task=>actorId&&task.assignmentRole!=="viewer"&&isDutyAssignedTo(task,actorId)).map(task=>[task.id,task]));
  const work=new Map(snapshot?.cases.filter(c=>mine.has(c.id)).map(c=>[c.id,c]));
  function duty(task:SharedDuty, title:string, href:string, due?:string|null, child?:number) {
    if(task.completedAt||calendarPersonalDone(task,child)||!mine.has(task.id))return;
    const joint=task.assigneeId!==actorId;
    const checked=new Set(task.completedSubtasks?.map(c=>c.index));
    const todo=task.structure?.checklist.filter((_,i)=>!checked.has(i))??[];
    const facts:string[]=[];
    const record=work.get(task.id);
    let next="업무를 열어 내용을 확인하고 처리한 뒤 완료하세요.";
    if(child!==undefined)facts.push("상위 업무 · "+task.title);
    if(todo.length&&child===undefined){
      facts.push("남은 체크 항목 "+todo.length+"건");
      next="‘"+todo[0].title+"’부터 확인하세요. 항목을 모두 마쳐야 전체를 완료할 수 있습니다.";
    }
    if(record && !record.recurring && child===undefined){
      const stages=record.stages.filter(stage=>stage.status!=="skipped"&&stage.status!=="not_applicable");
      const pending=stages.filter(stage=>stage.status!=="done").sort((a,b)=>a.position-b.position);
      const active=pending[0];
      facts.push("단계 "+(stages.length-pending.length)+"/"+stages.length+" 완료 · 자료 "+record.materialCount+"개");
      if(active){
        const dots=active.dots.filter(d=>!d.done);
        facts.push(active.title+" · 자료 "+active.materialCount+"개 · 남은 점 업무 "+dots.length+"건");
        const first=dots.find(dot=>dot.important)??dots[0];
        if(first)facts.push(first.title+" · 연결 자료 "+first.materialCount+"개");
        if(!todo.length)next=first?"‘"+active.title+"’에서 ‘"+first.title+"’의 담당과 진행 여부를 확인하세요.":"‘"+active.title+"’ 단계의 결과를 확인하고 진행 상태를 정리하세요.";
      }else if(stages.length&&!todo.length) next="진행 단계가 모두 끝났습니다. 전체 업무의 마감 여부를 확인하세요.";
    }
    if(joint)next="공동 담당 범위를 확인해 내 항목만 처리하세요. 전체 완료는 대표 담당자가 맡습니다.";
    put({id:"work:"+href,caseId:task.id,href,title,role:joint?"공동 담당":"내 업무",due,next,facts,important:task.calendar?.importance==="high"});
  }
  function dot(plan:WorkflowDotPlan,due?:string|null) {
    if(plan.done||!plan.canWork||(plan.assigneeId??plan.requesterId)!==actorId)return;
    const facts=[plan.caseTitle+" · "+plan.stepTitle];
    if(plan.note)facts.push("요청 · "+clip(plan.note));
    if(plan.response.trim()||plan.files.length)facts.push("제출 기록 있음 · 직접 완료 전");
    const assigned=plan.requesterId!==actorId;
    put({id:"dot:"+plan.id,href:dotAssignmentHref(plan.id),title:plan.dotTitle,due,facts,
      role:assigned?"받은 점 업무":"점 업무",next:assigned?nextAction(plan,false):"점 업무를 처리하고 완료하세요."});
  }
  for(const r of s.rows){
    if(r.done)continue;
    if(r.kind==="plan")dot(r.plan,r.dueOn);
    else duty(r.task,r.title,todayDutyHref(r.task.id,r.childIndex,r.recurring?(r.occurrenceOn??today):undefined),r.dueOn,r.childIndex);
  }
  for(const row of s.late){
    const query=new URLSearchParams(row.href);
    const task=mine.get(query.get("resultDuty")??"");
    const plan=s.plans.find(p=>p.id===query.get("dotAssignment"));
    if(task)duty(task,row.title,row.href,row.dueOn,query.has("resultChild")?Number(query.get("resultChild")):undefined);
    if(plan)dot(plan,row.dueOn);
  }
  const included=new Set([...items.values()].map(v=>v.caseId));
  for(const task of mine.values()) {
    if(included.has(task.id)||task.calendar?.recurring||task.completedAt)continue;
    const soon=task.dueOn&&task.dueOn>today&&task.dueOn<=dutyDateAdd(today,7);
    if(soon||(!task.dueOn&&intent.terms.length))duty(task,task.title,todayDutyHref(task.id),task.dueOn);
  }
  for(const r of s.requests??[]){
    const sent=r.senderId===actorId;
    if(!actorId||(!sent&&r.recipientId!==actorId)||r.senderId===r.recipientId||r.state==="resolved")continue;
    const review=sent&&r.state==="answered"&&r.canResolve;
    const wait=!review&&(sent||!r.canAnswer||r.state==="answered");
    const caution=!!r.response&&incomplete.test(r.response);
    const facts=[r.stepTitle+" · "+(sent?r.recipientName:r.senderName),...new Set([r.dotTitle,r.material].filter((x):x is string=>!!x))];
    if(r.note)facts.push("요청 · "+clip(r.note));
    if(r.response)facts.push("답변 · "+clip(r.response));
    if(r.files.length)facts.push("회신 첨부 · "+r.files.map(f=>f.name).join(", "));
    if(caution)facts.push("답변에 지연이나 보완을 뜻할 수 있는 표현이 있습니다. 제출 여부는 원문에서 확인하세요.");
    put({id:"stage:"+r.id,title:r.caseTitle,role:review?"내가 답변 확인":sent?"보낸 요청":r.state==="answered"?"요청자 확인 대기":"받은 자료 요청",
      href:stageHelpHref(r.id),next:nextAction(r,sent),wait,review,caution,facts});
  }

  const byCase=new Map<string,PlanItem>();
  for(const entry of items.values())if(entry.caseId&&!entry.href.includes("resultChild=")&&!mine.get(entry.caseId)?.calendar?.recurring)byCase.set(entry.caseId,entry);
  for(const link of snapshot?.links??[]){
    if(link.completedAt||link.recurring||link.occurrenceOn||link.childIndex!=null)continue;
    const parent=byCase.get(link.caseId),prior=byCase.get(link.dutyId);
    const stage=work.get(link.caseId)?.stages.find(x=>x.key===link.stepKey);
    if(!parent||!prior||parent===prior||!stage||["done","skipped","not_applicable"].includes(stage.status))continue;
    if(parent.needs.includes(prior.id))continue;
    parent.needs.push(prior.id);
    parent.facts.unshift(stage.title+" 단계에 ‘"+prior.title+"’이 미완료로 연결되어 있습니다.");
    prior.unlocks++;
    prior.facts.unshift("연결 업무 · "+parent.title+" › "+stage.title);
  }
  for(const ref of snapshot?.dotReferences??[]){
    const a=byCase.get(ref.sourceCaseId),b=byCase.get(ref.targetCaseId);
    if(!a||!b||a===b||ref.done)continue;
    b.linked.push(a.id);
    b.facts.push("참조하는 점 업무 · "+a.title+" › "+ref.sourceDotTitle+" (완료 전)");
  }
  const matches=(entry:PlanItem)=>!intent.terms.length||intent.terms.some(q=>compact([entry.title,entry.role,...entry.facts].join(" ")).includes(compact(q)));
  const list=[...items.values()].filter(matches);
  const includedIds=new Set(list.map(row=>row.id));
  for(const row of list)for(const k of [...row.needs,...row.linked]){
    if(!includedIds.has(k)&&items.has(k)){list.push(items.get(k)!);includedIds.add(k);}
  }
  const rank=(x:PlanItem)=>x.reminder?0:x.due&&x.due<today?1:x.review?2:x.due===today?3:x.unlocks?4:x.important?5:6;
  const sorted=list.filter(r=>!r.wait).sort((a,b)=>rank(a)-rank(b)||(a.due??"9999").localeCompare(b.due??"9999")||b.unlocks-a.unlocks);
  const order:PlanItem[]=[];
  const visited=new Set<string>();
  const visiting=new Set<string>();
  function visit(item:PlanItem) {
    if(visited.has(item.id))return;
    if(visiting.has(item.id)){
      item.facts.unshift("업무 연결이 순환합니다. 담당자와 처리 순서를 확인하세요.");return;
    }
    visiting.add(item.id);
    for(const id of item.needs)visit(items.get(id)!);
    visiting.delete(item.id);visited.add(item.id);order.push(item);
  }
  sorted.forEach(visit);
  return {order,waiting:list.filter(r=>r.wait)};
}
