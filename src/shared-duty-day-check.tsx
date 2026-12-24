import type { SharedDuty } from "./shared-staff-duty-api";
import "./shared-duty-day-check.css";

export type RecordDutyDay = (task:SharedDuty, date:string, done:boolean, checkIndex?:number) => Promise<boolean>;
export type ChangeDutyDay = (date:string, done:boolean, checkIndex?:number)=>Promise<boolean>;
type Props = {task:SharedDuty; date:string; disabled:boolean; onChange?:ChangeDutyDay; working?:boolean};

export function DutyDayItems({task,date,disabled,onChange}:Props) {
  const items=task.structure?.checklist;
  if (!items?.length || !task.occurrenceChecks || !task.completedOccurrences) return null;
  const finished=!!task.completedAt || !!task.completedOccurrences[date];
  const checks=task.occurrenceChecks[date];
  const count=items.filter((_,index)=>checks?.[index]).length;
  return <details className="duty-day-items" open={!finished && items.length<=4}>
    <summary>{finished ? "체크 기록" : "이날 체크"} · {count}/{items.length}</summary>
    {items.map((item,index)=><label key={index}>
      <input type="checkbox" checked={!!checks?.[index]}
        aria-label={date+" · "+item.title} disabled={!onChange || disabled || finished}
        onChange={e=>void onChange?.(date,e.currentTarget.checked,index)} />
      <span>{item.title}</span>
    </label>)}
    {finished && onChange && !task.completedAt && <small>체크를 바꾸려면 이날의 완료를 먼저 취소하세요.</small>}
  </details>;
}

/** Rendering requires the server's occurrence projection. Never fall back to final completion. */
export function DutyDayCheck({task,date,disabled,onChange,working}:Props) {
  if (task.completedAt || !task.completedOccurrences || !task.calendar?.repeat) return null;
  const done = !!task.completedOccurrences[date];
  const pending = !done && task.structure?.checklist.some((_,index)=>!task.occurrenceChecks?.[date]?.[index]);
  const label = done ? "완료 취소" : "이날 완료";
  return <div className="duty-day-check" data-occurrence-date={date} data-done={done}
    data-receipt-working={working && onChange && !done || undefined}>
    <span role="status"><span aria-hidden="true">{done ? "✅" : "📅"}</span> <time dateTime={date}>{date}</time>
      {" · "}{done ? "회차 완료" : pending ? "먼저 항목을 체크하세요" : "미완료"}</span>
    <DutyDayItems task={task} date={date} disabled={disabled} onChange={onChange} />
    {onChange && <button type="button" disabled={disabled || pending}
      aria-label={task.title + " · " + date + " " + label} onClick={() => void onChange(date,!done)}>{label}</button>}
  </div>;
}
