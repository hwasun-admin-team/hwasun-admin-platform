import { opsDate } from "./operations-model";
import type { SharedDutyRepeat } from "./shared-staff-duty-api";

// Extra ISO weekdays, beyond the first date's weekday. The original interval
// remains intact. The end date applies to the generated occurrences only.
export type DutyRepeatRule = { days?: number[]; until?: string };
type Plan = { repeat?: SharedDutyRepeat; repeatRule?: DutyRepeatRule };
export const dayNames = ["", "월", "화", "수", "목", "금", "토", "일"];
export const isoDay = (day: string) => new Date(day + "T00:00:00Z").getUTCDay() || 7;

export function repeatWeekdays(anchor: string, rule?: DutyRepeatRule) {
  return [...new Set([isoDay(anchor), ...rule?.days ?? []])].sort((a,b) => a-b);
}

export function repeatRuleError(repeat: Plan["repeat"], rule: unknown, anchor?: string | null): string {
  if (rule === undefined) return "";
  if (!repeat || !anchor || !rule || typeof rule !== "object" || Array.isArray(rule) ||
      Object.keys(rule).some(key => key !== "days" && key !== "until")) return "반복 주기와 첫 날짜를 확인해 주세요.";
  const {days, until} = rule as DutyRepeatRule;
  if (days !== undefined && (repeat !== "weekly" || !Array.isArray(days) || days.length < 1 || days.length > 7 ||
      new Set(days).size !== days.length || days.some(day => !Number.isInteger(day) || day < 1 || day > 7))) {
    return "반복 요일을 확인해 주세요.";
  }
  if (until !== undefined && (!opsDate(until) || until < anchor)) return "반복 종료일은 첫 날짜와 같거나 늦어야 합니다.";
  return "";
}

export function repeatLabel({repeat, repeatRule}: Plan, anchor?: string | null) {
  if (!repeat) return "반복 표시만";
  const days = repeat === "weekly" && anchor ? " " + repeatWeekdays(anchor,repeatRule).map(day => dayNames[day]).join("·") : "";
  const label = {daily:"매일",weekly:"매주",monthly:"매월"}[repeat];
  return label + days + (repeatRule?.until ? " · " + repeatRule.until + "까지" : "");
}
