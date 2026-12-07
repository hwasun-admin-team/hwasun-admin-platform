import type { DutyLeadTeam } from "./shared-duty-metadata";

export type DotDeadline = "soon" | "overdue" | null;
export type DotSignals = {
  cooperation: boolean;
  received: boolean;
  sent: boolean;
  deadline: DotDeadline;
  daysLeft: number | null;
};
export function calendarDotSignals(dueOn: string | null, today: string, done: boolean,
  actorId: string, requesterId?: string, assigneeId?: string | null): DotSignals {
  const cooperation = !!assigneeId && !!requesterId && requesterId !== assigneeId;
  const daysLeft = dueOn ? Math.round((Date.parse(dueOn) - Date.parse(today)) / 86_400_000) : null;
  const deadline = done || daysLeft === null || daysLeft > 3 ? null : daysLeft < 0 ? "overdue" : "soon";
  return { cooperation, received: cooperation && assigneeId === actorId, sent: cooperation && requesterId === actorId, deadline, daysLeft };
}

export function calendarDotPriority({ cooperation, deadline }: DotSignals, done: boolean) {
  if (done) return 4;
  if (cooperation) return deadline ? 0 : 1;
  return deadline ? 2 : 3;
}

export function dotDeadlineLabel({ deadline, daysLeft }: DotSignals) {
  if (!deadline) return "";
  if (deadline === "overdue") return "기한초과";
  return daysLeft === 0 ? "오늘 마감" : "마감 D-" + daysLeft;
}

export type CalendarSignalFilters = {
  team: DutyLeadTeam | "";
  help: "" | "cooperation" | "received" | "sent";
  deadline: "" | "soon" | "overdue";
};
export const noSignalFilters: CalendarSignalFilters = { team: "", help: "", deadline: "" };
export function validSignalFilters(value: unknown): value is CalendarSignalFilters {
  if (!value || typeof value !== "object") return false;
  const f = value as CalendarSignalFilters;
  return ["", "교육팀", "행정팀"].includes(f.team) && ["", "cooperation", "received", "sent"].includes(f.help)
    && ["", "soon", "overdue"].includes(f.deadline);
}
export function matchesCalendarSignals(filters: CalendarSignalFilters, leadTeam: string | null, signals: DotSignals | null) {
  return (!filters.team || leadTeam === filters.team) && (!filters.help || !!signals?.[filters.help]) &&
    (!filters.deadline || signals?.deadline === filters.deadline);
}
