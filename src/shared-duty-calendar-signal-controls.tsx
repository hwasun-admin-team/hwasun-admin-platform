import { useId } from "react";
import { noSignalFilters, type CalendarSignalFilters, type DotSignals } from "./shared-duty-calendar-signals";

export function CalendarSignalControls({ filters, change }: {
  filters: CalendarSignalFilters; change: (filters: CalendarSignalFilters) => void;
}) {
  const id = useId();
  const active = Object.values(filters).filter(Boolean).length;
  return <details className="shared-calendar-signal-filters">
    <summary aria-controls={id}>팀·협조·마감 필터{active > 0 && ` · ${active}개 적용`}</summary>
    <div id={id}>
      <label>주관 팀<select value={filters.team} onChange={e => change({ ...filters, team: e.currentTarget.value as CalendarSignalFilters["team"] })}>
        <option value="">모든 팀</option><option>교육팀</option><option>행정팀</option>
      </select></label>
      <label>협조 요청<select value={filters.help} onChange={e => change({ ...filters, help: e.currentTarget.value as CalendarSignalFilters["help"] })}>
        <option value="">모든 업무</option><option value="cooperation">협조 업무</option>
        <option value="received">받은 협조</option><option value="sent">보낸 협조</option>
      </select></label>
      <label>마감 상태<select value={filters.deadline} onChange={e => change({ ...filters, deadline: e.currentTarget.value as CalendarSignalFilters["deadline"] })}>
        <option value="">마감 조건 없음</option><option value="soon">마감 임박 (D-3~당일)</option><option value="overdue">기한초과</option>
      </select></label>
      {active > 0 && <button type="button" onClick={() => change(noSignalFilters)}>필터 초기화</button>}
    </div>
    {filters.help && filters.deadline && <p className="shared-calendar-cooperation-guide">협조 요청을 보려면 마감 조건을 해제하세요.</p>}
  </details>;
}

export function DotSymbol({ cooperation }: Pick<DotSignals, "cooperation">) {
  return cooperation ? <svg aria-hidden="true" className="shared-calendar-dot-bulb" viewBox="0 0 16 18" fill="none" stroke="#000" strokeWidth="1.7" strokeLinecap="round">
    <path d="M5.6 12.3c0-1.7-.4-2.1-1.4-3.3A4.9 4.9 0 1 1 12 9c-1 1.2-1.6 1.7-1.6 3.3z" fill="currentColor" /><path d="M6 14.5h4M7 16.5h2" />
  </svg> : <span className="shared-duty-calendar-dot" aria-hidden="true" />;
}
export function DeadlineSymbol({ deadline }: Pick<DotSignals,"deadline">) {
  return deadline ? <span className="shared-calendar-deadline-signal" data-deadline-state={deadline} aria-hidden="true">{deadline === "overdue" ? "!!" : "!"}</span> : null;
}
