import { opsDate } from "./operations-model";

export type DotDates = { startOn: string; dueOn: string; mode: "undated" | "day" | "period" };

export function dotDates(plan?: { startOn: string | null; dueOn: string | null } | null): DotDates {
  const startOn = plan?.startOn ?? "", dueOn = plan?.dueOn ?? "";
  if (!startOn && !dueOn) return { mode: "undated", startOn, dueOn };
  return { mode: startOn === dueOn ? "day" : "period", startOn, dueOn };
}

export function validDotDates(dates: DotDates) {
  return dates.mode === "undated" || opsDate(dates.startOn) &&
    (dates.mode === "day" || opsDate(dates.dueOn) && dates.startOn <= dates.dueOn);
}

export function dotDateValues(dates: DotDates) {
  if (dates.mode === "undated") return { startOn: null, dueOn: null };
  return { startOn: dates.startOn, dueOn: dates.mode === "day" ? dates.startOn : dates.dueOn };
}

export function dotDateSummary(plan: { startOn: string | null; dueOn: string | null }) {
  if (plan.startOn && plan.dueOn && plan.startOn !== plan.dueOn) return plan.startOn + " ~ " + plan.dueOn;
  return plan.startOn || plan.dueOn || "날짜 미정";
}

export function DotPlanDates({ dates, change, cooperation = false }: { dates: DotDates; change: (dates: DotDates) => void; cooperation?: boolean }) {
  return <div className="workflow-dot-dates">
    <label>일정 구분<select value={dates.mode} onChange={e => change({ ...dates, mode: e.target.value as DotDates["mode"] })}>
      <option value="undated">날짜 미정</option><option value="day">{cooperation ? "하루 표시" : "하루"}</option><option value="period">{cooperation ? "협조 기간" : "기간"}</option>
    </select></label>
    {dates.mode !== "undated" && <label>{dates.mode === "day" ? (cooperation ? "캘린더 표시일" : "업무 날짜") : "시작일"}
      <input type="date" required value={dates.startOn} onChange={e => change({ ...dates, startOn: e.target.value })} /></label>}
    {dates.mode === "period" && <label>{cooperation ? "협조 마감일" : "마감일"}<input type="date" required min={dates.startOn || undefined}
      value={dates.dueOn} onChange={e => change({ ...dates, dueOn: e.target.value })} /></label>}
    {cooperation && dates.mode === "period" && dates.startOn && dates.startOn === dates.dueOn &&
      <small>시작과 끝이 같은 날이면 캘린더 표시일로 저장됩니다.</small>}
  </div>;
}
