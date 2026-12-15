import type { SupabaseClient } from "@supabase/supabase-js";
import { opsDate, opsUUID } from "./operations-model";

export type SharedCalendarAccess = { projectId: string; userId: string; revision: number };
export type SharedEvent = { id: string; title: string; start: string; end: string; revision: number };
export type EventPeriod = { from: string; to: string };

export function eventMonth(day: string, shift = 0): EventPeriod {
  if (!opsDate(day) || !Number.isInteger(shift)) throw Error("조회할 날짜를 확인하세요.");
  const [year, month] = day.split("-").map(Number);
  const from = new Date(Date.UTC(year, month - 1 + shift, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, month + shift, 0)).toISOString().slice(0, 10);
  return { from, to };
}

export function upcomingPeriod(today: string): EventPeriod {
  return { from: today, to: eventMonth(today, 1).to };
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Only the published academic event projection of the staff calendar.
 * Never merge browser drafts or infer category from a title. Other fields
 * (including the service projection) must not enter UI state or counts. */
export function sharedEventsForPeriod(
  value: unknown, access: SharedCalendarAccess, period: EventPeriod,
): SharedEvent[] {
  const invalid = () => Error("공유 행사 원본을 확인하지 못했습니다.");
  if (!record(value) || value.projectId !== access.projectId || value.actorId !== access.userId ||
      typeof value.canManage !== "boolean" || !Array.isArray(value.events) || value.events.length > 10000 ||
      !opsDate(period.from) || !opsDate(period.to) || period.to < period.from) throw invalid();
  const latest = new Map<string, SharedEvent>();
  for (const row of value.events) {
    if (!record(row)) throw invalid();
    if (row.source !== "academic" || row.kind !== "event") continue;
    const { id, title, start, end, revision } = row;
    if (!opsUUID(id) || typeof title !== "string" || !title.trim() || [...title].length > 160 ||
        !opsDate(start) || !opsDate(end) || start > end || typeof revision !== "number" ||
        !Number.isSafeInteger(revision) || revision < 1) throw invalid();
    const previous = latest.get(id);
    if (previous && previous.revision === revision &&
        (previous.title !== title || previous.start !== start || previous.end !== end)) throw invalid();
    if (!previous || previous.revision < revision) latest.set(id, { id, title, start, end, revision });
  }
  return [...latest.values()].filter(row => row.end >= period.from && row.start <= period.to)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) ||
      a.title.localeCompare(b.title, "ko") || a.id.localeCompare(b.id));
}

export async function readSharedEvents(client: SupabaseClient, access: SharedCalendarAccess,
  period: EventPeriod, active: () => boolean, signal: AbortSignal): Promise<SharedEvent[]> {
  const verify = async () => {
    const user = await client.auth.getUser();
    if (signal.aborted || user.error || user.data.user?.id !== access.userId || !active()) {
      throw Error("기관 연결을 다시 확인하세요.");
    }
  };
  await verify();
  const result = await client.rpc("portal_institution_calendar_read_v1", {
    p_project_id: access.projectId, p_expected_actor_id: access.userId, p_from: period.from, p_to: period.to,
  }).abortSignal(signal);
  if (result.error || signal.aborted || !active()) throw Error("공유 행사 조회 실패");
  const events = sharedEventsForPeriod(result.data, access, period);
  await verify();
  return events;
}
