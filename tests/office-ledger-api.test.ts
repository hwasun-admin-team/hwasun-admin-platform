import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { ledgerApi, LedgerError, type LedgerSave } from "../src/office-ledger-api";
import type { LedgerKind, LedgerRecord, LedgerSnapshot, LedgerValues } from "../src/office-ledger-model";

const projectId = randomUUID(), userId = randomUUID(), id = randomUUID(), assigneeId = randomUUID();
const samples: Record<LedgerKind, LedgerValues> = {
  official: { direction: "수신", number: "시험-001", agency: "합성 기관", status: "접수", title: "자료 회신 요청" },
  safety: { facility: "강의동", place: "출입구", status: "조치 필요", title: "경사로", due: "2025-10-03" },
  volunteer: { code: "p-310", status: "활동 확인", place: "교육관", title: "현장 지원",
    start: "08:00", end: "09:00", rest: "10", checked: "2025-10-02", evidence: "활동일지" },
};
type Request = { p_project_id: string; p_expected_actor_id: string; p_kind: LedgerKind; p_command: { op: string } };
type Response = { data: unknown; error: unknown; status?: number };
const success = (data: unknown): Response => ({ data, error: null });
const fault = (code: string): Response => ({ data: null, error: { code, message: "secret notice number" } });

function setup(kind: LedgerKind = "official") {
  const scope = { projectId, userId }, active = vi.fn(() => true);
  const values = { ...samples[kind], date: "2025-10-02", owner: "담당", note: "검토\n필요" };
  const saved: LedgerRecord = {
    id, assigneeId, revision: 1, updatedAt: "2025-10-02T09:30:00.588135+09:00", values, reason: "최초 등록",
  };
  const snapshot: LedgerSnapshot = { canWrite: true, records: [saved], assignees: [{ id: assigneeId, name: "담당" }] };
  const input: LedgerSave = { id, requestId: randomUUID(), expectedRevision: 0, assigneeId, reason: saved.reason, values };
  const rpc = vi.fn(async (_name: string, req: Request): Promise<Response> => {
    if (req.p_command.op === "list") return success(snapshot);
    if (req.p_command.op === "history") return success({ records: [saved] });
    return success(saved);
  });
  const api = ledgerApi({ rpc } as unknown as SupabaseClient, scope, kind, active);
  return { api, scope, active, saved, snapshot, input, rpc };
}

it.each(["official", "safety", "volunteer"] as const)("분리된 %s 대장에는 현재 기관, 사용자와 정규화한 요청만 보낸다", async kind => {
  const { api, rpc, saved, input, snapshot } = setup(kind);
  expect(await api.list()).toEqual(snapshot);
  expect(await api.save({ ...input, reason: " 최초 등록 ", values: { ...input.values, note: " 검토\r\n필요 " } })).toEqual(saved);
  expect(await api.history(id)).toEqual([saved]);
  expect(rpc.mock.calls.map(([, request]) => request.p_command)).toEqual([
    { op: "list" }, { op: "save", ...input }, { op: "history", id },
  ]);
  for (const [name, request] of rpc.mock.calls) {
    expect(name).toBe("portal_office_ledgers_v1");
    expect(request).toMatchObject({ p_project_id: projectId, p_expected_actor_id: userId, p_kind: kind });
  }
});

it("정정 사유·대상·기대 판본을 보내고 응답 유실 시 동일 번호로 재확인한다", async () => {
  const { api, rpc, saved, input } = setup();
  const change = { ...input, expectedRevision: 1, reason: "배부 완료", assigneeId: null, values: { ...input.values, status: "배부" } };
  const updated = { ...saved, revision: 2, reason: change.reason, values: change.values, assigneeId: null };
  rpc.mockRejectedValueOnce(new Error("secret notice number")).mockResolvedValueOnce(success(updated));
  await expect(api.save(change)).rejects.toMatchObject({ code: "failed" });
  expect(await api.save(change)).toEqual(updated);
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  rpc.mockResolvedValueOnce(success({ records: [updated, saved] }));
  expect(await api.history(id)).toEqual([updated, saved]);
});

