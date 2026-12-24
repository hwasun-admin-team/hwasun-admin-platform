import { useEffect, useState } from "react";
import { seoulToday } from "./directory-presentation";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import "./workflow-dot-daily.css";

export function WorkflowDailyChecks({ rows, disabled, onToggle }: {
  rows: WorkflowDotPlan[];
  disabled?: boolean;
  onToggle?: (row: WorkflowDotPlan) => void;
}) {
  const [today,setToday] = useState(() => seoulToday());
  const [selected,setSelected] = useState<string>();
  useEffect(() => {
    // Track midnight in Seoul, including a laptop waking from sleep.
    const tick = () => setToday(seoulToday());
    const timer = window.setTimeout(tick, Math.max(100, Date.parse(today+"T00:00:00+09:00") + 86400000 - Date.now() + 50));
    window.addEventListener("focus", tick);
    return () => { clearTimeout(timer); window.removeEventListener("focus",tick); };
  }, [today]);
  const days = rows.filter(row => row.daily && row.occurrenceOn)
    .sort((a,b)=>a.occurrenceOn!.localeCompare(b.occurrenceOn!));
  const plan = days.find(row => row.occurrenceOn === (selected || today)) ||
    days.find(row => row.occurrenceOn! >= today) || days[days.length-1];
  if (!plan) return null;
  const day = plan.occurrenceOn!;
  const label = plan.done ? "완료 취소" : "완료";
  const pending = day > today;
  const status = (row: WorkflowDotPlan) => row.done ? "완료" : row.occurrenceOn! > today ? "예정" : "미완료";
  return <section className="sw-daily-checks" aria-label={plan.dotTitle+" 날짜별 완료"}>
    <div role="status">
      <strong>🔁 매일 · {days.filter(row=>row.done).length}/{days.length}일 완료</strong>
      {plan.assigneeName && <span>협조 {plan.assigneeName}</span>}
      {pending && <span>해당 날짜부터 완료할 수 있어요.</span>}
    </div>
    <select aria-label={plan.dotTitle+" 완료 날짜"} value={day} onChange={event =>
      setSelected(event.currentTarget.value === today ? undefined : event.currentTarget.value)}>
      {days.map(row => <option key={row.id} value={row.occurrenceOn!}>
        {row.occurrenceOn === today ? "오늘 · " : ""}{row.occurrenceOn} · {status(row)}
      </option>)}
    </select>
    {onToggle && (plan.canWork || plan.canManage) &&
      <button type="button" data-completed={plan.done || undefined} disabled={disabled || pending}
        aria-label={plan.dotTitle + " · " + day + " " + label}
        onClick={() => onToggle(plan)}>{day === today ? "오늘 " : ""}{label}</button>}
  </section>;
}
