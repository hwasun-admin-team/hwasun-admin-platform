import type { SupabaseClient } from "@supabase/supabase-js";
import { seoulToday } from "./directory-presentation";

export interface AttendanceSource {
  client: SupabaseClient;
  projectId: string;
  userId: string;
}

interface CountReply { data: unknown; error: { code?: string } | null }
const countMessage = {
  none: "확정 기록 없음",
  waiting: "원장 연결 전",
  denied: "조회 권한 확인 필요",
  failed: "조회 불가",
  invalid: "집계값 확인 필요",
  changed: "기준일 변경 · 다시 조회하세요",
} as const;
type CountKind = keyof typeof countMessage;

function unavailable(kind: CountKind) {
  return { kind, text: countMessage[kind] };
}

export function attendanceResult({ data, error }: CountReply) {
  if (error) {
    if (["42501", "28000", "PGRST301"].includes(error.code ?? "")) return unavailable("denied");
    if (["PGRST202", "42883"].includes(error.code ?? "")) return unavailable("waiting");
    return unavailable("failed");
  }
  if (data === null) return unavailable("none");
  if (typeof data !== "number" || !Number.isSafeInteger(data) || data < 0) return unavailable("invalid");
  return { kind: "count" as const, text: `${data}명` };
}

/** The existing RPC returns one institution-wide scalar. No per-session queries or student data. */
export async function readTodayAttendance({ client, projectId, userId }: AttendanceSource, today = seoulToday) {
  const date = today();
  try {
    const result = await client.rpc("portal_attendance_today_count", { p_project_id: projectId, p_actor_id: userId });
    return { date, ...(today() === date ? attendanceResult(result) : unavailable("changed")) };
  } catch {
    return { date, ...unavailable("failed") };
  }
}
