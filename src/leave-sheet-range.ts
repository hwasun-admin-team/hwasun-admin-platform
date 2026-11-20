import { isLeaveDate, workingAllocations } from "./leave-model";
import type { LeaveAllocation, LeaveForm, LeaveKind, LeaveSheetCategory, LeaveSheetRange } from "./leave-types";

const hoursPerDay: Record<LeaveSheetCategory, number> = {
  annual: 8, half: 4, quarter: 2, hourly: 1, sick: 8, family: 8, other: 8,
};

export function isSheetCategory(value: unknown): value is LeaveSheetCategory {
  return typeof value === "string" && Object.hasOwn(hoursPerDay, value);
}

export function ledgerKind(category: LeaveSheetCategory): LeaveKind {
  return category === "half" || category === "quarter" || category === "hourly" ? "annual" : category;
}

export function sheetDefaultTimes(category: LeaveSheetCategory) {
  return { startTime: "09:00", endTime: `${9 + hoursPerDay[category]}:00` };
}

export function sheetCategoryFor(form: LeaveForm, rows: readonly LeaveAllocation[]): LeaveSheetCategory | null {
  if (form.sheetRange) return form.sheetRange.category;
  if (form.kind !== "annual") return form.kind;
  const units = rows[0]?.units;
  if (!rows.every(row => row.units === units)) return null;
  if (units === 4) return "annual";
  if (units === 2) return "half";
  if (units === 1) return "quarter";
  if (units === 0.5) return "hourly";
  return null;
}

/** Each ledger row is a whole-hour interval. Split an edited total across the
 * eligible days, with any remaining hours on the earlier dates. */
export function sheetAllocations(range: LeaveSheetRange, requestedDays: string | null = null, times?: { startTime: string; endTime: string }): LeaveAllocation[] {
  const { start, end, category } = range;
  const dayMs = 86_400_000;
  if (!isLeaveDate(start) || !isLeaveDate(end) || end < start || Date.parse(end) - Date.parse(start) >= 366 * dayMs) {
    throw new Error("시작일과 종료일을 366일 이내로 선택하세요.");
  }
  const days = ledgerKind(category) === "annual" && !(range.categories ?? []).some(value => ledgerKind(value) !== "annual")
    ? workingAllocations(start, end).map(row => row.date)
    : Array.from({ length: (Date.parse(end) - Date.parse(start)) / dayMs + 1 },
        (_, index) => new Date(Date.parse(start) + index * dayMs).toISOString().slice(0, 10));
  if (!days.length) throw new Error("선택한 기간에 연차를 사용할 근무일이 없습니다.");
  if (times) {
    if (!/^(09|1[0-6]):00$/.test(times.startTime) || !/^1[0-7]:00$/.test(times.endTime) || times.endTime <= times.startTime)
      throw new Error("09시부터 17시 사이에서 종료 시간을 시작 시간보다 늦게 선택하세요.");
    const hours = Number(times.endTime.slice(0, 2)) - Number(times.startTime.slice(0, 2));
    return days.map(date => ({ date, ...times, units: hours / 2 }));
  }
  const hours = requestedDays === null ? days.length * hoursPerDay[category] : Number(requestedDays) * 8;
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > days.length * 8) {
    throw new Error(`신청일수는 0.125일 단위로 0.125일부터 ${days.length}일까지 입력하세요.`);
  }
  return days.flatMap((date, index) => {
    const dailyHours = Math.floor(hours / days.length) + Number(index < hours % days.length);
    return dailyHours ? [{ date, startTime: "09:00", endTime: `${9 + dailyHours}:00`, units: dailyHours / 2 }] : [];
  });
}
