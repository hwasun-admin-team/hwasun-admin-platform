import type { TodayTimelineRow } from "./today-timeline-model";
import type { ReceivedHelpRow } from "./received-help";
import { todayDutyHref } from "./today-overdue";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { stageHelpHref } from "./staff-workflow-help-address";

export type AgendaEntry = {
  key:string; title:string; href:string; detail:string; label:string;
  due?:string|null; cooperation?:boolean; done?:boolean;
};

export function timelineEntry(row:TodayTimelineRow, today:string):AgendaEntry {
  const cooperation=row.shared && row.kind==="plan";
  const href=row.kind==="plan" ? dotAssignmentHref(row.plan.id)
    : todayDutyHref(row.task.id,row.childIndex,row.recurring ? row.occurrenceOn??today : undefined);
  const when=row.startTime || (row.endTime ? row.endTime+"까지" : "");
  const deadline=row.dueOn===today ? "오늘 마감" : row.dueOn ? row.dueOn.slice(5).replace("-","/")+" 마감" : "";
  return {key:row.key,title:row.title,href,cooperation,due:row.dueOn,done:row.done,
    label:row.done?"완료":cooperation?"협조 업무":row.shared?"공유 업무":"내 업무",
    detail:[when,deadline,row.parentTitle].filter(Boolean).join(" · ")};
}

// Use the same actionable set for the count, the cooperation lane and the assistant.
export function remainingAgenda(rows:readonly TodayTimelineRow[],help:readonly ReceivedHelpRow[],
  reviews:readonly ReceivedHelpRow[],actorId:string,today:string) {
  const entries=rows.filter(row=>!row.done && (!row.shared || (row.kind==="plan"
    ? row.canComplete : row.task.assigneeId===actorId))).map(row=>timelineEntry(row,today));
  for (const row of [...help,...reviews]) {
    const r=row.request;
    const review=r.senderId===actorId && r.recipientId!==actorId && r.state==="answered" && r.canResolve;
    const reply=r.recipientId===actorId && r.senderId!==actorId && r.canAnswer && !row.waiting;
    if(row.done||(!review&&!reply)) continue;
    entries.push({key:row.key,title:row.title,href:stageHelpHref(r.id),cooperation:true,
      detail:row.context,label:review?"답변 검토":"답변 필요"});
  }
  return entries;
}

export const lookupLabels={
  overdue:"기한 지난 업무", due:"오늘 마감", cooperation:"처리할 협조", cooperationDue:"오늘 마감인 협조",
};
export type AgendaLookup={kind:"lookup";filter:keyof typeof lookupLabels};
export function agendaLookup(text:string):AgendaLookup|undefined {
  const q=text.replace(/[\s?!.,。！？]+/g,"")
    .replace(/^(?:내가|나의|내(?!일))/,"")
    .replace(/(?:을|를|만|이|가|은|는)?(?:알려|보여|정리해|뭐야|있어|찾아|조회해?|검색해?)?(?:줘요?|주세요)?$/,"");
  if (/^(?:(?:기한|마감)(?:이|을)?(?:지난|넘긴|지났어|경과)|지연된?|연체된?)(?:업무|일정|할일|것|건)?$/.test(q))
    return {kind:"lookup",filter:"overdue"};
  if (/^(?:오늘(?:이)?마감(?:인)?|오늘까지(?:인)?|마감이오늘인)(?:업무|일정|할일|건|것)?$/.test(q))
    return {kind:"lookup",filter:"due"};
  if (/^(?:오늘(?:이)?마감(?:인)?|오늘까지(?:인|답해야하는|처리할|회신할)?|마감이오늘인)(?:협조(?:업무|요청)?|요청)$/.test(q))
    return {kind:"lookup",filter:"cooperationDue"};
  if (/^(?:오늘)?(?:처리할|남은|해야할|미완료)?협조(?:업무|요청)?$/.test(q))
    return {kind:"lookup",filter:"cooperation"};
}
