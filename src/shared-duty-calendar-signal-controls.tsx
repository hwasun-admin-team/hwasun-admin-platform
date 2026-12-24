import { DueTodayMark } from "./duty-late-badge";
import { dotDeadlineLabel, noSignalFilters, type CalendarSignalFilters, type DotSignals } from "./shared-duty-calendar-signals";

export function AppliedCalendarFilters({ filters, reset }: { filters: CalendarSignalFilters; reset: () => void }) {
  const options = [
    filters.team,
    { "": "", cooperation: "협조 업무", received: "받은 협조", sent: "보낸 협조" }[filters.help],
    { "": "", soon: "마감 임박", overdue: "기한초과" }[filters.deadline],
  ].filter(Boolean);
  if (!options.length) return null;
  return <button type="button" className="calendar-applied-filters" onClick={reset}>
    <span>{options.join(" · ")}</span> <strong>필터 해제</strong>
  </button>;
}

export function CalendarSignalControls({ filters, change }: {
  filters: CalendarSignalFilters; change: (filters: CalendarSignalFilters) => void;
}) {
  const active = Object.values(filters).filter(Boolean).length;
  return <fieldset className="shared-calendar-signal-filters">
    <legend>캘린더 필터{active > 0 && ` · ${active}개 적용`}</legend>
    <div>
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
    {filters.help && filters.deadline && <p className="shared-calendar-cooperation-guide">{filters.deadline === "overdue"
      ? "별도 마감일이 지난 미완료 협조만 표시합니다." : "오늘부터 3일 이내에 마감하는 미완료 협조만 표시합니다."}</p>}
  </fieldset>;
}

export function CalendarDoneMark({ shape = "bar", cooperation = false }: { shape?: "bar" | "dot"; cooperation?: boolean }) {
  if (shape === "dot") return <DotSymbol cooperation={cooperation} done />;
  return <svg className="shared-calendar-done-mark" aria-hidden="true" viewBox="0 0 16 16">
    <circle cx="8" cy="8" r="7" fill="#ececec" stroke="currentColor" />
    <path d="M4 8.3 6.9 11 12 5.4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function DotSymbol({ cooperation, done = false }: Pick<DotSignals, "cooperation"> & { done?: boolean }) {
  // Fit the check *inside* the original symbol, including on four-dot days.
  if (done) return cooperation ? <svg aria-hidden="true" className="shared-calendar-dot-bulb shared-calendar-done-mark"
    viewBox="0 0 16 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M5.4 12c0-1.4-.8-1.8-1.9-3.1A5.6 5.6 0 1 1 12.5 9c-1.1 1.3-1.9 1.6-1.9 3z" fill="currentColor" />
    <path d="M5.9 14.4h4.2M7 16.8h2" />
    <path className="shared-calendar-completion-check" d="M4.9 6.3 7.1 8.5 11.2 4.2" strokeLinejoin="round" />
  </svg> : <svg aria-hidden="true" className="shared-duty-calendar-dot shared-calendar-done-mark" viewBox="0 0 16 16">
    <circle cx="8" cy="8" r="7.6" fill="currentColor" />
    <path className="shared-calendar-completion-check" d="M3.9 8.1 6.8 11 12.1 5.4" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
  return cooperation ? <svg aria-hidden="true" className="shared-calendar-dot-bulb" viewBox="0 0 16 18" fill="none" stroke="#000" strokeWidth="1.7" strokeLinecap="round">
    <path d="M5.6 12.3c0-1.7-.4-2.1-1.4-3.3A4.9 4.9 0 1 1 12 9c-1 1.2-1.6 1.7-1.6 3.3z" fill="currentColor" /><path d="M6 14.5h4M7 16.5h2" />
  </svg> : <span className="shared-duty-calendar-dot" aria-hidden="true" />;
}
export function DotDeadlineMark({ deadline, daysLeft }: Pick<DotSignals, "deadline" | "daysLeft">) {
  if (!deadline) return null;
  return <span aria-hidden="true" data-deadline-state={deadline} className={
    deadline === "overdue" ? "calendar-dot-late" : daysLeft === 0 ? "calendar-dot-today" : "calendar-dot-soon"}>
    {daysLeft === 0 && <DueTodayMark />}
  </span>;
}

export function DeadlineSymbol({ deadline, daysLeft = null }: Pick<DotSignals,"deadline"> & {daysLeft?: number | null}) {
  if (!deadline) return null;
  return <span className="shared-calendar-deadline-signal" data-deadline-state={deadline} data-days-left={daysLeft} aria-hidden="true">
    {deadline === "overdue" ? "!!" : daysLeft === 0 ? <>
      <DueTodayMark /><span className="calendar-ribbon-countdown">오늘 마감</span>
    </> : <>
      <span className="calendar-ribbon-compact">D</span>
      <span className="calendar-ribbon-countdown">{dotDeadlineLabel({ deadline, daysLeft })}</span>
    </>}
  </span>;
}
