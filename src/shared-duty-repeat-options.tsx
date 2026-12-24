import { useId } from "react";
import { opsDate } from "./operations-model";
import { dutyDateAdd } from "./staff-duty-progress";
import { dutyCalendarOccurrences } from "./shared-duty-calendar-layout";
import { dayNames, isoDay, repeatRuleError, repeatWeekdays, type DutyRepeatRule } from "./shared-duty-repeat-rule";
import { defaultSharedDutyCalendar, type SharedDutyRepeat } from "./shared-staff-duty-api";
import "./shared-duty-repeat-options.css";

type Props = {
  anchor: string; repeat: SharedDutyRepeat; rule?: DutyRepeatRule;
  onChange: (rule?: DutyRepeatRule) => void;
};

export function RepeatOptions({anchor,repeat,rule,onChange}:Props) {
  const id = useId();
  if (!opsDate(anchor)) return null;
  const base = isoDay(anchor);
  const selected = repeatWeekdays(anchor, rule);
  const problem = repeatRuleError(repeat, rule, anchor);
  const previewEnd = dutyDateAdd(anchor,97);
  const planned = problem ? [] : dutyCalendarOccurrences({
    dueOn:anchor, calendar:{...defaultSharedDutyCalendar, recurring:true, repeat, repeatRule:rule}
  },undefined,{start:anchor,end:previewEnd > "2200-12-31" ? "2200-12-31" : previewEnd}).slice(1,4);
  function update(days?: number[], until?: string) {
    onChange(!days?.length && !until ? undefined : {
      ...(days?.length ? {days} : {}), ...(until ? {until} : {})
    });
  }
  return <div className="duty-repeat-options">
    {repeat === "weekly" && <div role="group" aria-label="반복 요일" aria-describedby={id}>
      <div className="duty-repeat-week">
        {dayNames.slice(1).map((day,index)=>{
          const n=index+1;
          return <button type="button" key={n} aria-label={day+"요일"} disabled={n===base}
            aria-pressed={selected.includes(n)} onClick={() => {
              const days = selected.filter(d=>d!==base && d!==n);
              if (!selected.includes(n)) days.push(n);
              update(days.sort((a,b)=>a-b), rule?.until);
            }}>{day}</button>;
        })}
      </div>
      <small id={id}>첫 날짜의 {dayNames[base]}요일은 포함됩니다. 다른 요일도 선택할 수 있습니다.</small>
    </div>}
    <label>반복 종료일 (선택)
      <input type="date" min={anchor} max="2200-12-31" value={rule?.until ?? ""}
        aria-invalid={!!problem} onChange={e=>update(rule?.days,e.currentTarget.value || undefined)} />
    </label>
    {problem ? <span role="alert">{problem}</span> : <div className="duty-repeat-preview" role="status">
      <b>첫 일정 {anchor.slice(5).replace("-", ".")}</b>
      <span>{planned.length ? "다음 일정 " + planned.map(({from}) =>
        from.slice(5).replace("-", ".")+"("+dayNames[isoDay(from)]+")").join(" · ") : "기간 내 다음 일정이 없습니다."}</span>
    </div>}
    <small>{rule?.until ? "종료일 포함" : "종료일을 비우면 계속 반복"} · 최종 완료하면 이후 반복이 끝납니다.</small>
  </div>;
}
