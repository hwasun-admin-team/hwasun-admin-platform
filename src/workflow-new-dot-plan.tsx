import { useState } from "react";
import { materialByOwner, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import type { WorkflowDotPlanDraft } from "./staff-workflow-dot-plans-api";
import { dailyDotRange, roundGroup, type DotPeriod } from "./workflow-dot-rounds";
import { DotPlanDates, dotDates, dotDateValues, dotDateSummary, type DotDates } from "./workflow-dot-plan-dates";

export type DotPlanPerson = { id: string; name: string; team: string | null };

export function NewWorkflowDotPlan({ stepKey, dotKey, value, people, onChange, period, evidenceHint }: {
  stepKey: string; dotKey: string; value?: WorkflowDotPlanDraft; people: DotPlanPerson[];
  period?: DotPeriod;
  evidenceHint?: string;
  onChange: (next: WorkflowDotPlanDraft) => void;
}) {
  const plan = value ?? {stepKey,dotKey,occurrenceOn:null,startOn:null,dueOn:null,assigneeId:null,note:""};
  const [dates,setDates] = useState(() => dotDates(value));
  function schedule(next:DotDates) {
    setDates(next);
    const updated: WorkflowDotPlanDraft = {...plan,...dotDateValues(next)};
    if (next.mode === "daily") updated.daily = true;
    else delete updated.daily;
    onChange(updated);
  }
  const recipient = people.find(person => person.id === plan.assigneeId);
  return <details className="sw-stage-plan-request">
    <summary><span>점 업무 일정·협조</span><small>{value ?
      " · " + [dotDateSummary(plan),recipient?.name].filter(Boolean).join(" · ") : !roundGroup(dotKey) && " · 매일 반복"}</small></summary>
    <DotPlanDates dates={dates} change={schedule} cooperation={!!plan.assigneeId} period={period} dailyAllowed={!roundGroup(dotKey)} />
    <label>협조 담당자<select value={plan.assigneeId ?? ""} onChange={e => onChange({...plan,assigneeId:e.target.value || null,note:e.target.value ? plan.note : ""})}>
      <option value="">지정 안 함</option>
      {plan.assigneeId && !recipient && <option value={plan.assigneeId} disabled>담당자 다시 선택</option>}
      {people.map(person => <option key={person.id} value={person.id}>{person.name}{person.team && " · " + person.team}</option>)}
    </select></label>
    {recipient && dates.mode === "daily" && dailyDotRange(dates,period).count > 0 &&
      <small>{recipient.name}님에게 날짜별 협조 {dailyDotRange(dates,period).count}건을 배정합니다.</small>}
    {needsNewMaterial(evidenceHint) && <small role="status">자료 등록·알림 · {recipient && !materialByOwner(evidenceHint)
      ? recipient.name : "업무 담당자"} · {materialPerDay(evidenceHint) && dates.mode === "daily" ? "날짜별" : "한 번"}</small>}
    {plan.assigneeId && <label>협조 요청 내용<textarea rows={2} required maxLength={2000} value={plan.note}
      onChange={e => onChange({...plan,note:e.target.value})} /></label>}
  </details>;
}
