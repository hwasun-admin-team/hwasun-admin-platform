import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { createStaffPurchaseExecutionApi, type StaffPurchaseExecution } from "../src/staff-purchase-execution-api";

afterEach(() => vi.unstubAllGlobals());
const caseId = crypto.randomUUID(), requestId = crypto.randomUUID();
const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
const row: StaffPurchaseExecution = { caseId, caseTitle: "구매 업무", requestId, state: "paid", revision: 2,
  channel: "offline", canEdit: false, canPay: false, canReview: false, paidOn: "2026-12-01", paidByName: "행정",
  purchaseDocument: { requestedOn: "2026-12-01", lines: [{ itemName: "물품", quantity: 3, unitPrice: 2000, vendor: "문구점" }] },
  preregistrationFileId: null, receiptFileId: null, statementFileId: null, preregistration: null, preregisteredAt: null, inspectedAt: null, placedAt: null, photoFileId: null, location: "", canSubmit: false,
  eligibleRecipientIds: [], eligibleHandoffIds: [], paymentNote: "카드전표 확인", handoffId: null, reviewNote: "", inventoryVisible: true, history: [],
  lines: [{ orderId: crypto.randomUUID(), itemId: crypto.randomUUID(), itemName: "물품", quantity: 3, received: 0, closed: false }] };

it("reopens the same purchase request from either side and rejects a case mismatch or a late account change", async () => {
  let active = true;
  const rpc = vi.fn(async () => ({ data: { execution: row, canLink: false }, error: null }));
  const api = createStaffPurchaseExecutionApi({ rpc } as unknown as SupabaseClient, scope, () => active);
  expect((await api.byCase(caseId)).execution).toEqual(row);
  expect((await api.byRequest(requestId)).execution).toEqual(row);
  expect(rpc.mock.calls[0]).toEqual(["portal_staff_purchase_execution_v1", {
    p_case_id: caseId, p_project_id: scope.projectId, p_expected_actor_id: scope.userId }]);
  await expect(api.byCase(crypto.randomUUID())).rejects.toMatchObject({ code: "unavailable" });
  rpc.mockImplementationOnce(async () => { active = false; return { data: { execution: row, canLink: false }, error: null }; });
  await expect(api.byCase(caseId)).rejects.toMatchObject({ code: "access" });
});

it("uses the same receipt key if a payment confirmation acknowledgement was lost", async () => {
  const memo = new Map<string,string>();
  vi.stubGlobal("window", { sessionStorage: { getItem: (k: string) => memo.get(k),
    setItem: (k: string,v: string) => memo.set(k,v), removeItem: (k: string) => memo.delete(k) } });
  const rpc = vi.fn(async (_rpc: string, _args: Record<string, unknown>) => ({ data: { caseId, requestId, revision: 2 }, error: null }));
  rpc.mockRejectedValueOnce(new Error("connection lost"));
  const api = createStaffPurchaseExecutionApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  const cmd = { op: "pay", caseId, expectedRevision: 1, paidOn: "2026-12-01", note: "전표 확인" } as const;
  await expect(api.command(cmd)).rejects.toMatchObject({ code: "unavailable" });
  expect(memo.size).toBe(1);
  await expect(api.command(cmd)).resolves.toMatchObject({ caseId, requestId, revision: 2 });
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  expect(memo.size).toBe(0);
});

it("keeps the prepayment cancellation reason and checks the replacement request identity", async () => {
  const replacement = crypto.randomUUID();
  const cancelled = { ...row, state: "cancelled", paidOn: null, lines: [], purchaseDocument: null,
    history: [{ action: "cancel", actorName: "교육 담당자", at: "2026-12-02T01:00:00Z", note: "신청서 오선택" }] };
  const rpc = vi.fn(async (_name: string, _payload: unknown): Promise<{data: unknown; error: null}> =>
    ({ data: { execution: cancelled, canLink: true }, error: null }));
  const api = createStaffPurchaseExecutionApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  await expect(api.byCase(caseId)).resolves.toEqual({ execution: cancelled, canLink: true });
  rpc.mockResolvedValue({ data: { caseId, requestId, revision: 3 }, error: null });
  await expect(api.command({ op: "replace", caseId, requestId: replacement, channel: "online", expectedRevision: 2 }))
    .rejects.toMatchObject({ code: "unavailable" });
  expect(rpc.mock.calls.at(-1)?.[1]).toMatchObject({ p_command: { op: "replace", caseId, requestId: replacement, expectedRevision: 2 } });
});