it("자정 직후에는 서울의 새 날짜와 시각을 함께 확인하고 이전 저장본은 기기 시각과 관계없이 표시한다", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2025-10-01T15:01:00Z"));
    const { api, rpc, input, snapshot } = setup("volunteer");
    await expect(api.save(input)).rejects.toMatchObject({ code: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
    expect(await api.list()).toEqual(snapshot);
    vi.setSystemTime(new Date("2025-10-02T00:00:00Z"));
    await expect(api.save(input)).resolves.toMatchObject({ id, revision: 1 });
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["42501", "denied"], ["PGRST301", "denied"], ["40001", "stale"], ["23505", "duplicate"],
  ["23P01", "overlap"], ["22023", "invalid"], ["23514", "invalid"], ["P0001", "failed"],
])("내부 오류 %s의 민감한 내용을 노출하지 않는다", async (code, mapped) => {
  const { api, rpc } = setup();
  rpc.mockResolvedValueOnce(fault(code));
  const error = await api.list().catch(error => error);
  expect(error).toBeInstanceOf(LedgerError);
  expect(error.code).toBe(mapped);
  expect(error.message).toMatch(/[가-힣]/);
  expect(error.message).not.toContain("secret");
});

it("기한이 지난 인증이나 역할 변경은 일반 저장 실패와 구분한다", async () => {
  const { api, rpc } = setup();
  rpc.mockResolvedValueOnce({ ...fault("unknown"), status: 403 }).mockRejectedValueOnce({ name: "AuthSessionMissingError" });
  await expect(api.list()).rejects.toMatchObject({ code: "denied" });
  await expect(api.history(id)).rejects.toMatchObject({ code: "denied" });
});

it("페이지 이탈이나 사용자·기관 변경 후의 지연 응답과 미전송 요청을 폐기한다", async () => {
  const { api, rpc, saved, scope, input, active } = setup();
  rpc.mockImplementationOnce(async () => { active.mockReturnValue(false); return success(saved); });
  await expect(api.save(input)).rejects.toMatchObject({ code: "denied" });
  await expect(api.history(id)).rejects.toMatchObject({ code: "denied" });
  active.mockReturnValue(true);
  rpc.mockImplementationOnce(async () => { scope.userId = randomUUID(); throw new Error("late failure"); });
  await expect(api.list()).rejects.toMatchObject({ code: "denied" });
  scope.userId = userId;
  scope.projectId = randomUUID();
  await expect(api.save(input)).rejects.toMatchObject({ code: "denied" });
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("다른 대장의 필드나 숨은 속성, 잘못된 저장 식별자는 전송하지 않는다", async () => {
  const { api, rpc, input } = setup();
  for (const patch of [
    { id: "bad" }, { requestId: "bad" }, { assigneeId: "" }, { expectedRevision: -1 }, { expectedRevision: 1.5 },
    { expectedRevision: 1, reason: "최초 등록" },
    { values: { ...input.values, status: "취소" } },
    { expectedRevision: 2147483647 }, { reason: "정정" }, { reason: "\n" }, { reason: "검토".repeat(70) },
    { ownerId: userId }, { op: "admin" }, { values: { ...input.values, title: "" } },
    { values: { ...input.values, facility: "합성" } }, { values: { ...input.values, note: null } },
    { values: { ...input.values, status: "회신 완료" } }, { values: { ...input.values, date: "2025-02-31" } },
  ]) {
    await expect(api.save({ ...input, ...patch } as LedgerSave)).rejects.toMatchObject({ code: "invalid" });
  }
  await expect(api.history("bad")).rejects.toMatchObject({ code: "invalid" });
  expect(rpc).not.toHaveBeenCalled();
});

it("대장과 다른 응답, 중복 목록·담당자, 권한 없는 담당자 명부를 거절한다", async () => {
  const { api, rpc, snapshot, saved } = setup();
  const staff = snapshot.assignees[0];
  for (const patch of [
    { canWrite: "true" }, { extra: "secret" }, { records: [saved, saved] },
    { canWrite: false }, { assignees: [staff, staff] }, { assignees: [{ ...staff, email: "secret" }] },
    { records: [{ ...saved, values: { ...saved.values, code: "X1" } }] },
    { records: [{ ...saved, values: { ...saved.values, status: "정상" } }] },
    { records: [{ ...saved, updatedAt: "2025-02-30T00:00:00Z" }] },
    { records: [{ ...saved, updatedAt: "2025-10-02T09:30:00" }] },
    { records: [{ ...saved, actorId: userId }] }, { records: [{ ...saved, assigneeId: "bad" }] },
  ]) {
    rpc.mockResolvedValueOnce(success({ ...snapshot, ...patch }));
    await expect(api.list()).rejects.toMatchObject({ code: "integrity" });
  }
  const readOnly = { ...snapshot, canWrite: false, assignees: [] };
  rpc.mockResolvedValueOnce(success(readOnly));
  expect(await api.list()).toEqual(readOnly);
});

it("이력의 다른 기록 혼입, 누락과 중복, 순서 오류를 검출한다", async () => {
  const { api, rpc, saved } = setup();
  const newer = { ...saved, revision: 2, reason: "검토" };
  for (const records of [[], [{ ...saved, id: randomUUID() }], [saved, newer], [newer, newer], [newer]]) {
    rpc.mockResolvedValueOnce(success({ records }));
    await expect(api.history(id)).rejects.toMatchObject({ code: "integrity" });
  }
});

it("저장 직전의 입력과 응답을 대조하고 다른 기록·버전·담당자·내용을 거절한다", async () => {
  const { api, rpc, saved, input } = setup();
  for (const patch of [
    { id: randomUUID() }, { revision: 2 }, { reason: "정정" }, { assigneeId: null },
    { values: { ...saved.values, title: "바뀐 값" } }, { values: { ...saved.values, receipt: "" } },
  ]) {
    rpc.mockResolvedValueOnce(success({ ...saved, ...patch }));
    await expect(api.save(input)).rejects.toMatchObject({ code: "integrity" });
  }
  const mutable = { ...input, values: { ...input.values } };
  const result = api.save(mutable);
  mutable.values.title = "입력 변경";
  expect(await result).toEqual(saved);
  expect((rpc.mock.calls.at(-1)![1].p_command as LedgerSave & { op: string }).values.title).toEqual(saved.values.title);
});
