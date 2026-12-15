import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { attendanceResult, readTodayAttendance } from "../src/confirmed-attendance";

describe("교육실적의 교육원 전체 출석 실인원", () => {
  it("같은 날 확정 기록이 없을 때와, 확정됐지만 출석이 없을 때를 구분한다", () => {
    expect(attendanceResult({ error: null, data: null })).toEqual({ kind: "none", text: "확정 기록 없음" });
    expect(attendanceResult({ error: null, data: 0 })).toEqual({ kind: "count", text: "0명" });
    expect(attendanceResult({ error: null, data: 2 })).toEqual({ kind: "count", text: "2명" });
    for (const data of [-1, 1.5, NaN, "5", undefined, {}, Number.MAX_SAFE_INTEGER + 1])
      expect(attendanceResult({ error: null, data }).kind).toBe("invalid");
  });
  it("조회가 거부되거나 원장이 연결되지 않으면 숫자를 쓰지 않는다", () => {
    for (const [code, kind] of [["42501", "denied"], ["PGRST202", "waiting"], ["42883", "waiting"], ["OTHER", "failed"]])
      expect(attendanceResult({ data: 46, error: { code } })).toMatchObject({ kind, text: expect.not.stringContaining("46") });
  });
  it("기존 서버의 당일 집계만 읽고 한국 날짜가 바뀌었거나 연결이 끊어지면 이전 집계를 폐기한다", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: 17, error: null }).mockRejectedValueOnce(Error("통신 실패"));
    const ctx = { client: { rpc } as unknown as SupabaseClient, projectId: "project", userId: "operator" };
    const today = vi.fn().mockReturnValueOnce("2026-12-16").mockReturnValue("2026-12-17");
    expect((await readTodayAttendance(ctx, today)).kind).toBe("changed");
    expect(rpc.mock.calls).toEqual([["portal_attendance_today_count", { p_project_id: "project", p_actor_id: "operator" }]]);
    expect((await readTodayAttendance(ctx, today)).kind).toBe("failed");
  });
});
