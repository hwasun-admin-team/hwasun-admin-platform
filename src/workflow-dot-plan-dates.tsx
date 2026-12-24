import { opsDate } from "./operations-model";
import { dailyDotRange, firstDotDay, type DotPeriod } from "./workflow-dot-rounds";

export type DotDates = { startOn: string; dueOn: string; mode: "undated" | "day" | "period" | "daily" };

export function dotDates(plan?: { startOn: string | null; dueOn: string | null; daily?: boolean; occurrenceOn?: string | null } | null): DotDates {
  const startOn = plan?.startOn ?? "", dueOn = plan?.dueOn ?? "";
  if (plan?.daily && !plan.occurrenceOn) return { mode: "daily", startOn, dueOn };
  if (!startOn && !dueOn) return { mode: "undated", startOn, dueOn };
  return { mode: startOn === dueOn ? "day" : "period", startOn, dueOn };
}

export function validDotDates(dates: DotDates, period?: DotPeriod) {
  if (dates.mode === "daily") return !dailyDotRange(dates,period).error;
  return dates.mode === "undated" || opsDate(dates.startOn) &&
    (dates.mode === "day" || opsDate(dates.dueOn) && dates.startOn <= dates.dueOn);
}

export function dotDateValues(dates: DotDates) {
  if (dates.mode === "undated") return { startOn: null, dueOn: null };
  return { startOn: dates.startOn, dueOn: dates.mode === "day" ? dates.startOn : dates.dueOn };
}

export function dotDateSummary(plan: { startOn: string | null; dueOn: string | null; daily?: boolean; occurrenceOn?: string | null }) {
  if (plan.daily && !plan.occurrenceOn) {
    const range = dailyDotRange(plan);
    return range.error ? "매일 · 날짜 확인" : "매일 " + range.count + "회 · " + plan.startOn + " ~ " + plan.dueOn;
  }
  if (plan.startOn && plan.dueOn && plan.startOn !== plan.dueOn) return plan.startOn + " ~ " + plan.dueOn;
  return plan.startOn || plan.dueOn || "날짜 미정";
}

export function DotPlanDates({ dates, change, cooperation = false, dailyAllowed, period }: {
  dates: DotDates; change: (dates: DotDates) => void; cooperation?: boolean; dailyAllowed?: boolean; period?: DotPeriod;
}) {
  const daily = dates.mode === "daily";
  const range = dailyDotRange(dates, period);
  const first = firstDotDay(period) || undefined;
  const last = period?.dueOn || undefined;
  return <div className="workflow-dot-dates">
    <label>일정 구분<select value={dates.mode} onChange={e => {
      const mode = e.target.value as DotDates["mode"];
      change(mode === "daily" ? {mode, startOn: dates.startOn || first || "", dueOn: dates.dueOn || last || ""} : {...dates, mode});
    }}>
      <option value="undated">날짜 미정</option><option value="day">{cooperation ? "하루 표시" : "하루"}</option><option value="period">{cooperation ? "협조 기간" : "기간"}</option>
      {dailyAllowed && <option value="daily">매일 · 날짜별 완료</option>}
    </select></label>
    {dates.mode !== "undated" && <label>{dates.mode === "day" ? (cooperation ? "캘린더 표시일" : "업무 날짜") : "시작일"}
      <input type="date" required min={daily ? first : undefined} max={daily ? last : undefined} value={dates.startOn} onChange={e => change({ ...dates, startOn: e.target.value })} /></label>}
    {(dates.mode === "period" || daily) && <label>{daily ? "종료일 (포함)" : cooperation ? "협조 마감일" : "마감일"}<input type="date" required min={dates.startOn || (daily ? first : undefined)} max={daily ? last : undefined}
      value={dates.dueOn} onChange={e => change({ ...dates, dueOn: e.target.value })} /></label>}
    {daily && <small role={range.error ? "alert" : "status"}>{range.error ||
      "🔁 매일 " + range.count + "회 · 주말 포함. 지난 기록은 유지되고 매일 미완료로 시작합니다."}</small>}
    {cooperation && dates.mode === "period" && dates.startOn && dates.startOn === dates.dueOn &&
      <small>시작과 끝이 같은 날이면 캘린더 표시일로 저장됩니다.</small>}
  </div>;
}
